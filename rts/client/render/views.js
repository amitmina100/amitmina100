// Keeps a 3D object for every entity in the world and animates it.

import { audio } from '../audio.js';
import * as THREE from 'three';
import { createUnit, createBuilding, createResource, createCarcass, createWallLink } from './models.js';
import { hasSprite, createSprite } from './sprites.js';
import { ELEPHANT } from './assets.js';
import { UNITS, BUILDINGS, RESOURCES, HUNT } from '../../shared/defs.js';
import { WATER_LEVEL } from '../../shared/map.js';

// The villager's clip for each kind of work (by what the sim says it is gathering), and when in
// each clip the tool lands (as a fraction of the clip), for the chips and the sound.
const JOB_CLIP = { wood: 'chop', gold: 'mine', stone: 'mine', farm: 'farm', berry: 'forage', meat: 'butcher', fish: 'forage' };
const IMPACT = { chop: 0.69, mine: 0.78, build: 0.72, farm: 0.56, forage: 0.5, butcher: 0.5 };

const WATER_Y = WATER_LEVEL + 0.06; // the drawn water surface

const ringGeo = new THREE.RingGeometry(0.88, 1, 32).rotateX(-Math.PI / 2);
const ringMats = {
  own: new THREE.MeshBasicMaterial({ color: 0x7dff8a, transparent: true, opacity: 0.85, depthWrite: false }),
  enemy: new THREE.MeshBasicMaterial({ color: 0xff5a4a, transparent: true, opacity: 0.85, depthWrite: false }),
  neutral: new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0.85, depthWrite: false }),
};
const rallyGeo = new THREE.ConeGeometry(0.12, 0.3, 6);

const TC_AGES = ['dark', 'feudal', 'castle', 'imperial'];

