// Sound effects (generated with ElevenLabs, stored in public/sounds) played through Web Audio.
// Sounds in the world are placed relative to the camera: louder near the centre of the view,
// panned left/right, silent off screen, and rate-limited so a big battle does not turn to noise.

import * as THREE from 'three';
import { BUILDINGS } from '../shared/defs.js';

const FILES = [
  'chop1', 'chop2', 'mine1', 'mine2', 'farm1', 'farm2', 'farm3', 'farm4', 'butcher1', 'butcher2', 'butcher3', 'butcher4', 'forage', 'build1', 'build2',
  'sword1', 'sword2', 'sword3', 'spear', 'bow', 'arrowhit', 'die1', 'die2',
  'horse', 'sheep', 'boar', 'collapse', 'bell', 'horn', 'fanfare', 'complete', 'ambient',
  // one per building, played when it is selected (bld_barracks.mp3 and so on)
  ...Object.keys(BUILDINGS).map((t) => `bld_${t}`),
  // played when a unit or animal is selected, a few takes each
  'sel_horse_a', 'sel_horse_b', 'sel_horse_c', 'sel_sheep_a', 'sel_sheep_b', 'sel_deer_a', 'sel_deer_b',
  'sel_boar_a', 'sel_boar_b', 'sel_vil_m_a', 'sel_vil_m_b', 'sel_vil_m_c', 'sel_vil_f_a', 'sel_vil_f_b', 'sel_vil_f_c',
  // spoken (Old Turkic) or creaked when a unit takes an order
  'ord_vil_m_a', 'ord_vil_m_b', 'ord_vil_m_c', 'ord_vil_m_d', 'ord_vil_f_a', 'ord_vil_f_b', 'ord_vil_f_c', 'ord_vil_f_d',
  'sel_sol_a', 'sel_sol_b', 'sel_sol_c', 'sel_monk_a', 'sel_monk_b',
  'ord_sol_a', 'ord_sol_b', 'ord_sol_c', 'ord_sol_d', 'ord_monk_a', 'ord_monk_b', 'ord_siege_a', 'ord_siege_b',
];
// Each sound name may pick one of several files.
const GROUPS = {
  chop: ['chop1', 'chop2'], mine: ['mine1', 'mine2'], farm: ['farm1', 'farm2', 'farm3', 'farm4'],
  butcher: ['butcher1', 'butcher2', 'butcher3', 'butcher4'], build: ['build1', 'build2'],
  sword: ['sword1', 'sword2', 'sword3'], die: ['die1', 'die2'],
  sel_horse: ['sel_horse_a', 'sel_horse_b', 'sel_horse_c'], sel_sheep: ['sel_sheep_a', 'sel_sheep_b'],
  sel_deer: ['sel_deer_a', 'sel_deer_b'], sel_boar: ['sel_boar_a', 'sel_boar_b'],
  sel_vil_m: ['sel_vil_m_a', 'sel_vil_m_b', 'sel_vil_m_c'], sel_vil_f: ['sel_vil_f_a', 'sel_vil_f_b', 'sel_vil_f_c'],
  sel_sol: ['sel_sol_a', 'sel_sol_b', 'sel_sol_c'], sel_monk: ['sel_monk_a', 'sel_monk_b'],
  ord_vil_m: ['ord_vil_m_a', 'ord_vil_m_b', 'ord_vil_m_c', 'ord_vil_m_d'], ord_vil_f: ['ord_vil_f_a', 'ord_vil_f_b', 'ord_vil_f_c', 'ord_vil_f_d'],
  ord_sol: ['ord_sol_a', 'ord_sol_b', 'ord_sol_c', 'ord_sol_d'], ord_monk: ['ord_monk_a', 'ord_monk_b'], ord_siege: ['ord_siege_a', 'ord_siege_b'],
};
// per-sound volume and the most of it that may start within 120 ms
const MIX = {
  chop: [0.45, 2], mine: [0.4, 2], farm: [0.3, 1], butcher: [0.3, 1], forage: [0.3, 1], build: [0.4, 2],
  sword: [0.4, 3], spear: [0.45, 2], bow: [0.3, 3], arrowhit: [0.25, 2], die: [0.45, 2],
  horse: [0.4, 1], sheep: [0.45, 1], boar: [0.5, 1], collapse: [0.6, 1],
  bell: [0.7, 1], horn: [0.55, 1], fanfare: [0.55, 1], complete: [0.45, 1],
  ...Object.fromEntries(Object.keys(BUILDINGS).map((t) => [`bld_${t}`, [0.5, 1]])),
  sel_horse: [0.45, 1], sel_sheep: [0.45, 1], sel_deer: [0.45, 1], sel_boar: [0.45, 1], sel_vil_m: [0.5, 1], sel_vil_f: [0.5, 1],
  sel_sol: [0.5, 1], sel_monk: [0.5, 1],
  ord_vil_m: [0.5, 1], ord_vil_f: [0.5, 1], ord_sol: [0.5, 1], ord_monk: [0.5, 1], ord_siege: [0.45, 1],
};

