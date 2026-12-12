// Kart + engine configs.
// Official: Sodi weights / dimensions / wheel sizes (sodikart.com rental pages), Honda GX power & torque (Honda spec sheets).
// Estimated (marked "est"): wheelbase, CG, grip, drag area, governed rpm, gearing — Sodi doesn't publish these.

// strokes: 4 or 2 (sets the firing frequency of the synthesized sound).
// clutch: centrifugal clutch engagement rpm. launch: rpm the engine holds while the clutch / converter slips.
// cvt: torque-converter ratio range (Comet-style 2.7:1, common on rental karts, est.). rpm climbs from launch to the governor with speed.
// revUp / revDown: how fast rpm can change (rpm/s, engine inertia). engBrake: Nm of engine braking off-throttle.
// Torque curves [rpm, Nm]. Honda: peak torque @2500, rated power @3600 (SAE J1349 net); last point = governor cut.
const GX = { strokes: 4, idle: 1400, clutch: 2000, launch: 2800, cvt: 2.7, revUp: 5000, revDown: 3500, engBrake: 2 };
const ENGINES = {
  GX200: { ...GX, name: 'Honda GX200 196cc 4-stroke', curve: [[1400, 10.5], [2500, 12.4], [3600, 10.9], [4000, 9.6], [4200, 0]] },  // 4.1 kW, 12.4 Nm
  GX270: { ...GX, name: 'Honda GX270 270cc 4-stroke', curve: [[1400, 16.5], [2500, 19.1], [3600, 16.7], [4000, 14.8], [4200, 0]] }, // 6.3 kW, 19.1 Nm
  GX390: { ...GX, name: 'Honda GX390 389cc 4-stroke', curve: [[1400, 23.0], [2500, 26.5], [3600, 23.1], [4000, 20.5], [4200, 0]] }, // 8.7 kW, 26.5 Nm
  MAXEVO: { strokes: 2, idle: 2500, clutch: 4000, launch: 7000, revUp: 25000, revDown: 15000, engBrake: 4,
            name: 'Rotax 125 MAX evo 2-stroke (28 hp)', curve: [[3000, 7], [6000, 12], [9000, 16.5], [11500, 17.3], [13500, 12], [13800, 0]] }, // est. curve
};

// mass = official kart weight (no driver). length/width in m. vTop = gearing target at the governor (est).
const KARTS = [
  // Sodi GT5-R (predecessor of the SR5): 1913 mm, 153 kg with GX270 (sodikart.com). Width not published -> SR5's 1332 mm (est).
  // GX270 = the "9 HP" rental spec; ~64 km/h is a typical outdoor rental top speed. GX390 version: PalmerSport quotes 48 mph.
  { id: 'gt5r-270', color: 0xe11d2a, name: 'Sodi GT5-R · GX270 (9 HP)', mass: 153, length: 1.913, width: 1.332, engine: 'GX270', vTop: 64, rr: 0.14, mu: 1.3, CdA: 0.85 },
  { id: 'gt5r-390', color: 0x0f766e, name: 'Sodi GT5-R · GX390 (13 HP)', mass: 159, length: 1.913, width: 1.332, engine: 'GX390', vTop: 77, rr: 0.14, mu: 1.3, CdA: 0.85 },
  { id: 'rt10-270', color: 0xd62828, name: 'Sodi RT10 · GX270', mass: 153, length: 1.865, width: 1.35, engine: 'GX270', vTop: 62, rr: 0.14, mu: 1.3, CdA: 0.85 },
  { id: 'rt10-390', color: 0x1d4ed8, name: 'Sodi RT10 · GX390', mass: 159, length: 1.865, width: 1.35, engine: 'GX390', vTop: 70, rr: 0.14, mu: 1.3, CdA: 0.85 },
  { id: 'sr5-270', color: 0xf59e0b,  name: 'Sodi SR5 · GX270',  mass: 153, length: 1.914, width: 1.332, engine: 'GX270', vTop: 62, rr: 0.14, mu: 1.3, CdA: 0.85 },
  { id: 'sr6-390', color: 0x16a34a,  name: 'Sodi SR6 · GX390',  mass: 172, length: 2.021, width: 1.42, engine: 'GX390', vTop: 70, rr: 0.1455, mu: 1.3, CdA: 0.85 },
  { id: 'rt8-270', color: 0x7c3aed,  name: 'Sodi RT8 · GX270 (discontinued, weight est.)', mass: 150, length: 1.85, width: 1.35, engine: 'GX270', vTop: 60, rr: 0.14, mu: 1.3, CdA: 0.85 },
  { id: 'sport-390', color: 0x111827, name: 'Sodi Sport · GX390', mass: 141, length: 1.97, width: 1.45, engine: 'GX390', vTop: 75, rr: 0.14, mu: 1.45, CdA: 0.75 },
  { id: 'sport-evo', color: 0xfacc15, name: 'Sodi Sport · Rotax MAX evo', mass: 125, length: 1.97, width: 1.45, engine: 'MAXEVO', vTop: 95, rr: 0.14, mu: 1.5, CdA: 0.7 },
];

const DRIVER_KG = 75;

// Expand a kart entry into the parameter set physics.js uses.
// o.driverKg: your weight. o.grip: tyre/track grip factor (wet ~0.62, worn rental tyres 0.96-1). o.power: engine spread (rental karts +-2%).
function kartParams(k, o = {}) {
  const E = ENGINES[k.engine], m = k.mass + (o.driverKg ?? DRIVER_KG), L = 1.05, mu = k.mu * (o.grip ?? 1);       // wheelbase est. (rental karts ~1040-1060 mm)
  const gov = E.curve[E.curve.length - 2][0];
  return {
    ...k, E, m, mu, driverKg: o.driverKg ?? DRIVER_KG, Iz: m * 0.2,                       // radius of gyration ~0.45 m
    a: 0.57 * L, b: 0.43 * L, h: 0.28,             // ~43/57 front/rear weight
    frontGrip: 0.8,                                // narrower front tyres (4.50 vs 7.10 rear) -> less front grip
    rearStiff: 1.8,                                // ...and the wide rears corner much stiffer
    loadSens: 0.5,                                 // kart slicks are very load-sensitive
    B: 14.4, C: 1.25,                              // flat-ish fall-off past peak slip, like kart slicks
    ratio: gov * 2 * Math.PI / 60 * k.rr / (k.vTop / 3.6),   // final drive that reaches vTop at the governor
    eta: 0.9 * (o.power ?? 1),                                      // chain + clutch efficiency
    // Full pedal = 72% of the force that would lock the rear in a straight line: F = mu*m*g*(a/L) / (1 + mu*h/L)
    // (rental kart hydraulic rear brake; the rear unloads under braking). Full brake at full lock can still spin it.
    brake: 0.72 * mu * m * 9.81 * 0.57 / (1 + mu * 0.28 / L),
    crr: 0.025, maxSteer: 0.3, steerRate: 3,
  };
}

if (typeof module !== 'undefined') module.exports = { ENGINES, KARTS, kartParams, DRIVER_KG };
