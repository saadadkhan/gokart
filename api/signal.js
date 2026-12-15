// Multiplayer room signalling (Vercel function). Only used while players join: browsers swap their WebRTC
// offer/answer here, then race peer to peer. Storage: Upstash Redis (Vercel marketplace integration sets
// KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_URL/TOKEN). Without them: in memory (local dev server).
//   POST { room, op: 'open' }          -> { ok }  (false if the code is taken)
//   GET  ?room=CODE&exists=1           -> { ok }  (room is open)
//   POST { room, to, msg }             -> { ok }  (queue a message for 'to')
//   GET  ?room=CODE&me=ID              -> { msgs } (and empties the queue)
//   GET  ?ice=1                        -> { iceServers } (STUN + TURN relay, see below)
// TURN (needed on mobile data / carrier NAT): set TURN_KEY_ID + TURN_KEY_API_TOKEN (Cloudflare Realtime TURN key)
// and every player gets 6-hour credentials; or put any provider's servers in env ICE_SERVERS as JSON.
const envEnd = suf => process.env[Object.keys(process.env).find(k => k.endsWith(suf))];   // the integration may prefix them (KARITING_KV_...)
const URL_ = envEnd('KV_REST_API_URL') || envEnd('UPSTASH_REDIS_REST_URL');
const TOKEN = envEnd('KV_REST_API_TOKEN') || envEnd('UPSTASH_REDIS_REST_TOKEN');
const TTL = 3 * 3600;
const mem = new Map();   // key -> { v, exp }   (dev only)

async function redis(cmds) {   // [[cmd, ...args], ...] -> [result, ...], in one transaction
  if (URL_) {
    const r = await fetch(`${URL_}/multi-exec`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(cmds) });
    return (await r.json()).map(x => x.result);
  }
  const now = Date.now(), get = k => { const e = mem.get(k); return e && e.exp > now ? e.v : undefined; };
  return cmds.map(([c, k, ...a]) => {
    if (c === 'SET') { if (a.includes('NX') && get(k) !== undefined) return null; mem.set(k, { v: a[0], exp: now + TTL * 1000 }); return 'OK'; }
    if (c === 'EXISTS') return get(k) !== undefined ? 1 : 0;
    if (c === 'RPUSH') { const l = get(k) ?? []; l.push(a[0]); mem.set(k, { v: l, exp: now + TTL * 1000 }); return l.length; }
    if (c === 'EXPIRE') return 1;
    if (c === 'INCR') { const v = (get(k) ?? 0) + 1; mem.set(k, { v, exp: now + TTL * 1000 }); return v; }
    if (c === 'LRANGE') return (get(k) ?? []).slice(a[0], a[1] === -1 ? undefined : a[1] + 1);
    if (c === 'LLEN') return (get(k) ?? []).length;
    if (c === 'DEL') { mem.delete(k); return 1; }
    if (c === 'ZADD') { const z = get(k) ?? new Map(), lt = a[0] === 'LT', [sc, m] = lt ? a.slice(1) : a; const old = z.get(m);
      if (old === undefined || !lt || +sc < old) z.set(m, +sc); mem.set(k, { v: z, exp: now + TTL * 1000 }); return old === undefined ? 1 : 0; }
    if (c === 'ZREM') { get(k)?.delete(a[0]); return 1; }
    if (c === 'ZRANGE') return [...(get(k) ?? new Map())].sort((x, y) => x[1] - y[1]).slice(a[0], a[1] + 1).flatMap(([m, sc]) => [m, String(sc)]);
  });
}

module.exports = handler; module.exports.redis = redis;   // api/log.js shares the store

const ok = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(s);
function send(res, code, body) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); }

async function handler(req, res) {
  try {
    const q = req.query ?? Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    if (req.method === 'GET' && q.ice) {
      let extra = []; try { extra = JSON.parse(process.env.ICE_SERVERS || '[]'); } catch {}
      const { TURN_KEY_ID: id, TURN_KEY_API_TOKEN: key } = process.env;
      if (id && key) {
        try {
          const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`,
            { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 6 * 3600 }) });
          if (r.ok) extra.push(...(await r.json()).iceServers);
          else console.error('TURN credentials failed', r.status, await r.text());
        } catch (e) { console.error('TURN credentials failed', e); }
      }
      return send(res, 200, { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, ...extra], turn: extra.some(s => [].concat(s.urls).some(u => u.startsWith('turn'))) });
    }
    const b = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body) : req.body ?? {}) : {};
    const room = (q.room ?? b.room ?? '').toUpperCase();
    if (!ok(room)) return send(res, 400, { error: 'bad room' });
    if (req.method === 'POST' && b.op === 'open') { const [r] = await redis([['SET', `room:${room}`, '1', 'EX', TTL, 'NX']]); return send(res, 200, { ok: r === 'OK' }); }
    if (req.method === 'GET' && q.exists) { const [r] = await redis([['EXISTS', `room:${room}`]]); return send(res, 200, { ok: r === 1 }); }
    if (req.method === 'POST') {
      if (!ok(b.to) || JSON.stringify(b.msg ?? null).length > 20000) return send(res, 400, { error: 'bad message' });
      const k = `sig:${room}:${b.to}`;
      await redis([['RPUSH', k, JSON.stringify(b.msg)], ['EXPIRE', k, 600]]);
      return send(res, 200, { ok: true });
    }
    if (!ok(q.me)) return send(res, 400, { error: 'bad id' });
    const k = `sig:${room}:${q.me}`, [msgs] = await redis([['LRANGE', k, 0, -1], ['DEL', k]]);
    return send(res, 200, { msgs: (msgs ?? []).map(m => typeof m === 'string' ? JSON.parse(m) : m) });
  } catch (e) { return send(res, 500, { error: String(e.message || e) }); }
};
