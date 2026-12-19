import '@fontsource/unifrakturmaguntia/400.css';
import '@fontsource/cinzel/400.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/im-fell-english/400.css';
import '@fontsource/im-fell-english/400-italic.css';
import { World } from './world.js';
import { Scene3D } from './render/scene.js';
import { FX } from './render/fx.js';
import { Views } from './render/views.js';
import { lookOf } from './render/models.js';
import { HUD, escapeHtml } from './hud.js';
import { Input } from './input.js';
import { LocalConnection, NetConnection } from './net.js';
import { renderHotkeys } from './hotkeys.js';
import { loadAssets } from './render/assets.js';
import { loadSprites } from './render/sprites.js';
import { loadGround } from './render/ground.js';
import { setGraphicsHigh } from './render/post.js';
import { MouseLock } from './mouselock.js';
import { audio } from './audio.js';
import { VilDebug } from './vildebug.js';
import { UNITS, BUILDINGS, TECHS, AGES, defOf, GAME_SPEED } from '../shared/defs.js';

const $ = (id) => document.getElementById(id);

// ---------- tiny synthesized sound effects ----------
let actx = null;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};
let soundOn = store.get('roe-sound') !== 'off';
audio.setEnabled(soundOn);
function sound(kind) {
  if (!soundOn) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime;
    const tone = (f, d, type = 'sine', vol = 0.05, delay = 0, slide = 0) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t + delay);
      if (slide) o.frequency.exponentialRampToValueAtTime(f * slide, t + delay + d);
      g.gain.setValueAtTime(0, t + delay);
      g.gain.linearRampToValueAtTime(vol, t + delay + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + d);
      o.connect(g).connect(actx.destination);
      o.start(t + delay); o.stop(t + delay + d + 0.02);
    };
    const S = {
      select: () => tone(660, 0.08, 'triangle', 0.04),
      ack: () => { tone(520, 0.07, 'triangle', 0.04); tone(780, 0.09, 'triangle', 0.035, 0.06); },
      attack: () => { tone(220, 0.12, 'sawtooth', 0.03, 0, 0.6); tone(330, 0.1, 'square', 0.015, 0.05); },
      error: () => tone(140, 0.18, 'square', 0.03),
      build: () => { tone(180, 0.1, 'triangle', 0.06, 0, 0.5); tone(240, 0.08, 'triangle', 0.04, 0.09, 0.5); },
      click: () => tone(900, 0.04, 'triangle', 0.025),
      done: () => { tone(523, 0.15, 'triangle', 0.04); tone(659, 0.15, 'triangle', 0.04, 0.1); tone(784, 0.25, 'triangle', 0.04, 0.2); },
      bell: () => [0, 0.45, 0.9].forEach((d) => { tone(1046, 1.1, 'sine', 0.05, d); tone(1568, 0.8, 'sine', 0.02, d); tone(523, 1.2, 'triangle', 0.025, d); }),
      allclear: () => { tone(784, 0.5, 'sine', 0.04); tone(1046, 0.7, 'sine', 0.04, 0.3); },
      alarm: () => { tone(440, 0.15, 'square', 0.03); tone(440, 0.15, 'square', 0.03, 0.25); },
      fanfare: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, 'triangle', 0.05, i * 0.12)),
    };
    S[kind]?.();
  } catch { /* audio unavailable */ }
}

// the selection sound for a unit or animal, if it has one
function unitVoice(e) {
  const cls = UNITS[e.t]?.cls || [];
  if (e.t === 'villager') return lookOf('villager', e.id) === 'villager_f' ? 'sel_vil_f' : 'sel_vil_m';
  if (e.t === 'sheep' || e.t === 'deer' || e.t === 'boar') return `sel_${e.t}`;
  if (cls.includes('cavalry')) return 'sel_horse';
  if (cls.includes('infantry') || cls.includes('archer')) return 'sel_sol';
  if (cls.includes('monk')) return 'sel_monk';
  if (cls.includes('siege')) return 'ord_siege';
  if (cls.includes('ship')) return 'sel_vil_m';
  return null;
}

// The answer a group gives to an order: soldiers speak for a mixed group, then riders (a horse),
// monks, siege engines and last villagers (fishermen answer like villagers).
function orderVoice(units) {
  const has = (c) => units.some((u) => UNITS[u.t]?.cls.includes(c));
  if (has('infantry') || has('archer')) return 'ord_sol';
  if (has('cavalry')) return 'sel_horse';
  if (has('monk')) return 'ord_monk';
  if (has('siege')) return 'ord_siege';
  const v = units.find((u) => u.t === 'villager');
  if (v) return lookOf('villager', v.id) === 'villager_f' ? 'ord_vil_f' : 'ord_vil_m';
  if (has('ship')) return 'ord_vil_m';
  return null;
}

