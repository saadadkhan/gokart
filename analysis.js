// Lap analysis: corners + sectors from the racing line, per-corner stats from a lap log, coaching tips,
// and the "angel" (best lap the bot driver can do: line width x pace searched by simulation).
// Plain script (browser globals) and a CommonJS module (node test.js).
if (typeof module !== 'undefined') {
  ({ createKart, step } = require('./physics.js'));
  ({ normalAt, speedProfile, nearestIdx, botInput, fastLine } = require('./bots.js'));
}

// Corners = stretches of the line tighter than ~30 m radius. Segments run from the middle of the straight before a
// corner to the middle of the straight after it (plus a cut at the start line), so segment times add up to the lap.
function findCorners(pts) {
  const N = pts.length, k = new Float32Array(N), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (let i = 0; i < N; i++) {
    const a = pts[(i - 3 + N) % N], b = pts[i], c = pts[(i + 3) % N];
    k[i] = 2 * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (d(a, b) * d(b, c) * d(a, c) + 1e-9);
  }
  const ks = k.map((_, i) => { let s = 0; for (let j = -3; j <= 3; j++) s += k[(i + j + N) % N]; return s / 7; });
  const tight = i => ks[(i + N) % N] > 1 / 30;
  // start scanning on a straight so no corner is split by the wrap
  let s0 = 0; while (tight(s0) && s0 < N) s0++;
  const regions = [];
  for (let j = 0; j < N; j++) {
    const i = (s0 + j) % N;
    if (!tight(i)) continue;
    const last = regions.at(-1);
    if (last && ((i - last.end + N) % N) <= 6) last.end = i; else regions.push({ start: i, end: i });
  }
  if (regions.length > 1) {   // merge across the wrap
    const f = regions[0], l = regions.at(-1);
    if (((f.start - l.end + N) % N) <= 6) { l.end = f.end; regions.shift(); }
  }
  const corners = regions.filter(r => ((r.end - r.start + N) % N) >= 3).map(r => {
    let apex = r.start, len = (r.end - r.start + N) % N;
    for (let j = 0; j <= len; j++) { const i = (r.start + j) % N; if (ks[i] > ks[apex]) apex = i; }
    return { ...r, apex, radius: 1 / ks[apex] };
  }).sort((a, b) => a.apex - b.apex);
  // cuts: middle of each straight, plus the start line
  const cuts = [0];
  corners.forEach((c, j) => { const n = corners[(j + 1) % corners.length], gap = (n.start - c.end + N) % N; cuts.push((c.end + Math.round(gap / 2)) % N); });
  const B = [...new Set(cuts)].sort((a, b) => a - b); B.push(N);
  const segs = [];
  for (let j = 0; j < B.length - 1; j++) {
    const a = B[j], b = B[j + 1], c = corners.find(c => c.apex >= a && c.apex < b);
    segs.push({ a, b, apex: c ? c.apex : null, radius: c?.radius });
  }
  let n = 0; segs.forEach(s => s.name = s.apex != null ? 'T' + (++n) : 'Straight');
  // sectors: 3, cut at the segment boundaries nearest 1/3 and 2/3 of the lap
  const near = x => B.reduce((p, q) => Math.abs(q - x) < Math.abs(p - x) ? q : p);
  const sectors = [0, near(N / 3), near(2 * N / 3), N];
  return { segs, sectors, N, corners };
}

