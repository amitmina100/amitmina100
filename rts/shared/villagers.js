// Villager behaviour engine: who works where, where they stand, how they get there and where they
// unload. Pure simulation code (no rendering), driven by Sim once per tick.
//
//   Interaction slots   Every work target (tree, mine tile, berry bush, carcass, fish, farm,
//                       foundation, damaged building) has a fixed set of standing spots around it.
//                       A worker reserves one before walking off, and nobody else may take it, or
//                       stand within a body width of it. Reservations are checked lazily: a slot
//                       counts as held only while its holder still exists and still points at it,
//                       so death, garrisoning, a new order or a depleted target free it at once.
//                       Slots are re-validated whenever the tile grid changes (a building placed,
//                       a tree felled), and their holders move to another slot.
//   Allocation          A new target is chosen by navigation distance from the worker, distance on
//                       to the drop site (both real path distances, from distance fields), how
//                       many workers already hold or are walking to it, free slots, and what is
//                       left in it. A worker keeps its target unless another is clearly better.
//   Occupations         Lumberjack, miner, forager, farmer, shepherd, hunter, fisherman, builder
//                       and repairer are state machines (seek, go, work, carry, wait). When a
//                       target runs out the worker finds another of the same kind; it never picks
//                       a new trade by itself unless the player turns on auto jobs.
//   Drop-off            Every drop site has several deposit points round its edge; a carrier picks
//                       the one with the lowest estimated time (travel plus the queue already
//                       heading there) and afterwards returns to its own slot.
//   Movement            Arrival easing, local avoidance with a keep-right rule, sidestepping when
//                       blocked, a congestion-aware re-route, then a new slot or target. Paths are
//                       planned once per goal and only re-planned when progress stalls.
import { UNITS, BUILDINGS, RESOURCES, DT, BUILD_RATE } from './defs.js';

const SQRT2 = Math.SQRT2;
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2]];
const ARRIVE = 0.14;          // close enough to a slot to start work
const STUCK_WINDOW = 20;      // ticks between progress checks
const SWITCH_MARGIN = 4;      // seconds a new target must save before a worker abandons its own
const WAIT_LIMIT = 8 / DT;    // ticks a worker waits for a slot before trying elsewhere
const isNaval = (u) => !!UNITS[u.type]?.naval;
const isAnimalEnt = (e) => e && e.kind === 'unit' && !!UNITS[e.type]?.animal;
const SLOT_ORDERS = new Set(['gather', 'build', 'repair']);

// What kind of target this is, for "find another one of the same kind".
export function kindOf(t) {
  if (!t) return '';
  if (t.kind === 'building') return BUILDINGS[t.type].farm ? 'farm' : 'building';
  return t.type;
}

// The trade a unit is plying, from its order.
export function occupationOf(s, u) {
  const o = u.order;
  if (isNaval(u)) return o.type === 'gather' ? 'fisherman' : '';
  if (u.type !== 'villager') return '';
  if (o.type === 'build') return 'builder';
  if (o.type === 'repair') return 'repairer';
  if (o.type === 'hunt') { const t = s.ents.get(o.target); return t && t.type === 'sheep' ? 'shepherd' : 'hunter'; }
  if (o.type !== 'gather') return '';
  if (o.farm) return 'farmer';
  if (o.hunt) return o.herd ? 'shepherd' : 'hunter';
  if (o.res === 'wood') return 'lumberjack';
  if (o.res === 'gold' || o.res === 'stone') return 'miner';
  if (o.res === 'food') return 'forager';
  return '';
}

export class VillagerEngine {
  constructor(sim) {
    this.s = sim;
    const n = sim.size * sim.size;
    this.boards = new Map();   // board key -> { t, naval, ver, slots: [{ x, z, i, ok, holder, blockedUntil }] }
    this.posIdx = new Map();   // tile index -> Set of held slots whose spot lies on that tile
    this.dropFields = new Map();
    this.dropUse = new Map();  // deposit point key -> carriers heading there (rebuilt every tick)
    this.dens = new Uint8Array(n); // standing units per tile (rebuilt when a re-route needs it)
    this.densTick = -1;
    // scratch for distance fields
    this.cost = new Float32Array(n);
    this.stamp = new Uint32Array(n);
    this.done = new Uint32Array(n);
    this.heap = new Int32Array(n * 4);
    this.gen = 0;
    this.stats = { claims: 0, releases: 0, switches: 0, replacements: 0, sidesteps: 0, reroutes: 0, reslots: 0, giveups: 0, deposits: 0 };
  }

  // ------------------------------------------------------------------ per tick
  beginTick() {
    const s = this.s;
    this.dropUse.clear();
    for (const u of s.units) {
      if (u.vs && !this.wantsSlot(u)) this.release(u);
      if (!SLOT_ORDERS.has(u.order.type)) {
        if (u.vstate) { u.vstate = u.order.type === 'idle' ? 'idle' : u.order.type; u.vanchor = false; }
        if (u.occ && u.order.type === 'idle') u.occ = '';
      }
      if (u.vd && !(u.order.type === 'gather' && u.order.phase === 'return')) u.vd = null;
      if (u.vd) this.dropUse.set(u.vd.key, (this.dropUse.get(u.vd.key) || 0) + 1);
    }
  }

  wantsSlot(u) {
    const o = u.order;
    return SLOT_ORDERS.has(o.type) && u.vs && o.target === u.vs.t;
  }

  // ------------------------------------------------------------------ slots
  boardKey(t, naval) { return t.id * 2 + (naval ? 1 : 0); }

  board(t, naval) {
    const s = this.s;
    const key = this.boardKey(t, naval);
    let b = this.boards.get(key);
    if (!b) {
      b = { key, t: t.id, naval, ver: -1, slots: this.makeSlots(t, naval) };
      this.boards.set(key, b);
    }
    if (b.ver !== s.gridVer) this.revalidate(b, t);
    return b;
  }