class Game {
  constructor(conn, info) {
    this.conn = conn;
    this.local = conn instanceof LocalConnection;
    this.world = new World(info);
    this.s3d = new Scene3D($('gl'), this.world);
    this.fx = new FX(this.s3d);
    this.views = new Views(this.s3d, this.world, this.fx);
    audio.attach(this.s3d, this.world);
    this.audio = audio;
    audio.startAmbient();
    this.selection = [];
    // the plain selection click is left out when the selection has just played its own sound
    this.sound = (kind) => { if (kind === 'select' && performance.now() - (this.voiceAt || 0) < 80) return; sound(kind); };
    this.hud = new HUD(this);
    this.input = new Input(this);
    this.vilDebug = new VilDebug(this);
    this.overlay = $('overlay');
    this.octx = this.overlay.getContext('2d');
    this.flashes = [];
    this.lastAlarm = -1e9;
    this.ended = false;
    this.menuOpen = false;
    // face the map centre from behind the Town Center, on the side the starting villagers and scout are on
    const start = this.world.homes[this.world.you];
    const half = this.world.size / 2;
    const ax = start.x - half, az = start.z - half, al = Math.hypot(ax, az) || 1;
    this.s3d.cam.yaw = Math.atan2(ax, az); // the camera sits at target + (sin yaw, cos yaw) * distance
    this.s3d.focus(start.x + (ax / al) * 2.1, start.z + (az / al) * 2.1);
    setTimeout(() => this.hud.notify('Your Scout is ready. Press , to select it and right-click to explore.', 'good'), 1500);

    this.world.on('remove', (e) => {
      if (this.selection.includes(e.id)) this.select(this.selection.filter((id) => id !== e.id), true);
    });
    this.world.on('event', (ev) => this.onEvent(ev));
    window.addEventListener('resize', () => this.resize());
    this.resize();
    $('menu-btn').onclick = () => this.toggleMenu(true);
    $('fs-btn').onclick = () => this.toggleFullscreen();
    this.mouselock = new MouseLock(this);
    // on: lock now; already locked: turn the option off
    $('lock-btn').onclick = () => this.mouselock.setWanted(!this.mouselock.locked);
    this.mouselock.label();
    const fsLabel = () => {
      const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
      $('fs-btn').title = on ? 'Leave full screen (F11 or Esc)' : 'Full screen (F11)';
      $('im-fs').textContent = on ? 'Leave full screen' : 'Full screen';
    };
    document.addEventListener('fullscreenchange', fsLabel);
    document.addEventListener('webkitfullscreenchange', fsLabel);
    this.last = performance.now();
    this.fogT = 0;
    requestAnimationFrame((t) => this.frame(t));
  }

  send(cmd) { this.conn.send(cmd); }

  // Units answer an order out loud instead of the interface beep, at most every 0.7 s.
  orderAck(units) {
    const voice = orderVoice(units);
    if (!voice) { this.sound('ack'); return; }
    const now = performance.now();
    if (now - (this.orderAt || 0) < 700) return;
    this.orderAt = now;
    audio.play(voice, { vol: voice === 'sel_horse' ? 0.8 : 1 });
  }

  selectedEnts() { return this.selection.map((id) => this.world.ents.get(id)).filter(Boolean); }
  select(ids, keepPage = false) {
    // don't mix own units with buildings/enemies
    const w = this.world;
    let ents = ids.map((id) => w.ents.get(id)).filter(Boolean);
    const ownUnits = ents.filter((e) => e.o === w.you && e.kind === 'unit');
    if (ownUnits.length) ents = ownUnits;
    else if (ents.length > 1) ents = ents.slice(0, 1);
    const before = this.selection;
    this.selection = ents.map((e) => e.id);
    // a building announces itself with its own sound when it becomes the selection
    const b = ents.length === 1 && ents[0].kind === 'building' ? ents[0] : null;
    if (b && b.b >= 100 && !(before.length === 1 && before[0] === b.id)) {
      audio.play(`bld_${b.t}`);
      this.voiceAt = performance.now();
    }
    // so do scouts, villagers and animals, once per new selection
    const u = ents.find((e) => e.kind === 'unit' && (UNITS[e.t]?.cls.includes('infantry') || UNITS[e.t]?.cls.includes('archer'))) || ents.find((e) => e.kind === 'unit');
    const voice = u && unitVoice(u);
    if (voice && !ents.every((e) => before.includes(e.id))) {
      audio.play(voice);
      this.voiceAt = performance.now();
    }
    if (this.hud && !keepPage) this.hud.page = null;
    this.views.setSelection(this.selection);
  }
  centerOnSelection() {
    const s = this.selectedEnts();
    if (!s.length) return;
    let x = 0, z = 0;
    for (const e of s) { x += e.rx ?? e.x; z += e.rz ?? e.z; }
    this.s3d.focus(x / s.length, z / s.length);
  }
  flashTarget(e, kind) { this.flashes.push({ id: e.id, kind, t: 0 }); }

