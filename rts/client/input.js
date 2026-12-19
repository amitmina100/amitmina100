// Mouse and keyboard: selection, orders, building placement, camera.

import { lacking } from './hud.js';
import { UNITS, BUILDINGS, BUILD_LIST, canAfford } from '../shared/defs.js';
import { createGhost } from './render/models.js';
import { showHotkeys, hideHotkeys, hotkeysOpen } from './main.js';

const EDGE = 26;      // px from the window edge that scrolls the map (faster the closer you get)
const EDGE_KEEP = 40; // leaving the page this close to an edge keeps scrolling
const PAN_ACCEL = 9;  // how quickly scrolling eases in (per second; higher = snappier)
const PAN_DECEL = 13; // and eases out when the cursor leaves the edge

// Screen-space picking only trusts points that project inside the window: anything behind the
// camera or just below the view projects far off screen with a huge on-screen size, which made
// trees and units near the camera "catch" clicks anywhere (an army sent into the enemy base walked
// back home instead).
const MAX_PICK = 70; // px
const offScreen = (p) => p.behind || p.x < -40 || p.y < -40 || p.x > window.innerWidth + 40 || p.y > window.innerHeight + 40;

export class Input {
  constructor(game) {
    this.g = game;
    this.mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2, inside: false };
    this.drag = null;
    this.mode = null; // { type: 'place', btype } | { type: 'amove' }
    this.keys = new Set();
    this.groups = {};
    this.lastClick = { t: 0, id: 0 };
    this.lastGroup = { t: 0, n: -1 };
    this.idleIdx = 0;
    const cv = game.s3d.renderer.domElement;
    this.cv = cv;

    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    document.getElementById('hud').addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('mousedown', (e) => this.down(e));
    window.addEventListener('mousemove', (e) => this.move(e));
    window.addEventListener('mouseup', (e) => this.up(e));
    // wheel zoom glides to its target instead of jumping a notch at a time
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const cam = this.g.s3d.cam;
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; // lines -> pixels
      cam.zoomTo = Math.max(12, Math.min(70, (cam.zoomTo ?? cam.dist) * Math.exp(Math.max(-200, Math.min(200, dy)) * 0.0012)));
    }, { passive: false });
    // Edge scrolling. If the cursor leaves the page through an edge (browser tab bar, the
    // frame around an embedded game), keep scrolling that way until it comes back.
    document.addEventListener('mouseout', (e) => {
      if (e.relatedTarget) return;
      const m = this.mouse, z = EDGE_KEEP;
      const ex = m.x <= z ? -1 : m.x >= window.innerWidth - z ? 1 : 0;
      const ey = m.y <= z ? 1 : m.y >= window.innerHeight - z ? -1 : 0;
      m.inside = false;
      m.out = ex || ey ? { x: ex, y: ey } : null;
    });
    document.addEventListener('mouseover', () => { this.mouse.inside = true; this.mouse.out = null; });
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.inside = false; this.mouse.out = null; });
    document.addEventListener('visibilitychange', () => { this.mouse.out = null; });
    window.addEventListener('keydown', (e) => this.keydown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key));

    const mm = document.getElementById('minimap');
    const mmAct = (e) => {
      const r = mm.getBoundingClientRect();
      const [x, z] = this.g.hud.minimapToWorld((e.clientX - r.left) * (mm.width / r.width), (e.clientY - r.top) * (mm.height / r.height));
      return [x, z];
    };
    mm.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const [x, z] = mmAct(e);
      if (e.button === 0) { this.g.s3d.focus(x, z); this.mmDrag = true; }
      else if (e.button === 2) this.orderGround(x, z, e.shiftKey);
    });
    mm.addEventListener('mousemove', (e) => { if (this.mmDrag) { const [x, z] = mmAct(e); this.g.s3d.focus(x, z); } });
    window.addEventListener('mouseup', () => { this.mmDrag = false; });
    mm.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---------- picking ----------
  pick(px, py) {
    const w = this.g.world, s3d = this.g.s3d;
    const ground = s3d.screenToGround(px, py);
    let best = null, bd = Infinity;
    for (const e of w.ents.values()) {
      if (e.kind !== 'unit') continue;
      const at = w.isVisible(e) ? { x: e.rx, z: e.rz } : w.remembered(e); // remembered game can be ordered on
      if (!at) continue;
      const y = s3d.heightAt(at.x, at.z);
      const p = s3d.toScreen(at.x, y + 0.45, at.z);
      const p2 = s3d.toScreen(at.x, y + 1.45, at.z);
      if (offScreen(p)) continue;
      const scale = Math.abs(p.y - p2.y);
      const r = Math.min(MAX_PICK, Math.max(10, (UNITS[e.t].radius + 0.18) * scale * 1.3));
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < r && d < bd) { bd = d; best = e; }
    }
    if (best) return best;
    for (const e of w.ents.values()) {
      if (e.kind !== 'building' || !w.isVisible(e)) continue;
      if (ground && ground.x >= e.tx - 0.1 && ground.x <= e.tx + e.size + 0.1 && ground.z >= e.tz - 0.1 && ground.z <= e.tz + e.size + 0.1) return e;
      const y = s3d.heightAt(e.x, e.z);
      const p = s3d.toScreen(e.x, y + e.size * 0.35, e.z);
      const p2 = s3d.toScreen(e.x, y + 1 + e.size * 0.35, e.z);
      if (offScreen(p)) continue;
      const scale = Math.abs(p.y - p2.y);
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < Math.min(MAX_PICK * e.size, e.size * 0.4 * scale) && d < bd) { bd = d; best = e; }
    }
    if (best) return best;
    for (const e of w.ents.values()) {
      if (e.kind !== 'resource' || !w.isVisible(e)) continue;
      if (ground && Math.abs(ground.x - e.x) < 0.65 && Math.abs(ground.z - e.z) < 0.65) {
        const d = Math.hypot(ground.x - e.x, ground.z - e.z);
        if (d < bd) { bd = d; best = e; }
      }
    }
    if (best) return best;
    // tall trees: test the crown on screen
    for (const e of w.ents.values()) {
      if (e.t !== 'tree' || !w.isVisible(e)) continue;
      const y = s3d.heightAt(e.x, e.z);
      const p = s3d.toScreen(e.x, y + 1.0, e.z);
      const p2 = s3d.toScreen(e.x, y + 2.0, e.z);
      if (offScreen(p)) continue;
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < Math.min(MAX_PICK, Math.abs(p.y - p2.y) * 0.4) && d < bd) { bd = d; best = e; }
    }
    return best;
  }

  // ---------- mouse ----------
  down(e) {
    this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.inside = true;
    if (e.button === 1) { e.preventDefault(); this.panDrag = { x: e.clientX, y: e.clientY }; return; }
    if (e.button === 2) {
      if (this.mode) { this.cancelMode(); return; }
      this.rightClick(e);
      return;
    }
    if (e.button !== 0) return;
    if (this.mode?.type === 'place') {
      if (this.mode.wall) { const sp = this.placeSpot(); if (sp) this.mode.start = [sp.tx, sp.tz]; return; }
      this.placeBuilding(e.shiftKey); return;
    }
    if (this.mode?.type === 'amove') { this.attackMoveClick(e); return; }
    this.drag = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
  }

  move(e) {
    this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.inside = true; this.mouse.out = null;
    if (this.drag) { this.drag.x1 = e.clientX; this.drag.y1 = e.clientY; }
    if (this.panDrag) {
      const dx = e.clientX - this.panDrag.x, dy = e.clientY - this.panDrag.y;
      this.panDrag = { x: e.clientX, y: e.clientY };
      const k = this.g.s3d.cam.dist * 0.0022;
      this.g.s3d.pan(-dx * k, dy * k * 1.3);
    }
  }

  up(e) {
    if (e.button === 1) { this.panDrag = null; return; }
    if (e.button === 0 && this.mode?.wall && this.mode.start) { this.placeWall(e.shiftKey); return; }
    if (e.button !== 0 || !this.drag) return;
    const d = this.drag;
    this.drag = null;
    const w = this.g.world;
    if (Math.abs(d.x1 - d.x0) < 6 && Math.abs(d.y1 - d.y0) < 6) {
      const t = this.pick(d.x0, d.y0);
      if (!t) { if (!d.shift) this.g.select([]); return; }
      const now = performance.now();
      const dbl = now - this.lastClick.t < 350 && this.lastClick.id === t.id;
      this.lastClick = { t: now, id: t.id };
      if ((dbl || d.ctrl) && t.kind === 'unit' && t.o === w.you) {
        // select all of this type on screen
        const ids = this.unitsInRect(0, 0, window.innerWidth, window.innerHeight - (document.getElementById('bottom')?.offsetHeight || 170), (u) => u.t === t.t);
        this.g.select(ids);
        return;
      }
      if (d.shift && t.o === w.you && t.kind === 'unit') {
        const sel = this.g.selection.filter((id) => w.ents.get(id)?.kind === 'unit');
        this.g.select(sel.includes(t.id) ? sel.filter((x) => x !== t.id) : [...sel, t.id]);
      } else this.g.select([t.id]);
      this.g.sound('select');
      return;
    }
    const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1), y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
    let ids = this.unitsInRect(x0, y0, x1, y1);
    // like AoE2, leave sheep out of a box that also catches villagers or soldiers
    const notAnimal = ids.filter((id) => !UNITS[w.ents.get(id).t].animal);
    if (notAnimal.length) ids = notAnimal;
    // prefer soldiers over villagers in mixed boxes? keep everything, AoE style
    if (d.shift) ids = [...new Set([...this.g.selection.filter((id) => w.ents.get(id)?.kind === 'unit'), ...ids])];
    if (ids.length || !d.shift) this.g.select(ids);
    if (ids.length) this.g.sound('select');
  }

  unitsInRect(x0, y0, x1, y1, filter = () => true) {
    const w = this.g.world, s3d = this.g.s3d;
    const ids = [];
    for (const e of w.ents.values()) {
      if (e.kind !== 'unit' || e.o !== w.you || !filter(e)) continue;
      const p = s3d.toScreen(e.rx, s3d.heightAt(e.rx, e.rz) + 0.4, e.rz);
      if (!offScreen(p) && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) ids.push(e.id);
    }
    return ids;
  }

  rightClick(e) {
    const w = this.g.world;
    const sel = this.g.selectedEnts().filter((x) => x.o === w.you);
    if (!sel.length) return;
    const units = sel.filter((x) => x.kind === 'unit');
    const target = this.pick(e.clientX, e.clientY);
    const ground = this.g.s3d.screenToGround(e.clientX, e.clientY);
    if (!units.length) {
      // rally point for production buildings
      const b = sel[0];
      if (b.kind === 'building' && (BUILDINGS[b.t].trains) && b.b >= 100) {
        // a flag on a resource, a building or an animal (new villagers go and eat a sheep or hunt)
        const animal = target && target.kind === 'unit' && UNITS[target.t]?.animal;
        if (target && (target.kind !== 'unit' || animal)) this.g.send({ c: 'rally', id: b.id, x: target.rx ?? target.x, z: target.rz ?? target.z, target: target.id });
        else if (ground) this.g.send({ c: 'rally', id: b.id, x: ground.x, z: ground.z });
        if (ground) this.g.fx.marker(ground.x, ground.z, 0xffffff);
      }
      return;
    }
    if (target && e.altKey && target.kind === 'building' && target.o === w.you && BUILDINGS[target.t].garrison && target.b >= 100) {
      this.g.send({ c: 'garrison', ids: units.map((u) => u.id), target: target.id });
      this.g.flashTarget(target, 'own');
      this.g.orderAck(units);
      return;
    }
    // infantry right-clicked onto one of our rams climb in (up to 4)
    if (target && target.kind === 'unit' && target.o === w.you && UNITS[target.t]?.holds && units.some((u) => UNITS[u.t].cls.includes('infantry'))) {
      const inf = units.filter((u) => UNITS[u.t].cls.includes('infantry'));
      this.g.send({ c: 'garrison', ids: inf.map((u) => u.id), target: target.id });
      this.g.flashTarget(target, 'own');
      this.g.orderAck(inf);
      return;
    }
    // villagers on an exhausted farm of ours replant it; say so if the wood is not there
    if (target && target.kind === 'building' && target.o === w.you && target.dd && units.some((u) => u.t === 'villager') &&
      w.me().res[1] < BUILDINGS.farm.cost.wood) {
      this.g.hud.notify(`You need ${BUILDINGS.farm.cost.wood} wood to reseed this farm`, 'warn');
      this.g.sound?.('error');
      return;
    }
    const monks = units.some((u) => UNITS[u.t].monk);
    if (target && target.id !== units[0].id && (target.kind !== 'unit' || target.o !== w.you || (UNITS[target.t].animal && units.some((u) => u.t === 'villager')) ||
      (monks && !UNITS[target.t].animal && target.h < UNITS[target.t].hp))) { // monks heal a hurt unit of yours
      this.g.send({ c: 'target', ids: units.map((u) => u.id), target: target.id });
      const enemy = target.o >= 0 && target.o !== w.you;
      this.g.flashTarget(target, enemy ? 'enemy' : target.o < 0 ? 'neutral' : 'own');
      this.g.orderAck(units);
      return;
    }
    if (ground) this.orderGround(ground.x, ground.z, e.shiftKey);
  }

  // Shift queues the spot as another flag on the units' route.
  orderGround(x, z, queue = false) {
    const w = this.g.world;
    const units = this.g.selectedEnts().filter((u) => u.o === w.you && u.kind === 'unit');
    if (units.length) {
      this.g.send({ c: 'move', ids: units.map((u) => u.id), x, z, queue });
      this.g.fx.marker(x, z);
      this.g.orderAck(units);
      return;
    }
    const b = this.g.selectedEnts().find((x) => x.o === w.you && x.kind === 'building' && BUILDINGS[x.t].trains);
    if (b) { this.g.send({ c: 'rally', id: b.id, x, z }); this.g.fx.marker(x, z, 0xffffff); }
  }

  // ---------- modes ----------
  startPlacing(btype) {
    this.cancelMode();
    this.mode = { type: 'place', btype, ghost: createGhost(btype) };
    this.g.s3d.scene.add(this.mode.ghost);
    const def = BUILDINGS[btype];
    if (def.wall && !def.gate) { this.mode.wall = true; this.mode.ghosts = []; this.mode.start = null; }
    document.body.classList.add('placing');
  }
  startAttackMove() {
    this.cancelMode();
    this.mode = { type: 'amove' };
    document.body.classList.add('amove');
  }
  cancelMode() {
    if (this.mode?.ghost) this.g.s3d.scene.remove(this.mode.ghost);
    for (const gh of this.mode?.ghosts || []) this.g.s3d.scene.remove(gh);
    this.mode = null;
    document.body.classList.remove('placing', 'amove');
  }

  placeSpot() {
    const g = this.g.s3d.screenToGround(this.mouse.x, this.mouse.y);
    if (!g) return null;
    const type = this.mode.btype, size = BUILDINGS[type].size;
    const tx = Math.round(g.x - size / 2), tz = Math.round(g.z - size / 2);
    // A Dock needs its whole footprint on water with land alongside, which is hard to hit by hand:
    // near a shore it snaps to the closest spot that fits, within three tiles of the cursor.
    if (BUILDINGS[type].dock && !this.g.world.canPlace(type, tx, tz)) {
      let best = null, bd = Infinity;
      for (let dz = -3; dz <= 3; dz++)
        for (let dx = -3; dx <= 3; dx++) {
          const d = dx * dx + dz * dz;
          if (d < bd && d <= 10 && this.g.world.canPlace(type, tx + dx, tz + dz)) { bd = d; best = { tx: tx + dx, tz: tz + dz, size }; }
        }
      if (best) return best;
    }
    return { tx, tz, size };
  }

  placeBuilding(keep) {
    const spot = this.placeSpot();
    if (!spot) return;
    const w = this.g.world;
    const me = w.me();
    const def = BUILDINGS[this.mode.btype];
    if (!w.canPlace(this.mode.btype, spot.tx, spot.tz)) { this.g.hud.notify(def.dock ? 'A Dock goes on water at the shore: move it to the edge of a lake' : "Can't build there", 'warn'); this.g.sound('error'); return; }
    if (!canAfford({ food: me.res[0], wood: me.res[1], gold: me.res[2], stone: me.res[3] }, def.cost)) { this.g.hud.notify(lacking({ food: me.res[0], wood: me.res[1], gold: me.res[2], stone: me.res[3] }, def.cost), 'warn'); this.g.sound('error'); return; }
    const vils = this.g.selectedEnts().filter((u) => u.t === 'villager' && u.o === w.you);
    if (!vils.length) { this.cancelMode(); return; }
    this.g.send({ c: 'build', type: this.mode.btype, tx: spot.tx, tz: spot.tz, ids: vils.map((v) => v.id) });
    this.g.sound('build');
    if (!keep) this.cancelMode();
  }

  // Tiles of a wall dragged from the press point to the cursor: a straight 8-connected line
  // (diagonal steps still block, since units never cut corners).
  wallTiles() {
    const sp = this.placeSpot();
    if (!sp) return [];
    const [x0, z0] = this.mode.start || [sp.tx, sp.tz];
    const x1 = sp.tx, z1 = sp.tz;
    const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
    const out = [];
    for (let k = 0; k <= Math.min(n, 79); k++) {
      const t = n ? k / n : 0;
      out.push([Math.round(x0 + (x1 - x0) * t), Math.round(z0 + (z1 - z0) * t)]);
    }
    return out;
  }

  placeWall(keep) {
    const w = this.g.world, me = w.me(), type = this.mode.btype, def = BUILDINGS[type];
    const tiles = this.wallTiles().filter(([x, z]) => w.canPlace(type, x, z));
    this.mode.start = null;
    if (!tiles.length) { this.g.hud.notify("Can't build there", 'warn'); this.g.sound('error'); return; }
    if (!canAfford({ food: me.res[0], wood: me.res[1], gold: me.res[2], stone: me.res[3] }, def.cost)) { this.g.hud.notify(lacking({ food: me.res[0], wood: me.res[1], gold: me.res[2], stone: me.res[3] }, def.cost), 'warn'); this.g.sound('error'); return; }
    const vils = this.g.selectedEnts().filter((u) => u.t === 'villager' && u.o === w.you);
    if (!vils.length) { this.cancelMode(); return; }
    const afford = Math.floor(me.res[1] / (def.cost.wood || 1));
    if (afford < tiles.length) this.g.hud.notify(`Wood for ${afford} of ${tiles.length} segments`, 'warn');
    this.g.send({ c: 'wall', type, tiles, ids: vils.map((v) => v.id) });
    this.g.sound('build');
    if (!keep) this.cancelMode();
  }

  attackMoveClick(e) {
    const w = this.g.world;
    const units = this.g.selectedEnts().filter((u) => u.o === w.you && u.kind === 'unit');
    const t = this.pick(e.clientX, e.clientY);
    if (t && t.o >= 0 && t.o !== w.you) {
      this.g.send({ c: 'target', ids: units.map((u) => u.id), target: t.id });
      this.g.flashTarget(t, 'enemy');
    } else {
      const g = this.g.s3d.screenToGround(e.clientX, e.clientY);
      if (g) { this.g.send({ c: 'move', ids: units.map((u) => u.id), x: g.x, z: g.z, amove: true, queue: e.shiftKey }); this.g.fx.marker(g.x, g.z, 0xff6a5a); }
    }
    if (units.length) this.g.orderAck(units); else this.g.sound('attack');
    if (!e.shiftKey) this.cancelMode();
  }

  // ---------- keyboard ----------
  keydown(e) {
    if (e.target.tagName === 'INPUT') return;
    if (hotkeysOpen()) { if (e.key === 'Escape' || e.key === 'F1') { e.preventDefault(); hideHotkeys(); } return; }
    if (e.key === 'F1') { e.preventDefault(); showHotkeys(); return; }
    if (e.key === 'F11') { e.preventDefault(); this.g.toggleFullscreen(); return; }
    if (e.key === 'F9') { e.preventDefault(); this.g.vilDebug.toggle(); return; }
    if (this.g.menuOpen) { if (e.key === 'Escape' || e.key === 'F10') this.g.toggleMenu(false); return; }
    this.keys.add(e.key);
    const w = this.g.world;
    const k = e.key;
    if (k.startsWith('Arrow')) { e.preventDefault(); return; }
    if (k === 'Escape') {
      if (this.mode) { this.cancelMode(); return; }
      if (this.g.hud.hotkey('Escape', e)) return;
      if (this.g.selection.length) { this.g.select([]); return; }
      this.g.toggleMenu(true);
      return;
    }
    if (k === 'F10') { e.preventDefault(); this.g.toggleMenu(true); return; }
    if (/^[0-9]$/.test(k)) {
      const n = +k;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        this.groups[n] = this.g.selection.slice();
        this.g.hud.notify(`Group ${n} set`);
        return;
      }
      const ids = (this.groups[n] || []).filter((id) => w.ents.has(id));
      if (!ids.length) return;
      this.g.select(ids);
      const now = performance.now();
      if (this.lastGroup.n === n && now - this.lastGroup.t < 400) this.g.centerOnSelection();
      this.lastGroup = { n, t: now };
      return;
    }
    if (k === 'Delete' || k === 'Backspace') { if (this.g.hud.hotkey('Delete', e)) e.preventDefault(); return; }
    if (k === ' ') { e.preventDefault(); this.g.centerOnSelection(); return; }
    // Ctrl + a building's letter (the one used to build it): select that building, again for the next one
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && /^Key[A-Z]$/.test(e.code)) {
      const letter = e.code.slice(3);
      const types = BUILD_LIST.filter(([, key]) => key === letter).map(([t]) => t);
      if (letter === 'H') types.push('town_center');
      if (types.length) { e.preventDefault(); this.cycleBuildings(types); }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (this.g.hud.hotkey(k, e)) return;
    if (k === 'v' || k === 'V') { this.g.hud.toggleReveal(); return; } // show the whole map (vs the computer)
    if (k === 'h' || k === 'H') {
      // town center; press again to cycle through them
      const tcs = [...w.ents.values()].filter((x) => x.t === 'town_center' && x.o === w.you);
      if (!tcs.length) return;
      const cur = tcs.findIndex((x) => x.id === this.g.selection[0]);
      const tc = tcs[(cur + 1) % tcs.length];
      this.g.select([tc.id]);
      this.g.s3d.focus(tc.x, tc.z);
      return;
    }
    if (k === '.' || k === ',') {
      const army = k === ',';
      const idle = [...w.ents.values()].filter((x) => x.o === w.you && x.kind === 'unit' && x.s === 'i' && !UNITS[x.t].animal && (army ? x.t !== 'villager' : x.t === 'villager'));
      if (!idle.length) { this.g.hud.notify(army ? 'No idle military units' : 'No idle villagers'); return; }
      const v = idle[this.idleIdx++ % idle.length];
      this.g.select([v.id]);
      this.g.s3d.focus(v.rx, v.rz);
    }
  }

  // Select the next of my buildings of these types (finished ones first, oldest first) and look at it.
  cycleBuildings(types) {
    const w = this.g.world;
    const list = [...w.ents.values()].filter((x) => x.kind === 'building' && x.o === w.you && types.includes(x.t))
      .sort((a, b) => (b.b >= 100) - (a.b >= 100) || a.id - b.id);
    if (!list.length) { this.g.hud.notify(`You have no ${BUILDINGS[types[0]].name}`); this.g.sound?.('error'); return; }
    const cur = list.findIndex((x) => x.id === this.g.selection[0]);
    const b = list[(cur + 1) % list.length];
    this.g.select([b.id]);
    this.g.s3d.focus(b.x, b.z);
  }

  // ---------- per-frame ----------
  // Edge / arrow-key scrolling with eased velocity, and smooth zoom.
  updateCamera(frameDt) {
    const s3d = this.g.s3d, cam = s3d.cam;
    // a slow frame must not turn into a leap across the map
    const dt = Math.min(frameDt, 1 / 30);
    let dx = 0, dy = 0;
    if (this.keys.has('ArrowLeft')) dx -= 1;
    if (this.keys.has('ArrowRight')) dx += 1;
    if (this.keys.has('ArrowUp')) dy += 1;
    if (this.keys.has('ArrowDown')) dy -= 1;
    const m = this.mouse;
    if (m.inside && !this.drag && !this.panDrag && !this.mmDrag && !this.g.menuOpen) {
      // push grows from 35% at the inner edge of the zone to 100% at the screen edge
      const push = (d) => (d >= EDGE ? 0 : 0.35 + 0.65 * (1 - Math.max(0, d) / EDGE));
      dx += push(window.innerWidth - 1 - m.x) - push(m.x);
      dy += push(m.y) - push(window.innerHeight - 1 - m.y);
    } else if (m.out && !this.drag && !this.g.menuOpen) {
      dx += m.out.x * 0.8; dy += m.out.y * 0.8;
    }
    // same speed in every direction, corners included
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    // speed grows with zoom, but less than in proportion, so zoomed out is not a blur
    const speed = 9 + cam.dist * 0.55;
    const tx = dx * speed, ty = dy * speed;
    const v = (this.panV ||= { x: 0, y: 0 });
    const k = 1 - Math.exp(-dt * (len > 0 ? PAN_ACCEL : PAN_DECEL));
    v.x += (tx - v.x) * k; v.y += (ty - v.y) * k;
    if (Math.abs(v.x) < 0.02 && Math.abs(v.y) < 0.02 && !len) { v.x = v.y = 0; }
    if (v.x || v.y) s3d.pan(v.x * dt, v.y * dt);
    // glide towards the wheel's zoom target
    if (cam.zoomTo !== undefined) {
      const kz = 1 - Math.exp(-dt * 12);
      cam.dist += (cam.zoomTo - cam.dist) * kz;
      if (Math.abs(cam.zoomTo - cam.dist) < 0.01) { cam.dist = cam.zoomTo; cam.zoomTo = undefined; }
    }
  }

  update(dt) {
    const s3d = this.g.s3d, m = this.mouse;
    this.updateCamera(dt);

    // placement ghost
    if (this.mode?.wall) {
      const tiles = this.wallTiles(), m = this.mode;
      m.ghost.visible = false;
      while (m.ghosts.length < tiles.length) { const gh = createGhost(m.btype); m.ghosts.push(gh); s3d.scene.add(gh); }
      m.ghosts.forEach((gh, k) => {
        const t = tiles[k];
        gh.visible = !!t;
        if (!t) return;
        const cx = t[0] + 0.5, cz = t[1] + 0.5;
        gh.position.set(cx, s3d.heightAt(cx, cz) + 0.03, cz);
        gh.userData.ghostMat.color.set(this.g.world.canPlace(m.btype, t[0], t[1]) ? 0x66ff88 : 0xff5544);
      });
    } else if (this.mode?.type === 'place') {
      const spot = this.placeSpot();
      const gh = this.mode.ghost;
      if (spot) {
        const cx = spot.tx + spot.size / 2, cz = spot.tz + spot.size / 2;
        gh.visible = true;
        gh.position.set(cx, s3d.heightAt(cx, cz) + 0.03, cz);
        const ok = this.g.world.canPlace(this.mode.btype, spot.tx, spot.tz);
        gh.userData.ghostMat.color.set(ok ? 0x66ff88 : 0xff5544);
      } else gh.visible = false;
    }

    // hover cursor
    if (!this.mode && !this.drag && (this._hoverT = (this._hoverT || 0) + dt) > 0.08) {
      this._hoverT = 0;
      const t = this.pick(m.x, m.y);
      const w = this.g.world;
      const sel = this.g.selectedEnts().filter((x) => x.o === w.you && x.kind === 'unit');
      let cur = '';
      if (t && sel.length) {
        const animal = t.kind === 'unit' && UNITS[t.t].animal;
        if (animal && sel.some((u) => u.t === 'villager')) cur = 'c-gather';
        else if (animal && t.o !== w.you && !sel.every((u) => UNITS[u.t].animal)) cur = 'c-attack';
        else if (animal) cur = 'c-hover';
        else if (t.o >= 0 && t.o !== w.you) cur = 'c-attack';
        else if (t.kind === 'resource' && sel.some((u) => u.t === 'villager' || UNITS[u.t].naval)) cur = 'c-gather';
        else if (t.kind === 'unit' && t.o === w.you && t.h < UNITS[t.t].hp && sel.some((u) => UNITS[u.t].monk)) cur = 'c-gather';
        else if (t.kind === 'building' && t.o === w.you && sel.some((u) => u.t === 'villager') && (t.b < 100 || BUILDINGS[t.t].farm)) cur = 'c-build';
      } else if (t) cur = 'c-hover';
      if (cur !== this._cur) {
        document.body.classList.remove('c-attack', 'c-gather', 'c-build', 'c-hover');
        if (cur) document.body.classList.add(cur);
        this._cur = cur;
      }
      this.hover = t;
    }
  }
}
