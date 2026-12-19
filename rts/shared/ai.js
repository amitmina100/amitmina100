// A simple scripted computer opponent. It plays through sim.command(),
// the same interface human players use, so it cannot cheat.

import { UNITS, BUILDINGS, TECHS, RESOURCES, canAfford, currentType, unitCost, baseType, ageRequirement } from './defs.js';

const RATIOS = [
  { food: 0.7, wood: 0.3, gold: 0, stone: 0 },          // Dark Age: food for villagers and Feudal, wood for houses
  { food: 0.43, wood: 0.32, gold: 0.22, stone: 0.03 },  // Feudal Age
  { food: 0.4, wood: 0.32, gold: 0.28, stone: 0 },      // Castle Age (siege and farms eat wood)
  { food: 0.38, wood: 0.32, gold: 0.3, stone: 0 },      // Imperial Age
];
// Easy and Medium computers keep the old Dark Age split: some gold, more wood
const DARK_RELAXED = { food: 0.5, wood: 0.4, gold: 0.1, stone: 0 };
// Hard in the Castle Age and after: a little stone for more Town Centers (and a Castle)
const HARD_LATE = { food: 0.38, wood: 0.3, gold: 0.26, stone: 0.06 };
// Hard in the Feudal Age: a fast Castle mix, farms and buildings want wood, the age little gold
const HARD_FEUDAL = { food: 0.45, wood: 0.4, gold: 0.12, stone: 0.03 };
// next age: the tech and how many villagers first (the buildings it needs: ageRequirement)
const NEXT_AGE = [['feudal_age', 18], ['castle_age', 26], ['imperial_age', 30]]; // tech, villagers first

// ---------- knowing when the game is lost ----------
// A rough worth for every player: the army at its cost (scaled by health), villagers, standing
// buildings, age and banked resources. Shared by every computer player in a tick.
const worth = (cost = {}) => (cost.food || 0) + (cost.wood || 0) + (cost.gold || 0) + (cost.stone || 0);
export function standing(sim) {
  if (sim._standTick === sim.tickN) return sim._stand;
  const st = sim.players.map((p) => ({ army: 0, armyN: 0, vils: 0, tc: 0, bld: 0, score: 0, age: p.age }));
  for (const u of sim.units) {
    const d = UNITS[u.type];
    if (u.owner < 0 || !d || d.animal || u.hp <= 0) continue;
    const o = st[u.owner];
    if (u.type === 'villager') { o.vils++; continue; }
    o.army += worth(d.cost) * Math.max(0.2, u.hp / (d.hp || 1));
    o.armyN++;
  }
  for (const b of sim.buildings) {
    if (b.owner < 0 || b.hp <= 0) continue;
    const o = st[b.owner];
    if (b.type === 'town_center') o.tc++;
    if (b.built >= 1) o.bld += worth(BUILDINGS[b.type]?.cost) * (b.type === 'town_center' ? 1.5 : b.type === 'castle' ? 1.2 : 0.5);
  }
  sim.players.forEach((p, i) => {
    const o = st[i];
    o.score = o.army + o.vils * 60 + o.bld + p.age * 350 + worth(p.res) * 0.25;
  });
  sim._standTick = sim.tickN;
  sim._stand = st;
  return st;
}

// What a computer lord says as it lays down its crown (picked by game time, so every copy of the
// simulation picks the same line).
const YIELD = [
  'Your banners fly over my keep. I yield.',
  'Well fought. The realm is yours.',
  'My granaries are empty and my halls are burning. I surrender.',
  'Enough. Spare my people; I lay down my crown.',
  'gg. My elephants have fled.',
];
const RESIGN_AFTER = 45;     // seconds the position must stay hopeless
const RESIGN_EARLIEST = 8;   // minutes into the game

export class AI {
  constructor(sim, pid) {
    this.sim = sim;
    this.pid = pid;
    // difficulty: how well it plays, never extra resources or vision. 0 Easy, 1 Medium, 2 Hard
    this.level = sim.players[pid].level || 'medium';
    this.skill = { easy: 0, medium: 1, hard: 2 }[this.level] ?? 1;
    this.wave = 0;
    this.lastAttackTick = 0;
    this.defending = false;
  }

  cmd(c) { this.sim.command(this.pid, c); }

