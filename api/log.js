// Player data for our own analysis (never shown in the game). Same Redis as api/signal.js; kept forever.
//   POST { kind: 'start'|'ping'|'driver'|'end'|'lap', sid, pid, name, kg, ... }   (the game, fire and forget)
//        start/ping/driver/end -> list log:events (who plays, when, how long: one ping a minute while the tab is open)
//        lap                   -> list log:laps   (time, sectors, corner times, telemetry per metre, settings)
//   GET  ?key=ADMIN_KEY&list=events|laps&from=0&n=500   -> { total, from, items }   (export, oldest first)
const crypto = require('crypto');
const { redis } = require('./signal.js');
const LISTS = { events: 'log:events', laps: 'log:laps' }, KINDS = ['start', 'ping', 'driver', 'end', 'lap'];
const id = s => typeof s === 'string' && /^[a-z0-9]{6,30}$/.test(s);

function send(res, code, body) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); }
const keyOk = k => { const a = Buffer.from(String(k ?? '')), b = Buffer.from(process.env.ADMIN_KEY ?? ''); return b.length >= 16 && a.length === b.length && crypto.timingSafeEqual(a, b); };

module.exports = async function handler(req, res) {
  try {
    const q = req.query ?? Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    if (req.method === 'GET') {
      if (!keyOk(q.key)) return send(res, 403, { error: 'forbidden' });
      const list = LISTS[q.list]; if (!list) return send(res, 400, { error: 'list = events | laps' });
      const from = Math.max(0, +q.from || 0), n = Math.min(2000, Math.max(1, +q.n || 500));
      const [total, items] = await redis([['LLEN', list], ['LRANGE', list, from, from + n - 1]]);
      return send(res, 200, { total, from, items: (items ?? []).map(x => typeof x === 'string' ? JSON.parse(x) : x) });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method' });
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    if (raw.length > 100000) return send(res, 413, { error: 'too big' });
    const b = JSON.parse(raw);
    if (!KINDS.includes(b.kind) || !id(b.sid) || !id(b.pid)) return send(res, 400, { error: 'bad record' });
    b.name = String(b.name ?? '').slice(0, 12); b.kg = Math.round(+b.kg) || null;
    b.at = new Date().toISOString(); b.country = req.headers?.['x-vercel-ip-country'] ?? null;
    await redis([['RPUSH', b.kind === 'lap' ? LISTS.laps : LISTS.events, JSON.stringify(b)]]);
    return send(res, 200, { ok: true });
  } catch (e) { return send(res, 500, { error: String(e.message || e) }); }
};
