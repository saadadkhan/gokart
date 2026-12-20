// Phone / tablet controls. Loaded on every device but only switches on for a touch screen with no mouse,
// so desktop keyboard / pad / wheel driving is untouched.
// Three steering styles (menu → Touch controls): an on-screen wheel you turn with a thumb, ◀ ▶ arrow buttons,
// or tilt (turn the phone like a wheel). Gas / brake are always the two pedals on the right.
const TOUCH = (() => {
  const on = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
  const T = { on, mode: localStorage.getItem('kartsim:touch') || 'wheel', steer: 0, gas: false, brake: false, left: false, right: false };
  if (!on) return T;
  document.documentElement.classList.add('touch');

  const ui = document.createElement('div');
  ui.id = 'touchui';
  ui.innerHTML = `
    <div id="tw-wheel"><svg viewBox="-50 -50 100 100"><circle r="44" fill="none" stroke="#fff" stroke-width="8" opacity=".85"/>
      <path d="M-44 0H44M0 0V44" stroke="#fff" stroke-width="7" opacity=".85"/><circle r="9" fill="#ff3b30"/><rect x="-3" y="-50" width="6" height="12" fill="#ff3b30"/></svg></div>
    <div id="tw-arrows"><button data-k="left">◀</button><button data-k="right">▶</button></div>
    <button id="tw-centre">⟲ centre</button>
    <div id="tw-pedals"><button data-k="brake">BRAKE</button><button data-k="gas">GAS</button></div>`;
  document.body.appendChild(ui);
  const $ = s => ui.querySelector(s);

  // pedals + arrows: held while a finger is on them (several fingers at once is fine)
  for (const b of ui.querySelectorAll('[data-k]')) {
    const set = v => e => { e.preventDefault(); T[b.dataset.k] = v; b.classList.toggle('down', v); };
    b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); set(true)(e); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, set(false));
  }

  // wheel: the angle your thumb moves around its centre turns it; 90° either way is full lock; springs back on release
  const W = $('#tw-wheel'), svg = W.firstElementChild, LOCK = Math.PI / 2;
  let grab = null;
  const ang = e => { const r = W.getBoundingClientRect(); return Math.atan2(e.clientX - r.left - r.width / 2, -(e.clientY - r.top - r.height / 2)); };
  W.addEventListener('pointerdown', e => { e.preventDefault(); W.setPointerCapture(e.pointerId); grab = { id: e.pointerId, a0: ang(e), s0: T.steer }; });
  W.addEventListener('pointermove', e => {
    if (grab?.id !== e.pointerId) return;
    let d = ang(e) - grab.a0; d = Math.atan2(Math.sin(d), Math.cos(d));
    T.steer = Math.max(-1, Math.min(1, grab.s0 + d / LOCK));
  });
  for (const ev of ['pointerup', 'pointercancel']) W.addEventListener(ev, e => { if (grab?.id === e.pointerId) grab = null; });

  // tilt: angle of gravity in the screen plane vs. the angle when you pressed "centre" (or started driving).
  // A relative angle needs no screen-orientation maths and doesn't care that iOS flips the sign of gravity.
  const TILT_LOCK = 40 * Math.PI / 180;
  let g = null, g0 = null, tiltOk = false;
  addEventListener('devicemotion', e => {
    const a = e.accelerationIncludingGravity; if (a?.x == null) return;
    tiltOk = true; g = g ? [g[0] * 0.6 + a.x * 0.4, g[1] * 0.6 + a.y * 0.4] : [a.x, a.y];   // light smoothing
    if (!g0) g0 = g.slice();
  });
  const centre = () => { g0 = g?.slice() ?? null; };
  $('#tw-centre').addEventListener('pointerdown', e => { e.preventDefault(); centre(); });
  // iOS asks for motion permission, and only from a tap
  T.permit = () => {
    if (T.mode !== 'tilt') return;
    DeviceMotionEvent?.requestPermission?.().catch(() => {});
    setTimeout(centre, 300);
  };

  T.setMode = m => { T.mode = m; localStorage.setItem('kartsim:touch', m); ui.dataset.mode = m; T.steer = 0; T.permit(); };
  ui.dataset.mode = T.mode;

  // called once per frame by the game: what the steering is right now
  T.read = dt => {
    if (T.mode === 'arrows') T.steer = (T.right ? 1 : 0) - (T.left ? 1 : 0);
    else if (T.mode === 'tilt') {
      if (g && g0 && Math.hypot(...g) > 2 && Math.hypot(...g0) > 2) {
        const d = Math.atan2(g0[0] * g[1] - g0[1] * g[0], g0[0] * g[0] + g0[1] * g[1]);
        T.steer = Math.max(-1, Math.min(1, d / TILT_LOCK));   // turned clockwise (right side down): gravity turns anticlockwise in the screen → d > 0
      }
    } else if (!grab) T.steer *= Math.exp(-dt * 12);   // wheel let go: springs back
    svg.style.transform = `rotate(${T.steer * 90}deg)`;
    return { steer: T.steer, analog: T.mode !== 'arrows', tiltOk };
  };
  return T;
})();
