// Procedural low-poly models. Every model is built from simple shapes merged
// into a few meshes with vertex colors, so each unit costs only a handful of
// draw calls. Moving parts (legs, arms, mill blades) stay separate.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyFog } from './scene.js';
import { ELEPHANT, hasModel, instantiate, resourceModel } from './assets.js';
import { WIND } from './wind.js';
import { BUILDINGS, UNITS } from '../../shared/defs.js';

const C = {
  skin: 0xe2b48c, pants: 0x5b4632, boot: 0x2e2620, leather: 0x7a5230, wood: 0x8a5d34, darkwood: 0x5a3b22,
  straw: 0xd9bd6a, metal: 0xaeb6bf, darkmetal: 0x5f666e, stone: 0x9a958b, darkstone: 0x76716a, plaster: 0xe3d3b0,
  roofbrown: 0x6e3a26, gold: 0xf2c440, hay: 0xd8b85a, white: 0xf2efe6, horse: 0x7b5034, mane: 0x2b1d14,
};

export const vcMat = applyFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05, flatShading: true }));
const shinyMat = applyFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.55, flatShading: true, emissive: 0x3a2a00 }));

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), tmpC = new THREE.Color();

// Collects primitives and merges them into one vertex-colored geometry.
class Parts {
  constructor() { this.list = []; }
  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (g.attributes.uv) g.deleteAttribute('uv');
    tmpQ.setFromEuler(tmpE.set(rx, ry, rz));
    tmpM.compose(new THREE.Vector3(x, y, z), tmpQ, new THREE.Vector3(sx, sy, sz));
    g.applyMatrix4(tmpM);
    tmpC.set(color);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.list.push(g);
    return this;
  }
  box(w, h, d, color, x, y, z, rx, ry, rz) { return this.add(G.box(w, h, d), color, x, y, z, rx, ry, rz); }
  geometry() { return this.list.length ? mergeGeometries(this.list) : new THREE.BufferGeometry(); }
  mesh(mat = vcMat) {
    const m = new THREE.Mesh(this.geometry(), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
}

// geometry cache
const gc = new Map();
const cached = (key, fn) => { if (!gc.has(key)) gc.set(key, fn()); return gc.get(key); };
const G = {
  box: (w, h, d) => cached(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d)),
  cyl: (rt, rb, h, s = 8) => cached(`c${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s)),
  cone: (r, h, s = 8) => cached(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s)),
  ico: (r, d = 0) => cached(`i${r},${d}`, () => new THREE.IcosahedronGeometry(r, d)),
  dodec: (r) => cached(`d${r}`, () => new THREE.DodecahedronGeometry(r, 0)),
  sphere: (r, ws, hs, ps, pl, ts, tl) => cached(`s${[r, ws, hs, ps, pl, ts, tl]}`, () => new THREE.SphereGeometry(r, ws, hs, ps, pl, ts, tl)),
  torus: (r, t, rs, ts, arc) => cached(`t${[r, t, rs, ts, arc]}`, () => new THREE.TorusGeometry(r, t, rs, ts, arc)),
  // square pyramid roof sized w x d
  pyramid: (w, h, d) => cached(`p${w},${h},${d}`, () => new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4).scale(w, h, d)),
  // gable roof: ridge along x
  gable: (w, h, d) => cached(`g${w},${h},${d}`, () => {
    const s = new THREE.Shape();
    s.moveTo(-d / 2, 0); s.lineTo(d / 2, 0); s.lineTo(0, h); s.lineTo(-d / 2, 0);
    const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
    g.translate(0, 0, -w / 2);
    g.rotateY(Math.PI / 2);
    return g;
  }),
};

export function teamColors(hex) {
  const base = new THREE.Color(hex);
  const dark = base.clone().lerp(new THREE.Color(0x2a1a10), 0.35);
  // roofs are weathered timber with just a hint of the owner's colour (banners carry the rest)
  const roof = new THREE.Color(0x9a8670).lerp(base, 0.22);
  return { main: base.getHex(), dark: dark.getHex(), roof: roof.getHex() };
}

// ---------------- units ----------------

function humanoid(team, o = {}) {
  const tunic = o.tunic ?? team.main;
  const body = new Parts(), legL = new Parts(), legR = new Parts(), armL = new Parts(), armR = new Parts();
  body.box(0.24, 0.28, 0.15, tunic, 0, 0.5, 0);
  body.box(0.26, 0.08, 0.17, tunic, 0, 0.37, 0);
  body.box(0.25, 0.035, 0.16, C.leather, 0, 0.415, 0);
  body.add(G.ico(0.085, 1), C.skin, 0, 0.73, 0);
  body.box(0.12, 0.05, 0.12, C.skin, 0, 0.655, 0);
  for (const [leg, s] of [[legL, -1], [legR, 1]]) {
    leg.box(0.09, 0.26, 0.1, o.pants ?? C.pants, 0, -0.13, 0);
    leg.box(0.095, 0.07, 0.14, C.boot, 0, -0.29, 0.02);
  }
  for (const arm of [armL, armR]) {
    arm.box(0.075, 0.25, 0.085, o.sleeve ?? tunic, 0, -0.11, 0);
    arm.add(G.ico(0.042, 0), C.skin, 0, -0.26, 0);
  }
  return { body, legL, legR, armL, armR };
}

function assemble(p, opts = {}) {
  const g = new THREE.Group();
  const root = new THREE.Group();
  g.add(root);
  const parts = { root };
  const bodyMesh = p.body.mesh();
  root.add(bodyMesh);
  parts.body = bodyMesh;
  const hipY = opts.hipY ?? 0.34, shY = opts.shY ?? 0.62;
  if (p.legL) {
    parts.legL = p.legL.mesh(); parts.legL.position.set(-0.065, hipY, 0);
    parts.legR = p.legR.mesh(); parts.legR.position.set(0.065, hipY, 0);
    root.add(parts.legL, parts.legR);
  }
  parts.armL = p.armL.mesh(); parts.armL.position.set(-0.165, shY, 0);
  parts.armR = p.armR.mesh(); parts.armR.position.set(0.165, shY, 0);
  if (opts.armParent) { opts.armParent.add(parts.armL, parts.armR); } else root.add(parts.armL, parts.armR);
  return { group: g, parts };
}

const unitBuilders = {
  villager(team) {
    const p = humanoid(team, { tunic: team.main, pants: 0x6b5236 });
    p.body.add(G.cone(0.16, 0.1, 10), C.straw, 0, 0.84, 0);
    p.body.add(G.cyl(0.09, 0.09, 0.03, 10), C.straw, 0, 0.79, 0);
    p.body.box(0.2, 0.18, 0.02, 0x8c7a5a, 0, 0.47, 0.08); // apron
    // tool: axe-like
    p.armR.add(G.cyl(0.012, 0.012, 0.34, 5), C.wood, 0, -0.27, 0.1, Math.PI / 2, 0, 0);
    p.armR.box(0.02, 0.09, 0.07, C.metal, 0, -0.24, 0.25);
    return assemble(p);
  },
  men_at_arms(team) {
    const p = humanoid(team, { sleeve: C.darkmetal });
    p.body.add(G.sphere(0.1, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), C.metal, 0, 0.75, 0);
    p.body.box(0.02, 0.08, 0.02, C.metal, 0, 0.72, 0.09);
    p.body.box(0.27, 0.14, 0.17, C.darkmetal, 0, 0.58, 0); // mail shoulders
    p.armR.box(0.025, 0.36, 0.012, C.metal, 0, -0.27, 0.2, Math.PI / 2, 0, 0);
    p.armR.box(0.1, 0.02, 0.03, C.darkmetal, 0, -0.27, 0.03);
    p.armL.box(0.035, 0.28, 0.22, team.main, -0.04, -0.17, 0.06);
    p.armL.add(G.ico(0.04, 0), C.metal, -0.065, -0.17, 0.06);
    p.armL.box(0.038, 0.05, 0.23, team.dark, -0.04, -0.06, 0.06);
    return assemble(p);
  },
  spearman(team) {
    const p = humanoid(team, { pants: 0x4d4436 });
    p.body.add(G.cone(0.1, 0.15, 8), C.metal, 0, 0.83, 0);
    p.body.box(0.26, 0.12, 0.17, C.leather, 0, 0.56, 0);
    p.armR.add(G.cyl(0.014, 0.014, 1.1, 5), C.wood, 0, -0.26, 0.15, Math.PI / 2 - 0.2, 0, 0);
    p.armR.add(G.cone(0.03, 0.12, 4), C.metal, 0, -0.15, 0.71, Math.PI / 2 - 0.2, 0, 0);
    p.armL.add(G.cyl(0.13, 0.13, 0.03, 10), team.main, -0.05, -0.15, 0.04, 0, 0, Math.PI / 2);
    return assemble(p);
  },
  archer(team) {
    const p = humanoid(team, { pants: 0x3f4a2c, sleeve: 0x4e5b33 });
    p.body.add(G.cone(0.11, 0.2, 8), 0x3e4d2b, 0, 0.83, -0.01);
    p.body.add(G.cyl(0.035, 0.035, 0.32, 6), C.leather, 0.07, 0.55, -0.11, 0.3, 0, -0.3);
    p.body.box(0.03, 0.05, 0.03, 0xe6e0cc, 0.11, 0.73, -0.15);
    p.body.box(0.22, 0.3, 0.03, 0x3e4d2b, 0, 0.5, -0.09); // cape
    p.armL.add(G.torus(0.24, 0.013, 3, 10, Math.PI), C.darkwood, -0.02, -0.26, 0.06, 0, Math.PI / 2, Math.PI / 2);
    p.armL.box(0.004, 0.47, 0.004, 0xeeeeee, -0.02, -0.26, 0.06);
    return assemble(p);
  },
  knight(team) { return cavalry(team, false); },
  // simple stand-ins, only used if the Blender animal models fail to load
  sheep(team) { return beast(0.5, 0.36, 0xe8e2d4, 0x2a2420, team.main); },
  boar(team) { return beast(0.6, 0.34, 0x4a3222, 0x1e140c, 0x4a3222); },
  deer(team) { return beast(0.55, 0.62, 0x8c5c34, 0x2a1c12, 0x8c5c34); },
  scout(team) { return cavalry(team, true); },
  // simple stand-ins for the new roster, only used if a Blender model fails to load
  militia(team) {
    const p = humanoid(team, { sleeve: team.main });
    p.armR.box(0.025, 0.32, 0.012, C.metal, 0, -0.27, 0.18, Math.PI / 2, 0, 0);
    return assemble(p);
  },
  skirmisher(team) {
    const p = humanoid(team, { sleeve: C.leather });
    p.body.box(0.27, 0.2, 0.17, 0xc9b994, 0, 0.5, 0);
    p.armR.add(G.cyl(0.01, 0.01, 0.7, 4), C.wood, 0, -0.25, 0.1, Math.PI / 2, 0, 0);
    return assemble(p);
  },
  monk(team) {
    const p = humanoid(team, { tunic: 0xb07a3a, sleeve: 0xb07a3a, pants: 0xb07a3a });
    p.body.box(0.3, 0.5, 0.22, 0xb07a3a, 0, 0.3, 0);
    p.armR.add(G.cyl(0.015, 0.015, 1.1, 5), C.darkwood, 0, -0.2, 0.05);
    return assemble(p);
  },
  mangonel(team) { return engine(team, true); },
  ram(team) { return engine(team, false); },
  scorpion(team) {
    // fallback when the model file is missing: a crossbow on a small cart
    const p = new Parts();
    p.box(0.5, 0.1, 0.9, C.wood, 0, 0.28, 0);
    for (const [x, z] of [[-0.3, 0.3], [0.3, 0.3], [-0.3, -0.3], [0.3, -0.3]]) p.add(G.cyl(0.14, 0.14, 0.05, 10), C.darkwood, x, 0.14, z, 0, 0, Math.PI / 2);
    p.box(0.08, 0.08, 1.0, C.darkwood, 0, 0.55, 0.05);
    p.box(0.9, 0.06, 0.06, C.darkwood, 0, 0.58, 0.45);
    p.box(0.3, 0.02, 0.2, team.main, 0, 0.36, -0.3);
    const g = new THREE.Group(), root = new THREE.Group(), m = p.mesh();
    g.add(root); root.add(m);
    return { group: g, parts: { root, body: m, armL: new THREE.Object3D(), armR: new THREE.Object3D() } };
  },
  fishing_ship(team) {
    const hull = new Parts();
    hull.box(0.5, 0.22, 1.3, C.wood, 0, 0.1, 0);
    hull.box(0.4, 0.04, 1.2, C.darkwood, 0, 0.22, 0);
    hull.add(G.cyl(0.025, 0.025, 1.3, 5), C.darkwood, 0, 0.85, 0.05);
    hull.box(0.02, 0.8, 0.6, team.main, 0, 0.95, 0.05);
    const g = new THREE.Group(), root = new THREE.Group();
    g.add(root);
    const m = hull.mesh();
    root.add(m);
    return { group: g, parts: { root, body: m, armL: new THREE.Object3D(), armR: new THREE.Object3D(), bob: true } };
  },
};
// upgraded units fall back to the shape of the unit they grew from
unitBuilders.long_swordsman = unitBuilders.two_handed_swordsman = unitBuilders.champion = unitBuilders.men_at_arms;
unitBuilders.pikeman = unitBuilders.halberdier = unitBuilders.spearman;
unitBuilders.crossbowman = unitBuilders.arbalester = unitBuilders.archer;
unitBuilders.elite_skirmisher = unitBuilders.skirmisher;

// Siege engines on wheels: a throwing arm (mangonel) or a roofed ram.
function engine(team, thrower) {
  const p = new Parts();
  p.box(0.6, 0.12, 1.2, C.wood, 0, 0.3, 0);
  for (const [x, z] of [[-0.34, 0.4], [0.34, 0.4], [-0.34, -0.4], [0.34, -0.4]]) p.add(G.cyl(0.17, 0.17, 0.06, 10), C.darkwood, x, 0.17, z, 0, 0, Math.PI / 2);
  if (thrower) {
    p.box(0.08, 0.5, 0.08, C.darkwood, -0.2, 0.6, 0.2); p.box(0.08, 0.5, 0.08, C.darkwood, 0.2, 0.6, 0.2);
    p.box(0.06, 0.06, 1.0, C.wood, 0, 0.75, -0.1, -0.5, 0, 0);
    p.box(0.5, 0.1, 0.1, team.main, 0, 0.42, 0.55);
  } else {
    p.add(G.gable(1.25, 0.5, 0.75), team.roof, 0, 0.36, 0);
    p.add(G.cyl(0.08, 0.08, 1.4, 8), C.darkwood, 0, 0.5, 0.1, Math.PI / 2, 0, 0);
  }
  const g = new THREE.Group(), root = new THREE.Group();
  g.add(root);
  const m = p.mesh();
  root.add(m);
  return { group: g, parts: { root, body: m, armL: new THREE.Object3D(), armR: new THREE.Object3D() } };
}

// Mounted units. The scout rides a lighter, unarmoured horse.
function cavalry(team, scout) {
    const hc = scout ? 0xa8794c : C.horse;
    const horse = new Parts();
    horse.box(0.25, 0.26, 0.72, hc, 0, 0.62, 0);
    horse.box(0.13, 0.34, 0.15, hc, 0, 0.84, 0.36, -0.55, 0, 0);
    horse.box(0.11, 0.12, 0.27, hc, 0, 1.0, 0.5, -0.15, 0, 0);
    horse.box(0.04, 0.2, 0.14, C.mane, 0, 0.92, 0.3, -0.55, 0, 0);
    horse.box(0.05, 0.3, 0.05, C.mane, 0, 0.55, -0.4, 0.4, 0, 0);
    if (scout) {
      horse.box(0.27, 0.12, 0.3, team.main, 0, 0.74, -0.02); // saddle blanket
      horse.box(0.2, 0.05, 0.22, C.leather, 0, 0.79, -0.02);
    } else {
      horse.box(0.31, 0.2, 0.8, team.main, 0, 0.56, 0); // caparison
      horse.box(0.32, 0.04, 0.81, team.dark, 0, 0.46, 0);
      horse.box(0.22, 0.06, 0.26, C.leather, 0, 0.78, -0.02);
    }
    // rider (seated)
    const p = humanoid(team, scout ? { sleeve: C.leather } : { sleeve: C.darkmetal });
    if (scout) {
      p.body.box(0.26, 0.12, 0.17, C.leather, 0, 0.56, 0);
      p.body.add(G.cone(0.11, 0.17, 8), team.dark, 0, 0.84, -0.01); // hood
      p.body.box(0.22, 0.28, 0.03, team.dark, 0, 0.5, -0.1); // cape
      p.armR.add(G.cyl(0.012, 0.012, 0.6, 5), C.wood, 0, -0.26, 0.18, Math.PI / 2, 0, 0);
      p.armR.add(G.cone(0.025, 0.09, 4), C.metal, 0, -0.26, 0.52, Math.PI / 2, 0, 0);
    } else {
      p.body.box(0.27, 0.14, 0.17, C.metal, 0, 0.58, 0);
      p.body.add(G.cyl(0.095, 0.1, 0.15, 8), C.metal, 0, 0.77, 0);
      p.body.box(0.02, 0.1, 0.06, team.main, 0, 0.88, 0);
      p.armR.add(G.cyl(0.018, 0.01, 1.3, 5), C.wood, 0, -0.25, 0.45, Math.PI / 2, 0, 0);
      p.armR.add(G.cone(0.04, 0.08, 6), C.metal, 0, -0.25, -0.15, -Math.PI / 2, 0, 0);
      p.armL.box(0.035, 0.24, 0.18, team.main, -0.04, -0.15, 0.04);
    }
    p.body.box(0.09, 0.22, 0.1, C.pants, -0.12, 0.33, 0.06, -1.2, 0, 0);
    p.body.box(0.09, 0.22, 0.1, C.pants, 0.12, 0.33, 0.06, -1.2, 0, 0);
    const g = new THREE.Group();
    const root = new THREE.Group();
    g.add(root);
    const horseMesh = horse.mesh();
    root.add(horseMesh);
    const legs = [];
    for (const [x, z] of [[-0.09, 0.27], [0.09, 0.27], [-0.09, -0.27], [0.09, -0.27]]) {
      const leg = new Parts();
      leg.box(0.075, 0.42, 0.08, hc, 0, -0.21, 0);
      leg.box(0.08, 0.06, 0.09, C.mane, 0, -0.42, 0.01);
      const m = leg.mesh();
      m.position.set(x, 0.5, z);
      root.add(m);
      legs.push(m);
    }
    const rider = new THREE.Group();
    rider.position.set(0, 0.42, -0.04);
    root.add(rider);
    const riderBody = p.body.mesh();
    rider.add(riderBody);
    const armL = p.armL.mesh(); armL.position.set(-0.165, 0.62, 0);
    const armR = p.armR.mesh(); armR.position.set(0.165, 0.62, 0);
    rider.add(armL, armR);
    return { group: g, parts: { root, body: horseMesh, armL, armR, horseLegs: legs, rider } };
}

function beast(len, h, body, legC, collar) {
  const p = new Parts();
  p.box(len * 0.45, h * 0.5, len, body, 0, h, 0);
  p.box(len * 0.25, h * 0.35, len * 0.3, legC, 0, h * 1.15, len * 0.55);
  p.box(len * 0.27, 0.04, 0.06, collar, 0, h * 1.0, len * 0.42);
  const g = new THREE.Group(), root = new THREE.Group();
  g.add(root);
  const m = p.mesh();
  root.add(m);
  const legs = [];
  for (const [x, z] of [[-0.08, 0.2], [0.08, 0.2], [-0.08, -0.2], [0.08, -0.2]]) {
    const l = new Parts();
    l.box(0.05, h * 0.8, 0.05, legC, 0, -h * 0.4, 0);
    const lm = l.mesh(); lm.position.set(x, h * 0.8, z * len * 2); root.add(lm); legs.push(lm);
  }
  return { group: g, parts: { root, body: m, armL: new THREE.Object3D(), armR: new THREE.Object3D(), horseLegs: legs } };
}

// A dead animal lying on its side, built from the animal's model.
export function createCarcass(animal) {
  const g = new THREE.Group();
  let body;
  if (hasModel(animal)) body = instantiate(animal, '#8a8070').root;
  else body = unitBuilders[animal]({ main: 0x8a8070, dark: 0x5a5040, roof: 0x5a5040 }).group;
  body.rotation.z = Math.PI / 2;
  body.position.y = 0.12;
  body.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.add(body);
  return g;
}

const carryMats = {};
function carryMesh(type) {
  const p = new Parts();
  if (type === 'wood') {
    p.add(G.cyl(0.035, 0.035, 0.3, 6), C.wood, -0.03, 0, 0, 0, 0, Math.PI / 2);
    p.add(G.cyl(0.035, 0.035, 0.3, 6), C.darkwood, 0.02, 0.05, 0.02, 0, 0.2, Math.PI / 2);
    p.add(G.cyl(0.03, 0.03, 0.28, 6), C.wood, 0.0, -0.01, 0.06, 0, -0.2, Math.PI / 2);
  } else if (type === 'food') {
    p.add(G.cyl(0.09, 0.07, 0.1, 8), C.straw, 0, 0, 0);
    p.add(G.ico(0.04, 0), 0xc23b3b, 0.03, 0.06, 0); p.add(G.ico(0.035, 0), 0x9a2d6a, -0.03, 0.06, 0.02);
  } else {
    p.add(G.ico(0.09, 0), 0xc9b58a, 0, 0, 0);
    p.add(G.dodec(0.05), type === 'gold' ? C.gold : 0x9fa3a6, 0.02, 0.07, 0.02);
  }
  return p.mesh(type === 'gold' ? shinyMat : vcMat);
}

const unitCache = new Map();
// Villagers come in several looks (bearded, women in long dresses); the unit id picks one so a
// villager keeps the same face for the whole game.
const VARIANTS = { villager: ['villager', 'villager_f', 'villager', 'villager_b', 'villager_f'] };
// which model a unit wears: villagers come in several looks, fixed by their id
export function lookOf(type, id = 0) {
  const looks = VARIANTS[type];
  return looks ? looks[Math.abs(id * 2654435761 >>> 0) % looks.length] : type;
}
export function createUnit(type, teamHex, id = 0) {
  if (UNITS[type] && UNITS[type].line === 'war_elephant' && hasModel(ELEPHANT.model)) return createModelUnit(ELEPHANT.model, teamHex, type);
  const looks = VARIANTS[type];
  if (looks) {
    const look = lookOf(type, id);
    if (look !== type && hasModel(look)) return createModelUnit(look, teamHex, type);
  }
  if (hasModel(type)) return createModelUnit(type, teamHex);
  const team = teamColors(teamHex);
  const key = type + teamHex;
  // geometry is cached per type+team by building once and cloning meshes
  if (!unitCache.has(key)) unitCache.set(key, unitBuilders[type](team));
  const proto = unitCache.get(key);
  if (!proto.tagged) {
    proto.tagged = true;
    for (const k in proto.parts) {
      const v = proto.parts[k];
      if (Array.isArray(v)) v.forEach((o, i) => { o.userData.part = k + '#' + i; });
      else v.userData.part = k;
    }
  }
  const group = proto.group.clone(true);
  const names = {};
  group.traverse((o) => {
    const k = o.userData.part;
    if (!k) return;
    if (k.includes('#')) { const [n, i] = k.split('#'); (names[n] ||= [])[+i] = o; }
    else names[k] = o;
  });
  const parts = names;
  if (type === 'villager') {
    parts.carry = {};
    for (const r of ['wood', 'food', 'gold', 'stone']) {
      const m = carryMesh(r);
      m.position.set(0, 0.6, -0.14);
      m.visible = false;
      parts.root.add(m);
      parts.carry[r] = m;
    }
  }
  return { group, parts };
}

// ---------------- buildings ----------------

function plinth(p, w, d, color = C.darkstone) {
  p.box(w, 0.9, d, color, 0, -0.35, 0);
}

function timberHouse(p, w, h, d, roof, x = 0, z = 0, y = 0) {
  p.box(w, h, d, C.plaster, x, y + h / 2, z);
  // timber frame
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.box(0.06, h, 0.06, C.darkwood, x + sx * w / 2, y + h / 2, z + sz * d / 2);
  p.box(w + 0.04, 0.06, d + 0.04, C.darkwood, x, y + h, z);
  p.box(w + 0.02, 0.05, d + 0.02, C.darkwood, x, y + 0.03, z);
  p.add(G.gable(w + 0.2, h * 0.75, d + 0.22), roof, x, y + h, z);
}

function flag(p, color, x, y, z, h = 0.9) {
  p.add(G.cyl(0.02, 0.02, h, 5), C.darkwood, x, y + h / 2, z);
  p.box(0.02, 0.2, 0.32, color, x, y + h - 0.12, z + 0.16);
}

function stakes(p, pts, h = 1.0) {
  pts.forEach(([x, z], i) => {
    const hh = h * (0.92 + ((i * 7) % 3) * 0.05);
    p.add(G.cyl(0.065, 0.065, hh, 6), C.wood, x, hh / 2 - 0.1, z);
    p.add(G.cone(0.065, 0.16, 6), C.wood, x, hh - 0.02, z);
  });
}

// Half a tile of palisade from the centre out along +z (turned toward each neighbouring wall).
export function createWallLink() {
  if (hasModel('palisade_link')) return instantiate('palisade_link', '#ffffff').root;
  if (!gc.has('wall_link')) {
    const p = new Parts();
    stakes(p, [[0, 0.14], [0, 0.28], [0, 0.42]]);
    p.box(0.035, 0.04, 0.5, C.darkwood, 0.07, 0.3, 0.25);
    gc.set('wall_link', p.geometry());
  }
  const m = new THREE.Mesh(gc.get('wall_link'), vcMat);
  m.castShadow = true;
  return m;
}

const buildingBuilders = {
  blacksmith(t) {
    const p = new Parts();
    plinth(p, 2.9, 2.9);
    p.box(1.6, 1.0, 1.3, C.stone, -0.5, 0.5, -0.6);
    p.add(G.gable(1.7, 0.6, 1.4), t.roof, -0.5, 1.0, -0.6);
    p.box(0.4, 1.9, 0.4, C.darkstone, -1.05, 0.95, -0.95);
    p.box(0.3, 0.12, 0.1, 0x444444, 0.75, 0.4, 0.35);
    flag(p, t.main, 1.25, 0, -1.2);
    return p;
  },
  market(t) {
    const p = new Parts();
    plinth(p, 3.9, 3.9, C.stone);
    timberHouse(p, 2.6, 0.75, 1.0, t.roof, 0, -1.25);
    for (const [x, z] of [[-1.15, 0.1], [1.15, 0.1], [-1.15, 1.3], [1.15, 1.3]]) {
      p.box(0.9, 0.3, 0.3, C.wood, x, 0.2, z + 0.15);
      p.box(0.95, 0.04, 0.7, t.main, x, 0.95, z);
    }
    return p;
  },
  university(t) {
    const p = new Parts();
    plinth(p, 2.9, 2.9, C.stone);
    p.box(2.4, 1.1, 1.3, C.plaster, 0, 0.55, -0.4);
    p.add(G.gable(2.5, 0.65, 1.4), t.roof, 0, 1.1, -0.4);
    p.box(0.75, 2.2, 0.75, C.stone, 0, 1.1, 0.45);
    p.add(G.pyramid(0.8, 1.0, 0.8), t.roof, 0, 2.7, 0.45);
    return p;
  },
  castle(t) {
    const p = new Parts();
    plinth(p, 3.9, 3.9, C.stone);
    for (const s of [-1, 1]) { p.box(3.2, 1.3, 0.3, C.stone, 0, 0.65, s * 1.6); p.box(0.3, 1.3, 3.2, C.stone, s * 1.6, 0.65, 0); }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { p.add(G.cyl(0.42, 0.42, 1.9, 10), C.stone, sx * 1.6, 0.95, sz * 1.6); p.add(G.cone(0.48, 0.75, 10), t.roof, sx * 1.6, 2.3, sz * 1.6); }
    p.box(1.5, 2.6, 1.5, C.stone, 0, 1.3, -0.2);
    flag(p, t.main, 0, 2.6, -0.2, 1.0);
    return p;
  },
  palisade_wall() {
    const p = new Parts();
    stakes(p, [[-0.07, -0.04], [0.07, -0.04], [0, 0.07]], 1.05);
    return p;
  },
  palisade_gate(t) {
    const p = new Parts();
    stakes(p, [[-0.44, 0], [0.44, 0], [-0.5, 0.1], [0.5, -0.1]], 1.3);
    p.box(1.1, 0.12, 0.14, C.darkwood, 0, 1.1, 0);
    for (const sx of [-1, 1]) p.box(0.05, 0.85, 0.36, C.wood, sx * 0.33, 0.42, -0.22);
    p.box(0.24, 0.3, 0.02, t.main, 0, 0.85, 0.08);
    return p;
  },
  outpost(t) {
    const p = new Parts();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.box(0.08, 1.9, 0.08, C.darkwood, sx * 0.32, 0.85, sz * 0.32);
    p.box(0.8, 0.06, 0.8, C.wood, 0, 1.4, 0);
    p.add(G.pyramid(1.0, 0.45, 1.0), t.roof, 0, 1.85, 0);
    p.box(0.18, 0.4, 0.02, t.main, 0.25, 1.6, 0.41);
    return p;
  },
  dock(t) {
    const p = new Parts();
    for (const x of [-1.2, 0, 1.2]) for (const z of [-1.2, 0, 1.2]) p.add(G.cyl(0.07, 0.07, 2.4, 6), C.darkwood, x, -1.0, z);
    p.box(2.9, 0.1, 2.9, C.wood, 0, 0.18, 0);
    timberHouse(p, 1.4, 0.8, 1.0, t.roof, -0.6, -0.6, 0.23);
    flag(p, t.main, 1.1, 0.23, -1.1);
    return p;
  },
  monastery(t) {
    const p = new Parts();
    plinth(p, 2.9, 2.9, C.stone);
    p.box(1.4, 1.5, 2.4, C.plaster, 0, 0.75, 0);
    p.add(G.gable(2.5, 0.7, 1.6), t.roof, 0, 1.5, 0);
    p.box(0.6, 2.4, 0.6, C.stone, 0.9, 1.2, -0.9);
    p.add(G.pyramid(0.7, 0.6, 0.7), t.roof, 0.9, 2.7, -0.9);
    return p;
  },
  siege_workshop(t) {
    const p = new Parts();
    plinth(p, 2.9, 2.9);
    timberHouse(p, 2.4, 1.2, 1.6, t.roof, 0, -0.4, 0);
    p.box(0.8, 0.08, 1.4, C.wood, 0.4, 0.2, 0.9);
    flag(p, t.main, 1.2, 0, 1.2);
    return p;
  },
  town_center(t) {
    const p = new Parts();
    plinth(p, 3.9, 3.9, C.stone);
    p.box(3.9, 0.12, 3.9, C.darkstone, 0, 0.06, 0);
    timberHouse(p, 3.0, 1.1, 2.2, t.roof, 0, 0.35, 0.1);
    // stone keep in the middle
    p.box(1.2, 2.5, 1.2, C.stone, 0, 1.35, -0.2);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      p.box(0.25, 0.22, 0.25, C.stone, Math.cos(a) * 0.5 + 0, 2.7, Math.sin(a) * 0.5 - 0.2);
    }
    p.add(G.pyramid(1.4, 1.1, 1.4), t.roof, 0, 3.15, -0.2);
    // corner towers
    for (const [x, z] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) {
      p.add(G.cyl(0.28, 0.32, 1.6, 8), C.stone, x, 0.8, z);
      p.add(G.cone(0.38, 0.6, 8), t.roof, x, 1.9, z);
    }
    // gate and stairs
    p.box(0.6, 0.8, 0.1, C.darkwood, 0, 0.55, 1.47);
    p.box(1.0, 0.1, 0.4, C.stone, 0, 0.15, 1.75);
    flag(p, t.main, 0, 3.6, -0.2, 1.1);
    // banners
    p.box(0.3, 0.6, 0.02, t.main, -0.7, 1.1, 1.48);
    p.box(0.3, 0.6, 0.02, t.main, 0.7, 1.1, 1.48);
    return p;
  },
  house(t) {
    const p = new Parts();
    plinth(p, 1.7, 1.7);
    p.box(1.7, 0.1, 1.7, C.stone, 0, 0.05, 0);
    timberHouse(p, 1.3, 0.75, 1.0, t.roof, 0, 0, 0.1);
    p.box(0.22, 0.4, 0.04, C.darkwood, 0, 0.3, 0.52);
    p.box(0.18, 0.15, 0.04, 0x3c5a7a, 0.42, 0.5, 0.52);
    p.box(0.16, 0.5, 0.16, C.stone, 0.42, 1.15, -0.2);
    p.box(0.3, 0.3, 0.3, C.wood, -0.75, 0.25, 0.55); // crate
    return p;
  },
  mill(t) {
    const p = new Parts();
    plinth(p, 1.7, 1.7);
    p.add(G.cyl(0.55, 0.7, 1.8, 8), C.plaster, 0, 0.9, 0);
    p.add(G.cyl(0.72, 0.72, 0.12, 8), C.darkwood, 0, 0.06, 0);
    p.add(G.cone(0.72, 0.8, 8), t.roof, 0, 2.2, 0);
    p.box(0.25, 0.45, 0.05, C.darkwood, 0, 0.25, 0.63);
    for (let i = 0; i < 3; i++) p.add(G.cyl(0.12, 0.12, 0.25, 8), C.straw, -0.7 + i * 0.1, 0.12, 0.6 - i * 0.25, 0, 0, Math.PI / 2);
    return p;
  },
  lumber_camp(t) {
    const p = new Parts();
    plinth(p, 1.8, 1.8);
    for (const [x, z] of [[-0.7, -0.6], [0.7, -0.6], [-0.7, 0.3], [0.7, 0.3]]) p.box(0.08, 1.0, 0.08, C.darkwood, x, 0.5, z);
    p.box(1.7, 0.08, 1.2, t.roof, 0, 1.05, -0.15, 0.15, 0, 0);
    for (let i = 0; i < 5; i++) p.add(G.cyl(0.11, 0.11, 1.2, 7), i % 2 ? C.wood : C.darkwood, -0.3 + (i % 3) * 0.22, 0.12 + Math.floor(i / 3) * 0.2, -0.2, 0, 0, Math.PI / 2);
    p.box(0.3, 0.25, 0.3, C.darkwood, 0.55, 0.12, 0.65);
    p.box(0.02, 0.2, 0.08, C.metal, 0.55, 0.38, 0.65);
    flag(p, t.main, -0.8, 0, 0.75, 0.9);
    return p;
  },
  mining_camp(t) {
    const p = new Parts();
    plinth(p, 1.8, 1.8);
    for (const [x, z] of [[-0.7, -0.6], [0.7, -0.6], [-0.7, 0.3], [0.7, 0.3]]) p.box(0.08, 0.95, 0.08, C.darkwood, x, 0.47, z);
    p.add(G.gable(1.7, 0.4, 1.2), t.roof, 0, 0.95, -0.15);
    // cart
    p.box(0.55, 0.25, 0.35, C.wood, 0.2, 0.3, 0.55);
    p.add(G.cyl(0.13, 0.13, 0.05, 8), C.darkwood, 0.05, 0.15, 0.75, Math.PI / 2, 0, 0);
    p.add(G.cyl(0.13, 0.13, 0.05, 8), C.darkwood, 0.35, 0.15, 0.75, Math.PI / 2, 0, 0);
    p.add(G.dodec(0.12), C.gold, 0.15, 0.48, 0.55);
    p.add(G.dodec(0.11), 0xa0a0a0, 0.32, 0.47, 0.5);
    p.add(G.dodec(0.2), 0x8d8880, -0.4, 0.15, -0.15);
    flag(p, t.main, -0.8, 0, 0.75, 0.9);
    return p;
  },
  farm(t) {
    const p = new Parts();
    p.box(2.9, 0.06, 2.9, 0x6b4a2c, 0, 0.0, 0);
    for (let i = 0; i < 6; i++) p.box(2.6, 0.05, 0.16, 0x553a22, 0, 0.04, -1.2 + i * 0.48);
    // fence posts
    for (const [x, z] of [[-1.45, -1.45], [1.45, -1.45], [-1.45, 1.45], [1.45, 1.45]]) p.box(0.06, 0.3, 0.06, C.darkwood, x, 0.15, z);
    // scarecrow in team colors
    p.add(G.cyl(0.015, 0.015, 0.8, 4), C.darkwood, 1.1, 0.4, 1.1);
    p.box(0.4, 0.03, 0.03, C.darkwood, 1.1, 0.62, 1.1);
    p.box(0.18, 0.22, 0.1, t.main, 1.1, 0.58, 1.1);
    p.add(G.ico(0.06, 0), C.straw, 1.1, 0.78, 1.1);
    return p;
  },
  barracks(t) {
    const p = new Parts();
    plinth(p, 2.8, 2.8);
    p.box(2.8, 0.1, 2.8, C.stone, 0, 0.05, 0);
    p.box(2.3, 1.1, 1.7, C.stone, 0, 0.6, -0.3);
    p.add(G.gable(2.5, 0.75, 1.95), t.roof, 0, 1.15, -0.3);
    p.box(0.5, 0.7, 0.05, C.darkwood, 0, 0.45, 0.56);
    // weapon rack and dummy
    p.box(0.8, 0.05, 0.05, C.darkwood, -0.7, 0.6, 1.0);
    for (let i = 0; i < 4; i++) p.box(0.02, 0.7, 0.02, C.metal, -1.0 + i * 0.2, 0.45, 1.02, 0.15, 0, 0);
    p.add(G.cyl(0.02, 0.02, 0.8, 4), C.darkwood, 0.8, 0.4, 0.95);
    p.add(G.cyl(0.12, 0.1, 0.3, 6), C.straw, 0.8, 0.65, 0.95);
    p.add(G.ico(0.08, 0), C.straw, 0.8, 0.88, 0.95);
    p.box(0.35, 0.03, 0.03, C.darkwood, 0.8, 0.7, 0.95);
    p.box(0.5, 0.75, 0.02, t.main, 0.65, 0.7, 0.57);
    p.box(0.5, 0.75, 0.02, t.main, -0.65, 0.7, 0.57);
    flag(p, t.main, 1.15, 1.1, -1.1, 1.0);
    return p;
  },
  archery_range(t) {
    const p = new Parts();
    plinth(p, 2.8, 2.8);
    p.box(2.8, 0.08, 2.8, 0x9a8a6a, 0, 0.04, 0);
    for (const [x, z] of [[-1.1, -1.2], [1.1, -1.2], [-1.1, -0.2], [1.1, -0.2]]) p.box(0.1, 1.2, 0.1, C.darkwood, x, 0.6, z);
    p.add(G.gable(2.5, 0.6, 1.4), t.roof, 0, 1.2, -0.7);
    p.box(2.3, 0.7, 0.08, C.wood, 0, 0.35, -1.25);
    // targets
    for (const x of [-0.8, 0, 0.8]) {
      p.add(G.cyl(0.25, 0.25, 0.06, 12), C.white, x, 0.45, 1.1, Math.PI / 2, 0, 0);
      p.add(G.cyl(0.16, 0.16, 0.07, 12), 0xc23b3b, x, 0.45, 1.1, Math.PI / 2, 0, 0);
      p.add(G.cyl(0.06, 0.06, 0.08, 10), 0xf2c440, x, 0.45, 1.1, Math.PI / 2, 0, 0);
      p.box(0.05, 0.4, 0.05, C.darkwood, x, 0.2, 1.15);
    }
    flag(p, t.main, -1.25, 0, 1.25, 1.2);
    return p;
  },
  stable(t) {
    const p = new Parts();
    plinth(p, 2.8, 2.8);
    p.box(2.8, 0.08, 2.8, 0x8a7a55, 0, 0.04, 0);
    p.box(2.4, 1.0, 1.5, C.wood, 0, 0.5, -0.5);
    p.add(G.gable(2.6, 0.8, 1.75), t.roof, 0, 1.0, -0.5);
    for (let i = 0; i < 3; i++) p.box(0.5, 0.6, 0.04, C.darkwood, -0.75 + i * 0.75, 0.35, 0.26);
    // fence and hay
    for (let i = 0; i < 5; i++) p.box(0.06, 0.4, 0.06, C.darkwood, -1.2 + i * 0.6, 0.2, 1.25);
    p.box(2.5, 0.05, 0.04, C.darkwood, 0, 0.32, 1.25);
    p.box(0.45, 0.3, 0.3, C.hay, 0.9, 0.15, 0.6);
    p.box(0.45, 0.3, 0.3, C.hay, 0.75, 0.45, 0.6);
    flag(p, t.main, 1.2, 1.0, -1.2, 0.9);
    return p;
  },
  tower(t) {
    const p = new Parts();
    plinth(p, 1.7, 1.7);
    p.add(G.cyl(0.6, 0.78, 2.8, 8), C.stone, 0, 1.4, 0);
    p.add(G.cyl(0.78, 0.7, 0.3, 8), C.darkstone, 0, 2.9, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      p.box(0.2, 0.22, 0.16, C.stone, Math.cos(a) * 0.7, 3.15, Math.sin(a) * 0.7, 0, -a, 0);
    }
    p.add(G.cone(0.62, 0.9, 8), t.roof, 0, 3.55, 0);
    p.box(0.12, 0.3, 0.05, 0x222222, 0, 1.9, 0.66);
    p.box(0.22, 0.4, 0.05, C.darkwood, 0, 0.25, 0.77);
    flag(p, t.main, 0, 3.95, 0, 0.7);
    return p;
  },
};

// Animated unit from a Blender model.
function createModelUnit(model_, teamHex, type = model_) {
  const { root: model, mixer, actions } = instantiate(model_, teamHex);
  const group = new THREE.Group();
  const root = new THREE.Group();
  group.add(root);
  root.add(model);
  const parts = { root, mixer, actions, current: null };
  if (model_ === ELEPHANT.model) {
    // both variants share the body, skeleton and clips; the elite adds its armour meshes
    root.scale.setScalar(ELEPHANT.scale);
    const elite = type === 'elite_war_elephant';
    parts.lods = [[], [], []];
    model.traverse((o) => {
      const m = /^(animal|std|elite)_lod(\d)/.exec(o.name);
      if (!m || !o.isMesh) return;
      if (m[1] === 'elite' && !elite) { o.visible = false; return; }
      o.frustumCulled = false; // skinned bounds are the rest pose; the death roll leaves them
      parts.lods[+m[2]].push(o);
    });
    parts.elephant = { lod: -1, attack: 0, idleNext: 0, hp: null, react: 0 };
  }
  // villagers are the smallest figures on the map: drawn a little larger so they read at a glance
  if (type === 'villager') root.scale.setScalar(1.15);
  const axe = model.getObjectByName('tool_axe'), bow = model.getObjectByName('tool_bow');
  if (axe || bow) { parts.tools = { axe, bow }; if (bow) bow.visible = false; }
  if (type === 'villager') {
    parts.carry = {};
    for (const r of ['wood', 'food', 'gold', 'stone']) {
      const m = carryMesh(r);
      m.position.set(0, 0.6, 0.14);
      m.visible = false;
      root.add(m);
      parts.carry[r] = m;
    }
  }
  return { group, parts };
}

// variant: another model of the same building, such as 'town_center_feudal' for the Feudal Age.
export function createBuilding(type, teamHex, variant) {
  const team = teamColors(teamHex);
  const key = type + teamHex;
  const group = new THREE.Group();
  let main;
  if (variant && hasModel(variant)) {
    main = instantiate(variant, teamHex).root;
  } else if (hasModel(type)) {
    main = instantiate(type, teamHex).root;
  } else {
    if (!gc.has('B' + key)) gc.set('B' + key, buildingBuilders[type](team).geometry());
    main = new THREE.Mesh(gc.get('B' + key), vcMat);
    main.castShadow = true; main.receiveShadow = true;
  }
  group.add(main);
  const parts = { main };
  // yard props from the Blender library appear once the building is finished
  const dressing = [];
  main.traverse((o) => { if (o.userData.dressing) dressing.push(o); });
  if (dressing.length) parts.dressing = dressing;
  if (type === 'mill' && hasModel('mill')) {
    parts.blades = main.getObjectByName('blades');
  } else if (type === 'mill') {
    const blades = new Parts();
    blades.add(G.cyl(0.05, 0.05, 0.2, 6), C.darkwood, 0, 0, 0, Math.PI / 2, 0, 0);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      blades.box(0.08, 1.1, 0.02, C.darkwood, Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0.08, 0, 0, a - Math.PI / 2);
      blades.box(0.22, 0.9, 0.015, C.white, Math.cos(a) * 0.6 + Math.cos(a + Math.PI / 2) * 0.1, Math.sin(a) * 0.6 + Math.sin(a + Math.PI / 2) * 0.1, 0.09, 0, 0, a - Math.PI / 2);
    }
    const m = blades.mesh();
    m.position.set(0, 1.75, 0.75);
    main.add(m);
    parts.blades = m;
  }
  if (type === 'farm') {
    const m = cropField();
    m.position.y = 0.05; // standing in the furrows
    group.add(m);
    parts.crops = m;
    // freshly turned, darker earth rather than the pale yard soil
    main.traverse((o) => {
      const mt = o.isMesh && o.material;
      if (mt && mt.name === 'soil' && !mt.userData.tilled) { mt.userData.tilled = true; mt.color.multiplyScalar(0.62); }
    });
  }
  // construction scaffolding
  const size = BUILDINGS[type].size;
  const sc = new Parts();
  const e = size / 2 - 0.12;
  sc.box(size - 0.1, 0.06, size - 0.1, 0x8a6b45, 0, 0.03, 0);
  if (type !== 'farm' && !BUILDINGS[type].wall) {
    for (const [x, z] of [[-e, -e], [e, -e], [-e, e], [e, e]]) sc.box(0.06, 1.4, 0.06, C.wood, x, 0.7, z);
    for (const y of [0.5, 1.1]) {
      sc.box(size - 0.2, 0.04, 0.08, C.wood, 0, y, e);
      sc.box(size - 0.2, 0.04, 0.08, C.wood, 0, y, -e);
      sc.box(0.08, 0.04, size - 0.2, C.wood, e, y, 0);
      sc.box(0.08, 0.04, size - 0.2, C.wood, -e, y, 0);
    }
  }
  parts.scaffold = sc.mesh();
  group.add(parts.scaffold);
  return { group, parts };
}

// ---------------- resources (non-tree) ----------------

export function createResource(type, seed = 0.5) {
  const made = resourceModel(type, seed); // the Blender mines and bushes, when loaded
  if (made) return made;
  const p = new Parts();
  const rnd = (k) => { const s = Math.sin(seed * 999 + k * 77.7) * 43758.5; return s - Math.floor(s); };
  let mat = vcMat;
  if (type === 'fish') {
    // a shoal just under the surface: silver backs, fins breaking the water and a few ripples
    for (let i = 0; i < 5; i++) {
      const a = rnd(i) * 6.28, r = 0.12 + rnd(i + 3) * 0.28;
      const x = Math.cos(a) * r, z = Math.sin(a) * r, yaw = rnd(i + 6) * 6.28;
      p.add(G.sphere(0.06, 6, 4), i % 2 ? 0x8fa3ad : 0x6d808a, x, -0.01, z, 0, yaw, 0, 1, 0.5, 2.6);
      p.add(G.cone(0.025, 0.07, 3), 0x4f5d66, x, 0.03, z, 0, yaw, 0);
      p.add(G.cone(0.05, 0.08, 3), 0x6d808a, x - Math.sin(yaw) * 0.17, -0.01, z - Math.cos(yaw) * 0.17, Math.PI / 2, yaw, 0, 1, 0.3, 1);
    }
    for (let i = 0; i < 3; i++) p.add(G.torus(0.16 + i * 0.14, 0.008, 3, 20), 0xdfeaf0, (rnd(i + 20) - 0.5) * 0.2, 0.0, (rnd(i + 21) - 0.5) * 0.2, Math.PI / 2, 0, 0);
    return p.mesh(mat);
  }
  if (type === 'berry') {
    for (let i = 0; i < 4; i++) p.add(G.ico(0.22 + rnd(i) * 0.08, 0), i % 2 ? 0x3f7a2c : 0x4c8a34, (rnd(i + 9) - 0.5) * 0.35, 0.22 + rnd(i + 3) * 0.1, (rnd(i + 5) - 0.5) * 0.35);
    for (let i = 0; i < 10; i++) p.add(G.ico(0.04, 0), rnd(i + 20) > 0.5 ? 0xc0304a : 0x7d2a80, (rnd(i + 30) - 0.5) * 0.55, 0.22 + rnd(i + 40) * 0.25, (rnd(i + 50) - 0.5) * 0.55);
  } else if (type === 'gold' || type === 'stone') {
    const base = type === 'gold' ? 0x8f8270 : 0x9c9a94;
    for (let i = 0; i < 3; i++) p.add(G.dodec(0.22 + rnd(i) * 0.1), base, (rnd(i + 1) - 0.5) * 0.4, 0.12, (rnd(i + 2) - 0.5) * 0.4, rnd(i) * 3, rnd(i + 3) * 3, 0);
    if (type === 'gold') {
      mat = shinyMat;
      for (let i = 0; i < 5; i++) p.add(G.dodec(0.08 + rnd(i + 7) * 0.05), C.gold, (rnd(i + 11) - 0.5) * 0.5, 0.25 + rnd(i + 12) * 0.12, (rnd(i + 13) - 0.5) * 0.5, rnd(i) * 3, 0, 0);
    } else {
      for (let i = 0; i < 4; i++) p.add(G.box(0.14, 0.12, 0.14), 0xc9c6bd, (rnd(i + 11) - 0.5) * 0.5, 0.28 + rnd(i + 12) * 0.1, (rnd(i + 13) - 0.5) * 0.5, rnd(i) * 3, rnd(i + 1) * 3, 0);
    }
  }
  return p.mesh(mat);
}

// Translucent placement preview for a building.
export function createGhost(type) {
  const { group } = createBuilding(type, '#ffffff');
  const mat = new THREE.MeshBasicMaterial({ color: 0x66ff88, transparent: true, opacity: 0.45, depthWrite: false });
  group.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = false; } });
  group.userData.ghostMat = mat;
  return group;
}

// ---------- the crops in a field ----------
// Rows of cereal along the furrows: each tuft is two crossed cards cut out of a painted texture
// (art/foliage.py -> crops.webp). setCrops(mesh, f) shows how much food is left (1 = freshly sown):
// a full field stands tall and lush green; as it is harvested the crop turns olive, then golden and
// straw-pale, gets shorter and thins out, tuft by tuft, down to the bare soil. The tufts sway with
// the same wind as the trees.
let cropTex = null, cropGeo = null;
function cropGeometry() {
  if (cropGeo) return cropGeo;
  const pos = [], uv = [], rnd = [], idx = [];
  let seed = 7;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // two staggered lines of tufts along each of the six furrows
  for (let i = 0; i < 6; i++) for (let line = 0; line < 2; line++) for (let j = 0; j < 13; j++) {
    const x = -1.26 + j * 0.21 + line * 0.105 + (r() - 0.5) * 0.06, z = -1.2 + i * 0.48 + (line - 0.5) * 0.17 + (r() - 0.5) * 0.06;
    const w = 0.38 + r() * 0.1, h = 0.44 + r() * 0.16, keep = r(), turn = r() * Math.PI;
    for (let c = 0; c < 2; c++) {
      const a = turn + c * Math.PI / 2, dx = Math.cos(a) * w / 2, dz = Math.sin(a) * w / 2, b = pos.length / 3;
      pos.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + dx, h, z + dz, x - dx, h, z - dz);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      rnd.push(keep, keep, keep, keep);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  cropGeo = new THREE.BufferGeometry();
  cropGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  cropGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  cropGeo.setAttribute('aKeep', new THREE.Float32BufferAttribute(rnd, 1));
  cropGeo.setIndex(idx);
  cropGeo.computeVertexNormals();
  // the normals point up, so a field lights like a mass of stalks rather than flat cards
  const n = cropGeo.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return cropGeo;
}

function cropField() {
  if (!cropTex) {
    cropTex = new THREE.TextureLoader().load('./textures/crops.webp');
    cropTex.colorSpace = THREE.SRGBColorSpace;
    cropTex.anisotropy = 4;
  }
  const u = { uGrowth: { value: 1 }, ...WIND };
  const mat = applyFog(new THREE.MeshStandardMaterial({ map: cropTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95, metalness: 0 }));
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, rr) => {
    if (prev) prev(sh, rr);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aKeep;\nvarying float vKeep;\nuniform float uWindTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vKeep = aKeep;
        {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float top = uv.y * uv.y;
          float sway = sin(uWindTime * 1.9 + wp.x * 0.8 + wp.z * 0.6) * 0.6 + sin(uWindTime * 3.1 + wp.x * 1.7) * 0.4;
          transformed.x += sway * 0.035 * top;
          transformed.z += sway * 0.015 * top;
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vKeep;\nuniform float uGrowth;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          // fewer tufts as the field is harvested
          if (vKeep > 0.25 + 0.75 * uGrowth) discard;
          vec3 green = vec3(0.13, 0.5, 0.13), gold = vec3(0.84, 0.72, 0.3), straw = vec3(0.64, 0.5, 0.31);
          vec3 tint = uGrowth > 0.5 ? mix(gold, green, (uGrowth - 0.5) * 2.0) : mix(straw, gold, uGrowth * 2.0);
          // a young crop's ears are green and small: hold the bright grain heads back until it ripens
          float lum = dot(diffuseColor.rgb, vec3(0.333));
          diffuseColor.rgb *= mix(1.0, 0.55, smoothstep(0.5, 0.75, lum) * smoothstep(0.55, 1.0, uGrowth));
          diffuseColor.rgb *= tint * 1.15;
        }`);
  };
  mat.customProgramCacheKey = () => 'cropfield';
  const m = new THREE.Mesh(cropGeometry(), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  m.userData.growth = u.uGrowth;
  return m;
}

// f: food left as a share of the field's full yield (0..1); b: how far the field is built (0..1)
export function setCrops(mesh, f, b) {
  mesh.userData.growth.value = Math.max(0, Math.min(1, f));
  mesh.scale.set(1, Math.max(0.05, (0.3 + 0.7 * f) * b), 1);
}
