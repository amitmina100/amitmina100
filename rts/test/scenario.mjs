// Shared test scenarios for the villager engine. Everything here drives the simulation through the
// same commands a player sends, and measures it from the outside (animation state, drop events,
// positions), so the legacy gatherer and the villager engine are judged on exactly the same terms.
import { Sim } from '../shared/sim.js';
import { UNITS, RESOURCES, DT, TICK_RATE } from '../shared/defs.js';

// A spot for a building of `type` as close as possible to (x, z).
export function spotNear(s, type, x, z, maxR = 14) {
  let best = null, bd = Infinity;
  for (let dz = -maxR; dz <= maxR; dz++)
    for (let dx = -maxR; dx <= maxR; dx++) {
      const tx = Math.round(x) + dx, tz = Math.round(z) + dz;
      if (!s.canPlace(type, tx, tz)) continue;
      const d = Math.hypot(dx, dz);
      if (d < bd) { bd = d; best = [tx, tz]; }
    }
  return best;
}

// The resource of `type` nearest to (x, z).
export function nearestRes(s, type, x, z, skip = new Set()) {
  let best = null, bd = Infinity;
  for (const r of s.resources.values()) {
    if (r.type !== type || skip.has(r.id)) continue;
    const d = Math.hypot(r.x - x, r.z - z);
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}

// A ring of villagers around the Town Center (no pop cap: these are spawned, not trained).
export function spawnVillagers(s, pid, n, cx, cz) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = i * 2.399963, r = 3.2 + Math.sqrt(i) * 0.55; // golden-angle spiral, deterministic
    const [x, z] = s.nearestFree(cx + Math.cos(a) * r, cz + Math.sin(a) * r);
    const u = s.spawnUnit(pid, 'villager', x, z);
    out.push(u);
  }
  s.recount();
  return out;
}

// An economy with n villagers. Groups are sent the way players send them: the whole group clicks
// ONE resource (the one nearest its drop site), which is the worst case for crowding.
//   wood 40%, gold 18%, stone 12%, berries 10%, farms 12%, builders 8%
export function economy(n, { seed = 7, legacy = false, seconds = 240 } = {}) {
  const s = new Sim({ seed, players: [{ name: 'P' }, { name: 'Q' }] });
  s.ais.length = 0;
  s.legacyVillagers = legacy;
  const p = s.players[0];
  p.res = { food: 99999, wood: 99999, gold: 99999, stone: 99999 };
  // start clean: remove player 0's starting villagers and scout
  for (const u of [...s.units]) if (u.owner === 0 && !UNITS[u.type].animal) s.removeEntity(u);
  s.removed.length = 0;
  s.recount();
  const tc = s.buildings.find((b) => b.owner === 0 && b.type === 'town_center');
  const camp = (type, resType) => {
    const r = nearestRes(s, resType, tc.x, tc.z);
    const sp = r && spotNear(s, type, r.x - 1, r.z - 1, 6);
    return sp ? s.addBuilding(0, type, sp[0], sp[1], true) : tc;
  };
  const lumber = camp('lumber_camp', 'tree');
  const goldCamp = camp('mining_camp', 'gold');
  const stoneCamp = camp('mining_camp', 'stone');
  const mill = camp('mill', 'berry');
  s.recount();
  const vils = spawnVillagers(s, 0, n, tc.x, tc.z);
  const share = { wood: 0.4, gold: 0.18, stone: 0.12, berry: 0.1, farm: 0.12, build: 0.08 };
  const counts = {};
  let left = n;
  for (const k of Object.keys(share)) { counts[k] = Math.min(left, Math.round(n * share[k])); left -= counts[k]; }
  counts.wood += left;
  let i = 0;
  const take = (k) => { const g = vils.slice(i, i + counts[k]); i += counts[k]; return g; };
  const send = (g, target) => { if (g.length && target) s.command(0, { c: 'target', ids: g.map((u) => u.id), target: target.id }); };
  send(take('wood'), nearestRes(s, 'tree', lumber.x, lumber.z));
  send(take('gold'), nearestRes(s, 'gold', goldCamp.x, goldCamp.z));
  send(take('stone'), nearestRes(s, 'stone', stoneCamp.x, stoneCamp.z));
  send(take('berry'), nearestRes(s, 'berry', mill.x, mill.z));
  // farms: one per farmer, around the Town Center
  for (const u of take('farm')) {
    const sp = spotNear(s, 'farm', tc.x + 4, tc.z + 4, 16);
    if (!sp) continue;
    const f = s.addBuilding(0, 'farm', sp[0], sp[1], true);
    send([u], f);
  }
  // builders: the whole group on one house foundation, then the next ones nearby
  const builders = take('build');
  if (builders.length) {
    const n0 = Math.max(1, Math.ceil(builders.length / 4));
    for (let k = 0; k < n0; k++) {
      const sp = spotNear(s, 'house', tc.x - 6 - k * 3, tc.z - 6, 16);
      if (!sp) continue;
      s.command(0, { c: 'build', ids: builders.slice(k * 4, k * 4 + 4).map((u) => u.id), type: 'house', tx: sp[0], tz: sp[1] });
    }
  }
  return { s, vils, tc, seconds };
}

