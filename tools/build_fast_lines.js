// Minimum-lap-time racing lines for the Dhaka tracks -> fastlines.js
//   node tools/build_fast_lines.js [trackId ...]      (default: xtreme-acw courtside; a few minutes per track)
//
// 1. The kart's real capability is measured from physics.js: full-throttle acceleration at every speed, full-brake decel.
// 2. Quasi-steady lap time: corner speed from grip (friction ellipse with the longitudinal limits) and the kart's
//    tightest turn (MIN_LINE_R); then forward (acceleration) and backward (braking) passes. The line = sideways offset
//    from the centreline every metre, moved by smooth bumps (coordinate descent) while the lap time falls. All four
//    wheels stay on the asphalt.
// 3. That model's grip and bump width are not known exactly, so 12 combinations are tried and each line is driven in
//    the full physics (tuneSpeeds: the angel's search). The fastest is then refined in the physics directly: a bump is
//    kept only if the simulated lap gets faster.
// Line geometry only: at run time the speeds are re-tuned for your weight / the weather.
const K = __dirname + '/../';
const { KARTS, kartParams } = require(K + 'karts.js');
const { createKart, step } = require(K + 'physics.js');
const { TRACKS, catmullRom, trackPts } = require(K + 'tracks.js');
const { resample, idealLine, normalAt, MIN_LINE_R } = require(K + 'bots.js');
const { tuneSpeeds } = require(K + 'analysis.js');
const fs = require('fs');

function capability(P) {
  const k = createKart(0, 0, 0), acc = []; let t = 0, nextV = 0;
  while (t < 60 && k.vx < P.vTop / 3.6 - 0.3) {
    const v0 = k.vx; step(k, { steer: 0, throttle: 1, brake: 0 }, { grip: 1, roll: 1 }, 1 / 480, P); t += 1 / 480;
    if (k.vx >= nextV) { acc[Math.round(nextV)] = (k.vx - v0) * 480; nextV++; }
  }
  const b = createKart(0, 0, 0); b.vx = 12; b.rpm = 3000; let tb = 0;
  while (b.vx > 6) { step(b, { steer: 0, throttle: 0, brake: 1 }, { grip: 1, roll: 1 }, 1 / 480, P); tb += 1 / 480; }
  return { acc: v => Math.max(0, acc[Math.min(acc.length - 1, Math.max(0, Math.floor(v)))] ?? 0), brk: 6 / tb, vmax: P.vTop / 3.6 };
}

function qss(pts, C, ay) {
  const N = pts.length, k = new Float64Array(N), ds = new Float64Array(N), v = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = pts[(i - 2 + N) % N], b = pts[i], c = pts[(i + 2) % N], n = pts[(i + 1) % N];
    const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ac = Math.hypot(c[0] - a[0], c[1] - a[1]);
    k[i] = 2 * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (ab * bc * ac + 1e-9);
    ds[i] = Math.hypot(n[0] - b[0], n[1] - b[1]);
  }
  let pen = 0;
  for (let i = 0; i < N; i++) { if (k[i] > 1 / MIN_LINE_R) pen += (k[i] - 1 / MIN_LINE_R) * 50; v[i] = Math.min(C.vmax, Math.sqrt(ay / Math.max(k[i], 1e-6))); }
  const lat = i => Math.max(0, 1 - (v[i] * v[i] * k[i] / ay) ** 2);
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < N; i++) { const n = (i + 1) % N; v[n] = Math.min(v[n], Math.sqrt(v[i] ** 2 + 2 * ds[i] * C.acc(v[i]) * Math.sqrt(lat(i)))); }
  for (let pass = 0; pass < 2; pass++) for (let p = N - 1; p >= 0; p--) { const i = (p + 1) % N; v[p] = Math.min(v[p], Math.sqrt(v[i] ** 2 + 2 * ds[p] * C.brk * Math.sqrt(lat(i)))); }
  let t = 0; for (let i = 0; i < N; i++) t += 2 * ds[i] / (v[i] + v[(i + 1) % N]);
  return t + pen;
}

