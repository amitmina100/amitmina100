// "Keep mouse in game": pointer lock with a cursor drawn by the game, so with several monitors
// the cursor cannot slide off onto another screen (and edge scrolling always works).
//
// While the pointer is locked the browser hides the real cursor and reports only movement.
// We keep our own cursor position, clamp it to the window, draw a cursor there, and re-send
// every mouse event (move, buttons, clicks, wheel, hover in/out) to whatever element is under
// it, with clientX/clientY set to that position. The rest of the game sees ordinary events.
//
// The browser reserves Esc to release the lock. When the option is on, the next click on the
// map locks it again.

const KEY = 'roe-mouselock';
const BTN_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu'];

const svg = (body, w = 24) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${w}' viewBox='0 0 24 24'>${body}</svg>`)}")`;
const arrow = (fill) => `<path d='M2 2 L2 19 L6.6 14.6 L9.8 21.4 L12.6 20.1 L9.5 13.4 L15.6 13.4 Z' fill='${fill}' stroke='#241505' stroke-width='1.4' stroke-linejoin='round'/>`;
const ring = (c) => `<circle cx='12' cy='12' r='6.5' fill='none' stroke='#120a04' stroke-width='3.4'/><circle cx='12' cy='12' r='6.5' fill='none' stroke='${c}' stroke-width='1.8'/>`
  + `<path d='M12 1v6M12 17v6M1 12h6M17 12h6' stroke='#120a04' stroke-width='3.4'/><path d='M12 1.5v5M12 17.5v5M1.5 12h5M17.5 12h5' stroke='${c}' stroke-width='1.6'/>`;
const CURSORS = {
  arrow: { img: svg(arrow('#efe2bd')), hx: 2, hy: 2 },
  hand: { img: svg(arrow('#ffd257')), hx: 2, hy: 2 },
  attack: { img: svg(ring('#ff5a46')), hx: 12, hy: 12 },
  gather: { img: svg(ring('#ffe27a')), hx: 12, hy: 12 },
  build: { img: svg(`<rect x='5' y='5' width='14' height='14' fill='none' stroke='#120a04' stroke-width='3.4'/><rect x='5' y='5' width='14' height='14' fill='none' stroke='#8dff9a' stroke-width='1.7'/><path d='M12 8v8M8 12h8' stroke='#8dff9a' stroke-width='1.7'/>`), hx: 12, hy: 12 },
};

