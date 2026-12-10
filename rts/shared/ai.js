// A simple scripted computer opponent. It plays through sim.command(),
// the same interface human players use, so it cannot cheat.

import { UNITS, BUILDINGS, TECHS, RESOURCES, canAfford } from './defs.js';

const RATIOS = [
  { food: 0.5, wood: 0.4, gold: 0.1, stone: 0 },        // Dark Age
  { food: 0.42, wood: 0.3, gold: 0.22, stone: 0.06 },   // Feudal Age
  { food: 0.42, wood: 0.24, gold: 0.3, stone: 0.04 },   // Castle Age
  { food: 0.4, wood: 0.22, gold: 0.34, stone: 0.04 },   // Imperial Age
];
// next age: the tech, how many villagers first, and the building that must stand
const NEXT_AGE = [['feudal_age', 18, 'barracks'], ['castle_age', 26, 'archery_range'], ['imperial_age', 30, 'stable']];

export class AI {
  constructor(sim, pid) {
    this.sim = sim;
    this.pid = pid;
    this.wave = 0;
    this.lastAttackTick = 0;
    this.defending = false;
  }

  cmd(c) { this.sim.command(this.pid, c); }

  update() {
    const s = this.sim;
    const p = s.players[this.pid];
    if (!p.alive) return;
    const mine = { units: [], vils: [], army: [], b: {} };
    for (const u of s.units) {
      if (u.owner !== this.pid) continue;
      if (UNITS[u.type].animal) { if (u.type === 'sheep') (mine.sheep ||= []).push(u); continue; }
      mine.units.push(u);
      if (u.type === 'villager') mine.vils.push(u);
      else if (u.type === 'scout') mine.scouts = (mine.scouts || []).concat(u);
      else mine.army.push(u);
    }
    for (const b of s.buildings) {
      if (b.owner !== this.pid) continue;
      (mine.b[b.type] ||= []).push(b);
    }
    const all = (t) => mine.b[t] || [];
    const done = (t) => all(t).filter((b) => b.built >= 1);
    const tc = done('town_center')[0] || all('town_center')[0];
    this.home = tc ? { x: tc.x, z: tc.z } : this.home || (mine.units[0] && { x: mine.units[0].x, z: mine.units[0].z });
    if (!this.home) return;
    const res = p.res;

    // --- scout: ride a loop around the home area, then across the map ---
    for (const sc of mine.scouts || []) {
      if (sc.order.type !== 'idle') continue;
      this.scoutStep = (this.scoutStep || 0) + 1;
      const S = s.size, k = this.scoutStep;
      const pts = [[0.2, 0.5], [0.5, 0.2], [0.5, 0.5], [0.8, 0.5], [0.5, 0.8], [0.35, 0.35], [0.65, 0.65]];
      const [fx, fz] = pts[k % pts.length];
      this.cmd({ c: 'move', ids: [sc.id], x: fx * S, z: fz * S });
    }
    const queued = (t) => s.buildings.filter((b) => b.owner === this.pid).reduce((n, b) => n + b.queue.filter((q) => q.type === t).length, 0);

    // --- villagers ---
    const vilTarget = p.age === 0 ? 22 : 32;
    if (tc && tc.built >= 1 && tc.queue.length < 2 && mine.vils.length + queued('villager') < vilTarget && canAfford(res, UNITS.villager.cost)) {
      this.cmd({ c: 'train', id: tc.id, type: 'villager' });
    }

    // --- houses ---
    const housesBuilding = all('house').filter((b) => b.built < 1).length;
    const prodBuildings = done('barracks').length + done('archery_range').length + done('stable').length + 1;
    if (p.cap < 200 && p.cap - p.pop <= 2 + prodBuildings * 1.5 && housesBuilding < (p.pop > 30 ? 2 : 1) && res.wood >= 25) {
      this.build('house', this.home.x, this.home.z, 5, mine.vils);
    }

    // --- economy buildings ---
    const vilN = mine.vils.length;
    if (vilN >= 5 && !all('lumber_camp').length && res.wood >= 100) {
      const t = this.nearestRes('wood', this.home.x, this.home.z);
      if (t) this.build('lumber_camp', t.x, t.z, 2, mine.vils);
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
    if (p.age >= 1) {
      if (!all('archery_range').length && res.wood >= 175) this.build('archery_range', this.home.x, this.home.z, 8, mine.vils);
      else if (!all('stable').length && res.wood >= 175 && all('archery_range').length && p.age >= 2) this.build('stable', this.home.x, this.home.z, 8, mine.vils);
      else if (all('barracks').length < 2 && vilN >= 26 && res.wood >= 250) this.build('barracks', this.home.x, this.home.z, 9, mine.vils);
    }

    // --- farms when berries run low ---
    const berries = this.nearestRes('food', this.home.x, this.home.z, 14);
    const farms = all('farm').length;
    const foodVils = mine.vils.filter((v) => v.order.type === 'gather' && v.order.res === 'food').length;
    const wantFarms = berries ? 0 : Math.max(foodVils, Math.ceil(vilN * RATIOS[p.age].food));
    if (farms < wantFarms && res.wood >= 60 + (farms > 4 ? 40 : 0)) {
      const near = done('mill')[0] || tc;
      if (near) this.build('farm', near.x, near.z, 3, mine.vils, true);
    }

    // --- research ---
    const next = NEXT_AGE[p.age];
    const agingUp = next && p.researching.has(next[0]);
    if (tc && tc.built >= 1 && next && !agingUp && vilN >= next[1] && canAfford(res, TECHS[next[0]].cost) && done(next[2]).length) {
      this.cmd({ c: 'research', id: tc.id, tech: next[0] });
    }
    const tryTech = (bt, tech, buffer = 50) => {
      const b = done(bt)[0];
      const td = TECHS[tech];
      if (!b || p.techs.has(tech) || p.researching.has(tech) || p.age < (td.age || 0)) return;
      const c = Object.fromEntries(Object.entries(td.cost).map(([k, v]) => [k, v + buffer]));
      if (canAfford(res, c)) this.cmd({ c: 'research', id: b.id, tech });
    };
    if (p.age >= 1 || vilN >= 20) {
      tryTech('lumber_camp', 'double_axe');
      tryTech('town_center', 'wheelbarrow', 100);
      tryTech('mill', 'crop_rotation', 100);
      tryTech('barracks', 'forging', 100);
      tryTech('archery_range', 'fletching', 100);
      tryTech('mining_camp', 'gold_mining', 150);
      tryTech('barracks', 'chain_mail', 150);
      tryTech('archery_range', 'bodkin_arrow', 150);
      tryTech('stable', 'barding', 150);
      tryTech('barracks', 'blast_furnace', 200);
      tryTech('archery_range', 'bracer', 200);
    }

    // --- military production ---
    const reserve = next && !agingUp && vilN >= next[1] - 2 && done(next[2]).length ? TECHS[next[0]].cost : {};
    const spare = (cost) => canAfford(res, Object.fromEntries(Object.entries(cost).map(([k, v]) => [k, v + (reserve[k] || 0)])));
    const enemyKnights = s.units.filter((u) => u.owner !== this.pid && u.type === 'knight').length;
    for (const b of done('barracks')) {
      if (b.queue.length >= 2) continue;
      const pick = enemyKnights > 2 || res.gold < 40 ? 'spearman' : (Math.random() < 0.55 ? 'swordsman' : 'spearman');
      if (spare(UNITS[pick].cost)) this.cmd({ c: 'train', id: b.id, type: pick });
    }
    for (const b of done('archery_range')) if (b.queue.length < 2 && spare(UNITS.archer.cost)) this.cmd({ c: 'train', id: b.id, type: 'archer' });
    for (const b of done('stable')) if (p.age >= 2 && b.queue.length < 2 && spare(UNITS.knight.cost)) this.cmd({ c: 'train', id: b.id, type: 'knight' });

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
      if (u.owner === this.pid || u.owner < 0) continue;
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

    // --- attack waves ---
    const waveSize = 6 + this.wave * 3;
    const ticksSince = s.tickN - this.lastAttackTick;
    if (mine.army.length >= waveSize && ticksSince > 20 * 60) {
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

  nearestRes(res, x, z, maxD = 40) {
    let best = null, bd = maxD;
    for (const r of this.sim.resources.values()) {
      if (RESOURCES[r.type].res !== res) continue;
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
    if (!idle.length) return;
    const ratio = RATIOS[p.age];
    const n = vils.length;
    for (const v of idle) {
      let pick = 'food', worst = -Infinity;
      for (const r in ratio) {
        const deficit = ratio[r] * n - counts[r] + (this.prefer === r ? 3 : 0);
        if (deficit > worst) { worst = deficit; pick = r; }
      }
      if (this.prefer === pick) this.prefer = null;
      let t = null;
      if (pick === 'food') {
        // shepherd first: our sheep near home
        for (const a of this.sim.units) {
          if (a.type === 'sheep' && a.owner === this.pid && Math.hypot(a.x - this.home.x, a.z - this.home.z) < 16) { t = a; break; }
        }
        if (!t) t = this.sim.findResource(v, 'food', false, this.home.x, this.home.z, 16);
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
