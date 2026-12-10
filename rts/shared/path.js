// A* pathfinding on the tile grid (8 directions, no corner cutting), plus a region map: tiles that
// can reach each other share a region id, so a search for an unreachable spot is never started.

const SQRT2 = Math.SQRT2;
const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

export class PathFinder {
  constructor(size, passable) {
    this.size = size;
    this.passable = passable; // (tx, tz) => bool
    const n = size * size;
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.gen = 0;
    this.heap = new Int32Array(n * 4);
    this.f = new Float32Array(n);
    this.regions = new Int32Array(n);
    this.regionsDirty = true;
  }

  // Call whenever passability changes (a building, tree or mine appears or goes).
  invalidate() { this.regionsDirty = true; }

  // Region id of a tile, or -1 if it is blocked. 4-connected fill: with no corner cutting that is
  // exactly what 8-direction movement can reach.
  region(x, z) {
    const S = this.size;
    if (x < 0 || z < 0 || x >= S || z >= S) return -1;
    if (this.regionsDirty) this.buildRegions();
    return this.regions[z * S + x];
  }

  buildRegions() {
    const S = this.size, R = this.regions, stack = this.heap;
    R.fill(0);
    let id = 0;
    for (let i = 0; i < S * S; i++) {
      if (R[i] !== 0) continue;
      if (!this.passable(i % S, (i / S) | 0)) { R[i] = -1; continue; }
      id++;
      let sp = 0;
      stack[sp++] = i; R[i] = id;
      while (sp > 0) {
        const c = stack[--sp], x = c % S, z = (c / S) | 0;
        if (x > 0) this.fill(c - 1, x - 1, z, id, stack, sp) && sp++;
        if (x < S - 1) this.fill(c + 1, x + 1, z, id, stack, sp) && sp++;
        if (z > 0) this.fill(c - S, x, z - 1, id, stack, sp) && sp++;
        if (z < S - 1) this.fill(c + S, x, z + 1, id, stack, sp) && sp++;
      }
    }
    this.regionsDirty = false;
  }

  fill(j, x, z, id, stack, sp) {
    const R = this.regions;
    if (R[j] !== 0) return false;
    if (!this.passable(x, z)) { R[j] = -1; return false; }
    R[j] = id; stack[sp] = j;
    return true;
  }

  // The tile nearest to (x, z) inside region `reg`, searching outwards up to maxR tiles; or null.
  nearestIn(reg, x, z, maxR = 16) {
    const S = this.size, tx = Math.floor(x), tz = Math.floor(z);
    let best = null, bd = Infinity;
    for (let r = 0; r <= maxR; r++) {
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const nx = tx + dx, nz = tz + dz;
          if (this.region(nx, nz) !== reg) continue;
          const d = Math.hypot(nx + 0.5 - x, nz + 0.5 - z);
          if (d < bd) { bd = d; best = [nx + 0.5, nz + 0.5]; }
        }
      if (best && r * 1 >= bd) break; // nothing in a further ring can be closer
    }
    return best;
  }

  // goal(tx, tz) -> bool. (hx, hz) is the heuristic target in tiles.
  // Returns an array of [x, z] tile centres, or the path to the closest node found.
  // extra(i), if given, adds a cost for stepping onto tile i (used to route round crowds).
  find(sx, sz, goal, hx, hz, maxNodes = 6000, extra = null) {
    const S = this.size;
    const gen = ++this.gen;
    const sxi = Math.max(0, Math.min(S - 1, Math.floor(sx)));
    const szi = Math.max(0, Math.min(S - 1, Math.floor(sz)));
    const start = szi * S + sxi;
    const g = this.g, f = this.f, parent = this.parent, stamp = this.stamp, closed = this.closed, heap = this.heap;
    let hs = 0;
    const h = (x, z) => {
      const dx = Math.abs(x + 0.5 - hx), dz = Math.abs(z + 0.5 - hz);
      return dx + dz + (SQRT2 - 2) * Math.min(dx, dz);
    };
    const push = (i) => {
      let k = hs++;
      heap[k] = i;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (f[heap[p]] <= f[heap[k]]) break;
        const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      heap[0] = heap[--hs];
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < hs && f[heap[l]] < f[heap[m]]) m = l;
        if (r < hs && f[heap[r]] < f[heap[m]]) m = r;
        if (m === k) break;
        const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m;
      }
      return top;
    };

    stamp[start] = gen; g[start] = 0; parent[start] = -1;
    f[start] = h(sxi, szi);
    push(start);
    let best = start, bestH = f[start], found = -1, expanded = 0;

    while (hs > 0 && expanded < maxNodes) {
      const cur = pop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      expanded++;
      const cx = cur % S, cz = (cur / S) | 0;
      if (goal(cx, cz)) { found = cur; break; }
      const hc = h(cx, cz);
      if (hc < bestH) { bestH = hc; best = cur; }
      for (let d = 0; d < 8; d++) {
        const [dx, dz, cost] = DIRS[d];
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
        if (!this.passable(nx, nz)) continue;
        if (dx !== 0 && dz !== 0 && (!this.passable(cx + dx, cz) || !this.passable(cx, cz + dz))) continue;
        const ni = nz * S + nx;
        if (closed[ni] === gen) continue;
        const ng = g[cur] + cost + (extra ? extra(ni) : 0);
        if (stamp[ni] !== gen || ng < g[ni]) {
          stamp[ni] = gen; g[ni] = ng; parent[ni] = cur;
          f[ni] = ng + h(nx, nz) * 1.05;
          push(ni);
        }
      }
    }
    const end = found >= 0 ? found : best;
    const out = [];
    for (let i = end; i !== -1 && i !== start; i = parent[i]) out.push([(i % S) + 0.5, ((i / S) | 0) + 0.5]);
    out.reverse();
    return { path: out, complete: found >= 0 };
  }

  // Can a unit walk in a straight line from a to b?
  lineClear(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.ceil(len / 0.25);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = ax + dx * t, z = az + dz * t;
      // sample a little to each side so units don't clip corners
      const px = (-dz / (len || 1)) * 0.25, pz = (dx / (len || 1)) * 0.25;
      if (!this.passable(Math.floor(x + px), Math.floor(z + pz))) return false;
      if (!this.passable(Math.floor(x - px), Math.floor(z - pz))) return false;
    }
    return true;
  }

  smooth(sx, sz, path) {
    if (path.length < 2) return path;
    const out = [];
    let ax = sx, az = sz, i = 0;
    while (i < path.length) {
      let j = path.length - 1;
      while (j > i && !this.lineClear(ax, az, path[j][0], path[j][1])) j--;
      out.push(path[j]);
      ax = path[j][0]; az = path[j][1];
      i = j + 1;
    }
    return out;
  }
}
