// Client-side copy of the game state, rebuilt from snapshots.
// Unit positions are interpolated between snapshots for smooth motion.

import { generateMap } from '../shared/map.js';
import { typeKind, defOf, BUILDINGS } from '../shared/defs.js';
import { T_FREE, T_WATER, T_RES, T_BUILD, T_FARM } from '../shared/sim.js';

const SNAP_MS = 100;

export class World {
  constructor({ seed, you, players }) {
    this.seed = seed;
    this.you = you;
    this.map = generateMap(seed);
    this.size = this.map.size;
    this.grid = new Uint8Array(this.size * this.size);
    for (let i = 0; i < this.grid.length; i++) this.grid[i] = this.map.tiles[i] ? T_WATER : T_FREE;
    this.ents = new Map();
    this.players = players.map((p, i) => ({ id: i, name: p.name, color: p.color, res: [0, 0, 0, 0], pop: 0, cap: 0, age: 0, alive: true, techs: [], researching: [], stats: {} }));
    this.tick = 0;
    this.over = false;
    this.winner = -1;
    this.listeners = { add: [], remove: [], change: [], event: [] };
    // fog of war: 0 unexplored, 1 explored, 2 visible
    this.fog = new Uint8Array(this.size * this.size);
    this.revealAll = false;
  }

  on(name, fn) { this.listeners[name].push(fn); }
  emit(name, ...a) { for (const fn of this.listeners[name]) fn(...a); }

  me() { return this.players[this.you]; }

  apply(s) {
    const now = performance.now();
    this.tick = s.tick;
    s.players.forEach((p, i) => {
      Object.assign(this.players[i], { name: p.n, color: p.c, res: p.r, pop: p.p, cap: p.m, age: p.a, alive: p.al, bell: !!p.bl, techs: p.te, researching: p.rs, stats: p.st });
    });
    for (const o of s.ents) {
      let e = this.ents.get(o.i);
      if (!e) {
        e = { id: o.i, kind: typeKind(o.t), ...o, rx: o.x, rz: o.z, fx: o.x, fz: o.z, t0: now, ra: o.a || 0, fa: o.a || 0 };
        if (e.kind !== 'unit') {
          const size = e.kind === 'building' ? BUILDINGS[e.t].size : 1;
          e.size = size; e.tx = Math.round(e.x - size / 2); e.tz = Math.round(e.z - size / 2);
          this.mark(e, e.kind === 'resource' ? T_RES : BUILDINGS[e.t].farm ? T_FARM : T_BUILD);
        }
        this.ents.set(o.i, e);
        this.emit('add', e);
      } else {
        if (e.kind === 'unit' && (o.x !== e.x || o.z !== e.z || o.a !== e.a)) {
          e.fx = e.rx; e.fz = e.rz; e.fa = e.ra; e.t0 = now;
        }
        Object.assign(e, o);
        if (e.kind === 'unit') { e.q = o.q || null; e.ex = o.ex || 0; } // absent = cleared
        this.emit('change', e);
      }
    }
    const inside = new Set(s.gi || []);
    for (const id of s.rm) {
      const e = this.ents.get(id);
      if (!e) continue;
      e.inside = inside.has(id); // went into a building rather than died
      if (e.kind !== 'unit') this.mark(e, T_FREE);
      this.ents.delete(id);
      this.emit('remove', e);
    }
    for (const ev of s.ev) this.emit('event', ev);
    if (s.over) { this.over = true; this.winner = s.winner; }
  }

  mark(e, code) {
    for (let z = e.tz; z < e.tz + e.size; z++)
      for (let x = e.tx; x < e.tx + e.size; x++) {
        if (x >= 0 && z >= 0 && x < this.size && z < this.size) this.grid[z * this.size + x] = code;
      }
  }

  // Interpolate unit positions; call once per frame.
  update(now) {
    for (const e of this.ents.values()) {
      if (e.kind !== 'unit') continue;
      const k = Math.min(1, (now - e.t0) / SNAP_MS);
      e.rx = e.fx + (e.x - e.fx) * k;
      e.rz = e.fz + (e.z - e.fz) * k;
      let da = e.a - e.fa;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      e.ra = e.fa + da * Math.min(1, k * 1.5);
    }
  }

  canPlace(type, tx, tz) {
    const size = BUILDINGS[type].size;
    for (let z = tz; z < tz + size; z++)
      for (let x = tx; x < tx + size; x++) {
        if (x < 0 || z < 0 || x >= this.size || z >= this.size) return false;
        if (this.grid[z * this.size + x] !== T_FREE) return false;
        if (!this.revealAll && this.fog[z * this.size + x] === 0) return false;
      }
    return true;
  }

  // Recompute fog of war from the player's own units and buildings.
  updateFog() {
    const S = this.size, fog = this.fog;
    if (this.revealAll) { fog.fill(2); return; }
    for (let i = 0; i < fog.length; i++) if (fog[i] === 2) fog[i] = 1;
    for (const e of this.ents.values()) {
      if (e.o !== this.you || e.kind === 'resource') continue;
      const def = defOf(e.t);
      let r = def.los || 4;
      if (e.kind === 'building' && e.b < 100) r = 2;
      const cx = e.kind === 'unit' ? e.rx : e.x, cz = e.kind === 'unit' ? e.rz : e.z;
      const rr = r + (e.size ? e.size / 2 : 0);
      const x0 = Math.max(0, Math.floor(cx - rr)), x1 = Math.min(S - 1, Math.floor(cx + rr));
      const z0 = Math.max(0, Math.floor(cz - rr)), z1 = Math.min(S - 1, Math.floor(cz + rr));
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx, dz = z + 0.5 - cz;
          if (dx * dx + dz * dz <= rr * rr) fog[z * S + x] = 2;
        }
    }
  }

  fogAt(x, z) {
    const tx = Math.floor(x), tz = Math.floor(z);
    if (tx < 0 || tz < 0 || tx >= this.size || tz >= this.size) return 0;
    return this.fog[tz * this.size + tx];
  }

  // Is this entity shown to the local player?
  isVisible(e) {
    if (e.o === this.you || this.revealAll) return true;
    if (e.kind === 'unit') return this.fogAt(e.rx, e.rz) === 2;
    // buildings and resources stay visible once explored
    for (let z = e.tz; z < e.tz + e.size; z++)
      for (let x = e.tx; x < e.tx + e.size; x++) if (this.fogAt(x, z) > 0) return true;
    return false;
  }
}