  // Standing spots round a target, in a fixed order (so the same game always picks the same ones).
  makeSlots(t, naval) {
    const out = [];
    const add = (x, z) => out.push({ x, z, i: out.length, ok: true, holder: 0, blockedUntil: 0 });
    if (t.kind === 'building' && BUILDINGS[t.type].farm) {
      add(t.x, t.z + 0.15); // one farmer, in the middle of the field
      return out;
    }
    if (t.kind === 'building') {
      // round the footprint: along each side every 0.75 tiles, plus the four corners
      const off = naval ? 0.62 : 0.42, step = naval ? 1.05 : 0.75;
      const x0 = t.tx, z0 = t.tz, x1 = t.tx + t.size, z1 = t.tz + t.size;
      const k = Math.max(1, Math.floor(t.size / step));
      for (let j = 0; j < k; j++) {
        const f = (j + 0.5) / k;
        add(x0 + f * t.size, z0 - off); add(x0 + f * t.size, z1 + off);
        add(x0 - off, z0 + f * t.size); add(x1 + off, z0 + f * t.size);
      }
      const c = off * 0.8;
      add(x0 - c, z0 - c); add(x1 + c, z0 - c); add(x0 - c, z1 + c); add(x1 + c, z1 + c);
      return out;
    }
    const cx = t.kind === 'resource' && t.type !== 'carcass' ? t.tx + 0.5 : t.x;
    const cz = t.kind === 'resource' && t.type !== 'carcass' ? t.tz + 0.5 : t.z;
    if (naval) {
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; add(cx + Math.cos(a) * 1.25, cz + Math.sin(a) * 1.25); }
      return out;
    }
    if (t.type === 'carcass' || isAnimalEnt(t)) {
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + 0.3; add(cx + Math.cos(a) * 0.66, cz + Math.sin(a) * 0.66); }
      return out;
    }
    // a tile resource: the eight neighbouring tiles, just off the edge
    for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [1, -1], [-1, -1], [-1, 1]]) {
      const r = dx && dz ? 0.8 : 0.84;
      add(cx + dx * r, cz + dz * r);
    }
    return out;
  }

  slotOkAt(x, z, naval, owner) {
    const s = this.s;
    if (x < 0.3 || z < 0.3 || x > s.size - 0.3 || z > s.size - 0.3) return false;
    const tx = Math.floor(x), tz = Math.floor(z);
    return naval ? s.waterTile(tx, tz) : s.passFor(owner, tx, tz);
  }

  revalidate(b, t) {
    const s = this.s;
    b.ver = s.gridVer;
    const owner = t.kind === 'building' ? t.owner : -1;
    for (const sl of b.slots) {
      // own gates count as open for their owner's builders; resources are open to all
      sl.ok = this.slotOkAt(sl.x, sl.z, b.naval, owner);
      if (!sl.ok && sl.holder) {
        const h = s.ents.get(sl.holder);
        this.unhold(sl);
        if (h && h.vs && h.vs.key === b.key) { h.vs = null; this.stats.reslots++; }
      }
    }
  }

  // Is slot `sl` of board `b` really held? Clears stale holders on the way.
  held(b, sl) {
    if (!sl.holder) return false;
    const h = this.s.ents.get(sl.holder);
    if (h && h.hp > 0 && h.vs && h.vs.key === b.key && h.vs.i === sl.i) return true;
    this.unhold(sl);
    return false;
  }

  unhold(sl) {
    const set = this.posIdx.get(sl.tile);
    if (set) { set.delete(sl); if (!set.size) this.posIdx.delete(sl.tile); }
    sl.holder = 0;
  }

  // Would a body standing at (x, z) overlap another reserved spot (on any target)?
  crowded(x, z, r, self) {
    const s = this.s, S = s.size;
    const tx = Math.floor(x), tz = Math.floor(z);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const set = this.posIdx.get((tz + dz) * S + tx + dx);
        if (!set) continue;
        for (const o of set) {
          if (o.holder === self) continue;
          const h = s.ents.get(o.holder);
          if (!h || !h.vs || h.vs.i !== o.i) continue;
          if (Math.hypot(o.x - x, o.z - z) < (r + o.r) * 0.85) return true; // as much overlap as separation allows
        }
      }
    return false;
  }

  // Free slots on t that u can reach, best first (nearest, and on the drop site's side).
  freeSlots(u, t) {
    const s = this.s, naval = isNaval(u);
    const b = this.board(t, naval);
    const pf = s.pfOf(u);
    const home = pf.region(Math.floor(u.x), Math.floor(u.z));
    const r = UNITS[u.type].radius;
    const out = [];
    for (const sl of b.slots) {
      if (!sl.ok || sl.blockedUntil > s.tickN) continue;
      if (this.held(b, sl) && sl.holder !== u.id) continue;
      if (home > 0 && pf.region(Math.floor(sl.x), Math.floor(sl.z)) !== home) continue;
      if (this.crowded(sl.x, sl.z, r, u.id)) continue;
      out.push(sl);
    }
    return { b, out };
  }

  holds(u, t) {
    if (!u.vs || !t || u.vs.t !== t.id) return false;
    const b = this.boards.get(u.vs.key);
    if (!b) return false;
    if (b.ver !== this.s.gridVer) this.revalidate(b, t);
    if (!u.vs) return false; // the map changed under its slot
    const sl = b.slots[u.vs.i];
    return !!sl && sl.ok && sl.holder === u.id;
  }

  reserve(u, b, sl) {
    this.release(u);
    const S = this.s.size;
    sl.holder = u.id;
    sl.r = UNITS[u.type].radius;
    sl.tile = Math.floor(sl.z) * S + Math.floor(sl.x);
    let set = this.posIdx.get(sl.tile);
    if (!set) this.posIdx.set(sl.tile, (set = new Set()));
    set.add(sl);
    u.vs = { key: b.key, t: b.t, i: sl.i, x: sl.x, z: sl.z };
    u.vgoal = null; u.vstuck = 0;
    this.stats.claims++;
  }

  release(u) {
    if (!u.vs) return;
    const b = this.boards.get(u.vs.key);
    const sl = b && b.slots[u.vs.i];
    if (sl && sl.holder === u.id) this.unhold(sl);
    u.vs = null;
    this.stats.releases++;
  }

  // Take the best free slot on t. Returns false when every reachable slot is taken.
  claim(u, t, res) {
    const { b, out } = this.freeSlots(u, t);
    if (!out.length) return false;
    const drop = res && this.dropField(u, res);
    const S = this.s.size;
    let best = null, bs = Infinity;
    for (const sl of out) {
      let sc = Math.hypot(sl.x - u.x, sl.z - u.z);
      if (drop) { const d = drop[Math.floor(sl.z) * S + Math.floor(sl.x)]; if (d < 1e8) sc += d * 0.6; }
      if (sc < bs) { bs = sc; best = sl; }
    }
    this.reserve(u, b, best);
    return true;
  }

  // Drop a target completely (it was removed from the map).
  forgetTarget(id) {
    for (const naval of [false, true]) {
      const b = this.boards.get(id * 2 + (naval ? 1 : 0));
      if (!b) continue;
      for (const sl of b.slots) if (sl.holder) this.unhold(sl);
      this.boards.delete(b.key);
    }
  }

  // ------------------------------------------------------------------ distance fields
  // Dijkstra over the walkable tiles from one or more sources, cut off at maxCost.
  // Returns a Float32Array of costs (1e9 for unreached) shared with the next call unless copied.
  field(pass, sources, maxCost, out) {
    const s = this.s, S = s.size;
    const gen = ++this.gen;
    const cost = out || this.cost, stamp = this.stamp, done = this.done, heap = this.heap;
    if (out) out.fill(1e9);
    let hs = 0;
    const push = (i) => {
      let k = hs++; heap[k] = i;
      while (k > 0) { const p = (k - 1) >> 1; if (cost[heap[p]] <= cost[heap[k]]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; }
    };
    const pop = () => {
      const top = heap[0]; heap[0] = heap[--hs]; let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1; let m = k;
        if (l < hs && cost[heap[l]] < cost[heap[m]]) m = l;
        if (r < hs && cost[heap[r]] < cost[heap[m]]) m = r;
        if (m === k) break;
        const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m;
      }
      return top;
    };
    for (const [i, c0] of sources) {
      if (stamp[i] === gen && cost[i] <= c0) continue;
      stamp[i] = gen; cost[i] = c0; push(i);
    }
    while (hs > 0) {
      const cur = pop();
      if (done[cur] === gen) continue;
      done[cur] = gen;
      const c = cost[cur];
      if (c > maxCost) break;
      const cx = cur % S, cz = (cur / S) | 0;
      for (let d = 0; d < 8; d++) {
        const [dx, dz, w] = DIRS[d];
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
        const ni = nz * S + nx;
        if (!pass[ni]) continue;
        if (dx && dz && (!pass[cz * S + nx] || !pass[nz * S + cx])) continue;
        if (done[ni] === gen) continue;
        const nc = c + w;
        if (stamp[ni] !== gen || nc < cost[ni]) { stamp[ni] = gen; cost[ni] = nc; push(ni); }
      }
    }
    return { gen, cost };
  }

  // Path distance from u to every tile within maxCost (valid until the next field() call).
  // Beyond the cut-off (24 tiles) it estimates: straight-line distance plus 35%.
  navFrom(u, maxCost) {
    const s = this.s;
    maxCost = Math.min(24, maxCost);
    const i = Math.floor(u.z) * s.size + Math.floor(u.x);
    const f = this.field(this.passGrid(u), [[i, 0]], maxCost);
    const gen = f.gen, ux = u.x, uz = u.z;
    return (x, z) => {
      const j = Math.floor(z) * s.size + Math.floor(x);
      if (this.stamp[j] === gen && this.done[j] === gen) return this.cost[j];
      const e = Math.hypot(x - ux, z - uz);
      return e > maxCost - 3 ? e * 1.35 : Infinity;
    };
  }

  // Walkable tiles for u (its owner's gates open), as an array; rebuilt when the map changes.
  passGrid(u) {
    const s = this.s, naval = isNaval(u);
    const key = naval ? 'w' : u.owner;
    this.passGrids ||= new Map();
    let g = this.passGrids.get(key);
    if (g && g.ver === s.gridVer) return g.a;
    if (!g) { g = { a: new Uint8Array(s.size * s.size) }; this.passGrids.set(key, g); }
    const S = s.size;
    for (let z = 0; z < S; z++)
      for (let x = 0; x < S; x++) g.a[z * S + x] = (naval ? s.waterTile(x, z) : s.passFor(u.owner, x, z)) ? 1 : 0;
    g.ver = s.gridVer;
    return g.a;
  }

  // Path distance from every tile to the nearest deposit point of u's owner that takes `res`.
  // Cached per player and resource, refreshed at most once a second after the map changes.
  dropField(u, res) {
    const s = this.s, naval = isNaval(u);
    const key = `${u.owner}:${res}:${naval ? 1 : 0}`;
    let f = this.dropFields.get(key);
    if (f && f.checked === s.tickN) return f.cost;
    if (f) f.checked = s.tickN;
    const sites = this.dropSites(u.owner, res, naval);
    const sig = sites.map((b) => b.id).join(',');
    if (f && f.sig === sig && (f.ver === s.gridVer || s.tickN - f.tick < 20)) return f.cost;
    if (!f) { f = { cost: new Float32Array(s.size * s.size) }; this.dropFields.set(key, f); }
    const srcs = [];
    for (const b of sites) {
      for (const sl of this.board(b, naval).slots) if (sl.ok) srcs.push([Math.floor(sl.z) * s.size + Math.floor(sl.x), 0]);
    }
    f.cost.fill(1e9);
    if (srcs.length) {
      const r = this.field(this.passGrid(u), srcs, 120);
      // copy out of the scratch buffer
      for (let i = 0; i < f.cost.length; i++) if (this.stamp[i] === r.gen) f.cost[i] = this.cost[i];
    }
    f.sig = sig; f.ver = s.gridVer; f.tick = s.tickN; f.checked = s.tickN;
    return f.cost;
  }

  dropSites(owner, res, naval) {
    const out = [];
    for (const b of this.s.buildings) {
      if (b.owner !== owner || b.built < 1 || b.hp <= 0) continue;
      const d = BUILDINGS[b.type];
      if (!d.drop || !d.drop.includes(res) || !!d.dock !== naval) continue;
      out.push(b);
    }
    return out;
  }

  // ------------------------------------------------------------------ allocation
  // Can u work t (still there, still the right thing)?
  workable(u, t, o) {
    if (!t) return false;
    if (t.kind === 'resource') return t.amount > 0 && !!RESOURCES[t.type].water === isNaval(u) && (o.hunt ? t.type === 'carcass' : RESOURCES[t.type].res === o.res);
    if (t.kind === 'building') return BUILDINGS[t.type].farm && t.hp > 0 && t.food > 0 && t.owner === u.owner && t.built >= 1;
    return false;
  }

  // Score of working target t from u's position, in seconds per trip; lower is better.
  // nav: path-distance lookup from u; drop: drop field; mine: u already holds a slot here.
  score(u, t, nav, drop, speed, mine) {
    const s = this.s, naval = isNaval(u);
    const b = this.board(t, naval);
    let free = 0, holders = 0, bestSlot = null, bestD = Infinity;
    const r = UNITS[u.type].radius;
    for (const sl of b.slots) {
      if (!sl.ok) continue;
      const h = this.held(b, sl);
      if (h) { if (sl.holder === u.id) { bestSlot = sl; bestD = 0; } else { holders++; continue; } }
      if (sl.blockedUntil > s.tickN || this.crowded(sl.x, sl.z, r, u.id)) continue;
      free++;
      const d = mine ? 0 : nav(sl.x, sl.z);
      if (d < bestD) { bestD = d; bestSlot = sl; }
    }
    if (!bestSlot || bestD === Infinity) return null;
    const S = s.size;
    const dd = drop ? drop[Math.floor(bestSlot.z) * S + Math.floor(bestSlot.x)] : 1e9;
    const dropT = dd < 1e8 ? dd / speed : 40;
    const cap = s.carryCap(u);
    let sc = bestD / speed + dropT * 2.4 + holders * 3;
    if (t.kind === 'resource' && t.type === 'tree' && holders >= 2) sc += (holders - 1) * 8; // two to a tree
    const amount = t.kind === 'resource' ? t.amount : t.food;
    if (amount / (holders + 1) < cap) sc += 6; // nearly gone, others will take what is left
    if (free <= 1 && !mine) sc += 1.5;
    return { t, sc: sc + t.id * 1e-7, slot: bestSlot };
  }

  // The best target of the same kind as `like` near (ax, az), excluding `skip`.
  pick(u, like, ax, az, radius, o, current) {
    const s = this.s, naval = isNaval(u);
    const speed = s.speed(u);
    const nav = this.navFrom(u, Math.hypot(ax - u.x, az - u.z) + radius + 10);
    const drop = this.dropField(u, o.res);
    const skip = o.skip || [];
    let best = null;
    this.lastFull = null;
    let fd = Infinity;
    const consider = (t) => {
      if (skip.includes(t.id) || !this.workable(u, t, o)) return;
      const dd = Math.hypot(t.x - ax, t.z - az);
      if (dd > radius) return;
      const sc = this.score(u, t, nav, drop, speed, current && t.id === current.id);
      if (sc && (!best || sc.sc < best.sc)) best = sc;
      if (!sc && dd < fd) { fd = dd; this.lastFull = t; } // all its slots taken
    };
    if (like === 'farm') {
      for (const b of s.buildings) if (b.owner === u.owner && BUILDINGS[b.type].farm) consider(b);
    } else {
      for (const r of s.resources.values()) if (r.type === like && !!RESOURCES[r.type].water === naval) consider(r);
    }
    return best;
  }

  // A replacement for a target that ran out: another of the same kind, a little further each try.
  replace(u, o) {
    const s = this.s;
    const like = o.like || (o.farm ? 'farm' : o.hunt ? 'carcass' : '');
    const ax = o.lx ?? u.x, az = o.lz ?? u.z;
    this.stats.replacements++;
    if (like === 'carcass') {
      const c = this.pick(u, 'carcass', ax, az, 9, o);
      if (c) return c;
      // the next of our sheep (shepherds) or the next deer (hunters)
      let prey = null, bd = o.herd ? 14 : 12;
      for (const a of s.units) {
        if (a.hp <= 0 || !isAnimalEnt(a)) continue;
        const ok = o.herd ? a.type === 'sheep' && a.owner === u.owner : a.type === 'deer';
        if (!ok) continue;
        const d = Math.hypot(a.x - ax, a.z - az);
        if (d < bd) { bd = d; prey = a; }
      }
      return prey ? { prey } : null;
    }
    const kinds = like ? [like] : this.kindsFor(o.res, isNaval(u));
    let full = null;
    for (const radius of like === 'farm' ? [14, 22] : like === 'berry' ? [10] : [12, 26]) {
      let best = null;
      for (const k of kinds) {
        const c = this.pick(u, k, ax, az, radius, o);
        if (c && (!best || c.sc < best.sc)) best = c;
        if (!full) full = this.lastFull;
      }
      if (best) return best;
    }
    // everything of this kind nearby is fully manned: queue at the nearest rather than give up
    return full ? { queue: full } : null;
  }

  kindsFor(res, naval) {
    if (naval) return ['fish'];
    if (res === 'food') return ['berry'];
    if (res === 'wood') return ['tree'];
    return [res];
  }

  // ------------------------------------------------------------------ gathering
  gather(u) {
    const s = this.s, o = u.order;
    o.skip ||= [];
    u.occ = occupationOf(s, u);
    if (o.phase === 'return') { this.deliver(u); return; }
    let t = s.ents.get(o.target);
    if (t && !o.like && this.workable(u, t, o)) o.like = kindOf(t);
    if (t && t.type === 'carcass' && o.herd === undefined) o.herd = t.an === 'sheep';
    if (!this.workable(u, t, o)) {
      const r = this.replace(u, o);
      if (r && r.prey) {
        // shepherds and hunters: on to the next animal, keeping what they carry
        const keep = u.carryAmt, kc = u.carry;
        this.release(u);
        u.order = { type: 'hunt', target: r.prey.id };
        u.carryAmt = keep; u.carry = kc;
        return;
      }
      if (!r) {
        if (u.carryAmt > 0) { o.phase = 'return'; o.idleAfter = true; this.deliver(u); return; }
        this.noWork(u);
        return;
      }
      if (r.queue) {
        this.release(u);
        o.target = r.queue.id; o.farm = r.queue.kind === 'building';
        u.vwait = 0;
        if (u.carryAmt > 0) { this.startDeliver(u); return; }
        this.waitNear(u, r.queue);
        return;
      }
      this.retarget(u, o, r);
      t = r.t;
    }
    if (u.carryAmt > 0 && u.carry !== o.res) u.carryAmt = 0;
    if (u.carryAmt >= s.carryCap(u)) { this.startDeliver(u); return; }

    if (!this.holds(u, t)) {
      if (!this.claim(u, t, o.res)) {
        // all taken: spread out to another target of the same kind nearby (a queued worker
        // keeps trying its own target's slots every tick, and looks elsewhere every 2 seconds)
        const look = u.vstate !== 'wait' || (this.s.tickN + u.id) % 40 === 0;
        const alt = look && this.pick(u, o.like || kindOf(t), t.x, t.z, 7, o);
        if (alt) { this.retarget(u, o, alt); t = alt.t; }
        else { this.waitNear(u, t); return; }
      }
    }
    u.vwait = 0;
    if (!this.goTo(u, u.vs.x, u.vs.z, t)) return;
    this.work(u, t);
  }

  retarget(u, o, c) {
    this.release(u);
    o.target = c.t.id;
    o.farm = c.t.kind === 'building';
    if (c.slot && !this.held(this.board(c.t, isNaval(u)), c.slot)) this.reserve(u, this.board(c.t, isNaval(u)), c.slot);
    u.path = null; u.stuck = 0;
    this.stats.switches++;
  }

  // At the slot: gather (same rates as before).
  work(u, t) {
    const s = this.s, o = u.order;
    u.path = null; u.stuck = 0; u.anim = 'g'; u.vstate = 'work'; u.vanchor = true;
    u.angle = Math.atan2(t.x - u.x, t.z - u.z);
    u.carry = o.res;
    let amt = s.gatherRate(u, o.res, o.farm, t.type === 'carcass' ? (t.an === 'sheep' ? 'sheep' : 'hunt') : false) * DT;
    if (t.type === 'carcass') { t.lastG = s.tickN; o.hunt = true; }
    if (t.kind === 'resource') {
      amt = Math.min(amt, t.amount);
      t.amount -= amt; t.dirty = true;
      if (t.amount <= 0.001) s.removeEntity(t);
    } else {
      amt = Math.min(amt, t.food);
      t.food -= amt; t.farmer = u.id; t.farmerTick = s.tickN;
      if (t.food <= 0.001) s.farmExhausted(t, u);
    }
    u.carryAmt += amt;
    o.lx = t.x; o.lz = t.z;
  }

  // No free slot anywhere near: queue just outside the target and try again shortly.
  waitNear(u, t) {
    const s = this.s, o = u.order;
    u.vstate = 'wait';
    u.vwait = (u.vwait || 0) + 1;
    const d = s.distToEnt(u.x, u.z, t);
    if (d > 1.6) {
      const a = u.id * 2.399963;
      const [wx, wz] = s.nearestFree(t.x + Math.cos(a) * 1.9, t.z + Math.sin(a) * 1.9, 4, s.tileOk(u));
      this.goTo(u, wx, wz, null, true);
    } else u.anim = 'i';
    if (u.vwait > WAIT_LIMIT) {
      // waited a while: take a free spot further afield if there is one, else keep queueing here
      u.vwait = 0;
      const alt = this.pick(u, o.like || kindOf(t), t.x, t.z, 26, o);
      if (alt) this.retarget(u, o, alt);
    }
  }

  noWork(u) {
    const s = this.s, p = s.players[u.owner];
    this.release(u);
    if (p && p.autoJobs && u.type === 'villager') {
      // auto jobs: take up whatever the stockpile is shortest of, among what is close by
      const order = ['food', 'wood', 'gold', 'stone'].sort((a, b) => p.res[a] - p.res[b]);
      for (const res of order) {
        const o2 = { type: 'gather', res, skip: [], lx: u.x, lz: u.z };
        const kinds = res === 'food' ? ['farm', 'berry'] : this.kindsFor(res, false);
        for (const k of kinds) {
          const c = this.pick(u, k, u.x, u.z, 16, o2);
          if (c) { u.order = { ...o2, target: c.t.id, farm: k === 'farm', like: k }; this.reserve(u, this.board(c.t, false), c.slot); return; }
        }
      }
    }
    u.order = { type: 'idle' }; u.vstate = 'idle'; u.anim = 'i';
  }

  // ------------------------------------------------------------------ drop-off
  startDeliver(u) {
    const o = u.order;
    o.phase = 'return'; u.path = null; u.stuck = 0; u.vgoal = null; u.vd = null;
    this.deliver(u);
  }

  // Deposit points of every drop site, scored by estimated time: travel, plus the carriers
  // already heading to that point and to that building.
  chooseDeposit(u) {
    const s = this.s, o = u.order, naval = isNaval(u);
    const speed = s.speed(u);
    const pref = o.drop && s.ents.get(o.drop);
    const sites = pref && pref.hp > 0 && pref.built >= 1 ? [pref] : this.dropSites(u.owner, u.carry, naval);
    if (!sites.length) return null;
    // travel estimate: straight line, plus the detour the drop field shows from where u stands
    const field = this.dropField(u, u.carry);
    const here = field[Math.floor(u.z) * s.size + Math.floor(u.x)];
    let straight = Infinity;
    for (const b of sites) straight = Math.min(straight, s.distToEnt(u.x, u.z, b));
    const detour = here < 1e8 ? Math.max(0, here - straight) : 0;
    const pf = s.pfOf(u);
    const home = pf.region(Math.floor(u.x), Math.floor(u.z));
    let best = null, bs = Infinity;
    for (const b of sites) {
      const bd = this.board(b, naval);
      let siteLoad = 0;
      for (const sl of bd.slots) siteLoad += this.dropUse.get(`${bd.key}:${sl.i}`) || 0;
      for (const sl of bd.slots) {
        if (!sl.ok) continue;
        if (home > 0 && pf.region(Math.floor(sl.x), Math.floor(sl.z)) !== home) continue;
        const d = Math.hypot(sl.x - u.x, sl.z - u.z) + detour;
        const key = `${bd.key}:${sl.i}`;
        const mine = u.vd && u.vd.key === key ? 1 : 0;
        const q = (this.dropUse.get(key) || 0) - mine;
        const sc = d / speed + q * 1.6 + siteLoad * 0.05 + (sl.blockedUntil > s.tickN ? 5 : 0) + sl.i * 1e-4;
        if (sc < bs) { bs = sc; best = { key, bk: bd.key, b: b.id, i: sl.i, x: sl.x, z: sl.z, sc }; }
      }
    }
    return best;
  }

  deliver(u) {
    const s = this.s, o = u.order;
    u.vstate = 'carry'; u.vanchor = false;
    let ds = u.vd && s.ents.get(u.vd.b);
    const gone = !ds || ds.hp <= 0 || ds.built < 1;
    // (re)choose; while still far away, look again every three seconds as the queues change
    if (gone || (s.tickN - u.vd.at > 60 && Math.hypot(u.vd.x - u.x, u.vd.z - u.z) > 4)) {
      const c = this.chooseDeposit(u);
      if (!c) { u.vd = null; u.anim = 'i'; u.vstate = 'wait'; return; }
      if (gone || c.key === u.vd.key || c.sc < u.vd.sc - 1.5) { u.vd = c; u.vgoal = null; }
      u.vd.at = s.tickN;
      ds = s.ents.get(u.vd.b);
    }
    const reach = UNITS[u.type].radius + 0.45;
    const there = Math.hypot(u.vd.x - u.x, u.vd.z - u.z) < 0.3 || s.distToEnt(u.x, u.z, ds) <= reach;
    if (!there) {
      const arrived = this.goTo(u, u.vd.x, u.vd.z, null, false, () => {
        // can't get through to this point: mark it busy for a while and pick another
        const sl = this.boards.get(u.vd.bk)?.slots[u.vd.i];
        if (sl) sl.blockedUntil = s.tickN + 100;
        u.vd = null;
      });
      if (!u.vd) return;
      if (!arrived && s.distToEnt(u.x, u.z, ds) > reach) return;
    }
    // unload
    const p = s.players[u.owner];
    p.res[u.carry] += u.carryAmt;
    p.stats.gathered += u.carryAmt;
    s.events.push({ e: 'drop', i: u.id, r: u.carry });
    this.stats.deposits++;
    u.carryAmt = 0; u.path = null; u.stuck = 0; u.vgoal = null; u.vd = null;
    o.phase = null; o.drop = 0;
    if (o.idleAfter) { this.release(u); u.order = { type: 'idle' }; u.vstate = 'idle'; return; }
    // back to the old slot if it is still worth it, else somewhere clearly better
    const t = s.ents.get(o.target);
    if (t && this.workable(u, t, o) && this.holds(u, t) && (s.tickN + u.id) % 2 === 0) {
      const nav = this.navFrom(u, 30);
      const drop = this.dropField(u, o.res);
      const speed = s.speed(u);
      const cur = this.score(u, t, nav, drop, speed, false);
      const alt = this.pick(u, o.like || kindOf(t), t.x, t.z, 6, o, t);
      if (cur && alt && alt.t !== t && alt.sc + SWITCH_MARGIN < cur.sc) this.retarget(u, o, alt);
    }
  }

  // ------------------------------------------------------------------ building and repair
  build(u, repair) {
    const s = this.s, o = u.order;
    u.occ = repair ? 'repairer' : 'builder';
    const t = s.ents.get(o.target);
    const done = !t || t.hp <= 0 || (repair ? t.hp >= t.maxHp || t.built < 1 || t.owner !== u.owner : t.built >= 1);
    if (done) {
      this.release(u); u.vanchor = false;
      if (repair) this.afterRepair(u, t); else s.afterBuild(u, t);
      return;
    }
    if (!this.holds(u, t) && !this.claim(u, t, null)) {
      // ring full: help from any spot within reach, else wait by it
      const reach = UNITS.villager.radius + 0.45;
      if (!s.approach(u, t, reach)) { u.vstate = 'go'; if (u.stuck >= 6) { this.stats.giveups++; u.order = { type: 'idle' }; } return; }
    } else if (!this.goTo(u, u.vs.x, u.vs.z, t)) return;
    u.path = null; u.stuck = 0; u.anim = 'b'; u.vstate = 'work'; u.vanchor = true;
    u.angle = Math.atan2(t.x - u.x, t.z - u.z);
    const bd = BUILDINGS[t.type];
    // as in AoE2, n builders finish in 3/(n+2) of the time one would take
    if (t.bTick !== s.tickN) { t.bPrev = t.bCur || 1; t.bCur = 0; t.bTick = s.tickN; }
    t.bCur++;
    const n = Math.max(1, t.bPrev);
    const inc = ((DT * BUILD_RATE) / bd.time) * (n + 2) / (3 * n) * (s.hasTech(u.owner, 'treadmill_crane') ? 1.2 : 1);
    if (!repair) {
      t.built = Math.min(1, t.built + inc);
      t.hp = Math.min(t.maxHp, t.hp + t.maxHp * inc);
      if (t.built >= 1) { t.built = 1; s.events.push({ e: 'built', i: t.id }); }
      return;
    }
    // repair: half as fast as building, and half the building's cost for a full repair, paid as it goes
    const hp = Math.min(t.maxHp - t.hp, t.maxHp * inc * 0.5);
    const p = s.players[u.owner];
    t.repDebt ||= {};
    for (const k in bd.cost) t.repDebt[k] = (t.repDebt[k] || 0) + bd.cost[k] * 0.5 * hp / t.maxHp;
    for (const k in t.repDebt) {
      const whole = Math.floor(t.repDebt[k]);
      if (whole <= 0) continue;
      if (p.res[k] < whole) { t.repDebt[k] -= bd.cost[k] * 0.5 * hp / t.maxHp; u.anim = 'i'; u.vstate = 'wait'; return; }
      p.res[k] -= whole; t.repDebt[k] -= whole;
    }
    t.hp = Math.min(t.maxHp, t.hp + hp);
  }

  afterRepair(u, t) {
    const s = this.s;
    // the next damaged building close by, else stop
    let next = null, nd = 10;
    for (const b of s.buildings) {
      if (b.owner !== u.owner || b.built < 1 || b.hp <= 0 || b.hp >= b.maxHp || BUILDINGS[b.type].farm) continue;
      const d = Math.hypot(b.x - u.x, b.z - u.z);
      if (d < nd) { nd = d; next = b; }
    }
    u.order = next ? { type: 'repair', target: next.id } : { type: 'idle' };
    u.vstate = next ? 'go' : 'idle';
    if (t) t.repDebt = null;
  }

  // ------------------------------------------------------------------ movement
  // Walk to (x, z). Returns true on arrival. `t` (optional) is the target the slot belongs to:
  // when the walk keeps failing the slot is dropped (blocked for a while) so another can be taken.
  goTo(u, x, z, t, loose, onFail) {
    const s = this.s;
    const d = Math.hypot(x - u.x, z - u.z);
    if (d <= (loose ? 0.5 : ARRIVE)) { u.vgoal = null; u.vstuck = 0; return true; }
    u.anim = 'w'; u.vanchor = false;
    if (u.vstate !== 'carry' && u.vstate !== 'wait') u.vstate = 'go';
    // plan once per goal
    if (!u.vgoal || Math.hypot(u.vgoal[0] - x, u.vgoal[1] - z) > 0.05 || !u.path) {
      u.vgoal = [x, z]; u.vbest = d; u.vstuck = 0; u.vtry = 0; u.vprog = s.tickN;
      this.plan(u, x, z, false);
    }
    // temporary sidestep in progress
    if (u.vside && u.vside.until > s.tickN) {
      this.steer(u, u.vside.x, u.vside.z, s.speed(u), false);
    } else {
      u.vside = null;
      this.follow(u, x, z);
    }
    // progress: best distance so far must improve by a little every second
    if (d < u.vbest - 0.25) { u.vbest = d; u.vprog = s.tickN; u.vstuck = 0; }
    else if (s.tickN - u.vprog >= STUCK_WINDOW) {
      u.vprog = s.tickN; u.vstuck = (u.vstuck || 0) + 1; u.vtry = (u.vtry || 0) + 1;
      this.recover(u, x, z, t, onFail);
    }
    return Math.hypot(x - u.x, z - u.z) <= (loose ? 0.5 : ARRIVE);
  }

  plan(u, x, z, avoid) {
    const s = this.s;
    if (!avoid) { s.pathToPoint(u, x, z); return; }
    // alternative route: tiles with people standing on them cost extra
    this.density();
    const pf = s.pfOf(u);
    const S = s.size, dens = this.dens;
    const tx = Math.floor(x), tz = Math.floor(z);
    u.pi = 0; u.pathTick = s.tickN;
    const r = pf.find(u.x, u.z, (cx, cz) => cx === tx && cz === tz, x, z, 6000, (i) => dens[i] * 1.5);
    const p = pf.smooth(u.x, u.z, r.path);
    if (r.complete) { if (p.length) p[p.length - 1] = [x, z]; else p.push([x, z]); }
    u.path = p.length ? p : [[x, z]];
  }

  density() {
    const s = this.s;
    if (this.densTick === s.tickN) return;
    this.densTick = s.tickN;
    this.dens.fill(0);
    for (const v of s.units) {
      if (v.anim === 'w') continue;
      const i = Math.floor(v.z) * s.size + Math.floor(v.x);
      if (this.dens[i] < 250) this.dens[i]++;
    }
  }

  // Recovery ladder for a walker that stopped making progress.
  recover(u, x, z, t, onFail) {
    const s = this.s, n = u.vtry;
    if (n === 1 || n === 3) {
      // step aside, alternating sides, then carry on
      const hx = Math.sin(u.angle), hz = Math.cos(u.angle);
      const side = (u.id + n) % 2 ? 1 : -1;
      const sx = u.x + hz * side * 0.8 - hx * 0.2, sz = u.z - hx * side * 0.8 - hz * 0.2;
      if (s.canStand(u, sx, sz)) { u.vside = { x: sx, z: sz, until: s.tickN + 12 }; this.stats.sidesteps++; }
    } else if (n === 2 || n === 4) {
      this.plan(u, x, z, true); // a way round the crowd
      this.stats.reroutes++;
    } else if (n >= 5) {
      u.vgoal = null; u.vtry = 0;
      if (onFail) { onFail(); this.stats.reslots++; return; }
      if (t && u.vs) {
        // this slot can't be reached: block it for a while and take another one
        const b = this.boards.get(u.vs.key);
        const sl = b && b.slots[u.vs.i];
        if (sl) sl.blockedUntil = s.tickN + 200;
        this.release(u);
        this.stats.reslots++;
        u.vfails = (u.vfails || 0) + 1;
        if (u.vfails >= 3) {
          u.vfails = 0;
          const o = u.order;
          if (o.skip) { o.skip.push(t.id); if (o.skip.length > 8) o.skip.shift(); }
          if (o.type === 'gather') o.target = 0;
          this.stats.giveups++;
        }
      }
    }
  }

  // Follow the planned path; the last leg eases in to the goal.
  follow(u, x, z) {
    const s = this.s, speed = s.speed(u);
    if (!u.path || u.pi >= u.path.length) { this.steer(u, x, z, speed, true); return; }
    const last = u.pi === u.path.length - 1;
    if (!last && (s.tickN + u.id) % 5 === 0) {
      const [nx, nz] = u.path[u.pi + 1];
      if (s.pfOf(u).lineClear(u.x, u.z, nx, nz)) u.pi++;
    }
    const [wx, wz] = u.path[Math.min(u.pi, u.path.length - 1)];
    const lastNow = u.pi >= u.path.length - 1;
    if (!lastNow && Math.hypot(wx - u.x, wz - u.z) < 0.35) { u.pi++; return; }
    if (this.steer(u, wx, wz, speed, lastNow)) u.pi++;
  }

  // One step towards (x, z): arrival easing and local avoidance. Returns true on reaching it.
  steer(u, x, z, speed, final) {
    const s = this.s;
    let dx = x - u.x, dz = z - u.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) return true;
    dx /= d; dz /= d;
    let step = speed * DT;
    if (final && d < 0.7) step *= Math.max(0.35, d / 0.7); // ease in, no overshoot and jitter
    // avoidance: people standing or coming the other way in front of us push us sideways
    // (to our right on a head-on meeting, so two walkers pass instead of dancing)
    let lat = 0;
    const rx = dz, rz = -dx;
    if (d > 0.25) {
      s.unitsNear(u.x, u.z, 1.1, (v) => {
        if (v === u || v.hp <= 0 || isNaval(v) !== isNaval(u)) return;
        const ox = v.x - u.x, oz = v.z - u.z;
        const od = Math.hypot(ox, oz);
        if (od > 1.1 || od < 1e-4) return;
        const ahead = (ox * dx + oz * dz) / od;
        if (ahead < 0.35) return;
        if (od > d + 0.2) return; // beyond our goal
        const walking = v.anim === 'w';
        const vhx = Math.sin(v.angle), vhz = Math.cos(v.angle);
        const same = walking && vhx * dx + vhz * dz > 0.5;
        if (same) return; // following someone going our way: no swerving
        const side = ox * rx + oz * rz; // >0: it is on our right
        const w = (1.1 - od) / 1.1 * (walking ? 0.8 : 1.1);
        lat += (Math.abs(side) < 0.08 ? 1 : -Math.sign(side)) * w;
      });
    }
    lat = Math.max(-1.2, Math.min(1.2, lat));
    let mx = dx + rx * lat, mz = dz + rz * lat;
    const ml = Math.hypot(mx, mz);
    mx /= ml; mz /= ml;
    u.angle = Math.atan2(mx, mz);
    if (d <= step && !lat) { s.tryMove(u, x, z); return true; }
    s.tryMove(u, u.x + mx * Math.min(step, d), u.z + mz * Math.min(step, d));
    return Math.hypot(x - u.x, z - u.z) < 0.05;
  }

  // ------------------------------------------------------------------ debugging
  // A picture of the engine for one player (or everyone with pid < 0), for the debug overlay.
  debugInfo(pid) {
    const s = this.s;
    const vils = [], slots = [], drops = [];
    for (const u of s.units) {
      if (pid >= 0 && u.owner !== pid) continue;
      if (u.type !== 'villager' && !(isNaval(u) && u.order.type === 'gather')) continue;
      const tgt = s.ents.get(u.order.target);
      vils.push({
        id: u.id, x: u.x, z: u.z, occ: u.occ || occupationOf(s, u) || '-', state: u.vstate || u.order.type,
        slot: u.vs ? [u.vs.x, u.vs.z] : null, target: tgt ? [tgt.x, tgt.z] : null,
        drop: u.vd ? [u.vd.x, u.vd.z] : null,
        path: u.path && u.anim === 'w' ? u.path.slice(u.pi) : null,
        stuck: u.anim === 'w' && u.vprog !== undefined ? (s.tickN - u.vprog) * DT + (u.vstuck || 0) : 0,
        carry: Math.floor(u.carryAmt || 0),
      });
    }
    for (const b of this.boards.values()) {
      const t = s.ents.get(b.t);
      if (!t || (pid >= 0 && t.kind === 'building' && t.owner !== pid)) continue;
      for (const sl of b.slots) {
        if (!sl.ok) continue;
        const held = this.held(b, sl);
        const use = this.dropUse.get(`${b.key}:${sl.i}`) || 0;
        if (use) drops.push({ x: sl.x, z: sl.z, n: use });
        if (held || sl.blockedUntil > s.tickN) slots.push({ x: sl.x, z: sl.z, held, blocked: sl.blockedUntil > s.tickN });
      }
    }
    return { tick: s.tickN, vils, slots, drops, stats: { ...this.stats } };
  }

  // Self-check used by the tests: no slot held twice, no two held spots overlapping.
  audit() {
    const s = this.s, errs = [];
    const seen = new Map();
    for (const u of s.units) {
      if (!u.vs) continue;
      const k = `${u.vs.key}:${u.vs.i}`;
      if (seen.has(k)) errs.push(`slot ${k} held by ${seen.get(k)} and ${u.id}`);
      seen.set(k, u.id);
    }
    const held = [];
    for (const b of this.boards.values()) for (const sl of b.slots) if (this.held(b, sl)) held.push(sl);
    for (let i = 0; i < held.length; i++)
      for (let j = i + 1; j < held.length; j++) {
        const a = held[i], c = held[j];
        if (Math.hypot(a.x - c.x, a.z - c.z) < (a.r + c.r) * 0.85 - 0.01) errs.push(`spots of ${a.holder} and ${c.holder} overlap`);
      }
    return errs;
  }
}
