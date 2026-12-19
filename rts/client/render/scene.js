import * as THREE from 'three';
import { WIND } from './wind.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleHeight, WATER_LEVEL } from '../../shared/map.js';
import { addGround } from './ground.js';
import { treeGeometries, propGeometries } from './assets.js';
import { Post } from './post.js';

// ---------- fog of war shared by every world material ----------
export const fogUniforms = {
  uFogTex: { value: null },
  uMapSize: { value: 96 },
};

export function applyFog(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFogTex = fogUniforms.uFogTex;
    sh.uniforms.uMapSize = fogUniforms.uMapSize;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFogXZ;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 fogWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fogWp = instanceMatrix * fogWp;
        #endif
        fogWp = modelMatrix * fogWp;
        vFogXZ = fogWp.xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFogXZ;\nuniform sampler2D uFogTex;\nuniform float uMapSize;')
      .replace('#include <fog_fragment>', `#include <fog_fragment>
        vec2 fuv = vFogXZ / uMapSize;
        float fv = texture2D(uFogTex, fuv).r;
        float inside = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
        fv *= inside;
        float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 dim = mix(vec3(lum), gl_FragColor.rgb, 0.55) * 0.5;
        gl_FragColor.rgb = fv < 0.5 ? mix(vec3(0.0), dim, fv * 2.0) : mix(dim, gl_FragColor.rgb, (fv - 0.5) * 2.0);`);
  };
  mat.customProgramCacheKey = () => 'fogofwar';
  return mat;
}

const tmpV = new THREE.Vector3();

export class Scene3D {
  constructor(canvas, world) {
    this.world = world;
    const S = (this.S = world.size);
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.1;
    r.outputColorSpace = THREE.SRGBColorSpace;

    const scene = (this.scene = new THREE.Scene());
    scene.background = new THREE.Color(0x07080a);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.5, 500);
    this.cam = { x: S / 2, z: S / 2, dist: 26, yaw: Math.PI / 4 + Math.PI, pitch: 0.95 };