export class MouseLock {
  constructor(game) {
    this.g = game;
    this.want = (() => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } })();
    this.x = innerWidth / 2; this.y = innerHeight / 2;
    this.hover = null;
    const el = (this.el = document.createElement('div'));
    el.id = 'vcursor';
    document.body.appendChild(el);
    this.kind = '';

    document.addEventListener('pointerlockchange', () => this.changed());
    document.addEventListener('pointerlockerror', () => this.failed());
    for (const t of BTN_EVENTS) window.addEventListener(t, (e) => this.redirect(e), true);
    window.addEventListener('mousemove', (e) => this.moved(e), true);
    window.addEventListener('wheel', (e) => this.wheel(e), { capture: true, passive: false });
    // with the option on, a click on the map (a user gesture) takes the lock back
    window.addEventListener('mousedown', (e) => {
      if (this.want && !this.locked && e.isTrusted && e.target === this.g.s3d.renderer.domElement && !this.g.menuOpen) this.lock(e.clientX, e.clientY);
    }, true);
    window.addEventListener('resize', () => this.clamp());
  }

  get locked() { return document.pointerLockElement === document.documentElement; }

  // Turn the option on or off (from a click: locking needs a user gesture).
  setWanted(on) {
    this.want = on;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* storage may be blocked */ }
    if (on) this.lock(this.g.input.mouse.x, this.g.input.mouse.y);
    else if (this.locked) document.exitPointerLock();
    this.label();
  }

  lock(x, y) {
    this.x = x; this.y = y; this.clamp();
    const el = document.documentElement;
    if (!el.requestPointerLock) { this.failed(); return; }
    try {
      const p = el.requestPointerLock();
      if (p && p.catch) p.catch(() => this.failed());
    } catch { this.failed(); }
  }

  failed() {
    if (this.want && !this.warned) {
      this.warned = true;
      this.g.hud.notify("The mouse can't be locked here. Open the game in its own browser tab, or click the map to try again.", 'warn');
      setTimeout(() => { this.warned = false; }, 4000);
    }
  }

  changed() {
    const on = this.locked;
    document.body.classList.toggle('mlock', on);
    this.el.style.display = on ? 'block' : 'none';
    if (on) {
      this.place();
      this.tick = setInterval(() => this.style(), 120); // cursor follows mode changes even when still
      this.hover = null;
      this.g.hud.notify('Mouse kept in the game. Esc releases it; right-click cancels building.', 'good');
    } else {
      clearInterval(this.tick);
      // tell the game where the cursor is now and that nothing is hovered any more
      if (this.hover) this.send('mouseout', this.hover, null, {}), this.hover = null;
      if (this.want) this.g.hud.notify('Mouse released. Click the map to keep it in the game again.');
    }
    this.label();
  }

  label() {
    const b = document.getElementById('lock-btn');
    if (b) { b.classList.toggle('on', this.locked); b.title = this.locked ? 'Mouse kept in the game (Esc releases it)' : 'Keep the mouse in the game (for several monitors)'; }
    const m = document.getElementById('im-lock');
    if (m) m.textContent = `Keep mouse in game: ${this.want ? 'on' : 'off'}`;
  }

  clamp() {
    this.x = Math.max(0, Math.min(innerWidth - 1, this.x));
    this.y = Math.max(0, Math.min(innerHeight - 1, this.y));
  }

  place() {
    const c = CURSORS[this.kind] || CURSORS.arrow;
    this.el.style.transform = `translate(${this.x - c.hx}px, ${this.y - c.hy}px)`;
  }

  // pick the cursor picture from the game's cursor state and what is under the cursor
  style(target = this.hover) {
    const b = document.body.classList;
    let k = 'arrow';
    if (b.contains('amove') || b.contains('c-attack')) k = 'attack';
    else if (b.contains('placing') || b.contains('c-build')) k = 'build';
    else if (b.contains('c-gather')) k = 'gather';
    else if (b.contains('c-hover')) k = 'hand';
    if (target && target !== this.g.s3d.renderer.domElement) {
      k = target.closest?.('button:not(:disabled), .cmd:not(.empty), .qitem, .mini, #minimap, summary, a, [data-id]') ? 'hand' : 'arrow';
    }
    if (k !== this.kind) {
      this.kind = k;
      const c = CURSORS[k];
      this.el.style.backgroundImage = c.img;
      this.place();
    }
  }

  send(type, target, related, src, Ctor = MouseEvent, extra = {}) {
    if (!target) return true;
    const init = {
      bubbles: !['mouseenter', 'mouseleave'].includes(type), cancelable: true, composed: true, view: window,
      clientX: this.x, clientY: this.y, screenX: this.x, screenY: this.y,
      button: src.button || 0, buttons: src.buttons || 0, detail: src.detail || 0,
      ctrlKey: !!src.ctrlKey, shiftKey: !!src.shiftKey, altKey: !!src.altKey, metaKey: !!src.metaKey,
      movementX: src.movementX || 0, movementY: src.movementY || 0, relatedTarget: related, ...extra,
    };
    return target.dispatchEvent(new Ctor(type, init));
  }

  at() { return document.elementFromPoint(this.x, this.y) || document.body; }

  moved(e) {
    if (!this.locked || !e.isTrusted) return;
    e.stopImmediatePropagation();
    this.x += e.movementX; this.y += e.movementY;
    this.clamp();
    this.place();
    const t = this.at();
    if (t !== this.hover) this.hoverTo(t, e);
    this.style(t);
    this.send('mousemove', t, null, e);
  }

  // mouseout/over on the two elements, leave/enter along the parts of their trees that differ
  hoverTo(t, e) {
    const old = this.hover;
    const chain = (n) => { const a = []; for (; n; n = n.parentElement) a.push(n); return a; };
    const oldC = chain(old), newC = chain(t);
    if (old) {
      this.send('mouseout', old, t, e);
      for (const n of oldC) { if (newC.includes(n)) break; this.send('mouseleave', n, t, e); }
    }
    this.send('mouseover', t, old, e);
    const enter = [];
    for (const n of newC) { if (oldC.includes(n)) break; enter.push(n); }
    for (const n of enter.reverse()) this.send('mouseenter', n, old, e);
    this.hover = t;
  }

  redirect(e) {
    if (!this.locked || !e.isTrusted) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const t = this.at();
    const ok = this.send(e.type, t, null, e);
    // a click on a text field or button should also focus it, as a real click would
    if (e.type === 'mousedown' && ok && t.focus && t.matches?.('input, select, textarea, button')) t.focus();
  }

  wheel(e) {
    if (!this.locked || !e.isTrusted) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    this.send('wheel', this.at(), null, e, WheelEvent, { deltaX: e.deltaX, deltaY: e.deltaY, deltaZ: e.deltaZ, deltaMode: e.deltaMode });
  }
}
