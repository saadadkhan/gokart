// Racing line + bot drivers + kart-to-kart contact. Plain script (browser globals) and a CommonJS module (node bots-test.js).
if (typeof module !== 'undefined') ({ catmullRom, trackPts } = require('./tracks.js'));

function resample(c, ds) {
  const out = [c[0]]; let carry = 0;
  for (let i = 0; i < c.length; i++) {
    const a = c[i], b = c[(i + 1) % c.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = ds - carry;
    for (; t <= L; t += ds) out.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]);
    carry = L - (t - ds);
  }
  if (Math.hypot(out.at(-1)[0] - out[0][0], out.at(-1)[1] - out[0][1]) < ds * 0.5) out.pop();
  return out;
}
const normalAt = (p, i) => { const N = p.length, a = p[(i - 1 + N) % N], b = p[(i + 1) % N], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; };

// Racing line: the centerline pulled tight inside the track edges (iterative smoothing, offset clamped to the asphalt)
// margin = metres kept from the track edge; shift = metres the whole line pattern is moved along the lap
// (+ = later apexes, - = earlier), so every bot can have its own line
const MIN_LINE_R = 3.3;   // m: tightest racing-line radius (kart geometric lock limit ~3.4 m; slip lets it go a touch tighter)
function idealLine(def, margin = 1.0, shift = 0) {
  const m = def.widthM / def.widthPx, c = resample(catmullRom(trackPts(def)).map(([x, y]) => [x * m, y * m]), 1);
  const N = c.length, n = c.map((_, i) => normalAt(c, i)), lim = def.widthM / 2 - margin, al = new Float32Array(N);
  const hi = new Float32Array(N).fill(lim), lo = new Float32Array(N).fill(-lim), P = i => [c[i][0] + n[i][0] * al[i], c[i][1] + n[i][1] * al[i]];
  const radius = i => { const a = P((i - 3 + N) % N), b = P(i), e = P((i + 3) % N), d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    return d(a, b) * d(b, e) * d(a, e) / (2 * Math.abs((b[0] - a[0]) * (e[1] - a[1]) - (b[1] - a[1]) * (e[0] - a[0])) + 1e-9); };
  const relax = (iters, idx) => { for (let it = 0; it < iters; it++) for (const i of idx) {
    const j = (i - 1 + N) % N, k = (i + 1) % N;
    const mx = (c[j][0] + n[j][0] * al[j] + c[k][0] + n[k][0] * al[k]) / 2, my = (c[j][1] + n[j][1] * al[j] + c[k][1] + n[k][1] * al[k]) / 2;
    al[i] = Math.max(lo[i], Math.min(hi[i], (mx - c[i][0]) * n[i][0] + (my - c[i][1]) * n[i][1]));
  } };
  // Wherever the line is tighter than a kart can steer, stop it hugging the inside there (al sign = inside) and
  // re-smooth (everywhere, or only around the tight spots once the line has been shifted, so the shift survives).
  // A hairpin's apex would otherwise pull the line into a ~1.5 m radius.
  const fixTight = local => {
    for (let round = 0; round < 25; round++) {
      const near = new Set();
      for (let i = 0; i < N; i++) if (radius(i) < MIN_LINE_R) for (let j = -8; j <= 8; j++) {
        const q = (i + j + N) % N, f = 0.1 * (1 - Math.abs(j) / 9);
        if (al[q] > 0) hi[q] = Math.min(hi[q], al[q] - f * lim); else if (al[q] < 0) lo[q] = Math.max(lo[q], al[q] + f * lim);
        for (let r = -4; r <= 4; r++) near.add((q + r + N) % N);
      }
      if (!near.size) return;
      relax(local ? 80 : 300, local ? [...near] : all);
    }
  };
  const all = [...Array(N).keys()];
  relax(1500, all); fixTight(false);
  const sh = Math.round(shift);
  if (sh) {   // move the offset pattern along the lap (earlier / later apexes), then make that drivable too
    const a0 = Float32Array.from(al); for (let i = 0; i < N; i++) al[i] = a0[((i - sh) % N + N) % N];
    hi.fill(lim); lo.fill(-lim); fixTight(true);
  }
  const o = i => al[i];
  return resample(c.map((p, i) => [p[0] + n[i][0] * o(i), p[1] + n[i][1] * o(i)]), 1);
}