// log = samples of one lap in time order: { i: line index, t: lap time, v: m/s, thr, brk, on: on asphalt }
// time when the lap reached line index x (interpolated); x = N -> lap end
function timeAt(log, x, total) {
  if (x <= 0) return 0;
  for (let j = 1; j < log.length; j++) if (log[j].i >= x && log[j - 1].i < x) {
    const p = log[j - 1], q = log[j]; return p.t + (q.t - p.t) * (x - p.i) / Math.max(1e-6, q.i - p.i);
  }
  return total;
}
function lapStats(log, track, total) {
  const segs = track.segs.map(s => {
    const in_ = log.filter(p => p.i >= s.a && p.i < s.b), st = { name: s.name, time: timeAt(log, s.b, total) - timeAt(log, s.a, total) };
    if (!in_.length) return st;
    let lo = in_[0]; for (const p of in_) if (p.v < lo.v) lo = p;
    const before = in_.filter(p => p.t <= lo.t), after = in_.filter(p => p.t >= lo.t);
    const brake = before.find(p => p.brk > 0.15), gas = after.find(p => p.thr > 0.6);
    return { ...st, entry: Math.max(...before.map(p => p.v)), min: lo.v, minAt: lo.i, exit: in_.at(-1).v,
      brakeAt: brake ? brake.i : null, gasAt: gas ? gas.i : null, off: in_.some(p => !p.on), apex: s.apex };
  });
  const sectors = [0, 1, 2].map(j => timeAt(log, track.sectors[j + 1], total) - timeAt(log, track.sectors[j], total));
  return { total, segs, sectors };
}

// Where you lose time vs the angel, biggest first, with what to change. km/h and metres for humans.
function coach(me, angel) {
  const kmh = v => (v * 3.6).toFixed(0), out = [];
  me.segs.forEach((s, j) => {
    const a = angel.segs[j]; if (s.apex == null || a?.min == null || s.min == null) return;
    const lost = s.time - a.time, why = [];
    if (s.off) why.push('you ran off the asphalt: tidy the line before chasing speed');
    if (s.brakeAt != null && a.brakeAt != null && a.brakeAt - s.brakeAt > 4) why.push(`braking ${a.brakeAt - s.brakeAt} m earlier than needed`);
    if (s.brakeAt != null && a.brakeAt != null && s.brakeAt - a.brakeAt > 4) why.push(`braking ${s.brakeAt - a.brakeAt} m late: overshooting the apex`);
    if (s.brakeAt != null && a.brakeAt == null) why.push('no brake needed here: just lift');
    if (a.min - s.min > 0.6) why.push(`apex speed ${kmh(s.min)} vs ${kmh(a.min)} km/h: carry more speed`);
    if (s.min - a.min > 0.6 && s.exit < a.exit) why.push('too fast in, slow out: slow in, fast out');
    if (s.gasAt != null && a.gasAt != null && s.gasAt - a.gasAt > 4) why.push(`full throttle ${s.gasAt - a.gasAt} m later than the angel`);
    if (a.exit - s.exit > 0.6) why.push(`exit ${kmh(s.exit)} vs ${kmh(a.exit)} km/h`);
    out.push({ name: s.name, lost, why });
  });
  return out.sort((x, y) => y.lost - x.lost);
}

