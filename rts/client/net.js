// Two interchangeable connections. Both deliver the same messages:
//   onStart({ seed, you, players, mapPlayers }), onSnap(snapshot), onLobby(info), onGames(list), onError(msg)
// LocalConnection runs the simulation in this tab (games against the AI);
// NetConnection talks to the multiplayer server over a WebSocket.

import { Sim } from '../shared/sim.js';
import { TICK_RATE, SNAP_EVERY, GAME_SPEED } from '../shared/defs.js';

export class LocalConnection {
  // solo: a test game with no opponent at all (nothing to win or lose, just build and try things)
  constructor(handlers, { name = 'You', seed, solo = false, mapPlayers = 2, mapStyle = 'highlands', computers = 1, level = 'medium' } = {}) {
    this.h = handlers;
    this.seed = seed ?? Math.floor(Math.random() * 1e9);
    this.mapPlayers = mapPlayers;
    this.mapStyle = mapStyle;
    this.players = [{ name }];
    if (!solo) for (let i = 0; i < Math.max(1, Math.min(computers, mapPlayers - 1)); i++) this.players.push({ name: `${computers > 1 ? `Computer ${i + 1}` : 'Computer'} (${level[0].toUpperCase() + level.slice(1)})`, ai: true, level });
    this.paused = false;
    this.speed = GAME_SPEED;
  }
  start() {
    this.sim = new Sim({ seed: this.seed, players: this.players, mapPlayers: this.mapPlayers, mapStyle: this.mapStyle });
    this.h.onStart({ seed: this.seed, you: 0, mapPlayers: this.sim.mapPlayers, mapStyle: this.sim.mapStyle, players: this.sim.players.map((p) => ({ name: p.name, color: p.color })) });
    this.h.onSnap(this.sim.snapshot());
    let last = performance.now(), acc = 0;
    const step = 1000 / TICK_RATE;
    this.timer = setInterval(() => {
      const now = performance.now();
      // Catch up on up to two seconds of real time: a slow frame or a browser that delays timers
      // (background tabs, embedded frames) must not make the game run slower than the clock.
      acc += Math.min(2000, now - last) * (this.paused ? 0 : this.speed);
      last = now;
      while (acc >= step) {
        acc -= step;
        this.sim.tick();
        if (this.sim.tickN % SNAP_EVERY === 0 || this.sim.over) this.h.onSnap(this.sim.snapshot());
        if (this.sim.over) { clearInterval(this.timer); break; }
      }
    }, step / 2);
  }
  send(cmd) { this.sim.command(0, cmd); }
  close() { clearInterval(this.timer); }
}

export class NetConnection {
  constructor(handlers, url) {
    this.h = handlers;
    this.url = url || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    this.queue = [];
  }
  open() {
    return new Promise((resolve, reject) => {
      const ws = (this.ws = new WebSocket(this.url));
      ws.onopen = () => { for (const m of this.queue) ws.send(m); this.queue = []; resolve(); };
      ws.onerror = () => reject(new Error('Could not reach the game server.'));
      ws.onclose = () => this.h.onError?.('Disconnected from the server.');
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.t === 'snap') this.h.onSnap(m.s);
        else if (m.t === 'start') this.h.onStart(m);
        else if (m.t === 'lobby') this.h.onLobby?.(m);
        else if (m.t === 'games') this.h.onGames?.(m.games);
        else if (m.t === 'kicked') this.h.onKicked?.(m.msg);
        else if (m.t === 'error') this.h.onError?.(m.msg);
      };
    });
  }
  raw(m) {
    const s = JSON.stringify(m);
    if (this.ws && this.ws.readyState === 1) this.ws.send(s); else this.queue.push(s);
  }
  send(cmd) { this.raw({ t: 'cmd', cmd }); }
  close() { if (this.ws) { this.ws.onclose = null; this.ws.close(); } }
}
