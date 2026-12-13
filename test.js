// Physics sanity check for every kart: node test.js
const assert = require('assert');
const { createKart, step } = require('./physics.js');
const { KARTS, kartParams } = require('./karts.js');
const dt = 1 / 480, asphalt = { grip: 1, roll: 1 }, grass = { grip: 0.5, roll: 6 };
const run = (k, P, inp, t, surf = asphalt, each) => { for (let i = 0; i < t / dt; i++) { step(k, inp, surf, dt, P); each && each(k); } };
const idle = { steer: 0, throttle: 0, brake: 0 }, gas = { steer: 0, throttle: 1, brake: 0 };

for (const cfg of KARTS) {
  const P = kartParams(cfg), tag = cfg.name;

  let k = createKart(0, 0, 0);
  run(k, P, idle, 2);
  assert.strictEqual(Math.hypot(k.x, k.y), 0, `${tag}: parked kart moved`);

  // Top speed hits the governor/gearing target (power is enough), dead straight
  // ...and the engine note follows the pedal: rpm rises with speed, never drops while accelerating
  let t60 = null, t = 0, rpm20 = 0, rpm45 = 0, minRpmAfterLaunch = Infinity;
  run(k, P, gas, 40, asphalt, k => {
    t += dt; const kmh = k.vx * 3.6;
    if (t60 === null && kmh >= 50) t60 = t;
    if (!rpm20 && kmh >= 20) rpm20 = k.rpm;
    if (!rpm45 && kmh >= 45) rpm45 = k.rpm;
    if (t > 0.5) minRpmAfterLaunch = Math.min(minRpmAfterLaunch, k.rpm);
  });
  assert(rpm45 > rpm20 + 300, `${tag}: rpm flat with speed (${rpm20} -> ${rpm45})`);
  assert(minRpmAfterLaunch > P.E.clutch, `${tag}: rpm sagged below clutch while accelerating`);
  const vtop = k.vx * 3.6;
  assert(Math.abs(vtop - cfg.vTop) < cfg.vTop * 0.1, `${tag}: top ${vtop} vs ${cfg.vTop}`);
  assert(Math.abs(k.y) < 1e-9 && Math.abs(k.r) < 1e-9, `${tag}: drifted on a straight`);

  const x0 = k.x;
  run(k, P, { steer: 0, throttle: 0, brake: 1 }, 15);
  assert.strictEqual(k.vx, 0, `${tag}: did not stop`);
  run(k, P, idle, 2);
  assert(k.rpm < P.E.idle * 1.05, `${tag}: rpm ${k.rpm} not back to idle`);
  const stop = k.x - x0;
  assert(stop > 10 && stop < 100, `${tag}: braking distance ${stop}`);

  // Cornering at 45 km/h, full lock, half throttle: grip-limited, no spin
  k = createKart(0, 0, 0);
  run(k, P, gas, 20, asphalt, k => { if (k.vx > 12.5) k.vx = 12.5; });
  let maxA = 0, pv = null;
  run(k, P, { steer: 1, throttle: 0.5, brake: 0 }, 3, asphalt, k => {
    const c = Math.cos(k.psi), s = Math.sin(k.psi), v = [k.vx * c - k.vy * s, k.vx * s + k.vy * c];
    if (pv) maxA = Math.max(maxA, Math.hypot(v[0] - pv[0], v[1] - pv[1]) / dt);
    pv = v;
  });
  assert(k.r > 0, `${tag}: should yaw right`);
  assert(maxA < cfg.mu * 9.81 * 1.05, `${tag}: accel ${maxA / 9.81} g over grip`);
  assert(maxA > 0.9 * 9.81, `${tag}: corners only ${maxA / 9.81} g`);
  assert(Math.abs(k.vy) < 2.5, `${tag}: spun out, vy ${k.vy}`);

  // Full brake in a straight line: no lock-up, no rotation
  k = createKart(0, 0, 0);
  run(k, P, gas, 6);
  let locked = false;
  run(k, P, { steer: 0, throttle: 0, brake: 1 }, 6, asphalt, k => { locked ||= k.locked; });
  assert(!locked, `${tag}: full brake locks the rear in a straight line`);
  assert(Math.abs(k.psi) < 1e-6, `${tag}: straight braking rotated the kart`);

  // Even if the rear does lock (brakes 2x too strong), it slides straight instead of spinning
  k = createKart(0, 0, 0);
  run(k, P, gas, 6);
  run(k, { ...P, brake: P.brake * 2 }, { steer: 0, throttle: 0, brake: 1 }, 6);
  assert(k.vx === 0 && Math.abs(k.psi) < 1e-6, `${tag}: locked straight-line stop spun`);

  // Braking into a corner at 43 km/h must not spin it around: on the keyboard (all-or-nothing keys, so 60% brake at
  // full lock or full brake at half lock), and with a controller trail-braking sensibly (half lock, 60% brake) or
  // coasting at full lock. (Full brake while turning on a controller locks the rear and spins it, as a real kart does.)
  k = createKart(0, 0, 0);
  run(k, P, gas, 20, asphalt, k => { if (k.vx > 12) k.vx = 12; });
  let beta = 0;   // sideslip: angle between where the kart points and where it goes
  const k0 = JSON.parse(JSON.stringify(k));
  for (const inp of [{ steer: 1, throttle: 0, brake: 0.6, assist: true }, { steer: 0.5, throttle: 0, brake: 1, assist: true },
                     { steer: 0.5, throttle: 0, brake: 0.6 }, { steer: 1, throttle: 0, brake: 0 }]) {
    const q = JSON.parse(JSON.stringify(k0));
    run(q, P, inp, 2.5, asphalt, k => { if (Math.hypot(k.vx, k.vy) > 2) beta = Math.max(beta, Math.abs(Math.atan2(k.vy, k.vx))); });
  }
  assert(beta < 0.3, `${tag}: spun under trail braking, sideslip ${(beta * 57.3).toFixed(0)} deg`);

  const a = createKart(0, 0, 0), b = createKart(0, 0, 0);
  run(a, P, gas, 10); run(b, P, gas, 10, grass);
  assert(b.vx < a.vx * 0.85, `${tag}: grass not slower`);

  console.log(`${tag.padEnd(44)} trail-brake slip ${(beta * 57.3).toFixed(0)}°  top ${vtop.toFixed(0)} km/h  0-50 ${t60.toFixed(1)} s  brake ${stop.toFixed(0)} m  peak ${(maxA / 9.81).toFixed(2)} g  rpm ${rpm20.toFixed(0)}->${rpm45.toFixed(0)}`);
}
console.log('physics ok');