  // Clashes, bowstrings and arrows landing, placed where they happen.
  combatSound(ev, a, t) {
    const w = this.world;
    if (!t || !(w.isVisible(t) || (a && w.isVisible(a)))) return;
    const tx = t.rx ?? t.x, tz = t.rz ?? t.z;
    if (ev.e === 'shot' && ev.k === 'rock') {
      if (a) audio.play('build', { x: a.rx ?? a.x, z: a.rz ?? a.z, rate: 0.5 });
      const d = a ? Math.hypot(ev.x - (a.rx ?? a.x), ev.z - (a.rz ?? a.z)) : 4;
      audio.play('collapse', { x: ev.x, z: ev.z, vol: 0.4, rate: 1.5, delay: d / 9 + 0.1 });
    } else if (ev.e === 'shot' && ev.k === 'bolt') {
      if (a) audio.play('bow', { x: a.rx ?? a.x, z: a.rz ?? a.z, rate: 0.6, vol: 1.2 });
      const d = a ? Math.hypot(tx - (a.rx ?? a.x), tz - (a.rz ?? a.z)) : 4;
      audio.play('arrowhit', { x: tx, z: tz, rate: 0.7, delay: d / 14 + 0.05 });
    } else if (ev.e === 'shot') {
      if (a) audio.play('bow', { x: a.rx ?? a.x, z: a.rz ?? a.z });
      const d = a ? Math.hypot(tx - (a.rx ?? a.x), tz - (a.rz ?? a.z)) : 4;
      audio.play('arrowhit', { x: tx, z: tz, delay: d / 16 + 0.05 });
    } else if (t.kind === 'building') {
      audio.play('build', { x: tx, z: tz, vol: 0.8, rate: 0.8 });
    } else if (a && UNITS[a.t]?.line === 'spearman') {
      audio.play('spear', { x: tx, z: tz });
    } else if (a && a.t === 'villager' && UNITS[t.t]?.animal) {
      audio.play('butcher', { x: tx, z: tz, vol: 0.9 }); // a hunter's knife, not a spear thrust
    } else if (a && (a.t === 'villager' || a.t === 'boar')) {
      audio.play(a.t === 'boar' ? 'boar' : 'spear', { x: tx, z: tz, vol: 0.7 });
    } else {
      audio.play('sword', { x: tx, z: tz });
    }
    if (t.t === 'boar' && Math.random() < 0.35) audio.play('boar', { x: tx, z: tz });
  }

  // Returns true on the second request within 3 seconds (a dialog-free confirm).
  confirmTwice(key, message) {
    const now = performance.now();
    if (this.pending && this.pending.key === key && now - this.pending.t < 3000) { this.pending = null; return true; }
    this.pending = { key, t: now };
    this.hud.notify(message, 'warn');
    return false;
  }