function build(def, P) {
  const m = def.widthM / def.widthPx, c = resample(catmullRom(trackPts(def)).map(([x, y]) => [x * m, y * m]), 1);
  const N = c.length, n = c.map((_, i) => normalAt(c, i)), lim = def.widthM / 2 - P.width / 2 - 0.02, C = capability(P);
  const cl = resample(c, 0.5), r2 = (def.widthM / 2) ** 2;
  const onTrack = (x, y) => cl.some(p => (p[0] - x) ** 2 + (p[1] - y) ** 2 < r2);
  const pts = al => c.map((p, i) => [p[0] + n[i][0] * al[i], p[1] + n[i][1] * al[i]]);
  const drive = (al, it = 60) => tuneSpeeds(resample(pts(al), 1), P, onTrack, it)?.time ?? Infinity;
  // start: the min-curvature line's offsets
  const il = idealLine(def, P.width / 2), al0 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let b = 0, bd = Infinity;
    for (let j = 0; j < il.length; j++) { const d = (il[j][0] - c[i][0]) ** 2 + (il[j][1] - c[i][1]) ** 2; if (d < bd) { bd = d; b = j; } }
    al0[i] = Math.max(-lim, Math.min(lim, (il[b][0] - c[i][0]) * n[i][0] + (il[b][1] - c[i][1]) * n[i][1]));
  }
  const bumpAt = (al, ctr, W, d) => { for (let j = -W; j <= W; j++) { const i = (ctr + j + N) % N; al[i] += d * 0.5 * (1 + Math.cos(Math.PI * j / W)); } };
  const inside = al => al.every(x => Math.abs(x) <= lim);
  let best = { time: drive(al0), al: al0, how: 'min-curvature' };
  console.log(`${def.id}: min-curvature line ${best.time.toFixed(3)} s`);
  for (const g of [0.75, 0.9, 1.0, 1.1]) for (const W of [4, 6, 9]) {
    const ay = P.mu * g * 9.81, al = Float64Array.from(al0); let t = qss(pts(al), C, ay);
    for (const d of [0.4, 0.2, 0.1, 0.05]) for (let round = 0; round < 6; round++) {
      let better = false;
      for (let ctr = 0; ctr < N; ctr += 2) for (const sg of [1, -1]) {
        const old = Float64Array.from(al); bumpAt(al, ctr, W, sg * d);
        const tt = inside(al) ? qss(pts(al), C, ay) : Infinity;
        if (tt < t - 1e-6) { t = tt; better = true; } else al.set(old);
      }
      if (!better) break;
    }
    const time = drive(al);
    console.log(`  grip ${g} bump ${W} m: model ${t.toFixed(2)} s, physics ${time.toFixed(3)} s`);
    if (time < best.time) best = { time, al, how: `model grip ${g}, bump ${W} m` };
  }
  // refine in the physics: bumps of 15 / 8 cm at each 3 m, kept only if the simulated lap is faster
  for (const d of [0.15, 0.08]) {
    let gained = 0;
    for (let ctr = 0; ctr < N; ctr += 3) for (const sg of [1, -1]) {
      const al = Float64Array.from(best.al); bumpAt(al, ctr, 5, sg * d);
      if (!inside(al)) continue;
      const time = drive(al);
      if (time < best.time - 1e-3) { gained += best.time - time; best = { time, al, how: best.how.replace(' + physics refine', '') + ' + physics refine' }; }
    }
    console.log(`  physics refine ${d * 100} cm: -${gained.toFixed(3)} s -> ${best.time.toFixed(3)} s`);
  }
  return { N, time: +best.time.toFixed(3), how: best.how, al: Array.from(best.al, x => +x.toFixed(3)) };
}

const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['xtreme-acw', 'courtside'];
const P = kartParams(KARTS[0]);
const file = K + 'fastlines.js';
let out = {};
try { out = require(file).FAST_LINES; } catch {}
for (const id of ids) out[id] = { ...build(TRACKS.find(t => t.id === id), P), kart: P.id, made: new Date().toISOString().slice(0, 10) };
fs.writeFileSync(file, `// Generated by tools/build_fast_lines.js: minimum-lap-time racing lines (offset from the centreline every metre, + = left).
// time = the lap the angel drove on it when built (${P.name}, 75 kg, dry).
const FAST_LINES = ${JSON.stringify(out)};
if (typeof module !== 'undefined') module.exports = { FAST_LINES };
`);
console.log('wrote fastlines.js');
