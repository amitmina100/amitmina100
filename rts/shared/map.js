// Deterministic map generation: the server and every client build the same
// map from the same seed, so only the seed is sent over the network.

export const MAP_SIZE = 96;
export const WATER_LEVEL = 0;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise(rnd) {
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) { perm[i] = i; vals[i] = rnd(); }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const lat = (x, y) => vals[perm[(perm[x & 255] + y) & 511]];
  const sm = (t) => t * t * (3 - 2 * t);
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = sm(xf), v = sm(yf);
    const a = lat(xi, yi), b = lat(xi + 1, yi), c = lat(xi, yi + 1), d = lat(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  return (x, y, oct = 4) => {
    let s = 0, amp = 1, f = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      s += noise(x * f, y * f) * amp;
      norm += amp; amp *= 0.5; f *= 2;
    }
    return s / norm;
  };
}

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function generateMap(seed, size = MAP_SIZE) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const m = tryGenerate((seed + attempt * 7919) >>> 0, size);
    if (m) { m.seed = seed; return m; }
  }
  throw new Error('map generation failed');
}

function tryGenerate(seed, size) {
  const rnd = mulberry32(seed);
  const fbm = makeNoise(rnd);
  const ox1 = rnd() * 100, oz1 = rnd() * 100, ox2 = rnd() * 100, oz2 = rnd() * 100;
  const S = size;
  const starts = [{ x: 17, z: 17 }, { x: S - 17, z: S - 17 }];

  // Raw fields at vertex positions; made point-symmetric around the centre
  // so both players get a mirrored, fair map.
  const V = S + 1;
  const raw = (x, z) => {
    const h = (fbm(x / 22 + ox1, z / 22 + oz1, 4) - 0.5) * 4.2 + 1.0;
    const lake = fbm(x / 15 + ox2, z / 15 + oz2, 3);
    return { h, lake };
  };
  // A fishing lake beside each base (mirrored), off to one side of the road between them, so
  // every map has water for a Dock. Its own random stream keeps the rest of the map unchanged.
  const lr = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  const lside = lr() < 0.5 ? 1 : -1;
  const la = Math.PI / 4 + lside * (Math.PI / 2 + (lr() - 0.5) * 0.8), ld = 15 + lr() * 3, LR = 6.5;
  const clampL = (v) => Math.max(LR + 2, Math.min(S - LR - 2, v));
  const lake0 = { x: clampL(starts[0].x + Math.cos(la) * ld), z: clampL(starts[0].z + Math.sin(la) * ld) };
  const lakes = [lake0, { x: S - lake0.x, z: S - lake0.z }];
  const heights = new Float32Array(V * V);
  for (let z = 0; z < V; z++) {
    for (let x = 0; x < V; x++) {
      const a = raw(x, z), b = raw(S - x, S - z);
      let h = (a.h + b.h) / 2;
      const lake = (a.lake + b.lake) / 2;
      if (lake > 0.655) h -= (lake - 0.655) * 24;
      // flat, dry land around each start
      let d = Infinity;
      for (const s of starts) d = Math.min(d, Math.hypot(x - s.x, z - s.z));
      const k = smoothstep(9, 16, d);
      h = 0.9 * (1 - k) + h * k;
      for (const L of lakes) {
        const dl = Math.hypot(x - L.x, z - L.z);
        if (dl < LR) h -= (1 - smoothstep(LR * 0.45, LR, dl)) * 3.2;
      }
      // keep the map edge as land
      const edge = Math.min(x, z, S - x, S - z);
      if (edge < 3) h = Math.max(h, 0.4);
      heights[z * V + x] = h;
    }
  }

  const heightAt = (x, z) => sampleHeight(heights, V, x, z);

  const isWet = (tx, tz) => heightAt(tx + 0.5, tz + 0.5) < WATER_LEVEL + 0.02 &&
    Math.min(heightAt(tx + 0.25, tz + 0.25), heightAt(tx + 0.75, tz + 0.25), heightAt(tx + 0.25, tz + 0.75), heightAt(tx + 0.75, tz + 0.75)) < WATER_LEVEL + 0.06;
  // Tiles: 1 = water
  const tiles = new Uint8Array(S * S);
  for (let tz = 0; tz < S; tz++) {
    for (let tx = 0; tx < S; tx++) {
      // water where the middle of the tile is under the drawn water surface (WATER_LEVEL + 0.06),
      // so blocked tiles always look like water and dry-looking shore is walkable
      if (isWet(tx, tz)) tiles[tz * S + tx] = 1;
    }
  }

  // Fill in ponds that are small or so shallow that little water would show: they would block
  // units while looking like dry land. Their ground is raised to plain grass.
  const comp = new Int32Array(S * S).fill(-1);
  for (let start = 0; start < S * S; start++) {
    if (!tiles[start] || comp[start] >= 0) continue;
    const cells = [start];
    comp[start] = start;
    let deepest = Infinity;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k], x = i % S, z = (i / S) | 0;
      deepest = Math.min(deepest, heightAt(x + 0.5, z + 0.5));
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
        const j = nz * S + nx;
        if (tiles[j] && comp[j] < 0) { comp[j] = start; cells.push(j); }
      }
    }
    if (cells.length >= 14 && deepest < WATER_LEVEL - 0.35) continue;
    for (const i of cells) {
      tiles[i] = 0;
      const x = i % S, z = (i / S) | 0;
      for (const [vx, vz] of [[x, z], [x + 1, z], [x, z + 1], [x + 1, z + 1]]) {
        heights[vz * V + vx] = Math.max(heights[vz * V + vx], WATER_LEVEL + 0.45);
      }
    }
  }
  // tiles beside a filled pond may have changed: recompute their water flag
  for (let tz = 0; tz < S; tz++) for (let tx = 0; tx < S; tx++) {
    if (!tiles[tz * S + tx]) continue;
    if (!isWet(tx, tz)) tiles[tz * S + tx] = 0;
  }

  // Flood fill from player 0; land not connected to it becomes water.
  const reach = new Uint8Array(S * S);
  const q = [Math.floor(starts[0].z) * S + Math.floor(starts[0].x)];
  reach[q[0]] = 1;
  while (q.length) {
    const i = q.pop();
    const x = i % S, z = (i / S) | 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
      const j = nz * S + nx;
      if (!reach[j] && !tiles[j]) { reach[j] = 1; q.push(j); }
    }
  }
  if (!reach[Math.floor(starts[1].z) * S + Math.floor(starts[1].x)]) return null;
  let land = 0;
  for (let i = 0; i < S * S; i++) {
    if (!tiles[i] && !reach[i]) tiles[i] = 1;
    if (!tiles[i]) land++;
  }
  if (land < S * S * 0.7) return null;

  // Resources
  const used = new Uint8Array(S * S);
  const resources = [];
  const startDist = (x, z) => Math.min(...starts.map((s) => Math.hypot(x + 0.5 - s.x, z + 0.5 - s.z)));
  const free = (x, z, minStart = 6) =>
    x >= 1 && z >= 1 && x < S - 1 && z < S - 1 && !tiles[z * S + x] && !used[z * S + x] &&
    startDist(x, z) >= minStart;
  const place = (type, x, z) => {
    const mx = S - 1 - x, mz = S - 1 - z;
    if (!free(x, z, 0) || !free(mx, mz, 0)) return false;
    used[z * S + x] = 1; resources.push({ type, tx: x, tz: z });
    if (mx !== x || mz !== z) { used[mz * S + mx] = 1; resources.push({ type, tx: mx, tz: mz }); }
    return true;
  };
  const cluster = (type, cx, cz, count, minStart = 6, spread = 0.5) => {
    const cells = [[Math.round(cx), Math.round(cz)]];
    let placed = 0, guard = 0;
    while (placed < count && guard++ < count * 40 && cells.length) {
      const idx = Math.floor(rnd() * cells.length);
      const [x, z] = cells[idx];
      if (free(x, z, minStart) && place(type, x, z)) {
        placed++;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) cells.push([x + dx, z + dz]);
      } else if (rnd() < spread) {
        cells.splice(idx, 1);
      }
    }
    return placed;
  };

  // Per-player starting resources (placed around player 0 and mirrored).
  const s0 = starts[0];
  const base = rnd() * Math.PI * 2;
  const at = (ang, dist) => [s0.x + Math.cos(base + ang) * dist, s0.z + Math.sin(base + ang) * dist];
  const tryCluster = (type, ang, dist, count, minStart, spread) => {
    for (let i = 0; i < 12; i++) {
      const [x, z] = at(ang + (i % 2 ? 1 : -1) * i * 0.15, dist + (i % 3));
      if (cluster(type, x, z, count, minStart, spread) >= count * 0.7) return;
    }
  };
  tryCluster('berry', 0, 7.5, 6, 5, 0.2);
  tryCluster('gold', 1.9, 9, 6, 6, 0.2);
  tryCluster('stone', 3.2, 10, 5, 6, 0.2);
  tryCluster('tree', 4.4, 11, 45, 7, 0.6);
  tryCluster('tree', 1.0, 13, 25, 8, 0.6);
  tryCluster('gold', 5.4, 19, 5, 10, 0.2);

  // Animals (mirrored like everything else). AoE2-style: 4 sheep at home, more sheep
  // further out for the scout to find, two boars and a small deer herd.
  const animals = [];
  const placeAnimal = (type, x, z) => {
    x = Math.round(x); z = Math.round(z);
    const mx = S - 1 - x, mz = S - 1 - z;
    if (!free(x, z, 4) || !free(mx, mz, 4)) return false;
    used[z * S + x] = 1; used[mz * S + mx] = 1;
    animals.push({ type, x: x + 0.5, z: z + 0.5 }, { type, x: mx + 0.5, z: mz + 0.5 });
    return true;
  };
  const group = (type, ang, dist, count) => {
    for (let i = 0; i < 16; i++) {
      const [cx, cz] = at(ang + (i % 2 ? 1 : -1) * i * 0.13, dist + (i % 3) * 0.7);
      const spots = [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [2, 1], [1, 2]];
      const ok = spots.filter(([dx, dz]) => free(Math.round(cx + dx), Math.round(cz + dz), 4) &&
        free(S - 1 - Math.round(cx + dx), S - 1 - Math.round(cz + dz), 4));
      if (ok.length < count) continue;
      for (let k = 0; k < count; k++) placeAnimal(type, cx + ok[k][0], cz + ok[k][1]);
      return;
    }
  };
  group('sheep', 0.95, 6, 4);
  group('sheep', 2.6, 15, 2);
  group('sheep', 5.0, 17, 2);
  group('sheep', 3.6, 24, 2);
  group('boar', 3.9, 13, 1);
  group('boar', 0.45, 15, 1);
  group('deer', 5.9, 19, 4);

  // Fish: a few shoals in each home lake and some in any other big water, never touching
  // the shore or each other, so a fishing ship can always pull up beside one.
  const fishOk = (x, z) => {
    if (x < 1 || z < 1 || x >= S - 1 || z >= S - 1) return false;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const j = (z + dz) * S + x + dx;
      if (!tiles[j] || used[j]) return false;
    }
    return true;
  };
  const placeFish = (x, z) => {
    const mx = S - 1 - x, mz = S - 1 - z;
    if (!fishOk(x, z) || !fishOk(mx, mz) || (Math.abs(mx - x) < 2 && Math.abs(mz - z) < 2)) return false;
    used[z * S + x] = 1; used[mz * S + mx] = 1;
    resources.push({ type: 'fish', tx: x, tz: z }, { type: 'fish', tx: mx, tz: mz });
    return true;
  };
  {
    const cx = Math.floor(lake0.x), cz = Math.floor(lake0.z);
    const cands = [];
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) cands.push([cx + dx, cz + dz, Math.hypot(dx - 0.5, dz - 0.5)]);
    cands.sort((a, b) => Math.abs(a[2] - 2.6) - Math.abs(b[2] - 2.6) || a[0] - b[0] || a[1] - b[1]);
    let n = 0;
    for (const [x, z] of cands) if (n < 4 && placeFish(x, z)) n++;
    let extra = 0;
    for (let z = 1; z < S - 1; z++) for (let x = 1; x < S - 1; x++) {
      if (x + z > S - 1 || Math.hypot(x - lake0.x, z - lake0.z) < LR + 2) continue;
      if (fishOk(x, z) && rnd() < 0.04 && extra < 8 && placeFish(x, z)) extra++;
    }
  }

  // Contested resources in the middle.
  const c = S / 2;
  cluster('gold', c - 4, c + 6, 5, 0, 0.2);
  cluster('stone', c + 6, c + 3, 4, 0, 0.2);

  // Forests spread over the rest of the map.
  for (let z = 1; z < S - 1; z++) {
    for (let x = 1; x < S - 1; x++) {
      if (x + z > S - 1) continue; // other half is mirrored
      const f = (fbm(x / 9 + 50, z / 9 + 50, 3) + fbm((S - 1 - x) / 9 + 50, (S - 1 - z) / 9 + 50, 3)) / 2;
      if (f > 0.62 && startDist(x, z) > 14) place('tree', x, z);
    }
  }
  // A few lone trees for scenery, only out in the open where they block nothing.
  const blockedAt = (x, z) => x < 0 || z < 0 || x >= S || z >= S || tiles[z * S + x] || used[z * S + x];
  for (let i = 0, n = 0; i < 400 && n < 14; i++) {
    const x = 2 + Math.floor(rnd() * (S - 4)), z = 2 + Math.floor(rnd() * (S - 4));
    if (startDist(x, z) <= 10) continue;
    let clear = true;
    for (let dz = -3; dz <= 3 && clear; dz++) for (let dx = -3; dx <= 3; dx++) {
      if (blockedAt(x + dx, z + dz) || blockedAt(S - 1 - x - dx, S - 1 - z - dz)) { clear = false; break; }
    }
    if (clear && place('tree', x, z)) n++;
  }

  // Open roads: find three routes between the bases (straight, and around each side) that
  // prefer open ground, then clear trees in a band around them so armies have room to move.
  const isTree = new Uint8Array(S * S);
  for (const r of resources) if (r.type === 'tree') isTree[r.tz * S + r.tx] = 1;
  // how close each tile is to water (0..3), so roads keep to the middle of land gaps
  const wet = new Uint8Array(S * S);
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    if (!tiles[z * S + x]) continue;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
      const k = 4 - Math.max(Math.abs(dx), Math.abs(dz));
      if (k > wet[nz * S + nx]) wet[nz * S + nx] = k;
    }
  }
  const route = (via) => {
    // A* over tiles: water is impassable, trees and other resources are costly
    const goal = [Math.floor(starts[1].x), Math.floor(starts[1].z)];
    const legs = [[Math.floor(starts[0].x), Math.floor(starts[0].z)], ...via, goal];
    const path = [];
    for (let k = 0; k + 1 < legs.length; k++) {
      const [ax, az] = legs[k], [bx, bz] = legs[k + 1];
      const g = new Float32Array(S * S).fill(Infinity), from = new Int32Array(S * S).fill(-1);
      const open = [[0, az * S + ax]];
      g[az * S + ax] = 0;
      while (open.length) {
        let bi = 0;
        for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
        const [, cur] = open.splice(bi, 1)[0];
        if (cur === bz * S + bx) break;
        const cx = cur % S, cz = (cur / S) | 0;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, nz = cz + dz;
          if (nx < 1 || nz < 1 || nx >= S - 1 || nz >= S - 1) continue;
          const j = nz * S + nx;
          if (tiles[j]) continue;
          const cost = 1 + (isTree[j] ? 4 : used[j] ? 30 : 0) + wet[j] * 2;
          if (g[cur] + cost < g[j]) {
            g[j] = g[cur] + cost; from[j] = cur;
            open.push([g[j] + Math.abs(nx - bx) + Math.abs(nz - bz), j]);
          }
        }
      }
      const seg = [];
      for (let i = bz * S + bx; i >= 0 && i !== az * S + ax; i = from[i]) seg.push(i);
      path.push(...seg.reverse());
    }
    return path;
  };
  const c2 = S / 2, side = S * 0.2;
  for (const via of [[], [[Math.round(c2 - side), Math.round(c2 + side)]], [[Math.round(c2 + side), Math.round(c2 - side)]]]) {
    for (const i of route(via)) {
      const px = i % S, pz = (i / S) | 0;
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        if (dx * dx + dz * dz > 10) continue;
        for (const [x, z] of [[px + dx, pz + dz], [S - 1 - px - dx, S - 1 - pz - dz]]) {
          if (x >= 0 && z >= 0 && x < S && z < S && isTree[z * S + x] && startDist(x, z) > 15) isTree[z * S + x] = 2;
        }
      }
    }
  }
  // keep open ground round the mines out on the map, so they can be reached and fought over
  for (const r of resources) {
    if (r.type === 'tree' || startDist(r.tx, r.tz) <= 15) continue;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
      const x = r.tx + dx, z = r.tz + dz;
      if (x >= 0 && z >= 0 && x < S && z < S && isTree[z * S + x]) isTree[z * S + x] = 2;
    }
  }
  for (let i = resources.length - 1; i >= 0; i--) {
    const r = resources[i];
    if (r.type === 'tree' && isTree[r.tz * S + r.tx] === 2) { resources.splice(i, 1); used[r.tz * S + r.tx] = 0; }
  }
  // Water must leave a broad way between the bases too, or this map is rejected.
  if (!wideLandRoute(tiles, S, starts, 4)) return null;

  // Final check: trees, mines and water together must leave a route at least 5 tiles wide.
  const blockedAll = tiles.slice();
  for (const r of resources) blockedAll[r.tz * S + r.tx] = 1;
  if (!wideLandRoute(blockedAll, S, starts, 3)) return null;

  // Tree look variation (deterministic per tile).
  const variety = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) variety[i] = rnd();

  return { size: S, heights, tiles, resources, animals, starts, variety, heightAt, lakes };
}