export class Views {
  constructor(s3d, world, fx) {
    this.s3d = s3d; this.world = world; this.fx = fx;
    this.views = new Map();
    this.treeTiles = new Map();
    this.dying = [];
    this.selected = new Set();
    world.on('add', (e) => this.add(e));
    world.on('remove', (e) => this.remove(e));
    world.on('event', (ev) => this.event(ev));
    this.rally = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 5).translate(0, 0.45, 0), new THREE.MeshBasicMaterial({ color: 0x4a3420 }));
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.22, 0.3).translate(0, 0.75, 0.15), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.rallyFlag = flag;
    this.rally.add(pole, flag);
    this.rally.visible = false;
    s3d.scene.add(this.rally);
    // waypoint flags and the dashed trail joining them (Shift + right-click routes)
    this.wpPole = pole.geometry; this.wpFlagGeo = flag.geometry;
    this.wpPoleMat = pole.material;
    this.wpFlags = [];
    this.trailPos = new Float32Array(3 * 2048);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.trail = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.8, depthWrite: false }));
    this.trail.frustumCulled = false; this.trail.renderOrder = 4;
    s3d.scene.add(this.trail);
  }

  wpFlag(i, color) {
    let f = this.wpFlags[i];
    if (!f) {
      f = new THREE.Group();
      const cloth = new THREE.Mesh(this.wpFlagGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
      f.add(new THREE.Mesh(this.wpPole, this.wpPoleMat), cloth);
      f.userData.cloth = cloth;
      f.scale.setScalar(1.6);
      this.s3d.scene.add(f);
      this.wpFlags[i] = f;
    }
    f.userData.cloth.material.color.set(color);
    f.visible = true;
    return f;
  }

  // Flags at each queued waypoint of the selected units, joined by a dashed
  // trail that starts at the unit and hugs the ground.
  updateRoutes(t) {
    const w = this.world, h = this.s3d.heightAt, pos = this.trailPos;
    let nf = 0, nv = 0;
    const seg = (x0, z0, x1, z1) => {
      const len = Math.hypot(x1 - x0, z1 - z0), steps = Math.max(1, Math.round(len / 0.6));
      for (let k = 0; k < steps; k += 2) { // every other piece: dashed
        if (nv + 2 > pos.length / 3) return;
        const a = k / steps, b = Math.min(1, (k + 1) / steps);
        for (const f of [a, b]) {
          const x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f;
          pos[nv * 3] = x; pos[nv * 3 + 1] = h(x, z) + 0.12; pos[nv * 3 + 2] = z; nv++;
        }
      }
    };
    for (const id of this.selected) {
      const e = w.ents.get(id);
      if (!e || e.kind !== 'unit' || e.o !== w.you || !e.q) continue;
      let px = e.rx, pz = e.rz;
      const col = this.color(e.o);
      for (const [x, z] of e.q) {
        seg(px, pz, x, z);
        // flags shared by a group sit at slightly different spots: draw one per ~1.2 tiles
        let dup = false;
        for (let j = 0; j < nf; j++) { const p = this.wpFlags[j].position; if (Math.hypot(p.x - x, p.z - z) < 1.2) { dup = true; break; } }
        if (!dup && nf < 120) {
          const f = this.wpFlag(nf++, col);
          f.position.set(x, h(x, z), z);
          f.userData.cloth.rotation.y = Math.sin(t * 3 + x) * 0.25;
        }
        px = x; pz = z;
      }
    }
    for (let j = nf; j < this.wpFlags.length; j++) this.wpFlags[j].visible = false;
    this.trail.geometry.setDrawRange(0, nv);
    this.trail.geometry.attributes.position.needsUpdate = true;
    this.trail.visible = nv > 0;
  }

  color(owner) { return this.world.players[owner]?.color || '#888888'; }

  add(e) {
    const scene = this.s3d.scene;
    let v;
    if (e.kind === 'unit') {
      const { group, parts } = createUnit(e.t, this.color(e.o), e.id);
      scene.add(group);
      v = { e, group, parts, phase: Math.random() * 10, act: 0, owner: e.o, type: e.t };
    } else if (e.kind === 'building') {
      const variant = this.variantOf(e);
      const { group, parts } = createBuilding(e.t, this.color(e.o), variant);
      const s = e.size;
      this.s3d.decor.clearRect(e.tx, e.tz, s);
      // sit on the lowest corner so the plinth covers the slope
      let y = Infinity;
      for (const [dx, dz] of [[0, 0], [s, 0], [0, s], [s, s], [s / 2, s / 2]]) y = Math.min(y, this.s3d.heightAt(e.tx + dx, e.tz + dz));
      if (BUILDINGS[e.t].dock) { y = WATER_Y; group.rotation.y = this.shoreAngle(e); } // decking on the water, facing land
      else if (BUILDINGS[e.t].wall) y = this.s3d.heightAt(e.x, e.z) - 0.04; // walls follow the ground, joined to their neighbours below
      else if (e.o === 1) group.rotation.y = Math.PI; // face the centre-ish
      group.position.set(e.x, y + 0.02, e.z);
      // development toggle (?sprites=1): the finished building is drawn from a pre-rendered sprite
      if (hasSprite(variant)) {
        parts.sprite = createSprite(variant, this.color(e.o), this.s3d.cam.yaw, group.rotation.y);
        parts.sprite.visible = false;
        group.add(parts.sprite);
      }
      scene.add(group);
      v = { e, group, parts, built: -1, variant, bare: false };
      if (BUILDINGS[e.t].wall) { this.views.set(e.id, v); this.wallAt.set(e.tz * this.world.size + e.tx, e.id); this.relinkAround(e.tx, e.tz); }
    } else if (e.t === 'tree') {
      this.s3d.trees.add(e);
      this.treeTiles.set(e.tz * this.world.size + e.tx, e);
      v = { e, tree: true };
    } else if (e.t === 'carcass') {
      const g = createCarcass(e.an);
      g.position.set(e.x, this.s3d.heightAt(e.x, e.z), e.z);
      g.rotation.y = e.a || 0;
      scene.add(g);
      v = { e, group: g, carcass: true };
    } else {
      const mesh = createResource(e.t, (e.tx * 31 + e.tz * 17) % 97 / 97);
      mesh.position.set(e.x, RESOURCES[e.t].water ? WATER_Y : this.s3d.heightAt(e.x, e.z) - 0.02, e.z);
      mesh.rotation.y = (e.tx * 13 + e.tz * 7) % 6;
      scene.add(mesh);
      v = { e, group: mesh, max: RESOURCES[e.t].amount };
    }
    this.views.set(e.id, v);
  }

  // Palisade tiles join up: each wall tile grows half a length of stakes toward every wall or
  // gate beside it (diagonals too), and a gate turns to run along its wall.
  get wallAt() { return (this._wallAt ||= new Map()); }
  relinkAround(tx, tz) {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.relink(tx + dx, tz + dz);
  }
  relink(tx, tz) {
    const S = this.world.size;
    const id = this.wallAt.get(tz * S + tx);
    const v = id && this.views.get(id);
    if (!v) return;
    const def = BUILDINGS[v.e.t];
    const near = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nid = this.wallAt.get((tz + dz) * S + tx + dx);
      if (!nid || !this.views.has(nid)) continue;
      // a diagonal only if no straight neighbour already closes that corner
      if (dx && dz && (this.wallAt.has(tz * S + tx + dx) || this.wallAt.has((tz + dz) * S + tx))) continue;
      near.push([dx, dz]);
    }
    if (def.gate) {
      // run along the first wall found; stay put with none
      const d = near.find(([dx, dz]) => !dx || !dz) || near[0];
      if (d) v.parts.main.rotation.y = d[0] === 0 ? Math.PI / 2 : d[1] === 0 ? 0 : (d[0] === d[1] ? -Math.PI / 4 : Math.PI / 4);
      return;
    }
    if (v.links) v.group.remove(v.links);
    const links = new THREE.Group();
    for (const [dx, dz] of near) {
      const m = createWallLink();
      m.rotation.y = Math.atan2(dx, dz);
      if (dx && dz) m.scale.z = Math.SQRT2;
      links.add(m);
    }
    links.scale.y = v.parts.main.scale.y;
    v.links = links;
    v.group.add(links);
  }

  // A dock's front (+z of the model) points at the land beside it.
  shoreAngle(e) {
    const w = this.world, S = w.size;
    let ax = 0, az = 0;
    for (let z = e.tz - 1; z <= e.tz + e.size; z++)
      for (let x = e.tx - 1; x <= e.tx + e.size; x++) {
        if (x < 0 || z < 0 || x >= S || z >= S || w.map.tiles[z * S + x]) continue;
        ax += x + 0.5 - e.x; az += z + 0.5 - e.z;
      }
    return Math.atan2(ax, az);
  }

  // Buildings redesigned age by age (art/blender/towncenters.py, barracks.py) have a model per age;
  // an age not designed yet falls back to the building's own model.
  variantOf(e) {
    const age = Math.min(3, this.world.players[e.o]?.age || 0);
    if (e.t === 'town_center') return 'town_center_' + TC_AGES[age];
    if (e.t === 'barracks' && age === 0) return 'barracks_dark';
    return null;
  }

  remove(e) {
    const v = this.views.get(e.id);
    if (!v) return;
    this.views.delete(e.id);
    if (e.kind === 'building' && BUILDINGS[e.t].wall && this.wallAt.get(e.tz * this.world.size + e.tx) === e.id) {
      this.wallAt.delete(e.tz * this.world.size + e.tx);
      this.relinkAround(e.tx, e.tz);
    }
    this.setRing(v, null);
    if (v.tree) { this.s3d.trees.remove(e); this.treeTiles.delete(e.tz * this.world.size + e.tx); return; }
    if (e.kind === 'unit' && UNITS[e.t].animal && !e.inside && this.world.isVisible(e)) {
      if (e.t === 'sheep' || e.t === 'boar') audio.play(e.t, { x: e.rx, z: e.rz, rate: e.t === 'sheep' ? 0.9 : 0.8 });
    }
    if (e.kind === 'unit' && (UNITS[e.t].animal || e.inside)) { this.s3d.scene.remove(v.group); return; } // a carcass replaces an animal; a sheltering unit just vanishes
    if (e.kind === 'unit' && v.group.visible) {
      if (v.parts && v.parts.elephant && v.parts.actions.Death) this.play(v.parts, 'Death', { fade: 0.15, once: true });
      this.dying.push({ v, t: 0, kind: 'unit' });
      return;
    }
    if (e.kind === 'building' && v.group.visible && e.b >= 100 && !(BUILDINGS[e.t].farm)) {
      this.dying.push({ v, t: 0, kind: 'building' });
      const s = e.size;
      for (let i = 0; i < 6; i++) {
        this.fx.burst(e.x + (Math.random() - 0.5) * s, v.group.position.y + 0.3, e.z + (Math.random() - 0.5) * s,
          { count: 8, color: 0x9a8f80, size: 0.9, speed: 1.2, up: 1.2, life: 2.2, spread: s * 0.6, alpha: 0.7, grow: 2 });
      }
      return;
    }
    this.s3d.scene.remove(v.group);
  }

  event(ev) {
    const w = this.world;
    if (ev.e === 'shot' && ev.k === 'rock') {
      const a = w.ents.get(ev.a);
      if (!a || (!w.isVisible(a) && w.fogAt(ev.x, ev.z) !== 2)) return;
      const ay = this.unitY(a) + 0.7, by = this.s3d.heightAt(ev.x, ev.z) + 0.2;
      this.fx.rock({ x: a.rx, y: ay, z: a.rz }, { x: ev.x, y: by, z: ev.z });
      return;
    }
    if (ev.e === 'shot' && ev.k === 'bolt') {
      // a scorpion bolt: flat and fast, flying on past the target to the end of its line
      const a = w.ents.get(ev.a);
      if (!a || (!w.isVisible(a) && w.fogAt(ev.x, ev.z) !== 2)) return;
      const ay = this.unitY(a) + 0.55, by = this.s3d.heightAt(ev.x, ev.z) + 0.35;
      this.fx.bolt({ x: a.rx, y: ay, z: a.rz }, { x: ev.x, y: by, z: ev.z });
      return;
    }
    if (ev.e === 'blast') {
      if (w.fogAt(ev.x, ev.z) !== 2 && !w.revealAll) return;
      const y = this.s3d.heightAt(ev.x, ev.z);
      this.fx.burst(ev.x, y + 0.2, ev.z, { count: 14, color: 0x9a8f80, size: 0.5, speed: 2.2, up: 1.4, life: 1.1, spread: 0.8, alpha: 0.85, grow: 2 });
      this.fx.burst(ev.x, y + 0.2, ev.z, { count: 8, color: 0x6b5a48, size: 0.1, speed: 3, up: 3, gravity: 9, life: 0.7, alpha: 1, grow: 0 });
      return;
    }
    if (ev.e === 'shot') {
      const a = w.ents.get(ev.a), b = w.ents.get(ev.b);
      if (!a || !b) return;
      if (!w.isVisible(a) && !w.isVisible(b)) return;
      const ax = a.kind === 'unit' ? a.rx : a.x, az = a.kind === 'unit' ? a.rz : a.z;
      // a miss flies to where it lands, not into the target
      const bx = ev.x ?? (b.kind === 'unit' ? b.rx : b.x), bz = ev.z ?? (b.kind === 'unit' ? b.rz : b.z);
      const ay = this.s3d.heightAt(ax, az) + (a.kind === 'building' ? 2.2 : 0.65);
      const by = this.s3d.heightAt(bx, bz) + (ev.x !== undefined ? 0.05 : 0.5);
      this.fx.arrow({ x: ax, y: ay, z: az }, { x: bx, y: by, z: bz });
    } else if (ev.e === 'hit') {
      const b = w.ents.get(ev.b);
      const av = this.views.get(ev.a);
      if (av && av.parts && av.parts.elephant) this.elephantImpact(av, b);
      if (!b || !w.isVisible(b)) return;
      const bx = b.kind === 'unit' ? b.rx : b.x, bz = b.kind === 'unit' ? b.rz : b.z;
      if (b.kind === 'building') this.fx.burst(bx + (Math.random() - 0.5) * b.size * 0.6, this.s3d.heightAt(bx, bz) + 0.5, bz + (Math.random() - 0.5) * b.size * 0.6, { count: 3, color: 0x9a8f80, size: 0.25, life: 0.6 });
      else this.fx.burst(bx, this.s3d.heightAt(bx, bz) + 0.5, bz, { count: 4, color: 0xffe9a8, size: 0.08, speed: 1.5, up: 1.5, gravity: 4, life: 0.3, alpha: 1, grow: 0 });
    } else if (ev.e === 'built') {
      const b = w.ents.get(ev.i);
      if (b && w.isVisible(b)) {
        for (let i = 0; i < 4; i++) this.fx.burst(b.x + (Math.random() - 0.5) * b.size, this.s3d.heightAt(b.x, b.z) + 0.2, b.z + (Math.random() - 0.5) * b.size, { count: 5, color: 0xc8b896, size: 0.5, life: 1.2, spread: b.size * 0.5 });
      }
    }
  }

  setRing(v, kind) {
    if (!kind) { if (v.ring) { v.ring.parent?.remove(v.ring); v.ring = null; } return; }
    if (!v.ring) {
      v.ring = new THREE.Mesh(ringGeo, ringMats[kind]);
      v.ring.renderOrder = 3;
      this.s3d.scene.add(v.ring);
      const e = v.e;
      const r = e.kind === 'unit' ? UNITS[e.t].radius + 0.12 : e.kind === 'building' ? e.size * 0.72 : 0.6;
      v.ring.scale.setScalar(r);
    }
    v.ring.material = ringMats[kind];
  }

  setSelection(ids) {
    for (const id of this.selected) { const v = this.views.get(id); if (v) this.setRing(v, null); }
    this.selected = new Set(ids);
    for (const id of ids) {
      const v = this.views.get(id);
      if (!v) continue;
      const o = v.e.o;
      this.setRing(v, o === this.world.you ? 'own' : o < 0 ? 'neutral' : 'enemy');
    }
  }

  update(t, dt) {
    const w = this.world, h = this.s3d.heightAt;
    let rallyShown = false;
    for (const v of this.views.values()) {
      const e = v.e;
      if (v.tree) {
        if (e.wob && t - e.wob < 0.15) this.s3d.trees.wobble(e, t);
        continue;
      }
      const vis = w.isVisible(e);
      const mem = !vis && e.kind === 'unit' ? w.remembered(e) : null;
      v.group.visible = vis || !!mem;
      if (mem) { // last seen here: frozen in the fog where the scout left it
        v.group.position.set(mem.x, this.unitY({ ...e, rx: mem.x, rz: mem.z }), mem.z);
        if (v.ring) v.ring.visible = false;
        continue;
      }
      // worn ground round a building, painted once it has been seen (no fog-of-war giveaway)
      if (vis && v.bare === false) { v.bare = true; this.s3d.groundUnderBuilding(e.x, e.z, e.size, !!BUILDINGS[e.t].farm); }
      if (v.ring) {
        v.ring.visible = vis;
        const x = e.kind === 'unit' ? e.rx : e.x, z = e.kind === 'unit' ? e.rz : e.z;
        v.ring.position.set(x, (e.kind === 'unit' ? this.unitY(e) : h(x, z)) + 0.05, z);
      }
      if (!vis) continue;
      if (e.kind === 'unit' && (v.owner !== e.o || v.type !== e.t)) { this.recolor(v); continue; } // converted by a monk, or upgraded
      if (e.kind === 'unit') this.animateUnit(v, t, dt);
      else if (e.kind === 'building') {
        if (v.variant !== this.variantOf(e)) {
          // rebuild with the new age's model
          const ring = v.ring;
          this.setRing(v, null);
          this.s3d.scene.remove(v.group);
          this.views.delete(e.id);
          this.add(e);
          const nv = this.views.get(e.id);
          if (ring && this.selected.has(e.id)) this.setRing(nv, this.selected.has(e.id) ? (e.o === w.you ? 'own' : 'enemy') : null);
          if (e.o === w.you || w.isVisible(e)) for (let i = 0; i < 8; i++) this.fx.burst(e.x + (Math.random() - 0.5) * e.size, nv.group.position.y + 0.4, e.z + (Math.random() - 0.5) * e.size, { count: 6, color: 0xc8b896, size: 0.8, life: 1.6, spread: e.size * 0.5 });
          continue;
        }
        const b = e.b / 100;
        if (v.built !== e.b) {
          v.built = e.b;
          v.parts.main.scale.y = Math.max(0.06, b);
          if (v.links) v.links.scale.y = v.parts.main.scale.y;
          v.parts.main.visible = b > 0 && !(v.parts.sprite && b >= 1);
          if (v.parts.sprite) v.parts.sprite.visible = b >= 1;
          v.parts.scaffold.visible = b < 1;
          if (v.parts.dressing) for (const o of v.parts.dressing) o.visible = b >= 1;
        }
        if (v.parts.blades) v.parts.blades.rotation.z = t * 0.8;
        if (v.parts.crops) {
          // a field's full size is the most food it has held since it was (re)planted: Mill
          // technologies make new farms bigger than BUILDINGS.farm.food
          if (b < 1 || !v.fullFood) v.fullFood = Math.max(BUILDINGS.farm.food, e.f);
          v.fullFood = Math.max(v.fullFood, e.f);
          const f = Math.max(0, e.f / v.fullFood);
          v.parts.crops.scale.set(1, 0.15 + 0.85 * f * b, 1);
          v.parts.crops.visible = b >= 1 && !e.dd; // an exhausted farm is bare earth
          if (v.parts.dressing) for (const o of v.parts.dressing) o.visible = b >= 1 && !e.dd;
        }
        if (b < 1 && Math.random() < dt * 2) {
          this.fx.burst(e.x + (Math.random() - 0.5) * e.size, v.group.position.y + 0.2, e.z + (Math.random() - 0.5) * e.size, { count: 2, color: 0xc8b896, size: 0.3, life: 0.8 });
        }
        if (this.selected.has(e.id) && this.selected.size === 1 && e.r && e.o === w.you) {
          this.rally.position.set(e.r[0], h(e.r[0], e.r[1]), e.r[1]);
          this.rallyFlag.material.color.set(this.color(e.o));
          rallyShown = true;
        }
      } else if (v.max) {
        const k = 0.55 + 0.45 * Math.min(1, e.m / v.max);
        v.group.scale.setScalar(k);
      }
    }
    this.rally.visible = rallyShown;
    this.updateRoutes(t);

    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      d.t += dt;
      const g = d.v.group;
      if (d.kind === 'unit' && d.v.parts.elephant) {
        d.v.parts.mixer.update(dt);
        if (d.t > ELEPHANT.deathTime - 1) d.v.parts.root.position.y = -(d.t - ELEPHANT.deathTime + 1) * 0.5;
        if (d.t > ELEPHANT.deathTime) { this.s3d.scene.remove(g); this.dying.splice(i, 1); }
      } else if (d.kind === 'unit') {
        const root = d.v.parts.root;
        root.rotation.x = Math.min(1, d.t / 0.35) * -Math.PI / 2 * 0.95;
        root.position.y = Math.min(1, d.t / 0.35) * 0.08 - Math.max(0, d.t - 2.5) * 0.3;
        if (d.t > 4) { this.s3d.scene.remove(g); this.dying.splice(i, 1); }
      } else {
        g.position.y -= dt * 1.2;
        g.rotation.z = Math.sin(d.t * 30) * 0.01;
        if (d.t > 2.5) { this.s3d.scene.remove(g); this.dying.splice(i, 1); }
      }
    }
  }

  // ground height under a unit; ships float on the water
  unitY(e) {
    const x = e.rx ?? e.x, z = e.rz ?? e.z, h = this.s3d.heightAt(x, z);
    return UNITS[e.t]?.naval ? Math.max(h, WATER_Y - 0.04) : h;
  }

  // A unit that changed sides: rebuild it in its new colours, keeping the selection ring.
  recolor(v) {
    const e = v.e, ring = v.ring;
    this.setRing(v, null);
    this.s3d.scene.remove(v.group);
    this.views.delete(e.id);
    this.add(e);
    if (ring && this.selected.has(e.id)) this.setRing(this.views.get(e.id), e.o === this.world.you ? 'own' : 'enemy');
  }

  animateUnit(v, t, dt) {
    const e = v.e, p = v.parts;
    const x = e.rx, z = e.rz;
    v.group.position.set(x, this.unitY(e), z);
    if (UNITS[e.t].naval) { v.group.position.y += Math.sin(t * 1.6 + v.phase) * 0.03; v.group.rotation.z = Math.sin(t * 1.1 + v.phase) * 0.04; }
    v.group.rotation.y = e.ra;
    const s = e.s;
    if (p.mixer) { this.animateModel(v, e, p, x, z, s, t, dt); return; }
    const ph = t * (p.horseLegs ? 11 : 9) + v.phase;
    const lerp = (o, k, val) => { if (o) o.rotation[k] += (val - o.rotation[k]) * Math.min(1, dt * 14); };
    let legA = 0, armL = 0, armR = 0, bob = 0, lean = 0;
    if (s === 'w') {
      legA = Math.sin(ph) * 0.65; armL = -Math.sin(ph) * 0.45; armR = Math.sin(ph) * 0.45; bob = Math.abs(Math.sin(ph)) * 0.035;
    } else if (s === 'a') {
      if (UNITS[e.t].line === 'archer') { armL = -1.45; armR = -1.35 + Math.max(0, Math.sin(t * 3.5 + v.phase)) * 0.4; }
      else { const k = Math.sin(t * 4.5 + v.phase); armR = -0.6 - Math.max(0, k) * 1.5; armL = -0.4; lean = Math.max(0, k) * 0.12; }
    } else if (s === 'g' || s === 'b') {
      const k = Math.sin(t * 6.5 + v.phase);
      if (e.c === 'food' && s === 'g') { armL = -0.9 + k * 0.3; armR = -0.9 - k * 0.3; lean = 0.25; }
      else { armR = -0.3 - (k * 0.5 + 0.5) * 1.5; armL = -0.5 - (k * 0.5 + 0.5) * 0.6; lean = 0.1 + (k * 0.5 + 0.5) * 0.12; }
      if (k > 0.97 && !v.chip) {
        v.chip = true;
        const fx = x + Math.sin(e.ra) * 0.45, fz = z + Math.cos(e.ra) * 0.45;
        const col = s === 'b' ? 0xc8b896 : e.c === 'wood' ? 0xb08050 : e.c === 'gold' ? 0xf2c440 : e.c === 'stone' ? 0xbbbbbb : 0x7dbb4a;
        this.fx.burst(fx, this.s3d.heightAt(fx, fz) + 0.35, fz, { count: 3, color: col, size: 0.07, speed: 1, up: 1.2, gravity: 4, life: 0.5, alpha: 1, grow: 0 });
        if ((e.w || e.c) === 'wood' && s === 'g') this.wobbleTreeNear(fx, fz, t, x, z);
        this.workSound(e, s, fx, fz);
      }
      if (k < 0.5) v.chip = false;
    } else {
      bob = Math.sin(t * 2 + v.phase) * 0.004;
    }
    lerp(p.legL, 'x', legA); lerp(p.legR, 'x', -legA);
    if (p.horseLegs) {
      const g = s === 'w' ? 0.7 : 0;
      p.horseLegs.forEach((l, i) => lerp(l, 'x', Math.sin(ph + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI / 2 : 0)) * g));
    }
    lerp(p.armL, 'x', armL);
    lerp(p.armR, 'x', armR);
    if (p.root) { p.root.position.y = bob; lerp(p.root, 'x', lean); }
    if (p.carry) for (const r in p.carry) p.carry[r].visible = e.c === r && e.n > 0;
  }

  // Units made in Blender: pick the animation clip for the unit's state.
  // HD war elephant: idle variety, stride-matched walk, attacks chosen by target and synced to the
  // blow (the clip jumps to its impact frame on each hit), hit reactions, a trumpet when it arrives,
  // three LODs by camera distance.
  play(p, name, { fade = 0.2, at = 0, scale = 1, once = false } = {}) {
    const next = p.actions[name];
    if (!next) return null;
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.timeScale = scale;
    next.time = at;
    next.play();
    if (p.current && p.current !== name && p.actions[p.current]) p.actions[p.current].crossFadeTo(next, fade, false);
    p.current = name;
    return next;
  }

  animateElephant(v, e, p, s, t, dt) {
    const E = p.elephant, def = UNITS[e.t];
    const d = this.s3d.camera.position.distanceTo(v.group.position);
    const lod = d < ELEPHANT.lodDist[0] ? 0 : d < ELEPHANT.lodDist[1] ? 1 : 2;
    if (lod !== E.lod) {
      p.lods.forEach((ms, i) => ms.forEach((m) => { m.visible = i === lod; }));
      E.lod = lod;
    }
    const busy = s === 'w' || s === 'a';
    if (E.hp !== null && e.h < E.hp && !busy && t > E.react) {
      E.once = this.play(p, Math.random() < 0.5 ? 'Hit_Reaction_01' : 'Hit_Reaction_02', { fade: 0.08, once: true });
      E.react = t + 2.5;
    }
    E.hp = e.h;
    if (!E.spawned) {
      E.spawned = true;
      if (!busy) E.once = this.play(p, 'Trumpet', { once: true });
    }
    if (E.once && (busy || E.once.time >= E.once.getClip().duration - 0.15)) E.once = null;
    if (!E.once) {
      if (s === 'w') {
        if (p.current !== 'Walk') this.play(p, 'Walk', { scale: def.speed / (ELEPHANT.walkSpeed * ELEPHANT.scale) });
      } else if (s === 'a') {
        if (!p.current || !p.current.startsWith('Attack') && p.current !== 'Trample') {
          const a = p.actions.Attack_Thrust;
          this.play(p, 'Attack_Thrust', { scale: a.getClip().duration / def.cd });
        }
      } else if (!p.current || !p.current.startsWith('Idle') || t > E.idleNext) {
        const r = Math.random();
        const name = !p.current || !p.current.startsWith('Idle') || r < 0.6 ? 'Idle_01' : r < 0.8 ? 'Idle_02' : 'Idle_03';
        if (name !== p.current) this.play(p, name, { fade: 0.4 });
        E.idleNext = t + p.actions[name].getClip().duration;
      }
    }
    p.mixer.update(dt);
  }

  // A blow landed: show the clip that fits the target, from its impact frame.
  elephantImpact(v, target) {
    const p = v.parts, E = p.elephant, def = UNITS[v.e.t];
    let name;
    if (target && target.kind === 'building') name = 'Attack_Structural';
    else name = ['Attack_Thrust', 'Attack_Sweep', 'Attack_Thrust', 'Trample'][E.attack++ % 4];
    const clip = p.actions[name] && p.actions[name].getClip();
    if (!clip) return;
    E.once = null;
    this.play(p, name, { fade: 0.12, at: ELEPHANT.impact[name] || 0, scale: clip.duration / def.cd });
  }

  animateModel(v, e, p, x, z, s, t, dt) {
    if (p.elephant) { this.animateElephant(v, e, p, s, t, dt); return; }
    let want = s === 'w' ? 'walk' : s === 'g' || s === 'b' ? 'work' : s === 'a' ? 'attack' : s === 'h' ? 'shoot' : 'idle';
    // villagers have a clip for each kind of work (a level swing at a tree, a pick, a hammer, a hoe...)
    const job = want === 'work' ? (s === 'b' ? 'build' : JOB_CLIP[e.w || e.c]) : null;
    if (job && p.actions[job]) want = job;
    if (p.tools) {
      if (p.tools.bow) p.tools.bow.visible = s === 'h';
      if (p.tools.axe) p.tools.axe.visible = s !== 'h' && want !== 'forage';
    }
    if (!p.actions[want]) want = want === 'work' ? 'attack' : 'idle';
    if (p.current !== want && p.actions[want]) {
      const next = p.actions[want];
      const def = UNITS[e.t];
      const dur = next.getClip().duration;
      // one swing per attack cooldown; stride matched to the unit's speed
      if (want === 'attack') next.timeScale = dur / def.cd;
      else if (want === 'shoot') next.timeScale = dur / HUNT.cd;
      else if (want === 'walk') next.timeScale = def.cls.includes('siege') || def.naval ? 1 : def.speed / (def.cls.includes('cavalry') ? 3.8 : 2.4);
      else next.timeScale = 1;
      next.reset().play();
      if (p.current) p.actions[p.current].crossFadeTo(next, 0.18, false);
      p.current = want;
    }
    p.mixer.update(dt);
    if (p.carry) for (const r in p.carry) p.carry[r].visible = e.c === r && e.n > 0;
    // chips when the tool lands
    if (want === 'work' || IMPACT[want] !== undefined) {
      const a = p.actions[want];
      const k = (a.time / a.getClip().duration) % 1;
      const hit = IMPACT[want] ?? 0.88;
      // did the clip pass the moment the tool lands since the last frame (even in one long frame)?
      const prev = v.lastK ?? k;
      v.lastK = k;
      const crossed = prev <= k ? prev < hit && k >= hit : prev < hit || k >= hit;
      if (crossed && !v.chip) {
        v.chip = true;
        const fx = x + Math.sin(e.ra) * 0.45, fz = z + Math.cos(e.ra) * 0.45;
        const col = s === 'b' ? 0xc8b896 : e.c === 'wood' ? 0xb08050 : e.c === 'gold' ? 0xf2c440 : e.c === 'stone' ? 0xbbbbbb : 0x7dbb4a;
        this.fx.burst(fx, this.s3d.heightAt(fx, fz) + 0.35, fz, { count: 3, color: col, size: 0.07, speed: 1, up: 1.2, gravity: 4, life: 0.5, alpha: 1, grow: 0 });
        if ((e.w || e.c) === 'wood' && s === 'g') this.wobbleTreeNear(fx, fz, t, x, z);
        this.workSound(e, s, fx, fz);
      }
      else v.chip = false;
    }
  }

  // The sound of a tool landing: axe, pick, hoe, a knife in meat, hands in a bush or a hammer.
  workSound(e, s, x, z) {
    if (!this.world.isVisible(e)) return;
    const kind = s === 'b' ? 'build' : ({ wood: 'chop', gold: 'mine', stone: 'mine', farm: 'farm', berry: 'forage', meat: 'butcher', fish: 'forage' })[e.w || e.c];
    if (kind) audio.play(kind, { x, z, vol: kind === 'forage' ? 0.8 : 1 });
  }

  // The axe has landed near (x, z), swung by a villager standing at (vx, vz): the first blow fells
  // the tree, the rest cut the fallen trunk down.
  wobbleTreeNear(x, z, t, vx = x, vz = z) {
    let best = null, bd = 1.3;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const e = this.treeTiles.get((Math.floor(z) + dz) * this.world.size + Math.floor(x) + dx);
      if (e) { const d = Math.hypot(e.x - x, e.z - z); if (d < bd) { bd = d; best = e; } }
    }
    if (!best) return;
    best.wob = t;
    this.s3d.trees.chop(best, vx, vz, t, (best.m ?? RESOURCES.tree.amount) / RESOURCES.tree.amount);
  }
}