// Run a scenario and measure it.
export function measure({ s, vils, seconds }, onTick) {
  const ids = new Set(vils.map((v) => v.id));
  const m = { ticks: 0, walk: 0, work: 0, idle: 0, deposits: 0, gathered: 0, abandoned: 0, congestion: 0, collisions: 0, samples: 0, built: 0 };
  const p = s.players[0];
  const g0 = p.stats.gathered;
  const lastType = new Map();
  const N = seconds * TICK_RATE;
  s.events.length = 0; // setup events (buildings placed complete) are not part of the run
  for (let t = 0; t < N; t++) {
    s.tick();
    for (const ev of s.events) {
      if (ev.e === 'drop' && ids.has(ev.i)) m.deposits++;
      if (ev.e === 'built') m.built++;
    }
    s.events.length = 0; s.removed.length = 0; s.garrisoned.length = 0;
    let live = 0;
    for (const id of ids) {
      const u = s.ents.get(id);
      if (!u) continue;
      live++;
      if (u.anim === 'w') m.walk++;
      else if (u.anim === 'g' || u.anim === 'b' || u.anim === 'h' || u.anim === 'a') m.work++;
      else m.idle++;
      const prev = lastType.get(id);
      if (prev && prev !== 'idle' && u.order.type === 'idle') m.abandoned++;
      lastType.set(id, u.order.type);
    }
    m.ticks += live;
    if (t % 10 === 0) {
      // congestion: other villagers within 0.8 tiles; collisions: pairs overlapping by more than 20%
      for (const id of ids) {
        const u = s.ents.get(id);
        if (!u) continue;
        let near = 0;
        s.unitsNear(u.x, u.z, 1, (v) => {
          if (v === u || !ids.has(v.id)) return;
          const d = Math.hypot(v.x - u.x, v.z - u.z);
          if (d < 0.8) near++;
          if (v.id > u.id && d < 0.8 * (UNITS.villager.radius * 2)) m.collisions++;
        });
        m.congestion += near;
        m.samples++;
      }
    }
    onTick?.(t);
  }
  m.gathered = p.stats.gathered - g0;
  const vilMin = m.ticks * DT / 60;
  return {
    villagers: vils.length,
    perVilMin: +(m.gathered / vilMin).toFixed(2),
    gathered: Math.round(m.gathered),
    travelPerTrip: +(m.walk * DT / Math.max(1, m.deposits)).toFixed(2),
    walkPct: +(100 * m.walk / m.ticks).toFixed(1),
    workPct: +(100 * m.work / m.ticks).toFixed(1),
    idlePct: +(100 * m.idle / m.ticks).toFixed(1),
    congestion: +(m.congestion / m.samples).toFixed(2),
    collisionsPerVilMin: +(m.collisions / vilMin * 10).toFixed(2), // sampled every 10 ticks
    deposits: m.deposits,
    abandoned: m.abandoned,
    completion: +(100 * m.deposits / Math.max(1, m.deposits + m.abandoned)).toFixed(1),
    built: m.built,
  };
}

// A fingerprint of everything that matters, for determinism checks.
export function fingerprint(s) {
  let h = 2166136261;
  const mix = (v) => { h ^= Math.round(v * 1000) | 0; h = Math.imul(h, 16777619) >>> 0; };
  for (const u of s.units) { mix(u.id); mix(u.x); mix(u.z); mix(u.carryAmt); }
  for (const r of s.resources.values()) { mix(r.id); mix(r.amount); }
  for (const p of s.players) for (const v of Object.values(p.res)) mix(v);
  return h.toString(16);
}

export { RESOURCES };