  onEvent(ev) {
    const w = this.world, me = w.you;
    if (ev.e === 'tech' && ev.p === me) {
      if (TECHS[ev.t].advance) { this.hud.notify(`You have advanced to the ${AGES[TECHS[ev.t].advance]}!`, 'good'); audio.play('fanfare'); }
      else { this.hud.notify(`${TECHS[ev.t].name} researched`, 'good'); sound('done'); }
    } else if (ev.e === 'tech' && TECHS[ev.t].advance) {
      this.hud.notify(`${w.players[ev.p].name} has reached the ${AGES[TECHS[ev.t].advance]}`);
    } else if (ev.e === 'built') {
      const b = w.ents.get(ev.i);
      if (b && b.o === me && w.tick > 5) { this.hud.notify(`${BUILDINGS[b.t].name} completed`); audio.play('complete'); }
    } else if (ev.e === 'trained') {
      const b = w.ents.get(ev.i);
      if (b && b.o === me && ev.t !== 'villager' && this.selection.includes(b.id)) sound('click');
      if (b && b.o === me && UNITS[ev.t].cls.includes('cavalry')) audio.play('horse', { vol: 0.7 });
    } else if (ev.e === 'hit' || ev.e === 'shot') {
      const t = w.ents.get(ev.b), a = w.ents.get(ev.a);
      this.combatSound(ev, a, t);
      if (t && t.o === me && a && a.o !== me && a.o >= 0 && performance.now() - this.lastAlarm > 20000) {
        this.lastAlarm = performance.now();
        this.hud.notify('You are under attack!', 'warn');
        audio.play('horn');
        this.alarmAt = { x: t.rx ?? t.x, z: t.rz ?? t.z, t: performance.now() };
      }
    } else if (ev.e === 'die') {
      if (w.revealAll || ev.o === me || w.fogAt(ev.x, ev.z) === 2) {
        // animals give a short soft cry of their own, not a soldier's death groan
        if (UNITS[ev.t]?.animal) audio.play(`sel_${ev.t}`, { x: ev.x, z: ev.z, vol: 0.55 });
        else audio.play('die', { x: ev.x, z: ev.z, rate: ev.t === 'villager' ? 1.1 : 0.95 });
      }
    } else if (ev.e === 'collapse') {
      if (w.revealAll || w.fogAt(ev.x, ev.z) > 0) audio.play('collapse', { x: ev.x, z: ev.z, vol: ev.farm ? 0 : 1 });
    } else if (ev.e === 'farmdead' && ev.o === me) {
      this.hud.notify('A farm is exhausted: reseed it, or queue reseeds at the Mill', 'warn');
    } else if (ev.e === 'bell' && ev.p === me) {
      this.hud.notify('Town Bell! Villagers are taking shelter.', 'warn'); audio.play('bell');
    } else if (ev.e === 'allclear' && ev.p === me) {
      this.hud.notify('All clear: villagers are going back to work.', 'good'); sound('allclear'); audio.play('bell', { vol: 0.35, rate: 1.15 });
    } else if (ev.e === 'convert' && ev.t !== 'sheep') {
      const name = UNITS[ev.t].name;
      if (ev.o === me) { this.hud.notify(`Your monk converted an enemy ${name}!`, 'good'); audio.play('fanfare', { vol: 0.4, rate: 1.4 }); }
      else if (ev.from === me) { this.hud.notify(`Your ${name} was converted by an enemy monk!`, 'warn'); audio.play('horn', { vol: 0.6 }); }
    } else if (ev.e === 'convert' && ev.o === me) {
      if (performance.now() - (this.lastSheep || 0) > 4000) { this.hud.notify('Sheep found!', 'good'); audio.play('sheep'); }
      this.lastSheep = performance.now();
    } else if (ev.e === 'defeat') {
      if (ev.p !== me) this.hud.notify(`${w.players[ev.p].name} has been defeated`, 'good');
    }
  }

  resize() {
    this.s3d.resize();
    this.fx.resize();
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.overlay.width = window.innerWidth * dpr;
    this.overlay.height = window.innerHeight * dpr;
    this.octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const t = now / 1000;
    this.world.update(now);
    this.fogT -= dt;
    if (this.fogT <= 0) { this.fogT = 0.1; this.world.updateFog(); this.s3d.updateFog(); }
    if (!this.menuOpen) this.input.update(dt);
    this.views.update(t, dt);
    this.s3d.trees.flush();
    // well-used routes (villagers to and from their work) wear into dirt paths
    this.wearT = (this.wearT || 0) - dt;
    if (this.wearT <= 0) {
      this.wearT = 0.5;
      for (const e of this.world.ents.values()) {
        if (e.kind === 'unit' && e.s === 'w' && !UNITS[e.t].animal) this.s3d.wear(e.rx, e.rz, e.t === 'villager' ? 0.03 : 0.012);
      }
    }
    this.s3d.flushGround();
    this.fx.update(dt);
    this.s3d.render(t);
    this.watchFrameRate(dt);
    this.drawOverlay(dt);
    this.hud.update(now);
    if (this.world.over && !this.ended) {
      this.ended = true;
      setTimeout(() => {
        const won = this.world.winner === this.world.you;
        if (won) audio.play('fanfare'); else audio.play('horn');
        this.hud.showGameOver(won, this.world.players);
        this.world.revealAll = true;
      }, 1200);
    }
  }