  update() {
    const s = this.sim;
    const p = s.players[this.pid];
    if (!p.alive) return;
    // Easy thinks half as often: slower to react, slower to fill gaps
    if (this.skill === 0 && (this.thinks = (this.thinks || 0) + 1) % 2) return;
    const mine = { units: [], vils: [], army: [], b: {} };
    for (const u of s.units) {
      if (u.owner !== this.pid) continue;
      if (UNITS[u.type].animal) { if (u.type === 'sheep') (mine.sheep ||= []).push(u); continue; }
      mine.units.push(u);
      if (u.type === 'villager') mine.vils.push(u);
      else if (u.type === 'scout') mine.scouts = (mine.scouts || []).concat(u);
      else if (UNITS[u.type].naval) (mine.ships ||= []).push(u);
      else mine.army.push(u);
    }
    for (const b of s.buildings) {
      if (b.owner !== this.pid) continue;
      (mine.b[b.type] ||= []).push(b);
    }
    if (this.thinkAboutResigning(p, mine)) return;
    const all = (t) => mine.b[t] || [];
    const done = (t) => all(t).filter((b) => b.built >= 1);
    const tc = done('town_center')[0] || all('town_center')[0];
    this.home = tc ? { x: tc.x, z: tc.z } : this.home || (mine.units[0] && { x: mine.units[0].x, z: mine.units[0].z });
    if (!this.home) return;
    const res = p.res;

    // --- opening, as top players play it ---
    if (this.skill > 0) this.opening(p, mine);
    // --- scout: in the Dark Age look for sheep (a sheep is ours once our unit reaches it), then
    // ride a loop around the home area and across the map ---
    for (const sc of mine.scouts || []) {
      if (sc.order.type !== 'idle') continue;
      if (p.age === 0 && this.skill > 0) {
        const wild = this.nearestOf(s.units.filter((a) => a.type === 'sheep' && a.owner < 0 && a.hp > 0), sc, 34);
        if (wild) { this.cmd({ c: 'move', ids: [sc.id], x: wild.x, z: wild.z }); continue; }
      }
      this.scoutStep = (this.scoutStep || 0) + 1;
      const S = s.size, k = this.scoutStep;
      const pts = [[0.2, 0.5], [0.5, 0.2], [0.5, 0.5], [0.8, 0.5], [0.5, 0.8], [0.35, 0.35], [0.65, 0.65]];
      const [fx, fz] = pts[k % pts.length];
      this.cmd({ c: 'move', ids: [sc.id], x: fx * S, z: fz * S });
    }
    const queued = (t) => s.buildings.filter((b) => b.owner === this.pid).reduce((n, b) => n + b.queue.filter((q) => q.type === t).length, 0);

    // --- villagers ---
    // Hard booms like a good player: villagers all game long, from every Town Center
    const vilTarget = [[18, 26, 26, 26], [20, 32, 36, 40], [22, 34, 72, 95]][this.skill][p.age];
    // Hard: when its army falls well behind the enemy's, soldiers come before more villagers
    let vilFrom = this.skill === 2 ? done('town_center') : tc && tc.built >= 1 ? [tc] : [];
    if (this.skill === 2 && mine.vils.length >= 40) {
      const st = standing(s);
      const rival = Math.max(0, ...s.players.filter((q) => q.alive && q.id !== this.pid).map((q) => st[q.id].army));
      if (st[this.pid].army < rival * 0.8) vilFrom = mine.vils.length >= 55 ? [] : vilFrom.slice(0, 1);
    }
    for (const t of vilFrom) {
      if (t.queue.length < 2 && mine.vils.length + queued('villager') < vilTarget && canAfford(res, UNITS.villager.cost)) {
        this.cmd({ c: 'train', id: t.id, type: 'villager' });
      }
    }

    // --- houses ---
    const housesBuilding = all('house').filter((b) => b.built < 1).length;
    const prodBuildings = ['barracks', 'archery_range', 'stable', 'dock', 'monastery', 'siege_workshop'].reduce((n, t) => n + done(t).length, 1);
    if (p.cap < 200 && p.cap - p.pop <= 2 + prodBuildings * 1.5 && housesBuilding < (p.pop > 60 && this.skill === 2 ? 3 : p.pop > 30 ? 2 : 1) && res.wood >= 25) {
      this.build('house', this.home.x, this.home.z, 5, mine.vils);
    }

    // --- economy buildings ---
    const vilN = mine.vils.length;
    if (vilN >= 5 && !all('lumber_camp').length && res.wood >= 100) {
      const t = this.nearestRes('wood', this.home.x, this.home.z);
      if (t) this.build('lumber_camp', t.x, t.z, 2, mine.vils);
    }
    // a new lumber camp once the woodcutters walk far from the old ones
    if (all('lumber_camp').length && all('lumber_camp').length < 4 && all('lumber_camp').every((b) => b.built >= 1) && res.wood >= 100 && (s.tickN / 10) % 15 === 0) {
      const camps = all('lumber_camp');
      const far = mine.vils.filter((v) => v.order.type === 'gather' && v.order.res === 'wood' && v.order.lx !== undefined &&
        Math.min(...camps.map((b) => Math.hypot(b.x - v.order.lx, b.z - v.order.lz))) > 7);
      if (far.length >= 4) {
        const v = far[Math.floor(far.length / 2)];
        const t = this.nearestRes('wood', v.order.lx, v.order.lz, 6);
        if (t) this.build('lumber_camp', t.x, t.z, 2, mine.vils);
      }
    }
    if (vilN >= 8 && !all('mill').length && res.wood >= 100) {
      const t = this.nearestRes('food', this.home.x, this.home.z);
      if (t && Math.hypot(t.x - this.home.x, t.z - this.home.z) > 6) this.build('mill', t.x, t.z, 2, mine.vils);
    }
    if (vilN >= 11 && !all('mining_camp').length && res.wood >= 100) {
      const t = this.nearestRes('gold', this.home.x, this.home.z);
      if (t) this.build('mining_camp', t.x, t.z, 2, mine.vils);
    }
    if (vilN >= 12 && !all('barracks').length && res.wood >= 150) {
      this.build('barracks', this.home.x, this.home.z, 7, mine.vils);
    }
    // a dock on the home lake once the economy is going, for a few fishing ships
    if (vilN >= 10 && !all('dock').length && res.wood >= 150) this.buildDock(mine.vils);
    if (p.age >= 1) {
      if (!all('blacksmith').length && all('archery_range').length && res.wood >= (this.skill === 2 ? 150 : 200)) this.build('blacksmith', this.home.x, this.home.z, 9, mine.vils);
      else if (!all('market').length && vilN >= 24 && all('blacksmith').length && res.wood >= 225 && (this.skill < 2 || p.age >= 2)) this.build('market', this.home.x, this.home.z, 10, mine.vils);
    }
    if (p.age >= 2) {
      if (!all('castle').length && res.stone >= 650) this.build('castle', this.home.x, this.home.z, 9, mine.vils);
      else if (!all('university').length && all('siege_workshop').length && res.wood >= 260) this.build('university', this.home.x, this.home.z, 10, mine.vils);
      else if (!all('monastery').length && all('stable').length && res.wood >= 175) this.build('monastery', this.home.x, this.home.z, 9, mine.vils);
      else if (!all('siege_workshop').length && all('stable').length && res.wood >= 200) this.build('siege_workshop', this.home.x, this.home.z, 9, mine.vils);
    }
    if (p.age >= 1) {
      if (!all('archery_range').length && res.wood >= 175) this.build('archery_range', this.home.x, this.home.z, 8, mine.vils);
      else if (!all('stable').length && res.wood >= 175 && all('archery_range').length && p.age >= 2) this.build('stable', this.home.x, this.home.z, 8, mine.vils);
      else if (all('barracks').length < 2 && vilN >= 26 && res.wood >= 250 && this.skill < 2) this.build('barracks', this.home.x, this.home.z, 9, mine.vils);
      // Hard: more production once it floats resources
      // (Hard adds its production in expand(), once in the Castle Age)
    }

    if (this.skill === 2) this.expand(p, mine, all, done, vilN);

    // --- farms when berries run low ---
    const berries = this.nearestRes('food', this.home.x, this.home.z, 14);
    // exhausted farms: reseed them while wood allows, else clear the ground for a new one
    for (const f of all('farm')) {
      if (!f.dead) continue;
      if (res.wood >= 60) this.cmd({ c: 'reseed', id: f.id });
      else this.cmd({ c: 'delete', ids: [f.id] });
    }
    const farms = all('farm').filter((f) => !f.dead).length;
    // keep a few reseeds queued at the Mill, as a human player would
    const mill = done('mill')[0];
    if (mill && farms >= 4 && p.farmQueue < Math.min(farms, 8) && res.wood >= 160) this.cmd({ c: 'farmq', id: mill.id, n: 1 });
    const foodVils = mine.vils.filter((v) => v.order.type === 'gather' && v.order.res === 'food').length;
    let wantFarms = berries ? 0 : Math.max(foodVils, Math.ceil(vilN * RATIOS[p.age].food));
    if (this.skill === 2) {
      // Hard farms as the hunt runs out, as good players do: berries take at most seven, the
      // other food villagers get a farm each
      const onBerries = mine.vils.filter((v) => v.order.type === 'gather' && v.order.res === 'food' && this.sim.ents.get(v.order.target)?.type === 'berry').length;
      const hunting = this.huntLeft();
      if (!hunting || p.age >= 1) wantFarms = Math.max(0, foodVils - Math.min(onBerries, 7)) + 1;
    }
    // Hard in the Feudal Age: the Archery Range and Blacksmith (the way to the Castle Age) come first
    const keepWood = this.skill === 2 && p.age === 1 ? (!all('archery_range').length ? 175 : !all('blacksmith').length ? 150 : 0) : 0;
    if (farms < wantFarms && res.wood >= 60 + keepWood + (farms > 4 ? 40 : 0)) {
      const near = done('mill')[0] || tc;
      if (near) this.build('farm', near.x, near.z, 3, mine.vils, true);
    }

    // --- research ---
    const next = NEXT_AGE[p.age];
    const agingUp = next && p.researching.has(next[0]);
    // Easy takes its time: no Feudal before 16:00, no Castle before 32:00
    const unhurried = this.skill === 0 && s.tickN < 20 * 60 * [16, 32, 45][p.age];
    if (tc && tc.built >= 1 && next && !agingUp && !unhurried && vilN >= next[1] && canAfford(res, TECHS[next[0]].cost) && ageRequirement(TECHS[next[0]].advance, (t) => done(t).length).ok) {
      this.cmd({ c: 'research', id: tc.id, tech: next[0] });
    }
    const tryTech = (bt, tech, buffer = 50) => {
      const b = done(bt)[0];
      const td = TECHS[tech];
      if (!b || p.techs.has(tech) || p.researching.has(tech) || p.age < (td.age || 0) || (td.req && !p.techs.has(td.req))) return;
      const c = Object.fromEntries(Object.entries(td.cost).map(([k, v]) => [k, v + buffer]));
      if (canAfford(res, c)) this.cmd({ c: 'research', id: b.id, tech });
    };
    // Loom before the Feudal Age, as players do: tougher villagers against raids
    if (p.age === 0 && vilN >= 17 && !agingUp) tryTech('town_center', 'loom', 0);
    // economy upgrades once the Feudal Age is on its way: in the Dark Age every food goes to villagers and the age
    if (p.age >= 1 || agingUp || (this.skill < 2 && vilN >= 20)) {
      tryTech('lumber_camp', 'double_axe');
      tryTech('lumber_camp', 'bow_saw', 150);
      tryTech('lumber_camp', 'two_man_saw', 200);
      tryTech('town_center', 'wheelbarrow', 100);
      tryTech('town_center', 'hand_cart', 200);
      tryTech('dock', 'gillnets', 150);
      tryTech('town_center', 'town_watch', 150);
      tryTech('mill', 'horse_collar', 100);
      tryTech('mill', 'heavy_plow', 150);
      tryTech('mill', 'crop_rotation', 200);
      const milTech = this.skill < 2 || p.age >= 2 || this.defending;
      const mil = (bt, tech, buffer) => { if (milTech) tryTech(bt, tech, buffer); };
      mil('blacksmith', 'forging', 100);
      mil('blacksmith', 'scale_mail', 150);
      mil('blacksmith', 'padded_archer_armor', 150);
      mil('blacksmith', 'scale_barding', 200);
      // barracks lines: keep the swordsmen and spearmen up to date with the age
      mil('barracks', 'men_at_arms_up', 100);
      mil('barracks', 'pikeman_up', 150);
      mil('barracks', 'long_swordsman_up', 150);
      mil('barracks', 'supplies', 200);
      mil('barracks', 'squires', 250);
      mil('barracks', 'halberdier_up', 200);
      mil('barracks', 'two_handed_up', 200);
      mil('barracks', 'champion_up', 300);
      mil('castle', 'elite_war_elephant_up', 300);
      mil('archery_range', 'crossbowman_up', 150);
      mil('archery_range', 'elite_skirmisher_up', 200);
      mil('archery_range', 'thumb_ring', 250);
      mil('archery_range', 'arbalester_up', 250);
      mil('blacksmith', 'fletching', 100);
      tryTech('mining_camp', 'gold_mining', 150);
      tryTech('mining_camp', 'stone_mining', 250);
      tryTech('mining_camp', 'gold_shaft_mining', 200);
      tryTech('mining_camp', 'stone_shaft_mining', 300);
      mil('blacksmith', 'iron_casting', 150);
      mil('blacksmith', 'chain_mail', 150);
      mil('blacksmith', 'leather_archer_armor', 200);
      mil('blacksmith', 'bodkin_arrow', 150);
      mil('blacksmith', 'barding', 150);
      tryTech('university', 'treadmill_crane', 200);
      tryTech('university', 'masonry', 150);
      mil('blacksmith', 'blast_furnace', 200);
      mil('blacksmith', 'bracer', 200);
      mil('blacksmith', 'plate_mail', 250);
      mil('blacksmith', 'plate_barding', 250);
      mil('blacksmith', 'ring_archer_armor', 300);
      tryTech('university', 'chemistry', 250);
    }

    // --- market: turn big surpluses into gold, and gold into what we are short of ---
    const mk = done('market')[0];
    if (mk) {
      const pr = p.prices;
      const short = ['wood', 'food'].find((r) => res[r] < 80 && res.gold >= pr[r] * 1.3 + 300);
      const glut = ['food', 'wood', 'stone'].find((r) => res[r] > (r === 'stone' ? 900 : 1300) && res.gold < 400);
      if (short) this.cmd({ c: 'trade', id: mk.id, res: short, buy: true });
      else if (glut) this.cmd({ c: 'trade', id: mk.id, res: glut, buy: false });
    }

    // --- fishing ships ---
    for (const b of done('dock')) {
      if (b.queue.length < 1 && (mine.ships || []).length + queued('fishing_ship') < 4 && canAfford(res, { wood: 75 + 60 })) this.cmd({ c: 'train', id: b.id, type: 'fishing_ship' });
    }
    for (const sh of mine.ships || []) {
      if (sh.order.type !== 'idle') continue;
      const f = s.findResource(sh, 'food', false, sh.x, sh.z, 40);
      if (f) this.cmd({ c: 'target', ids: [sh.id], target: f.id });
    }

    // --- military production ---
    // save for the next age once its buildings stand and the villagers are nearly there
    const ageReady = next && ageRequirement(TECHS[next[0]].advance, (t) => done(t).length).ok;
    let reserve = next && !agingUp && vilN >= next[1] - 2 && ageReady ? TECHS[next[0]].cost : {};
    if (this.skill === 2 && p.age >= 2) {
      // Hard saves for the Imperial Age only with a strong economy and an army that holds its own
      const st = standing(s);
      const rival = Math.max(0, ...s.players.filter((q) => q.alive && q.id !== this.pid).map((q) => st[q.id].army));
      if (vilN < 60 || st[this.pid].army < rival) reserve = {};
    }
    const spare = (cost) => canAfford(res, Object.fromEntries(Object.entries(cost).map(([k, v]) => [k, v + (reserve[k] || 0)])));
    const enemy = (t) => s.units.filter((u) => u.owner !== this.pid && u.owner >= 0 && baseType(u.type) === t).length;
    const have = (t) => mine.army.filter((u) => baseType(u.type) === t).length + queued(t);
    const enemyKnights = enemy('knight') + enemy('scout');
    const foe = this.skill === 2 ? this.enemyMix() : null;
    // Hard in the Feudal Age: a modest defence while it saves for the Castle Age
    const feudalCap = this.skill === 2 && p.age === 1 && !this.defending && mine.army.length >= 14;
    for (const b of done('barracks')) {
      if (b.queue.length >= (this.skill === 0 ? 1 : 2)) continue;
      let pick;
      // Hard: food goes to villagers and Feudal, guards only when attacked; Medium keeps 2 guards, Easy 3
      if (p.age === 0) pick = (this.skill === 2 ? this.defending : true) && have('militia') < [3, 2, 3][this.skill] ? 'militia' : null;
      else if (foe) pick = feudalCap ? null : foe.cav >= 3 || res.gold < 40 ? 'spearman' : foe.arch > foe.inf + 3 ? null : (have('militia') < have('spearman') ? 'militia' : 'spearman');
      else pick = enemyKnights > 2 || res.gold < 40 ? 'spearman' : (Math.random() < 0.55 ? 'militia' : 'spearman');
      if (pick && spare(unitCost(currentType(pick, (t) => p.techs.has(t)), (t) => p.techs.has(t)))) this.cmd({ c: 'train', id: b.id, type: pick });
    }
    for (const b of done('archery_range')) {
      if (b.queue.length >= (this.skill === 0 ? 1 : 2)) continue;
      let pick = enemy('archer') > have('skirmisher') + 2 || res.gold < 60 ? 'skirmisher' : 'archer';
      // Hard: skirmishers against archers, archers against infantry, little of either against cavalry
      if (foe) pick = feudalCap ? null : foe.arch >= Math.max(3, foe.inf) || res.gold < 60 ? 'skirmisher' : foe.cav > foe.inf + foe.arch + 4 && have('archer') > 6 ? null : 'archer';
      if (pick && spare(unitCost(currentType(pick, (t) => p.techs.has(t)), (t) => p.techs.has(t)))) this.cmd({ c: 'train', id: b.id, type: pick });
    }
    for (const b of done('stable')) {
      if (p.age < 2 || b.queue.length >= (this.skill === 0 ? 1 : 2)) continue;
      // Hard holds off knights while the enemy masses pikes (unless archers or siege want killing)
      if (foe && foe.spear > Math.max(6, have('knight') * 1.5) && foe.arch + foe.siege < 4) continue;
      if (spare(UNITS.knight.cost)) this.cmd({ c: 'train', id: b.id, type: 'knight' });
    }
    for (const b of done('castle')) {
      const el = currentType('war_elephant', (t) => p.techs.has(t));
      if (b.queue.length < 1 && have('war_elephant') + have('elite_war_elephant') < 6 && spare(UNITS[el].cost)) this.cmd({ c: 'train', id: b.id, type: 'war_elephant' });
    }
    for (const b of done('monastery')) if (b.queue.length < 1 && have('monk') < 3 && spare(UNITS.monk.cost)) this.cmd({ c: 'train', id: b.id, type: 'monk' });
    for (const b of done('siege_workshop')) {
      if (b.queue.length >= 1) continue;
      const pick = have('ram') < 2 ? 'ram' : have('mangonel') < 2 ? 'mangonel' : have('scorpion') < 2 ? 'scorpion' : null;
      if (pick && spare(UNITS[pick].cost)) this.cmd({ c: 'train', id: b.id, type: pick });
    }

    // --- rebalance when one resource piles up while another runs dry ---
    if ((s.tickN / 10) % 6 === 0) {
      const order = ['food', 'wood', 'gold'];
      const lowest = order.reduce((a, b) => (res[a] < res[b] ? a : b));
      const highest = order.reduce((a, b) => (res[a] > res[b] ? a : b));
      if (res[highest] > 450 && res[lowest] < 150 && highest !== lowest) {
        const movers = mine.vils.filter((v) => v.order.type === 'gather' && v.order.res === highest && !v.order.farm).slice(0, 2);
        for (const v of movers) { v.order = { type: 'idle' }; v.path = null; }
        this.prefer = lowest;
      }
    }

    // --- assign idle villagers ---
    this.assignVillagers(mine.vils, p);

    // --- defense ---
    let threat = null;
    for (const u of s.units) {
      if (u.owner === this.pid || u.owner < 0 || UNITS[u.type].naval || !UNITS[u.type].atk) continue;
      for (const bt in mine.b) {
        for (const b of mine.b[bt]) {
          if (Math.hypot(u.x - b.x, u.z - b.z) < 12) { threat = u; break; }
        }
        if (threat) break;
      }
      if (threat) break;
    }
    const idleArmy = mine.army.filter((u) => u.order.type === 'idle' || (this.defending && u.order.type === 'move'));
    if (threat) {
      this.defending = true;
      const homeArmy = mine.army.filter((u) => u.order.type !== 'attack' && Math.hypot(u.x - this.home.x, u.z - this.home.z) < 40);
      if (homeArmy.length) this.cmd({ c: 'move', ids: homeArmy.map((u) => u.id), x: threat.x, z: threat.z, amove: true });
      return;
    }
    this.defending = false;

    if (this.skill === 2) { this.campaign(p, mine, idleArmy); return; }

    // --- attack waves ---
    const waveSize = this.skill === 0 ? 8 + this.wave * 4 : 6 + this.wave * 3;
    const ticksSince = s.tickN - this.lastAttackTick;
    const firstWait = this.skill === 0 && this.wave === 0 ? 20 * 60 * 20 - s.tickN : 0; // Easy: no attack before minute 20
    if (mine.army.length >= waveSize && ticksSince > (this.skill === 0 ? 20 * 60 * 2 : 20 * 60) && firstWait <= 0) {
      const target = this.enemyTarget();
      if (target) {
        this.wave++;
        this.lastAttackTick = s.tickN;
        this.cmd({ c: 'move', ids: mine.army.map((u) => u.id), x: target.x, z: target.z, amove: true });
      }
    } else if (idleArmy.length && ticksSince > 20 * 30) {
      // gather idle troops in front of the base
      const target = this.enemyTarget();
      if (target) {
        const dx = target.x - this.home.x, dz = target.z - this.home.z, d = Math.hypot(dx, dz) || 1;
        const rx = this.home.x + (dx / d) * 8, rz = this.home.z + (dz / d) * 8;
        const far = idleArmy.filter((u) => Math.hypot(u.x - rx, u.z - rz) > 4);
        if (far.length) this.cmd({ c: 'move', ids: far.map((u) => u.id), x: rx, z: rz });
      }
    }
    // keep attacking: idle soldiers far from home push on
    if (this.wave > 0) {
      const lost = mine.army.filter((u) => u.order.type === 'idle' && Math.hypot(u.x - this.home.x, u.z - this.home.z) > 25);
      const target = this.enemyTarget();
      if (lost.length && target) this.cmd({ c: 'move', ids: lost.map((u) => u.id), x: target.x, z: target.z, amove: true });
    }
  }

