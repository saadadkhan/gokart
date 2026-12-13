// Kart dynamics: planar dynamic bicycle model.
// - Pacejka-style lateral tyre force (peak around 8 degrees of slip)
// - longitudinal load transfer (brake -> front, throttle -> rear)
// - rear-only drive and brakes, like a real kart (no front brakes, solid rear axle)
// - friction circle on the rear: braking or driving hard leaves less side grip
// - engine torque curve + inertia, centrifugal clutch or torque converter, fixed final drive (no gearbox)
// - aero drag and rolling resistance
// Units are SI. Body frame: x forward, y sideways, r yaw rate. In screen coords (y down), positive steer turns right.
// Parameters P come from karts.js (kartParams).

// Piecewise-linear torque curve lookup, 0 outside the curve
function engineTorque(E, rpm) {
  const c = E.curve;
  if (rpm <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (rpm <= c[i][0]) {
    const [r0, t0] = c[i - 1], [r1, t1] = c[i];
    return t0 + (t1 - t0) * (rpm - r0) / (r1 - r0);
  }
  return 0;
}

function createKart(x, y, heading) {
  return { x, y, psi: heading, vx: 0, vy: 0, r: 0, ax: 0, steer: 0, rpm: 1400, slip: 0, sliding: false };
}

// Pacejka lateral force. stiff scales cornering stiffness (wider rear tyres = stiffer).
const tyre = (alpha, Fz, mu, P, stiff = 1) => -mu * Fz * Math.sin(P.C * Math.atan(P.B * stiff * alpha));
// Tyre load sensitivity: grip per newton drops as load rises (Fz0 = static load), so weight transfer
// helps the loaded axle less than it hurts the unloaded one.
const loadMu = (Fz, Fz0, P) => Math.max(0.5, 1 - P.loadSens * (Fz / Fz0 - 1));

// input: {steer -1..1, throttle 0..1, brake 0..1}; surface: {grip, roll} multipliers
function step(k, input, surface, dt, P) {
  const g = 9.81, L = P.a + P.b, v = Math.hypot(k.vx, k.vy);

  // Steering rack with rate limit. Full lock at any speed, like the real kart (a hairpin needs it). Keyboard
  // steering is all-or-nothing, so it sets input.assist: the lock is capped at what the front tyres can use
  // (the angle for the tightest arc the grip allows, L*a/v^2, plus up to ~6 deg of slip, less on the brakes so
  // all-or-nothing keys don't lock the rear and spin it), so slow corners and hairpins still get full lock.
  const grip = P.mu * P.frontGrip * 9.81 * surface.grip;
  const lock = input.assist ? Math.min(P.maxSteer, (P.a + P.b) * grip / Math.max(v * v, 1) + 0.1 * (1 - input.brake)) : P.maxSteer;
  const target = input.steer * lock;
  k.steer += Math.max(-P.steerRate * dt, Math.min(P.steerRate * dt, target - k.steer));

  // Vertical loads with longitudinal weight transfer
  const mu = P.mu * surface.grip;
  const Fzf = Math.max(0, P.m * g * P.b / L - P.m * k.ax * P.h / L);
  const Fzr = P.m * g - Fzf, Fzf0 = P.m * g * P.b / L, Fzr0 = P.m * g - Fzf0;

  // Slip angles (velocity floor keeps it stable near standstill)
  const cd = Math.cos(k.steer), sd = Math.sin(k.steer);
  const vfLat = k.vy + P.a * k.r;
  const vfx = k.vx * cd + vfLat * sd, vfy = -k.vx * sd + vfLat * cd;
  const af = Math.atan(vfy / Math.max(Math.abs(vfx), 1.5));
  const ar = Math.atan((k.vy - P.b * k.r) / Math.max(Math.abs(k.vx), 1.5));

  // Engine with inertia. The driver's throttle sets the rpm the engine wants; the centrifugal clutch (and the
  // torque converter, if fitted) let it rev above the axle. Once the axle turns the engine faster, they are locked.
  const E = P.E, thr = input.throttle, last = E.curve[E.curve.length - 1][0], gov = E.curve[E.curve.length - 2][0];
  const wheelRpm = Math.abs(k.vx) / P.rr * 60 / (2 * Math.PI), axleTop = wheelRpm * P.ratio;
  const free = E.launch + (gov - E.launch) * Math.min(1, axleTop / gov);   // slip shrinks as the kart speeds up
  const want = Math.max(axleTop, E.idle + (free - E.idle) * thr);
  const rate = (want > k.rpm ? E.revUp : E.revDown) * dt;
  k.rpm = Math.min(last, Math.max(axleTop, E.idle * 0.9, k.rpm + Math.max(-rate, Math.min(rate, want - k.rpm))));
  const ratio = E.cvt ? Math.min(P.ratio * E.cvt, Math.max(P.ratio, k.rpm / Math.max(wheelRpm, 1e-3))) : P.ratio;
  const muR = mu * loadMu(Fzr, Fzr0, P), cap = muR * Fzr;
  let drive = k.rpm >= E.clutch ? thr * engineTorque(E, k.rpm) * ratio * P.eta / P.rr : 0;
  if (thr === 0 && axleTop > E.clutch && k.vx > 0) drive = -E.engBrake * P.ratio / P.rr;
  drive = Math.max(-cap, Math.min(cap, drive));

  // Rear axle (brakes are rear-only on a kart). Rolling: drive/brake share the friction circle with cornering.
  // Locked (brake demand > grip): the tyres slide, and sliding friction opposes the contact patch's velocity in
  // every direction, so a locked rear still resists sideways sliding and goes straight if you don't steer.
  const brk = input.brake * P.brake;
  const vrx = k.vx, vry = k.vy - P.b * k.r, vr = Math.hypot(vrx, vry);
  const locked = brk > cap && vr > 0.5;
  if (locked) drive = 0;
  const use = locked ? 1 : Math.min(1, Math.max(Math.abs(drive), brk) / Math.max(cap, 1e-6));
  const Fyf = tyre(af, Fzf, mu * P.frontGrip * loadMu(Fzf, Fzf0, P), P);
  const Fxr = locked ? -cap * vrx / vr : 0;
  const Fyr = locked ? -cap * vry / vr : tyre(ar, Fzr, muR, P, P.rearStiff) * Math.sqrt(1 - use * use);

  const drag = 0.5 * 1.2 * P.CdA * v;
  const Fx = drive + Fxr - Fyf * sd - drag * k.vx;
  const Fy = Fyf * cd + Fyr - drag * k.vy;
  const Mz = P.a * Fyf * cd - P.b * Fyr;

  k.vx += (Fx / P.m + k.r * k.vy) * dt;
  k.vy += (Fy / P.m - k.r * k.vx) * dt;
  k.r += Mz / P.Iz * dt;

  // Brakes + rolling resistance oppose motion but never push the kart backwards
  const resist = (locked ? 0 : Math.min(brk, cap)) + P.crr * surface.roll * P.m * g;
  const dv = resist / P.m * dt;
  const sgn = Math.sign(k.vx);
  k.vx = Math.abs(k.vx) <= dv ? 0 : k.vx - sgn * dv;

  // Smoothed longitudinal accel drives next step's load transfer (chassis/tyre lag)
  const axNow = Fx / P.m - sgn * resist / P.m;
  k.ax += (axNow - k.ax) * Math.min(1, dt * 15);

  const c = Math.cos(k.psi), s = Math.sin(k.psi);
  k.x += (k.vx * c - k.vy * s) * dt;
  k.y += (k.vx * s + k.vy * c) * dt;
  k.psi += k.r * dt;
  k.slip = locked ? 2 : Math.max(Math.abs(ar) / 0.1, Math.abs(af) / 0.14, use / 0.9);
  k.locked = locked;
  k.sliding = v > 3 && k.slip > 1;
}

if (typeof module !== 'undefined') module.exports = { createKart, step, engineTorque };
