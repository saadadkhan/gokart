# Builds tracks-world.js: real circuits as metric centerlines for the sim.
# Sources (downloaded into DATA_DIR by hand, see CREDITS.md):
#   GP circuits: TUMFTM racetrack-database (LGPL-3.0) tracks/<Name>.csv  ->  x_m, y_m, w_tr_right_m, w_tr_left_m
#                https://github.com/TUMFTM/racetrack-database  (centerline smoothed, starts at the start/finish line)
#   Others: OpenStreetMap (ODbL, (c) OpenStreetMap contributors) highway=raceway ways, via the Overpass API:
#           geom.json = way(id:...) out geom;  closed loops used as-is, Buddh chained from 6 ways (5116 m vs 5125 official)
# Run: python3 tools/build_world_tracks.py DATA_DIR
import csv, json, math, sys, statistics

DATA = sys.argv[1]
MARGIN = 40   # metres of ground around the track

def osm_way(wid, fname='geom.json'):
    for e in json.load(open(f'{DATA}/{fname}'))['elements']:
        if e['id'] == wid: return [(p['lat'], p['lon']) for p in e['geometry']]
    raise KeyError(wid)

def latlon_to_xy(ll):   # local equirectangular metres, x east, y north
    lat0, lon0 = ll[0]
    return [((lon - lon0) * 111320 * math.cos(math.radians(lat0)), (lat - lat0) * 110540) for lat, lon in ll]

def length(xy): return sum(math.dist(xy[i], xy[(i + 1) % len(xy)]) for i in range(len(xy)))

def resample(xy, ds):   # closed polyline -> points every ds metres
    out, carry = [xy[0]], 0.0
    for i in range(len(xy)):
        a, b = xy[i], xy[(i + 1) % len(xy)]; L = math.dist(a, b); t = ds - carry
        while t <= L: out.append((a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L)); t += ds
        carry = L - (t - ds)
    if math.dist(out[-1], out[0]) < ds / 2: out.pop()
    return out

def smooth(xy, passes):   # OSM ways are hand-drawn polylines: each node is a small kink. Laplacian passes at ~2 m spacing
    for _ in range(passes):
        N = len(xy); xy = [((xy[i - 1][0] + 2 * xy[i][0] + xy[(i + 1) % N][0]) / 4, (xy[i - 1][1] + 2 * xy[i][1] + xy[(i + 1) % N][1]) / 4) for i in range(N)]
    return xy

def keep_length(raw, sm):   # smoothing shrinks a loop: scale it back about its centroid to the mapped length
    k = length(raw) / length(sm); cx = sum(p[0] for p in sm) / len(sm); cy = sum(p[1] for p in sm) / len(sm)
    return [(cx + (x - cx) * k, cy + (y - cy) * k) for x, y in sm]

def osm_loop(wid, fname='geom.json', passes=12):
    raw = resample(latlon_to_xy(osm_way(wid, fname))[:-1], 2)
    return keep_length(raw, smooth(raw, passes))

def start_on_longest_straight(xy):   # OSM loops start anywhere: put the line 70% down the longest straight
    N = len(xy)
    def turn(i):
        a, b, c = xy[i - 1], xy[i], xy[(i + 1) % N]
        h1, h2 = math.atan2(b[1] - a[1], b[0] - a[0]), math.atan2(c[1] - b[1], c[0] - b[0])
        return abs((h2 - h1 + math.pi) % (2 * math.pi) - math.pi)
    straight = [turn(i) < 0.06 for i in range(N)]
    best, run, start = (0, 0), 0, 0
    for k in range(2 * N):
        if straight[k % N]: run += 1
        else: run = 0
        if run > best[0] and run <= N: best = (run, k)
    end = best[1] % N
    i0 = (end - int(best[0] * 0.3)) % N
    return xy[i0:] + xy[:i0]

def make(id, name, group, xy, widthM, direction, note, env=None, start_given=False, runoff=None):
    if direction == 'reverse': xy = xy[:1] + xy[1:][::-1]
    xy = [(x, -y) for x, y in xy]    # north up: image y runs down
    if not start_given: xy = start_on_longest_straight(xy)
    x0, y0 = min(p[0] for p in xy), min(p[1] for p in xy)
    pts = [[round(x - x0 + MARGIN, 2), round(y - y0 + MARGIN, 2)] for x, y in xy]
    w = max(p[0] for p in pts) + MARGIN; h = max(p[1] for p in pts) + MARGIN
    d = dict(id=id, name=name, group=group, size=[round(w), round(h)], widthPx=widthM, widthM=widthM, metric=True,
             note=note, lapM=round(length(xy)), pts=pts)
    if env: d['env'] = env
    if runoff is not None: d['runoff'] = runoff
    return d

