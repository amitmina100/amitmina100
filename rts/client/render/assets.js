// Loads the Blender-made models (public/models/*.json, glTF with embedded data). Any model that is
// missing or fails to load falls back to the procedural one in models.js.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyFog } from './scene.js';
import { teamColors } from './models.js';

export const MODEL_NAMES = [
  'villager', 'swordsman', 'spearman', 'archer', 'scout', 'knight', 'sheep', 'boar', 'deer',
  'town_center', 'house', 'mill', 'lumber_camp', 'mining_camp', 'farm', 'barracks', 'archery_range', 'stable', 'tower',
];
const gltfs = {};
let loading = null;

export function loadAssets() {
  if (loading) return loading;
  const loader = new GLTFLoader();
  loading = Promise.all(MODEL_NAMES.map((name) => new Promise((resolve) => {
    loader.load(`./models/${name}.json`, (g) => {
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = !o.isSkinnedMesh;
        applyFog(o.material);
      });
      gltfs[name] = g;
      resolve();
    }, undefined, (err) => { console.warn(`model ${name} not loaded, using built-in shape`, err?.message || err); resolve(); });
  })));
  return loading;
}

export function hasModel(name) { return !!gltfs[name]; }

const teamMats = new Map();
// Swap "team_*" materials for copies tinted in the owner's color.
function tint(root, teamHex) {
  const t = teamColors(teamHex);
  root.traverse((o) => {
    if (!o.isMesh || !o.material.name.startsWith('team')) return;
    const key = o.material.uuid + teamHex;
    let m = teamMats.get(key);
    if (!m) {
      m = o.material.clone();
      m.color.set(o.material.name === 'team_roof' ? t.roof : t.main);
      applyFog(m);
      teamMats.set(key, m);
    }
    o.material = m;
  });
}

export function instantiate(name, teamHex) {
  const g = gltfs[name];
  const skinned = g.animations.length > 0;
  const root = skinned ? cloneSkinned(g.scene) : g.scene.clone(true);
  tint(root, teamHex);
  let mixer = null, actions = null;
  if (skinned) {
    mixer = new THREE.AnimationMixer(root);
    actions = {};
    for (const clip of g.animations) actions[clip.name] = mixer.clipAction(clip);
  }
  return { root, mixer, actions };
}
