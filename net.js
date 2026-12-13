// Multiplayer transport: everyone connects to the host (star), browser to browser over WebRTC.
// Joining goes through /api/signal (offer/answer swapped once, no trickle ICE); after that nothing touches the server.
// Per peer: channel 's' unordered + no retransmits (kart states: a late one is useless), channel 'e' reliable (events).
const Net = (() => {
  const API = '/api/signal', sleep = ms => new Promise(r => setTimeout(r, ms));
  const post = body => fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const get = q => fetch(API + '?' + new URLSearchParams(q)).then(r => r.json());
  let ice = null;
  const iceServers = async () => ice ??= (await get({ ice: 1 }).catch(() => ({}))).iceServers ?? [{ urls: 'stun:stun.l.google.com:19302' }];
  const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';   // no I / L / O: easy to read out
  // Wait for this side's routes (no trickle ICE). Browsers often never report gathering 'complete' (an idle
  // network interface keeps it open), so: done once it is, or 0.5 s after the last new public/relay route, or at
  // most 2.5 s (4 s if TURN is set: mobile data can be slow to reach the relay).
  const gathered = pc => new Promise(r => {
    if (pc.iceGatheringState === 'complete') return r();
    const turn = pc.getConfiguration().iceServers.some(s => [].concat(s.urls).some(u => u.startsWith('turn')));
    let quiet, relay = false;
    const done = () => { clearTimeout(cap); clearTimeout(quiet); r(); }, cap = setTimeout(done, turn ? 4000 : 2500);
    pc.addEventListener('icecandidate', e => {
      relay ||= e.candidate?.type === 'relay';
      if (e.candidate && e.candidate.type !== 'host' && (relay || !turn)) { clearTimeout(quiet); quiet = setTimeout(done, 500); }
    });
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
  });
  async function makePeer(id, name, N) {
    const pc = new RTCPeerConnection({ iceServers: await iceServers() });
    const s = pc.createDataChannel('s', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
    const e = pc.createDataChannel('e', { negotiated: true, id: 1 });
    s.binaryType = 'arraybuffer';
    const p = { id, name, pc, s, e, rtt: 0.05 };
    s.onmessage = m => N.onState?.(p, m.data);
    e.onmessage = m => {
      const msg = JSON.parse(m.data);
      if (msg.t === 'ping') return e.send(JSON.stringify({ t: 'pong', c: msg.c, h: performance.now() }));
      if (msg.t === 'pong') {   // clock offset (their clock - ours, ms) from the quickest replies only: a busy page answers late
        const rtt = (performance.now() - msg.c) / 1000;
        p.rtt = p.n ? p.rtt * 0.7 + rtt * 0.3 : rtt; p.n = (p.n ?? 0) + 1;
        if (rtt < (p.bestRtt ?? Infinity) * 1.3 || ++p.stale > 15) { p.bestRtt = rtt; p.stale = 0; p.offset = msg.h + rtt * 500 - performance.now(); }
        return;
      }
      N.onEvent?.(p, msg);
    };
    const gone = () => { if (N.peers.get(id) === p) { N.peers.delete(id); clearInterval(p.ping); N.onLeave?.(p); } };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') gone(); };
    e.onclose = gone;
    const ping = () => e.readyState === 'open' && e.send(JSON.stringify({ t: 'ping', c: performance.now() }));
    e.onopen = () => { N.peers.set(id, p); for (let i = 1; i <= 5; i++) setTimeout(ping, i * 150); p.ping = setInterval(ping, 2000); N.onJoin?.(p); };   // 5 quick pings: a good clock offset early
    return p;
  }
  function api(N) {
    N.sendEvent = (to, msg) => { for (const p of to ? [N.peers.get(to)] : N.peers.values()) if (p?.e.readyState === 'open') p.e.send(JSON.stringify(msg)); };
    N.sendState = (to, buf) => { for (const p of to ? [N.peers.get(to)] : N.peers.values()) if (p?.s.readyState === 'open' && p.s.bufferedAmount < 65536) p.s.send(buf); };
    N.close = () => { N.open = false; for (const p of N.peers.values()) { clearInterval(p.ping); p.pc.close(); } N.peers.clear(); };
    return N;
  }

  // Host: opens a room code, then admits whoever sends an offer (polling every 2 s while the room is open).
  async function host(name, want) {   // want: a fixed code (tests)
    let code = null;
    for (let i = 0; i < 20 && !code; i++) {
      const c = want && i === 0 ? want : Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
      if ((await post({ room: c, op: 'open' })).ok) code = c;
    }
    if (!code) throw new Error('could not open a room');
    const N = api({ code, id: 'host', name, isHost: true, open: true, peers: new Map() });
    (async () => {
      while (N.open) {
        const { msgs } = await get({ room: code, me: 'host' }).catch(() => ({}));
        for (const m of msgs ?? []) if (m.type === 'offer' && !N.peers.has(m.from)) admit(m).catch(e => console.warn('join failed', e));
        await sleep(2000);
      }
    })();
    async function admit(m) {
      const p = await makePeer(m.from, String(m.name ?? 'Player').slice(0, 12), N);
      await p.pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      await gathered(p.pc);
      await post({ room: code, to: m.from, msg: { type: 'answer', sdp: p.pc.localDescription.sdp } });
    }
    return N;
  }

  // Player: offer to the host, wait for the answer, then for the channels to open.
  async function join(code, name) {
    code = code.toUpperCase().trim();
    if (!(await get({ room: code, exists: 1 })).ok) throw new Error(`no room ${code}`);
    const N = api({ code, id: Math.random().toString(36).slice(2, 10), name, isHost: false, open: true, peers: new Map() });
    const p = await makePeer('host', 'Host', N);
    await p.pc.setLocalDescription(await p.pc.createOffer());
    await gathered(p.pc);
    await post({ room: code, to: 'host', msg: { type: 'offer', from: N.id, name, sdp: p.pc.localDescription.sdp } });
    for (let i = 0; i < 30 && !p.pc.remoteDescription; i++) {
      const { msgs } = await get({ room: code, me: N.id }).catch(() => ({}));
      const a = (msgs ?? []).find(m => m.type === 'answer');
      if (a) await p.pc.setRemoteDescription({ type: 'answer', sdp: a.sdp }); else await sleep(500);
    }
    if (!p.pc.remoteDescription) { p.pc.close(); throw new Error('the host did not answer'); }
    for (let i = 0; i < 60 && !N.peers.has('host'); i++) await sleep(250);
    if (!N.peers.has('host')) { p.pc.close(); throw new Error('could not connect to the host: this network needs a relay (TURN) server (set TURN_KEY_ID / TURN_KEY_API_TOKEN on Vercel)'); }
    return N;
  }
  return { host, join };
})();