def tum(name):
    rows = [r for r in csv.reader(open(f'{DATA}/{name}.csv')) if r and not r[0].startswith('#')]
    xy = [(float(r[0]), float(r[1])) for r in rows]
    width = statistics.median(float(r[2]) + float(r[3]) for r in rows)
    return resample(xy, 6), round(width, 1)

GP_ENV = dict(asphalt='#3a3b3e', kerbs=True, edgeLine=True, tyres=['#d8d8d8', '#c81e1e', '#d8d8d8', '#1d4ed8'], tyreRows=3, grass=[60, 120, 44])
KART_ENV = dict(tyres=['#161616', '#c81e1e', '#161616', '#e6e6e6'])
tracks = []
for key, nice in [('Monza', 'Monza (Italy)'), ('Silverstone', 'Silverstone (UK)'), ('Spa', 'Spa-Francorchamps (Belgium)'), ('Suzuka', 'Suzuka (Japan)')]:
    xy, width = tum(key)
    tracks.append(make(key.lower(), nice, 'Grand Prix circuits', xy, width, 'as-is',
                       'TUMFTM racetrack-database (LGPL-3.0): smoothed centerline, median width', GP_ENV, start_given=True, runoff=8))

buddh = [tuple(p) for p in json.load(open(f'{DATA}/buddh_loop.json'))]   # already metric (chain.py), x east, y north
tracks.append(make('buddh', 'Buddh International Circuit (India GP)', 'India', keep_length(resample(buddh[:-1], 2), smooth(resample(buddh[:-1], 2), 12)), 14, 'auto-cw',
                   'OSM ways 188020620+5 chained, 5116 m (official 5.125 km); width est.', GP_ENV, runoff=8))
tracks.append(make('mmrt', 'Madras Motor Race Track, Chennai', 'India', osm_loop(25671471), 12, 'auto-cw',
                   'OSM way 25671471, 3719 m (official 3.717 km); width est.', GP_ENV, runoff=6))
tracks.append(make('redriders', 'Red Riders Karting, Bengaluru', 'India', osm_loop(840370918), 6, 'auto-cw',
                   'OSM way 840370918, 538 m; width est.; driving direction not confirmed', KART_ENV))
tracks.append(make('grips', 'Grips Go Karting, Bengaluru', 'India', osm_loop(253432465), 6, 'auto-cw',
                   'OSM way 253432465, 410 m; width est.; driving direction not confirmed', KART_ENV))
tracks.append(make('genk', 'Karting Genk (Belgium)', 'World karting', osm_loop(67660672, 'world.json'), 9, 'auto-cw',
                   'OSM way 67660672, 1303 m (official 1360 m); width est.; direction not confirmed', KART_ENV))
tracks.append(make('lonato', 'South Garda Karting, Lonato (Italy)', 'World karting', osm_loop(75490872, 'world.json'), 8, 'auto-cw',
                   'OSM way 75490872, 1173 m as mapped (official 1010 m layout differs); width est.; direction not confirmed', KART_ENV))

# auto-cw: OSM way direction is arbitrary; run these clockwise (Buddh runs clockwise; for the rest it's a default)
for t in tracks:
    if t['id'] in ('monza', 'silverstone', 'spa', 'suzuka'): continue
    p = t['pts']; area = sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2
    if area < 0: t['pts'] = p[:1] + p[1:][::-1]   # y down: positive shoelace = clockwise on screen

out = '// generated by tools/build_world_tracks.py: real circuits, metric centerlines (1 unit = 1 m). See CREDITS.md.\n'
out += 'const WORLD_TRACKS = ' + json.dumps(tracks, separators=(',', ':')) + ';\n'
out += "if (typeof module !== 'undefined') module.exports = { WORLD_TRACKS };\n"
open('tracks-world.js', 'w').write(out)
for t in tracks: print(f"{t['id']:12} {t['lapM']:6} m  width {t['widthM']:5}  pts {len(t['pts']):5}  size {t['size']}")
