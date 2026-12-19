// Client-side copy of the game state, rebuilt from snapshots.
// Units are drawn a little in the past (about 130 ms) from a short buffer of snapshot positions, so
// they glide smoothly even when snapshots arrive unevenly (busy frames, network jitter, game speed).

import { generateMap, playerStarts } from '../shared/map.js';
import { typeKind, defOf, losOf, BUILDINGS, UNITS, TICK_RATE, SNAP_EVERY } from '../shared/defs.js';
import { T_FREE, T_WATER, T_RES, T_BUILD, T_FARM, placeable } from '../shared/sim.js';

const DELAY = SNAP_EVERY + 0.6; // ticks behind the newest snapshot that we draw (plus jitter)
const TURN = 11; // radians per second a unit can turn on screen

export class World {
  constructor({ seed, you, players, mapPlayers = 2, mapStyle = 'highlands' }) {
    this.seed = seed;
    this.you = you;
    this.map = generateMap(seed, { players: mapPlayers, style: mapStyle });
    this.homes = playerStarts(this.map, players.length);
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
    this.seen = new Map(); // animal id -> {x, z}: where it was last seen, drawn in explored fog until that spot is seen again
    this.revealAll = false;
    // playback clock, in (fractional) ticks
    this.latest = 0;
    this.rt = null;
    this.rate = TICK_RATE / 1000; // ticks per ms, re-estimated from snapshot arrivals
    this.lastArrival = 0; this.lastArrivalTick = 0;
    this.lastFrame = 0;
    this.jitter = 0; // typical snapshot lateness in ticks; the playback delay grows to cover it
  }

  on(name, fn) { this.listeners[name].push(fn); }
  emit(name, ...a) { for (const fn of this.listeners[name]) fn(...a); }

  me() { return this.players[this.you]; }

  apply(s) {
    const now = performance.now();
    this.tick = s.tick;
    // learn how fast ticks arrive (changes with game speed); ignore pauses and stalls
    if (this.lastArrival && s.tick > this.lastArrivalTick) {
      const dt = now - this.lastArrival;
      if (dt > 0 && dt < 1000) {
        // how late or early this snapshot came compared with a steady stream, in ticks
        const late = Math.abs(dt * this.rate - (s.tick - this.lastArrivalTick));
        this.jitter += (Math.min(late, 6) - this.jitter) * (late > this.jitter ? 0.2 : 0.02);
        const r = (s.tick - this.lastArrivalTick) / dt;
        if (r > 0.002 && r < 0.5) this.rate += (r - this.rate) * 0.1;
      }
    }
    this.lastArrival = now; this.lastArrivalTick = s.tick;
    this.latest = s.tick;
    s.players.forEach((p, i) => {
      Object.assign(this.players[i], { name: p.n, color: p.c, res: p.r, pop: p.p, cap: p.m, farmQueue: p.fq || 0, age: p.a, alive: p.al, bell: !!p.bl, techs: p.te, researching: p.rs, stats: p.st, score: p.sc || 0, prices: p.pr });
    });
    for (const o of s.ents) {
      let e = this.ents.get(o.i);
      if (!e) {
        e = { id: o.i, kind: typeKind(o.t), ...o, rx: o.x, rz: o.z, ra: o.a || 0 };
        if (e.kind === 'unit') e.hist = [[s.tick, o.x, o.z, o.a || 0]];
        if (e.kind !== 'unit') {
          const size = e.kind === 'building' ? BUILDINGS[e.t].size : 1;
          e.size = size; e.tx = Math.round(e.x - size / 2); e.tz = Math.round(e.z - size / 2);
          this.mark(e, e.kind === 'resource' ? T_RES : BUILDINGS[e.t].farm ? T_FARM : T_BUILD);
        }
        this.ents.set(o.i, e);
        this.emit('add', e);
      } else {
        if (e.kind === 'unit' && (o.x !== e.x || o.z !== e.z || o.a !== e.a)) {
          const h = e.hist, last = h[h.length - 1];
          if (Math.hypot(o.x - last[1], o.z - last[2]) > 3) h.length = 0; // a jump (left a building): no glide
          // it stood still since `last`: it started moving one snapshot ago, not back then
          else if (last[0] < s.tick - SNAP_EVERY) h.push([s.tick - SNAP_EVERY, last[1], last[2], last[3]]);
          h.push([s.tick, o.x, o.z, o.a ?? last[3]]);
          if (h.length > 8) h.splice(0, h.length - 8);
        }
        Object.assign(e, o);
        if (e.kind === 'unit') { e.q = o.q || null; e.ex = o.ex || 0; e.fa = o.fa || 0; e.g = o.g || 0; e.st = o.st || ''; } // absent = cleared
        this.emit('change', e);
      }
    }
    const inside = new Set(s.gi || []);
    for (const id of s.rm) {
      const e = this.ents.get(id);
      if (!e) continue;
      e.inside = inside.has(id); // went into a building rather than died
      if (e.kind !== 'unit') this.mark(e, null); // back to bare land or water
      this.ents.delete(id);
      this.seen.delete(id);
      this.emit('remove', e);
    }
    for (const ev of s.ev) this.emit('event', ev);
    if (s.over) { this.over = true; this.winner = s.winner; }
  }

