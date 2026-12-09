// Post-processing: ground-truth ambient occlusion (soft contact shadows where things meet the
// ground and each other) and a gentle warm colour grade with a vignette. Can be switched off
// (graphics: low) for slow machines; the choice is remembered.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const GradeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 0.9);                       // a touch less saturated
      c *= mix(vec3(0.94, 0.96, 1.04), vec3(1.05, 1.0, 0.9), smoothstep(0.1, 0.7, l)); // cool shadows, warm light
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);      // soft contrast
      vec2 d = vUv - 0.5;
      c *= 1.0 - 0.32 * pow(clamp(length(d * vec2(1.25, 1.0)) * 1.35, 0.0, 1.0), 2.6); // vignette
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export function graphicsHigh() { return (localStorage.getItem('graphics') || 'high') === 'high'; }
export function setGraphicsHigh(on) { localStorage.setItem('graphics', on ? 'high' : 'low'); }

export class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    const comp = (this.composer = new EffectComposer(renderer, rt));
    comp.addPass(new RenderPass(scene, camera));
    const ao = (this.ao = new GTAOPass(scene, camera, size.x, size.y));
    ao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.6, thickness: 1.2, scale: 1.25, samples: 12 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    ao.blendIntensity = 0.9;
    comp.addPass(ao);
    comp.addPass(new OutputPass()); // tone mapping + sRGB
    comp.addPass(new ShaderPass(GradeShader));
    this.enabled = graphicsHigh();
  }

  setSize(w, h) {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  render(scene, camera) {
    if (this.enabled) this.composer.render();
    else this.renderer.render(scene, camera);
  }
}
