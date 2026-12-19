// Textured ground: six Blender-baked layers (public/textures/*.webp, colour + height in alpha)
// blended per vertex by a splat map. Layers meet along their height maps, so grass gives way to
// dirt around pebbles and tufts instead of in a blurry fade, and the blended height bump-shades
// the surface.

import * as THREE from 'three';

export const LAYERS = ['grass', 'drygrass', 'dirt', 'forest', 'rock', 'sand'];
const textures = {};
let loading = null;

export function loadGround() {
  if (loading) return loading;
  const loader = new THREE.TextureLoader();
  loading = Promise.all(LAYERS.map((n) => new Promise((resolve) => {
    loader.load(`./textures/${n}.webp`, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.SRGBColorSpace; // alpha (height) is not colour-converted
      t.anisotropy = 8;
      textures[n] = t;
      resolve();
    }, undefined, () => { console.warn('ground texture missing', n); resolve(); });
  })));
  return loading;
}

export function groundReady() { return LAYERS.every((n) => textures[n]); }

// Patch a MeshStandardMaterial (which already has the fog-of-war patch) to draw the layers.
// Geometry needs attributes aSplatA = (dry, dirt, forest, rock) and aSplatB = (sand, wet, shade).
export function addGround(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    LAYERS.forEach((n, i) => { sh.uniforms[`uL${i}`] = { value: textures[n] }; });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSplatA; attribute vec3 aSplatB;
        varying vec4 vSplatA; varying vec3 vSplatB; varying vec3 vGW;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vSplatA = aSplatA; vSplatB = aSplatB;
        vGW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vSplatA; varying vec3 vSplatB; varying vec3 vGW;
        uniform sampler2D uL0, uL1, uL2, uL3, uL4, uL5;
        float gHeight, gBump;
        // two samples per layer at unrelated scales and angles hide the repeat
        vec4 layer(sampler2D t, vec2 p, float k) {
          // a slight mip bias keeps fine grain from flickering at game zoom
          vec4 a = texture2D(t, p / (4.6 * k), 0.6);
          vec2 q = mat2(0.8, -0.6, 0.6, 0.8) * p / (11.3 * k) + vec2(0.31, 0.57);
          vec4 b = texture2D(t, q, 0.6);
          return mix(a, b, 0.38);
        }
        // bump from a screen-space height gradient (as three.js bump maps do)
        vec3 bumpNormal(vec3 pos, vec3 n, float h, float strength) {
          vec3 dpx = dFdx(pos), dpy = dFdy(pos);
          vec2 dh = vec2(dFdx(h), dFdy(h)) * strength;
          vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
          float det = dot(dpx, r1);
          det *= (float(gl_FrontFacing) * 2.0 - 1.0);
          vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
          return normalize(abs(det) * n - grad);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 p = vGW.xz;
          vec4 L0 = layer(uL0, p, 2.3), L1 = layer(uL1, p + 17.0, 2.5), L2 = layer(uL2, p + 41.0, 1.7);
          vec4 L3 = layer(uL3, p + 7.0, 1.6), L4 = layer(uL4, p + 29.0, 2.2), L5 = layer(uL5, p + 3.0, 2.0);
          // grass: keep the variation but not the pixel-level contrast (which reads as static)
          L0.rgb = mix(texture2D(uL0, p / 10.6, 9.0).rgb, L0.rgb, 0.5) * vec3(1.3, 1.36, 1.2);
          L1.rgb = mix(texture2D(uL1, p / 11.5, 9.0).rgb, L1.rgb, 0.55) * 1.12;
          float w1 = vSplatA.x, w2 = vSplatA.y, w3 = vSplatA.z, w4 = vSplatA.w, w5 = vSplatB.x;
          float w0 = max(0.0, 1.0 - (w1 + w2 + w3 + w4 + w5));
          // height-based blend: the layer that sticks out wins near a transition
          float depth = 0.22;
          float h0 = L0.a + w0, h1 = L1.a + w1, h2 = L2.a + w2, h3 = L3.a + w3, h4 = L4.a + w4, h5 = L5.a + w5;
          float top = max(max(max(h0, h1), max(h2, h3)), max(h4, h5)) - depth;
          float b0 = max(h0 - top, 0.0) * step(0.001, w0), b1 = max(h1 - top, 0.0) * step(0.001, w1);
          float b2 = max(h2 - top, 0.0) * step(0.001, w2), b3 = max(h3 - top, 0.0) * step(0.001, w3);
          float b4 = max(h4 - top, 0.0) * step(0.001, w4), b5 = max(h5 - top, 0.0) * step(0.001, w5);
          float bs = b0 + b1 + b2 + b3 + b4 + b5 + 1e-5;
          vec4 g = (L0 * b0 + L1 * b1 + L2 * b2 + L3 * b3 + L4 * b4 + L5 * b5) / bs;
          gHeight = g.a;
          gBump = (b2 + b4 + b5) / bs; // bump only on dirt, rock and sand: on grass it reads as static
          // broad patches of lighter and darker ground, so the map is not one even carpet
          float macro = texture2D(uL0, p / 97.0).a * 0.6 + texture2D(uL3, p / 53.0 + 0.4).a * 0.4;
          vec3 col = g.rgb * (0.82 + macro * 0.36);
          // wet ground near water, and shading (forest floor under the canopy, building bases)
          col = mix(col, col * vec3(0.55, 0.52, 0.48), vSplatB.y);
          col *= 1.0 - vSplatB.z;
          diffuseColor.rgb = col;
        }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = bumpNormal(-vViewPosition, normal, gHeight, 0.22 * gBump);`);
  };
  mat.customProgramCacheKey = () => 'fogofwar-ground';
  return mat;
}
