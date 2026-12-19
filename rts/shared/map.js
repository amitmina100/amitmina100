// Deterministic map generation: the server and every client build the same
// map from the same seed, so only the seed is sent over the network.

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

// Map layouts by player count. The map is symmetric under a group of square symmetries, so every
// start sees the same terrain and resources (turned or mirrored): a half turn for 2 players, the
// four quarter turns for 4, and all eight symmetries of the square for 8.
export const MAP_PLAYERS = [2, 4, 8];
export const MAP_SIZES = { 2: 96, 4: 136, 8: 192 };
// Map types. Highlands: rolling green country with a fishing lake by every base and woods scattered
// all over. Steppe: wide, open, dry grassland on low hills with no water; wood comes in big home
// woodlines, a few large forests and wooded edges and corners, so armies can go almost anywhere.
// Each is a mix of traits: terrain (rolling or gentle), water (lakes, a river, none), forest (scattered,
// open, dense), the home woodlines (small or big), the ground colour, and a gold basin in the middle.
// Riverlands: a broad winding river splits the map, crossed at shallow fords. Deepwood: forest
// everywhere but for clearings round the bases and wide cut roads. Gold Basin: open dry plains
// round a great gold field in the middle, ringed by woods that open towards every base.
const BIG = { 2: 120, 4: 160, 8: 200 };
export const MAP_STYLES = {
  highlands: { name: 'Highlands', sizes: MAP_SIZES, terrain: 'rolling', water: 'lakes', forest: 'scatter', home: 'small', ground: 'green' },
  steppe: { name: 'Steppe', sizes: BIG, terrain: 'gentle', water: 'none', forest: 'open', home: 'big', ground: 'dry' },
  riverlands: { name: 'Riverlands', sizes: BIG, terrain: 'gentle', water: 'river', forest: 'open', home: 'big', ground: 'green' },
  deepwood: { name: 'Deepwood', sizes: { 2: 104, 4: 144, 8: 184 }, terrain: 'rolling', water: 'none', forest: 'dense', home: 'small', ground: 'green' },
  goldbasin: { name: 'Gold Basin', sizes: BIG, terrain: 'gentle', water: 'none', forest: 'open', home: 'big', ground: 'dry', basin: true },
};
const ID = (x, z) => [x, z];
const OPS = {
  2: [ID, (x, z, M) => [M - x, M - z]],
  4: [ID, (x, z, M) => [M - x, M - z], (x, z, M) => [M - z, x], (x, z, M) => [z, M - x]],
  8: [ID, (x, z, M) => [M - x, M - z], (x, z, M) => [M - z, x], (x, z, M) => [z, M - x],
    (x, z, M) => [z, x], (x, z, M) => [M - z, M - x], (x, z, M) => [M - x, z], (x, z, M) => [x, M - z]],
};

export function generateMap(seed, { players = 2, style = 'highlands' } = {}) {
  const n = MAP_PLAYERS.includes(players) ? players : 2;
  const st = MAP_STYLES[style] ? style : 'highlands';
  for (let attempt = 0; attempt < 40; attempt++) {
    const m = tryGenerate((seed + attempt * 7919) >>> 0, MAP_STYLES[st].sizes[n], n, st);
    if (m) { m.seed = seed; m.players = n; m.style = st; return m; }
  }
  throw new Error('map generation failed');
}

// Which start each of k players gets on a map with n starts: spread evenly round the ring, so two
// players on a 4-player map face each other across it rather than sitting side by side.
export function playerStarts(map, k) {
  const n = map.starts.length;
  return Array.from({ length: Math.min(k, n) }, (_, i) => map.starts[Math.round((i * n) / Math.max(1, k)) % n]);
}

// A small binary heap of [priority, value] for the road search.
function heap() {
  const a = [];
  return {
    get size() { return a.length; },
    push(p, v) {
      a.push([p, v]);
      for (let i = a.length - 1; i > 0;) { const j = (i - 1) >> 1; if (a[j][0] <= a[i][0]) break; [a[i], a[j]] = [a[j], a[i]]; i = j; }
    },
    pop() {
      const top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && a[l][0] < a[m][0]) m = l;
          if (r < a.length && a[r][0] < a[m][0]) m = r;
          if (m === i) break;
          [a[i], a[m]] = [a[m], a[i]]; i = m;
        }
      }
      return top;
    },
  };
}

