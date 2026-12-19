// Fast-Feudal benchmark: a scripted "top player" plays only the opening and we time the Feudal Age.
//   node test/fastfeudal.mjs [seed ...]
// Plan (the classic no-Loom 24-population Feudal rush to the age): never stop making villagers,
// never get housed; the scout brings in the outlying sheep; villagers 1-6 on sheep, 7-9 on wood with a Lumber Camp, then everyone on food:
// the boars, berries with a Mill, then deer; at 24 population click Feudal Age as soon as there
// is 500 food and two finished Dark Age buildings. No soldiers. It only issues commands a player
// could give (sim.command), so it measures what our economy allows.
import { Sim } from '../shared/sim.js';
import { BUILDINGS, TECHS, TICK_RATE, ageRequirement } from '../shared/defs.js';

const TARGET = 24; // population (villagers) when Feudal is clicked
const LOOM = !process.argv.includes('--no-loom'); // research Loom between the last villager and Feudal, as players do
// what the n-th villager does (1-based, the 3 starting villagers are 1-3)
const ROLE = (n) => (n <= 6 ? 'food' : n <= 9 ? 'wood' : 'food'); // a straight Feudal needs little wood

export function fastFeudal(seed, { log = false } = {}) {
  const sim = new Sim({ seed, players: [{ name: 'Pro' }, { name: 'Empty' }] });
  sim.ais.length = 0;
  const P = 0, p = sim.players[P];
  const tc = sim.buildings.find((b) => b.owner === P && b.type === 'town_center');
  const cmd = (c) => sim.command(P, c);
  const mine = () => sim.units.filter((u) => u.owner === P && u.type === 'villager');
  const order = new Map(); // villager id -> its number
  const idleSpans = [];
  let lure = null;
  let made = 0, idleTicks = 0, clickTick = -1, doneTick = -1, housedTicks = 0;
  const notes = [];
  const t = () => (sim.tickN / TICK_RATE);
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const note = (m) => { notes.push(`${fmt(t())} ${m}`); if (log) console.log(`${fmt(t())} ${m}`); };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  const spotNear = (type, x, z, minR = 1, maxR = 14, gap = true) => {
    const size = BUILDINGS[type].size;
    const ok = (tx, tz) => {
      if (!sim.canPlace(type, tx, tz)) return false;
      if (!gap) return true;
      for (let zz = tz - 1; zz <= tz + size; zz++) for (let xx = tx - 1; xx <= tx + size; xx++) {
        if (!sim.inBounds(xx, zz) || sim.grid[zz * sim.size + xx] === 3) return false;
      }
      return true;
    };
    const cx = Math.floor(x - size / 2), cz = Math.floor(z - size / 2);
    for (let r = minR; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r || !ok(cx + dx, cz + dz)) continue;
        const d = Math.hypot(cx + dx + size / 2 - tc.x, cz + dz + size / 2 - tc.z);
        if (d < bd) { bd = d; best = [cx + dx, cz + dz]; }
      }
      if (best) return best;
    }
    return null;
  };
  const build = (type, v, x, z, minR, gap = true) => {
    const s = spotNear(type, x, z, minR, 14, gap);
    if (!s) return false;
    cmd({ c: 'build', type, tx: s[0], tz: s[1], ids: [v.id] });
    note(`#${order.get(v.id)} builds ${BUILDINGS[type].name}`);
    return true;
  };
  const has = (type, any = true) => [...sim.ents.values()].some((e) => e.kind === 'building' && e.owner === P && e.type === type && (any || e.built >= 1));
  const nearest = (list, from, maxD = 60) => { let b = null, bd = maxD; for (const e of list) { const d = dist(e, from); if (d < bd) { bd = d; b = e; } } return b; };
  const res = (type) => [...sim.resources.values()].filter((r) => r.type === type && r.amount > 0);
  const animals = (type, owner) => sim.units.filter((u) => u.type === type && u.hp > 0 && (owner === undefined || u.owner === owner));

  // a food job: our sheep, a carcass, a boar (two hunters at most), berries, then deer
  const foodJob = (v) => {
    // a carcass takes about six gatherers; the rest go elsewhere instead of queueing at it
    const on = (r) => mine().filter((u) => u.order.target === r.id).length;
    const c = nearest(res('carcass').filter((r) => on(r) < 6), tc, 25); if (c) return c;
    const sh = nearest(animals('sheep', P).filter((a) => on(a) < 6), tc, 20); if (sh) return sh;
    const hunters = mine().filter((u) => u.order.type === 'hunt').length;
    const boar = nearest(animals('boar').filter((b) => dist(b, tc) < 8), tc, 8); if (boar && hunters < 5) return boar;
    const berry = nearest(res('berry'), tc, 30); if (berry) return berry;
    return nearest(animals('deer'), tc, 40);
  };
  const woodJob = (v) => {
    const camp = [...sim.ents.values()].find((e) => e.kind === 'building' && e.owner === P && e.type === 'lumber_camp');
    return nearest(res('tree'), camp || tc, 60);
  };

  // opening: two of the starting villagers each build a house, the third goes to the sheep
  const start = mine();
  start.forEach((v, i) => order.set(v.id, i + 1));
  made = start.length;
  build('house', start[0], tc.x - 4, tc.z + 3, 1);
  build('house', start[1], tc.x + 3, tc.z - 4, 1);
  // push the home sheep right up to the Town Center, on the side away from the map centre
  const ax = Math.sign(tc.x - sim.size / 2) || 1, az = Math.sign(tc.z - sim.size / 2) || 1;
  const pen = { x: tc.x + ax * 3, z: tc.z + az * 3 };
  const homeSheep = animals('sheep', P);
  if (homeSheep.length) { cmd({ c: 'move', ids: homeSheep.map((a) => a.id), x: pen.x, z: pen.z }); note(`${homeSheep.length} sheep pushed to the Town Center`); }

  for (let tick = 0; tick < TICK_RATE * 60 * 20 && doneTick < 0; tick++) {
    sim.tick();
    if (sim.tickN % 5) continue;
    const vils = mine();
    for (const v of vils) if (!order.has(v.id)) order.set(v.id, ++made);
    const pop = vils.length + sim.units.filter((u) => u.owner === P && u.type !== 'villager' && !u.type.match(/sheep/)).length;
    const queued = tc.queue.filter((q) => q.type === 'villager').length;

    // villagers, non-stop until the target, then Feudal
    if (made + queued < TARGET) {
      if (!tc.queue.length && p.res.food >= 50 && pop + queued < p.cap) cmd({ c: 'train', id: tc.id, type: 'villager' });
      if (!tc.queue.length) {
        idleTicks += 5; if (pop + queued >= p.cap) housedTicks += 5;
        const why = pop + queued >= p.cap ? 'housed' : p.res.food < 50 ? 'no food' : 'other';
        const last = idleSpans[idleSpans.length - 1];
        if (last && last.why === why && sim.tickN - last.end <= 5) last.end = sim.tickN;
        else idleSpans.push({ why, start: sim.tickN, end: sim.tickN, food: vils.filter((v) => ['gather', 'hunt'].includes(v.order.type) && (v.order.res === 'food' || v.order.type === 'hunt')).length, vils: vils.length });
      }
    } else if (LOOM && !p.techs.has('loom') && !p.researching.has('loom') && !tc.queue.length && p.res.gold >= 50) {
      cmd({ c: 'research', id: tc.id, tech: 'loom' }); note('Loom');
    } else if (clickTick < 0 && !tc.queue.length && (!LOOM || p.techs.has('loom')) && p.res.food >= TECHS.feudal_age.cost.food &&
      ageRequirement(1, (ty) => sim.finishedCount(P, ty)).ok) {
      cmd({ c: 'research', id: tc.id, tech: 'feudal_age' });
      if (p.researching.has('feudal_age')) { clickTick = sim.tickN; note(`Feudal clicked at ${vils.length} villagers`); }
    } else if (clickTick < 0 && !tc.queue.length) idleTicks += 5;
    if (p.age >= 1) { doneTick = sim.tickN; note('Feudal Age reached'); break; }

    // houses: keep two population ahead of production
    const building = [...sim.ents.values()].some((e) => e.kind === 'building' && e.owner === P && e.type === 'house' && e.built < 1);
    if (made + queued < TARGET && !building && p.cap < 200 && p.cap - (pop + queued) <= 2 && p.res.wood >= 25) {
      const w = nearest(vils.filter((v) => ROLE(order.get(v.id)) === 'wood' && v.order.type !== 'build'), tc) ||
        nearest(vils.filter((v) => v.order.type !== 'build'), tc);
      if (w) build('house', w, tc.x + (made % 2 ? 5 : -5), tc.z + (made % 3) * 2 - 2, 1);
    }
    // the Lumber Camp with the first woodcutter, the Mill when berries start
    const v7 = vils.find((v) => order.get(v.id) === 7);
    if (v7 && !has('lumber_camp') && p.res.wood >= 100) {
      const tree = nearest(res('tree'), tc, 40);
      if (tree) build('lumber_camp', v7, tree.x, tree.z, 1, false);
    }
    const v13 = vils.find((v) => order.get(v.id) === 12);
    if (v13 && !has('mill') && p.res.wood >= 100) {
      const berry = nearest(res('berry'), tc, 30);
      if (berry) build('mill', v13, berry.x, berry.z, 1, false);
    }
    if (log && sim.tickN % (TICK_RATE * 60) === 0) {
      const tally = {};
      for (const v of vils) { const k = v.order.type + (v.order.res ? ':' + v.order.res : '') + (v.order.target ? ':' + (sim.ents.get(v.order.target)?.type || '?') : ''); tally[k] = (tally[k] || 0) + 1; }
      note(`food ${Math.floor(p.res.food)} wood ${Math.floor(p.res.wood)} | ${JSON.stringify(tally)}`);
    }
    // the scout finds the outlying sheep (a sheep is ours once our unit reaches it) and they walk home
    const scout = sim.units.find((u) => u.owner === P && u.type === 'scout');
    if (scout && scout.order.type === 'idle') {
      const wild = nearest(animals('sheep').filter((a) => a.owner < 0), scout, 34);
      if (wild) cmd({ c: 'move', ids: [scout.id], x: wild.x, z: wild.z });
    }
    const strays = animals('sheep', P).filter((a) => dist(a, pen) > 4 && a.order.type === 'idle' && !mine().some((u) => u.order.target === a.id));
    if (strays.length) cmd({ c: 'move', ids: strays.map((a) => a.id), x: pen.x, z: pen.z });
    // boar lure, as top players do: once the home sheep are nearly gone, one villager shoots the
    // nearest boar and walks back to the Town Center with it following, then the shepherds kill it there
    const sheepLeft = animals('sheep', P).filter((a) => dist(a, pen) < 6).length;
    if (!lure && sheepLeft <= 1) {
      const boar = nearest(animals('boar').filter((b) => b.owner < 0), tc, 30);
      const lurer = boar && nearest(vils.filter((v) => ROLE(order.get(v.id)) === 'food' && v.order.type !== 'build'), boar);
      if (boar && lurer) { lure = { boar, lurer, phase: 'shoot', since: sim.tickN }; cmd({ c: 'target', ids: [lurer.id], target: boar.id }); note(`#${order.get(lurer.id)} lures a boar from ${dist(boar, tc).toFixed(0)} tiles`); }
    }
    if (lure && lure.phase !== 'done') {
      const { boar, lurer } = lure;
      if (boar.hp <= 0 || lurer.hp <= 0) { if (lurer.hp <= 0) note('the lurer was killed'); lure.phase = 'done'; }
      else if (lure.phase === 'shoot' && boar.hp < 60) { cmd({ c: 'move', ids: [lurer.id], x: pen.x, z: pen.z }); lure.phase = 'run'; }
      else if (lure.phase === 'run' && dist(boar, tc) < 6) {
        const crew = vils.filter((v) => v !== lurer && ROLE(order.get(v.id)) === 'food' && v.order.type !== 'build').sort((a, b) => dist(a, boar) - dist(b, boar)).slice(0, 4);
        cmd({ c: 'target', ids: [lurer.id, ...crew.map((v) => v.id)], target: boar.id });
        note(`boar at the Town Center, ${crew.length + 1} villagers kill it`); lure.phase = 'kill';
      } else if (lure.phase === 'run' && boar.order.type !== 'attack') { cmd({ c: 'target', ids: [lurer.id], target: boar.id }); lure.phase = 'shoot'; }
      if (lure.phase === 'kill' && boar.hp <= 0) lure.phase = 'done';
      if (lure.phase === 'done' && animals('boar').some((b) => b.owner < 0 && dist(b, tc) < 30) && !lure.second) { lure = null; } // then the second boar
      else if (lure.phase === 'done') lure.second = true;
    }
    // idle villagers to their jobs
    for (const v of vils) {
      if (v.order.type !== 'idle') continue;
      const role = ROLE(order.get(v.id));
      const job = role === 'food' ? foodJob(v) || woodJob(v) : woodJob(v) || foodJob(v);
      if (job) cmd({ c: 'target', ids: [v.id], target: job.id });
    }
  }
  return {
    seed, notes, idleSpans: idleSpans.map((x) => `${fmt(x.start / TICK_RATE)}-${fmt(x.end / TICK_RATE)} ${x.why} (${x.food} of ${x.vils} on food)`),
    click: clickTick < 0 ? null : clickTick / TICK_RATE,
    feudal: doneTick < 0 ? null : doneTick / TICK_RATE,
    tcIdle: idleTicks / TICK_RATE, housed: housedTicks / TICK_RATE,
    floor: (TARGET - 3) * 25 + (LOOM ? TECHS.loom.time : 0) + TECHS.feudal_age.time,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const seeds = process.argv.slice(2).filter((a) => !a.startsWith('--')).map(Number);
  const fmt = (s) => (s == null ? 'never' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
  for (const seed of seeds.length ? seeds : [1, 2, 3, 4, 5]) {
    const r = fastFeudal(seed, { log: seeds.length === 1 });
    if (seeds.length === 1) console.log('Town Center idle:', r.idleSpans.filter((x) => !/0:0\d-0:0\d/.test(x)).join(' | '));
    console.log(`seed ${seed}: Feudal clicked ${fmt(r.click)}, reached ${fmt(r.feudal)}  (Town Center idle ${r.tcIdle.toFixed(0)} s, housed ${r.housed.toFixed(0)} s; perfect floor ${fmt(r.floor)})`);
  }
}
