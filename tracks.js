// Built-in tracks, hand-traced from the reference images in assets/tracks/ (pixel coordinates of the image).
// pts = closed centerline (Catmull-Rom). pts[0] is the start line; the lap runs towards pts[1].
// reverse: true drives the trace the other way round (same start line).
// widthPx = asphalt width in image pixels, widthM = what that is in metres (sets the scale).
// lengthM (when known) = the real lap length: the scale then comes from it and widthPx is recomputed to match widthM.
// env = how the venue looks, from reference photos in assets/reference/ (see CREDITS.md).
const TRACKS = [
  {
    // id changed from 'park' when it was re-traced from the user's corner map of the real circuit (2026-12-13):
    // older bests were set on a 408 m guess at the layout. The 'K' with corners 1-8, clockwise, start/finish at marker 1
    // on the left straight; the two lines to the top of the map (pit lane) are not part of the lap.
    // lengthM: not published. The 2023 event record is 25.65 s and regulars lap 27-28 s; the minimum-time line in the
    // sim gives ~25 s at 285 m (6 m wide), so that is the scale.
    // id was 'xtreme' when it ran clockwise; the real direction is anticlockwise (owner, 2026-12-15)
    id: 'xtreme-acw', name: 'Xtreme Racing · Fantasy Kingdom', image: 'assets/tracks/xtreme-k.png', size: [1230, 1234], widthM: 5, lengthM: 235, reverse: true,
    // photo: pale grey asphalt, red/white kerbs, tyre walls of red, white and black stacks, grass strips, infield trees,
    // tall floodlights (night racing), beige perimeter wall, the Fantasy Kingdom Ferris wheel behind.
    env: { asphalt: '#6b6c6a', kerbs: true, edgeLine: true, centreDash: false, tyres: ['#c81e1e', '#e6e6e6', '#161616', '#161616'], tyreRows: 3,
           grass: [58, 118, 40], fence: 'wall', lights: { h: 11, every: 45 }, ferris: true, fog: 0xcfd8dc },
    // traced (tools: snapped to the middle of the drawn line), from marker 1 heading up towards corner 2
    pts: [[107.8,389],[107.1,304.3],[107.2,219.5],[133.4,141.4],[207.7,103.6],[291.4,109],[357.6,158.8],[371,241.3],
          [370.9,326],[371.1,410.8],[372,495.5],[414.7,565.7],[494.3,591.6],[576.8,577.4],[635,518.9],[646.3,435.2],
          [655,350.8],[663.6,266.5],[674.5,182.6],[728.4,120.6],[811.4,106.8],[896.1,107.1],[980.8,105.5],[1065.1,111.8],
          [1134.9,156.5],[1155.1,237.4],[1126.4,316.3],[1068.5,377.9],[1007.1,436.4],[945.6,494.8],[884.1,553.1],
          [822.6,611.5],[781.2,681.6],[812.8,756.6],[884.6,801.3],[957.9,844],[1031.3,886.2],[1088.8,947.1],
          [1103.3,1029.4],[1065.2,1103.1],[986.3,1124.4],[905.8,1101.5],[835.8,1053.9],[771,999.3],[708.4,942.1],
          [647.6,883.1],[585.6,825.5],[506,801],[428.6,831.3],[384.5,901.7],[380.9,986.2],[381.3,1071],[342.4,1143.4],
          [263.8,1171.8],[181.5,1156.3],[124.1,1096.5],[119.7,1013],[150.6,934.4],[191.7,860.3],[216.7,780.2],
          [192.5,700.3],[139.7,634.1],[106.9,558.5],[106.9,473.8]],
  },
  {
    // id changed from 'board' when the scale was fixed to the real 460 m: older bests were set on a 597 m track
    id: 'courtside', name: 'GoKart Courtside · United City', image: 'assets/tracks/oval.png', size: [450, 128], widthPx: 11, widthM: 7, lengthM: 460, reverse: true,   // anticlockwise
    // photos: dark asphalt with a white dashed centre line, no kerbs, yellow and black tyre stacks two high at the edge,
    // steel bridge over the track (checkered yellow/black banner, corrugated cabins on top, shipping container),
    // street lamps, big trees, green mesh perimeter fence, open pit shelter with a metal roof, dry sandy verges.
    env: { asphalt: '#38393b', kerbs: false, edgeLine: false, centreDash: true, tyres: ['#e8c21c', '#161616'], tyreRows: 2,
           grass: [92, 112, 52], fence: 'mesh', lights: { h: 7, every: 30 }, bridge: true, fog: 0xd6d2c4 },
    pts: [[340,48],[355,55],[370,58],[385,51],[396,40],[410,35],[423,42],[428,58],[425,74],[412,84],[395,85],[376,79],[360,76],
          // the two left-hand hairpins are semicircles through the traced legs (moved <= 2 px): at the real 460 m scale the
          // traced kinks had a 2.8 m centreline radius, under half the track width, so the inside edge folded over itself
          [340,79],[300,79],[250,68],[200,61],[150,57],[120,66],[100,77],[80,82],[50,83],[34,78],[28,62],[27,42],
          [27.1,37.6],[31.9,31],[40.1,31],[44.9,37.6],[45,47],[48.6,58.3],[52.9,64.1],[60.1,64.1],[64.4,58.3],
          [68,40],[76,31],[92,31],[115,38],[150,35],[200,33],[255,33],[300,42],[325,46]],
  },
];

// Real circuits (tracks-world.js, generated from OSM / TUMFTM data: metric centerlines, 1 unit = 1 m)
TRACKS.forEach(d => d.group ??= 'Dhaka (your tracks)');
TRACKS.push(...(typeof module !== 'undefined' ? require('./tracks-world.js').WORLD_TRACKS : (typeof WORLD_TRACKS !== 'undefined' ? WORLD_TRACKS : [])));

// Real-length tracks: scale from the lap length, then the asphalt width in image pixels follows from widthM
for (const d of TRACKS) if (d.lengthM) {
  const c = catmullRom(d.pts); let L = 0;
  for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; L += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  d.widthPx = d.widthM * L / d.lengthM;
}

// Track points in driving order
const trackPts = def => def.reverse ? [def.pts[0], ...def.pts.slice(1).reverse()] : def.pts;

// Closed Catmull-Rom spline through pts, n samples per segment
function catmullRom(pts, n = 16) {
  const out = [], N = pts.length;
  for (let i = 0; i < N; i++) {
    const p0 = pts[(i - 1 + N) % N], p1 = pts[i], p2 = pts[(i + 1) % N], p3 = pts[(i + 2) % N];
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(j => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2
        + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = { TRACKS, catmullRom, trackPts };