    // late-afternoon light: a warm, fairly low sun and a cool sky fill
    scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x4a5530, 1.1));
    const sun = (this.sun = new THREE.DirectionalLight(0xffe0b0, 2.9));
    sun.castShadow = true;
    const maxTex = r.capabilities.maxTextureSize;
    this.shadowRes = (localStorage.getItem('graphics') || 'high') === 'high' && maxTex >= 4096 ? 4096 : 2048;
    sun.shadow.mapSize.set(this.shadowRes, this.shadowRes);
    const sc = sun.shadow.camera;
    sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 600;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 2;
    scene.add(sun, sun.target);

    // fog of war texture
    this.fogData = new Uint8Array(S * S);
    const tex = (this.fogTex = new THREE.DataTexture(this.fogData, S, S, THREE.RedFormat, THREE.UnsignedByteType));
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    fogUniforms.uFogTex.value = tex;
    fogUniforms.uMapSize.value = S;

    this.heightAt = (x, z) => sampleHeight(world.map.heights, S + 1, x, z);
    this.buildTerrain();
    this.buildWater();
    this.trees = new TreeField(this);
    this.decor = new Decor(this);
    this.post = new Post(this.renderer, scene, this.camera);
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    if (this.post) this.post.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  buildTerrain() {
    const S = this.S, map = this.world.map;
    const R = 2; // vertices per tile
    const N = S * R;
    const geo = new THREE.PlaneGeometry(S, S, N, N);
    geo.rotateX(-Math.PI / 2);
    geo.translate(S / 2, 0, S / 2);
    const pos = geo.attributes.position;
    // forest density per tile for darker ground under trees
    const forest = new Float32Array(S * S);
    for (const r of map.resources) if (r.type === 'tree') {
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x = r.tx + dx, z = r.tz + dz;
        if (x >= 0 && z >= 0 && x < S && z < S) forest[z * S + x] += dx === 0 && dz === 0 ? 0.5 : 0.12;
      }
    }
    // blur the forest density so the forest floor fades out instead of stopping at a tile edge
    {
      const tmp = new Float32Array(S * S);
      for (let pass = 0; pass < 2; pass++) {
        for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
          let sum = 0, wsum = 0;
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
            const w = dx && dz ? 0.5 : dx || dz ? 1 : 2;
            sum += forest[nz * S + nx] * w; wsum += w;
          }
          tmp[z * S + x] = sum / wsum;
        }
        forest.set(tmp);
      }
    }
    const forestAt = (x, z) => { // bilinear between tile centres
      const fx = Math.min(S - 1.001, Math.max(0, x - 0.5)), fz = Math.min(S - 1.001, Math.max(0, z - 0.5));
      const x0 = Math.floor(fx), z0 = Math.floor(fz), u = fx - x0, v = fz - z0;
      const x1 = Math.min(S - 1, x0 + 1), z1 = Math.min(S - 1, z0 + 1);
      return (forest[z0 * S + x0] * (1 - u) + forest[z0 * S + x1] * u) * (1 - v) + (forest[z1 * S + x0] * (1 - u) + forest[z1 * S + x1] * u) * v;
    };
    const hash = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
    const vnoise = (x, z) => {
      const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
      const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
      const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    // distance (in tiles) from each tile to the nearest water, for beaches only along real shores
    const shore = new Float32Array(S * S).fill(99);
    const sq = [];
    for (let i = 0; i < S * S; i++) if (map.tiles[i]) { shore[i] = 0; sq.push(i); }
    for (let h = 0; h < sq.length; h++) {
      const i = sq[h], x = i % S, z = (i / S) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
        const j = nz * S + nx, d = shore[i] + (dx && dz ? 1.41 : 1);
        if (d < shore[j]) { shore[j] = d; sq.push(j); }
      }
    }
    const heights = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let h = sampleHeight(map.heights, S + 1, x, z);
      h += (vnoise(x * 1.7, z * 1.7) - 0.5) * 0.12;
      heights[i] = h;
      pos.setY(i, h);
    }
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal;
    // splat weights: A = (dry grass, dirt, forest floor, rock), B = (sand, wet, shade)
    const A = (this.splatA = new Float32Array(pos.count * 4));
    const B = (this.splatB = new Float32Array(pos.count * 3));
    const clamp01 = (v) => Math.min(1, Math.max(0, v));
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), h = heights[i];
      const tx = Math.min(S - 1, Math.max(0, Math.floor(x))), tz = Math.min(S - 1, Math.max(0, Math.floor(z)));
      const n1 = vnoise(x * 0.09 + 11, z * 0.09 + 5), n2 = vnoise(x * 0.35 + 40, z * 0.35 + 40);
      const sh = shore[tz * S + tx];
      const slope = 1 - nrm.getY(i);
      // dry meadow in broad patches, mostly away from water
      let dry = clamp01((n1 - 0.5) * 2.2) * 0.75 * clamp01((sh - 3) / 5) + clamp01((n2 - 0.78) * 3) * 0.4;
      // the steppe: dry grass almost everywhere, with green only in the hollows and under the woods
      if (map.ground === 'dry') dry = clamp01(0.62 + (n1 - 0.5) * 0.9 + (n2 - 0.5) * 0.3 - clamp01((0.9 - h) * 0.8));
      // bare earth: trodden ground round each starting town centre, and the odd patch
      let sd = Infinity;
      for (const st of map.starts) sd = Math.min(sd, Math.hypot(x - st.x, z - st.z));
      let dirt = clamp01((7.5 - sd) / 4) * (0.55 + n2 * 0.45) + clamp01((n2 - (map.ground === 'dry' ? 0.74 : 0.86)) * 4) * 0.35;
      const fo = forestAt(x, z);
      let forestW = clamp01((fo * 1.9 - 0.08) * (0.75 + n2 * 0.5));
      const rock = clamp01((slope - 0.05) * 6);
      const sand = h < 0.5 && sh < 3.5 ? clamp01((0.5 - h) / 0.25) * clamp01((3.5 - sh) / 1.5) : 0;
      const wet = clamp01((0.08 - h) / 0.35) * 0.7;
      // only one hundred per cent to share out: later layers take from earlier ones
      const total = dry + dirt + forestW + rock + sand;
      const k = total > 1 ? 1 / total : 1;
      A[i * 4] = dry * k; A[i * 4 + 1] = dirt * k; A[i * 4 + 2] = forestW * k; A[i * 4 + 3] = rock * k;
      B[i * 3] = sand * k; B[i * 3 + 1] = wet;
      B[i * 3 + 2] = Math.min(0.35, fo * 0.3); // canopy shade
    }
    geo.setAttribute('aSplatA', new THREE.BufferAttribute(A, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSplatB', new THREE.BufferAttribute(B, 3).setUsage(THREE.DynamicDrawUsage));
    this.terrainR = R;
    const mat = addGround(applyFog(new THREE.MeshStandardMaterial({ roughness: 0.97, metalness: 0 })));
    const mesh = (this.terrain = new THREE.Mesh(geo, mat));
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    // a skirt of dark ground around the map so the edge doesn't float in space
    const skirt = new THREE.Mesh(new THREE.PlaneGeometry(S * 3, S * 3).rotateX(-Math.PI / 2).translate(S / 2, -0.4, S / 2),
      applyFog(new THREE.MeshStandardMaterial({ color: 0x1f2a12, roughness: 1 })));
    this.scene.add(skirt);
  }

  // Raise one splat channel around (x, z) towards `to`, fading over `r` tiles.
  // ch: 1 = dirt (A.y), 'shade' = darkening (B.z).
  paint(x, z, r, to, ch = 1, soft = 0.6) {
    const S = this.S, R = this.terrainR, N = S * R + 1;
    const A = this.splatA, B = this.splatB;
    const x0 = Math.max(0, Math.floor((x - r) * R)), x1 = Math.min(N - 1, Math.ceil((x + r) * R));
    const z0 = Math.max(0, Math.floor((z - r) * R)), z1 = Math.min(N - 1, Math.ceil((z + r) * R));
    let changed = false;
    for (let vz = z0; vz <= z1; vz++) for (let vx = x0; vx <= x1; vx++) {
      const d = Math.hypot(vx / R - x, vz / R - z);
      if (d > r) continue;
      const f = Math.min(1, (r - d) / (r * soft)) * to;
      const i = vz * N + vx;
      if (ch === 'shade') { if (B[i * 3 + 2] < f) { B[i * 3 + 2] = f; changed = true; } continue; }
      const cur = A[i * 4 + ch];
      if (cur >= f) continue;
      // make room by scaling the other layers down
      const add = f - cur;
      let others = A[i * 4] + A[i * 4 + 1] + A[i * 4 + 2] + A[i * 4 + 3] + B[i * 3] - cur;
      const room = 1 - others - cur;
      if (add > room && others > 0) {
        const k = Math.max(0, (1 - f) / others);
        for (let c = 0; c < 4; c++) if (c !== ch) A[i * 4 + c] *= k;
        B[i * 3] *= k;
      }
      A[i * 4 + ch] = f;
      changed = true;
    }
    if (changed) this.splatDirty = true;
  }

  // a building wears the ground around it to bare earth and shades its base
  groundUnderBuilding(x, z, size, farm) {
    if (farm) { this.paint(x, z, size * 0.75, 0.55); return; }
    this.paint(x, z, size * 0.5 + 1.6, 0.85, 1, 0.55);
    this.paint(x, z, size * 0.5 + 0.5, 0.28, 'shade', 0.5);
  }

  // feet slowly trample grass into paths
  wear(x, z, amount) {
    const R = this.terrainR, N = this.S * R + 1;
    const vx = Math.round(x * R), vz = Math.round(z * R);
    if (vx < 0 || vz < 0 || vx >= N || vz >= N) return;
    const i = vz * N + vx;
    const cur = this.splatA[i * 4 + 1];
    if (cur < 0.7) this.paint(x, z, 0.9, Math.min(0.7, cur + amount), 1, 1);
  }

  flushGround() {
    if (!this.splatDirty) return;
    this.splatDirty = false;
    const g = this.terrain.geometry;
    g.attributes.aSplatA.needsUpdate = true;
    g.attributes.aSplatB.needsUpdate = true;
  }

  buildWater() {
    const S = this.S, map = this.world.map;
    const geo = new THREE.PlaneGeometry(S, S, S, S).rotateX(-Math.PI / 2).translate(S / 2, WATER_LEVEL + 0.06, S / 2);
    const pos = geo.attributes.position;
    const ground = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) ground[i] = sampleHeight(map.heights, S + 1, pos.getX(i), pos.getZ(i));
    geo.setAttribute('aGround', new THREE.BufferAttribute(ground, 1));
    this.waterUniforms = {
      uTime: { value: 0 }, uMapSize: fogUniforms.uMapSize, uFogTex: fogUniforms.uFogTex,
      uSun: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float aGround;
        varying vec3 vWorld;
        varying float vGround;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vGround = aGround;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform float uTime; uniform sampler2D uFogTex; uniform float uMapSize; uniform vec3 uSun;
        varying vec3 vWorld;
        varying float vGround;
        void main() {
          vec2 uv = vWorld.xz / uMapSize;
          float depth = vWorld.y - vGround;
          if (depth < 0.0) discard;
          float t = uTime;
          vec2 p = vWorld.xz;
          float w1 = sin(p.x * 1.7 + t * 1.3) * cos(p.y * 1.3 - t * 1.1);
          float w2 = sin(p.x * 3.1 - p.y * 2.3 + t * 2.1) * 0.5;
          float w3 = sin(p.x * 0.7 + p.y * 0.9 + t * 0.6) * 0.7;
          vec3 n = normalize(vec3((w1 + w2) * 0.12, 1.0, (w3 + w2) * 0.12));
          vec3 viewDir = normalize(cameraPosition - vWorld);
          vec3 h = normalize(uSun + viewDir);
          float spec = pow(max(dot(n, h), 0.0), 90.0) * 1.4;
          float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
          vec3 shallow = vec3(0.24, 0.62, 0.66);
          vec3 deep = vec3(0.04, 0.2, 0.34);
          vec3 col = mix(shallow, deep, smoothstep(0.0, 1.4, depth));
          col += vec3(0.55, 0.7, 0.8) * fres * 0.35;
          col += vec3(1.0, 0.95, 0.85) * spec;
          float foam = smoothstep(0.12, 0.0, depth) * (0.6 + 0.4 * sin(t * 2.0 + p.x * 4.0 + p.y * 3.0));
          col = mix(col, vec3(0.92, 0.96, 0.95), foam * 0.7);
          float alpha = mix(0.55, 0.93, smoothstep(0.0, 0.9, depth));
          float fv = texture2D(uFogTex, uv).r;
          float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
          fv *= inside;
          col *= fv < 0.5 ? fv : mix(0.5, 1.0, (fv - 0.5) * 2.0);
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const water = new THREE.Mesh(geo, mat);
    water.renderOrder = 2;
    this.scene.add(water);
  }

  // ----- camera -----
  focus(x, z) { this.cam.x = x; this.cam.z = z; this.clampCam(); }
  clampCam() {
    const S = this.S;
    this.cam.x = Math.max(2, Math.min(S - 2, this.cam.x));
    this.cam.z = Math.max(2, Math.min(S - 2, this.cam.z));
    this.cam.dist = Math.max(12, Math.min(70, this.cam.dist));
  }
  pan(dx, dy) {
    // dx, dy in screen directions, world units
    const yaw = this.cam.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = -fz, rz = fx;
    this.cam.x += rx * dx + fx * dy;
    this.cam.z += rz * dx + fz * dy;
    this.clampCam();
  }
  updateCamera(dt = 1 / 60) {
    const c = this.cam;
    // follow the ground height softly, so the view does not bob over every hill while scrolling
    const ground = this.heightAt(c.x, c.z);
    this.camY = this.camY === undefined ? ground : this.camY + (ground - this.camY) * (1 - Math.exp(-dt * 4));
    const gy = this.camY;
    const h = Math.sin(c.pitch) * c.dist, d = Math.cos(c.pitch) * c.dist;
    this.camera.position.set(c.x + Math.sin(c.yaw) * d, gy + h, c.z + Math.cos(c.yaw) * d);
    this.camera.lookAt(c.x, gy, c.z);
    this.fitShadows(gy);
  }

  // Fit the sun's shadow map tightly round the ground actually on screen (plus a margin for tall
  // things just off screen), so every shadow texel lands where you can see it.
  fitShadows(gy) {
    const c = this.cam, sun = this.sun, sc = sun.shadow.camera;
    // sun over the camera's left shoulder: fronts lit, shadows falling away to the right
    const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw); // into the screen
    const rx = -fz, rz = fx; // screen right
    const dir = tmpV.set(-rx * 0.72 - fx * 0.62, 0, -rz * 0.72 - fz * 0.62).normalize();
    dir.y = Math.tan(0.68); // about 39 degrees above the horizon
    dir.normalize();
    // where the screen corners meet the ground (rays above the horizon stop at a far distance)
    this.camera.updateMatrixWorld();
    const pts = this._shadowPts || (this._shadowPts = Array.from({ length: 8 }, () => new THREE.Vector3()));
    const o = this.camera.position, ray = this._ray || (this._ray = new THREE.Vector3());
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    corners.forEach(([u, v], i) => {
      ray.set(u, v, 0.5).unproject(this.camera).sub(o).normalize();
      const t = ray.y < -0.02 ? Math.min((gy - 0.5 - o.y) / ray.y, c.dist * 3) : c.dist * 3;
      pts[i].copy(o).addScaledVector(ray, t);
      pts[i].y = gy - 0.5;
      pts[i + 4].copy(pts[i]).setY(gy + 5); // tall buildings and trees near the edge
    });
    // the light camera stays anchored on the map centre (only its window moves), so the texel
    // grid is fixed in the world and snapping the window to it stops shadow edges crawling
    const centre = this._fitC || (this._fitC = new THREE.Vector3());
    centre.set(this.S / 2, 0, this.S / 2);
    sun.target.position.copy(centre);
    sun.position.copy(centre).addScaledVector(dir, 250);
    sc.position.copy(sun.position);
    sc.lookAt(centre);
    sc.updateMatrixWorld();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const q = this._fitQ || (this._fitQ = new THREE.Vector3());
    for (const p of pts) {
      q.copy(p).applyMatrix4(sc.matrixWorldInverse);
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
    }
    // round the size up to steps and snap the window to whole texels, so shadows don't shimmer
    const step = 4;
    const w = Math.ceil((x1 - x0 + 2) / step) * step, h = Math.ceil((y1 - y0 + 2) / step) * step;
    const texX = w / this.shadowRes, texY = h / this.shadowRes;
    const cx = Math.round(((x0 + x1) / 2) / texX) * texX, cy = Math.round(((y0 + y1) / 2) / texY) * texY;
    const l = cx - w / 2, rgt = cx + w / 2, b = cy - h / 2, tp = cy + h / 2;
    if (sc.left !== l || sc.right !== rgt || sc.top !== tp || sc.bottom !== b) {
      sc.left = l; sc.right = rgt; sc.top = tp; sc.bottom = b;
      sc.updateProjectionMatrix();
    }
    this.shadowTexel = Math.max(texX, texY);
    this.waterUniforms.uSun.value.copy(dir);
  }

  // Ray from the camera through a screen pixel, intersected with the terrain.
  screenToGround(px, py) {
    const ndc = new THREE.Vector2((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    if (d.y >= -1e-4) return null;
    let t = 0, prev = 0;
    for (let i = 0; i < 400; i++) {
      t += 0.5;
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y <= this.heightAt(x, z)) {
        // refine
        let a = prev, b = t;
        for (let k = 0; k < 12; k++) {
          const m = (a + b) / 2;
          const mx = o.x + d.x * m, my = o.y + d.y * m, mz = o.z + d.z * m;
          if (my <= this.heightAt(mx, mz)) b = m; else a = m;
        }
        return { x: o.x + d.x * b, z: o.z + d.z * b };
      }
      prev = t;
    }
    return null;
  }

  toScreen(x, y, z) {
    tmpV.set(x, y, z).project(this.camera);
    return { x: (tmpV.x * 0.5 + 0.5) * window.innerWidth, y: (-tmpV.y * 0.5 + 0.5) * window.innerHeight, behind: tmpV.z > 1 };
  }

  updateFog() {
    const src = this.world.fog, dst = this.fogData;
    for (let i = 0; i < src.length; i++) dst[i] = src[i] === 2 ? 255 : src[i] === 1 ? 120 : 0;
    this.fogTex.needsUpdate = true;
  }

  render(time) {
    this.waterUniforms.uTime.value = time;
    const dt = this.lastT === undefined ? 1 / 60 : Math.min(0.1, Math.max(0, time - this.lastT));
    this.lastT = time;
    this.updateCamera(dt);
    this.post.render(this.scene, this.camera);
  }
}

// ---------- forests: instanced trees ----------
// One instanced mesh per tree variant. The Blender trees (art/blender/trees.py) carry their own
// painted, ambient-occluded vertex colours; a per-tree tint adds variety. Without them the old
// cone and blob trees are used.
export class TreeField {
  constructor(s3d) {
    this.s3d = s3d;
    const max = 4000;
    const blender = treeGeometries();
    let variants;
    if (blender && blender.pine_a) {
      variants = {
        pine: ['pine_a', 'pine_b', 'pine_c'].filter((n) => blender[n]).map((n) => blender[n]),
        leaf: ['oak_a', 'oak_b', 'birch_a'].filter((n) => blender[n]).map((n) => blender[n]),
      };
      this.tints = { pine: [0xffffff, 0xe8f0e0, 0xf4efd8], leaf: [0xffffff, 0xf2f6e4, 0xfff0d0] };
    } else {
      variants = { pine: [fallbackTree(true)], leaf: [fallbackTree(false)] };
      this.tints = { pine: [0x2f5a2c], leaf: [0x4d7a2a] };
    }
    this.wind = WIND;
    // Textured trees (bark tubes and leaf cards cut out of the foliage atlas) or the old painted ones
    const textured = !!(variants.pine[0] && variants.pine[0].attributes.uv);
    let mat, depth;
    if (textured) {
      const atlas = new THREE.TextureLoader().load('./textures/foliage.webp');
      atlas.flipY = false; // as glTF's UVs
      atlas.colorSpace = THREE.SRGBColorSpace;
      atlas.anisotropy = 4;
      mat = windy(twoSidedLight(applyFog(new THREE.MeshStandardMaterial({
        vertexColors: true, map: atlas, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9, metalness: 0,
      }))), this.wind);
      // shadows sway with the trees, and fall through the gaps between the leaves
      depth = windy(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: atlas, alphaTest: 0.5, side: THREE.DoubleSide }), this.wind);
    } else {
      mat = windy(leafy(applyFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }))), this.wind);
      depth = windy(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), this.wind);
    }
    const mk = (geo, m, n) => {
      const im = new THREE.InstancedMesh(geo, m, n);
      im.count = 0; im.castShadow = true; im.receiveShadow = true;
      im.frustumCulled = false; // the trees are culled one by one in flush()
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      s3d.scene.add(im);
      return im;
    };
    this.meshes = { pine: variants.pine.map((g) => mk(g, mat, max)), leaf: variants.leaf.map((g) => mk(g, mat, max)) };
    for (const list of Object.values(this.meshes)) for (const im of list) im.customDepthMaterial = depth;
    const stumpGeo = new THREE.CylinderGeometry(0.07, 0.1, 0.1, 7).translate(0, 0.05, 0);
    this.stumps = mk(stumpGeo, applyFog(new THREE.MeshStandardMaterial({ color: 0x5a4028, roughness: 0.95 })), max);
    this.stumps.castShadow = false;
    this.all = [...this.meshes.pine, ...this.meshes.leaf, this.stumps];
    this.slots = new Map(); // id -> { mesh, x, y, z, sc, rot, mat (16 floats), col, vi (index while drawn, else -1) }
    this.frustum = new THREE.Frustum();
    this.pm = new THREE.Matrix4();
    this.sphere = new THREE.Sphere(new THREE.Vector3(), 1);
    this.lastCam = '';
    this.falling = new Set();
    this.fallTime = 1.15; // seconds from the first blow to lying on the ground
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.up = new THREE.Vector3(0, 1, 0);
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  add(e) {
    const map = this.s3d.world.map;
    const v = map.variety[e.tz * map.size + e.tx] || 0.5;
    const kind = v < 0.62 ? 'pine' : 'leaf';
    const list = this.meshes[kind];
    const mesh = list[Math.floor(((v * 31.7) % 1) * list.length)];
    const sc = 0.82 + ((v * 7.3) % 1) * 0.4;
    const ox = (((v * 13.1) % 1) - 0.5) * 0.35, oz = (((v * 17.7) % 1) - 0.5) * 0.35;
    const x = e.x + ox, z = e.z + oz, y = this.s3d.heightAt(x, z) - 0.04;
    const rot = v * 40;
    this.q.setFromAxisAngle(this.up, rot);
    this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(sc, sc * (0.92 + ((v * 3.3) % 1) * 0.2), sc));
    const tints = this.tints[kind];
    const col = new THREE.Color(tints[Math.floor(((v * 5.9) % 1) * tints.length)]);
    col.multiplyScalar(0.88 + ((v * 5.3) % 1) * 0.24);
    this.slots.set(e.id, { mesh, x, y, z, sc, rot, mat: this.m.elements.slice(), col, vi: -1 });
    this.dirty = true;
  }

  // Fell a tree, away from the villager at (fx, fz): it tips slowly, then faster, hits the ground
  // with a small bounce and lies there, leaving a stump. Afterwards each chop shrinks the fallen
  // tree with the wood left in it (frac, 1 = untouched).
  chop(e, fx, fz, t, frac) {
    const s = this.slots.get(e.id);
    if (!s) return;
    if (!s.fall) {
      let dx = s.x - fx, dz = s.z - fz;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      s.fall = { t0: t, dx, dz, k: 0 };
      s.stump = true;
      const si = this.stumps.count++;
      this.m.compose(new THREE.Vector3(s.x, s.y, s.z), this.q.identity(), new THREE.Vector3(s.sc, s.sc, s.sc));
      this.stumps.setMatrixAt(si, this.m);
      this.falling.add(s);
      this.dirty = true;
    }
    s.size = 0.45 + 0.55 * Math.max(0, Math.min(1, frac));
    if (!this.falling.has(s)) { this.pose(s, 1); this.dirty = true; }
  }

  // the fallen tree's matrix at fall progress k (0 standing .. 1 lying)
  pose(s, k) {
    const f = s.fall;
    // turn about the horizontal axis across the fall direction, at the base of the trunk
    const ax = new THREE.Vector3(f.dz, 0, -f.dx);
    const tilt = new THREE.Quaternion().setFromAxisAngle(ax, k * (Math.PI / 2 - 0.08));
    this.q.setFromAxisAngle(this.up, s.rot).premultiply(tilt);
    const sz = s.size ?? 1;
    this.m.compose(new THREE.Vector3(s.x, s.y + 0.05 * k, s.z), this.q, new THREE.Vector3(s.sc * sz, s.sc * sz, s.sc * sz));
    s.mat = this.m.elements.slice();
    if (s.vi >= 0) { s.mesh.setMatrixAt(s.vi, this.m); s.mesh.instanceMatrix.needsUpdate = true; }
  }

  // move the trees that are falling, and the wind
  update(t) {
    this.wind.uWindTime.value = t;
    for (const s of this.falling) {
      const u = Math.min(1, (t - s.fall.t0) / this.fallTime);
      // gravity: slow to start, fast at the end; then a little bounce off the ground
      let k = u < 0.82 ? (u / 0.82) ** 2.2 : 1 - Math.sin(((u - 0.82) / 0.18) * Math.PI) * 0.035;
      if (u >= 1) { k = 1; this.falling.delete(s); }
      this.pose(s, k);
    }
  }

  remove(e) {
    const s = this.slots.get(e.id);
    if (!s) return;
    this.falling.delete(s);
    if (s.stump) { this.slots.delete(e.id); this.dirty = true; return; } // felled: its stump is already there
    const si = this.stumps.count++;
    this.m.compose(new THREE.Vector3(s.x, s.y, s.z), this.q.identity(), new THREE.Vector3(s.sc, s.sc, s.sc));
    this.stumps.setMatrixAt(si, this.m);
    this.slots.delete(e.id);
    this.dirty = true;
  }

  // shake a tree being chopped
  wobble(e, t) {
    const s = this.slots.get(e.id);
    if (!s || s.fall) return;
    const a = Math.sin(t * 25) * 0.035;
    this.q.setFromEuler(new THREE.Euler(a, s.rot, a * 0.6));
    this.m.compose(new THREE.Vector3(s.x, s.y, s.z), this.q, new THREE.Vector3(s.sc, s.sc, s.sc));
    if (s.vi >= 0) { s.mesh.setMatrixAt(s.vi, this.m); s.mesh.instanceMatrix.needsUpdate = true; }
  }

  // Only the trees in (or just outside) the camera's view go to the GPU: a big forest map has many
  // thousands, and every one drawn costs the same whether it is on screen or not. Rebuilt when the
  // camera moves or trees come and go.
  flush() {
    const cam = this.s3d.camera;
    const key = cam.matrixWorld.elements.map((v) => v.toFixed(2)).join() + cam.aspect.toFixed(3);
    if (!this.dirty && key === this.lastCam) return;
    this.dirty = false;
    this.lastCam = key;
    this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pm);
    for (const list of Object.values(this.meshes)) for (const im of list) im.count = 0;
    const sp = this.sphere;
    sp.radius = 3.5; // a margin, so the shadows of trees just off screen still fall
    for (const s of this.slots.values()) {
      sp.center.set(s.x, s.y + 0.8, s.z);
      if (!this.frustum.intersectsSphere(sp)) { s.vi = -1; continue; }
      const im = s.mesh;
      if (im.count >= im.instanceMatrix.count) { s.vi = -1; continue; } // full (only when zoomed right out)
      const i = im.count++;
      s.vi = i;
      im.instanceMatrix.array.set(s.mat, i * 16);
      im.setColorAt(i, s.col);
    }
    for (const im of this.all) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}