  mark(e, code) {
    for (let z = e.tz; z < e.tz + e.size; z++)
      for (let x = e.tx; x < e.tx + e.size; x++) {
        if (x >= 0 && z >= 0 && x < this.size && z < this.size) {
          const i = z * this.size + x;
          this.grid[i] = code ?? (this.map.tiles[i] ? T_WATER : T_FREE);
        }
      }
  }

  // Move the playback clock and place every unit along its buffered path; call once per frame.
  update(now) {
    const dt = this.lastFrame ? Math.min(100, now - this.lastFrame) : 0;
    this.lastFrame = now;
    // where the server clock is now (extrapolated since the last snapshot), minus the delay
    const target = this.latest + Math.min(SNAP_EVERY * 2, (now - this.lastArrival) * this.rate) - DELAY - Math.min(4, this.jitter * 1.5);
    if (this.rt === null || Math.abs(target - this.rt) > 20) this.rt = target;
    else {
      this.rt += dt * this.rate;
      this.rt += (target - this.rt) * Math.min(1, dt * 0.0015); // drift back toward the target delay
      this.rt = Math.min(this.rt, this.latest);
    }
    const t = this.rt, turn = TURN * dt / 1000;
    for (const e of this.ents.values()) {
      if (e.kind !== 'unit') continue;
      const h = e.hist;
      let x, z, a;
      if (!h.length) { x = e.x; z = e.z; a = e.a; h.push([this.latest, x, z, a]); }
      else if (t <= h[0][0]) [, x, z, a] = h[0];
      else if (t >= h[h.length - 1][0]) [, x, z, a] = h[h.length - 1];
      else {
        let i = 1;
        while (h[i][0] < t) i++;
        const p = h[i - 1], n = h[i], k = (t - p[0]) / (n[0] - p[0]);
        x = p[1] + (n[1] - p[1]) * k;
        z = p[2] + (n[2] - p[2]) * k;
        a = k < 0.5 ? p[3] : n[3];
        if (i > 2) h.splice(0, i - 2); // drop samples we are past
      }
      e.rx = x; e.rz = z;
      // turn toward the facing at a natural speed instead of snapping round
      let da = a - e.ra;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      e.ra += Math.abs(da) <= turn ? da : Math.sign(da) * turn;
    }
  }

  // full hit points: Masonry adds 10% to buildings
  maxHp(e) {
    const def = defOf(e.t);
    if (e.t === 'villager' && this.players[e.o]?.techs?.includes('loom')) return def.hp + 15; // Loom
    return e.kind === 'building' && this.players[e.o]?.techs?.includes('masonry') ? Math.round(def.hp * 1.1) : def.hp;
  }

  canPlace(type, tx, tz) {
    if (!placeable(this.grid, this.size, type, tx, tz)) return false;
    const size = BUILDINGS[type].size;
    if (!this.revealAll) {
      for (let z = tz; z < tz + size; z++)
        for (let x = tx; x < tx + size; x++) if (this.fog[z * this.size + x] === 0) return false;
    }
    return true;
  }

  // Show the whole map (or go back to what this player has explored): the fog as it was is kept
  // and put back, so a look at the map doesn't leave it all explored.
  setReveal(on) {
    if (on === this.revealAll) return;
    if (on) { this.keptFog = this.fog.slice(); this.revealAll = true; }
    else { this.revealAll = false; if (this.keptFog) this.fog.set(this.keptFog); this.keptFog = null; }
    this.updateFog();
  }

  // Recompute fog of war from the player's own units and buildings.
  updateFog() {
    const S = this.size, fog = this.fog;
    if (this.revealAll) { fog.fill(2); return; }
    for (let i = 0; i < fog.length; i++) if (fog[i] === 2) fog[i] = 1;
    for (const e of this.ents.values()) {
      if (e.o !== this.you || e.kind === 'resource') continue;
      const def = defOf(e.t);
      let r = losOf(e.t, this.players[e.o]?.age || 0, (t) => !!this.players[e.o]?.techs?.includes(t));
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
    // Remember game and other players' sheep where they were last seen. The memory stays in the
    // explored fog after the scout moves on, and is forgotten once that spot is in sight again
    // without the animal there.
    for (const e of this.ents.values()) {
      if (e.kind !== 'unit' || e.o === this.you || !UNITS[e.t]?.animal) continue;
      if (this.fogAt(e.rx, e.rz) === 2) this.seen.set(e.id, { x: e.rx, z: e.rz });
      else {
        const m = this.seen.get(e.id);
        if (m && this.fogAt(m.x, m.z) === 2) this.seen.delete(e.id);
      }
    }
  }

  // Where to draw a unit that is out of sight but remembered, or null.
  remembered(e) {
    if (this.revealAll || e.o === this.you) return null;
    const m = this.seen.get(e.id);
    return m && this.fogAt(e.rx, e.rz) !== 2 ? m : null;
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
