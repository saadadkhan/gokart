// Built-in tracks, hand-traced from the reference images in assets/tracks/ (pixel coordinates of the image).
// pts = closed centerline (Catmull-Rom). pts[0] is the start line; the lap runs towards pts[1].
// reverse: true drives the trace the other way round (same start line).
// widthPx = asphalt width in image pixels, widthM = what that is in metres (sets the scale).
// lengthM (when known) = the real lap length: the scale then comes from it and widthPx is recomputed to match widthM.
// env = how the venue looks, from reference photos in assets/reference/ (see CREDITS.md).
const TRACKS = [
  {
    id: 'park', name: 'Xtreme Racing · Fantasy Kingdom', image: 'assets/tracks/park.png', size: [636, 652], widthPx: 36, widthM: 6,
    // photo: pale grey asphalt, red/white kerbs, tyre walls of red, white and black stacks, grass strips, infield trees,
    // tall floodlights (night racing), beige perimeter wall, the Fantasy Kingdom Ferris wheel behind. Real length not published.
    env: { asphalt: '#6b6c6a', kerbs: true, edgeLine: true, centreDash: false, tyres: ['#c81e1e', '#e6e6e6', '#161616', '#161616'], tyreRows: 3,
           grass: [58, 118, 40], fence: 'wall', lights: { h: 11, every: 45 }, ferris: true, fog: 0xcfd8dc },
    // start line just out of the bottom-right corner beside the red-roof building, heading up the right side
    pts: [[503,512],[505,400],[505,310],[495,235],[490,175],[490,125],[487,85],[473,52],[450,40],[427,50],[415,80],
          [415,120],[418,165],[400,215],[335,236],[280,198],[232,135],[175,82],[110,80],[78,125],[100,190],[160,245],[205,295],
          [175,345],[125,400],[95,460],[120,520],[180,540],[245,520],[300,470],[300,400],[302,330],[335,283],[400,278],[425,320],
          [425,400],[422,480],[440,535],[480,560]],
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