// Wind: each tree bends from its foot, more the higher up (height squared), with its own phase and
// pace taken from where it stands, under slow gusts that roll across the map; foliage (green vertex
// colour) flutters a little on top. Fallen trees (their up axis no longer up) keep still. The
// sway is in the tree's own space, before the instance matrix places it.
function windy(mat, uniforms) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
        {
          vec3 base = instanceMatrix[3].xyz;
          float upright = clamp(normalize(instanceMatrix[1].xyz).y, 0.0, 1.0);
          upright = upright * upright * upright * upright;
          float h = max(position.y, 0.0);
          float bend = h * h * 0.028 * upright;
          float ph = base.x * 0.37 + base.z * 0.29;
          float gust = 0.55 + 0.45 * sin(uWindTime * 0.35 + base.x * 0.06 + base.z * 0.045);
          float sway = (sin(uWindTime * 1.3 + ph) * 0.7 + sin(uWindTime * 2.3 + ph * 1.7) * 0.3) * gust;
          // the wind blows roughly along +x; the sway is turned into the tree's own (rotated) space
          vec3 w = vec3(sway, 0.0, sway * 0.35);
          mat3 toLocal = transpose(mat3(normalize(instanceMatrix[0].xyz), normalize(instanceMatrix[1].xyz), normalize(instanceMatrix[2].xyz)));
          transformed += toLocal * w * bend;
          // foliage: the leaf part of the atlas (its upper three quarters; glTF's v runs down)
          // or, on the old painted trees, green vertex colour
          float leaf = 0.0;
          #ifdef USE_MAP
          leaf = 1.0 - step(0.75, uv.y);
          #elif defined(USE_COLOR)
          leaf = smoothstep(0.0, 0.03, color.g - color.r);
          #endif
          transformed += leaf * upright * 0.012 * h * vec3(sin(uWindTime * 7.0 + position.x * 9.0 + ph), 0.0, cos(uWindTime * 6.3 + position.z * 8.0 + ph));
        }
        #endif`);
  };
  const key = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.customProgramCacheKey = () => key + '-windy';
  return mat;
}

