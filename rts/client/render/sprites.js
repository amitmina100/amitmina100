// Experimental pre-rendered building sprites (art/blender/barracks_hd/sprite.py), behind a
// development toggle: add ?sprites=1 to the URL (or localStorage.sprites = '1').
//
// Each sprite is an orthographic Cycles render of the high-detail master along the game's fixed
// view direction, with a packed data image: depth along the view direction (16 bit in R,G), a
// building coverage and team-cloth mask (B). The building layer rebuilds every pixel's world
// position from that depth and writes a true gl_FragDepth, so units walking behind or in front of
// it are hidden correctly at any zoom; a second, transparent layer draws the ground shadow and the
// trodden earth. Picking, selection rings, health bars and fog of war work from the entity, as
// for the 3D models.
import * as THREE from 'three';
import { fogUniforms } from './scene.js';
import { teamColors } from './models.js';

export const SPRITES_ON = (() => {
  try { return new URLSearchParams(location.search).get('sprites') === '1' || localStorage.getItem('sprites') === '1'; } catch { return false; }
})();
export const SPRITE_NAMES = ['barracks_dark'];
const sprites = {};
let loading = null;

export function loadSprites() {
  if (!SPRITES_ON) return Promise.resolve();
  return (loading ||= load());
}

async function load() {
  const loader = new THREE.TextureLoader();
  const tex = (url, srgb) => new Promise((res) => loader.load(url, (t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.minFilter = srgb ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
    t.magFilter = srgb ? THREE.LinearFilter : THREE.NearestFilter;
    t.generateMipmaps = srgb;
    t.anisotropy = 4;
    res(t);
  }, undefined, () => res(null)));
  await Promise.all(SPRITE_NAMES.map(async (name) => {
    try {
      const meta = await (await fetch(`./sprites/${name}/meta.json`, { cache: 'no-cache' })).json();
      const views = {};
      for (const v of meta.views) {
        const [color, data] = await Promise.all([tex(`./sprites/${name}/${v}_color.webp`, true), tex(`./sprites/${name}/${v}_data.png`, false)]);
        if (color && data) views[v] = { color, data };
      }
      if (Object.keys(views).length) sprites[name] = { meta, views };
    } catch (e) { console.warn('sprite', name, 'not loaded', e?.message || e); }
  }));
}

export function hasSprite(name) { return SPRITES_ON && !!sprites[name]; }

const VERT = /* glsl */`
  uniform vec3 uR; uniform vec3 uU;
  varying vec2 vUv;
  varying vec3 vPlaneW;
  void main() {
    vUv = uv;
    vec3 p = uR * position.x + uU * position.y;   // the plane through the anchor, facing the camera
    vec4 w = modelMatrix * vec4(p, 1.0);
    vPlaneW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const FRAG = /* glsl */`
  uniform sampler2D uColor; uniform sampler2D uData;
  uniform vec3 uFw; uniform float uDepth; uniform mat4 uProjView;
  uniform vec3 uTeam; uniform sampler2D uFogTex; uniform float uMapSize; uniform float uShadowLayer;
  varying vec2 vUv;
  varying vec3 vPlaneW;
  void main() {
    vec4 d = texture2D(uData, vUv);
    float cover = step(0.25, d.b);
    float team = clamp((d.b - 0.5) * 2.0, 0.0, 1.0);
    if (uShadowLayer < 0.5) { if (cover < 0.5) discard; }
    else if (cover >= 0.5) discard;
    vec4 c = texture2D(uColor, vUv);
    if (uShadowLayer > 0.5 && c.a < 0.01) discard;
    float depth = ((d.r * 255.0 * 256.0 + d.g * 255.0) / 65535.0 * 2.0 - 1.0) * uDepth;
    vec3 wp = vPlaneW + uFw * depth;
    vec4 clip = uProjView * vec4(wp, 1.0);
    gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = c.rgb;
    col = mix(col, col * uTeam * 1.6, team);
    // fog of war, as in scene.js applyFog
    vec2 fuv = wp.xz / uMapSize;
    float fv = texture2D(uFogTex, fuv).r * step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 dim = mix(vec3(lum), col, 0.55) * 0.5;
    col = fv < 0.5 ? mix(vec3(0.0), dim, fv * 2.0) : mix(dim, col, (fv - 0.5) * 2.0);
    gl_FragColor = vec4(col, uShadowLayer > 0.5 ? c.a : 1.0);
    #include <colorspace_fragment>
  }`;

// Model-space basis of the sprite plane for a relative view yaw (degrees), matching the game camera
// (three.js: camera at target + (sin yaw, ., cos yaw) * d).
function basis(yawDeg, pitch) {
  const y = (yawDeg * Math.PI) / 180;
  const off = new THREE.Vector3(Math.sin(y) * Math.cos(pitch), Math.sin(pitch), Math.cos(y) * Math.cos(pitch));
  const F = off.clone().negate().normalize();
  const R = new THREE.Vector3().crossVectors(F, new THREE.Vector3(0, 1, 0)).normalize();
  const U = new THREE.Vector3().crossVectors(R, F).normalize();
  return { F, R, U };
}

// A sprite for `name` seen at camera yaw camYaw (radians) on a building group rotated by rotY.
export function createSprite(name, teamHex, camYaw, rotY) {
  const s = sprites[name];
  const rel = ((((camYaw - rotY) * 180) / Math.PI) % 360 + 360) % 360;
  const view = s.meta.views.reduce((a, b) => (Math.abs(((b - rel + 540) % 360) - 180) < Math.abs(((a - rel + 540) % 360) - 180) ? b : a));
  const { F, R, U } = basis(view, s.meta.pitch);
  const t = teamColors(teamHex);
  const group = new THREE.Group();
  const geo = new THREE.PlaneGeometry(s.meta.size, s.meta.size);
  for (const layer of [0, 1]) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: s.views[view].color }, uData: { value: s.views[view].data },
        uR: { value: R }, uU: { value: U }, uFw: { value: new THREE.Vector3() }, uDepth: { value: s.meta.depth },
        uProjView: { value: new THREE.Matrix4() }, uTeam: { value: new THREE.Color(t.main) },
        uFogTex: fogUniforms.uFogTex, uMapSize: fogUniforms.uMapSize, uShadowLayer: { value: layer },
      },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: layer === 1, depthWrite: layer === 0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = layer;
    mesh.onBeforeRender = (renderer, scene, camera) => {
      mat.uniforms.uProjView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      mat.uniforms.uFw.value.copy(F).transformDirection(mesh.matrixWorld);
    };
    group.add(mesh);
  }
  group.userData.spriteView = view;
  return group;
}