// Bots: lap every built-in track on the asphalt, at every skill level, and survive racing each other
const { TRACKS, catmullRom, trackPts } = require('./tracks.js');
const { resample, idealLine, speedProfile, trackProgress, botInput, collide } = require('./bots.js');
for (const def of TRACKS.filter(d => !d.metric)) {   // your Dhaka tracks: full checks (world tracks: see the end)
  const m = def.widthM / def.widthPx, centre = resample(catmullRom(trackPts(def)).map(([x, y]) => [x * m, y * m]), 0.5);
  const offTrack = (x, y) => Math.sqrt(Math.min(...centre.map(p => (p[0] - x) ** 2 + (p[1] - y) ** 2))) > def.widthM / 2;
  for (const cfg of [KARTS[0], KARTS[6]]) {
    const P = kartParams(cfg), pts = idealLine(def), line = { pts, v: speedProfile(pts, P) }, N = pts.length;
    const a0 = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
    const bots = [0.85, 0.93, 1.0].map((skill, i) => ({
      k: createKart(pts[N - 6 - 4 * i][0], pts[N - 6 - 4 * i][1], a0), skill, lane: 0, laneCur: 0, idx: null, lap: 0 }));
    const ks = bots.map(b => b.k);
    let offs = 0, samples = 0, laps = [];
    for (let f = 0; f < 240 * 60; f++) {
      const inps = bots.map(b => botInput(b, line, P, ks, (x, y) => !offTrack(x, y), 1 / 60));
      for (let s = 0; s < 8; s++) {
        bots.forEach((b, i) => step(b.k, inps[i], asphalt, dt, P));
        for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) collide(ks[i], P, ks[j], P);
      }
      if (f % 30 === 0) { offs += ks.filter(k => offTrack(k.x, k.y)).length; samples += ks.length; }
      bots.forEach((b, i) => { const l = b.lap; trackProgress(b, pts); if (b.lap === 3 && l === 2) laps[i] = f / 60; });
      if (bots.every(b => b.lap >= 3)) break;
    }
    const lapLen = N;
    console.log(`${def.id.padEnd(6)} ${cfg.id.padEnd(9)} bots finished 2 laps: ${bots.map(b => b.lap >= 3 ? 'yes' : 'NO').join('/')}  off track ${(100 * offs / samples).toFixed(1)}%  avg speed ${bots.map((b, i) => laps[i] ? (2 * lapLen / laps[i] * 3.6).toFixed(0) + 'km/h' : '-').join('/')}`);
    assert(bots.every(b => b.lap >= 3), `${def.id} ${cfg.id}: a bot didn't finish 2 laps`);
    assert(offs < samples * 0.05, `${def.id} ${cfg.id}: bots off track ${offs}/${samples}`);   // 3-kart pack: bumping wide in the hairpins happens
    // the line itself must be drivable: one bot alone, flat out at Hard, stays on the asphalt
    const solo = { k: createKart(pts[N - 6][0], pts[N - 6][1], a0), skill: 1, lane: 0, laneCur: 0, idx: null, lap: 0 };
    let soff = 0, ss = 0;
    for (let f = 0; f < 240 * 60 && solo.lap < 3; f++) {
      const inp = botInput(solo, line, P, [solo.k], (x, y) => !offTrack(x, y), 1 / 60);
      for (let s = 0; s < 8; s++) step(solo.k, inp, asphalt, dt, P);
      trackProgress(solo, pts);
      // off = kart centre > 0.5 m past the edge (a wheel on the verge is fine: the tyre wall is 0.6 m out)
      if (f % 30 === 0) { soff += Math.sqrt(Math.min(...centre.map(p => (p[0] - solo.k.x) ** 2 + (p[1] - solo.k.y) ** 2))) > def.widthM / 2 + 0.5; ss++; }
    }
    console.log(`${''.padEnd(16)} solo bot off track ${(100 * soff / ss).toFixed(1)}%`);
    assert(solo.lap >= 3 && soff < ss * 0.01, `${def.id} ${cfg.id}: racing line not drivable solo (${soff}/${ss} off)`);
  }
}
console.log('bots ok');