  // Every 10 seconds: is this game lost? A person concedes when there is clearly no way back; so
  // does the computer, once one of these has held for RESIGN_AFTER seconds:
  //  - no Town Center, no means to build one, and an army far weaker than the strongest rival's;
  //  - crushed: a fifth of the strongest rival's strength, almost no army, and enemies in the base;
  //  - nothing left: no villagers, no Town Center and only a handful of soldiers.
  thinkAboutResigning(p, mine) {
    const s = this.sim;
    if (s.tickN - (this.lastAssess || 0) < 200) return false;
    this.lastAssess = s.tickN;
    const minutes = s.tickN / 20 / 60;
    const rivals = s.players.filter((q) => q.alive && q.id !== this.pid);
    if (minutes < RESIGN_EARLIEST || !rivals.length) { this.despair = 0; return false; }
    const st = standing(s), me = st[this.pid];
    const top = st[rivals.reduce((a, q) => (st[q.id].score > st[a.id].score ? q : a)).id];
    const home = this.home;
    const enemyAtHome = !!home && s.units.some((u) => u.owner >= 0 && u.owner !== this.pid && u.type !== 'villager' && !UNITS[u.type].animal &&
      Math.hypot(u.x - home.x, u.z - home.z) < 18);
    const canRebuild = mine.vils.length >= 3 && p.res.wood >= 275 && p.res.stone >= 100;
    const hopeless =
      (me.tc === 0 && !canRebuild && me.army < top.army * 0.4) ||
      (me.score < top.score * 0.2 && me.army < top.army * 0.25 && enemyAtHome) ||
      (me.vils === 0 && me.tc === 0 && me.armyN < 4);
    this.despair = hopeless ? (this.despair || 0) + 10 : 0;
    if (this.despair < RESIGN_AFTER) return false;
    this.cmd({ c: 'resign', say: YIELD[(Math.floor(s.tickN / 200) + this.pid) % YIELD.length] });
    return true;
  }

