// Player data for our own analysis (never shown in the game, except each player's best lap on the leaderboard). Same Redis as api/signal.js; kept forever.
//   POST { kind: 'start'|'ping'|'driver'|'end'|'lap', sid, pid, name, kg, ... }   (the game, fire and forget)
//        start/ping/driver/end -> list log:events (who plays, when, how long: one ping a minute while the tab is open)
//        lap                   -> list log:laps   (time, sectors, corner times, telemetry per metre, settings)
//   GET  ?key=ADMIN_KEY&list=events|laps&from=0&n=500   -> { total, from, items }   (export, oldest first)
//   GET  ?key=ADMIN_KEY&list=stats                      -> who is on now / racing now, players, play time (admin.html shows it)
//   GET  ?list=board&track=ID                           -> [{ name, time }] each player's best clean lap (public, leaderboard.html)
//   GET  ?key=ADMIN_KEY&list=board&rebuild=1            -> rebuild the boards from log:laps;  &track=ID&remove=NAME drops a name
// Nobody gets at Redis itself: its credentials live only in Vercel's server env. The browser can only add records
// (checked, capped, rate limited per IP); reading needs ADMIN_KEY.
const crypto = require('crypto');
const { redis } = require('./signal.js');
const LISTS = { events: 'log:events', laps: 'log:laps' }, KINDS = ['start', 'ping', 'driver', 'end', 'lap'];
const id = s => typeof s === 'string' && /^[a-z0-9]{6,30}$/.test(s);
// Leaderboards: sorted set per track, member = player name, score = best clean lap (ZADD LT keeps the lower).
// Only tracks listed here, and nothing faster than its floor (a hand-made POST can still fake a plausible lap).
const BOARDS = { 'xtreme-acw': 20, 'xtreme-acw-rev': 20 };   // track id -> fastest believable lap (s)
const OLD_IDS = { 'xtreme-rev': 'xtreme-acw', xtreme: 'xtreme-acw-rev' };   // Xtreme's direction swap, 2026-12-15
const boardAdd = l => { const t = OLD_IDS[l.track] ?? l.track, time = +l.time;
  return l.valid !== false && l.name && BOARDS[t] && time >= BOARDS[t] && time < 600 ? [['ZADD', 'board:' + t, 'LT', +time.toFixed(3), l.name]] : []; };

function send(res, code, body, cached) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); if (!cached) res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); }
const keyOk = k => { const a = Buffer.from(String(k ?? '')), b = Buffer.from(process.env.ADMIN_KEY ?? ''); return b.length >= 16 && a.length === b.length && crypto.timingSafeEqual(a, b); };

// ponytail: reads every event on each call; fine to ~100k events, then keep running totals in Redis hashes instead.
async function stats() {
  const [raw, nLaps] = await redis([['LRANGE', LISTS.events, 0, -1], ['LLEN', LISTS.laps]]);
  const ev = (raw ?? []).map(x => typeof x === 'string' ? JSON.parse(x) : x), now = Date.now(), DAY = 86400000;
  const visits = new Map(), players = new Map();
  for (const e of ev) {
    const t = Date.parse(e.at), v = visits.get(e.sid) ?? { pid: e.pid, name: e.name, first: t, last: t, mins: 0, driving: 0, ended: false, online: null, track: null, mode: null };
    Object.assign(v, { name: e.name, last: t, ended: e.kind === 'end' });
    if (e.kind === 'ping') { v.mins++; if (e.driving) v.driving++; v.drivingNow = !!e.driving; v.online = e.online; v.track = e.track; v.mode = e.mode ?? null; }
    if (e.kind === 'start') v.country = e.country;
    visits.set(e.sid, v);
  }
  for (const v of visits.values()) {
    const p = players.get(v.pid) ?? { names: new Set(), visits: 0, mins: 0, driving: 0, first: v.first, last: 0, country: null };
    p.names.add(v.name); p.visits++; p.mins += v.mins; p.driving += v.driving; p.last = Math.max(p.last, v.last); p.country ??= v.country ?? null;
    players.set(v.pid, p);
  }
  const live = [...visits.values()].filter(v => !v.ended && now - v.last < 150000);   // pings come every minute
  const since = ms => { const vs = [...visits.values()].filter(v => now - v.last < ms); return { players: new Set(vs.map(v => v.pid)).size, visits: vs.length, minutes: vs.reduce((a, v) => a + v.mins, 0) }; };
  return {
    now: { onSite: live.length, driving: live.filter(v => v.drivingNow).length, online: live.filter(v => v.online).length, rooms: new Set(live.map(v => v.online).filter(Boolean)).size,
      who: live.map(v => ({ name: v.name, driving: !!v.drivingNow, track: v.track, mode: v.mode, room: v.online })) },
    today: since(DAY), week: since(7 * DAY), all: { ...since(Infinity), laps: nLaps },
    players: [...players.values()].map(p => ({ ...p, names: [...p.names] })).sort((a, b) => b.last - a.last),
  };
}