  drawOverlay(dt) {
    const c = this.octx, w = this.world, s3d = this.s3d;
    c.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const sel = new Set(this.selection);
    const bar = (x, y, wd, f, own) => {
      c.fillStyle = 'rgba(0,0,0,0.65)';
      c.fillRect(x - wd / 2 - 1, y - 1, wd + 2, 6);
      c.fillStyle = f > 0.5 ? (own ? '#5fd35f' : '#e2524a') : f > 0.25 ? '#e2c044' : '#e2524a';
      if (!own && f > 0.5) c.fillStyle = '#e2524a';
      c.fillRect(x - wd / 2, y, wd * Math.max(0, f), 4);
    };
    for (const e of w.ents.values()) {
      if (e.kind === 'resource') continue;
      const def = defOf(e.t);
      const mhp = w.maxHp(e);
      const damaged = e.h < mhp;
      const building = e.kind === 'building';
      const constructing = building && e.b < 100;
      if (!sel.has(e.id) && !damaged && !constructing) continue;
      if (!w.isVisible(e)) continue;
      const x = building ? e.x : e.rx, z = building ? e.z : e.rz;
      const hy = building ? (e.t === 'town_center' ? [3.0, 3.8, 4.2, 5.3][Math.min(3, this.world.players[e.o]?.age || 0)] : e.t === 'tower' ? 4.2 : e.t === 'castle' ? 4.4 : e.size * 0.9 + 0.6) * (constructing ? Math.max(0.3, e.b / 100) : 1) : e.t === 'knight' || e.t === 'scout' ? 1.55 : e.t === 'mangonel' || e.t === 'ram' || e.t === 'scorpion' ? 1.3 : UNITS[e.t]?.line === 'war_elephant' ? (e.t === 'elite_war_elephant' ? 2.7 : 2.3) : e.t === 'fishing_ship' ? 1.6 : 1.05;
      const p = s3d.toScreen(x, (building ? s3d.heightAt(x, z) : this.views.unitY(e)) + hy, z);
      if (p.behind || p.x < -50 || p.y < -50 || p.x > window.innerWidth + 50 || p.y > window.innerHeight) continue;
      const wd = building ? 16 + e.size * 12 : 26;
      bar(p.x, p.y, wd, e.h / mhp, e.o === w.you);
      if (constructing) {
        c.fillStyle = 'rgba(0,0,0,0.65)';
        c.fillRect(p.x - wd / 2 - 1, p.y + 6, wd + 2, 5);
        c.fillStyle = '#e8d9a8';
        c.fillRect(p.x - wd / 2, p.y + 7, wd * e.b / 100, 3);
      }
    }
    // target flashes
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      const e = w.ents.get(f.id);
      if (!e || f.t > 0.6) { this.flashes.splice(i, 1); continue; }
      if (Math.floor(f.t * 8) % 2) continue;
      const x = e.rx ?? e.x, z = e.rz ?? e.z;
      const p = s3d.toScreen(x, s3d.heightAt(x, z) + 0.3, z);
      if (p.behind) continue;
      const r = e.kind === 'building' ? e.size * 14 : 16;
      c.strokeStyle = f.kind === 'enemy' ? '#ff5a4a' : f.kind === 'neutral' ? '#ffe27a' : '#7dff8a';
      c.lineWidth = 2;
      c.beginPath(); c.ellipse(p.x, p.y, r, r * 0.55, 0, 0, Math.PI * 2); c.stroke();
    }
    this.vilDebug.draw(c, dt);
    // drag box
    const d = this.input.drag;
    if (d && (Math.abs(d.x1 - d.x0) > 5 || Math.abs(d.y1 - d.y0) > 5)) {
      c.strokeStyle = 'rgba(140,255,150,0.95)';
      c.fillStyle = 'rgba(140,255,150,0.08)';
      c.lineWidth = 1;
      const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1);
      c.fillRect(x, y, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      c.strokeRect(x + 0.5, y + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    }
  }

  // If the machine can't keep up with the full lighting (below ~25 fps for a few seconds once
  // the game has settled), turn the post-processing off for this session so scrolling stays
  // smooth. The menu can turn it back on.
  watchFrameRate(dt) {
    const post = this.s3d.post;
    this.fpsAge = (this.fpsAge || 0) + dt;
    this.avgDt = this.avgDt === undefined ? dt : this.avgDt + (dt - this.avgDt) * 0.05;
    if (!post.enabled || this.autoLowered || this.fpsAge < 6 || document.hidden) { this.slowFor = 0; return; }
    this.slowFor = this.avgDt > 0.04 ? (this.slowFor || 0) + dt : 0;
    if (this.slowFor > 4) {
      post.enabled = false;
      this.autoLowered = true;
      this.hud.notify('Graphics lowered for smoother play (Menu > Graphics to change)', 'warn');
    }
  }

