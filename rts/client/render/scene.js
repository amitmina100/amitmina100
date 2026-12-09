import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleHeight, WATER_LEVEL } from '../../shared/map.js';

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

// A tileable texture of short grass blades, drawn once in a canvas. It is a near-white
// multiplier: the terrain's vertex colours give the hue, this gives the fine detail.
function grassTexture() {
  const N = 512, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d');
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  g.fillStyle = 'rgb(214,220,200)';
  g.fillRect(0, 0, N, N);
  // soft mottling
  for (let i = 0; i < 260; i++) {
    const x = rnd() * N, y = rnd() * N, r = 18 + rnd() * 50, l = 150 + rnd() * 105;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, `rgba(${l - 8},${l},${l - 25},0.45)`);
    grd.addColorStop(1, `rgba(${l - 8},${l},${l - 25},0)`);
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      g.save(); g.translate(ox, oy); g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.restore();
    }
  }
  // blades: short strokes leaning roughly one way, light tips and dark roots
  g.lineCap = 'round';
  for (let i = 0; i < 9000; i++) {
    const x = rnd() * N, y = rnd() * N, len = 7 + rnd() * 12, a = -1.9 + (rnd() - 0.5) * 1.2;
    const dark = rnd() < 0.5;
    const l = dark ? 120 + rnd() * 50 : 225 + rnd() * 30;
    const warm = (rnd() - 0.5) * 30;
    g.strokeStyle = `rgba(${Math.min(255, l + warm)},${Math.min(255, l + 10)},${Math.max(0, l - 30 - warm)},${dark ? 0.55 : 0.6})`;
    g.lineWidth = 1.4 + rnd() * 1.8;
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      if (x + ox < -12 || x + ox > N + 12 || y + oy < -12 || y + oy > N + 12) continue;
      g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x2 + ox, y2 + oy); g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  return t;
}