  // Is there still meat near home (our sheep, a carcass, a boar to lure)?
  huntLeft() {
    const s = this.sim, h = this.pen || this.home;
    for (const r of s.resources.values()) if (r.type === 'carcass' && r.amount > 0 && Math.hypot(r.x - h.x, r.z - h.z) < 25) return true;
    return s.units.some((a) => a.hp > 0 && ((a.type === 'sheep' && a.owner === this.pid) || a.type === 'boar' || a.type === 'deer') && Math.hypot(a.x - h.x, a.z - h.z) < 20);
  }

  // What the enemy fields, by kind: infantry, spearmen, archers, cavalry, siege.
  enemyMix() {
    const m = { inf: 0, spear: 0, arch: 0, cav: 0, siege: 0, n: 0 };
    for (const u of this.sim.units) {
      if (u.owner === this.pid || u.owner < 0 || u.hp <= 0) continue;
      const d = UNITS[u.type];
      if (!d || d.animal || u.type === 'villager' || d.naval || !d.atk) continue;
      m.n++;
      if (d.cls.includes('spear')) { m.spear++; m.inf++; } else if (d.cls.includes('infantry')) m.inf++;
      else if (d.cls.includes('archer')) m.arch++;
      else if (d.cls.includes('cavalry')) m.cav++;
      else if (d.cls.includes('siege')) m.siege++;
    }
    return m;
  }

