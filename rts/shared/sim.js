// Authoritative game simulation. Runs on the server for online games and
// inside the browser for games against the AI. Clients only ever send
// commands and receive snapshots.

import {
  UNITS, BUILDINGS, RESOURCES, TECHS, DT, START_RES, PLAYER_COLORS, MAX_POP, MAX_QUEUE,
  smithBonus, GATHER_RATE, WORK_SPEED, BUILD_RATE, HUNT, losOf, ageRequirement, marketCommission, canAfford, defOf, currentType, baseType, unitCost,
} from './defs.js';
import { generateMap, playerStarts } from './map.js';
import { PathFinder } from './path.js';
import { AI } from './ai.js';
import { VillagerEngine } from './villagers.js';

export const T_FREE = 0, T_WATER = 1, T_RES = 2, T_BUILD = 3, T_FARM = 4, T_GATE = 5;

const r2 = (v) => Math.round(v * 100) / 100;
const isAnimal = (e) => e.kind === 'unit' && !!UNITS[e.type].animal;
const isNaval = (e) => e.kind === 'unit' && !!UNITS[e.type].naval;
const MONK_REST = 40; // seconds a monk needs between conversions
const HEAL_RANGE = 4, HEAL_RATE = 1.2; // hit points a second

// Can a building of this type stand here? Shared by the server and the client's placement preview.
// A Dock goes on open water touching the shore; everything else on free land.
export function placeable(grid, S, type, tx, tz) {
  const def = BUILDINGS[type], size = def.size;
  const want = def.dock ? T_WATER : T_FREE;
  for (let z = tz; z < tz + size; z++)
    for (let x = tx; x < tx + size; x++) {
      if (x < 0 || z < 0 || x >= S || z >= S || grid[z * S + x] !== want) return false;
    }
  if (!def.dock) return true;
  let land = 0, water = 0;
  for (let z = tz - 1; z <= tz + size; z++)
    for (let x = tx - 1; x <= tx + size; x++) {
      if (x >= tx && x < tx + size && z >= tz && z < tz + size) continue;
      if ((x < tx || x >= tx + size) && (z < tz || z >= tz + size)) continue; // corners don't count
      if (x < 0 || z < 0 || x >= S || z >= S) continue;
      const c = grid[z * S + x];
      if (c === T_FREE) land++;
      else if (c === T_WATER) water++;
    }
  return land >= 2 && water >= 2;
}
const EX = 4; // tiles per explore cell
const MAX_WP = 40; // queued waypoints per unit

const STANCES = ['agg', 'def', 'stand', 'none'];
const VIL_WORK = new Set(['idle', 'gather', 'build', 'repair', 'hunt']);

export class Sim {
  // mapPlayers: the map's layout, for 2, 4 or 8 players; the players fill its starts spread evenly
  constructor({ seed, players, mapPlayers = 2, mapStyle = 'highlands' }) {
    this.seed = seed;
    this.map = generateMap(seed, { players: mapPlayers, style: mapStyle });
    this.mapPlayers = this.map.players;
    this.mapStyle = this.map.style;
    const S = (this.size = this.map.size);
    this.grid = new Uint8Array(S * S);
    this.occ = new Int32Array(S * S);
    for (let i = 0; i < S * S; i++) this.grid[i] = this.map.tiles[i] ? T_WATER : T_FREE;
    this.pf = new PathFinder(S, (x, z) => this.passableTile(x, z));
    this.pfw = new PathFinder(S, (x, z) => this.waterTile(x, z)); // ships
    this.pfp = []; // per player: land plus that player's own gates

    this.ents = new Map();
    this.resources = new Map();
    this.nextId = 1;
    this.tickN = 0;
    this.events = [];
    this.pendingReseed = []; // [farm id, villager id] to send back to a replanted farm
    this.removed = [];
    this.garrisoned = []; // ids that left the map this tick by going inside a building
    this.lastSig = new Map();
    this.projectiles = [];
    this.over = false;
    this.winner = -1;
    this.units = [];
    this.buildings = [];
    this.gridVer = 0; // bumped whenever passability changes
    this.legacyVillagers = false; // true: the old nearest-target gatherer (kept for comparison)
    this.vil = new VillagerEngine(this);

    this.homes = playerStarts(this.map, players.length);
    this.players = players.slice(0, this.homes.length).map((p, i) => ({
      id: i, name: p.name || `Player ${i + 1}`, color: p.color || PLAYER_COLORS[i], ai: !!p.ai,
      level: p.ai ? (['easy', 'medium', 'hard'].includes(p.level) ? p.level : 'medium') : undefined,
      res: { ...START_RES }, farmQueue: 0, age: 0, pop: 0, cap: 0, techs: new Set(), researching: new Set(), prices: { food: 100, wood: 100, stone: 100 },
      alive: true, resigned: false, bell: false,
      // coarse explored map (EX-tile cells) used by auto-explore
      seen: new Uint8Array(Math.ceil(S / EX) ** 2), home: this.homes[i],
      stats: { gathered: 0, trained: 0, killed: 0, lost: 0, killValue: 0, techValue: 0 },
    }));

    for (const r of this.map.resources) this.addResource(r.type, r.tx, r.tz);
    for (const a of this.map.animals || []) {
      const u = this.spawnUnit(-1, a.type, a.x, a.z);
      u.home = [a.x, a.z];
      u.angle = ((a.x * 7 + a.z * 13) % 6.28);
    }
    this.players.forEach((p, i) => {
      const s = this.homes[i];
      const tc = this.addBuilding(i, 'town_center', Math.round(s.x) - 2, Math.round(s.z) - 2, true);
      // start units on the side of the Town Center that faces the player's camera
      // (away from the map centre), so the castle does not hide them
      const away = { x: tc.x + (tc.x - S / 2) * 0.3, z: tc.z + (tc.z - S / 2) * 0.3 };
      for (let k = 0; k < 3; k++) this.spawnFrom(tc, 'villager', away);
      const sc = this.spawnFrom(tc, 'scout', away);
      // the sheep next to the Town Center start out as this player's
      for (const e of this.ents.values()) {
        if (e.type === 'sheep' && e.owner < 0 && Math.hypot(e.x - tc.x, e.z - tc.z) < 10) e.owner = i;
      }
      sc.angle = Math.atan2(S / 2 - sc.x, S / 2 - sc.z);
    });
    this.ais = this.players.filter((p) => p.ai).map((p) => new AI(this, p.id));
    this.recount();
  }

  // ---------- grid helpers ----------
  inBounds(x, z) { return x >= 0 && z >= 0 && x < this.size && z < this.size; }
  passableTile(x, z) {
    if (!this.inBounds(x, z)) return false;
    const c = this.grid[z * this.size + x];
    return c === T_FREE || c === T_FARM;
  }
  passableAt(x, z) { return this.passableTile(Math.floor(x), Math.floor(z)); }
  waterTile(x, z) { return this.inBounds(x, z) && this.grid[z * this.size + x] === T_WATER; }
  // per unit: ships keep to open water, everyone else to land
  // a gate lets its owner's units through and nobody else's
  passFor(pid, x, z) {
    if (!this.inBounds(x, z)) return false;
    const i = z * this.size + x, c = this.grid[i];
    if (c === T_FREE || c === T_FARM) return true;
    return c === T_GATE && pid >= 0 && this.ents.get(this.occ[i])?.owner === pid;
  }
  pfLand(pid) {
    if (pid < 0) return this.pf;
    return (this.pfp[pid] ||= new PathFinder(this.size, (x, z) => this.passFor(pid, x, z)));
  }
  pfOf(u) { return isNaval(u) ? this.pfw : this.pfLand(u.owner); }
  tileOk(u) { return isNaval(u) ? (x, z) => this.waterTile(x, z) : (x, z) => this.passFor(u.owner, x, z); }
  canStand(u, x, z) { return isNaval(u) ? this.waterTile(Math.floor(x), Math.floor(z)) : this.passFor(u.owner, Math.floor(x), Math.floor(z)); }
  invalidatePaths() { this.gridVer++; this.pf.invalidate(); this.pfw.invalidate(); for (const p of this.pfp) p?.invalidate(); }
  // what lies under a tile once a building or resource on it is gone
  bareTile(i) { return this.map.tiles[i] ? T_WATER : T_FREE; }

  canPlace(type, tx, tz) { return placeable(this.grid, this.size, type, tx, tz); }

