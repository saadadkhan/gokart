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
// b.agg (0..1) = aggression: looks further for a pass, dives to the inside of the next corner, follows closer (bumps),
// and defends by moving across on whoever is closing from behind.
function botInput(b, line, P, others, onTrack, dt) {
  const { pts, v } = line, N = pts.length, k = b.k, c = Math.cos(k.psi), s = Math.sin(k.psi), agg = b.agg ?? 0;
  b.li = nearestIdx(pts, b.li, k.x, k.y);
  const sp = Math.hypot(k.vx, k.vy);
  // which side is the inside of the next corner (+1 = the normalAt side)
  const tg = j => { const p = pts[(b.li + j) % N], q = pts[(b.li + j + 3) % N]; return [q[0] - p[0], q[1] - p[1]]; };
  const [t1, t2] = [tg(8), tg(22)], inside = Math.sign(t1[0] * t2[1] - t1[1] * t2[0]) || 1;
  let lane = b.lane, cap = Infinity, defend = null, attack = false;
  for (const o of others) {
    if (o === k) continue;
    const dx = o.x - k.x, dy = o.y - k.y, ahead = dx * c + dy * s, lat = -dx * s + dy * c;
    const ov = (o.vx * Math.cos(o.psi) - o.vy * Math.sin(o.psi)) * c + (o.vx * Math.sin(o.psi) + o.vy * Math.cos(o.psi)) * s;
    if (ahead > 0 && ahead < 12 + 8 * agg && Math.abs(lat) < 1.7 && ov < sp + 0.3 + agg) {
      attack = true;
      lane = agg > 0.3 ? inside * 1.5 : lat > 0 ? -1.3 : 1.3;               // aggressive: dive up the inside
      if (Math.sign(lane) === Math.sign(lat) && Math.abs(lat) < 1.2) lane = -lane;   // ...unless it's sitting there
      if (ahead < 4 - 2.2 * agg && Math.abs(lat) < 1.2) cap = Math.min(cap, Math.max(1.5, ov - 0.5 + agg));   // no room: follow (close = bump)
    } else if (agg > 0 && ahead < 0 && ahead > -8 && ov > sp + 0.3 && Math.abs(lat) < 2.5) defend = lat;   // someone closing behind
  }
  if (defend != null && lane === b.lane) lane = Math.sign(defend) * agg * 1.1;   // cover their side
  const rate = 1.5 + 1.5 * agg;
  b.laneCur += Math.max(-dt * rate, Math.min(dt * rate, lane - b.laneCur));
  const look = Math.round(2 + sp * 0.15), t = (b.li + look) % N, n = normalAt(pts, t);
  let o = b.laneCur;
  if (o && !onTrack(pts[t][0] + n[0] * (o + Math.sign(o) * 1.3), pts[t][1] + n[1] * (o + Math.sign(o) * 1.3))) o = b.laneCur = 0;
  const dx = pts[t][0] + n[0] * o - k.x, dy = pts[t][1] + n[1] * o - k.y;
  const ahead = dx * c + dy * s, lat = -dx * s + dy * c;
  const delta = Math.atan(2 * lat / (ahead * ahead + lat * lat) * (P.a + P.b));   // steer angle that arcs onto the target
  const steer = Math.max(-1, Math.min(1, delta / (P.maxSteer / (1 + sp / 10))));
  const push = b.skill * (attack ? 1 + 0.06 * agg : 1);   // attacking: brake later, carry more speed (and risk it)
  const vt = Math.min(cap, v[(b.li + 2) % N] * push, v[(b.li + 6) % N] * push), err = vt - sp;
  b.stuck = sp < 1 ? (b.stuck || 0) + dt : 0;
  if (b.stuck > 3) {   // spun / beached: put it back on the line, pointing the right way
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