function tryGenerate(seed, size, n, style = 'highlands') {
  const T = MAP_STYLES[style];
  const gentle = T.terrain === 'gentle', lakesOn = T.water === 'lakes', river = T.water === 'river';
  const openWoods = T.forest === 'open', dense = T.forest === 'dense', bigHome = T.home === 'big';
  const rnd = mulberry32(seed);
  const fbm = makeNoise(rnd);
  const ox1 = rnd() * 100, oz1 = rnd() * 100, ox2 = rnd() * 100, oz2 = rnd() * 100;
  const S = size;
  const ops = OPS[n];
  // every image of a point under the map's symmetries (tile coords use M = S - 1, others M = S)
  const orbit = (x, z, M) => {
    const out = [];
    for (const f of ops) {
      const [a, b] = f(x, z, M);
      if (!out.some(([c, d]) => Math.abs(c - a) < 1e-6 && Math.abs(d - b) < 1e-6)) out.push([a, b]);
    }
    return out;
  };
  const c = S / 2;
  // first start: towards the low corner for 2 and 4 players; for 8, a ring at 22.5 degree offsets
  const a0 = n === 8 ? Math.PI * 1.25 + Math.PI / 8 : Math.PI * 1.25;
  const R = n === 8 ? (c - 18) / Math.sin(Math.PI * 3 / 8) : (c - 17) * Math.SQRT2;
  const starts = orbit(c + Math.cos(a0) * R, c + Math.sin(a0) * R, S)
    .map(([x, z]) => ({ x, z }))
    .sort((p, q) => Math.atan2(p.z - c, p.x - c) - Math.atan2(q.z - c, q.x - c));
  const s0i = starts.findIndex((p) => Math.abs(p.x - (c + Math.cos(a0) * R)) < 1e-6 && Math.abs(p.z - (c + Math.sin(a0) * R)) < 1e-6);
  starts.push(...starts.splice(0, s0i)); // starts[0] is the one everything is laid out around

  // Raw fields at vertex positions, averaged over the symmetries so every start gets the same land.
  const V = S + 1;
  const raw = (x, z) => {
    // gentle: broader, softer swells
    const h = gentle ? (fbm(x / 30 + ox1, z / 30 + oz1, 4) - 0.5) * 3.4 + 1.25 : (fbm(x / 22 + ox1, z / 22 + oz1, 4) - 0.5) * 4.2 + 1.0;
    const lake = fbm(x / 15 + ox2, z / 15 + oz2, 3);
    const wob = river ? fbm(x / 20 + oz2, z / 20 + ox2, 3) : 0.5; // the river's meander
    return { h, lake, wob };
  };
  // A fishing lake beside each base, off to one side of the way to the centre, so every map has
  // water for a Dock. Its own random stream keeps the rest of the map unchanged.
  const lr = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  const lside = lr() < 0.5 ? 1 : -1;
  const toC = Math.atan2(c - starts[0].z, c - starts[0].x);
  const la = toC + lside * (Math.PI / 2 + (lr() - 0.5) * 0.8), ld = 15 + lr() * 3, LR = 6.5;
  const clampL = (v) => Math.max(LR + 2, Math.min(S - LR - 2, v));
  const lake0 = { x: clampL(starts[0].x + Math.cos(la) * ld), z: clampL(starts[0].z + Math.sin(la) * ld) };
  const lakes = lakesOn ? orbit(lake0.x, lake0.z, S).map(([x, z]) => ({ x, z })) : [];
  // the river: across the map between the two bases for 2 players, a cross through the middle for
  // more, with shallow fords out along each arm
  // It winds by an odd curve g (g(-t) = -g(t), a sum of sines), which is what keeps it the same for
  // every player under the map's turns; mirrored 8-player maps keep their rivers straight.
  const wr = mulberry32((seed ^ 0x2c1b3c6d) >>> 0);
  const waves = n === 8 ? [] : [0, 1, 2].map((i) => [(2.2 + wr() * 2) / (i + 1), (Math.PI * 2 / S) * (1.2 + i * 1.3 + wr() * 0.8)]);
  const g = (t) => waves.reduce((acc, [A, k]) => acc + A * Math.sin(k * t), 0);
  const riverDist = (x, z) => {
    const u = x - c, v = z - c;
    if (n === 2) return Math.abs((u + v) / Math.SQRT2 - g((u - v) / Math.SQRT2));
    return Math.min(Math.abs(u - g(v)), Math.abs(v + g(u)));
  };
  // fords: points on the river at set distances along it (copied by the symmetries)
  const onRiver = (t) => (n === 2 ? [c + (g(t) + t) / Math.SQRT2, c + (g(t) - t) / Math.SQRT2] : [c + g(t), c + t]);
  const fords = !river ? [] : (n === 2 ? [0, S * 0.28, -S * 0.28] : [S * 0.2, S * 0.38]).flatMap((t) => orbit(...onRiver(t), S));
  const RW = 3.2, FR = 6.5;
  const heights = new Float32Array(V * V);
  for (let z = 0; z < V; z++) {
    for (let x = 0; x < V; x++) {
      let h = 0, lake = 0, wob = 0;
      for (const f of ops) { const [px, pz] = f(x, z, S); const r = raw(px, pz); h += r.h; lake += r.lake; wob += r.wob; }
      h /= ops.length; lake /= ops.length; wob /= ops.length;
      if (lake > 0.655 && lakesOn) h -= (lake - 0.655) * 24;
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
      if (!lakesOn) h = Math.max(h, 0.45); // dry land everywhere (but for the river)
      if (river) {
        const d = riverDist(x, z) + (wob - 0.5) * 3; // a little uneven in width
        const k = smoothstep(RW * 0.5, RW + 1.8, Math.abs(d));
        h = h * k + -1.1 * (1 - k);
        for (const F of fords) {
          const df = Math.hypot(x - F[0], z - F[1]);
          if (df < FR) { const kf = smoothstep(FR - 2.2, FR, df); h = Math.max(h, 0.28 * (1 - kf) + h * kf); }
        }
      }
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
  for (const st of starts) if (!reach[Math.floor(st.z) * S + Math.floor(st.x)]) return null;
  let land = 0;
  for (let i = 0; i < S * S; i++) {
    if (!tiles[i] && !reach[i]) tiles[i] = 1;
    if (!tiles[i]) land++;
  }
  if (land < S * S * 0.7) return null;

  // Resources: everything is placed at every image of its tile, so all players get the same.
  const used = new Uint8Array(S * S);
  const resources = [];
  const startDist = (x, z) => Math.min(...starts.map((s) => Math.hypot(x + 0.5 - s.x, z + 0.5 - s.z)));
  const free = (x, z, minStart = 6) =>
    x >= 1 && z >= 1 && x < S - 1 && z < S - 1 && !tiles[z * S + x] && !used[z * S + x] &&
    startDist(x, z) >= minStart;
  const place = (type, x, z) => {
    const pts = orbit(x, z, S - 1);
    if (!pts.every(([px, pz]) => free(px, pz, 0))) return false;
    for (const [px, pz] of pts) { used[pz * S + px] = 1; resources.push({ type, tx: px, tz: pz }); }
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

  // Per-player starting resources (placed around player 0 and copied to every start).
  const s0 = starts[0];
  const base = rnd() * Math.PI * 2;
  const at = (ang, dist) => [s0.x + Math.cos(base + ang) * dist, s0.z + Math.sin(base + ang) * dist];
  const tryCluster = (type, ang, dist, count, minStart, spread) => {
    for (let i = 0; i < 12; i++) {
      const [x, z] = at(ang + (i % 2 ? 1 : -1) * i * 0.15, dist + (i % 3));
      if (cluster(type, x, z, count, minStart, spread) >= count * 0.7) return;
    }
  };
  // Where things lie changes from game to game (every start still gets the same layout, turned to
  // face it), so the first minutes are spent finding them: each group's direction and distance is
  // drawn here, within the ranges a fair start needs.
  const jit = (a) => (rnd() - 0.5) * 2 * a;
  const anyway = () => rnd() * Math.PI * 2;
  tryCluster('berry', jit(0.6), 6.5 + rnd() * 2.5, 6, 5, 0.2);
  tryCluster('gold', 1.9 + jit(0.6), 8 + rnd() * 3, 7, 6, 0.2);
  tryCluster('stone', 3.2 + jit(0.6), 9 + rnd() * 3, 5, 6, 0.2);
  if (bigHome) {
    // three home woodlines: a big one close by, a second across the base and a third further out
    tryCluster('tree', 4.4 + jit(0.4), 11 + rnd() * 2, 75, 8, 0.75);
    tryCluster('tree', 0.9 + jit(0.5), 12 + rnd() * 3, 55, 8, 0.75);
    tryCluster('tree', 2.6 + jit(0.6), 17 + rnd() * 3, 40, 10, 0.7);
    tryCluster('gold', anyway(), 18 + rnd() * 5, 5, 12, 0.2);
    tryCluster('gold', anyway(), 24 + rnd() * 6, 4, 14, 0.2);
    tryCluster('stone', anyway(), 22 + rnd() * 6, 4, 14, 0.2);
  } else {
    tryCluster('tree', 4.4 + jit(0.5), 10 + rnd() * 3, 45, 7, 0.6);
    tryCluster('tree', 1.0 + jit(0.6), 12 + rnd() * 3, 25, 8, 0.6);
    tryCluster('gold', anyway(), 17 + rnd() * 5, 4, 10, 0.2);
  }

  // Animals, copied to every start like everything else. AoE2-style: 4 sheep at home, more sheep
  // further out for the scout to find, two boars and a small deer herd.
  const animals = [];
  const placeAnimal = (type, x, z) => {
    x = Math.round(x); z = Math.round(z);
    const pts = orbit(x, z, S - 1);
    if (!pts.every(([px, pz]) => free(px, pz, 4))) return false;
    for (const [px, pz] of pts) { used[pz * S + px] = 1; animals.push({ type, x: px + 0.5, z: pz + 0.5 }); }
    return true;
  };
  const group = (type, ang, dist, count) => {
    for (let i = 0; i < 16; i++) {
      const [cx, cz] = at(ang + (i % 2 ? 1 : -1) * i * 0.13, dist + (i % 3) * 0.7);
      const spots = [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [2, 1], [1, 2]];
      const ok = spots.filter(([dx, dz]) => orbit(Math.round(cx + dx), Math.round(cz + dz), S - 1).every(([px, pz]) => free(px, pz, 4)));
      if (ok.length < count) continue;
      for (let k = 0; k < count; k++) placeAnimal(type, cx + ok[k][0], cz + ok[k][1]);
      return;
    }
  };
  group('sheep', anyway(), 5.5 + rnd() * 1.5, 4);               // the home flock, on a random side
  for (let k = 0; k < 3; k++) group('sheep', anyway(), 13 + rnd() * 13, 2); // pairs for the scout to find
  group('boar', anyway(), 11 + rnd() * 7, 1);
  group('boar', anyway(), 11 + rnd() * 7, 1);
  group('deer', anyway(), 17 + rnd() * 6, 3 + Math.floor(rnd() * 3));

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
    const pts = orbit(x, z, S - 1);
    if (!pts.every(([px, pz]) => fishOk(px, pz))) return false;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      if (Math.abs(pts[i][0] - pts[j][0]) < 2 && Math.abs(pts[i][1] - pts[j][1]) < 2) return false;
    }
    for (const [px, pz] of pts) { used[pz * S + px] = 1; resources.push({ type: 'fish', tx: px, tz: pz }); }
    return true;
  };
  if (lakesOn) {
    const cx = Math.floor(lake0.x), cz = Math.floor(lake0.z);
    const cands = [];
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) cands.push([cx + dx, cz + dz, Math.hypot(dx - 0.5, dz - 0.5)]);
    cands.sort((a, b) => Math.abs(a[2] - 2.6) - Math.abs(b[2] - 2.6) || a[0] - b[0] || a[1] - b[1]);
    let k = 0;
    for (const [x, z] of cands) if (k < 4 && placeFish(x, z)) k++;
    let extra = 0;
    for (let z = 1; z < S - 1; z++) for (let x = 1; x < S - 1; x++) {
      if (lakes.some((L) => Math.hypot(x - L.x, z - L.z) < LR + 2)) continue;
      if (fishOk(x, z) && rnd() < 0.04 && extra < 8 && placeFish(x, z)) extra++;
    }
  }
  if (river) {
    // shoals strung along the river, so a dock on its bank has fishing too
    let k = 0;
    for (let z = 1; z < S - 1; z++) for (let x = 1; x < S - 1; x++) {
      if (startDist(x, z) > 18 && fishOk(x, z) && rnd() < 0.06 && k < (n === 2 ? 8 : 5) && placeFish(x, z)) k++;
    }
  }

  // Contested resources in the middle (one pile per start's share of it).
  if (T.basin) {
    // the gold basin: a great field of gold in the middle, in a chequer so every pile can be mined
    // (every other tile counting out from the middle, which every turn and mirror keeps the same)
    const M = S - 1;
    for (let z = Math.floor(c - 7); z <= c + 7; z++) for (let x = Math.floor(c - 7); x <= c + 7; x++) {
      const d = Math.hypot(x + 0.5 - c, z + 0.5 - c);
      if (d < 6 && Math.floor(Math.abs(x - M / 2)) % 2 === 0 && Math.floor(Math.abs(z - M / 2)) % 2 === 0) place('gold', x, z);
    }
    cluster('stone', c + 9, c + 2, 4, 0, 0.2);
  } else if (!river || n === 2) {
    cluster('gold', c - 4, c + 6, 4, 0, 0.2);
    cluster('stone', c + 6, c + 3, 4, 0, 0.2);
  } else {
    // the middle is where the rivers meet: the contested mines sit on the banks instead
    cluster('gold', c - 9, c - 9, 4, 0, 0.2);
    cluster('stone', c + 9, c - 9, 4, 0, 0.2);
  }

  // Forests spread over the rest of the map. Steppe: a few big forests well away from the bases,
  // and woods along the edges and in the corners, leaving the middle open.
  for (let z = 1; z < S - 1; z++) {
    for (let x = 1; x < S - 1; x++) {
      if (used[z * S + x] || startDist(x, z) <= (openWoods ? 20 : dense ? 15 : 14)) continue;
      let f = 0;
      for (const fo of ops) { const [px, pz] = fo(x, z, S - 1); f += openWoods ? fbm(px / 15 + 50, pz / 15 + 50, 3) : fbm(px / 9 + 50, pz / 9 + 50, 3); }
      f /= ops.length;
      if (dense) {
        // deepwood: trees nearly everywhere, with the odd glade
        if (f > 0.4) place('tree', x, z);
      } else if (T.basin && Math.abs(Math.hypot(x + 0.5 - c, z + 0.5 - c) - 13 - (f - 0.5) * 6) < 2.2) {
        // the ring of woods round the basin, open towards each base
        const a = Math.atan2(z + 0.5 - c, x + 0.5 - c);
        const gap = starts.some((st) => { let da = Math.abs(a - Math.atan2(st.z - c, st.x - c)); if (da > Math.PI) da = 2 * Math.PI - da; return da < 0.33; });
        if (!gap) place('tree', x, z);
      } else if (openWoods) {
        const edge = Math.min(x, z, S - 1 - x, S - 1 - z);
        const corner = Math.min(Math.hypot(x, z), Math.hypot(S - 1 - x, z), Math.hypot(x, S - 1 - z), Math.hypot(S - 1 - x, S - 1 - z));
        // woods thicken towards the rim and into the corners, ragged with the noise, with gaps
        const edgy = edge < 10 ? (10 - edge) * 0.032 : 0;
        const nook = corner < 22 ? (22 - corner) * 0.012 : 0;
        if (f > 0.67 - edgy - nook) place('tree', x, z);
      } else if (f > 0.62) place('tree', x, z);
    }
  }
  // A few lone trees for scenery, only out in the open where they block nothing.
  const blockedAt = (x, z) => x < 0 || z < 0 || x >= S || z >= S || tiles[z * S + x] || used[z * S + x];
  for (let i = 0, k = 0; i < 400 && k < (openWoods ? 10 : dense ? 0 : 14); i++) {
    const x = 2 + Math.floor(rnd() * (S - 4)), z = 2 + Math.floor(rnd() * (S - 4));
    if (startDist(x, z) <= 10) continue;
    let clear = true;
    for (const [px, pz] of orbit(x, z, S - 1)) {
      for (let dz = -3; dz <= 3 && clear; dz++) for (let dx = -3; dx <= 3; dx++) {
        if (blockedAt(px + dx, pz + dz)) { clear = false; break; }
      }
    }
    if (clear && place('tree', x, z)) k++;
  }

  // Open roads: routes from player 0 that prefer open ground (to the other start for 2 players,
  // straight and round each side; to both neighbours and the centre for more), copied to every
  // start, then trees cleared in a band around them so armies have room to move.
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
  const tile = (p) => [Math.min(S - 2, Math.max(1, Math.floor(p.x))), Math.min(S - 2, Math.max(1, Math.floor(p.z)))];
  const route = (to, via) => {
    // A* over tiles: water is impassable, trees and other resources are costly
    const legs = [tile(starts[0]), ...via, tile(to)];
    const path = [];
    for (let k = 0; k + 1 < legs.length; k++) {
      const [ax, az] = legs[k], [bx, bz] = legs[k + 1];
      const g = new Float32Array(S * S).fill(Infinity), from = new Int32Array(S * S).fill(-1);
      const open = heap();
      open.push(0, az * S + ax);
      g[az * S + ax] = 0;
      while (open.size) {
        const [pri, cur] = open.pop();
        if (cur === bz * S + bx) break;
        const cx = cur % S, cz = (cur / S) | 0;
        if (pri > g[cur] + Math.abs(cx - bx) + Math.abs(cz - bz) + 1e-3) continue; // stale entry
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, nz = cz + dz;
          if (nx < 1 || nz < 1 || nx >= S - 1 || nz >= S - 1) continue;
          const j = nz * S + nx;
          if (tiles[j]) continue;
          const cost = 1 + (isTree[j] ? (T.basin ? 25 : 4) : used[j] ? 30 : 0) + wet[j] * 2; // round the basin's ring, not through it
          if (g[cur] + cost < g[j]) {
            g[j] = g[cur] + cost; from[j] = cur;
            open.push(g[j] + Math.abs(nx - bx) + Math.abs(nz - bz), j);
          }
        }
      }
      const seg = [];
      for (let i = bz * S + bx; i >= 0 && i !== az * S + ax; i = from[i]) seg.push(i);
      path.push(...seg.reverse());
    }
    return path;
  };
  const side = S * 0.2;
  const roads = n === 2
    ? [[starts[1], []], [starts[1], [[Math.round(c - side), Math.round(c + side)]]], [starts[1], [[Math.round(c + side), Math.round(c - side)]]]]
    : [[starts[1], []], [starts[n - 1], []], [{ x: c, z: c }, []]];
  for (const [to, via] of roads) {
    for (const i of route(to, via)) {
      const px = i % S, pz = (i / S) | 0;
      // deepwood cuts its roads wider: they are the only way through
      const rb = dense ? 4 : 3, rr = dense ? 18 : 10;
      for (let dz = -rb; dz <= rb; dz++) for (let dx = -rb; dx <= rb; dx++) {
        if (dx * dx + dz * dz > rr) continue;
        for (const [x, z] of orbit(px + dx, pz + dz, S - 1)) {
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
  if (!wideLandRoute(tiles, S, starts, river ? 2 : 4)) return null; // a ford is a narrower way, but a way

  // Final check: trees, mines and water together must leave a route at least 5 tiles wide.
  const blockedAll = tiles.slice();
  for (const r of resources) blockedAll[r.tz * S + r.tx] = 1;
  if (!wideLandRoute(blockedAll, S, starts, 3)) return null;

  // Tree look variation (deterministic per tile).
  const variety = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) variety[i] = rnd();

  return { size: S, heights, tiles, resources, animals, starts, variety, heightAt, lakes, style, ground: T.ground };
}

// Is there a route from the first start to every other one that keeps at least `w` tiles away from blocked tiles?
function wideLandRoute(tiles, S, starts, w) {
  const near = new Uint8Array(S * S);
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    if (!tiles[z * S + x]) continue;
    for (let dz = -w + 1; dz < w; dz++) for (let dx = -w + 1; dx < w; dx++) {
      const nx = x + dx, nz = z + dz;
      if (nx >= 0 && nz >= 0 && nx < S && nz < S) near[nz * S + nx] = 1;
    }
  }
  const at = (p) => Math.floor(p.z) * S + Math.floor(p.x);
  const a = at(starts[0]);
  const seen = new Uint8Array(S * S), st = [a];
  seen[a] = 1;
  while (st.length) {
    const i = st.pop();
    const x = i % S, z = (i / S) | 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
      const j = nz * S + nx;
      if (!seen[j] && !near[j]) { seen[j] = 1; st.push(j); }
    }
  }
  return starts.every((p) => seen[at(p)]);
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