  // Must run from a click or key press. The artifact viewer allows it; some embeds may not.
  toggleFullscreen() {
    const d = document, el = d.documentElement;
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      return;
    }
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    const refused = () => this.hud.notify("Full screen isn't allowed here. Open the game in its own browser tab, then try again.", 'warn');
    if (!req) { refused(); return; }
    try {
      const p = req.call(el, { navigationUI: 'hide' });
      if (this.mouselock.want && !this.mouselock.locked) this.mouselock.lock(this.input.mouse.x, this.input.mouse.y);
      if (p && p.catch) p.catch(refused);
      // in full screen, keep Ctrl+T / Ctrl+W / Ctrl+N for the game (tower, wall, town center)
      if (p && p.then) p.then(() => navigator.keyboard?.lock?.().catch(() => {}), () => {});
    } catch { refused(); }
  }

  toggleMenu(open) {
    this.menuOpen = open;
    const el = $('ingame-menu');
    el.classList.toggle('hidden', !open);
    if (this.local) this.conn.paused = open;
    if (!open) return;
    $('im-status').textContent = this.local ? 'Game paused' : 'Online game (still running)';
    $('im-speed').classList.toggle('hidden', !this.local);
    $('im-speed').textContent = `Game speed: ${this.conn.speed || GAME_SPEED}x`;
    $('im-sound').textContent = `Sound: ${soundOn ? 'on' : 'off'}`;
    $('im-gfx').textContent = `Graphics: ${this.s3d.post.enabled ? 'high' : 'low (faster)'}`;
  }
}

// ---------- menus ----------
let conn = null, game = null;

let pendingSnaps = [];
async function startGame(info) {
  $('menu-msg').textContent = 'Loading models…';
  await Promise.all([loadAssets(), loadGround(), loadSprites()]);
  $('screens').classList.add('hidden');
  game = new Game(conn, info);
  window.__game = game;
  for (const s of pendingSnaps) game.world.apply(s);
  pendingSnaps = [];
}

const handlers = {
  onStart: (info) => startGame(info),
  onSnap: (s) => (game ? game.world.apply(s) : pendingSnaps.push(s)),
  onLobby: (m) => showLobby(m),
  onGames: (list) => showGames(list),
  onKicked: (msg) => { showScreen('browser'); $('browser-msg').textContent = msg; conn?.raw({ t: 'browse' }); },
  onError: (msg) => {
    if (game) { game.hud.notify(msg, 'warn'); return; }
    if (msg.startsWith('Disconnected')) { conn = null; showScreen('menu'); $('menu-msg').textContent = msg; return; }
    const where = !$('lobby').classList.contains('hidden') ? 'lobby-msg' : !$('browser').classList.contains('hidden') ? 'browser-msg' : 'menu-msg';
    $(where).textContent = msg;
  },
};

function showScreen(id) {
  for (const s of ['menu', 'browser', 'lobby']) $(s).classList.toggle('hidden', s !== id);
  for (const m of ['menu-msg', 'browser-msg', 'lobby-msg']) $(m).textContent = '';
}

function playerName() {
  const n = ($('name').value || '').trim().slice(0, 16) || 'Player';
  store.set('roe-name', n);
  return n;
}

const picked = (name) => +(document.querySelector(`input[name="${name}"]:checked`)?.value || 2);
const MAP_LABEL = { 2: '2-player map', 4: '4-player map', 8: '8-player map' };

function showGames(list) {
  const el = $('games');
  if (!list.length) {
    el.innerHTML = '<div class="empty">No open games right now. Create one below and it shows up here for everyone.</div>';
    return;
  }
  el.innerHTML = list.map((g) => `<div class="game"><div><b>${escapeHtml(g.name)}</b><small>Host ${escapeHtml(g.host)} · ${MAP_LABEL[g.map] || ''}</small></div>
    <span class="count" title="Players in the game / places">${g.players} / ${g.players + g.open}</span>
    <button data-code="${escapeHtml(g.code)}" ${g.open ? '' : 'disabled'}>${g.open ? 'Join' : 'Full'}</button></div>`).join('');
  for (const b of el.querySelectorAll('button[data-code]')) b.onclick = () => conn.raw({ t: 'join', code: b.dataset.code, name: playerName() });
}

