// Loads the Blender-made models (public/models/*.json, glTF with embedded data). Any model that is
// missing or fails to load falls back to the procedural one in models.js.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyFog } from './scene.js';
import { teamColors } from './models.js';

export const MODEL_NAMES = [
  'villager', 'villager_b', 'villager_f', 'militia', 'men_at_arms', 'long_swordsman', 'two_handed_swordsman', 'champion', 'spearman', 'pikeman', 'halberdier', 'archer', 'crossbowman', 'arbalester', 'skirmisher', 'elite_skirmisher', 'scout', 'knight', 'monk',
  'mangonel', 'ram', 'scorpion', 'war_elephant', 'fishing_ship', 'sheep', 'boar', 'deer',
  'trees', 'resources', 'props', 'town_center_dark', 'town_center_feudal', 'town_center_castle', 'town_center_imperial', 'house', 'mill', 'lumber_camp', 'mining_camp', 'farm', 'barracks', 'barracks_dark', 'archery_range', 'stable', 'tower',
  'dock', 'monastery', 'siege_workshop', 'outpost', 'palisade_wall', 'palisade_link', 'palisade_gate',
  'blacksmith', 'market', 'university', 'castle',
];
const gltfs = {};
let loading = null;

// Some hosts (the Claude artifact viewer) forbid fetching data: URLs, which is how glTF JSON embeds
// its buffers. So decode the buffers here and hand GLTFLoader a self-contained binary GLB instead.
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toGlb(json) {
  const parts = [];
  let total = 0;
  const offsets = (json.buffers || []).map((b) => {
    const m = /^data:[^,]*;base64,(.*)$/.exec(b.uri || '');
    if (!m) throw new Error('buffer is not an embedded data URL');
    const bytes = b64ToBytes(m[1]);
    const at = total;
    parts.push(bytes);
    total += Math.ceil(bytes.length / 4) * 4;
    return at;
  });
  for (const v of json.bufferViews || []) {
    v.byteOffset = (v.byteOffset || 0) + offsets[v.buffer];
    v.buffer = 0;
  }
  json.buffers = total ? [{ byteLength: total }] : [];
  const bin = new Uint8Array(total);
  parts.forEach((p, i) => bin.set(p, offsets[i]));
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = Math.ceil(jsonBytes.length / 4) * 4;
  const glb = new Uint8Array(12 + 8 + jsonLen + (total ? 8 + total : 0));
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, glb.length, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  glb.fill(0x20, 20, 20 + jsonLen);
  glb.set(jsonBytes, 20);
  if (total) {
    const at = 20 + jsonLen;
    dv.setUint32(at, total, true);
    dv.setUint32(at + 4, 0x004e4942, true); // 'BIN'
    glb.set(bin, at + 8);
  }
  return glb.buffer;
}

export function loadAssets() {
  if (loading) return loading;
  const loader = new GLTFLoader();
  loading = Promise.all(MODEL_NAMES.map((name) => new Promise((resolve) => {
    const fail = (err) => { console.warn(`model ${name} not loaded, using built-in shape`, err?.message || err); resolve(); };
    fetch(`./models/${name}.json`, { cache: 'no-cache' }) // revalidate: model files keep their names between releases
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((json) => loader.parse(toGlb(json), './models/', onLoad, fail))
      .catch(fail);
    function onLoad(g) {
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = !o.isSkinnedMesh;
        if (o.material.name === 'prop') { o.material.roughness = 0.9; o.material.metalness = 0; o.userData.dressing = true; }
        applyFog(o.material);
        if (UNIT_MODELS.has(name)) rimLight(o.material);
      });
      gltfs[name] = g;
      resolve();
    }
  })));
  return loading;
}

export function hasModel(name) { return !!gltfs[name]; }

const teamMats = new Map();
// Swap "team_*" materials for copies tinted in the owner's color. Villagers wear undyed homespun
// with just a hint of it, so soldiers in full colours stand out from workers at a glance.
const HOMESPUN = new THREE.Color(0x8c7458);

// Units (not buildings or scenery): a soft warm light on their outline, so small figures stand
// out from the grass and earth around them at the game's camera distance.
const UNIT_MODELS = new Set(['villager', 'villager_b', 'villager_f', 'militia', 'men_at_arms', 'long_swordsman', 'two_handed_swordsman', 'champion',
  'spearman', 'pikeman', 'halberdier', 'archer', 'crossbowman', 'arbalester', 'skirmisher', 'elite_skirmisher', 'scout', 'knight', 'monk', 'war_elephant']);