// Is there a route between the two starts that keeps at least `w` tiles away from blocked tiles?
function wideLandRoute(tiles, S, starts, w) {
  const near = new Uint8Array(S * S);
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    if (!tiles[z * S + x]) continue;
    for (let dz = -w + 1; dz < w; dz++) for (let dx = -w + 1; dx < w; dx++) {
      const nx = x + dx, nz = z + dz;
      if (nx >= 0 && nz >= 0 && nx < S && nz < S) near[nz * S + nx] = 1;
    }
  }
  const a = Math.floor(starts[0].z) * S + Math.floor(starts[0].x), b = Math.floor(starts[1].z) * S + Math.floor(starts[1].x);
  const seen = new Uint8Array(S * S), st = [a];
  seen[a] = 1;
  while (st.length) {
    const i = st.pop();
    if (i === b) return true;
    const x = i % S, z = (i / S) | 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
      const j = nz * S + nx;
      if (!seen[j] && !near[j]) { seen[j] = 1; st.push(j); }
    }
  }
  return false;
}

export function sampleHeight(heights, V, x, z) {
  x = Math.max(0, Math.min(V - 1.001, x));
  z = Math.max(0, Math.min(V - 1.001, z));
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const h00 = heights[zi * V + xi], h10 = heights[zi * V + xi + 1];
  const h01 = heights[(zi + 1) * V + xi], h11 = heights[(zi + 1) * V + xi + 1];
  return (h00 * (1 - xf) + h10 * xf) * (1 - zf) + (h01 * (1 - xf) + h11 * xf) * zf;
}