const v3 = new THREE.Vector3();

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.enabled = true;
    this.recent = {}; // name -> start times (ms)
    this.s3d = null;
    this.world = null;
  }

  // Create the context and start loading. Safe to call many times.
  init() {
    if (this.ctx) return this.ctx;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch { return null; }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? 1 : 0;
    this.master.connect(this.ctx.destination);
    for (const name of FILES) {
      fetch(`./sounds/${name}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((data) => new Promise((ok, bad) => this.ctx.decodeAudioData(data, ok, bad)))
        .then((buf) => { this.buffers[name] = buf; if (name === 'ambient' && this.wantAmbient) this.startAmbient(); })
        .catch(() => { /* that sound just stays silent */ });
    }
    return this.ctx;
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? 1 : 0;
  }

  attach(s3d, world) { this.s3d = s3d; this.world = world; }

  // Where a point in the world sits for the listener: [volume 0..1, pan -1..1].
  place(x, z) {
    const s = this.s3d;
    if (!s) return [1, 0];
    const d = Math.hypot(x - s.cam.x, z - s.cam.z);
    const reach = s.cam.dist * 0.75 + 6;
    let vol = Math.max(0, 1 - d / reach);
    vol = 0.15 + 0.85 * vol * vol;
    v3.set(x, s.heightAt ? s.heightAt(x, z) : 0, z).project(s.camera);
    if (Math.abs(v3.x) > 1.15 || Math.abs(v3.y) > 1.2 || v3.z > 1) return [0, 0];
    return [vol, Math.max(-0.8, Math.min(0.8, v3.x * 0.8))];
  }

  // Play a named sound. opts: x, z (world position; omit for an interface sound), vol, delay (s), rate.
  play(name, opts = {}) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const mix = MIX[name] || [0.5, 2];
    const now = performance.now();
    const rec = (this.recent[name] = (this.recent[name] || []).filter((t) => now - t < 120));
    if (rec.length >= mix[1]) return;
    let vol = mix[0] * (opts.vol ?? 1), pan = 0;
    if (opts.x !== undefined) {
      const [pv, pp] = this.place(opts.x, opts.z);
      vol *= pv; pan = pp;
    }
    if (vol < 0.02) return;
    const list = GROUPS[name] || [name];
    const buf = this.buffers[list[Math.floor(Math.random() * list.length)]];
    if (!buf) return;
    rec.push(now);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (opts.rate ?? 1) * (0.92 + Math.random() * 0.16);
    const g = this.ctx.createGain();
    g.gain.value = vol;
    let node = src.connect(g);
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(this.master);
    src.start(this.ctx.currentTime + (opts.delay || 0));
  }

  // Wind and birds under everything while a game runs.
  startAmbient() {
    this.wantAmbient = true;
    if (!this.ctx || this.ambient || !this.buffers.ambient) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.ambient;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.22;
    src.connect(g).connect(this.master);
    src.start();
    this.ambient = src;
  }
}

export const audio = new GameAudio();