// The precomputed minimum-lap-time line (fastlines.js, made by tools/build_fast_lines.js), or null if this track has none.
function fastLine(def) {
  let F = typeof FAST_LINES !== 'undefined' ? FAST_LINES : null;
  if (!F && typeof module !== 'undefined') try { F = require('./fastlines.js').FAST_LINES; } catch { F = {}; }
  const f = F?.[def.id]; if (!f) return null;
  const m = def.widthM / def.widthPx, c = resample(catmullRom(trackPts(def)).map(([x, y]) => [x * m, y * m]), 1);
  if (c.length !== f.N) return null;   // track geometry changed since it was built: rebuild with the tool
  return resample(c.map((p, i) => { const [nx, ny] = normalAt(c, i); return [p[0] + nx * f.al[i], p[1] + ny * f.al[i]]; }), 1);
}

// Speed profile along the line: grip-limited corners, then braking (~0.5 g) and acceleration (~0.25 g) limits
function speedProfile(pts, P) {
  const N = pts.length, v = new Float32Array(N), vmax = P.vTop / 3.6, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (let i = 0; i < N; i++) {
    const a = pts[(i - 1 + N) % N], b = pts[i], c = pts[(i + 1) % N];
    const k = 2 * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (d(a, b) * d(b, c) * d(a, c) + 1e-9);
    v[i] = Math.min(vmax, Math.sqrt(P.mu * 0.7 * 9.81 / Math.max(k, 1e-6)));
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let i = N - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % N] ** 2 + 2 * 5 * 1));
    for (let i = 0; i < N; i++) v[i] = Math.min(v[i], Math.sqrt(v[(i - 1 + N) % N] ** 2 + 2 * 2.5 * 1));
  }
  return v;
}

// Nearest line point to (x, y), searched around the last one (idx = null: search everything)
function nearestIdx(pts, idx, x, y) {
  const N = pts.length; let best = idx ?? 0, bd = Infinity;
  const [lo, hi] = idx == null ? [0, N - 1] : [-15, 40];
  for (let k = lo; k <= hi; k++) {
    const i = ((idx ?? 0) + k + N) % N, dd = (pts[i][0] - x) ** 2 + (pts[i][1] - y) ** 2;
    if (dd < bd) { bd = dd; best = i; }
  }
  return best;
}

// Start-line crossings from line progress: lap goes up when idx wraps N -> 0. score orders the race.
// With a clock t: lap times (last, best) and the gap to whoever reached this point first (first = shared array,
// time the first kart passed each 10 m mark).
function trackProgress(e, pts, t, first) {
  const N = pts.length, i = nearestIdx(pts, e.idx, e.k.x, e.k.y);
  if (e.idx != null && e.idx > N * 0.75 && i < N * 0.25) {
    e.lap++;
    if (t != null && e.lap > (e.timedLap ?? 0)) {        // a new lap (not re-crossing after backing over the line)
      if (e.lapStart != null) { e.last = t - e.lapStart; e.best = Math.min(e.best ?? Infinity, e.last); }
      e.lapStart = t; e.timedLap = e.lap;
    }
  }
  if (e.idx != null && e.idx < N * 0.25 && i > N * 0.75) e.lap--;
  e.idx = i; e.score = e.lap * N + i;
  if (first && t != null) {
    const m = Math.floor(e.score / 10);
    if (m > (e.mark ?? -Infinity)) { e.mark = m; first[m] ??= t; e.gap = t - first[m]; }
  }
}

