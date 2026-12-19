// Villager debug overlay (F9): what the villager engine is doing, drawn on the 2D overlay canvas.
//   lines    villager -> its reserved slot (green: working there, yellow: walking to it),
//            and -> its deposit point while carrying (blue); the planned path, dotted
//   rings    reserved slots (green), slots blocked after a failed walk (red cross),
//            deposit points with the number of carriers heading there (blue, redder when busy)
//   labels   trade / state, load carried, and the stuck timer in red when a walk is stalling
// Reads the simulation directly, so it works in games against the computer (the simulation runs
// in this browser); online games run it on the server.
import { DT } from '../shared/defs.js';

const OCC = { lumberjack: 'LJ', miner: 'MN', farmer: 'FM', shepherd: 'SH', hunter: 'HU', forager: 'FO', builder: 'BU', repairer: 'RP', fisherman: 'FI' };
const STATE_COL = { work: '#7dff8a', go: '#ffe27a', carry: '#79b8ff', wait: '#ff9f5a', idle: '#bbbbbb' };

export class VilDebug {
  constructor(game) {
    this.g = game;
    this.on = false;
    this.info = null;
    this.age = 0;
  }

  toggle() {
    this.on = !this.on;
    const sim = this.g.conn && this.g.conn.sim;
    this.g.hud.notify(this.on ? (sim ? 'Villager debug on (F9 to hide)' : 'Villager debug works in games against the computer') : 'Villager debug off');
    this.info = null;
  }

  draw(c, dt) {
    if (!this.on) return;
    const sim = this.g.conn && this.g.conn.sim;
    if (!sim || !sim.vil) return;
    this.age -= dt;
    if (this.age <= 0 || !this.info) { this.age = 0.25; this.info = sim.vil.debugInfo(this.g.world.you); }
    const s3d = this.g.s3d, W = window.innerWidth, H = window.innerHeight;
    const P = (x, z, y = 0.08) => s3d.toScreen(x, s3d.heightAt(x, z) + y, z);
    const on = (p) => !p.behind && p.x > -40 && p.y > -40 && p.x < W + 40 && p.y < H + 40;
    const line = (a, b, col, dash) => {
      c.strokeStyle = col; c.setLineDash(dash || []); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    };
    const info = this.info;
    c.save();
    c.lineWidth = 1.5;
    // reserved and blocked slots
    for (const sl of info.slots) {
      const p = P(sl.x, sl.z);
      if (!on(p)) continue;
      if (sl.blocked) {
        c.strokeStyle = '#ff4a3a'; c.setLineDash([]);
        c.beginPath(); c.moveTo(p.x - 4, p.y - 4); c.lineTo(p.x + 4, p.y + 4); c.moveTo(p.x + 4, p.y - 4); c.lineTo(p.x - 4, p.y + 4); c.stroke();
      }
      if (sl.held) { c.strokeStyle = 'rgba(125,255,138,0.9)'; c.setLineDash([]); c.beginPath(); c.ellipse(p.x, p.y, 6, 3.5, 0, 0, Math.PI * 2); c.stroke(); }
    }
    // deposit points: size and colour by how many carriers are heading there
    for (const d of info.drops) {
      const p = P(d.x, d.z);
      if (!on(p)) continue;
      const k = Math.min(1, (d.n - 1) / 4);
      c.fillStyle = `rgba(${Math.round(80 + 175 * k)},${Math.round(160 - 100 * k)},255,0.85)`;
      c.beginPath(); c.ellipse(p.x, p.y, 5 + d.n * 1.5, 3 + d.n, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff'; c.font = 'bold 10px sans-serif'; c.textAlign = 'center';
      c.fillText(String(d.n), p.x, p.y + 3.5);
    }
    // villagers: assignment lines, paths and labels
    const counts = {};
    c.font = '10px sans-serif'; c.textAlign = 'center';
    for (const v of info.vils) {
      counts[v.state] = (counts[v.state] || 0) + 1;
      const pv = P(v.x, v.z, 0.2);
      if (!on(pv)) continue;
      if (v.path && v.path.length) {
        let a = pv;
        for (const [x, z] of v.path) { const b = P(x, z); line(a, b, 'rgba(255,255,255,0.45)', [2, 3]); a = b; }
      }
      if (v.slot) line(pv, P(v.slot[0], v.slot[1]), v.state === 'work' ? 'rgba(125,255,138,0.8)' : 'rgba(255,226,122,0.8)');
      if (v.drop) line(pv, P(v.drop[0], v.drop[1]), 'rgba(121,184,255,0.85)');
      const pl = P(v.x, v.z, 1.25);
      const txt = `${OCC[v.occ] || v.occ} ${v.state}${v.carry ? ' ' + v.carry : ''}`;
      c.fillStyle = 'rgba(0,0,0,0.6)';
      const w = c.measureText(txt).width + 6;
      c.fillRect(pl.x - w / 2, pl.y - 10, w, 12);
      c.fillStyle = STATE_COL[v.state] || '#fff';
      c.fillText(txt, pl.x, pl.y);
      if (v.stuck > 0.6) { c.fillStyle = '#ff5a4a'; c.fillText(`stuck ${v.stuck.toFixed(1)}s`, pl.x, pl.y - 12); }
    }
    // summary panel
    const st = info.stats;
    const lines = [
      `Villager debug (F9) — tick ${info.tick} (${(info.tick * DT).toFixed(0)} s)`,
      `villagers ${info.vils.length}: ` + Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(' · '),
      `slots held ${info.slots.filter((s) => s.held).length}, blocked ${info.slots.filter((s) => s.blocked).length}; carriers at deposit points ${info.drops.reduce((a, d) => a + d.n, 0)}`,
      `claims ${st.claims} · switches ${st.switches} · replacements ${st.replacements} · deposits ${st.deposits}`,
      `sidesteps ${st.sidesteps} · re-routes ${st.reroutes} · new slots ${st.reslots} · gave up ${st.giveups}`,
    ];
    c.setLineDash([]);
    c.font = '12px sans-serif'; c.textAlign = 'left';
    const pw = Math.max(...lines.map((l) => c.measureText(l).width)) + 16;
    c.fillStyle = 'rgba(10,12,16,0.78)';
    c.fillRect(10, 50, pw, lines.length * 16 + 10);
    c.fillStyle = '#e8e2cf';
    lines.forEach((l, i) => c.fillText(l, 18, 68 + i * 16));
    c.restore();
  }
}