module.exports = async function handler(req, res) {
  try {
    const q = req.query ?? Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    if (req.method === 'GET') {
      if (q.list === 'board' && !q.key) {
        if (!BOARDS[q.track]) return send(res, 400, { error: 'track = ' + Object.keys(BOARDS).join(' | ') });
        const [flat] = await redis([['ZRANGE', 'board:' + q.track, 0, 199, 'WITHSCORES']]), out = [];
        for (let i = 0; i < (flat ?? []).length; i += 2) out.push({ name: flat[i], time: +flat[i + 1] });
        res.setHeader('Cache-Control', 'public, s-maxage=15'); return send(res, 200, out, true);
      }
      if (!keyOk(q.key)) return send(res, 403, { error: 'forbidden' });
      if (q.list === 'board') {
        if (q.remove) { await redis([['ZREM', 'board:' + q.track, q.remove]]); return send(res, 200, { ok: true }); }
        if (!q.rebuild) return send(res, 400, { error: 'rebuild=1 or track + remove' });
        const [n] = await redis([['LLEN', LISTS.laps]]); let added = 0;
        for (let from = 0; from < n; from += 200) {
          const [items] = await redis([['LRANGE', LISTS.laps, from, from + 199]]);
          const cmds = (items ?? []).flatMap(x => boardAdd(typeof x === 'string' ? JSON.parse(x) : x));
          if (cmds.length) { await redis(cmds); added += cmds.length; }
        }
        return send(res, 200, { laps: n, added });
      }
      if (q.list === 'stats') return send(res, 200, await stats());
      const list = LISTS[q.list]; if (!list) return send(res, 400, { error: 'list = events | laps | stats' });
      const from = Math.max(0, +q.from || 0), n = Math.min(2000, Math.max(1, +q.n || 500));
      const [total, items] = await redis([['LLEN', list], ['LRANGE', list, from, from + n - 1]]);
      return send(res, 200, { total, from, items: (items ?? []).map(x => typeof x === 'string' ? JSON.parse(x) : x) });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method' });
    const ip = String(req.headers?.['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '').split(',')[0].trim(), rk = `rl:${ip}:${Math.floor(Date.now() / 60000)}`;
    const [hits] = await redis([['INCR', rk], ['EXPIRE', rk, 120]]);
    if (hits > 240) return send(res, 429, { error: 'slow down' });   // a venue's Wi-Fi is one IP for everyone: be generous
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    if (raw.length > 100000) return send(res, 413, { error: 'too big' });
    const b = JSON.parse(raw);
    if (!KINDS.includes(b.kind) || !id(b.sid) || !id(b.pid)) return send(res, 400, { error: 'bad record' });
    b.name = String(b.name ?? '').slice(0, 12); b.kg = Math.round(+b.kg) || null;
    b.at = new Date().toISOString(); b.country = req.headers?.['x-vercel-ip-country'] ?? null;
    await redis([['RPUSH', b.kind === 'lap' ? LISTS.laps : LISTS.events, JSON.stringify(b)], ...(b.kind === 'lap' ? boardAdd(b) : [])]);
    return send(res, 200, { ok: true });
  } catch (e) { return send(res, 500, { error: String(e.message || e) }); }
};