// Angel: the fastest lap the bot driver can do. Simulated flying laps; the target speed along the line is pushed up
// everywhere, and wherever a lap fails (spin / off the asphalt) it's capped just before that spot, so every corner
// ends up near its own limit. Tried on a few line widths. Returns { time, log, poses, line }.
// ponytail: line shape is only the min-curvature line at 3 widths; a full min-lap-time line optimiser would find a bit more
function simLap(line, P, skill, onTrack) {
  // short tracks: a warm-up lap, then the timed lap. Long (GP) tracks: a 250 m run-up is enough for a flying lap.
  const { pts } = line, N = pts.length, long = N > 1500, j0 = N - (long ? 250 : 60), dt = 1 / 480, timedFrom = long ? 1 : 2;
  const p = pts[j0], q = pts[j0 + 1];
  const b = { k: createKart(p[0], p[1], Math.atan2(q[1] - p[1], q[0] - p[0])), skill, lane: 0, laneCur: 0, li: null };
  const log = [], poses = []; let t = null, prev = j0, laps = 0, inp, off = 0;
  for (let f = 0, fMax = 60 * Math.max(400, N * 0.6); f < fMax; f++) {   // (time cap: ~0.6 s per metre of lap)
    inp = botInput(b, line, P, [b.k], onTrack, 1 / 60);
    for (let s = 0; s < 8; s++) step(b.k, inp, { grip: 1, roll: 1 }, dt, P);
    const k = b.k, i = nearestIdx(pts, prev, k.x, k.y), on = onTrack(k.x, k.y);
    if (prev > N * 0.75 && i < N * 0.25) { laps++; if (laps === timedFrom) t = 0; else if (laps === timedFrom + 1) return { time: t, log, poses, line }; }
    prev = i;
    if (b.stuck > 0.5 || Math.abs(Math.atan2(k.vy, k.vx)) > 0.6) return { failAt: i };   // stopped / spinning
    if (!on && ++off > 9) return { failAt: i };   // a wheel over the kerb is fine; 0.15 s off the asphalt isn't
    if (t != null) {
      t += 1 / 60;
      log.push({ i, t, v: Math.hypot(k.vx, k.vy), thr: inp.throttle, brk: inp.brake, st: k.steer / P.maxSteer, on });
      poses.push([t, k.x, k.y, k.psi, k.steer, k.vx]);
    }
  }
  return { failAt: prev };
}
// Push the target speed along a line to its limit: up everywhere after a clean lap, capped just before wherever a lap
// fails. Returns the fastest clean run { time, log, poses, line } (line.v = the tuned speeds), or null.
function tuneSpeeds(pts, P, onTrack, maxIt = 60, base = speedProfile(pts, P)) {   // base: speeds to start from (e.g. a real driver's)
  const N = pts.length, cap = new Float32Array(N).fill(2), s = new Float32Array(N).fill(0.95);
  let best = null, stale = 0;
  for (let it = 0; it < maxIt && stale < 10; it++) {
    const v = base.map((x, i) => x * s[i]), r = simLap({ pts, v }, P, 1, onTrack);
    if (r.time != null) {
      if (!best || r.time < best.time - 1e-3) { best = r; stale = 0; } else stale++;
      for (let i = 0; i < N; i++) s[i] = Math.min(cap[i], s[i] * 1.03);
    } else {
      stale++;
      for (let j = -45; j <= 5; j++) { const i = (r.failAt + j + N) % N; cap[i] = s[i] = s[i] * 0.95; }
    }
  }
  return best;
}
function angelLap(def, P, onTrack, lineFor) {
  let best = null;
  const fast = fastLine(def);   // the minimum-time line, if built for this track: speeds re-tuned for today's kart / grip
  if (fast) {
    best = tuneSpeeds(fast, P, onTrack, 60);
    if (best) {   // its telemetry indexed on the reference line (lineFor(def, 1) = the game's ref), like every other lap
      const ref = lineFor(def, 1.0), M = ref.length; let j = null, mono = 0;   // (only ever forward: the lines cross)
      best.log.forEach((e, n) => { j = nearestIdx(ref, j, best.poses[n][1], best.poses[n][2]); mono = Math.max(mono, n < 30 && j > M / 2 ? 0 : j); e.i = mono; });
      best.fast = true;
    }
  }
  const long = def.lapM > 1500;   // GP circuits: one line width, fewer passes (each simulated lap is ~5 km)
  for (const margin of long ? [1.0] : [1.0, 0.8, 0.6]) {
    const r = tuneSpeeds(lineFor(def, margin), P, onTrack, long ? 30 : 60);
    if (r && (!best || r.time < best.time)) best = r;
  }
  return best;
}

// Telemetry for storage/plots: one value per metre of the line. t = lap time on reaching that metre.
// Rounded so a lap is a few KB of JSON.
function perMetre(log, N, total) {
  const out = { v: [], thr: [], brk: [], st: [], t: [] }; let j = 0, last = log[0];
  for (let i = 0; i < N; i++) {
    while (j < log.length && log[j].i <= i) last = log[j++];
    out.v.push(+last.v.toFixed(2)); out.thr.push(+last.thr.toFixed(2)); out.brk.push(+last.brk.toFixed(2)); out.st.push(+(last.st ?? 0).toFixed(3));
    out.t.push(+timeAt(log, i, total).toFixed(3));
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = { perMetre, findCorners, lapStats, coach, simLap, angelLap, tuneSpeeds, timeAt };