// Leaf cards are seen from both sides, but their (bent, outward) normals should light them the same
// from behind as from in front: one mass of leaves, not a card flipping dark as you pass it.
function twoSidedLight(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      #ifndef FLAT_SHADED
      normal = normalize( vNormal );
      #endif`);
  };
  const key = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.customProgramCacheKey = () => key + '-twosided';
  return mat;
}

// Break up smooth leaf clumps into a mass of leaves: a 3D noise (cheap value noise in the tree's
// own space) darkens and lightens the foliage. Bark (brown vertex colours) is left alone.
function leafy(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocal = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLocal;
        float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float vn3(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float leaf = smoothstep(0.0, 0.03, vColor.g - vColor.r); // foliage is green, bark is not
          float n = vn3(vLocal * 22.0) * 0.6 + vn3(vLocal * 47.0) * 0.4;
          diffuseColor.rgb *= mix(1.0, 0.55 + n * 0.9, leaf);
        }`);
  };
  mat.customProgramCacheKey = () => 'fogofwar-leafy';
  return mat;
}

// the old procedural trees, merged with vertex colours (used if trees.json is missing)
function fallbackTree(pine) {
  const paint = (g, hex) => {
    g = g.toNonIndexed();
    const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  };
  const trunk = paint(new THREE.CylinderGeometry(0.05, 0.09, 0.6, 5).translate(0, 0.3, 0), 0x6b4a2f);
  const crown = pine
    ? [new THREE.ConeGeometry(0.48, 0.75, 7).translate(0, 0.75, 0), new THREE.ConeGeometry(0.34, 0.6, 7).translate(0, 1.15, 0)]
    : [new THREE.IcosahedronGeometry(0.42, 1).translate(0, 0.95, 0), new THREE.IcosahedronGeometry(0.28, 1).translate(0.2, 1.15, 0)];
  return mergeGeometries([trunk, ...crown.map((g) => paint(g, 0xffffff))]);
}

// ---------- ground clutter: grass tufts, flowers, pebbles ----------
export class Decor {
  constructor(s3d) {
    const world = s3d.world, map = world.map, S = map.size;
    let seed = map.seed ^ 0x9e3779b9;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const tuft = mergeGeometries([
      new THREE.ConeGeometry(0.035, 0.24, 3).rotateZ(0.25).translate(0.03, 0.11, 0),
      new THREE.ConeGeometry(0.03, 0.2, 3).rotateZ(-0.3).translate(-0.04, 0.09, 0.02),
      new THREE.ConeGeometry(0.03, 0.18, 3).rotateX(0.3).translate(0, 0.08, -0.04),
      new THREE.ConeGeometry(0.025, 0.16, 3).rotateX(-0.35).translate(0.01, 0.07, 0.05),
    ].map((g) => g.toNonIndexed()));
    const flower = mergeGeometries([
      new THREE.CylinderGeometry(0.008, 0.008, 0.16, 3).translate(0, 0.08, 0),
      new THREE.IcosahedronGeometry(0.035, 0).translate(0, 0.17, 0),
    ].map((g) => g.toNonIndexed()));
    const pebble = new THREE.DodecahedronGeometry(0.08, 0);
    const mat = applyFog(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }));
    const specs = [
      { geo: tuft, n: 2600, cols: [0x46621e, 0x55702a, 0x3a5619, 0x6a7530], scale: [0.55, 1.0] },
      { geo: flower, n: 450, cols: [0xf3f0e6, 0xf2d04a, 0xe38bb8, 0x9fb8f0], scale: [0.8, 1.2] },
      { geo: pebble, n: 260, cols: [0x8f8a80, 0xa5a095, 0x7b776f], scale: [0.6, 1.6] },
    ];
    this.byTile = new Map();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    const blocked = new Uint8Array(S * S);
    for (const r of map.resources) blocked[r.tz * S + r.tx] = 1;
    this.meshes = specs.map((sp) => {
      const im = new THREE.InstancedMesh(sp.geo, mat, sp.n);
      im.receiveShadow = true;
      let k = 0, guard = 0;
      while (k < sp.n && guard++ < sp.n * 6) {
        const x = 0.5 + rnd() * (S - 1), z = 0.5 + rnd() * (S - 1);
        const tx = Math.floor(x), tz = Math.floor(z), i = tz * S + tx;
        if (map.tiles[i] || blocked[i]) continue;
        const h = s3d.heightAt(x, z);
        if (h < 0.4) continue;
        let near = Infinity;
        for (const st of map.starts) near = Math.min(near, Math.hypot(x - st.x, z - st.z));
        if (near < 3.2) continue;
        const sc = sp.scale[0] + rnd() * (sp.scale[1] - sp.scale[0]);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
        m.compose(new THREE.Vector3(x, h - 0.02, z), q, new THREE.Vector3(sc, sc, sc));
        im.setMatrixAt(k, m);
        c.set(sp.cols[Math.floor(rnd() * sp.cols.length)]).offsetHSL(0, 0, (rnd() - 0.5) * 0.08);
        im.setColorAt(k, c);
        let list = this.byTile.get(i);
        if (!list) this.byTile.set(i, (list = []));
        list.push([im, k]);
        k++;
      }
      im.count = k;
      im.computeBoundingSphere();
      s3d.scene.add(im);
      return im;
    });
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this.S = S;
    this.scatterProps(s3d, rnd, blocked);
  }

  // Countryside props from the Blender library, placed by terrain: ferns, stumps and logs by the
  // woods, reeds along the shore, rocks and flowers in the open.
  scatterProps(s3d, rnd, blocked) {
    const geos = propGeometries();
    if (!geos) return;
    const map = s3d.world.map, S = map.size;
    // distance to the nearest tree, and whether a tile touches water
    const tree = new Float32Array(S * S).fill(99), q = [];
    for (const r of map.resources) if (r.type === 'tree') { tree[r.tz * S + r.tx] = 0; q.push(r.tz * S + r.tx); }
    for (let h = 0; h < q.length; h++) {
      const i = q[h], x = i % S, z = (i / S) | 0;
      if (tree[i] >= 4) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
        const j = nz * S + nx;
        if (tree[j] > tree[i] + 1) { tree[j] = tree[i] + 1; q.push(j); }
      }
    }
    const wetNear = (tx, tz) => {
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x = tx + dx, z = tz + dz;
        if (x >= 0 && z >= 0 && x < S && z < S && map.tiles[z * S + x]) return true;
      }
      return false;
    };
    const k = (S * S) / (96 * 96); // counts are tuned for a 96-tile map
    // where: 'edge' = just outside a wood, 'wood' = among the trees, 'open' = meadow, 'shore'
    const specs = [
      { names: ['fern'], n: 420, where: 'edge', scale: [1.1, 1.7], shadow: false },
      { names: ['bush_a', 'bush_b'], n: 260, where: 'edge', scale: [1.2, 1.9], shadow: true },
      { names: ['stump'], n: 70, where: 'edge', scale: [1.1, 1.5], shadow: true },
      { names: ['fallen_log'], n: 30, where: 'edge', scale: [1.0, 1.3], shadow: true },
      { names: ['mushrooms'], n: 80, where: 'wood', scale: [1.3, 1.8], shadow: false },
      { names: ['rock_a', 'rock_b', 'rock_c'], n: 190, where: 'any', scale: [0.9, 1.7], shadow: true },
      { names: ['flowers_a', 'flowers_b', 'flowers_c'], n: 380, where: 'open', scale: [1.2, 1.8], shadow: false },
      { names: ['reeds'], n: 260, where: 'shore', scale: [1.0, 1.5], shadow: false },
    ];
    const mat = applyFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
    const m = new THREE.Matrix4(), q4 = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
    this.props = [];
    for (const sp of specs) {
      const want = Math.round(sp.n * k);
      // place first, then split by variant
      const spots = [];
      let guard = 0;
      while (spots.length < want && guard++ < want * 40) {
        const x = 0.5 + rnd() * (S - 1), z = 0.5 + rnd() * (S - 1);
        const tx = Math.floor(x), tz = Math.floor(z), i = tz * S + tx;
        if (map.tiles[i] || blocked[i]) continue;
        const d = tree[i];
        if (sp.where === 'edge' && !(d >= 1 && d <= 2)) continue;
        if (sp.where === 'wood' && d !== 1) continue;
        if (sp.where === 'open' && d < 3) continue;
        if (sp.where === 'shore' && !wetNear(tx, tz)) continue;
        if (sp.where !== 'shore' && wetNear(tx, tz)) continue;
        let near = Infinity;
        for (const st of map.starts) near = Math.min(near, Math.hypot(x - st.x, z - st.z));
        if (near < (sp.where === 'open' ? 6 : 5)) continue;
        const h = s3d.heightAt(x, z);
        if (sp.where !== 'shore' && h < 0.4) continue;
        spots.push([x, z, h, i]);
      }
      const groups = sp.names.map(() => []);
      spots.forEach((p, j) => groups[j % sp.names.length].push(p));
      sp.names.forEach((name, gi) => {
        const geo = geos[name];
        const list = groups[gi];
        if (!geo || !list.length) return;
        const im = new THREE.InstancedMesh(geo, mat, list.length);
        im.castShadow = sp.shadow;
        im.receiveShadow = true;
        list.forEach(([x, z, h, i], j) => {
          const s = sp.scale[0] + rnd() * (sp.scale[1] - sp.scale[0]);
          q4.setFromAxisAngle(up, rnd() * 6.283);
          m.compose(v.set(x, h - 0.03, z), q4, sc.set(s, s * (0.85 + rnd() * 0.3), s));
          im.setMatrixAt(j, m);
          // register on every tile it covers, so a building placed later hides it
          const r = name === 'fallen_log' ? 0.55 * s : 0.25 * s;
          for (let tz = Math.floor(z - r); tz <= Math.floor(z + r); tz++)
            for (let tx = Math.floor(x - r); tx <= Math.floor(x + r); tx++) {
              if (tx < 0 || tz < 0 || tx >= S || tz >= S) continue;
              const key = tz * S + tx;
              let l = this.byTile.get(key);
              if (!l) this.byTile.set(key, (l = []));
              l.push([im, j]);
            }
        });
        im.computeBoundingSphere();
        s3d.scene.add(im);
        this.props.push(im);
      });
    }
  }

  // hide clutter under a new building
  clearRect(tx, tz, size) {
    const touched = new Set();
    for (let z = tz; z < tz + size; z++) for (let x = tx; x < tx + size; x++) {
      const list = this.byTile.get(z * this.S + x);
      if (!list) continue;
      for (const [im, k] of list) { im.setMatrixAt(k, this.zero); touched.add(im); }
      this.byTile.delete(z * this.S + x);
    }
    for (const im of touched) im.instanceMatrix.needsUpdate = true;
  }
}