  // Hard: more Town Centers in the Castle Age, by the gold and the woods, and production to match
  // the economy (the barracks and first range come from the common build order above).
  expand(p, mine, all, done, vilN) {
    const s = this.sim, res = p.res;
    const tcs = all('town_center').length;
    if (p.age >= 2 && tcs < 3 && vilN >= 30 && res.wood >= 275 && res.stone >= 100 && all('town_center').every((b) => b.built >= 1)) {
      // a spot 12-20 tiles out, by the nearest gold or wood that no Town Center covers yet
      const cover = (x, z) => all('town_center').some((b) => Math.hypot(b.x - x, b.z - z) < 11);
      let spot = null;
      for (const kind of ['gold', 'wood']) {
        let best = null, bd = 26;
        for (const r of s.resources.values()) {
          if (RESOURCES[r.type].res !== kind || cover(r.x, r.z)) continue;
          const d = Math.hypot(r.x - this.home.x, r.z - this.home.z);
          if (d > 10 && d < bd) { bd = d; best = r; }
        }
        if (best) { spot = best; break; }
      }
      if (spot) this.build('town_center', spot.x, spot.z, 4, mine.vils);
    }
    // production grows with the economy: about one building per twelve villagers
    const v = vilN;
    const want = p.age >= 3
      ? { archery_range: 2 + (v >= 70), stable: 2 + (v >= 75), barracks: 1 + (v >= 60), siege_workshop: 1 }
      : p.age >= 2 ? { stable: 1 + (v >= 48), archery_range: 1 + (v >= 42), barracks: 1, siege_workshop: v >= 45 ? 1 : 0 } : {};
    for (const [t, n] of Object.entries(want)) {
      if (all(t).length < n && res.wood >= BUILDINGS[t].cost.wood + 50) {
        this.build(t, this.home.x, this.home.z, 9, mine.vils);
        break;
      }
    }
  }