// Bot driver: pure pursuit on its racing line (shifted sideways to pass), speed = line speed * skill.
// line = { pts, v }. b.li = its index on that line. others = kart states. onTrack(x, y) keeps the passing lane on the asphalt.
// b.agg (0..1) = aggression: looks further for a pass, dives to the inside of the next corner, follows closer,
// and defends by moving across on whoever is closing from behind. Contact is an accident, not a tactic.
function botInput(b, line, P, others, onTrack, dt) {
  const { pts, v } = line, N = pts.length, k = b.k, c = Math.cos(k.psi), s = Math.sin(k.psi), agg = b.agg ?? 0;
  b.li = nearestIdx(pts, b.li, k.x, k.y);
  const far = (pts[b.li][0] - k.x) ** 2 + (pts[b.li][1] - k.y) ** 2;
  if (far > 36) b.li = nearestIdx(pts, null, k.x, k.y);   // knocked > 6 m off its line: find it again (the windowed search loses it)
  const sp = Math.hypot(k.vx, k.vy);
  // which side is the inside of the next corner (+1 = the normalAt side)
  const tg = j => { const p = pts[(b.li + j) % N], q = pts[(b.li + j + 3) % N]; return [q[0] - p[0], q[1] - p[1]]; };
  const [t1, t2] = [tg(8), tg(22)], inside = Math.sign(t1[0] * t2[1] - t1[1] * t2[0]) || 1;
  // Racecraft. Others in our frame: ahead (m, centre to centre, + = in front), lat (m, + = left), ov (their speed along our heading).
  // Follow at a gap that grows with speed (closer when aggressive) and never close faster than that: brakes when they brake.
  // Pass only into a lane that is free; defend with one move, never across a kart that is already alongside.
  const near = [];
  for (const o of others) {
    if (o === k) continue;
    const dx = o.x - k.x, dy = o.y - k.y, lat = -dx * s + dy * c;
    if (dx * dx + dy * dy > 625 || Math.abs(lat) > 4) continue;
    // ahead = metres along our line, not straight-line distance: in a hairpin a kart further back can sit "in front"
    const j = nearestIdx(pts, (b.li - 12 + N) % N, o.x, o.y);
    if ((pts[j][0] - o.x) ** 2 + (pts[j][1] - o.y) ** 2 > 16) continue;   // not on this stretch of track
    const ahead = ((j - b.li + N + N / 2) % N) - N / 2;
    if (ahead < -10 || ahead > 20) continue;
    near.push({ ahead, lat, ov: (o.vx * Math.cos(o.psi) - o.vy * Math.sin(o.psi)) * c + (o.vx * Math.sin(o.psi) + o.vy * Math.cos(o.psi)) * s });
  }
  const free = (side, from = -2.5, to = 6) => !near.some(n => n.ahead > from && n.ahead < to && Math.abs(n.lat - side) < 1.4);
  const fits = o => [6, 14].every(j => { const p = pts[(b.li + j) % N], q = normalAt(pts, (b.li + j) % N), e = o + Math.sign(o) * 0.6;   // kart in that lane stays on the asphalt
    return onTrack(p[0] + q[0] * e, p[1] + q[1] * e); });
  let lane = b.lane, cap = Infinity, attack = false;
  const inPath = near.filter(n => n.ahead > 0 && Math.abs(n.lat - b.laneCur) < 1.35).sort((x, y) => x.ahead - y.ahead)[0];
  if (inPath) {
    const want = 2.4 + sp * (0.32 - 0.14 * agg);   // centre-to-centre gap (kart length 1.9 m): ~0.25-0.3 s at racing speed
    cap = Math.max(0, inPath.ov + (inPath.ahead - want) * 1.2);
    if (inPath.ahead < 12 + 8 * agg && inPath.ov < sp + 0.3 + agg) {   // catching it: look for a way past
      const side = (agg > 0.3 ? [inside * 1.5, -inside * 1.5] : [inPath.lat > 0 ? -1.3 : 1.3, inPath.lat > 0 ? 1.3 : -1.3]).find(sd => free(sd) && fits(sd));   // aggressive: inside first
      if (side != null) { lane = side; attack = true; }
    }
  }
  const beside = near.filter(n => Math.abs(n.ahead) < 2.3 && Math.abs(n.lat) < 2.4);
  if (!attack && agg > 0) {   // defend: someone closing from behind and not yet alongside -> one move to cover their side
    const braking = v[(b.li + 12) % N] < v[b.li] - 1.5;   // only into a braking zone: that's where passes happen
    const chaser = braking && near.find(n => n.ahead < -2.3 && n.ahead > -6 && n.ov > sp + 0.3 && Math.abs(n.lat) < 2.5);
    if (chaser && !beside.length && free(Math.sign(chaser.lat) * agg * 1.1, -2, 3)) lane = Math.sign(chaser.lat) * agg * 1.1;
  }
  for (const n of beside) {   // alongside: never steer into them; squeezed -> ease away
    if (Math.sign(lane - b.laneCur) === Math.sign(n.lat)) lane = b.laneCur;
    if (Math.abs(n.lat) < 1.5) lane = b.laneCur - Math.sign(n.lat) * 0.4;
  }
  const rate = 1.5 + 1.5 * agg;
  b.laneCur += Math.max(-dt * rate, Math.min(dt * rate, lane - b.laneCur));
  const look = Math.round(2 + sp * 0.15), t = (b.li + look) % N, n = normalAt(pts, t);
  let o = b.laneCur;
  if (o && !onTrack(pts[t][0] + n[0] * (o + Math.sign(o) * 0.6), pts[t][1] + n[1] * (o + Math.sign(o) * 0.6))) o = b.laneCur = 0;
  const dx = pts[t][0] + n[0] * o - k.x, dy = pts[t][1] + n[1] * o - k.y;
  const ahead = dx * c + dy * s, lat = -dx * s + dy * c;
  const delta = Math.atan(2 * lat / (ahead * ahead + lat * lat) * (P.a + P.b));   // steer angle that arcs onto the target
  const steer = Math.max(-1, Math.min(1, delta / P.maxSteer));
  const push = b.skill * (attack ? 1 + 0.06 * agg : 1);   // attacking: brake later, carry more speed (and risk it)
  const vt = Math.min(cap, v[(b.li + 2) % N] * push, v[(b.li + 6) % N] * push), err = vt - sp;
  b.stuck = sp < 1 ? (b.stuck || 0) + dt : 0;
  if (far > 400) b.stuck = 9;   // 20 m away (no way back): reset now
  if (b.stuck > 3) {   // spun / beached / lost: put it back on the line, pointing the right way
    const p = pts[b.li], q = pts[(b.li + 1) % N];
    Object.assign(k, { x: p[0], y: p[1], psi: Math.atan2(q[1] - p[1], q[0] - p[0]), vx: 0, vy: 0, r: 0, steer: 0 });
    b.stuck = 0; b.laneCur = 0;
  }
  return { steer, throttle: err > 0 ? Math.min(1, 0.35 + err * 1.5) : 0, brake: err < -0.4 ? Math.min(1, -err * 0.5) : 0 };
}