// Multiply the grass texture into a terrain material at two scales (so the tiling does not show),
// fading it on slopes and shores where the ground is rock or sand.
function addGrassDetail(mat) {
  const tex = grassTexture();
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.uniforms.uGrass = { value: tex };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGW;\nuniform sampler2D uGrass;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 g1 = texture2D(uGrass, vGW.xz / 4.3).rgb;
        vec3 g2 = texture2D(uGrass, vGW.xz / 11.7 + vec2(0.37, 0.71)).rgb;
        vec3 gd = g1 * g2 * 1.25;
        float green = smoothstep(0.0, 0.08, diffuseColor.g - diffuseColor.r);
        diffuseColor.rgb *= mix(vec3(0.93), gd * 1.26, 0.3 + 0.55 * green);`);
  };
  mat.customProgramCacheKey = () => 'fogofwar-grass';
}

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

    scene.add(new THREE.HemisphereLight(0xdcecff, 0x4d5a33, 1.0));
    const sun = (this.sun = new THREE.DirectionalLight(0xfff0d8, 2.6));
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 160;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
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
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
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
    const colors = new Float32Array(pos.count * 3);
    // forest density per tile for darker ground under trees
    const forest = new Float32Array(S * S);
    for (const r of map.resources) if (r.type === 'tree') {
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x = r.tx + dx, z = r.tz + dz;
        if (x >= 0 && z >= 0 && x < S && z < S) forest[z * S + x] += dx === 0 && dz === 0 ? 0.5 : 0.12;
      }
    }
    const hash = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
    const vnoise = (x, z) => {
      const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
      const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
      const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    // lush meadow greens; the fine detail comes from the grass texture below
    const cGrass1 = new THREE.Color(0x4c7a20), cGrass2 = new THREE.Color(0x669429), cDry = new THREE.Color(0x8a9640);
    const cForest = new THREE.Color(0x355a18), cSand = new THREE.Color(0xd2bf8a), cWet = new THREE.Color(0x7d6f4e);
    const cDirt = new THREE.Color(0x8a7a4c), cRock = new THREE.Color(0x837a6a);
    const c = new THREE.Color();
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
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), h = heights[i];
      const n1 = vnoise(x * 0.15, z * 0.15), n2 = vnoise(x * 0.6 + 40, z * 0.6 + 40);
      c.copy(cGrass1).lerp(cGrass2, n1);
      c.lerp(cDry, Math.max(0, n2 - 0.7) * 1.2);
      const tx = Math.min(S - 1, Math.max(0, Math.floor(x))), tz = Math.min(S - 1, Math.max(0, Math.floor(z)));
      c.lerp(cForest, Math.min(0.85, forest[tz * S + tx]));
      let sd = Infinity;
      for (const s of map.starts) sd = Math.min(sd, Math.hypot(x - s.x, z - s.z));
      if (sd < 7) c.lerp(cDirt, (1 - sd / 7) * 0.28 * (0.6 + n2 * 0.4));
      const slope = 1 - nrm.getY(i);
      c.lerp(cRock, Math.min(0.8, Math.max(0, slope - 0.05) * 5));
      const sh = shore[tz * S + tx];
      if (h < 0.45 && sh < 3) c.lerp(cSand, Math.min(1, (0.45 - h) / 0.25) * Math.min(1, (3 - sh) / 1.5));
      if (h < 0.05) c.lerp(cWet, Math.min(1, (0.05 - h) / 0.4));
      const jitter = 0.97 + hash(x * 3.1, z * 2.7) * 0.05;
      colors[i * 3] = c.r * jitter; colors[i * 3 + 1] = c.g * jitter; colors[i * 3 + 2] = c.b * jitter;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = applyFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
    addGrassDetail(mat);
    const mesh = (this.terrain = new THREE.Mesh(geo, mat));
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    // a skirt of dark ground around the map so the edge doesn't float in space
    const skirt = new THREE.Mesh(new THREE.PlaneGeometry(S * 3, S * 3).rotateX(-Math.PI / 2).translate(S / 2, -0.4, S / 2),
      applyFog(new THREE.MeshStandardMaterial({ color: 0x2f4a20, roughness: 1 })));
    this.scene.add(skirt);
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
  updateCamera() {
    const c = this.cam;
    const gy = this.heightAt(c.x, c.z);
    const h = Math.sin(c.pitch) * c.dist, d = Math.cos(c.pitch) * c.dist;
    this.camera.position.set(c.x + Math.sin(c.yaw) * d, gy + h, c.z + Math.cos(c.yaw) * d);
    this.camera.lookAt(c.x, gy, c.z);
    // shadows follow the view
    const ext = Math.max(30, c.dist * 1.1);
    const sc = this.sun.shadow.camera;
    if (sc.right !== ext) { sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.updateProjectionMatrix(); }
    const snap = (v) => Math.round(v * 4) / 4;
    this.sun.target.position.set(snap(c.x), 0, snap(c.z));
    this.sun.position.set(snap(c.x) - 30, 55, snap(c.z) - 18);
    this.waterUniforms.uSun.value.copy(this.sun.position).sub(this.sun.target.position).normalize();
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
    this.updateCamera();
    this.renderer.render(this.scene, this.camera);
  }
}

// ---------- forests: instanced trees ----------
export class TreeField {
  constructor(s3d) {
    this.s3d = s3d;
    const max = 4000;
    const trunkGeo = new THREE.CylinderGeometry(0.05, 0.09, 0.6, 5).translate(0, 0.3, 0);
    const pineGeo = mergeGeometries([
      new THREE.ConeGeometry(0.48, 0.75, 7).translate(0, 0.75, 0),
      new THREE.ConeGeometry(0.38, 0.65, 7).translate(0, 1.1, 0),
      new THREE.ConeGeometry(0.26, 0.55, 7).translate(0, 1.42, 0),
    ].map((g) => g.toNonIndexed()));
    const oakGeo = mergeGeometries([
      new THREE.IcosahedronGeometry(0.42, 0).translate(0, 0.95, 0),
      new THREE.IcosahedronGeometry(0.3, 0).translate(0.22, 0.8, 0.1),
      new THREE.IcosahedronGeometry(0.28, 0).translate(-0.18, 0.85, -0.12),
      new THREE.IcosahedronGeometry(0.26, 0).translate(0, 1.25, 0.05),
    ].map((g) => g.toNonIndexed()));
    const stumpGeo = new THREE.CylinderGeometry(0.08, 0.1, 0.12, 6).translate(0, 0.06, 0);
    const bark = applyFog(new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9, flatShading: true }));
    const leaf = applyFog(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, flatShading: true }));
    const mk = (geo, m) => {
      const im = new THREE.InstancedMesh(geo, m, max);
      im.count = 0; im.castShadow = true; im.receiveShadow = true;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      s3d.scene.add(im);
      return im;
    };
    this.trunks = mk(trunkGeo, bark);
    this.pines = mk(pineGeo, leaf);
    this.oaks = mk(oakGeo, leaf);
    this.stumps = mk(stumpGeo, bark);
    this.stumps.castShadow = false;
    this.slots = new Map(); // id -> { trunk, crown, mesh }
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  add(e) {
    const map = this.s3d.world.map;
    const v = map.variety[e.tz * map.size + e.tx] || 0.5;
    const pine = v < 0.6;
    const sc = 0.85 + ((v * 7.3) % 1) * 0.45;
    const ox = (((v * 13.1) % 1) - 0.5) * 0.3, oz = (((v * 17.7) % 1) - 0.5) * 0.3;
    const x = e.x + ox, z = e.z + oz, y = this.s3d.heightAt(x, z) - 0.03;
    this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), v * 40);
    this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(sc, sc * (pine ? 1.1 : 1), sc));
    const ti = this.trunks.count++;
    this.trunks.setMatrixAt(ti, this.m);
    const crown = pine ? this.pines : this.oaks;
    const ci = crown.count++;
    crown.setMatrixAt(ci, this.m);
    const col = new THREE.Color(pine ? 0x2f5a2c : 0x4d7a2a);
    col.offsetHSL(((v * 3.7) % 1 - 0.5) * 0.04, 0, ((v * 5.3) % 1 - 0.5) * 0.12);
    crown.setColorAt(ci, col);
    this.slots.set(e.id, { ti, ci, crown, x, y, z, sc });
    this.dirty = true;
  }

  remove(e) {
    const s = this.slots.get(e.id);
    if (!s) return;
    this.trunks.setMatrixAt(s.ti, this.zero);
    s.crown.setMatrixAt(s.ci, this.zero);
    const si = this.stumps.count++;
    this.m.compose(new THREE.Vector3(s.x, s.y, s.z), this.q.identity(), new THREE.Vector3(s.sc, s.sc, s.sc));
    this.stumps.setMatrixAt(si, this.m);
    this.slots.delete(e.id);
    this.dirty = true;
  }

  // shake a tree being chopped
  wobble(e, t) {
    const s = this.slots.get(e.id);
    if (!s) return;
    const a = Math.sin(t * 25) * 0.04;
    this.q.setFromEuler(new THREE.Euler(a, 0, a * 0.6));
    this.m.compose(new THREE.Vector3(s.x, s.y, s.z), this.q, new THREE.Vector3(s.sc, s.sc, s.sc));
    s.crown.setMatrixAt(s.ci, this.m);
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    for (const im of [this.trunks, this.pines, this.oaks, this.stumps]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
    }
  }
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
      { geo: tuft, n: 2600, cols: [0x5e8c2a, 0x6e9a30, 0x4f7c24, 0x7ea338], scale: [0.55, 1.0] },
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