  // Hard's campaign: attack only with the upper hand, at the enemy's economy; raid the woodcutters
  // and miners with a few knights; pull back and regroup when a fight turns.
  campaign(p, mine, idleArmy) {
    const s = this.sim;
    const st = standing(s);
    const rivals = s.players.filter((q) => q.alive && q.id !== this.pid);
    if (!rivals.length) return;
    const foeId = rivals.reduce((a, q) => (Math.hypot(this.homes(q.id).x - this.home.x, this.homes(q.id).z - this.home.z) <
      Math.hypot(this.homes(a.id).x - this.home.x, this.homes(a.id).z - this.home.z) ? q : a)).id;
    const val = (list) => list.reduce((n, u) => n + worth(UNITS[u.type].cost) * Math.max(0.2, u.hp / UNITS[u.type].hp), 0);
    const raiders = new Set(this.raiders || []);
    const field = mine.army.filter((u) => !raiders.has(u.id) && !UNITS[u.type].monk);

    // pull back: our fighters out there are losing (enemies close by worth far more than we are)
    const out = field.filter((u) => Math.hypot(u.x - this.home.x, u.z - this.home.z) > 22);
    if (out.length >= 3 && s.tickN % 20 === 0) {
      const cx = out.reduce((n, u) => n + u.x, 0) / out.length, cz = out.reduce((n, u) => n + u.z, 0) / out.length;
      const near = s.units.filter((u) => u.owner >= 0 && u.owner !== this.pid && UNITS[u.type].atk && u.type !== 'villager' && Math.hypot(u.x - cx, u.z - cz) < 12);
      if (val(near) > val(out) * 1.6) {
        this.cmd({ c: 'move', ids: out.map((u) => u.id), x: this.home.x, z: this.home.z });
        this.lastAttackTick = s.tickN;
        this.regroupUntil = s.tickN + 20 * 40;
      }
    }

    // raids: from the Castle Age, up to five knights after the enemy's villagers away from towers
    if (p.age >= 2) {
      const knights = mine.army.filter((u) => baseType(u.type) === 'knight');
      let band = knights.filter((u) => raiders.has(u.id));
      const worn = band.length && band.reduce((n, u) => n + u.hp / UNITS[u.type].hp, 0) / band.length < 0.45;
      if (worn || band.length < 2 && this.raidOut) {
        if (band.length) this.cmd({ c: 'move', ids: band.map((u) => u.id), x: this.home.x, z: this.home.z });
        this.raiders = [];
        this.raidOut = false;
        this.raidRest = s.tickN + 20 * 45;
      } else if (!this.raidOut && knights.length >= 8 && s.tickN > (this.raidRest || 0)) {
        band = knights.filter((u) => u.hp > UNITS[u.type].hp * 0.8).slice(0, 5);
        const prey = this.softTarget(foeId);
        if (band.length >= 4 && prey) {
          this.raiders = band.map((u) => u.id);
          this.raidOut = true;
          this.cmd({ c: 'move', ids: this.raiders, x: prey.x, z: prey.z, amove: true });
        }
      } else if (this.raidOut && band.some((u) => u.order.type === 'idle')) {
        const prey = this.softTarget(foeId);
        if (prey) this.cmd({ c: 'move', ids: band.filter((u) => u.order.type === 'idle').map((u) => u.id), x: prey.x, z: prey.z, amove: true });
      }
    }

    // the main army: out when it clearly outweighs the enemy's, at its economy first
    const minSize = [0, 8, 14, 20][p.age] || 8;
    const ticksSince = s.tickN - (this.lastAttackTick || 0);
    const mineVal = val(field), theirs = st[foeId].army;
    const strong = field.length >= minSize && mineVal >= theirs * 1.3;
    const maxed = p.pop >= Math.min(p.cap, 190) - 5 && field.length >= minSize;
    // the enemy's army is nearly gone: go for its Town Center with everything, rams included
    const finish = field.length >= minSize && theirs < mineVal * 0.33;
    if ((strong || maxed) && ticksSince > 20 * 50 && s.tickN > (this.regroupUntil || 0)) {
      const target = (finish && this.enemyBase(foeId)) || this.softTarget(foeId, true) || this.enemyTarget();
      if (target) {
        this.wave++;
        this.lastAttackTick = s.tickN;
        this.cmd({ c: 'move', ids: field.map((u) => u.id), x: target.x, z: target.z, amove: true });
      }
    } else if (idleArmy.length && ticksSince > 20 * 30) {
      // gather idle troops in front of the base, towards the enemy
      const h = this.homes(foeId);
      const dx = h.x - this.home.x, dz = h.z - this.home.z, d = Math.hypot(dx, dz) || 1;
      const rx = this.home.x + (dx / d) * 8, rz = this.home.z + (dz / d) * 8;
      const far = idleArmy.filter((u) => !raiders.has(u.id) && Math.hypot(u.x - rx, u.z - rz) > 4);
      if (far.length) this.cmd({ c: 'move', ids: far.map((u) => u.id), x: rx, z: rz });
    }
    // an attack under way: soldiers left idle out there push on to the next target
    if (this.wave > 0 && ticksSince < 20 * 120) {
      const lost = field.filter((u) => u.order.type === 'idle' && Math.hypot(u.x - this.home.x, u.z - this.home.z) > 25);
      const target = (finish && this.enemyBase(foeId)) || this.softTarget(foeId, true) || this.enemyTarget();
      if (lost.length && target) this.cmd({ c: 'move', ids: lost.map((u) => u.id), x: target.x, z: target.z, amove: true });
    }
  }