let lobbyState = null;
function showLobby(m) {
  if ($('lobby').classList.contains('hidden')) showScreen('lobby');
  lobbyState = m;
  $('lobby-name').textContent = m.name;
  $('lobby-info').textContent = `${MAP_LABEL[m.map]} · ${m.public ? 'listed for everyone' : 'private'} · code ${m.code}`;
  const me = m.slots[m.you];
  $('lobby-slots').innerHTML = m.slots.map((sl, i) => {
    const dot = sl.color ? `<span class="dot" style="background:${sl.color}"></span>` : '<span class="dot none"></span>';
    let who, tags = '', ctl = '';
    if (sl.k === 'human') {
      who = escapeHtml(sl.name) + (i === m.you ? ' <span class="tag">(you)</span>' : '');
      tags = sl.host ? '<span class="tag">Host</span>' : `<span class="tag ${sl.ready ? 'ok' : ''}">${sl.ready ? 'Ready' : 'Not ready'}</span>`;
      if (m.host && i !== m.you) ctl = `<button data-kick="${i}">Remove</button>`;
    } else {
      who = sl.k === 'ai' ? 'Computer' : sl.k === 'open' ? 'Open' : 'Closed';
      if (m.host) ctl = `<select data-slot="${i}" aria-label="Place ${i + 1}">${['open', 'ai', 'closed'].map((k) => `<option value="${k}" ${k === sl.k ? 'selected' : ''}>${{ open: 'Open', ai: 'Computer', closed: 'Closed' }[k]}</option>`).join('')}</select>`;
    }
    return `<li class="${sl.k === 'human' || sl.k === 'ai' ? '' : 'free'}">${dot}<span class="who">${who}</span>${tags}${ctl}</li>`;
  }).join('');
  for (const sel of $('lobby-slots').querySelectorAll('select[data-slot]')) sel.onchange = () => conn.raw({ t: 'slot', i: +sel.dataset.slot, k: sel.value });
  for (const b of $('lobby-slots').querySelectorAll('button[data-kick]')) b.onclick = () => conn.raw({ t: 'kick', i: +b.dataset.kick });
  const inGame = m.slots.filter((x) => x.k === 'human' || x.k === 'ai').length;
  $('lobby-start').classList.toggle('hidden', !m.host);
  $('lobby-start').disabled = !m.canStart;
  $('lobby-ready').classList.toggle('hidden', m.host);
  $('lobby-ready').textContent = me?.ready ? 'Not ready after all' : "I'm ready";
  $('lobby-wait').textContent = m.host
    ? inGame < 2 ? `Waiting for players. ${m.public ? 'Your game is in everyone\'s list; ' : ''}friends can also join with the code ${m.code}. Or set a place to Computer.`
      : m.canStart ? 'Everyone is ready. Start when you like.' : 'Waiting for every player to press Ready.'
    : 'Press Ready when you are set. The host starts the game.';
  const log = $('lobby-chat');
  const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
  log.innerHTML = m.chat.map((c) => c.from ? `<p><b>${escapeHtml(c.from)}:</b> ${escapeHtml(c.text)}</p>` : `<p class="sys">${escapeHtml(c.text)}</p>`).join('');
  if (atEnd) log.scrollTop = log.scrollHeight;
}

async function online(action) {
  if (conn && conn.ws && conn.ws.readyState === 1) { action(conn); return; }
  $('menu-msg').textContent = 'Connecting…';
  conn = new NetConnection(handlers);
  try {
    await conn.open();
  } catch {
    $('menu-msg').textContent = 'Online play needs the game server. Run "npm start" in the rts folder, then open the address it prints.';
    conn = null;
    return;
  }
  $('menu-msg').textContent = '';
  action(conn);
}

