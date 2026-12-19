// Villager engine tests: node test/villagers.test.mjs
import { Sim } from '../shared/sim.js';
import { economy, measure, fingerprint, spawnVillagers, spotNear, nearestRes } from './scenario.mjs';
import { GATHER_RATE, WORK_SPEED, UNITS } from '../shared/defs.js';
const MEAN_RATE = WORK_SPEED * (GATHER_RATE.wood + GATHER_RATE.food + GATHER_RATE.gold + GATHER_RATE.stone) / 4;

let pass = 0, fail = 0, skipped = 0;
class Skip extends Error {}
const skip = (why) => { throw new Skip(why); };
function test(name, fn) {
  try { fn(); pass++; console.log(`  ok    ${name}`); }
  catch (e) {
    if (e instanceof Skip) { skipped++; console.log(`  skip  ${name} (${e.message})`); return; }
    fail++; console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}
function assert(c, msg) { if (!c) throw new Error(msg); }
const run = (s, sec, each) => { for (let i = 0; i < sec * 20; i++) { s.tick(); s.events.length = 0; s.removed.length = 0; each?.(i); } };

// A small sandbox: player 0 with n villagers at its Town Center, no AI.
function sandbox(n, seed = 7) {
  const s = new Sim({ seed, players: [{ name: 'P' }, { name: 'Q' }] });
  s.ais.length = 0;
  s.players[0].res = { food: 5000, wood: 5000, gold: 5000, stone: 5000 };
  for (const u of [...s.units]) if (u.owner === 0 && u.type !== 'sheep') s.removeEntity(u);
  s.recount();
  const tc = s.buildings.find((b) => b.owner === 0 && b.type === 'town_center');
  const vils = spawnVillagers(s, 0, n, tc.x, tc.z);
  return { s, tc, vils };
}
const send = (s, us, t) => s.command(0, { c: 'target', ids: us.map((u) => u.id), target: t.id });
const slotOf = (s, u) => { const b = u.vs && s.vil.boards.get(u.vs.key); return b && b.slots[u.vs.i]; };

console.log('villager engine');

test('no slot is ever held twice and no two held spots overlap (50 villagers, 90 s)', () => {
  const { s } = economy(50, { seconds: 90 });
  run(s, 90, (i) => { if (i % 20 === 0) { const e = s.vil.audit(); assert(!e.length, e.slice(0, 3).join('; ')); } });
});

test('a group sent to one tree spreads over several trees, at most a few to a tree', () => {
  const { s, vils } = sandbox(20);
  // a tree inside a real forest (lone trees and thin edges have nowhere to spread to)
  const trees = [...s.resources.values()].filter((r) => r.type === 'tree');
  const inForest = (t) => trees.filter((o) => Math.hypot(o.x - t.x, o.z - t.z) < 4).length >= 10;
  const tree = trees.filter(inForest).sort((a, b) => Math.hypot(a.x - vils[0].x, a.z - vils[0].z) - Math.hypot(b.x - vils[0].x, b.z - vils[0].z))[0];
  send(s, vils, tree);
  run(s, 25 * 2.4 / UNITS.villager.speed);
  const per = new Map();
  for (const u of vils) if (u.order.type === 'gather') per.set(u.order.target, (per.get(u.order.target) || 0) + 1);
  assert(per.size >= 7, `only ${per.size} trees in use`);
  assert(Math.max(...per.values()) <= 4, `one tree has ${Math.max(...per.values())} villagers`);
});

test('a slot is reserved before walking and freed on death', () => {
  const { s, vils } = sandbox(3);
  const u = vils[0];
  send(s, [u], nearestRes(s, 'gold', u.x, u.z));
  s.tick();
  const sl = slotOf(s, u);
  assert(sl && sl.holder === u.id && u.anim === 'w', 'no reservation while walking');
  u.hp = 0;
  s.tick();
  assert(!s.vil.held(s.vil.boards.get(s.vil.boardKey(s.ents.get(u.order.target) || { id: u.order.target }, false)), sl), 'slot still held after death');
});

test('a slot is freed when the player gives another order', () => {
  const { s, vils } = sandbox(2);
  const u = vils[0];
  send(s, [u], nearestRes(s, 'tree', u.x, u.z));
  run(s, 2);
  const sl = slotOf(s, u);
  assert(sl, 'no slot');
  s.command(0, { c: 'move', ids: [u.id], x: u.x + 3, z: u.z });
  s.tick();
  assert(!u.vs && sl.holder !== u.id, 'slot kept after a move order');
});

test('depletion: the board goes, and the lumberjack takes another tree (same trade)', () => {
  const { s, vils } = sandbox(1);
  const u = vils[0];
  const tree = nearestRes(s, 'tree', u.x, u.z);
  send(s, [u], tree);
  run(s, 12);
  tree.amount = 0.3;
  run(s, 4);
  assert(!s.ents.has(tree.id), 'tree not felled');
  assert(![...s.vil.boards.values()].some((b) => b.t === tree.id), 'board of the felled tree kept');
  run(s, 3);
  const t2 = s.ents.get(u.order.target);
  assert(u.order.type === 'gather' && t2 && t2.type === 'tree', `now ${u.order.type} ${t2?.type}`);
  assert(u.vs && u.vs.t === t2.id, 'no slot on the new tree');
});

test('miners stay miners: with no gold left they go idle rather than take up wood', () => {
  const { s, vils } = sandbox(1);
  const u = vils[0];
  send(s, [u], nearestRes(s, 'gold', u.x, u.z));
  run(s, 3);
  for (const r of [...s.resources.values()]) if (r.type === 'gold') s.removeEntity(r);
  run(s, 3);
  assert(u.order.type === 'idle' || (u.order.type === 'gather' && u.order.res === 'gold'), `took up ${u.order.res}`);
  assert(u.order.type === 'idle' || u.order.phase === 'return', 'still gathering gold that does not exist');
});

test('auto jobs (opt-in): an idle-bound villager picks a new trade', () => {
  const { s, vils } = sandbox(1);
  const u = vils[0];
  s.command(0, { c: 'autojobs', on: true });
  send(s, [u], nearestRes(s, 'gold', u.x, u.z));
  run(s, 2);
  for (const r of [...s.resources.values()]) if (r.type === 'gold') s.removeEntity(r);
  u.carryAmt = 0;
  run(s, 2);
  assert(u.order.type === 'gather' && u.order.res !== 'gold', `order ${u.order.type} ${u.order.res}`);
});

test('re-validation: a building put down on a held slot moves its holder to a valid one', () => {
  const { s, vils } = sandbox(1);
  const u = vils[0];
  const tree = nearestRes(s, 'tree', u.x, u.z);
  send(s, [u], tree);
  s.tick();
  const sl = slotOf(s, u);
  const tx = Math.floor(sl.x), tz = Math.floor(sl.z);
  if (!s.canPlace('palisade_wall', tx, tz)) skip('slot tile not free for a wall on this map');
  s.addBuilding(0, 'palisade_wall', tx, tz, true);
  run(s, 1);
  assert(sl.holder !== u.id, 'still holding a slot under a wall');
  assert(u.vs && s.vil.holds(u, s.ents.get(u.vs.t)), 'no new slot');
  const ns = slotOf(s, u);
  assert(s.passableTile(Math.floor(ns.x), Math.floor(ns.z)), 'new slot not walkable');
});

test('path failure: a walled-in villager gives its slot up instead of trying forever', () => {
  const { s, vils } = sandbox(1);
  const u = vils[0];
  const tree = nearestRes(s, 'tree', u.x + 8, u.z + 8);
  send(s, [u], tree);
  s.tick();
  const sl = slotOf(s, u);
  assert(sl, 'no slot');
  // wall the villager in where it stands
  const cx = Math.floor(u.x), cz = Math.floor(u.z);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if ((dx || dz) && s.canPlace('palisade_wall', cx + dx, cz + dz)) s.addBuilding(0, 'palisade_wall', cx + dx, cz + dz, true);
  u.x = cx + 0.5; u.z = cz + 0.5;
  run(s, 10);
  assert(sl.holder !== u.id, 'still holding a slot it cannot reach');
  assert(!s.vil.audit().length, 'audit failed');
});

test('drop-off: carriers use several deposit points round the camp', () => {
  const { s, vils } = sandbox(20);
  const tree = nearestRes(s, 'tree', vils[0].x, vils[0].z);
  const sp = spotNear(s, 'lumber_camp', tree.x - 1, tree.z - 1, 6);
  if (sp) s.addBuilding(0, 'lumber_camp', sp[0], sp[1], true);
  send(s, vils, tree);
  const used = new Set();
  run(s, 60, () => { for (const u of vils) if (u.vd) used.add(u.vd.key); });
  assert(used.size >= 4, `only ${used.size} deposit points used`);
});

test('after a deposit the villager goes back to its own resource', () => {
  const { s, vils } = sandbox(1);
  const u = vils[0];
  const bush = nearestRes(s, 'berry', u.x, u.z);
  send(s, [u], bush);
  let back = 0, trips = 0, before = 0;
  run(s, 180, () => { // long enough for several round trips at the original's walking speed
    if (u.order.phase === 'return') before = u.order.target;
    else if (before) { trips++; if (u.order.target === before) back++; before = 0; }
  });
  assert(trips >= 2 && back >= trips - 1, `${back} of ${trips} trips went back`);
});

test('repair: a damaged house is mended, paid for in wood', () => {
  const { s, vils, tc } = sandbox(2);
  const sp = spotNear(s, 'house', tc.x + 5, tc.z, 10);
  const h = s.addBuilding(0, 'house', sp[0], sp[1], true);
  h.hp = Math.round(h.maxHp * 0.3);
  const w0 = s.players[0].res.wood, hp0 = h.hp;
  send(s, vils, h);
  assert(vils[0].order.type === 'repair', `order ${vils[0].order.type}`);
  run(s, 40);
  assert(h.hp > hp0 + 50, `hp ${hp0} -> ${h.hp}`);
  assert(s.players[0].res.wood < w0, 'repair was free');
});

test('shepherds share the carcass: at most six round it', () => {
  const { s, vils } = sandbox(10);
  const sheep = s.units.find((a) => a.type === 'sheep' && a.owner === 0);
  if (!sheep) skip('no sheep');
  send(s, vils, sheep);
  let most = 0;
  run(s, 30, () => {
    const per = new Map();
    for (const u of vils) if (u.vs && s.ents.get(u.vs.t)?.type === 'carcass') per.set(u.vs.t, (per.get(u.vs.t) || 0) + 1);
    for (const v of per.values()) most = Math.max(most, v);
  });
  assert(most >= 1 && most <= 6, `${most} at one carcass`);
});

test('rally flag on a sheep: new villagers butcher it, later ones eat the carcass and the next sheep', () => {
  const { s, tc } = sandbox(0);
  const sheep = s.units.find((a) => a.type === 'sheep' && a.owner === 0);
  if (!sheep) skip('no sheep');
  s.command(0, { c: 'rally', id: tc.id, x: sheep.x, z: sheep.z, target: sheep.id });
  const food0 = s.players[0].res.food;
  const born = [];
  for (let k = 0; k < 4; k++) { born.push(s.spawnFrom(tc, 'villager')); run(s, 6); }
  assert(!s.ents.has(sheep.id) || sheep.hp <= 0, 'sheep not killed');
  for (const u of born) assert(['hunt', 'gather'].includes(u.order.type) && (u.order.type === 'hunt' || u.order.res === 'food'), `villager ${u.id}: ${u.order.type}`);
  run(s, 40);
  assert(s.players[0].res.food > food0, 'no food brought in');
  // a flag dropped on the ground right next to a sheep counts too
  const other = s.units.find((a) => a.type === 'sheep' && a.owner === 0 && a.hp > 0);
  if (other) {
    s.command(0, { c: 'rally', id: tc.id, x: other.x + 0.6, z: other.z });
    const u = s.spawnFrom(tc, 'villager');
    assert(u.order.type === 'hunt' || u.order.type === 'gather', `ground flag by a sheep: ${u.order.type}`);
  }
});

test('rally flag on wood, gold or a farm: new villagers go to work, and keep doing so when it runs out', () => {
  const { s, tc } = sandbox(0);
  const kindOf = (u) => { const t = s.ents.get(u.order.target); return t ? (t.kind === 'building' ? 'farm' : t.type) : '-'; };
  for (const ty of ['tree', 'gold', 'stone', 'berry']) {
    const r = nearestRes(s, ty, tc.x, tc.z);
    s.command(0, { c: 'rally', id: tc.id, x: r.x, z: r.z, target: r.id });
    const a = s.spawnFrom(tc, 'villager');
    assert(a.order.type === 'gather' && kindOf(a) === ty, `${ty}: flag on it gave ${a.order.type} ${kindOf(a)}`);
    s.removeEntity(r);
    const b = s.spawnFrom(tc, 'villager');
    assert(b.order.type === 'gather' && kindOf(b) === ty, `${ty}: used-up flag gave ${b.order.type} ${kindOf(b)}`);
    const r2 = nearestRes(s, ty, tc.x, tc.z);
    s.command(0, { c: 'rally', id: tc.id, x: r2.x + 0.9, z: r2.z });
    const c = s.spawnFrom(tc, 'villager');
    assert(c.order.type === 'gather' && kindOf(c) === ty, `${ty}: ground flag beside one gave ${c.order.type} ${kindOf(c)}`);
  }
  const sp = spotNear(s, 'farm', tc.x + 5, tc.z, 10);
  const f = s.addBuilding(0, 'farm', sp[0], sp[1], true);
  s.command(0, { c: 'rally', id: tc.id, x: f.x, z: f.z, target: f.id });
  const d = s.spawnFrom(tc, 'villager');
  assert(d.order.type === 'gather' && d.order.farm, `farm flag gave ${d.order.type}`);
  // the flag on open ground away from anything: just walk there
  s.command(0, { c: 'rally', id: tc.id, x: tc.x + 0.5, z: tc.z + 6 });
  const e = s.spawnFrom(tc, 'villager');
  assert(e.order.type === 'move' || e.order.type === 'gather', `open-ground flag gave ${e.order.type}`);
  run(s, 30);
  assert(!s.vil.audit().length, 'audit failed');
});

test('fishing ships fish from slots and unload at the dock', () => {
  const { s, tc } = sandbox(0);
  const fish = nearestRes(s, 'fish', tc.x, tc.z);
  if (!fish) skip('no fish');
  const sp = spotNear(s, 'dock', fish.x, fish.z, 10);
  if (!sp) skip('no dock spot');
  const dock = s.addBuilding(0, 'dock', sp[0], sp[1], true);
  const ship = s.spawnFrom(dock, 'fishing_ship');
  s.recount();
  const f0 = s.players[0].res.food;
  send(s, [ship], fish);
  run(s, 60);
  assert(s.players[0].res.food > f0, 'no fish landed');
});

test('deterministic: the same game twice gives the same state', () => {
  const a = economy(50, { seconds: 45 }); measure(a);
  const b = economy(50, { seconds: 45 }); measure(b);
  assert(fingerprint(a.s) === fingerprint(b.s), `${fingerprint(a.s)} != ${fingerprint(b.s)}`);
});

test('scale: 10, 20, 50, 100 and 200 villagers keep working and stay uncrowded', () => {
  // as many trips as a minute took at the old 2.4 walking speed (the original's 0.8 takes three)
  const secs = Math.round(60 * 2.4 / UNITS.villager.speed);
  for (const n of [10, 20, 50, 100, 200]) {
    const sc = economy(n, { seconds: secs });
    const r = measure(sc);
    // at least 28% of what n villagers would gather with no walking at all (the mean base rate)
    const floor = n * 60 * MEAN_RATE * 0.28;
    assert(r.gathered > floor, `${n}: only ${r.gathered} gathered (want over ${Math.round(floor)})`);
    assert(r.congestion < 1.6, `${n}: congestion ${r.congestion}`);
    assert(r.completion > 90, `${n}: completion ${r.completion}%`);
    const e = sc.s.vil.audit();
    assert(!e.length, `${n}: ${e[0]}`);
  }
});

console.log(`\n${pass} passed, ${fail} failed, ${skipped} skipped`);
process.exit(fail ? 1 : 0);