// Analysis: corners found, segment times add up to the lap, angel is faster than a Hard bot, coaching ranks losses
const { findCorners, lapStats, coach, angelLap, simLap, perMetre } = require('./analysis.js');
for (const def of TRACKS.filter(d => !d.metric)) {   // your Dhaka tracks: full checks (world tracks: see the end)
  const m = def.widthM / def.widthPx, centre = resample(catmullRom(trackPts(def)).map(([x, y]) => [x * m, y * m]), 0.5);
  const onTrack = (x, y) => centre.some(p => (p[0] - x) ** 2 + (p[1] - y) ** 2 < (def.widthM / 2) ** 2);
  const P = kartParams(KARTS[0]), pts = idealLine(def), track = findCorners(pts);
  const corners = track.segs.filter(s => s.apex != null).length;
  assert(corners >= 4, `${def.id}: only ${corners} corners found`);
  const angel = angelLap(def, P, onTrack, idealLine);
  // reference: an untuned bot (plain speed profile) at 97%; at 100% it clips the hairpin verges and the strict lap check fails
  const hard = simLap({ pts, v: speedProfile(pts, P) }, P, 0.97, onTrack);
  assert(angel && hard.time && angel.time < hard.time, `${def.id}: angel ${angel?.time} not faster than hard bot ${hard.time}`);
  const A = lapStats(angel.log, track, angel.time), H = lapStats(hard.log, track, hard.time);
  const sum = A.segs.reduce((s, x) => s + x.time, 0);
  assert(Math.abs(sum - A.total) < 0.05 && Math.abs(A.sectors.reduce((a, b) => a + b) - A.total) < 0.05, `${def.id}: splits don't add up`);
  const tel = perMetre(angel.log, pts.length, angel.time);
  assert(tel.v.length === pts.length && tel.t.every((x, i) => i === 0 || x >= tel.t[i - 1]) && tel.t.at(-1) <= angel.time, `${def.id}: telemetry not monotonic`);
  const tips = coach(H, A);
  assert(tips.length === corners && tips[0].lost >= tips.at(-1).lost, `${def.id}: coaching not ranked`);
  console.log(`${def.id.padEnd(6)} ${corners} corners  angel ${angel.time.toFixed(2)} s  hard bot ${hard.time.toFixed(2)} s  biggest loss ${tips[0].name} +${tips[0].lost.toFixed(2)} s: ${tips[0].why.join('; ') || '-'}`);
}
console.log('analysis ok');