// Each bot's own line: [edge margin m, apex shift m]. Middle, tight-late, wide-early, ...
const BOT_LINES = [[1.0, 0], [0.7, 4], [1.3, -3], [0.8, 7], [1.1, -6], [0.6, 2], [1.4, 5]];

// Kart-to-kart contact: two circles per kart, push apart + inelastic bump (no spin transfer).
// ponytail: circles, not boxes; fine for rental-kart bumping, use OBB if side-by-side contact looks wrong
function collide(a, Pa, b, Pb) {
  let hit = false;
  const ca = Math.cos(a.psi), sa = Math.sin(a.psi), cb = Math.cos(b.psi), sb = Math.sin(b.psi), R = 0.62;
  for (const ua of [-0.45, 0.45]) for (const ub of [-0.45, 0.45]) {
    const ax = a.x + ca * ua, ay = a.y + sa * ua, bx = b.x + cb * ub, by = b.y + sb * ub;
    let dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
    if (d >= 2 * R || d < 1e-6) continue;
    hit = true; dx /= d; dy /= d;
    const push = (2 * R - d) / 2;
    a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
    const Va = [a.vx * ca - a.vy * sa, a.vx * sa + a.vy * ca], Vb = [b.vx * cb - b.vy * sb, b.vx * sb + b.vy * cb];
    const vrel = (Va[0] - Vb[0]) * dx + (Va[1] - Vb[1]) * dy;
    if (vrel > 0) {
      const j = 1.3 * vrel / (1 / Pa.m + 1 / Pb.m);
      Va[0] -= j / Pa.m * dx; Va[1] -= j / Pa.m * dy; Vb[0] += j / Pb.m * dx; Vb[1] += j / Pb.m * dy;
      a.vx = Va[0] * ca + Va[1] * sa; a.vy = -Va[0] * sa + Va[1] * ca;
      b.vx = Vb[0] * cb + Vb[1] * sb; b.vy = -Vb[0] * sb + Vb[1] * cb;
    }
  }
  return hit;
}

if (typeof module !== 'undefined') module.exports = { resample, normalAt, idealLine, speedProfile, nearestIdx, trackProgress, botInput, collide, BOT_LINES, MIN_LINE_R, fastLine };