  // the enemy's nearest Town Center (or castle, or any building)
  enemyBase(pid) {
    let best = null, bd = Infinity;
    for (const b of this.sim.buildings) {
      if (b.owner !== pid || b.hp <= 0) continue;
      const d = Math.hypot(b.x - this.home.x, b.z - this.home.z) - (b.type === 'town_center' ? 30 : b.type === 'castle' ? 20 : 0);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // where player pid's base is: its first Town Center, else its start
  homes(pid) {
    const tc = this.sim.buildings.find((b) => b.owner === pid && b.type === 'town_center');
    return tc || this.sim.homes?.[pid] || { x: this.sim.size / 2, z: this.sim.size / 2 };
  }

  // The enemy's soft spot: villagers working away from its Town Centers and towers (wood, gold,
  // stone), else (army) its economic buildings, else nothing.
  softTarget(pid, army = false) {
    const s = this.sim;
    const guards = s.buildings.filter((b) => b.owner === pid && BUILDINGS[b.type].attack && b.built >= 1);
    let best = null, bd = Infinity;
    for (const u of s.units) {
      if (u.owner !== pid || u.type !== 'villager' || u.hp <= 0) continue;
      if (guards.some((b) => Math.hypot(b.x - u.x, b.z - u.z) < BUILDINGS[b.type].attack.range + 3)) continue;
      const d = Math.hypot(u.x - this.home.x, u.z - this.home.z);
      if (d < bd) { bd = d; best = u; }
    }
    if (best || !army) return best;
    for (const b of s.buildings) {
      if (b.owner !== pid || !['lumber_camp', 'mining_camp', 'mill', 'town_center'].includes(b.type)) continue;
      const d = Math.hypot(b.x - this.home.x, b.z - this.home.z) + (b.type === 'town_center' ? 12 : 0);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  enemyTarget() {
    let best = null, bd = Infinity;
    for (const b of this.sim.buildings) {
      if (b.owner === this.pid || b.owner < 0) continue;
      const d = Math.hypot(b.x - this.home.x, b.z - this.home.z) + (b.type === 'town_center' ? -10 : 0);
      if (d < bd) { bd = d; best = b; }
    }
    if (best) return best;
    for (const u of this.sim.units) if (u.owner !== this.pid) return u;
    return null;
  }

  nearestOf(list, from, maxD = 60) {
    let b = null, bd = maxD;
    for (const e of list) { const d = Math.hypot(e.x - from.x, e.z - from.z); if (d < bd) { bd = d; b = e; } }
    return b;
  }

  // The opening tricks a strong player uses to keep the Town Center busy: the home sheep pushed
  // under the Town Center, stray sheep (found by the scout) walked home, and both boars lured to
  // the Town Center to be killed there, so every load of food is a step from the drop-off.
  opening(p, mine) {
    const s = this.sim, tc = (mine.b.town_center || []).find((b) => b.built >= 1);
    if (!tc || p.age > 0) return;
    if (!this.pen) {
      const ax = Math.sign(tc.x - s.size / 2) || 1, az = Math.sign(tc.z - s.size / 2) || 1;
      this.pen = { x: tc.x + ax * 3, z: tc.z + az * 3 };
    }
    const pen = this.pen, d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    const sheep = (mine.sheep || []).filter((a) => a.hp > 0);
    const strays = sheep.filter((a) => d(a, pen) > 4 && a.order.type === 'idle' && !mine.vils.some((u) => u.order.target === a.id));
    if (strays.length) this.cmd({ c: 'move', ids: strays.map((a) => a.id), x: pen.x, z: pen.z });
    // boar lure (Hard only): once the sheep at the pen are nearly gone
    if (this.skill < 2) return;
    const L = this.lure;
    if (!L || L.phase === 'done') {
      if (L && L.phase === 'done' && L.count >= 2) return;
      // lure once the home sheep are eaten: none left near home, and the opening under way
      if (s.tickN < 20 * 90 || sheep.some((a) => d(a, this.home) < 16 && a.hp > 0) && sheep.filter((a) => d(a, pen) < 6).length > 1) return;
      if (sheep.filter((a) => d(a, this.home) < 16).length > 1) return;
      const boar = this.nearestOf(s.units.filter((a) => a.type === 'boar' && a.owner < 0 && a.hp > 0), tc, 30);
      const lurer = boar && this.nearestOf(mine.vils.filter((v) => v.order.type !== 'build' && (v.order.res === 'food' || v.order.type === 'hunt' || v.order.type === 'idle')), boar);
      if (boar && lurer && d(boar, tc) > 6) {
        this.lure = { boar: boar.id, lurer: lurer.id, phase: 'shoot', count: (L ? L.count : 0) + 1 };
        this.cmd({ c: 'target', ids: [lurer.id], target: boar.id });
      }
      return;
    }
    const boar = s.ents.get(L.boar), lurer = s.ents.get(L.lurer);
    if (!boar || boar.hp <= 0 || !lurer || lurer.hp <= 0) { L.phase = 'done'; return; }
    if (L.phase === 'shoot' && boar.hp < UNITS.boar.hp) { this.cmd({ c: 'move', ids: [lurer.id], x: pen.x, z: pen.z }); L.phase = 'run'; }
    else if (L.phase === 'run' && d(boar, tc) < 6) {
      const crew = mine.vils.filter((v) => v !== lurer && v.order.type !== 'build' && (v.order.res === 'food' || v.order.type === 'idle'))
        .sort((a, b) => d(a, boar) - d(b, boar)).slice(0, 4);
      this.cmd({ c: 'target', ids: [lurer.id, ...crew.map((v) => v.id)], target: boar.id });
      L.phase = 'kill';
    } else if (L.phase === 'run' && boar.order.type !== 'attack') { this.cmd({ c: 'target', ids: [lurer.id], target: boar.id }); L.phase = 'shoot'; }
  }

  nearestRes(res, x, z, maxD = 40) {
    let best = null, bd = maxD;
    for (const r of this.sim.resources.values()) {
      if (RESOURCES[r.type].res !== res || RESOURCES[r.type].water) continue;
      const d = Math.hypot(r.x - x, r.z - z);
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  }

  assignVillagers(vils, p) {
    const counts = { food: 0, wood: 0, gold: 0, stone: 0 };
    const idle = [];
    for (const v of vils) {
      if (v.order.type === 'gather') counts[v.order.res]++;
      else if (v.order.type === 'hunt') counts.food++;
      else if (v.order.type === 'idle') idle.push(v);
    }
    // a hoard of one resource while another runs dry: every 30 s send a few of the hoard's
    // gatherers back to be reassigned (they go idle and are picked up below next time)
    const stock = { food: p.res.food, wood: p.res.wood, gold: p.res.gold, stone: p.res.stone };
    const s = this.sim;
    if (s.tickN - (this.lastRebalance || 0) > 600) {
      this.lastRebalance = s.tickN;
      const rich = Object.keys(stock).filter((r) => stock[r] > 1000).sort((a, b) => stock[b] - stock[a])[0];
      const poor = ['food', 'wood'].filter((r) => stock[r] < 150);
      if (rich && poor.length) {
        const movers = vils.filter((v) => v.order.type === 'gather' && v.order.res === rich).slice(0, 3);
        if (movers.length) this.cmd({ c: 'stop', ids: movers.map((v) => v.id) });
      }
    }
    if (!idle.length) return;
    const ratio = p.age === 0 && this.skill < 2 ? DARK_RELAXED : this.skill === 2 && p.age >= 2 ? HARD_LATE : this.skill === 2 && p.age === 1 ? HARD_FEUDAL : RATIOS[p.age];
    const n = vils.length;
    // lean towards what is short and away from what is piling up (+2 at none in stock, -6 at 1500)
    const lean = (r) => (300 - Math.min(stock[r], 1500)) / 150;
    for (const v of idle) {
      let pick = 'food', worst = -Infinity;
      for (const r in ratio) {
        if (ratio[r] <= 0 && (stock[r] > 200 || p.age === 0)) continue;
        const deficit = ratio[r] * n - counts[r] + (this.prefer === r ? 3 : 0) + lean(r);
        if (deficit > worst) { worst = deficit; pick = r; }
      }
      if (this.prefer === pick) this.prefer = null;
      let t = null;
      if (pick === 'food') {
        // a carcass or a sheep takes about six; the rest go to berries and farms instead of queueing
        const on = (e) => vils.filter((u) => u.order.target === e.id).length;
        const home = this.pen || this.home;
        t = this.nearestOf([...this.sim.resources.values()].filter((r) => r.type === 'carcass' && r.amount > 0 && on(r) < 6), home, 25);
        if (!t) t = this.nearestOf(this.sim.units.filter((a) => a.type === 'sheep' && a.owner === this.pid && a.hp > 0 && on(a) < 6), home, 16);
        if (!t) t = this.nearestOf(this.sim.units.filter((a) => a.type === 'boar' && a.owner < 0 && a.hp > 0 && on(a) < 6), home, 8);
        // Hard keeps at most seven on the berries: the rest farm
        const berryCrowd = this.skill === 2 && vils.filter((u) => u.order.type === 'gather' && this.sim.ents.get(u.order.target)?.type === 'berry').length >= 7;
        if (!t && !berryCrowd) t = this.sim.findResource(v, 'food', false, this.home.x, this.home.z, 16);
        if (!t) t = this.sim.findResource(v, 'food', true, this.home.x, this.home.z, 25);
      }
      if (!t) t = this.nearestRes(pick, v.x, v.z, 45);
      if (!t) { pick = 'wood'; t = this.nearestRes('wood', v.x, v.z, 60); }
      if (t) {
        counts[pick]++;
        this.cmd({ c: 'target', ids: [v.id], target: t.id });
      }
    }
  }

  // A dock on the nearest shore that fits one.
  buildDock(vils) {
    const s = this.sim;
    if (!vils.length || !canAfford(s.players[this.pid].res, BUILDINGS.dock.cost)) return false;
    if (s.tickN < (this.noDockUntil || 0)) return false; // no water near home last time we looked
    let spot = null, bd = 26;
    const hx = Math.floor(this.home.x), hz = Math.floor(this.home.z);
    for (let z = hz - 26; z <= hz + 26; z++)
      for (let x = hx - 26; x <= hx + 26; x++) {
        const d = Math.hypot(x + 1.5 - this.home.x, z + 1.5 - this.home.z);
        if (d < bd && s.canPlace('dock', x, z)) { bd = d; spot = [x, z]; }
      }
    if (!spot) { this.noDockUntil = s.tickN + 1200; return false; }
    let builder = null, best = Infinity;
    for (const v of vils) {
      const d = Math.hypot(v.x - spot[0], v.z - spot[1]) + (v.order.type === 'build' ? 100 : v.order.type === 'idle' ? -30 : 0);
      if (d < best) { best = d; builder = v; }
    }
    this.cmd({ c: 'build', type: 'dock', tx: spot[0], tz: spot[1], ids: [builder.id] });
    return true;
  }

  // Find a spot near (x, z) and order a villager to build there.
  build(type, x, z, minR, vils, tight = false) {
    if (!vils.length) return false;
    const s = this.sim;
    const p = s.players[this.pid];
    const def = BUILDINGS[type];
    if (!canAfford(p.res, def.cost)) return false;
    const size = def.size;
    const margin = tight ? 0 : 1;
    const ok = (tx, tz) => {
      if (!s.canPlace(type, tx, tz)) return false;
      if (!margin) return true;
      for (let zz = tz - 1; zz <= tz + size; zz++)
        for (let xx = tx - 1; xx <= tx + size; xx++) {
          if (!s.inBounds(xx, zz)) return false;
          const c = s.grid[zz * s.size + xx];
          if (c === 3) return false; // keep a gap between buildings
        }
      return true;
    };
    const cx = Math.floor(x - size / 2), cz = Math.floor(z - size / 2);
    let spot = null;
    for (let r = Math.max(1, minR - 3); r <= minR + 12 && !spot; r++) {
      const cands = [];
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (ok(cx + dx, cz + dz)) cands.push([cx + dx, cz + dz]);
        }
      if (cands.length) spot = cands[Math.floor(Math.random() * cands.length)];
    }
    if (!spot) return false;
    // choose a builder: idle first, then the closest wood or food gatherer
    const sx = spot[0] + size / 2, sz = spot[1] + size / 2;
    let builder = null, bd = Infinity;
    for (const v of vils) {
      const busy = v.order.type === 'build' ? 100 : v.order.type === 'idle' ? -30 : 0;
      const d = Math.hypot(v.x - sx, v.z - sz) + busy;
      if (d < bd) { bd = d; builder = v; }
    }
    if (!builder) return false;
    this.cmd({ c: 'build', type, tx: spot[0], tz: spot[1], ids: [builder.id] });
    return true;
  }
}