// Aggressive race: 7 bots, each on its own tuned line, bumping and diving; all finish 2 laps, rarely spin, stay on track
const { BOT_LINES, normalAt } = require('./bots.js');
const { tuneSpeeds } = require('./analysis.js');
for (const def of TRACKS.filter(d => !d.metric)) {   // your Dhaka tracks: full checks (world tracks: see the end)
  const m = def.widthM / def.widthPx, cl = resample(catmullRom(trackPts(def)).map(([x, y]) => [x * m, y * m]), 1);
  const centre = resample(cl, 0.5), onTrack = (x, y) => centre.some(p => (p[0] - x) ** 2 + (p[1] - y) ** 2 < (def.widthM / 2) ** 2);
  const P = kartParams(KARTS[0]), ref = idealLine(def);
  const bots = BOT_LINES.map(([mg, sh], i) => {
    const line = tuneSpeeds(idealLine(def, mg, sh), P, onTrack, 15)?.line;
    assert(line, `${def.id}: bot line ${i} never got a clean lap`);
    const j = cl.length - (4 + Math.floor(i / 2) * 4), p = cl[j], q = cl[j + 1], [nx, ny] = normalAt(cl, j), side = i % 2 ? -1.4 : 1.4;
    return { k: createKart(p[0] + nx * side, p[1] + ny * side, Math.atan2(q[1] - p[1], q[0] - p[0])), line, skill: 1 - 0.06 * i / 6, agg: 1, lane: 0, laneCur: 0, li: null, idx: null, lap: 0, resets: 0 };
  });
  const ks = bots.map(b => b.k); let offs = 0, samples = 0, hits = 0;
  for (let f = 0; f < 60 * 300 && !bots.every(b => b.lap >= 3); f++) {
    const inps = bots.map(b => { const s = b.stuck; const r = botInput(b, b.line, P, ks, onTrack, 1 / 60); if (s > 2.9 && b.stuck === 0) b.resets++; return r; });
    for (let s = 0; s < 8; s++) { bots.forEach((b, i) => step(b.k, inps[i], asphalt, dt, P)); for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) if (collide(ks[i], P, ks[j], P)) hits++; }
    bots.forEach(b => trackProgress(b, ref));
    if (f % 30 === 0) { offs += ks.filter(k => !onTrack(k.x, k.y)).length; samples += 7; }
  }
  const resets = bots.reduce((a, b) => a + b.resets, 0);
  console.log(`${def.id.padEnd(6)} aggressive race: laps ${bots.map(b => b.lap - 1).join('/')}  contact substeps ${hits}  resets ${resets}  off ${(100 * offs / samples).toFixed(1)}%`);
  assert(bots.every(b => b.lap >= 3), `${def.id}: a bot didn't finish`);
  assert(resets <= 2 && offs < samples * 0.06 && hits > 0, `${def.id}: aggressive race went wrong`);
}
console.log('aggressive bots ok');

// World tracks (OSM / TUMFTM centerlines): the racing line is drivable solo, and a fast lap can be tuned on it
const { simLap: simLapW, tuneSpeeds: tuneW } = require('./analysis.js');
for (const def of TRACKS.filter(d => d.metric)) {
  const cl = resample(catmullRom(trackPts(def)), 1), G = new Map(), r2 = (def.widthM / 2) ** 2;
  for (const p of resample(cl, 0.5)) { const k = Math.floor(p[0] / 10) + ',' + Math.floor(p[1] / 10); (G.get(k) ?? G.set(k, []).get(k)).push(p); }
  const near = (x, y, r2) => { for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const p of G.get((Math.floor(x / 10) + dx) + ',' + (Math.floor(y / 10) + dy)) ?? []) if ((p[0] - x) ** 2 + (p[1] - y) ** 2 < r2) return true; return false; };
  const onTrack = (x, y) => near(x, y, r2);
  const P = kartParams(KARTS[0]), pts = idealLine(def);
  assert(Math.abs(cl.length - def.lapM) < def.lapM * 0.02, `${def.id}: centreline ${cl.length} m vs ${def.lapM} m`);
  const solo = simLapW({ pts, v: speedProfile(pts, P) }, P, 0.9, (x, y) => near(x, y, (def.widthM / 2 + 0.5) ** 2));
  const fast = tuneW(pts, P, onTrack, 12);
  console.log(`${def.id.padEnd(12)} ${String(def.lapM).padStart(5)} m  solo 90% ${solo.time ? solo.time.toFixed(1) + ' s' : 'FAIL at ' + solo.failAt}  tuned ${fast ? fast.time.toFixed(1) + ' s (' + (def.lapM / fast.time * 3.6).toFixed(0) + ' km/h avg)' : 'none'}`);
  assert(solo.time && fast, `${def.id}: no clean lap`);
}
console.log('world tracks ok');
