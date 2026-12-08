// Local runner: serves public/ and the same API handlers that Vercel runs from api/.
// Zero dependencies (Node 20+). Excluded from Vercel (.vercelignore): it starts its own
// HTTP server, which Vercel would otherwise pick up as a catch-all server function.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(__dirname, ".env");
loadDotEnv(ENV_FILE);

const { handler, ROUTES, sendJson, readJson, status, keys, MODELS, EL } = await import("./lib/core.js");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// ---------- keys entered in the app (local only: writes .env)

function writeEnv(updates) {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8").split("\n") : [];
  for (const [k, v] of Object.entries(updates)) {
    const i = lines.findIndex((l) => l.match(new RegExp(`^\\s*${k}\\s*=`)));
    if (i >= 0) lines[i] = `${k}=${v}`;
    else lines.push(`${k}=${v}`);
    process.env[k] = v;
  }
  fs.writeFileSync(ENV_FILE, lines.join("\n").replace(/\n+$/, "") + "\n", { mode: 0o600 });
}

async function settings(req, res) {
  const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
  if (!local) return sendJson(res, 403, { error: "Keys can only be changed from this computer." });
  const body = await readJson(req);
  const clean = (v) => String(v).trim().replace(/[\r\n"'\s]/g, "");
  const updates = {};
  if (body.openrouterKey) updates.OPENROUTER_API_KEY = clean(body.openrouterKey);
  if (body.elevenlabsKey) updates.ELEVENLABS_API_KEY = clean(body.elevenlabsKey);
  if (Object.keys(updates).length) writeEnv(updates);
  sendJson(res, 200, status(req));
}

// ---------- static files

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".txt": "text/plain", ".wasm": "application/wasm", ".json": "application/json", ".md": "text/plain" };
const PUBLIC = path.join(__dirname, "public");

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.normalize(path.join(PUBLIC, urlPath === "/" ? "index.html" : urlPath.slice(1)));
  if (!file.startsWith(PUBLIC)) return sendJson(res, 403, { error: "Forbidden" });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}

// ---------- server

const handlers = Object.fromEntries(Object.keys(ROUTES).map((name) => [name, handler(name)]));

http.createServer(async (req, res) => {
  const pathname = req.url.split("?")[0];
  if (pathname === "/api/settings" && req.method === "POST") {
    return settings(req, res).catch((e) => sendJson(res, 500, { error: e.message }));
  }
  if (pathname.startsWith("/api/")) {
    const h = handlers[pathname.slice(5)];
    return h ? h(req, res) : sendJson(res, 404, { error: "Not found" });
  }
  if (req.method === "GET") return serveStatic(req, res);
  sendJson(res, 404, { error: "Not found" });
}).listen(PORT, HOST, () => {
  console.log(`AI Video Interviewer running at http://localhost:${PORT}`);
  console.log(`LLM:   plan=${MODELS.plan} turn=${MODELS.turn} report=${MODELS.report}`);
  console.log(`Voice: ${keys.elevenlabs ? `ElevenLabs (tts=${EL.ttsModel}, stt=${EL.sttRealtimeModel})` : "browser speech (no ElevenLabs key)"}`);
  if (!keys.openrouter) console.warn("OPENROUTER_API_KEY is not set: enter it in the app (API keys panel) or in .env.");
});