  nearestFree(x, z, maxR = 12, ok = (a, b) => this.passableTile(a, b)) {
    const cx = Math.floor(x), cz = Math.floor(z);
    if (ok(cx, cz)) return [x, z];
    for (let r = 1; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (!ok(cx + dx, cz + dz)) continue;
          const d = dx * dx + dz * dz;
          if (d < bd) { bd = d; best = [cx + dx + 0.5, cz + dz + 0.5]; }
        }
      if (best) return best;
    }
    return [x, z];
  }

  // Distance from a point to an entity's edge.
  distToEnt(x, z, e) {
    if (e.kind === 'unit') return Math.hypot(e.x - x, e.z - z) - UNITS[e.type].radius;
    const x0 = e.tx, z0 = e.tz, x1 = e.tx + e.size, z1 = e.tz + e.size;
    const dx = Math.max(x0 - x, 0, x - x1), dz = Math.max(z0 - z, 0, z - z1);
    return Math.hypot(dx, dz);
  }
  closestPoint(x, z, e) {
    if (e.kind === 'unit') return [e.x, e.z];
    return [Math.max(e.tx, Math.min(e.tx + e.size, x)), Math.max(e.tz, Math.min(e.tz + e.size, z))];
  }

  // ---------- entities ----------
  addResource(type, tx, tz) {
    const e = {
      id: this.nextId++, kind: 'resource', type, owner: -1, tx, tz, size: 1,
      x: tx + 0.5, z: tz + 0.5, amount: RESOURCES[type].amount, hp: 1, dirty: true,
    };
    this.ents.set(e.id, e);
    this.resources.set(e.id, e);
    const i = tz * this.size + tx;
    this.grid[i] = T_RES; this.occ[i] = e.id;
    this.invalidatePaths();
    return e;
  }

  addBuilding(owner, type, tx, tz, complete) {
    const def = BUILDINGS[type];
    const e = {
      id: this.nextId++, kind: 'building', type, owner, tx, tz, size: def.size,
      x: tx + def.size / 2, z: tz + def.size / 2, hp: complete ? this.buildingHp(owner, type) : 1, maxHp: this.buildingHp(owner, type),
      built: complete ? 1 : 0, queue: [], prog: 0, rally: null, cd: 0, housed: false, garrison: [],
      food: def.farm ? this.farmFood(owner) : 0, farmer: 0, farmerTick: -999, dead: false,
    };
    this.ents.set(e.id, e);
    const code = def.farm ? T_FARM : def.gate ? T_GATE : T_BUILD;
    for (let z = tz; z < tz + def.size; z++)
      for (let x = tx; x < tx + def.size; x++) {
        const i = z * this.size + x;
        this.grid[i] = code; this.occ[i] = e.id;
      }
    this.invalidatePaths();
    if (!def.farm) {
      // push any units standing on the footprint out of the way
      for (const u of this.ents.values()) {
        if (u.kind !== 'unit') continue;
        if (u.x > tx - 0.2 && u.x < tx + def.size + 0.2 && u.z > tz - 0.2 && u.z < tz + def.size + 0.2) {
          const [nx, nz] = this.nearestFree(u.x, u.z, 12, this.tileOk(u));
          u.x = nx; u.z = nz; u.path = null;
        }
      }
    }
    if (complete) this.events.push({ e: 'built', i: e.id });
    return e;
  }

  spawnUnit(owner, type, x, z) {
    const def = UNITS[type];
    const e = {
      id: this.nextId++, kind: 'unit', type, owner, x, z, hp: this.unitHp(owner, type), maxHp: this.unitHp(owner, type),
      angle: Math.PI * 0.25, order: { type: 'idle' }, path: null, pi: 0, cd: 0,
      carry: '', carryAmt: 0, anim: 'i', stuck: 0, px: x, pz: z, pathTick: -999,
    };
    if (def.monk) e.faith = 1;
    if (def.holds) e.garrison = []; // a ram carries infantry
    this.ents.set(e.id, e);
    return e;
  }

  removeEntity(e) {
    if (!this.ents.has(e.id)) return;
    this.ents.delete(e.id);
    this.removed.push(e.id);
    this.lastSig.delete(e.id);
    if (e.kind === 'unit') this.vil.release(e);
    else this.vil.forgetTarget(e.id);
    if (e.kind === 'resource') this.resources.delete(e.id);
    if (e.kind !== 'unit') {
      for (let z = e.tz; z < e.tz + e.size; z++)
        for (let x = e.tx; x < e.tx + e.size; x++) {
          const i = z * this.size + x;
          if (this.occ[i] === e.id) { this.grid[i] = this.bareTile(i); this.occ[i] = 0; }
        }
      this.invalidatePaths();
    }
  }

  // ---------- stats ----------
  // The score, after the original game's: economy is a tenth of everything gathered, military a
  // fifth of the value of the enemy units and buildings destroyed, technology a fifth of what was
  // spent on research (the ages included).
  score(p) {
    const s = p.stats;
    return Math.floor(s.gathered * 0.1 + (s.killValue || 0) * 0.2 + (s.techValue || 0) * 0.2);
  }

  hasTech(owner, t) { return owner >= 0 && this.players[owner].techs.has(t); }
  speed(u) {
    let s = UNITS[u.type].speed;
    if (u.type === 'villager' && this.hasTech(u.owner, 'wheelbarrow')) s *= 1.1;
    if (u.type === 'villager' && this.hasTech(u.owner, 'hand_cart')) s *= 1.1;
    if (UNITS[u.type].cls.includes('infantry') && this.hasTech(u.owner, 'squires')) s *= 1.1;
    if (u.garrison?.length) s *= 1 + 0.08 * u.garrison.length; // infantry inside push the ram along
    return s;
  }
  // a line upgrade: every unit of the old type, sheltering ones too, becomes the new one
  upgradeUnits(owner, from, to) {
    const conv = (u) => {
      if (u.owner !== owner || u.type !== from) return;
      const f = u.hp / u.maxHp;
      u.type = to; u.maxHp = UNITS[to].hp; u.hp = Math.max(1, Math.round(f * u.maxHp * 10) / 10);
    };
    for (const u of this.units) conv(u);
    for (const b of [...this.buildings, ...this.units]) for (const u of b.garrison || []) conv(u);
  }
  carryCap(u) {
    if (u.type !== 'villager') return UNITS[u.type].carry || 10;
    return UNITS.villager.carry + (this.hasTech(u.owner, 'wheelbarrow') ? 3 : 0) + (this.hasTech(u.owner, 'hand_cart') ? 2 : 0) +
      (u.order?.farm && this.hasTech(u.owner, 'heavy_plow') ? 1 : 0);
  }
  // Food in a farm planted now: the base plus every Mill technology researched.
  farmFood(owner) {
    let f = BUILDINGS.farm.food;
    if (owner >= 0) for (const t of this.players[owner].techs) f += TECHS[t].farmFood || 0;
    return f;
  }
  // A farm ran out. With a reseed queued at the Mill it is replanted and its farmer rebuilds it;
  // otherwise it stays as a bare field that villagers can reseed with a right-click.
  farmExhausted(t, u) {
    const p = this.players[t.owner];
    t.food = 0;
    if (p && p.farmQueue > 0) { p.farmQueue--; this.reseed(t, u); return; }
    t.dead = true;
    if (t.owner === 0 || p) this.events.push({ e: 'farmdead', i: t.id, o: t.owner, x: t.x, z: t.z });
  }
  // Farms that are already exhausted when reseeds are queued (or that ran out with the queue empty)
  // are replanted from the queue too: their last farmer if idle, else the nearest idle villager.
  reseedFromQueue() {
    for (const b of this.buildings) {
      if (!b.dead || b.hp <= 0) continue;
      const p = this.players[b.owner];
      if (!p || p.farmQueue <= 0) continue;
      p.farmQueue--;
      const last = this.ents.get(b.farmer);
      let best = last && last.kind === 'unit' && last.owner === b.owner && last.type === 'villager' && last.order.type === 'idle' ? last : null;
      if (!best) {
        let bd = 20;
        for (const u of this.units) {
          if (u.owner !== b.owner || u.type !== 'villager' || u.order.type !== 'idle') continue;
          const d = Math.hypot(u.x - b.x, u.z - b.z);
          if (d < bd) { bd = d; best = u; }
        }
      }
      this.reseed(b, best);
    }
  }
  // Replant a farm: it becomes a foundation with a full field; the farmer (if any) builds it and
  // goes back to farming (afterBuild). The order is given at the start of the next tick, outside
  // the gathering code that noticed the farm running out.
  reseed(t, u) {
    t.dead = false; t.built = 0; t.hp = 1; t.food = this.farmFood(t.owner);
    if (u && u.kind === 'unit' && u.type === 'villager') this.pendingReseed.push([t.id, u.id]);
  }
  // +1 attack and range for archers and towers per archery upgrade
  archery(owner) { return ['fletching', 'bodkin_arrow', 'bracer'].filter((t) => this.hasTech(owner, t)).length; }
  attackOf(u) {
    const def = UNITS[u.type];
    let a = def.atk;
    if (u.owner >= 0) a += smithBonus(def.cls, (t) => this.hasTech(u.owner, t)).atk;
    if (def.cls.includes('archer')) a += this.archery(u.owner);
    if ((def.ranged && def.cls.includes('archer')) || def.splash || def.pierce) a += this.hasTech(u.owner, 'chemistry') ? 1 : 0;
    if (u.garrison?.length) a += 8 * u.garrison.length; // and swing it harder
    return a;
  }
  rangeOf(u) {
    const def = UNITS[u.type];
    return def.range + (def.ranged && def.cls.includes('archer') ? this.archery(u.owner) : 0);
  }
  finishedCount(pid, type) { let n = 0; for (const b of this.buildings) if (b.owner === pid && b.type === type && b.built >= 1) n++; return n; }
  losOfUnit(u) { return losOf(u.type, u.owner >= 0 ? this.players[u.owner].age : 0); }
  buildingHp(owner, type) { return Math.round(BUILDINGS[type].hp * (this.hasTech(owner, 'masonry') ? 1.1 : 1)); }
  // armour from Chain Mail (infantry), Barding (cavalry) and Masonry (buildings), against melee and arrows alike
  // Loom: villagers +15 HP
  unitHp(owner, type) { return UNITS[type].hp + (type === 'villager' && owner >= 0 && this.hasTech(owner, 'loom') ? 15 : 0); }
  armorBonus(t, ranged = false) {
    if (t.kind === 'unit' && t.type === 'villager' && t.owner >= 0 && this.hasTech(t.owner, 'loom')) return ranged ? 2 : 1;
    if (t.kind === 'building') return this.hasTech(t.owner, 'masonry') ? 1 : 0;
    if (t.kind !== 'unit' || t.owner < 0) return 0;
    const sb = smithBonus(UNITS[t.type].cls, (x) => this.hasTech(t.owner, x));
    return ranged ? sb.pierce : sb.melee;
  }
  // hunt: false, or 'sheep' (shepherding) or 'hunt' (deer and boar)
  gatherRate(u, res, farm, hunt) {
    let r = WORK_SPEED * (farm ? GATHER_RATE.farm : hunt === 'sheep' ? GATHER_RATE.shepherd : hunt ? GATHER_RATE.hunt : isNaval(u) ? GATHER_RATE.fish : GATHER_RATE[res]);
    // Lumber Camp and Mining Camp technologies: each multiplies its resource's rate
    if (u.owner >= 0) for (const t of this.players[u.owner].techs) r *= 1 + (TECHS[t].rate?.[res] || 0);
    if (isNaval(u) && this.hasTech(u.owner, 'gillnets')) r *= 1.15;
    return r;
  }

  // ---------- commands ----------
  command(pid, c) {
    if (this.over || !c || !this.players[pid] || !this.players[pid].alive) return;
    const p = this.players[pid];
    // any fresh order drops a unit's queued waypoints, except a queued (Shift) move
    const own = (ids, keepWp) => (Array.isArray(ids) ? ids : [])
      .map((id) => this.ents.get(id)).filter((e) => e && e.owner === pid && e.kind === 'unit')
      .map((e) => { if (!keepWp) e.wp = null; if (e.fled) { e.fled = false; e.before = null; } return e; });
    switch (c.c) {
      case 'move': {
        const us = own(c.ids, !!c.queue);
        if (!us.length || !Number.isFinite(c.x) || !Number.isFinite(c.z)) break;
        if (!c.queue) { this.moveGroup(us, c.x, c.z, !!c.amove); break; }
        // Shift: units already walking a route get another flag; the rest set off now
        const routed = us.filter((u) => u.order.type === 'move' || (u.order.amove && u.order.type === 'attack'));
        const fresh = us.filter((u) => !routed.includes(u));
        if (fresh.length) this.moveGroup(fresh, c.x, c.z, !!c.amove);
        for (const [u, dx, dz] of this.slots(routed, c.x, c.z, true)) {
          if (!u.wp) u.wp = [];
          if (u.wp.length < MAX_WP) u.wp.push([dx, dz, c.amove ? 1 : 0]);
        }
        break;
      }
      case 'farmq': {
        // queue (n > 0) or unqueue (n < 0) farm reseeds at a Mill: no limit but the wood, paid up
        // front and refunded on unqueue
        const b = this.ents.get(c.id);
        if (!b || b.owner !== pid || b.kind !== 'building' || !BUILDINGS[b.type].farmQueue || b.built < 1) break;
        const n = Math.max(-1000, Math.min(1000, Math.trunc(Number(c.n) || 0)));
        const cost = BUILDINGS.farm.cost;
        for (let i = 0; i < n && canAfford(p.res, cost); i++) { this.pay(p, cost); p.farmQueue++; }
        for (let i = 0; i > n && p.farmQueue > 0; i--) { this.refund(p, cost, 1); p.farmQueue--; }
        break;
      }
      case 'reseed': {
        // the Reseed button on an exhausted farm: the nearest idle villager comes to build it
        const t = this.ents.get(c.id);
        if (!t || t.owner !== pid || !t.dead || !canAfford(p.res, BUILDINGS.farm.cost)) break;
        this.pay(p, BUILDINGS.farm.cost);
        let best = null, bd = 20;
        for (const u of this.units) {
          if (u.owner !== pid || u.type !== 'villager' || u.order.type !== 'idle') continue;
          const d = Math.hypot(u.x - t.x, u.z - t.z);
          if (d < bd) { bd = d; best = u; }
        }
        this.reseed(t, best);
        break;
      }
      case 'explore':
        for (const u of own(c.ids)) {
          if (isAnimal(u) || u.type === 'villager' || isNaval(u) || UNITS[u.type].monk) continue;
          u.order = { type: 'explore' }; u.path = null; u.stuck = 0;
        }
        break;
      case 'target': {
        const t = this.ents.get(c.target);
        if (!t) break;
        // villagers sent to an exhausted farm reseed it (paying a farm's wood) and build it
        if (t.kind === 'building' && t.dead && t.owner === pid && own(c.ids).some((u) => u.type === 'villager')) {
          if (!canAfford(p.res, BUILDINGS.farm.cost)) break;
          this.pay(p, BUILDINGS.farm.cost);
          this.reseed(t, null);
        }
        for (const u of own(c.ids)) this.orderTarget(u, t);
        break;
      }
      case 'wall': {
        // a line of wall segments, laid in order; as many as the player can pay for
        const def = BUILDINGS[c.type];
        if (!def || !def.wall || def.gate || p.age < (def.age || 0) || !Array.isArray(c.tiles)) break;
        const builders = own(c.ids).filter((u) => u.type === 'villager');
        if (!builders.length) break;
        const made = [];
        for (const tl of c.tiles.slice(0, 80)) {
          const tx = Math.floor(tl[0]), tz = Math.floor(tl[1]);
          if (!this.canPlace(c.type, tx, tz)) continue;
          if (!canAfford(p.res, def.cost)) break;
          this.pay(p, def.cost);
          made.push(this.addBuilding(pid, c.type, tx, tz, false));
        }
        if (made.length) {
          // start at the end nearest the builders
          const segs = made;
          const cx = builders.reduce((a, u) => a + u.x, 0) / builders.length, cz = builders.reduce((a, u) => a + u.z, 0) / builders.length;
          segs.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
          for (const u of builders) this.orderTarget(u, segs[0]);
        }
        break;
      }
      case 'build': {
        const def = BUILDINGS[c.type];
        if (!def || def.buildable === false || p.age < (def.age || 0)) break;
        const tx = Math.floor(c.tx), tz = Math.floor(c.tz);
        if (!this.canPlace(c.type, tx, tz) || !canAfford(p.res, def.cost)) break;
        const builders = own(c.ids).filter((u) => u.type === 'villager');
        if (!builders.length) break;
        this.pay(p, def.cost);
        const b = this.addBuilding(pid, c.type, tx, tz, false);
        for (const u of builders) this.orderTarget(u, b);
        break;
      }
      case 'train': {
        const b = this.ents.get(c.id);
        if (!b || b.owner !== pid || b.kind !== 'building' || b.built < 1 || !UNITS[c.type]) break;
        // a line is trained by its first unit's name; what comes out follows the upgrades
        const base = baseType(c.type), ud = UNITS[base];
        const bd = BUILDINGS[b.type];
        if (!bd.trains || !bd.trains.includes(base) || p.age < (ud.age || 0)) break;
        const cost = unitCost(currentType(base, (t) => p.techs.has(t)), (t) => p.techs.has(t));
        const n = Math.max(1, Math.min(MAX_QUEUE, c.n | 0 || 1));
        for (let k = 0; k < n; k++) {
          if (b.queue.length >= MAX_QUEUE || !canAfford(p.res, cost)) break;
          this.pay(p, cost);
          b.queue.push({ kind: 'unit', type: base, cost });
        }
        break;
      }
      case 'trade': {
        // the Market: 100 food, wood or stone for gold. Buying costs the price plus the commission (30%,
        // 15% with Guilds), selling pays the price less it, and every trade moves that resource's price by 5.
        const b = this.ents.get(c.id);
        if (!b || b.owner !== pid || b.built < 1 || !BUILDINGS[b.type].market || !(c.res in p.prices)) break;
        const price = p.prices[c.res], fee = marketCommission((t) => p.techs.has(t));
        if (c.buy) {
          const g = Math.round(price * (1 + fee));
          if (p.res.gold < g) break;
          p.res.gold -= g; p.res[c.res] += 100;
          p.prices[c.res] = Math.min(1000, price + 5);
        } else {
          if (p.res[c.res] < 100) break;
          p.res[c.res] -= 100; p.res.gold += Math.round(price * (1 - fee));
          p.prices[c.res] = Math.max(25, price - 5);
        }
        break;
      }
      case 'research': {
        const b = this.ents.get(c.id);
        const td = TECHS[c.tech];
        if (!b || b.owner !== pid || b.kind !== 'building' || b.built < 1 || !td) break;
        const bd = BUILDINGS[b.type];
        if (!bd.research || !bd.research.includes(c.tech)) break;
        if (p.techs.has(c.tech) || p.researching.has(c.tech) || p.age < (td.age || 0)) break;
        if (td.req && !p.techs.has(td.req)) break;
        if (td.advance && !ageRequirement(td.advance, (t) => this.finishedCount(pid, t)).ok) break;
        if (b.queue.length >= MAX_QUEUE || !canAfford(p.res, td.cost)) break;
        this.pay(p, td.cost);
        p.researching.add(c.tech);
        b.queue.push({ kind: 'tech', type: c.tech });
        break;
      }
      case 'cancel': {
        const b = this.ents.get(c.id);
        if (!b || b.owner !== pid || b.kind !== 'building') break;
        if (b.built < 1) { // cancel a foundation: refund and remove
          this.refund(p, BUILDINGS[b.type].cost, 1);
          this.removeEntity(b);
          break;
        }
        const idx = Number.isInteger(c.idx) ? c.idx : b.queue.length - 1;
        const item = b.queue[idx];
        if (!item) break;
        b.queue.splice(idx, 1);
        if (idx === 0) b.prog = 0;
        this.refund(p, item.kind === 'unit' ? item.cost || UNITS[item.type].cost : TECHS[item.type].cost, 1);
        if (item.kind === 'tech') p.researching.delete(item.type);
        break;
      }
      case 'rally': {
        const b = this.ents.get(c.id);
        if (!b || b.owner !== pid || b.kind !== 'building') break;
        b.rally = Number.isFinite(c.x) ? { x: c.x, z: c.z, target: c.target || 0 } : null;
        // remember what kind of thing the flag is on, so new villagers can find another one
        const rt = b.rally && b.rally.target && this.ents.get(b.rally.target);
        if (rt && isAnimal(rt)) { b.rally.animal = 1; b.rally.kind = rt.type; }
        else if (rt && rt.kind === 'resource') b.rally.kind = rt.type;
        else if (rt && rt.kind === 'building' && BUILDINGS[rt.type].farm) b.rally.kind = 'farm';
        break;
      }
      case 'stop':
        for (const u of own(c.ids)) { u.order = { type: 'idle' }; u.path = null; }
        break;
      case 'stance': {
        // aggressive (default), defensive, stand ground, no attack
        if (!STANCES.includes(c.s)) break;
        for (const u of own(c.ids, true)) {
          if (!this.fights(u) || u.type === 'villager') continue;
          u.stance = c.s === 'agg' ? undefined : c.s;
          // an automatic fight the new stance forbids ends now
          if (u.order.type === 'attack' && u.order.auto && c.s === 'none') { u.order = { type: 'idle' }; u.path = null; }
        }
        break;
      }
      case 'garrison': {
        const b = this.ents.get(c.target);
        if (!b || b.owner !== pid || !this.canHold(b)) break;
        for (const u of own(c.ids)) {
          if (isAnimal(u) || isNaval(u) || UNITS[u.type].cls.includes('siege')) continue;
          if (b.kind === 'unit' && !UNITS[u.type].cls.includes('infantry')) continue; // only foot soldiers fit in a ram
          u.order = { type: 'garrison', target: b.id, ram: b.kind === 'unit' }; u.path = null; u.stuck = 0;
        }
        break;
      }
      case 'ungarrison': {
        const b = this.ents.get(c.id);
        if (b && b.owner === pid && b.garrison) this.eject(b, b.garrison.slice());
        break;
      }
      case 'bell':
        this.ringBell(pid, !p.bell);
        break;
      case 'autojobs':
        // villagers with nothing left to do take up a new trade by themselves (off by default)
        p.autoJobs = !!c.on;
        break;
      case 'delete':
        for (const id of c.ids || []) {
          const e = this.ents.get(id);
          if (e && e.owner === pid && e.kind !== 'resource') e.hp = 0;
        }
        break;
      case 'resign':
        if (p.resigned) break;
        p.resigned = true;
        this.events.push({ e: 'resign', p: pid, say: typeof c.say === 'string' ? c.say.slice(0, 120) : '' });
        for (const e of this.ents.values()) if (e.owner === pid) e.hp = 0;
        break;
    }
  }

  // ---------- garrison and the Town Bell ----------
  canHold(b) {
    if (b && b.kind === 'unit') return b.hp > 0 && !!b.garrison;
    return b && b.kind === 'building' && b.built >= 1 && b.hp > 0 && (BUILDINGS[b.type].garrison || 0) > 0;
  }
  capacity(b) { return b.kind === 'unit' ? UNITS[b.type].holds || 0 : BUILDINGS[b.type].garrison; }
  space(b, reserved) { return this.capacity(b) - b.garrison.length - (reserved?.get(b.id) || 0); }

  // Nearest own building with room inside, or null.
  shelterFor(u, reserved) {
    let best = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.owner !== u.owner || !this.canHold(b) || this.space(b, reserved) <= 0) continue;
      const d = this.distToEnt(u.x, u.z, b) + (b.type === 'town_center' ? 0 : 3); // prefer the Town Center
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // Ring (on) or sound the all-clear (off). Villagers run inside the nearest Town Center or tower and
  // go back to what they were doing afterwards.
  ringBell(pid, on) {
    const p = this.players[pid];
    p.bell = on;
    this.events.push({ e: on ? 'bell' : 'allclear', p: pid });
    if (on) {
      const reserved = new Map();
      for (const u of this.units) {
        if (u.owner !== pid || u.type !== 'villager' || u.hp <= 0 || u.order.type === 'garrison') continue;
        const b = this.shelterFor(u, reserved);
        if (!b) continue;
        reserved.set(b.id, (reserved.get(b.id) || 0) + 1);
        u.before = u.order;
        u.order = { type: 'garrison', target: b.id, bell: true };
        u.path = null; u.stuck = 0;
      }
    } else {
      for (const b of this.buildings) if (b.owner === pid) this.eject(b, b.garrison.filter((u) => u.before));
      for (const u of this.units) {
        if (u.owner === pid && u.order.type === 'garrison' && u.order.bell) this.resume(u);
      }
    }
  }

  resume(u) {
    const o = u.before;
    u.before = null; u.path = null; u.stuck = 0; u.fled = false;
    u.order = o && o.type !== 'garrison' ? o : { type: 'idle' };
    if (u.order.type === 'gather') { u.order.phase = null; u.order.drop = 0; }
  }

  doGarrison(u) {
    let b = this.ents.get(u.order.target);
    if (!this.canHold(b) || b.owner !== u.owner || this.space(b) <= 0) {
      // a full or lost ram: stay out
      if ((b && b.kind === 'unit') || u.order.ram) { u.order = { type: 'idle' }; return; }
      // full or gone: try the next shelter, else give up
      b = this.shelterFor(u);
      if (!b) { if (u.order.bell) this.resume(u); else u.order = { type: 'idle' }; return; }
      u.order.target = b.id; u.path = null;
    }
    if (this.approach(u, b, UNITS[u.type].radius + 0.5)) this.enter(u, b);
    else if (u.stuck >= 6) { if (u.order.bell) this.resume(u); else u.order = { type: 'idle' }; }
  }

  enter(u, b) {
    // drop off what the villager carries if this building takes it
    if (u.carryAmt > 0 && (BUILDINGS[b.type].drop || []).includes(u.carry)) {
      const amt = Math.floor(u.carryAmt);
      this.players[u.owner].res[u.carry] += amt;
      this.players[u.owner].stats.gathered += amt;
      u.carryAmt = 0; u.carry = '';
    }
    if (!u.order.bell && !u.order.flee) u.before = null;
    u.order = { type: 'idle' };
    u.path = null; u.anim = 'i';
    u.inside = b.id;
    b.garrison.push(u);
    this.ents.delete(u.id);
    this.removed.push(u.id);
    this.garrisoned.push(u.id);
    this.lastSig.delete(u.id);
  }

  // Put units back on the map next to the building.
  eject(b, list) {
    for (const u of list) {
      const i = b.garrison.indexOf(u);
      if (i < 0) continue;
      b.garrison.splice(i, 1);
      const [x, z] = b.kind === 'unit' ? this.nearestFree(b.x + ((u.id * 7) % 5 - 2) * 0.3, b.z + ((u.id * 3) % 5 - 2) * 0.3) :
        this.exitSpot(b, u.before && u.before.lx !== undefined ? { x: u.before.lx, z: u.before.lz } : null);
      u.x = x; u.z = z; u.px = x; u.pz = z;
      u.inside = 0;
      // out again before the client heard it went in: cancel the removal
      const ri = this.removed.indexOf(u.id);
      if (ri >= 0) { this.removed.splice(ri, 1); this.garrisoned.splice(this.garrisoned.indexOf(u.id), 1); }
      this.ents.set(u.id, u);
      this.units.push(u);
      if (u.before) this.resume(u);
      else if (b.rally) this.moveGroup([u], b.rally.x, b.rally.z, false);
    }
  }

  pay(p, cost) { for (const k in cost) p.res[k] -= cost[k]; }
  refund(p, cost, f) { for (const k in cost) p.res[k] += Math.floor(cost[k] * f); }

  moveGroup(us, x, z, amove) {
    for (const [u, dx, dz] of this.slots(us, x, z, false)) {
      u.order = { type: 'move', x: dx, z: dz, amove: amove && this.fights(u) && u.stance !== 'none' };
      u.stuck = 0;
      this.pathToPoint(u, dx, dz);
    }
  }

  // Formation spots around (x, z), one per unit. With fromQueue the group
  // faces along the leg from each unit's last queued flag.
  slots(us, x, z, fromQueue) {
    const n = us.length;
    if (!n) return [];
    const from = (u) => {
      if (!fromQueue) return [u.x, u.z];
      if (u.wp && u.wp.length) return u.wp[u.wp.length - 1];
      return u.order.type === 'move' ? [u.order.x, u.order.z] : [u.x, u.z];
    };
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    const sp = 0.9;
    // assign slots by sorting units along the travel direction
    let cx = 0, cz = 0;
    for (const u of us) { const [fx0, fz0] = from(u); cx += fx0 / n; cz += fz0 / n; }
    const ang = Math.atan2(x - cx, z - cz);
    const fx = Math.sin(ang), fz = Math.cos(ang); // forward
    const rx = fz, rz = -fx; // right
    // Front-most units take the front row, and within a row units keep their left-to-right order,
    // so nobody has to cross the group to reach their spot.
    const side = (u) => { const [a, b] = from(u); return (a - cx) * rx + (b - cz) * rz; };
    const ahead = (u) => { const [a, b] = from(u); return (a - cx) * fx + (b - cz) * fz; };
    const byDepth = us.slice().sort((a, b) => ahead(b) - ahead(a));
    const sorted = [];
    for (let r = 0; r < rows; r++) sorted.push(...byDepth.slice(r * cols, (r + 1) * cols).sort((a, b) => side(a) - side(b)));
    return sorted.map((u, i) => {
      const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols);
      const col = i - row * cols;
      // a short last row is centred rather than left-aligned
      const ox = (col - (inRow - 1) / 2) * sp, oz = -(row - (rows - 1) / 2) * sp;
      let dx = x + rx * ox + fx * oz, dz = z + rz * ox + fz * oz;
      dx = Math.max(0.5, Math.min(this.size - 0.5, dx));
      dz = Math.max(0.5, Math.min(this.size - 0.5, dz));
      [dx, dz] = this.nearestFree(dx, dz, 12, this.tileOk(u));
      return [u, dx, dz];
    });
  }

  // Walk on to the next queued flag, or stand still when the route is done.
  nextWp(u) {
    u.path = null; u.stuck = 0;
    const w = u.wp && u.wp.shift();
    if (w) { u.order = { type: 'move', x: w[0], z: w[1], amove: !!w[2] }; return; }
    u.wp = null; u.order = { type: 'idle' }; u.anim = 'i';
  }

  // ---------- exploring ----------
  markSeen() {
    const C = Math.ceil(this.size / EX);
    for (const e of [...this.units, ...this.buildings]) {
      if (e.owner < 0) continue;
      const seen = this.players[e.owner].seen;
      const r = losOf(e.type, this.players[e.owner].age, (t) => this.hasTech(e.owner, t)) + EX * 0.5;
      const x0 = Math.max(0, Math.floor((e.x - r) / EX)), x1 = Math.min(C - 1, Math.floor((e.x + r) / EX));
      const z0 = Math.max(0, Math.floor((e.z - r) / EX)), z1 = Math.min(C - 1, Math.floor((e.z + r) / EX));
      for (let cz = z0; cz <= z1; cz++)
        for (let cx = x0; cx <= x1; cx++)
          if (Math.hypot((cx + 0.5) * EX - e.x, (cz + 0.5) * EX - e.z) <= r) seen[cz * C + cx] = 1;
    }
  }

  // Pick the unexplored spot to head for: close to the scout, and working
  // outwards from home, steering clear of enemy towers and town centres.
  exploreTarget(u) {
    const p = this.players[u.owner], C = Math.ceil(this.size / EX);
    const danger = this.buildings.filter((b) => b.owner !== u.owner && b.owner >= 0 && BUILDINGS[b.type].atk && p.seen[Math.floor(b.z / EX) * C + Math.floor(b.x / EX)]);
    let best = null, bestS = Infinity;
    for (let i = 0; i < p.seen.length; i++) {
      if (p.seen[i]) continue;
      const x = (i % C + 0.5) * EX, z = (Math.floor(i / C) + 0.5) * EX;
      if (danger.some((b) => Math.hypot(b.x - x, b.z - z) < (BUILDINGS[b.type].range || 7) + 4)) continue;
      const s = Math.hypot(x - u.x, z - u.z) + 0.6 * Math.hypot(x - p.home.x, z - p.home.z);
      if (s < bestS) { bestS = s; best = i; }
    }
    return best;
  }

  doExplore(u) {
    const o = u.order, p = this.players[u.owner];
    if (o.cell === undefined || p.seen[o.cell]) {
      const cell = this.exploreTarget(u);
      if (cell === null) {
        // map fully explored: ride back home
        const [hx, hz] = this.nearestFree(p.home.x + (p.home.x < this.size / 2 ? 4 : -4), p.home.z + (p.home.z < this.size / 2 ? 4 : -4));
        u.order = { type: 'move', x: hx, z: hz }; u.path = null; return;
      }
      const C = Math.ceil(this.size / EX);
      [o.x, o.z] = this.nearestFree((cell % C + 0.5) * EX, (Math.floor(cell / C) + 0.5) * EX, EX * 2);
      o.cell = cell; u.path = null; u.stuck = 0;
    }
    if (!u.path) this.pathToPoint(u, o.x, o.z);
    u.anim = 'w';
    const arrived = this.moveAlong(u, this.speed(u));
    this.trackStuck(u);
    // reached it but still not seen it (walled in by trees or water), or cannot get there: give up on it
    if (arrived || u.stuck >= 3) { p.seen[o.cell] = 1; o.cell = undefined; u.path = null; }
  }

  orderTarget(u, t) {
    u.stuck = 0; u.path = null;
    const isVil = u.type === 'villager';
    const def = UNITS[u.type];
    if (isAnimal(u)) { this.moveGroup([u], t.x, t.z, false); return; }
    if (isNaval(u)) {
      // fishing ships: fish, or their own dock to unload
      if (t.kind === 'resource' && RESOURCES[t.type].water) { u.order = { type: 'gather', target: t.id, res: 'food', lx: t.x, lz: t.z, skip: [] }; return; }
      if (t.kind === 'building' && t.owner === u.owner && BUILDINGS[t.type].dock && u.carryAmt > 0) {
        u.order = { type: 'gather', target: 0, res: 'food', phase: 'return', drop: t.id, idleAfter: true, lx: u.x, lz: u.z, skip: [] };
        return;
      }
      this.moveGroup([u], t.x, t.z, false);
      return;
    }
    if (def.monk) {
      // monks heal their own side and convert the enemy's units (not buildings)
      if (t.kind === 'unit' && !isAnimal(t) && t.owner === u.owner && t !== u) { u.order = { type: 'heal', target: t.id }; return; }
      if (t.kind === 'unit' && !isAnimal(t) && t.owner >= 0 && t.owner !== u.owner) { u.order = { type: 'convert', target: t.id }; return; }
      this.moveGroup([u], t.x, t.z, false);
      return;
    }
    if (def.buildingsOnly && (t.kind !== 'building' || t.owner === u.owner || t.owner < 0)) { this.moveGroup([u], t.x, t.z, false); return; }
    if (isAnimal(t)) {
      if (isVil) { u.order = { type: 'hunt', target: t.id }; return; }
      if (!def.atk) { this.moveGroup([u], t.x, t.z, false); return; }
      if (t.owner === u.owner) { this.moveGroup([u], t.x, t.z, false); return; }
      u.order = { type: 'attack', target: t.id };
      return;
    }
    if (t.kind === 'resource' && t.type === 'carcass' && isVil) {
      u.order = { type: 'gather', target: t.id, res: 'food', hunt: true, lx: t.x, lz: t.z, skip: [] };
      return;
    }
    if (t.kind === 'resource') {
      if (isVil && !RESOURCES[t.type].water) { u.order = { type: 'gather', target: t.id, res: RESOURCES[t.type].res, lx: t.x, lz: t.z, skip: [] }; return; }
      this.moveGroup([u], t.x, t.z, false);
      return;
    }
    if (t.owner === u.owner) {
      if (t.kind === 'building') {
        if (isVil && t.built < 1) { u.order = { type: 'build', target: t.id }; return; }
        if (isVil && t.dead) { u.order = { type: 'build', target: t.id }; return; } // reseeded by the 'target' command
        if (isVil && BUILDINGS[t.type].farm && t.dead) { this.moveGroup([u], t.x, t.z, false); return; } // nothing to farm
        if (isVil && BUILDINGS[t.type].farm) { u.order = { type: 'gather', target: t.id, res: 'food', farm: true, lx: t.x, lz: t.z, skip: [] }; return; }
        if (isVil && u.carryAmt > 0 && (BUILDINGS[t.type].drop || []).includes(u.carry)) {
          u.order = { type: 'gather', target: 0, res: u.carry, phase: 'return', drop: t.id, idleAfter: true, lx: u.x, lz: u.z, skip: [] };
          return;
        }
        // a damaged building: repair it (half its cost for a full repair, paid as the work goes)
        if (isVil && t.built >= 1 && t.hp < t.maxHp && !BUILDINGS[t.type].farm) { u.order = { type: 'repair', target: t.id }; return; }
      }
      this.moveGroup([u], t.x, t.z, false);
      return;
    }
    if (t.owner >= 0 && def.atk) { u.order = { type: 'attack', target: t.id }; return; }
    this.moveGroup([u], t.x, t.z, false);
  }

  // Can this unit fight at all (monks and fishing ships cannot)?
  fights(u) { return UNITS[u.type].atk > 0 && !isAnimal(u); }
  stanceOf(u) { return u.stance || 'agg'; }
  // How far a unit on its own initiative chases from its post (stand ground: not at all).
  leashOf(u) { const s = this.stanceOf(u); return s === 'def' ? 6 : s === 'stand' ? 1.5 : 14; }
  // within reach for a unit standing its ground (melee may lean in half a tile to strike back)
  inReach(u, t) { const d = UNITS[u.type]; return this.distToEnt(u.x, u.z, t) <= this.rangeOf(u) + d.radius + (d.ranged ? 0.1 : 0.6); }
  // Can attacker a hit target t: rams only hit buildings, and only ranged units reach ships.
  canHit(a, t) {
    const d = UNITS[a.type];
    if (!d || !d.atk) return false;
    if (d.buildingsOnly) return t.kind === 'building';
    if (isNaval(t) && !d.ranged) return false;
    return true;
  }

  // ---------- movement ----------
  pathToPoint(u, x, z) {
    u.pi = 0; u.pathTick = this.tickN;
    const pf = this.pfOf(u);
    if (Math.hypot(x - u.x, z - u.z) < 14 && pf.lineClear(u.x, u.z, x, z)) { u.path = [[x, z]]; return; }
    // a spot we cannot reach (an island, inside a wood, a walled-in corner): head for the
    // nearest reachable tile instead of searching the whole map for it
    const home = pf.region(Math.floor(u.x), Math.floor(u.z));
    if (home > 0 && pf.region(Math.floor(x), Math.floor(z)) !== home) {
      const alt = pf.nearestIn(home, x, z);
      if (alt) { x = alt[0]; z = alt[1]; }
    }
    const tx = Math.floor(x), tz = Math.floor(z);
    const r = pf.find(u.x, u.z, (cx, cz) => cx === tx && cz === tz, x, z);
    const p = pf.smooth(u.x, u.z, r.path);
    if (r.complete) { if (p.length) p[p.length - 1] = [x, z]; else p.push([x, z]); }
    u.path = p;
  }

  pathToEnt(u, t, reach) {
    u.pi = 0; u.pathTick = this.tickN; u.gx = t.x; u.gz = t.z;
    const goal = (cx, cz) => this.distToEnt(cx + 0.5, cz + 0.5, t) <= reach + 0.55;
    if (!this.reachable(u, t, reach)) {
      // walled off: attackers go for the wall or gate in the way and come back to the target after
      const w = u.order.type === 'attack' && t.owner >= 0 && this.breachFor(u, t);
      if (w) { u.order.after = u.order.after || t.id; u.order.target = w.id; u.path = null; u.stuck = 0; return; }
      // nothing round the target can be reached: don't search, let the order give up or retarget
      u.path = []; u.stuck++;
      return;
    }
    const pf = this.pfOf(u);
    const r = pf.find(u.x, u.z, goal, t.x, t.z);
    u.path = pf.smooth(u.x, u.z, r.path);
  }

  // The enemy wall, gate or building a unit should knock down to get at t: one it can reach,
  // roughly on the way.
  breachFor(u, t) {
    let best = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.owner === u.owner || b.owner < 0 || b.hp <= 0 || !this.canHit(u, b)) continue;
      const dt = Math.hypot(b.x - t.x, b.z - t.z);
      if (dt > 30) continue;
      const d = Math.hypot(b.x - u.x, b.z - u.z) + dt * 1.5 - (BUILDINGS[b.type].wall ? 4 : 0);
      if (d >= bd) continue;
      if (!this.reachable(u, b, this.rangeOf(u) + UNITS[u.type].radius)) continue;
      bd = d; best = b;
    }
    return best;
  }

  // Is any tile within reach of t in the same region as u?
  reachable(u, t, reach) {
    const pf = this.pfOf(u);
    const home = pf.region(Math.floor(u.x), Math.floor(u.z));
    if (home <= 0) return true; // standing somewhere odd: let the search sort it out
    const r = Math.ceil(reach + 0.6);
    const x0 = t.kind === 'unit' ? Math.floor(t.x) : t.tx, z0 = t.kind === 'unit' ? Math.floor(t.z) : t.tz;
    const sz = t.kind === 'unit' ? 1 : t.size;
    for (let z = z0 - r; z < z0 + sz + r; z++)
      for (let x = x0 - r; x < x0 + sz + r; x++) {
        if (pf.region(x, z) !== home) continue;
        if (this.distToEnt(x + 0.5, z + 0.5, t) <= reach + 0.55) return true;
      }
    return false;
  }

  tryMove(u, nx, nz) {
    if (this.canStand(u, nx, nz)) { u.x = nx; u.z = nz; return; }
    if (this.canStand(u, nx, u.z)) { u.x = nx; return; }
    if (this.canStand(u, u.x, nz)) { u.z = nz; }
  }

  moveToward(u, x, z, speed) {
    const dx = x - u.x, dz = z - u.z, d = Math.hypot(dx, dz);
    if (d < 1e-4) return true;
    u.angle = Math.atan2(dx, dz);
    const step = speed * DT;
    if (d <= step) { this.tryMove(u, x, z); return true; }
    this.tryMove(u, u.x + (dx / d) * step, u.z + (dz / d) * step);
    return false;
  }

  moveAlong(u, speed) {
    if (!u.path || u.pi >= u.path.length) return true;
    const last = u.pi === u.path.length - 1;
    // look ahead: if the corner after this one is already in plain view, skip this one
    if (!last && (this.tickN + u.id) % 5 === 0) {
      const [nx, nz] = u.path[u.pi + 1];
      if (this.pfOf(u).lineClear(u.x, u.z, nx, nz)) u.pi++;
    }
    const [wx, wz] = u.path[u.pi];
    // round the corners: move on to the next leg a little before reaching a turning point
    if (!last && Math.hypot(wx - u.x, wz - u.z) < 0.35) { u.pi++; return this.moveAlong(u, speed); }
    if (this.moveToward(u, wx, wz, speed)) u.pi++;
    return u.pi >= u.path.length;
  }

  // Track progress; sets u.stuck when a unit fails to make headway.
  trackStuck(u) {
    if ((this.tickN + u.id) % 20 !== 0) return;
    const moved = Math.hypot(u.x - u.px, u.z - u.pz);
    u.px = u.x; u.pz = u.z;
    if (moved < 0.3) { u.stuck++; u.path = null; } else u.stuck = 0;
  }

  // Walk towards an entity until within reach. Returns true when in reach.
  approach(u, t, reach) {
    const d = this.distToEnt(u.x, u.z, t);
    if (d <= reach) return true;
    const speed = this.speed(u);
    u.anim = 'w';
    const [cx, cz] = this.closestPoint(u.x, u.z, t);
    if (Math.hypot(cx - u.x, cz - u.z) < 4 && this.pfOf(u).lineClear(u.x, u.z, cx, cz)) {
      u.path = null;
      this.moveToward(u, cx, cz, speed);
    } else {
      const moved = t.kind === 'unit' && Math.hypot(t.x - (u.gx ?? t.x), t.z - (u.gz ?? t.z)) > 1.5;
      if (!u.path || u.pi >= u.path.length || (moved && this.tickN - u.pathTick > 10)) {
        if (this.tickN - u.pathTick > 4 || !u.path) this.pathToEnt(u, t, reach);
      }
      if (this.moveAlong(u, speed)) this.moveToward(u, cx, cz, speed);
    }
    this.trackStuck(u);
    return false;
  }

  // ---------- searching ----------
  buildHash() {
    this.hash = new Map();
    for (const u of this.units) {
      const k = (Math.floor(u.x / 2) << 8) | Math.floor(u.z / 2);
      let a = this.hash.get(k);
      if (!a) this.hash.set(k, (a = []));
      a.push(u);
    }
  }
  unitsNear(x, z, r, fn) {
    const x0 = Math.floor((x - r) / 2), x1 = Math.floor((x + r) / 2);
    const z0 = Math.floor((z - r) / 2), z1 = Math.floor((z + r) / 2);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        if (cx < 0 || cz < 0) continue;
        const a = this.hash.get((cx << 8) | cz);
        if (a) for (const u of a) fn(u);
      }
  }

  // How many melee fighters are on each target this tick (to spread an army over the enemy).
  countEngaged() {
    const m = (this.engaged = new Map());
    for (const u of this.units) {
      if (u.hp <= 0 || u.order.type !== 'attack' || UNITS[u.type].ranged) continue;
      m.set(u.order.target, (m.get(u.order.target) || 0) + 1);
    }
  }

  findEnemy(src, radius, includeBuildings) {
    let best = null, bd = Infinity;
    const owner = src.owner;
    const sd = src.kind === 'unit' ? UNITS[src.type] : null;
    if (sd && sd.buildingsOnly) includeBuildings = true;
    if (!sd || !sd.buildingsOnly) this.unitsNear(src.x, src.z, radius + 1, (u) => {
      if (u.owner === owner || u.hp <= 0) return;
      if (sd && sd.atk && !this.canHit(src, u)) return;
      // animals are only fought when they attack (a boar chasing a hunter)
      if ((u.owner < 0 || isAnimal(u)) && !(isAnimal(u) && u.order.type === 'attack')) return;
      let d = this.distToEnt(src.x, src.z, u);
      if (src.kind === 'building') d = this.distToEnt(u.x, u.z, src);
      if (d > radius) return;
      if (UNITS[u.type].cls.includes('villager')) d += 2; // prefer soldiers
      if (sd && sd.ranged && !sd.splash && this.pending && this.doomed(u)) d += 3;
      if (sd && sd.splash) {
        // a mangonel goes for the thickest knot of enemies, and not where our own men are
        let crowd = 0, own = false;
        this.unitsNear(u.x, u.z, sd.splash + 1, (v) => {
          if (v.hp <= 0 || Math.hypot(v.x - u.x, v.z - u.z) > sd.splash) return;
          if (v.owner === owner) own = true; else if (v.owner >= 0) crowd++;
        });
        d -= crowd * 1.2;
        if (own) d += 8;
      }
      if (sd && !sd.ranged && this.engaged) {
        // melee: a target already ringed by our fighters is worth less than a free one nearby
        const n = (this.engaged.get(u.id) || 0) - (src.order.target === u.id ? 1 : 0);
        const over = n - this.meleeSlots(u) + 1;
        if (over > 0) d += over * 1.2;
      }
      if (d < bd) { bd = d; best = u; }
    });
    if (best || !includeBuildings) return best;
    for (const b of this.buildings) {
      if (b.owner === owner || b.hp <= 0) continue;
      const d = this.distToEnt(src.x, src.z, b);
      if (d <= radius && d < bd) { bd = d; best = b; }
    }
    return best;
  }

  findResource(u, res, farm, x, z, radius, skip = []) {
    let best = null, bd = Infinity;
    const water = isNaval(u);
    if (!water && (farm || res === 'food')) {
      for (const b of this.buildings) {
        if (b.owner !== u.owner || !BUILDINGS[b.type].farm || b.built < 1 || b.food <= 0) continue;
        if (b.farmer && b.farmer !== u.id && this.tickN - b.farmerTick < 40) continue;
        const d = Math.hypot(b.x - x, b.z - z);
        if (d <= radius && d < bd && !skip.includes(b.id)) { bd = d; best = b; }
      }
      if (farm && best) return best;
    }
    for (const r of this.resources.values()) {
      if (RESOURCES[r.type].res !== res || skip.includes(r.id) || !!RESOURCES[r.type].water !== water) continue;
      const d = Math.hypot(r.x - x, r.z - z);
      if (d <= radius && d < bd && this.reachable(u, r, 0.75)) { bd = d; best = r; }
    }
    return best;
  }

  findDropsite(u, res) {
    let best = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.owner !== u.owner || b.built < 1) continue;
      const drop = BUILDINGS[b.type].drop;
      if (!drop || !drop.includes(res) || !!BUILDINGS[b.type].dock !== isNaval(u)) continue; // ships unload at docks only
      const d = this.distToEnt(u.x, u.z, b);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // ---------- combat ----------
  strike(src, t, atk, ranged, bonus) {
    const sd = src.kind === 'unit' ? UNITS[src.type] : null;
    if (sd && sd.splash) {
      // a stone lobbed at where the target stands now: it hits whatever is there when it lands
      const d = Math.hypot(t.x - src.x, t.z - src.z);
      this.projectiles.push({ owner: src.owner, src: src.id, target: t.id, x: t.x, z: t.z, splash: sd.splash, atk, bonus, time: d / 9 + 0.1 });
      this.events.push({ e: 'shot', a: src.id, b: t.id, k: 'rock', x: r2(t.x), z: r2(t.z) });
      return;
    }
    if (sd && sd.pierce && t.kind === 'unit') {
      // a scorpion bolt flies on along its line and goes through everyone in its path
      const dx = t.x - src.x, dz = t.z - src.z, d = Math.hypot(dx, dz) || 1;
      const len = this.rangeOf(src) + 1.5;
      this.projectiles.push({ owner: src.owner, src: src.id, target: t.id, atk, bonus, pierce: true,
        x0: src.x, z0: src.z, ux: dx / d, uz: dz / d, len, time: d / 14 + 0.05 });
      this.events.push({ e: 'shot', a: src.id, b: t.id, k: 'bolt', x: r2(src.x + dx / d * len), z: r2(src.z + dz / d * len) });
      return;
    }
    if (ranged) {
      const d = Math.hypot(t.x - src.x, t.z - src.z);
      if (src.kind === 'unit' && t.kind === 'unit' && this.roll(src.id, t.id) >= this.accuracyOf(src)) {
        // a miss: the arrow lands short, long or wide, and may still hit whoever stands there
        const a = this.roll(t.id, src.id) * Math.PI * 2, r = 0.5 + this.roll(src.id + 1, t.id) * 0.9;
        const mx = t.x + Math.sin(a) * r, mz = t.z + Math.cos(a) * r;
        this.projectiles.push({ owner: src.owner, src: src.id, target: t.id, atk, bonus, miss: true, x: mx, z: mz, time: d / 16 + 0.05 });
        this.events.push({ e: 'shot', a: src.id, b: t.id, x: r2(mx), z: r2(mz) });
        return;
      }
      this.projectiles.push({ owner: src.owner, src: src.id, target: t.id, atk, bonus, time: d / 16 + 0.05 });
      this.events.push({ e: 'shot', a: src.id, b: t.id });
    } else {
      this.damage(src.owner, src.id, t, atk, false, bonus);
      this.events.push({ e: 'hit', a: src.id, b: t.id });
      if (sd && sd.trample && t.kind === 'unit') {
        // trample: the enemy soldiers crowding the target take a share of the blow
        const { r, frac } = sd.trample;
        this.unitsNear(t.x, t.z, r + 1, (u) => {
          if (u === t || u.hp <= 0 || u.owner === src.owner || u.owner < 0) return;
          if (Math.hypot(u.x - t.x, u.z - t.z) - UNITS[u.type].radius > r) return;
          this.damage(src.owner, src.id, u, atk * frac, false, null);
        });
      }
    }
  }

  // A scorpion bolt: every enemy unit within reach of its line, out to range, takes the full blow
  // (pierce armour applies). Own and allied units are never hurt.
  pierceLine(pr) {
    const hits = new Set();
    for (let s = 0; s <= pr.len; s += 1.5) {
      const cx = pr.x0 + pr.ux * s, cz = pr.z0 + pr.uz * s;
      this.unitsNear(cx, cz, 1.6, (u) => {
        if (hits.has(u) || u.hp <= 0 || u.owner === pr.owner || (u.owner < 0 && !isAnimal(u))) return;
        const rx = u.x - pr.x0, rz = u.z - pr.z0;
        const along = rx * pr.ux + rz * pr.uz;
        if (along < 0.3 || along > pr.len) return;
        if (Math.abs(rx * pr.uz - rz * pr.ux) > UNITS[u.type].radius + 0.25) return;
        hits.add(u);
      });
    }
    const t = this.ents.get(pr.target);
    if (t && t.hp > 0) hits.add(t); // the aimed-at unit is hit even if it stepped aside a little
    for (const u of hits) this.damage(pr.owner, pr.src, u, pr.atk, true, pr.bonus);
    return hits.size;
  }

  // A mangonel stone landing: full damage at the centre, less towards the edge, to every unit it
  // touches, the mangonel's own side included, and to enemy buildings (it counts as a melee blow,
  // so arrow padding does not help).
  blast(pr) {
    const r = pr.splash;
    const hit = (t, d) => {
      if (t.hp <= 0 || t.id === pr.src || d > r) return;
      if (t.owner === pr.owner && t.kind === 'building') return;
      if (t.owner < 0 && !isAnimal(t)) return;
      this.damage(pr.owner, pr.src, t, pr.atk * (1 - 0.5 * d / r), false, pr.bonus);
    };
    this.unitsNear(pr.x, pr.z, r + 1, (u) => hit(u, Math.max(0, Math.hypot(u.x - pr.x, u.z - pr.z) - UNITS[u.type].radius)));
    for (const b of this.buildings) hit(b, this.distToEnt(pr.x, pr.z, b));
    this.events.push({ e: 'blast', x: r2(pr.x), z: r2(pr.z) });
  }

  damage(owner, srcId, t, atk, ranged, bonus) {
    if (t.hp <= 0) return;
    const tdef = defOf(t.type);
    const armor = (tdef.armor ? tdef.armor[ranged ? 1 : 0] : 0) + this.armorBonus(t, ranged) +
      (ranged && t.kind === 'unit' && tdef.line === 'militia' && this.hasTech(t.owner, 'gambesons') ? 1 : 0);
    let extra = 0;
    if (bonus) {
      const cls = t.kind === 'building' ? ['building'] : tdef.cls;
      for (const c of cls) extra += bonus[c] || 0;
    }
    t.hp -= Math.max(1, atk + extra - armor) * this.elevationFactor(srcId, t);
    if (t.hp <= 0 && owner >= 0 && t.owner >= 0 && t.owner !== owner && !isAnimal(t)) {
      const st = this.players[owner].stats;
      st.killed++;
      // what it cost its owner, for the military score
      const cost = t.kind === 'building' ? BUILDINGS[t.type].cost : unitCost(t.type, (x) => this.hasTech(t.owner, x));
      st.killValue += Object.values(cost || {}).reduce((a, b) => a + b, 0);
    }
    if (isAnimal(t) && t.hp > 0) {
      const src = this.ents.get(srcId);
      const kind = UNITS[t.type].animal;
      if (kind === 'deer' && src && t.order.type !== 'move') {
        // bolt away from the hunter
        const dx = t.x - src.x, dz = t.z - src.z, d = Math.hypot(dx, dz) || 1;
        const [fx, fz] = this.nearestFree(Math.max(1, Math.min(this.size - 1, t.x + dx / d * 5)), Math.max(1, Math.min(this.size - 1, t.z + dz / d * 5)));
        t.order = { type: 'move', x: fx, z: fz };
        t.path = null; t.home = [fx, fz];
      }
      if (kind === 'boar' && src && t.order.type !== 'attack') {
        t.order = { type: 'attack', target: src.id, auto: true, ox: t.home ? t.home[0] : t.x, oz: t.home ? t.home[1] : t.z };
        t.path = null;
      }
      return;
    }
    // retaliate: turn on whoever is hitting us, and call nearby idle soldiers to help
    if (t.kind === 'unit' && t.hp > 0 && !UNITS[t.type].passive) {
      const src = this.ents.get(srcId);
      if (src && src.kind === 'unit' && src.hp > 0 && src.owner >= 0 && src.owner !== t.owner && !isAnimal(src)) {
        t.hitAt = this.tickN;
        if (this.canHit(t, src) && this.shouldTurn(t, src)) {
          if (t.type === 'villager' && this.outmatched(t, src)) this.flee(t, src);
          else this.turnOn(t, src);
        }
        if (this.tickN - (t.helpAt ?? -99) > 10) { t.helpAt = this.tickN; this.callForHelp(t, src); }
      }
    }
  }

  // High ground: a unit striking from clearly higher up does 25% more, from below 25% less.
  elevationFactor(srcId, t) {
    if (t.kind !== 'unit') return 1;
    const src = this.ents.get(srcId);
    if (!src || src.kind !== 'unit') return 1;
    const dh = this.map.heightAt(src.x, src.z) - this.map.heightAt(t.x, t.z);
    return dh > 0.3 ? 1.25 : dh < -0.3 ? 0.75 : 1;
  }

  // Any of pid's units within r of (x, z)?
  friendsAt(pid, x, z, r) {
    let any = false;
    this.unitsNear(x, z, r + 1, (u) => { if (!any && u.owner === pid && u.hp > 0 && Math.hypot(u.x - x, u.z - z) <= r + UNITS[u.type].radius) any = true; });
    return any;
  }

  // A deterministic dice roll (the same on every machine) in [0, 1).
  roll(a, b) {
    let h = (Math.imul(this.tickN, 73856093) ^ Math.imul(a, 19349663) ^ Math.imul(b, 83492791) ^ Math.imul(this.seed | 0, 2654435761)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // Foot archers' aim: 80-90% by type, perfect with Thumb Ring.
  accuracyOf(u) {
    const d = UNITS[u.type];
    if (!d.accuracy) return 1;
    return this.hasTech(u.owner, 'thumb_ring') ? 1 : d.accuracy;
  }

  // Damage already flying at each target (so archers don't all waste arrows on a dying man).
  countPending() {
    const m = (this.pending = new Map());
    for (const pr of this.projectiles) {
      if (pr.splash || pr.miss) continue;
      const t = this.ents.get(pr.target);
      if (!t || t.kind !== 'unit') continue;
      const arm = (defOf(t.type).armor || [0, 0])[1];
      m.set(t.id, (m.get(t.id) || 0) + Math.max(1, pr.atk - arm));
    }
  }
  doomed(t) { return t.kind === 'unit' && (this.pending.get(t.id) || 0) >= t.hp; }

  // Is e a fighting unit that can hurt us (a soldier, or a villager or animal actually attacking)?
  isThreat(e) {
    if (!e || e.kind !== 'unit' || e.hp <= 0) return false;
    const d = UNITS[e.type];
    if (!d.atk || isNaval(e)) return false;
    if (e.type === 'villager' || isAnimal(e)) return e.order.type === 'attack';
    return true;
  }

  // Melee fighters that fit round a unit at once; more than this just queue behind.
  meleeSlots(t) {
    if (t.kind !== 'unit') return 99;
    return Math.max(3, Math.floor((2 * Math.PI * (UNITS[t.type].radius + 0.32)) / 0.8) - 1);
  }

  // Should unit t, just hit by src, drop what it is doing to fight back?
  shouldTurn(t, src) {
    const o = t.order;
    if (t.stance === 'none') return false;
    if (t.stance === 'stand' && (o.type === 'idle' || o.auto) && !this.inReach(t, src)) return false;
    if (o.type === 'idle') return true;
    // villagers drop their work to fight back, and pick it up again after (not when fleeing or
    // heading for shelter)
    if (t.type === 'villager' && VIL_WORK.has(o.type)) return true;
    if (o.type === 'move') return !!o.amove;
    if (o.type !== 'attack' || o.target === src.id) return false;
    if (UNITS[t.type].cls.includes('siege')) return false; // rams and mangonels keep to their work
    const cur = this.ents.get(o.target);
    if (!cur || cur.hp <= 0 || cur.kind === 'building') return true; // stop knocking down houses
    if (!this.isThreat(cur)) return this.isThreat(src); // a soldier beats a villager or a sheep
    // already fighting soldiers: switch only if the current one is out of reach and src is not
    const reach = this.rangeOf(t) + UNITS[t.type].radius;
    return this.distToEnt(t.x, t.z, cur) > reach + 0.3 && this.distToEnt(t.x, t.z, src) <= reach + 0.3;
  }

  // Attack en now, coming back to a building target (or the attack-move) afterwards.
  turnOn(u, en) {
    const o = u.order;
    if (o.type === 'attack') {
      const cur = this.ents.get(o.target);
      if (cur && cur.hp > 0 && cur.kind === 'building' && !o.after) o.after = cur.id;
      o.target = en.id; o.chaseX = u.x; o.chaseZ = u.z;
    } else if (o.type === 'move' && o.amove) {
      u.order = { type: 'attack', target: en.id, amove: true, mx: o.x, mz: o.z };
    } else {
      // a villager remembers its job to go back to once the fight is over
      const resume = u.type === 'villager' && VIL_WORK.has(o.type) ? { ...o } : null;
      u.order = { type: 'attack', target: en.id, auto: true, ox: u.x, oz: u.z, chaseX: u.x, chaseZ: u.z, resume };
    }
    u.path = null; u.stuck = 0;
  }

  // Would the villagers here lose to the raiders? Archers can't be caught, and anything else is
  // weighed side against side (damage per second times hit points, Lanchester-style).
  outmatched(t, src) {
    const foes = [], friends = [];
    this.unitsNear(t.x, t.z, 7, (e) => {
      if (e.hp <= 0 || isNaval(e) || Math.hypot(e.x - t.x, e.z - t.z) > 7) return;
      if (e.owner >= 0 && e.owner !== t.owner && (e === src || this.isThreat(e))) foes.push(e);
      else if (e.owner === t.owner && UNITS[e.type].atk && !UNITS[e.type].passive && !e.fled &&
        (e.type !== 'villager' || (Math.hypot(e.x - t.x, e.z - t.z) <= 4 && (VIL_WORK.has(e.order.type) || e.order.type === 'attack')))) friends.push(e);
    });
    if (!foes.includes(src)) foes.push(src);
    if (foes.some((e) => UNITS[e.type].ranged && e.type !== 'villager')) return true;
    const dps = (a, d) => Math.max(1, this.attackOf(a) - ((defOf(d.type).armor || [0])[0] + this.armorBonus(d, false))) / UNITS[a.type].cd;
    const side = (us, them) => {
      let hp = 0, dmg = 0;
      for (const u of us) { hp += u.hp; let k = 0; for (const e of them) k += dps(u, e); dmg += k / them.length; }
      return hp * dmg;
    };
    return side(friends, foes) < side(foes, friends);
  }

  // Run for the nearest Town Center, tower or castle (or just away) and get back to work once the
  // raiders are gone.
  flee(u, src, alarm = true) {
    if (!u.before) u.before = u.order.type === 'idle' ? null : { ...u.order };
    u.fled = true; u.path = null; u.stuck = 0;
    // the villagers working alongside run too, rather than wait their turn
    if (alarm) this.unitsNear(u.x, u.z, 6, (v) => {
      if (v !== u && v.owner === u.owner && v.type === 'villager' && v.hp > 0 && !v.fled &&
        VIL_WORK.has(v.order.type) && Math.hypot(v.x - u.x, v.z - u.z) <= 6) this.flee(v, src, false);
    });
    const b = this.shelterFor(u);
    if (b && this.distToEnt(u.x, u.z, b) < 30) { u.order = { type: 'garrison', target: b.id, flee: true }; return; }
    const dx = u.x - src.x, dz = u.z - src.z, d = Math.hypot(dx, dz) || 1;
    const [x, z] = this.nearestFree(Math.max(1, Math.min(this.size - 2, u.x + dx / d * 9)), Math.max(1, Math.min(this.size - 2, u.z + dz / d * 9)));
    u.order = { type: 'move', x, z };
  }

  // Is the coast clear round (x, z)?
  clearOfRaiders(pid, x, z, r = 10) {
    let clear = true;
    this.unitsNear(x, z, r, (e) => { if (clear && e.owner >= 0 && e.owner !== pid && this.isThreat(e) && Math.hypot(e.x - x, e.z - z) <= r) clear = false; });
    return clear;
  }

  // Villagers who fled: back out and to work once the raiders have gone.
  fledCheck() {
    for (const b of this.buildings) {
      if (!b.garrison?.length || this.players[b.owner]?.bell) continue;
      const out = b.garrison.filter((u) => u.fled && this.clearOfRaiders(b.owner, b.x, b.z, 12) &&
        (!u.before || u.before.lx === undefined || this.clearOfRaiders(b.owner, u.before.lx, u.before.lz)));
      if (out.length) { for (const u of out) u.fled = false; this.eject(b, out); }
    }
    for (const u of this.units) {
      if (!u.fled || u.order.type !== 'idle') continue;
      if (this.clearOfRaiders(u.owner, u.x, u.z) && (!u.before || u.before.lx === undefined || this.clearOfRaiders(u.owner, u.before.lx, u.before.lz))) {
        u.fled = false;
        this.resume(u);
      }
    }
  }

  // Archers step back from melee units closing in while they reload, then turn and shoot again
  // (only from units no faster than they are: there is no running from a knight).
  kite(u) {
    const sp = this.speed(u);
    let ax = 0, az = 0, n = 0;
    this.unitsNear(u.x, u.z, 3, (e) => {
      if (e.owner < 0 || e.owner === u.owner || UNITS[e.type].ranged || !this.isThreat(e) || isNaval(e)) return;
      const d = this.distToEnt(u.x, u.z, e);
      if (d > 1.6 || this.speed(e) > sp + 1e-6) return;
      const l = Math.hypot(u.x - e.x, u.z - e.z) || 1;
      ax += (u.x - e.x) / l; az += (u.z - e.z) / l; n++;
    });
    if (!n) return false;
    let l = Math.hypot(ax, az);
    if (l < 1e-3) return false; // hemmed in on both sides: stand and shoot
    ax /= l; az /= l;
    const x0 = u.x, z0 = u.z;
    // straight away if we can, else slide off to one side
    for (const a of [0, 0.7, -0.7, 1.4, -1.4]) {
      const c = Math.cos(a), s = Math.sin(a);
      const dx = ax * c - az * s, dz = ax * s + az * c;
      this.moveToward(u, u.x + dx, u.z + dz, sp);
      if (Math.hypot(u.x - x0, u.z - z0) > sp * DT * 0.3) { u.anim = 'w'; u.path = null; return true; }
    }
    return false;
  }

  // An auto fight is over: a villager goes back to its job, a soldier back to its post.
  endFight(u) {
    const o = u.order;
    if (o.resume) {
      const r = o.resume;
      const t = this.ents.get(r.target);
      if (r.type === 'gather' || !t || t.hp > 0) { u.order = { ...r }; if (u.order.phase === 'return') u.order.drop = 0; u.path = null; u.stuck = 0; return true; }
    }
    if (o.auto && o.ox !== undefined && Math.hypot(u.x - o.ox, u.z - o.oz) > 2) { u.order = { type: 'move', x: o.ox, z: o.oz }; u.path = null; return true; }
    return false;
  }

  // Idle soldiers of the same side near a unit under attack join in.
  callForHelp(t, src) {
    this.unitsNear(t.x, t.z, 6, (a) => {
      if (a === t || a.owner !== t.owner || a.hp <= 0 || isNaval(a)) return;
      // idle villagers close by help a villager; soldiers help anyone
      if (a.type === 'villager' && (t.type !== 'villager' || t.fled || Math.hypot(a.x - t.x, a.z - t.z) > 4)) return;
      const d = UNITS[a.type];
      if (d.passive || d.monk || !d.atk || !this.canHit(a, src) || a.stance === 'none') return;
      if (a.stance === 'stand' && !this.inReach(a, src)) return;
      if (a.order.type !== 'idle' && !(a.order.type === 'move' && a.order.amove)) return;
      if (Math.hypot(a.x - t.x, a.z - t.z) > 6) return;
      this.turnOn(a, src);
    });
  }

  // The nearest threat close enough to matter to a unit busy with a building or a villager.
  nearbyThreat(u) {
    const def = UNITS[u.type];
    const r = def.ranged ? this.rangeOf(u) + 1 : 3;
    let best = null, bd = Infinity;
    this.unitsNear(u.x, u.z, r + 1, (e) => {
      if (e.owner === u.owner || e.owner < 0 || !this.isThreat(e) || !this.canHit(u, e)) return;
      const d = this.distToEnt(u.x, u.z, e);
      if (d <= r && d < bd) { bd = d; best = e; }
    });
    return best;
  }

  // ---------- per-unit behaviour ----------
  updateUnit(u) {
    if (u.cd > 0) u.cd -= DT;
    u.anim = 'i';
    const def = UNITS[u.type];
    if (def.animal === 'herd' && (this.tickN + u.id) % 10 === 0) this.herd(u);
    if (def.monk && u.faith < 1) u.faith = Math.min(1, u.faith + DT / MONK_REST);
    const o = u.order;
    switch (o.type) {
      case 'idle':
        if (isAnimal(u)) { this.animalIdle(u); break; }
        if (def.monk) { if ((this.tickN + u.id) % 10 === 0) this.monkLook(u); break; }
        if (!this.fights(u)) break;
        if (u.type !== 'villager' && !def.passive && u.stance !== 'none' && (this.tickN + u.id) % 6 === 0) {
          // stand ground: only what is already within reach
          const st = u.stance === 'stand';
          const en = this.findEnemy(u, st ? this.rangeOf(u) + def.radius : this.losOfUnit(u), false);
          if (en && (!st || this.inReach(u, en))) u.order = { type: 'attack', target: en.id, auto: true, ox: u.x, oz: u.z };
        }
        break;
      case 'move': {
        if (o.amove && (this.tickN + u.id) % 5 === 0) {
          const en = this.findEnemy(u, this.losOfUnit(u), true);
          if (en) { u.order = { type: 'attack', target: en.id, amove: true, mx: o.x, mz: o.z }; u.path = null; break; }
        }
        if (!u.path) this.pathToPoint(u, o.x, o.z);
        u.anim = 'w';
        if (this.moveAlong(u, this.speed(u))) { this.nextWp(u); break; }
        this.trackStuck(u);
        if (u.stuck >= 2) {
          // close enough, or blocked by other units: on to the next flag, or stop
          if (Math.hypot(o.x - u.x, o.z - u.z) < 2.5 || u.stuck >= 4) this.nextWp(u);
        }
        break;
      }
      case 'attack': this.doAttack(u); break;
      case 'gather': if (this.legacyVillagers) this.doGather(u); else this.vil.gather(u); break;
      case 'hunt': this.doHunt(u); break;
      case 'build': if (this.legacyVillagers) this.doBuild(u); else this.vil.build(u, false); break;
      case 'repair': this.vil.build(u, true); break;
      case 'garrison': this.doGarrison(u); break;
      case 'explore': this.doExplore(u); break;
      case 'heal': this.doHeal(u); break;
      case 'convert': this.doConvert(u); break;
    }
  }

  // ---------- monks ----------
  canHeal(t) { return t.kind === 'unit' && !isAnimal(t) && !isNaval(t) && !UNITS[t.type].cls.includes('siege'); }

  // An idle monk converts enemy units that come within range once rested, and otherwise looks
  // after hurt units of its own side nearby.
  monkLook(u) {
    if (u.faith >= 1) {
      const en = this.findEnemy(u, UNITS[u.type].range, false);
      if (en && !isNaval(en)) { u.order = { type: 'convert', target: en.id, auto: true }; u.path = null; u.stuck = 0; return; }
    }
    let best = null, bd = Infinity;
    const los = this.losOfUnit(u);
    this.unitsNear(u.x, u.z, los, (t) => {
      if (t === u || t.owner !== u.owner || t.hp <= 0 || t.hp >= t.maxHp || !this.canHeal(t)) return;
      const d = Math.hypot(t.x - u.x, t.z - u.z);
      if (d <= los && d < bd) { bd = d; best = t; }
    });
    if (best) { u.order = { type: 'heal', target: best.id, auto: true }; u.path = null; u.stuck = 0; }
  }

  doHeal(u) {
    const t = this.ents.get(u.order.target);
    if (!t || t.hp <= 0 || t.owner !== u.owner || !this.canHeal(t) || t.hp >= t.maxHp) {
      u.order = { type: 'idle' }; u.path = null;
      if (t && t.hp >= t.maxHp) this.monkLook(u); // on to the next patient
      return;
    }
    if (this.approach(u, t, HEAL_RANGE)) {
      u.path = null; u.stuck = 0; u.anim = 'a';
      u.angle = Math.atan2(t.x - u.x, t.z - u.z);
      t.hp = Math.min(t.maxHp, t.hp + HEAL_RATE * DT);
    } else if (u.stuck >= 4) { u.order = { type: 'idle' }; u.path = null; }
  }

  // Preach to an enemy unit until it changes sides. It takes 4 to 10 seconds in range, then the
  // monk must rest before it can convert again.
  doConvert(u) {
    const o = u.order;
    const t = this.ents.get(o.target);
    if (!t || t.hp <= 0 || t.owner === u.owner || t.owner < 0) { u.order = { type: 'idle' }; u.path = null; return; }
    if (!this.approach(u, t, UNITS[u.type].range)) {
      if (u.stuck >= 4) { u.order = { type: 'idle' }; u.path = null; }
      return;
    }
    u.path = null; u.stuck = 0;
    u.angle = Math.atan2(t.x - u.x, t.z - u.z);
    if (u.faith < 1) return; // resting: wait in range
    u.anim = 'a';
    if (o.need === undefined) { o.need = 4 + ((u.id * 7919 + t.id * 104729 + this.tickN) % 1000) / 1000 * 6; o.prog = 0; }
    o.prog += DT;
    if (o.prog < o.need) return;
    const from = t.owner;
    t.owner = u.owner;
    t.order = { type: 'idle' }; t.path = null; t.wp = null;
    if (t.inside) t.inside = 0;
    this.lastSig.delete(t.id);
    u.faith = 0;
    u.order = { type: 'idle' };
    this.events.push({ e: 'convert', i: t.id, o: u.owner, from, t: t.type, m: u.id });
  }

  doAttack(u) {
    const o = u.order;
    const def = UNITS[u.type];
    let t = this.ents.get(o.target);
    if (t && t.kind === 'unit' && o.chaseX !== undefined && Math.hypot(t.x - o.chaseX, t.z - o.chaseZ) > (u.type === 'villager' ? 5 : 8) &&
        this.distToEnt(u.x, u.z, t) > this.rangeOf(u) + def.radius + 0.5) {
      // don't get led away chasing a raider: give up and go back to the job
      t = null; o.chaseX = undefined;
    }
    if ((!t || t.hp <= 0) && o.after) {
      // that fight is over (or broke through): anyone else on us first, then back to what we were after
      const en = this.findEnemy(u, Math.min(this.losOfUnit(u), 6), false);
      if (en && this.isThreat(en)) { o.target = en.id; t = en; u.path = null; o.chaseX = u.x; o.chaseZ = u.z; }
      else {
        const a = this.ents.get(o.after);
        o.after = 0; o.chaseX = undefined;
        if (a && a.hp > 0 && a.owner !== u.owner) { o.target = a.id; t = a; u.path = null; }
      }
    }
    if (!t || t.hp <= 0 || t.owner === u.owner || !this.canHit(u, t)) {
      if (o.amove || o.auto) {
        const en = this.findEnemy(u, o.resume ? 4 : this.losOfUnit(u), !!o.amove);
        if (en && (!o.resume || this.isThreat(en))) { o.target = en.id; u.path = null; return; }
      }
      if (o.amove) { u.order = { type: 'move', x: o.mx, z: o.mz, amove: true }; u.path = null; }
      else if (!this.endFight(u)) u.order = { type: 'idle' };
      return;
    }
    if (o.auto && u.stance === 'stand' && !this.inReach(u, t)) {
      // standing ground: let it go rather than step out after it
      if (!this.endFight(u)) u.order = { type: 'idle' };
      u.path = null;
      return;
    }
    if (o.auto && Math.hypot(u.x - o.ox, u.z - o.oz) > (isAnimal(u) ? 30 : o.resume ? 7 : this.leashOf(u))) {
      if (!this.endFight(u)) u.order = { type: 'idle' };
      return;
    }
    const reach = this.rangeOf(u) + def.radius;
    if ((this.tickN + u.id) % 6 === 0 && !def.cls.includes('siege') && (t.kind === 'building' || !this.isThreat(t))) {
      // busy with a building or a villager while soldiers close in: deal with them first
      const en = this.nearbyThreat(u);
      if (en) { this.turnOn(u, en); return; }
    }
    if (!def.ranged && t.kind === 'unit' && (this.tickN + u.id) % 4 === 0) {
      // the target is ringed by our fighters and we can't get in: take on another one close by
      const d = this.distToEnt(u.x, u.z, t);
      if (d > reach && d < 2.5 && (this.engaged.get(t.id) || 0) > this.meleeSlots(t)) {
        const en = this.findEnemy(u, 3.5, false);
        if (en && en !== t) { o.target = en.id; t = en; u.path = null; u.stuck = 0; }
      }
    }
    // archers step back while reloading, but stand to loose each arrow (so infantry close in)
    if (def.ranged && def.cls.includes('archer') && u.stance !== 'stand' && u.cd > 0.15 && u.cd < def.cd - 0.6 && this.kite(u)) return;
    if (def.minRange && this.distToEnt(u.x, u.z, t) < def.minRange) {
      // too close for the mangonel: roll back out
      const dx = u.x - t.x, dz = u.z - t.z, d = Math.hypot(dx, dz) || 1;
      u.anim = 'w'; u.path = null;
      this.moveToward(u, u.x + dx / d, u.z + dz / d, this.speed(u));
      u.angle = Math.atan2(-dx, -dz);
      this.trackStuck(u);
      if (u.stuck >= 3) { u.order = { type: 'idle' }; u.stuck = 0; }
      return;
    }
    if (this.approach(u, t, reach)) {
      u.path = null; u.stuck = 0;
      u.angle = Math.atan2(t.x - u.x, t.z - u.z);
      u.anim = 'a';
      if (u.cd <= 0 && def.ranged && !def.splash && (o.auto || o.amove) && this.doomed(t)) {
        // enough arrows are already on their way to finish it: shoot someone else in range
        const en = this.findEnemy(u, reach, false);
        if (en && en !== t && !this.doomed(en)) { o.target = en.id; return; }
      }
      if (u.cd <= 0 && def.splash && t.kind === 'unit' && this.friendsAt(u.owner, t.x, t.z, def.splash + 0.3)) {
        // our own men are by the target: find another, or hold the stone
        const en = this.findEnemy(u, reach, false);
        if (en && en !== t && !this.friendsAt(u.owner, en.x, en.z, def.splash + 0.3)) { o.target = en.id; return; }
        if (o.auto || o.amove) return;
      }
      if (u.cd <= 0) {
        u.cd = def.ranged && def.cls.includes('archer') && this.hasTech(u.owner, 'thumb_ring') ? def.cd / 1.15 : def.cd;
        const arson = t.kind === 'building' && def.cls.includes('infantry') && this.hasTech(u.owner, 'arson') ? 2 : 0;
        this.strike(u, t, this.attackOf(u) + arson, !!def.ranged, def.bonus);
      }
    } else if (u.stuck >= 4) {
      // jammed in the press right next to the fight: keep at it rather than wander off idle
      if (this.distToEnt(u.x, u.z, t) < 3 && (o.jams = (o.jams || 0) + 1) < 8) { u.stuck = 0; u.path = null; return; }
      u.order = { type: 'idle' }; u.path = null;
    }
  }

  doGather(u) {
    const o = u.order;
    const def = UNITS[u.type];
    const reach = def.radius + 0.45;
    if (o.phase === 'return') {
      const ds = (o.drop && this.ents.get(o.drop)) || this.findDropsite(u, u.carry);
      if (!ds || ds.hp <= 0) { o.drop = 0; if (!this.findDropsite(u, u.carry)) u.anim = 'i'; return; }
      if (this.approach(u, ds, reach)) {
        const p = this.players[u.owner];
        p.res[u.carry] += u.carryAmt;
        p.stats.gathered += u.carryAmt;
        this.events.push({ e: 'drop', i: u.id, r: u.carry });
        u.carryAmt = 0; u.path = null; u.stuck = 0;
        o.phase = null; o.drop = 0;
        if (o.idleAfter) { u.order = { type: 'idle' }; }
      } else if (u.stuck >= 5) { o.drop = 0; u.stuck = 0; }
      return;
    }
    let t = this.ents.get(o.target);
    const gone = !t || (t.kind === 'resource' && t.amount <= 0) || (t.kind === 'building' && (t.hp <= 0 || t.food <= 0 || t.owner !== u.owner));
    if (gone && o.hunt) {
      // shepherd/hunter: next carcass nearby, else the next of our sheep
      let best = null, bd = 9;
      for (const r of this.resources.values()) {
        if (r.type !== 'carcass' || o.skip.includes(r.id)) continue;
        const d = Math.hypot(r.x - o.lx, r.z - o.lz);
        if (d < bd) { bd = d; best = r; }
      }
      if (best) { o.target = best.id; t = best; u.path = null; u.stuck = 0; }
      else {
        let sheep = null; bd = 12;
        for (const a of this.units) {
          if (a.type !== 'sheep' || a.owner !== u.owner || a.hp <= 0) continue;
          const d = Math.hypot(a.x - o.lx, a.z - o.lz);
          if (d < bd) { bd = d; sheep = a; }
        }
        if (sheep) {
          const keep = u.carryAmt;
          u.order = { type: 'hunt', target: sheep.id };
          u.carryAmt = keep;
          return;
        }
      }
    }
    if (!t || (t.kind === 'resource' && t.amount <= 0) || (t.kind === 'building' && (t.hp <= 0 || t.food <= 0 || t.owner !== u.owner))) {
      const nt = this.findResource(u, o.res, o.farm, o.lx, o.lz, o.farm ? 12 : isNaval(u) ? 20 : 9, o.skip);
      if (nt) { o.target = nt.id; t = nt; u.path = null; u.stuck = 0; o.farm = nt.kind === 'building'; }
      else {
        if (u.carryAmt > 0) { o.phase = 'return'; o.idleAfter = true; return; }
        u.order = { type: 'idle' }; return;
      }
    }
    if (u.carryAmt > 0 && u.carry !== o.res) u.carryAmt = 0;
    if (u.carryAmt >= this.carryCap(u)) { o.phase = 'return'; u.path = null; u.stuck = 0; return; }

    let inReach;
    if (o.farm) {
      const fx = t.x + Math.sin(u.id) * 0.6, fz = t.z + Math.cos(u.id) * 0.6;
      inReach = Math.hypot(fx - u.x, fz - u.z) < 0.25;
      if (!inReach) {
        u.anim = 'w';
        if (!u.path || u.pi >= u.path.length) this.pathToPoint(u, fx, fz);
        if (this.moveAlong(u, this.speed(u))) inReach = Math.hypot(fx - u.x, fz - u.z) < 0.3;
        this.trackStuck(u);
        if (u.stuck >= 3) inReach = this.distToEnt(u.x, u.z, t) < 0.2;
      }
    } else {
      inReach = this.approach(u, t, reach);
    }
    if (inReach) {
      u.path = null; u.stuck = 0; u.anim = 'g';
      u.angle = Math.atan2(t.x - u.x, t.z - u.z);
      u.carry = o.res;
      let amt = this.gatherRate(u, o.res, o.farm, t.type === 'carcass' ? (t.an === 'sheep' ? 'sheep' : 'hunt') : false) * DT;
      if (t.type === 'carcass') { t.lastG = this.tickN; o.hunt = true; }
      if (t.kind === 'resource') {
        amt = Math.min(amt, t.amount);
        t.amount -= amt; t.dirty = true;
        if (t.amount <= 0.001) this.removeEntity(t);
      } else {
        amt = Math.min(amt, t.food);
        t.food -= amt; t.farmer = u.id; t.farmerTick = this.tickN;
        if (t.food <= 0.001) this.farmExhausted(t, u);
      }
      u.carryAmt += amt;
      o.lx = t.x; o.lz = t.z;
    } else if (u.stuck >= 4) {
      o.skip.push(t.id); if (o.skip.length > 6) o.skip.shift();
      o.target = 0; u.stuck = 0;
    }
  }

  // Villager hunting: shoot the animal with a bow, then gather its carcass.
  doHunt(u) {
    const o = u.order;
    const t = this.ents.get(o.target);
    if (t && t.hp <= 0) return; // just killed: its carcass appears at the end of this tick
    if (!t) {
      let c = null;
      for (const r of this.resources.values()) if (r.type === 'carcass' && r.from === o.target) { c = r; break; }
      if (c) this.orderTarget(u, c);
      else u.order = { type: 'idle' };
      return;
    }
    const reach = (t.type === 'sheep' ? 0.6 : HUNT.range) + UNITS.villager.radius;
    if (this.approach(u, t, reach)) {
      u.path = null; u.stuck = 0;
      u.angle = Math.atan2(t.x - u.x, t.z - u.z);
      const bow = t.type !== 'sheep'; // sheep are butchered up close, game is shot
      u.anim = bow ? 'h' : 'a';
      if (u.cd <= 0) {
        u.cd = HUNT.cd;
        this.strike(u, t, HUNT.atk, bow, null);
      }
    } else if (u.stuck >= 5) {
      u.order = { type: 'idle' }; u.path = null;
    }
  }

  // Sheep belong to whoever is close: the owner keeps them while one of its units or
  // buildings is near, otherwise the nearest other player's unit takes them.
  herd(u) {
    const near = new Map();
    this.unitsNear(u.x, u.z, 4.5, (v) => {
      if (v.owner < 0 || v.hp <= 0 || isAnimal(v)) return;
      const d = Math.hypot(v.x - u.x, v.z - u.z);
      if (d <= 4.5 && d < (near.get(v.owner) ?? Infinity)) near.set(v.owner, d);
    });
    for (const b of this.buildings) {
      if (b.built < 1) continue;
      const d = this.distToEnt(u.x, u.z, b);
      if (d <= 3.5 && d < (near.get(b.owner) ?? Infinity)) near.set(b.owner, d);
    }
    if (!near.size || near.has(u.owner)) return;
    let best = -1, bd = Infinity;
    for (const [o, d] of near) if (d < bd) { bd = d; best = o; }
    u.owner = best;
    u.order = { type: 'idle' }; u.path = null;
    this.events.push({ e: 'convert', i: u.id, o: best, t: u.type });
  }

  animalIdle(u) {
    // wild animals drift back home and graze; boars that lost their target calm down
    if (u.owner >= 0 || !u.home) return;
    if ((this.tickN + u.id * 7) % 200 !== 0) return;
    const d = Math.hypot(u.x - u.home[0], u.z - u.home[1]);
    const r = UNITS[u.type].animal === 'deer' ? 2.5 : 1.2;
    const a = ((u.id * 9301 + this.tickN * 49297) % 233280) / 233280 * Math.PI * 2;
    const [x, z] = d > 3 ? u.home : [u.home[0] + Math.cos(a) * r, u.home[1] + Math.sin(a) * r];
    if (this.passableAt(x, z)) { u.order = { type: 'move', x, z }; u.path = null; }
  }

  addCarcass(e) {
    const def = UNITS[e.type];
    const c = {
      id: this.nextId++, kind: 'resource', type: 'carcass', owner: -1, tx: Math.floor(e.x), tz: Math.floor(e.z), size: 1,
      x: r2(e.x), z: r2(e.z), amount: def.food, hp: 1, dirty: true, from: e.id, an: e.type, angle: e.angle, lastG: this.tickN,
    };
    this.ents.set(c.id, c);
    this.resources.set(c.id, c);
    // hunters aiming at this animal switch to the carcass straight away
    for (const u of this.units) if (u.order.type === 'hunt' && u.order.target === e.id) this.orderTarget(u, c);
    return c;
  }

  doBuild(u) {
    const o = u.order;
    const t = this.ents.get(o.target);
    if (!t || t.hp <= 0 || t.built >= 1) { this.afterBuild(u, t); return; }
    if (this.approach(u, t, UNITS.villager.radius + 0.45)) {
      u.path = null; u.stuck = 0; u.anim = 'b';
      u.angle = Math.atan2(t.x - u.x, t.z - u.z);
      const bd = BUILDINGS[t.type];
      // as in AoE2, n builders finish in 3/(n+2) of the time one would take
      if (t.bTick !== this.tickN) { t.bPrev = t.bCur || 1; t.bCur = 0; t.bTick = this.tickN; }
      t.bCur++;
      const n = Math.max(1, t.bPrev);
      const inc = ((DT * BUILD_RATE) / bd.time) * (n + 2) / (3 * n) * (this.hasTech(u.owner, 'treadmill_crane') ? 1.2 : 1);
      t.built = Math.min(1, t.built + inc);
      t.hp = Math.min(t.maxHp, t.hp + t.maxHp * inc);
      if (t.built >= 1) { t.built = 1; this.events.push({ e: 'built', i: t.id }); }
    } else if (u.stuck >= 4) {
      u.order = { type: 'idle' }; u.path = null;
    }
  }

  afterBuild(u, t) {
    u.path = null;
    if (t && t.hp > 0 && t.built >= 1 && t.owner === u.owner) {
      const bd = BUILDINGS[t.type];
      if (bd.farm) { this.orderTarget(u, t); return; }
      if (bd.drop && t.type !== 'town_center') {
        for (const res of bd.drop) {
          const r = this.findResource(u, res, false, t.x, t.z, 10);
          if (r && r.kind === 'resource') { this.orderTarget(u, r); return; }
        }
      }
    }
    // help with the nearest other foundation (walls get built segment after segment)
    let next = null, nd = 12;
    for (const b of this.buildings) {
      if (b.owner !== u.owner || b.built >= 1 || b.hp <= 0) continue;
      const d = Math.hypot(b.x - u.x, b.z - u.z);
      if (d < nd) { nd = d; next = b; }
    }
    if (next) { u.order = { type: 'build', target: next.id }; return; }
    u.order = { type: 'idle' };
  }

  // Work at a rally flag for a new villager, when the flag's own target is gone or the flag is on
  // the ground. A flag put on something remembers what kind of thing it was:
  //   an animal     its carcass, else another carcass, else the next sheep (or deer, boar) there
  //   a resource    the nearest of the same kind (tree, gold, stone, berries) near the flag
  //   a farm        the nearest of our farms near the flag
  // A flag on the ground takes whatever can be gathered right beside it.
  rallyWork(b) {
    const r = b.rally, kind = r.kind;
    const near = (x, z, lim) => { const d = Math.hypot(x - r.x, z - r.z); return d < lim ? d : Infinity; };
    let best = null, bd = Infinity;
    const take = (e, d) => { if (d < bd) { bd = d; best = e; } };
    if (kind === 'farm') {
      for (const f of this.buildings) {
        if (f.owner === b.owner && BUILDINGS[f.type].farm && f.built >= 1 && f.food > 0) take(f, near(f.x, f.z, 7));
      }
      return best;
    }
    const animal = !!r.animal || kind === 'carcass';
    if (kind && !animal) {
      for (const e of this.resources.values()) if (e.type === kind && e.amount > 0) take(e, near(e.x, e.z, 7));
      return best;
    }
    // animals, and flags on the ground
    const lim = animal ? 4.5 : 1.8;
    for (const e of this.resources.values()) {
      if (e.amount <= 0 || RESOURCES[e.type].water) continue;
      if (animal && r.target && e.from === r.target) return e;
      if (animal && e.type !== 'carcass') continue;
      take(e, near(e.x, e.z, lim));
    }
    if (best) return best;
    for (const a of this.units) {
      if (a.hp <= 0 || !isAnimal(a)) continue;
      const ok = a.type === 'sheep' ? a.owner === b.owner || a.owner < 0 : animal && r.kind === a.type;
      if (ok) take(a, near(a.x, a.z, animal ? 5 : 1.8));
    }
    if (best || kind) return best;
    // a ground flag inside one of our fields
    for (const f of this.buildings) {
      if (f.owner === b.owner && BUILDINGS[f.type].farm && f.built >= 1 && f.food > 0 &&
        r.x >= f.tx && r.x <= f.tx + f.size && r.z >= f.tz && r.z <= f.tz + f.size) return f;
    }
    return null;
  }

  // ---------- buildings ----------
  spawnFrom(b, type, toward) {
    const best = this.exitSpot(b, toward || b.rally, !!UNITS[type].naval);
    const u = this.spawnUnit(b.owner, type, best[0], best[1]);
    this.units.push(u);
    if (b.rally) {
      let rt = b.rally.target && this.ents.get(b.rally.target);
      if (type === 'villager' && (!rt || rt.hp <= 0 || (rt.kind === 'resource' && rt.amount <= 0))) rt = this.rallyWork(b);
      if (rt) this.orderTarget(u, rt);
      else this.moveGroup([u], b.rally.x, b.rally.z, type !== 'villager');
    }
    return u;
  }

  // A free tile just outside a building, toward a point, avoiding crowds.
  exitSpot(b, toward, water = false) {
    const tgt = toward || { x: this.size / 2, z: this.size / 2 };
    const ok = water ? (x, z) => this.waterTile(x, z) : (x, z) => this.passableTile(x, z);
    let best = null, bd = Infinity;
    const x0 = b.tx - 1, z0 = b.tz - 1, x1 = b.tx + b.size, z1 = b.tz + b.size;
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        if (x > x0 && x < x1 && z > z0 && z < z1) continue;
        if (!ok(x, z)) continue;
        let crowd = 0;
        for (const u of this.units) if (Math.abs(u.x - x - 0.5) < 0.6 && Math.abs(u.z - z - 0.5) < 0.6) crowd++;
        const d = Math.hypot(x + 0.5 - tgt.x, z + 0.5 - tgt.z) + crowd * 1.5;
        if (d < bd) { bd = d; best = [x + 0.5, z + 0.5]; }
      }
    if (!best) best = this.nearestFree(b.x, b.z + b.size, 12, ok);
    return best;
  }

  updateBuilding(b) {
    if (b.built < 1) return;
    if (b.garrison.length && this.tickN % 20 === 0) for (const u of b.garrison) u.hp = Math.min(u.maxHp, u.hp + 1);
    const def = BUILDINGS[b.type];
    const p = this.players[b.owner];
    if (b.queue.length) {
      const item = b.queue[0];
      const total = item.kind === 'unit' ? UNITS[item.type].time : TECHS[item.type].time;
      if (item.kind === 'unit' && p.pop >= p.cap) {
        b.housed = true;
      } else {
        b.housed = false;
        b.prog += DT;
        if (b.prog >= total) {
          b.prog = 0;
          b.queue.shift();
          if (item.kind === 'unit') {
            this.spawnFrom(b, currentType(item.type, (t) => p.techs.has(t)));
            p.pop++; p.stats.trained++;
            this.events.push({ e: 'trained', i: b.id, t: item.type });
          } else {
            p.techs.add(item.type);
            p.stats.techValue += Object.values(TECHS[item.type].cost || {}).reduce((a, b) => a + b, 0);
            p.researching.delete(item.type);
            const up = TECHS[item.type].upgrade;
            if (up) this.upgradeUnits(b.owner, up[0], up[1]);
            if (item.type === 'masonry') {
              for (const o of this.buildings) if (o.owner === b.owner) { const m = this.buildingHp(o.owner, o.type); o.hp = Math.round(o.hp * m / o.maxHp); o.maxHp = m; }
            }
            if (item.type === 'loom') for (const u of this.units) if (u.owner === b.owner && u.type === 'villager') { u.maxHp += 15; u.hp += 15; }
            if (TECHS[item.type].advance) p.age = TECHS[item.type].advance;
            this.events.push({ e: 'tech', p: b.owner, t: item.type });
          }
        }
      }
    }
    if (def.attack) {
      if (b.cd > 0) b.cd -= DT;
      if (b.cd <= 0) {
        const fl = this.archery(b.owner) + (this.hasTech(b.owner, 'chemistry') ? 1 : 0);
        const en = this.findEnemy(b, def.attack.range + fl, false);
        if (en) {
          b.cd = def.attack.cd;
          // one arrow, plus one for every unit sheltering inside
          const n = (def.attack.arrows || 1) + b.garrison.length;
          const targets = [en];
          if (n > 1) this.unitsNear(b.x, b.z, def.attack.range + fl + b.size / 2, (u) => {
            if (u !== en && u.owner >= 0 && u.owner !== b.owner && u.hp > 0 && !isAnimal(u) && targets.length < 4 &&
              this.distToEnt(u.x, u.z, b) <= def.attack.range + fl) targets.push(u);
          });
          for (let k = 0; k < n; k++) this.strike(b, targets[k % targets.length], def.attack.atk + fl, true, null);
        }
      }
    }
  }

  // ---------- main loop ----------
  recount() {
    this.units = [];
    this.buildings = [];
    for (const p of this.players) { p.pop = 0; p.cap = 0; }
    for (const e of this.ents.values()) {
      if (e.kind === 'unit') { this.units.push(e); if (!isAnimal(e)) this.players[e.owner].pop += 1 + (e.garrison?.length || 0); }
      else if (e.kind === 'building') {
        this.buildings.push(e);
        this.players[e.owner].pop += e.garrison.length;
        if (e.built >= 1) this.players[e.owner].cap += BUILDINGS[e.type].pop || 0;
      }
    }
    for (const p of this.players) p.cap = Math.min(MAX_POP, p.cap);
  }

  tick() {
    if (this.over) return;
    this.tickN++;
    this.recount();
    this.buildHash();
    this.countEngaged();
    this.countPending();
    if (!this.legacyVillagers) this.vil.beginTick();
    // farmers whose farm was just reseeded go and build it
    for (const [fid, uid] of this.pendingReseed.splice(0)) {
      const f = this.ents.get(fid), u = this.ents.get(uid);
      if (f && u && u.hp > 0 && f.built < 1 && f.owner === u.owner) { u.carryAmt = u.carry === 'food' ? u.carryAmt : 0; this.orderTarget(u, f); }
    }
    for (const ai of this.ais) if ((this.tickN + ai.pid * 5) % 10 === 0) ai.update();
    if (this.tickN % 10 === 0) this.markSeen();
    if (this.tickN % 20 === 7) this.fledCheck();

    for (const b of this.buildings) this.updateBuilding(b);
    for (const u of this.units) this.updateUnit(u);

    // projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.time -= DT;
      if (pr.time <= 0) {
        if (pr.splash) this.blast(pr);
        else if (pr.pierce) this.pierceLine(pr);
        else if (pr.miss) {
          // a stray arrow strikes the first enemy (or beast) it lands on, if any
          let hit = null;
          this.unitsNear(pr.x, pr.z, 1, (u) => {
            if (!hit && u.hp > 0 && u.owner !== pr.owner && (u.owner >= 0 || isAnimal(u)) && Math.hypot(u.x - pr.x, u.z - pr.z) <= UNITS[u.type].radius + 0.15) hit = u;
          });
          if (hit) this.damage(pr.owner, pr.src, hit, pr.atk, true, pr.bonus);
        }
        else {
          const t = this.ents.get(pr.target);
          if (t) this.damage(pr.owner, pr.src, t, pr.atk, true, pr.bonus);
        }
        this.projectiles.splice(i, 1);
      }
    }

    this.separate();

    // deaths
    for (const e of [...this.units, ...this.buildings]) {
      if (e.hp > 0) continue;
      if (isAnimal(e)) {
        this.addCarcass(e);
      } else if (e.kind === 'unit') {
        if (e.garrison?.length) this.eject(e, e.garrison.slice()); // the crew of a wrecked ram climbs out
        this.players[e.owner].stats.lost++;
        this.events.push({ e: 'die', i: e.id, t: e.type, o: e.owner, x: r2(e.x), z: r2(e.z) });
      } else {
        const p = this.players[e.owner];
        this.eject(e, e.garrison.slice());
        for (const q of e.queue) {
          if (q.kind === 'tech') p.researching.delete(q.type);
        }
        this.events.push({ e: 'collapse', i: e.id, t: e.type, x: e.x, z: e.z, s: e.size, farm: !!BUILDINGS[e.type].farm && e.food <= 0 });
      }
      this.removeEntity(e);
    }

    if (this.tickN % 20 === 0) {
      this.reseedFromQueue();
      // carcasses rot slowly once nobody has gathered them for 10 seconds
      for (const r of [...this.resources.values()]) {
        if (r.type !== 'carcass' || this.tickN - r.lastG < 200) continue;
        r.amount -= 0.4; r.dirty = true;
        if (r.amount <= 0) this.removeEntity(r);
      }
      this.checkVictory();
    }
  }

  separate() {
    for (const a of this.units) {
      if (a.hp <= 0) continue;
      const ra = UNITS[a.type].radius;
      this.unitsNear(a.x, a.z, 1.2, (b) => {
        if (b.id <= a.id || b.hp <= 0 || isNaval(a) !== isNaval(b)) return;
        const rb = UNITS[b.type].radius;
        let dx = b.x - a.x, dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        const min = (ra + rb) * 0.85;
        if (d >= min) return;
        if (d < 1e-4) { dx = Math.sin(a.id); dz = Math.cos(a.id); d = 1; }
        const nx = dx / d, nz = dz / d;
        const aw = a.anim === 'w', bw = b.anim === 'w';
        if (aw !== bw) {
          // one walking into one standing: the walker keeps going and the other steps aside,
          // off the walker's line (pushing it straight ahead would bulldoze both at half speed)
          const w = aw ? a : b, o = aw ? b : a, s = aw ? 1 : -1; // s: direction from w to o is s*(nx,nz)
          const hx = Math.sin(w.angle), hz = Math.cos(w.angle);
          let px = s * nx, pz = s * nz;
          const ahead = px * hx + pz * hz;
          if (ahead > 0) {
            const side = px * hz - pz * hx >= 0 ? 1 : -1; // which side of the line it is on
            px += hz * side * 1.5; pz += -hx * side * 1.5;
            const l = Math.hypot(px, pz); px /= l; pz /= l;
          }
          // a villager working at its reserved spot holds its ground; idle units make way
          const k = (min - d) * (o.anim === 'i' ? 0.6 : o.vanchor ? 0.03 : 0.15);
          this.tryMove(o, o.x + px * k, o.z + pz * k);
          return;
        }
        // villagers about their work slip past one another instead of jamming at drop sites
        const soft = a.type === 'villager' && b.type === 'villager' && (aw || bw);
        const push = (min - d) * (soft ? 0.12 : 0.5);
        const wa = a.anim === 'i' || aw ? 1 : a.vanchor ? 0.03 : 0.15;
        const wb = b.anim === 'i' || bw ? 1 : b.vanchor ? 0.03 : 0.15;
        const tot = wa + wb;
        this.tryMove(a, a.x - nx * push * (wa / tot) * 2, a.z - nz * push * (wa / tot) * 2);
        this.tryMove(b, b.x + nx * push * (wb / tot) * 2, b.z + nz * push * (wb / tot) * 2);
      });
    }
  }

  checkVictory() {
    const has = new Array(this.players.length).fill(false);
    for (const e of this.ents.values()) if (e.owner >= 0 && !isAnimal(e)) has[e.owner] = true;
    for (const p of this.players) {
      if (p.alive && (!has[p.id] || p.resigned)) {
        p.alive = false;
        this.events.push({ e: 'defeat', p: p.id });
      }
    }
    const alive = this.players.filter((p) => p.alive);
    if (alive.length <= 1 && this.players.length > 1) {
      this.over = true;
      this.winner = alive.length ? alive[0].id : -1;
    }
  }

  // ---------- networking ----------
  workKind(o) {
    if (o.farm) return 'farm';
    if (o.hunt) return 'meat';
    if (o.res === 'food' && !o.farm && o.target && RESOURCES[this.ents.get(o.target)?.type]?.water) return 'fish';
    if (o.res === 'food') return 'berry';
    return o.res;
  }

  encode(e) {
    if (e.kind === 'unit') {
      const o = { i: e.id, t: e.type, o: e.owner, x: r2(e.x), z: r2(e.z), h: Math.ceil(e.hp), a: r2(e.angle), s: e.anim, c: e.carryAmt >= 1 ? e.carry : '', n: Math.floor(e.carryAmt) };
      if (e.anim === 'g' && e.order.type === 'gather') o.w = this.workKind(e.order); // for gathering sounds
      if (e.wp && e.wp.length && e.order.type === 'move') o.q = [[r2(e.order.x), r2(e.order.z)], ...e.wp.map((w) => [r2(w[0]), r2(w[1])])]; // flags
      if (e.order.type === 'explore') o.ex = 1;
      if (e.faith !== undefined && e.faith < 1) o.fa = Math.floor(e.faith * 100); // monk resting
      if (e.garrison?.length) o.g = e.garrison.length; // infantry riding in a ram
      if (e.stance) o.st = e.stance;
      return o;
    }
    if (e.kind === 'building') {
      const total = e.queue.length ? (e.queue[0].kind === 'unit' ? UNITS[e.queue[0].type].time : TECHS[e.queue[0].type].time) : 1;
      return {
        i: e.id, t: e.type, o: e.owner, x: e.x, z: e.z, h: Math.ceil(e.hp), b: Math.floor(e.built * 100),
        q: e.queue.map((q) => q.type), p: Math.floor((e.prog / total) * 100), hs: e.housed ? 1 : 0,
        r: e.rally ? [r2(e.rally.x), r2(e.rally.z)] : 0, f: Math.ceil(e.food), g: e.garrison.length, dd: e.dead ? 1 : 0,
      };
    }
    if (e.type === 'carcass') return { i: e.id, t: e.type, o: -1, x: e.x, z: e.z, m: Math.ceil(e.amount), an: e.an, a: r2(e.angle) };
    return { i: e.id, t: e.type, o: -1, x: e.x, z: e.z, m: Math.ceil(e.amount) };
  }

  snapshot() {
    const ents = [];
    for (const e of this.ents.values()) {
      if (e.kind === 'resource') {
        if (!e.dirty) continue;
        e.dirty = false;
      }
      const o = this.encode(e);
      const s = JSON.stringify(o);
      if (this.lastSig.get(e.id) === s) continue;
      this.lastSig.set(e.id, s);
      ents.push(o);
    }
    const snap = {
      tick: this.tickN,
      players: this.players.map((p) => ({
        n: p.name, c: p.color, r: [p.res.food, p.res.wood, p.res.gold, p.res.stone].map(Math.floor),
        p: p.pop, m: p.cap, fq: p.farmQueue, a: p.age, al: p.alive, bl: p.bell ? 1 : 0, te: [...p.techs], rs: [...p.researching], st: p.stats, sc: this.score(p), pr: [p.prices.food, p.prices.wood, p.prices.stone],
      })),
      ents, rm: this.removed, gi: this.garrisoned, ev: this.events, over: this.over, winner: this.winner,
    };
    this.removed = [];
    this.garrisoned = [];
    this.events = [];
    return snap;
  }
}
