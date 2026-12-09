// Headless check: two AIs play each other; prints a summary per game minute.
import { Sim } from './sim.js';
import { TICK_RATE } from './defs.js';

const seed = Number(process.argv[2] || 12345);
const minutes = Number(process.argv[3] || 25);
const sim = new Sim({ seed, players: [{ name: 'AI 1', ai: true }, { name: 'AI 2', ai: true }] });
const t0 = Date.now();
let snapBytes = 0, snaps = 0;
for (let t = 1; t <= minutes * 60 * TICK_RATE; t++) {
  sim.tick();
  if (t % 2 === 0) { const s = JSON.stringify(sim.snapshot()); if (t > 40) { snapBytes += s.length; snaps++; } }
  if (t % (60 * TICK_RATE) === 0) {
    const line = sim.players.map((p) => {
      const b = {};
      for (const e of sim.buildings) if (e.owner === p.id) b[e.type] = (b[e.type] || 0) + 1;
      const army = sim.units.filter((u) => u.owner === p.id && u.type !== 'villager').length;
      return `${p.name}: pop ${p.pop}/${p.cap} army ${army} age ${p.age} res ${Object.values(p.res).map(Math.floor).join('/')} bld ${Object.entries(b).map(([k, v]) => k.slice(0, 4) + v).join(',')} k${p.stats.killed}`;
    }).join(' | ');
    console.log(`min ${t / 1200}: ${line}`);
  }
  if (sim.over) { console.log(`GAME OVER at ${(t / 1200).toFixed(1)} min, winner ${sim.winner}`); break; }
}
console.log(`sim ms per tick: ${((Date.now() - t0) / sim.tickN).toFixed(2)}, avg snapshot ${(snapBytes / snaps / 1024).toFixed(1)} KB`);