const rimmed = new WeakSet(); // (a cloned material copies userData but not onBeforeCompile)
function rimLight(mat) {
  if (rimmed.has(mat)) return;
  rimmed.add(mat);
  mat.userData.rim = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `{
        float rim = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
        outgoingLight += vec3(1.0, 0.93, 0.8) * pow(rim, 3.0) * 0.38;
      }
      #include <opaque_fragment>`);
  };
  const key = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.customProgramCacheKey = () => key + '-rim';
}
// Baked atlases ('teamtex_*' materials, art/blender/elephant_hd/runtime.py) carry a team mask in the
// colour map's alpha: masked texels were baked with neutral grey team cloth and take the player colour,
// everything else (gold embroidery, wood, steel) keeps its baked colour.
function teamTexMaterial(src, hex) {
  const m = src.clone();
  const team = { value: new THREE.Color(hex) };
  applyFog(m);
  const fog = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    fog(sh, r);
    sh.uniforms.uTeam = team;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTeam;')
      .replace('#include <map_fragment>', `#ifdef USE_MAP
        vec4 texel = texture2D(map, vMapUv);
        diffuseColor.rgb *= mix(texel.rgb, texel.rgb * uTeam / 0.448, clamp((1.0 - texel.a) * 2.0, 0.0, 1.0));
      #endif`);
  };
  m.customProgramCacheKey = () => 'teamtex';
  return m;
}

// Per-model settings for the HD war elephant (one file holds both variants, three LODs each).
export const ELEPHANT = {
  model: 'war_elephant', scale: 0.85, walkSpeed: 1.25, // model units per second at timeScale 1
  impact: { Attack_Thrust: 0.95, Attack_Sweep: 1.0, Attack_Structural: 1.5, Trample: 1.32 },
  lodDist: [20, 45], deathTime: 5.5,
  skinTone: 0.72, // the baked skin reads near-white under the game's sun: darken it to a dusty grey
};

function tint(root, teamHex, civilian = false) {
  const t = teamColors(teamHex);
  // workers wear homespun dyed well towards their colour: plainer than soldiers, but their side is clear
  if (civilian) t.main = HOMESPUN.clone().lerp(new THREE.Color(teamHex), 0.62).getHex();
  root.traverse((o) => {
    if (o.isMesh && o.material.name === 'elephant_skin_rt' && !o.material.userData.toned) {
      o.material.color.multiplyScalar(ELEPHANT.skinTone);
      o.material.userData.toned = true;
    }
    if (o.isMesh && o.material.name.startsWith('teamtex')) {
      const key = o.material.uuid + teamHex;
      if (!teamMats.has(key)) { const m = teamTexMaterial(o.material, t.main); if (o.material.userData.rim) rimLight(m); teamMats.set(key, m); }
      o.material = teamMats.get(key);
      return;
    }
    if (!o.isMesh || !o.material.name.startsWith('team')) return;
    const key = o.material.uuid + teamHex;
    let m = teamMats.get(key);
    if (!m) {
      m = o.material.clone();
      m.color.set(o.material.name === 'team_roof' ? t.roof : t.main);
      applyFog(m);
      if (o.material.userData.rim) rimLight(m);
      teamMats.set(key, m);
    }
    o.material = m;
  });
}

export function instantiate(name, teamHex) {
  const g = gltfs[name];
  const skinned = g.animations.length > 0;
  const root = skinned ? cloneSkinned(g.scene) : g.scene.clone(true);
  tint(root, teamHex, name.startsWith('villager'));
  let mixer = null, actions = null;
  if (skinned) {
    mixer = new THREE.AnimationMixer(root);
    actions = {};
    for (const clip of g.animations) actions[clip.name] = mixer.clipAction(clip);
  }
  return { root, mixer, actions };
}

// Tree variants (art/blender/trees.py) as plain geometries for instancing: name -> BufferGeometry.
export function treeGeometries() {
  const g = gltfs.trees;
  if (!g) return null;
  const out = {};
  g.scene.traverse((o) => { if (o.isMesh) out[o.name] = o.geometry; });
  return out;
}

// Mines and berry bushes (art/blender/resources.py): a copy of one of the variants for `type`.
const resMats = {};
export function resourceModel(type, seed) {
  const g = gltfs.resources;
  if (!g) return null;
  const prefix = type === 'berry' ? 'berry_' : type === 'gold' ? 'gold_' : type === 'stone' ? 'stone_' : null;
  if (!prefix) return null;
  const options = [];
  g.scene.traverse((o) => { if (o.name.startsWith(prefix) && o.parent === g.scene) options.push(o); });
  if (!options.length) return null;
  if (!resMats.rock) {
    resMats.rock = applyFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }));
    resMats.gold = applyFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.85, emissive: 0x3a2400 }));
  }
  const src = options[Math.floor(seed * options.length) % options.length];
  const root = src.clone(true);
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.material = o.material.name === 'gold' ? resMats.gold : resMats.rock;
    o.castShadow = true; o.receiveShadow = true;
  });
  const wrap = new THREE.Group();
  wrap.add(root);
  return wrap;
}

// The prop library (art/blender/props.py): name -> BufferGeometry, all sharing one vertex-coloured material.
export function propGeometries() {
  const g = gltfs.props;
  if (!g) return null;
  const out = {};
  g.scene.traverse((o) => { if (o.isMesh && o.parent === g.scene) out[o.name] = o.geometry; });
  return out;
}
