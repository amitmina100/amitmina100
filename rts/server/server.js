// Multiplayer server: serves the built game from dist/ and runs each match's
// simulation authoritatively. Clients send commands; the server broadcasts
// snapshots 10 times a second.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Sim } from '../shared/sim.js';
import { TICK_RATE, SNAP_EVERY, PLAYER_COLORS, GAME_SPEED } from '../shared/defs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');
const PORT = Number(process.env.PORT || 8080);
const MAX_PLAYERS = 2;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg']);

// Files are read once and kept in memory, with the .gz copy the build wrote beside each text file
// (tools/precompress.mjs). Reads are asynchronous and nothing is compressed here, so a player's first
// load of the 45 MB of models never stalls the server: /health and the game sockets keep answering.
const files = new Map();
async function load(file) {
  const st = await fs.promises.stat(file);
  if (!st.isFile()) throw new Error('not a file');
  const hit = files.get(file);
  if (hit && hit.mtime === st.mtimeMs) return hit;
  const ext = path.extname(file);
  const data = await fs.promises.readFile(file);
  const gz = COMPRESS.has(ext) ? await fs.promises.readFile(file + '.gz').catch(() => null) : null;
  const f = { mtime: st.mtimeMs, data, ext, gz, etag: `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"` };
  files.set(file, f);
  return f;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200); res.end('ok'); return; }
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  if (!p) p = 'index.html';
  const file = path.join(DIST, p);
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  let f;
  try {
    f = await load(file);
  } catch {
    if (!fs.existsSync(DIST)) { res.writeHead(500); res.end('Run "npm run build" first.'); return; }
    res.writeHead(404); res.end('Not found'); return;
  }
  const headers = {
    'Content-Type': MIME[f.ext] || 'application/octet-stream',
    ETag: f.etag,
    Vary: 'Accept-Encoding',
    // Vite gives built assets content-hashed names, so they never change; everything else
    // (index.html, models, icons keep their names between releases) is revalidated by ETag.
    'Cache-Control': p.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, headers); res.end(); return; }
  const gzip = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gzip) headers['Content-Encoding'] = 'gzip';
  const body = gzip ? f.gz : f.data;
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
});

const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new Map();

function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)];
    if (!rooms.has(c)) return c;
  }
}

const send = (ws, m) => { if (ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };

function lobbyUpdate(room) {
  room.clients.forEach((c, i) => send(c.ws, {
    t: 'lobby', code: room.code, you: i,
    players: room.clients.map((x, j) => ({ name: x.name, color: PLAYER_COLORS[j] })),
  }));
}

function startRoom(room, withAI) {
  room.started = true;
  const players = room.clients.map((c) => ({ name: c.name }));
  if (withAI || players.length < 2) players.push({ name: 'Computer', ai: true });
  const seed = Math.floor(Math.random() * 1e9);
  room.sim = new Sim({ seed, players });
  room.clients.forEach((c, i) => { c.pid = i; });
  const info = room.sim.players.map((p) => ({ name: p.name, color: p.color }));
  room.clients.forEach((c) => send(c.ws, { t: 'start', seed, you: c.pid, players: info }));
  const first = JSON.stringify({ t: 'snap', s: room.sim.snapshot() });
  room.clients.forEach((c) => send(c.ws, first));
  room.timer = setInterval(() => {
    const sim = room.sim;
    sim.tick();
    if (sim.tickN % SNAP_EVERY === 0 || sim.over) {
      const msg = JSON.stringify({ t: 'snap', s: sim.snapshot() });
      room.clients.forEach((c) => send(c.ws, msg));
    }
    if (sim.over) {
      clearInterval(room.timer);
      setTimeout(() => rooms.delete(room.code), 60_000);
    }
  }, 1000 / (TICK_RATE * GAME_SPEED));
  console.log(`room ${room.code} started: ${players.map((p) => p.name).join(' vs ')}`);
}

function leave(ws) {
  const room = ws.room;
  if (!room) return;
  const idx = room.clients.findIndex((c) => c.ws === ws);
  if (idx < 0) return;
  const c = room.clients[idx];
  if (room.started) {
    room.sim.command(c.pid, { c: 'resign' });
    c.gone = true;
    if (room.clients.every((x) => x.gone)) { clearInterval(room.timer); rooms.delete(room.code); }
  } else {
    room.clients.splice(idx, 1);
    if (!room.clients.length) rooms.delete(room.code);
    else lobbyUpdate(room);
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    const name = String(m.name || 'Player').slice(0, 16);
    if (m.t === 'create' && !ws.room) {
      const room = { code: makeCode(), clients: [{ ws, name }], started: false };
      rooms.set(room.code, room);
      ws.room = room;
      lobbyUpdate(room);
    } else if (m.t === 'join' && !ws.room) {
      const room = rooms.get(String(m.code || '').toUpperCase());
      if (!room) return send(ws, { t: 'error', msg: 'No game with that code.' });
      if (room.started) return send(ws, { t: 'error', msg: 'That game has already started.' });
      if (room.clients.length >= MAX_PLAYERS) return send(ws, { t: 'error', msg: 'That game is full.' });
      room.clients.push({ ws, name });
      ws.room = room;
      lobbyUpdate(room);
    } else if (m.t === 'start') {
      const room = ws.room;
      if (room && !room.started && room.clients[0].ws === ws) startRoom(room, !!m.ai);
    } else if (m.t === 'cmd') {
      const room = ws.room;
      if (!room || !room.started) return;
      const c = room.clients.find((x) => x.ws === ws);
      if (c) room.sim.command(c.pid, m.cmd);
    }
  });
  ws.on('close', () => leave(ws));
});

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`The Long Reign server running at http://localhost:${PORT}`);
});