function initMenu() {
  $('name').value = store.get('roe-name') || '';
  // browsers only allow sound after the player has clicked or pressed a key
  const wake = () => { audio.init(); audio.resume(); };
  addEventListener('pointerdown', wake, true);
  addEventListener('keydown', wake, true);
  // the map size is remembered, and the note under the button says who you will face
  const saved = store.get('roe-map');
  for (const r of document.querySelectorAll('input[name="map"], input[name="cmap"]')) if (r.value === saved) r.checked = true;
  const aiNote = () => {
    const n = picked('map');
    $('ai-note').textContent = n === 2 ? 'One computer opponent.' : `${n - 1} computer opponents, every one for itself.`;
  };
  aiNote();
  for (const r of document.querySelectorAll('input[name="map"]')) r.onchange = () => { store.set('roe-map', r.value); aiNote(); };
  $('play-ai').onclick = () => {
    const n = picked('map');
    conn = new LocalConnection(handlers, { name: playerName(), mapPlayers: n, computers: n - 1 });
    conn.start();
  };
  $('play-solo').onclick = () => {
    conn = new LocalConnection(handlers, { name: playerName(), solo: true, mapPlayers: picked('map') });
    conn.start();
  };
  $('host').onclick = () => online((c) => {
    showScreen('browser');
    $('game-name').placeholder = `${playerName()}'s game`;
    c.raw({ t: 'browse' });
  });
  $('create').onclick = () => {
    store.set('roe-map', String(picked('cmap')));
    conn.raw({ t: 'create', name: playerName(), game: $('game-name').value.trim(), map: picked('cmap'), public: !$('game-private').checked });
  };
  $('browser-back').onclick = () => { conn?.close(); conn = null; showScreen('menu'); };
  $('join').onclick = () => {
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 4) { $('menu-msg').textContent = 'Enter the 4-letter game code.'; return; }
    online((c) => c.raw({ t: 'join', code, name: playerName() }));
  };
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join').click(); });
  $('lobby-start').onclick = () => conn.raw({ t: 'start' });
  $('lobby-ready').onclick = () => conn.raw({ t: 'ready', v: !lobbyState?.slots[lobbyState.you]?.ready });
  $('lobby-leave').onclick = () => { showScreen('browser'); conn.raw({ t: 'browse' }); };
  $('chat-form').onsubmit = (e) => {
    e.preventDefault();
    const text = $('chat-in').value.trim();
    if (text) conn.raw({ t: 'chat', text });
    $('chat-in').value = '';
  };

  $('im-resume').onclick = () => game.toggleMenu(false);
  $('im-speed').onclick = () => {
    const speeds = [1.25, 1.5, 2, 0.5, 1];
    conn.speed = speeds[(speeds.indexOf(conn.speed) + 1) % speeds.length];
    $('im-speed').textContent = `Game speed: ${conn.speed}x`;
  };
  $('im-sound').onclick = () => {
    soundOn = !soundOn;
    audio.setEnabled(soundOn);
    store.set('roe-sound', soundOn ? 'on' : 'off');
    $('im-sound').textContent = `Sound: ${soundOn ? 'on' : 'off'}`;
  };
  $('im-fs').onclick = () => { game.toggleMenu(false); game.toggleFullscreen(); };
  $('im-lock').onclick = () => { game.toggleMenu(false); game.mouselock.setWanted(!game.mouselock.want); };
  $('im-gfx').onclick = () => {
    const post = game.s3d.post;
    post.enabled = !post.enabled;
    setGraphicsHigh(post.enabled);
    $('im-gfx').textContent = `Graphics: ${post.enabled ? 'high' : 'low (faster)'}`;
  };
  $('im-resign').onclick = () => {
    if ($('im-resign').dataset.armed !== '1') {
      $('im-resign').dataset.armed = '1';
      $('im-resign').textContent = 'Click again to resign';
      setTimeout(() => { $('im-resign').dataset.armed = ''; $('im-resign').textContent = 'Resign'; }, 3000);
      return;
    }
    conn.send({ c: 'resign' });
    game.toggleMenu(false);
  };
  $('im-quit').onclick = () => location.reload();
  $('im-hotkeys').onclick = () => showHotkeys();
  $('menu-hotkeys').onclick = () => showHotkeys();
  $('hotkeys-close').onclick = () => hideHotkeys();
  $('hotkeys').addEventListener('mousedown', (e) => { if (e.target.id === 'hotkeys') hideHotkeys(); });
}

// Hotkey list: opened from either menu or with F1. Pauses a local game while open.
let hotkeysPaused = false;
export function hotkeysOpen() { return !$('hotkeys').classList.contains('hidden'); }
export function showHotkeys() {
  renderHotkeys($('hotkeys-list'));
  $('hotkeys').classList.remove('hidden');
  hotkeysPaused = false;
  if (game && !game.menuOpen) {
    game.menuOpen = true;
    if (game.local) game.conn.paused = true;
    hotkeysPaused = true;
  }
}
export function hideHotkeys() {
  $('hotkeys').classList.add('hidden');
  if (hotkeysPaused && game) {
    game.menuOpen = false;
    if (game.local) game.conn.paused = false;
  }
  hotkeysPaused = false;
}

initMenu();
loadSprites();
loadAssets(); // start downloading models and textures while the player is in the menu
loadGround();

// Online play needs the Node server; hide it gracefully when there is none.
(async () => {
  let ok = false;
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 10000); // a sleeping free-tier server can take a while to answer
    const r = await fetch('./health', { signal: ctl.signal });
    ok = r.ok && (await r.text()).trim() === 'ok';
  } catch { ok = false; }
  if (!ok) {
    for (const id of ['host', 'join', 'code']) $(id).disabled = true;
    $('online-note').textContent = 'Online multiplayer needs the game server (see the README). Playing against the computer works right here.';
  }
})();
