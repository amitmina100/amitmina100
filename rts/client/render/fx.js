import * as THREE from 'three';
import { applyFog } from './scene.js';

const MAX_P = 3000;

export class FX {
  constructor(s3d) {
    this.s3d = s3d;
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_P * 3);
    this.col = new Float32Array(MAX_P * 3);
    this.alpha = new Float32Array(MAX_P);
    this.size = new Float32Array(MAX_P);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uScale: { value: window.innerHeight * 0.5 } },
      vertexShader: `
        attribute vec3 aColor; attribute float aAlpha; attribute float aSize;
        varying vec3 vColor; varying float vAlpha;
        uniform float uScale;
        void main() {
          vColor = aColor; vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.15, d));
        }`,
    });
    this.mat = mat;
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    s3d.scene.add(pts);
    this.parts = [];

    // arrows
    const arrowGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.45, 4).rotateX(Math.PI / 2);
    this.arrowMat = new THREE.MeshBasicMaterial({ color: 0x3b2a1a });
    this.arrowGeo = arrowGeo;
    this.arrows = [];
    this.arrowPool = [];

    // move markers
    this.markers = [];
    this.markerGeo = new THREE.RingGeometry(0.3, 0.42, 24).rotateX(-Math.PI / 2);
  }

  resize() { this.mat.uniforms.uScale.value = window.innerHeight * 0.5 * Math.min(window.devicePixelRatio, 2); }

  burst(x, y, z, o = {}) {
    const n = o.count ?? 10;
    const c = new THREE.Color(o.color ?? 0xb8a888);
    for (let i = 0; i < n && this.parts.length < MAX_P; i++) {
      const a = Math.random() * Math.PI * 2, sp = (o.speed ?? 1) * (0.4 + Math.random() * 0.6);
      this.parts.push({
        x: x + (Math.random() - 0.5) * (o.spread ?? 0.2), y, z: z + (Math.random() - 0.5) * (o.spread ?? 0.2),
        vx: Math.cos(a) * sp, vy: (o.up ?? 1) * (0.5 + Math.random()), vz: Math.sin(a) * sp,
        life: 0, max: (o.life ?? 1) * (0.6 + Math.random() * 0.6), size: (o.size ?? 0.3) * (0.7 + Math.random() * 0.6),
        grow: o.grow ?? 1.5, g: o.gravity ?? 0, drag: o.drag ?? 1.5, r: c.r, gg: c.g, b: c.b, a0: o.alpha ?? 0.8,
      });
    }
  }

  // A mangonel stone: a slow, high lob.
  rock(from, to) {
    if (!this.rockGeo) {
      this.rockGeo = new THREE.DodecahedronGeometry(0.13, 0);
      this.rockMat = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.9, flatShading: true });
    }
    const m = new THREE.Mesh(this.rockGeo, this.rockMat);
    m.castShadow = true;
    this.s3d.scene.add(m);
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    this.arrows.push({ m, from, to, t: 0, dur: d / 9 + 0.1, arc: 1 + d * 0.3, rock: true });
  }

  arrow(from, to) {
    let m = this.arrowPool.pop();
    if (!m) { m = new THREE.Mesh(this.arrowGeo, this.arrowMat); this.s3d.scene.add(m); }
    m.visible = true;
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    this.arrows.push({ m, from, to, t: 0, dur: d / 16 + 0.05, arc: Math.min(1.5, d * 0.12) });
  }

  bolt(from, to) {
    if (!this.boltGeo) {
      this.boltGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.9, 5).rotateX(Math.PI / 2);
      this.boltMat = new THREE.MeshStandardMaterial({ color: 0x4a3420, roughness: 0.8 });
    }
    const m = new THREE.Mesh(this.boltGeo, this.boltMat);
    this.s3d.scene.add(m);
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    this.arrows.push({ m, from, to, t: 0, dur: d / 14 + 0.05, arc: Math.min(0.4, d * 0.03), bolt: true });
  }

  marker(x, z, color = 0x7dff8a) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
    const m = new THREE.Mesh(this.markerGeo, mat);
    m.position.set(x, this.s3d.heightAt(x, z) + 0.06, z);
    m.renderOrder = 3;
    this.s3d.scene.add(m);
    this.markers.push({ m, t: 0 });
  }

  update(dt) {
    // particles
    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life += dt;
      if (p.life >= p.max) { this.parts[i] = this.parts[this.parts.length - 1]; this.parts.pop(); continue; }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k; p.vy = p.vy * k - p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    for (const p of this.parts) {
      const f = p.life / p.max;
      this.pos[n * 3] = p.x; this.pos[n * 3 + 1] = p.y; this.pos[n * 3 + 2] = p.z;
      this.col[n * 3] = p.r; this.col[n * 3 + 1] = p.gg; this.col[n * 3 + 2] = p.b;
      this.alpha[n] = p.a0 * (1 - f) * Math.min(1, f * 8);
      this.size[n] = p.size * (1 + f * p.grow);
      n++;
    }
    this.geo.setDrawRange(0, n);
    for (const k of ['position', 'aColor', 'aAlpha', 'aSize']) this.geo.attributes[k].needsUpdate = true;

    // arrows
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.t += dt;
      const f = Math.min(1, a.t / a.dur);
      const x = a.from.x + (a.to.x - a.from.x) * f;
      const z = a.from.z + (a.to.z - a.from.z) * f;
      const y = a.from.y + (a.to.y - a.from.y) * f + Math.sin(f * Math.PI) * a.arc;
      const f2 = Math.min(1, f + 0.02);
      const x2 = a.from.x + (a.to.x - a.from.x) * f2, z2 = a.from.z + (a.to.z - a.from.z) * f2;
      const y2 = a.from.y + (a.to.y - a.from.y) * f2 + Math.sin(f2 * Math.PI) * a.arc;
      a.m.position.set(x, y, z);
      if (a.rock) a.m.rotation.set(a.t * 7, a.t * 5, 0);
      else a.m.lookAt(x2, y2, z2);
      if (f >= 1) {
        if (a.rock || a.bolt) this.s3d.scene.remove(a.m);
        else { a.m.visible = false; this.arrowPool.push(a.m); }
        this.arrows.splice(i, 1);
      }
    }

    // markers
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const mk = this.markers[i];
      mk.t += dt;
      const f = mk.t / 0.6;
      mk.m.scale.setScalar(1.3 - f * 0.7);
      mk.m.material.opacity = 0.9 * (1 - f);
      if (f >= 1) { this.s3d.scene.remove(mk.m); mk.m.material.dispose(); this.markers.splice(i, 1); }
    }
  }
}
