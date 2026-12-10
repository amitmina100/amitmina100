// Villager benchmark: 10, 20, 50, 100 and 200 villagers working a full economy for a few minutes of
// game time, with the villager engine and (with --legacy or --compare) the old gatherer.
//   node test/vilbench.mjs [--compare] [--legacy] [--seconds 240] [--sizes 10,20,50]
import { economy, measure } from './scenario.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const sizes = arg('--sizes', '10,20,50,100,200').split(',').map(Number);
const seconds = Number(arg('--seconds', 240));
const modes = process.argv.includes('--compare') ? [true, false] : [process.argv.includes('--legacy')];

const cols = ['villagers', 'perVilMin', 'travelPerTrip', 'walkPct', 'workPct', 'idlePct', 'congestion', 'collisionsPerVilMin', 'deposits', 'abandoned', 'completion', 'built', 'msPerTick'];
console.log(`${seconds} s of game time per run. perVilMin: resources per villager-minute; travelPerTrip: seconds walking per deposit;`);
console.log('congestion: other villagers within 0.8 tiles; collisions: overlapping pairs per villager-minute; completion: deposits / (deposits + tasks abandoned).\n');
console.log(['engine', ...cols].map((c) => c.padStart(12)).join(''));
for (const n of sizes) {
  for (const legacy of modes) {
    const sc = economy(n, { legacy, seconds });
    const t0 = performance.now();
    const r = measure(sc);
    r.msPerTick = +((performance.now() - t0) / (seconds * 20)).toFixed(2);
    console.log([legacy ? 'legacy' : 'engine', ...cols.map((c) => r[c])].map((v) => String(v).padStart(12)).join(''));
  }
}
