// Multiplayer server: serves the built game from dist/ and runs each match's
// simulation authoritatively. Clients send commands; the server broadcasts
// snapshots 10 times a second.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Sim } from '../shared/sim.js';
import { MAP_PLAYERS, MAP_STYLES } from '../shared/map.js';
import { TICK_RATE, SNAP_EVERY, PLAYER_COLORS, GAME_SPEED } from '../shared/defs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');
const PORT = Number(process.env.PORT || 8080);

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

// big messages (the first snapshot lists every tree: about 1 MB on a large forest map) are
// compressed; the small per-tick updates are not, to spare the CPU
const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: { threshold: 16 * 1024 } });

// ---------- lobby ----------
// A room is a game being set up or played. It has one slot per start on its map (2, 4 or 8); each
// slot is open, closed, a computer player or a connected player. Public rooms that have not started
// are listed live to everyone on the multiplayer screen ("browsing"); private ones are joined by code.
const rooms = new Map();
const browsing = new Set();
const LEVELS = ['easy', 'medium', 'hard'];
const LEVEL_NAME = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const MAPS = MAP_PLAYERS;
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)];
    if (!rooms.has(c)) return c;
  }
}

const send = (ws, m) => { if (ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
const filled = (room) => room.slots.filter((s) => s.k === 'human' || s.k === 'ai');
const humans = (room) => room.slots.filter((s) => s.k === 'human');
const canStart = (room) => filled(room).length >= 2 && humans(room).every((s) => s.ws === room.host || s.ready);

function gameList() {
  return [...rooms.values()].filter((r) => r.public && !r.started).map((r) => ({
    code: r.code, name: r.name, map: r.map, style: r.style,
    host: r.slots.find((s) => s.ws === r.host)?.name || '',
    players: filled(r).length, open: r.slots.filter((s) => s.k === 'open').length,
  }));
}
let listTimer = null;
function listChanged() {
  // batch bursts of changes into one update for everyone browsing
  if (listTimer) return;
  listTimer = setTimeout(() => {
    listTimer = null;
    const msg = JSON.stringify({ t: 'games', games: gameList() });
    for (const ws of browsing) send(ws, msg);
  }, 100);
}

function lobbyUpdate(room) {
  let order = 0;
  const slots = room.slots.map((s) => {
    const inGame = s.k === 'human' || s.k === 'ai';
    return {
      k: s.k, level: s.level, name: s.k === 'ai' ? `Computer (${LEVEL_NAME[s.level] || 'Medium'})` : s.name || '', ready: s.k === 'ai' || !!s.ready || s.ws === room.host,
      host: s.ws === room.host, color: inGame ? PLAYER_COLORS[order++] : null,
    };
  });
  for (const s of humans(room)) {
    send(s.ws, {
      t: 'lobby', code: room.code, name: room.name, map: room.map, style: room.style, public: room.public,
      you: room.slots.indexOf(s), host: s.ws === room.host, canStart: canStart(room), slots, chat: room.chat,
    });
  }
  if (room.public) listChanged();
}

function seat(room, ws, name) {
  const i = room.slots.findIndex((s) => s.k === 'open');
  if (i < 0) return false;
  room.slots[i] = { k: 'human', ws, name, ready: false };
  ws.room = room;
  browsing.delete(ws);
  return true;
}

function startRoom(room) {
  room.started = true;
  const seats = filled(room);
  const players = seats.map((s) => (s.k === 'ai' ? { name: 'Computer', ai: true, level: s.level || 'medium' } : { name: s.name }));
  let n = 0;
  for (const p of players) if (p.ai) p.name = `${players.filter((q) => q.ai).length > 1 ? `Computer ${++n}` : 'Computer'} (${LEVEL_NAME[p.level]})`;
  const seed = Math.floor(Math.random() * 1e9);
  room.sim = new Sim({ seed, players, mapPlayers: room.map, mapStyle: room.style });
  room.clients = [];
  seats.forEach((s, pid) => { if (s.k === 'human') room.clients.push({ ws: s.ws, name: s.name, pid }); });
  const info = room.sim.players.map((p) => ({ name: p.name, color: p.color }));
  room.clients.forEach((c) => send(c.ws, { t: 'start', seed, you: c.pid, mapPlayers: room.map, mapStyle: room.style, players: info }));
  const first = JSON.stringify({ t: 'snap', s: room.sim.snapshot() });
  room.clients.forEach((c) => send(c.ws, first));
  room.timer = setInterval(() => {
    const sim = room.sim;
    sim.tick();
    if (sim.tickN % SNAP_EVERY === 0 || sim.over) {
      const msg = JSON.stringify({ t: 'snap', s: sim.snapshot() });
      room.clients.forEach((c) => { if (!c.gone) send(c.ws, msg); });
    }
    if (sim.over) {
      clearInterval(room.timer);
      setTimeout(() => rooms.delete(room.code), 60_000);
    }
  }, 1000 / (TICK_RATE * GAME_SPEED));
  if (room.public) listChanged();
  console.log(`room ${room.code} started on the ${room.map}-player ${room.style} map: ${players.map((p) => p.name).join(', ')}`);
}

function leave(ws) {
  const room = ws.room;
  if (!room) return;
  ws.room = null;
  if (room.started) {
    const c = room.clients.find((x) => x.ws === ws);
    if (!c) return;
    room.sim.command(c.pid, { c: 'resign' });
    c.gone = true;
    if (room.clients.every((x) => x.gone)) { clearInterval(room.timer); rooms.delete(room.code); }
    return;
  }
  const i = room.slots.findIndex((s) => s.ws === ws);
  if (i >= 0) room.slots[i] = { k: 'open' };
  const left = humans(room);
  if (!left.length) { rooms.delete(room.code); if (room.public) listChanged(); return; }
  if (room.host === ws) room.host = left[0].ws; // the next player takes over as host
  lobbyUpdate(room);
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.lastChat = 0;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    const name = clean(m.name, 16) || 'Player';
    const room = ws.room;
    const isHost = room && !room.started && room.host === ws;
    switch (m.t) {
      case 'browse': // the multiplayer screen: send the open games now and whenever they change
        if (room) leave(ws);
        browsing.add(ws);
        send(ws, { t: 'games', games: gameList() });
        break;
      case 'create': {
        if (room) leave(ws);
        const map = MAPS.includes(+m.map) ? +m.map : 2;
        const style = MAP_STYLES[m.style] ? m.style : 'highlands';
        const r = {
          code: makeCode(), name: clean(m.game, 32) || `${name}'s game`, map, style, public: m.public !== false,
          slots: Array.from({ length: map }, () => ({ k: 'open' })), chat: [], started: false, host: ws,
        };
        rooms.set(r.code, r);
        seat(r, ws, name);
        lobbyUpdate(r);
        break;
      }
      case 'join': {
        const r = rooms.get(clean(m.code, 4).toUpperCase());
        if (!r) return send(ws, { t: 'error', msg: 'No game with that code.' });
        if (r === room) return;
        if (r.started) return send(ws, { t: 'error', msg: 'That game has already started.' });
        if (!r.slots.some((s) => s.k === 'open')) return send(ws, { t: 'error', msg: 'That game is full.' });
        if (room) leave(ws);
        seat(r, ws, name);
        r.chat.push({ from: '', text: `${name} joined.` });
        r.chat = r.chat.slice(-40);
        lobbyUpdate(r);
        break;
      }
      case 'slot': { // the host opens, closes or puts a computer player in an empty slot
        if (!isHost) return;
        const i = m.i | 0, s = room.slots[i];
        if (!s || s.k === 'human' || !['open', 'closed', 'ai'].includes(m.k)) return;
        room.slots[i] = m.k === 'ai' ? { k: 'ai', level: LEVELS.includes(m.level) ? m.level : 'medium' } : { k: m.k };
        lobbyUpdate(room);
        break;
      }
      case 'kick': {
        if (!isHost) return;
        const s = room.slots[m.i | 0];
        if (!s || s.k !== 'human' || s.ws === ws) return;
        send(s.ws, { t: 'kicked', msg: 'The host removed you from the game.' });
        leave(s.ws);
        break;
      }
      case 'ready': {
        const s = room && !room.started && room.slots.find((x) => x.ws === ws);
        if (!s) return;
        s.ready = !!m.v;
        lobbyUpdate(room);
        break;
      }
      case 'chat': {
        const text = clean(m.text, 200);
        const s = room && room.slots && room.slots.find((x) => x.ws === ws);
        const now = Date.now();
        if (!text || !s || now - ws.lastChat < 300) return;
        ws.lastChat = now;
        room.chat.push({ from: s.name, text });
        room.chat = room.chat.slice(-40);
        if (!room.started) lobbyUpdate(room);
        break;
      }
      case 'start':
        if (!isHost) return;
        if (m.ai && filled(room).length < 2) { // "start against the computer"
          const i = room.slots.findIndex((s) => s.k === 'open');
          if (i >= 0) room.slots[i] = { k: 'ai', level: LEVELS.includes(m.level) ? m.level : 'medium' };
        }
        if (!canStart(room)) return send(ws, { t: 'error', msg: 'Every player must be ready, and a game needs at least two players.' });
        startRoom(room);
        break;
      case 'leave':
        leave(ws);
        break;
      case 'cmd': {
        if (!room || !room.started) return;
        const c = room.clients.find((x) => x.ws === ws);
        if (c) room.sim.command(c.pid, m.cmd);
        break;
      }
    }
  });
  ws.on('close', () => { browsing.delete(ws); leave(ws); });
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
