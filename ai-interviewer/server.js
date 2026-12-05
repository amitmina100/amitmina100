// AI Video Interviewer: zero-dependency Node server (Node 18+).
// Serves the frontend and proxies calls to OpenRouter (LLM) and ElevenLabs
// (voice) so API keys never reach the browser.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planMessages, turnMessages, reportMessages } from "./prompts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(__dirname, ".env");
loadDotEnv(ENV_FILE);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const BASE_URL = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
const MODELS = {
  plan: process.env.PLAN_MODEL || "anthropic/claude-opus-5.5",
  turn: process.env.TURN_MODEL || "anthropic/claude-sonnet-5.5",
  report: process.env.REPORT_MODEL || "anthropic/claude-opus-5.5",
};

const EL_BASE = process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io";
const EL = {
  ttsModel: process.env.ELEVENLABS_TTS_MODEL || "eleven_flash_v2_5",
  sttRealtimeModel: process.env.ELEVENLABS_STT_REALTIME_MODEL || "scribe_v2_realtime",
  sttBatchModel: process.env.ELEVENLABS_STT_BATCH_MODEL || "scribe_v2",
};

// Keys can be set in .env or entered in the app (Settings), which writes .env.
const keys = {
  get openrouter() { return process.env.OPENROUTER_API_KEY || ""; },
  get elevenlabs() { return process.env.ELEVENLABS_API_KEY || ""; },
};

// ElevenLabs premade voices. Used when the key can't list the account's voices.
const DEFAULT_VOICES = [
  { voice_id: "JBFqnCBsd6RMkjVDRZzb", name: "George (warm, British)" },
  { voice_id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah (confident, American)" },
  { voice_id: "nPczCjzI2devNBz1zQrb", name: "Brian (deep, American)" },
  { voice_id: "cgSgspJ2msm6clMCkdW9", name: "Jessica (friendly, American)" },
  { voice_id: "onwK4e9ZLuTAKqWW03F9", name: "Daniel (authoritative, British)" },
  { voice_id: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice (clear, British)" },
  { voice_id: "FGY2WhTYpPnrIDTdsKH5", name: "Laura (upbeat, American)" },
  { voice_id: "iP95p4xoKVk53GoZ742B", name: "Chris (casual, American)" },
  { voice_id: "TX3LPaxmHKxFdv7VOQHJ", name: "Liam (articulate, American)" },
  { voice_id: "pNInz6obpgDQGcFmaJgB", name: "Adam (dominant, American)" },
];

if (!keys.openrouter) console.warn("OPENROUTER_API_KEY is not set: enter it in the app's Settings, or add it to .env.");
if (!keys.elevenlabs) console.warn("ELEVENLABS_API_KEY is not set: the app will fall back to browser voices.");

// ---------------------------------------------------------------- helpers

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

async function readJson(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2_000_000) throw new Error("Request body too large");
  }
  return body ? JSON.parse(body) : {};
}

async function readRaw(req, limit = 30_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function isLocal(req) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
}

// Update or add KEY=value lines in .env, keeping everything else.
function writeEnv(updates) {
  let lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8").split("\n") : [];
  for (const [k, v] of Object.entries(updates)) {
    const i = lines.findIndex((l) => l.match(new RegExp(`^\\s*${k}\\s*=`)));
    if (i >= 0) lines[i] = `${k}=${v}`;
    else lines.push(`${k}=${v}`);
    process.env[k] = v;
  }
  fs.writeFileSync(ENV_FILE, lines.join("\n").replace(/\n+$/, "") + "\n", { mode: 0o600 });
}

function elFetch(pathname, init = {}) {
  return fetch(`${EL_BASE}${pathname}`, {
    ...init,
    headers: { "xi-api-key": keys.elevenlabs || "missing-key", ...(init.headers || {}) },
  });
}

async function elError(r) {
  const text = await r.text();
  try {
    const d = JSON.parse(text).detail;
    return `ElevenLabs ${r.status}: ${d?.message || (typeof d === "string" ? d : text)}`.slice(0, 400);
  } catch {
    return `ElevenLabs ${r.status}: ${text.slice(0, 300)}`;
  }
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

function llmRequest(model, messages, { stream = false, maxTokens = 4000, temperature = 0.4 } = {}) {
  return fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${keys.openrouter || "missing-key"}`,
      "Content-Type": "application/json",
      "X-Title": "AI Video Interviewer",
    },
    body: JSON.stringify({ model, messages, stream, max_tokens: maxTokens, temperature }),
  });
}

async function llmText(model, messages, opts) {
  const r = await llmRequest(model, messages, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`LLM error ${r.status}: ${JSON.stringify(data.error || data).slice(0, 500)}`);
  return data.choices?.[0]?.message?.content ?? "";
}

// Pull the first {...} JSON object out of a model reply (tolerates ```json fences).
function extractJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("Model did not return JSON");
  return JSON.parse(text.slice(start, end + 1));
}

async function llmJson(model, messages, opts) {
  const text = await llmText(model, messages, opts);
  try {
    return extractJson(text);
  } catch {
    // One repair attempt: ask the model to return valid JSON only.
    const fixed = await llmText(model, [
      ...messages,
      { role: "assistant", content: text },
      { role: "user", content: "That was not valid JSON. Return only the corrected JSON object, nothing else." },
    ], opts);
    return extractJson(fixed);
  }
}

function tagContent(text, tag) {
  const m = text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].trim() : null;
}

// ---------------------------------------------------------------- handlers

async function handlePlan(req, res) {
  const { profile, role, durationMin = 20 } = await readJson(req);
  if (!profile || profile.trim().length < 20) return sendJson(res, 400, { error: "Please paste a candidate profile." });
  const plan = await llmJson(MODELS.plan, planMessages({ profile, role, durationMin }), { maxTokens: 6000 });
  sendJson(res, 200, plan);
}

// Streams the interviewer's next utterance as Server-Sent Events:
//   event: say    data: {"text": "..."}       (incremental spoken text)
//   event: final  data: {decision, say, question_id, coverage}
//   event: error  data: {"error": "..."}
async function handleTurn(req, res) {
  const body = await readJson(req);
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  try {
    const r = await llmRequest(MODELS.turn, turnMessages(body), { stream: true, maxTokens: 1500 });
    if (!r.ok) throw new Error(`LLM error ${r.status}: ${(await r.text()).slice(0, 500)}`);

    let full = "";        // everything the model has produced
    let emitted = 0;      // how many chars of <say> content we've already sent
    let sseBuf = "";
    const decoder = new TextDecoder();

    const flushSay = (final) => {
      const open = full.indexOf("<say>");
      if (open === -1) return;
      const startIdx = open + 5;
      const close = full.indexOf("</say>", startIdx);
      let endIdx = close === -1 ? full.length : close;
      // Hold back a few chars that might be the start of "</say>".
      if (close === -1 && !final) endIdx = Math.max(startIdx, endIdx - 6);
      const content = full.slice(startIdx, endIdx);
      if (content.length > emitted) {
        send("say", { text: content.slice(emitted) });
        emitted = content.length;
      }
    };

    for await (const chunk of r.body) {
      sseBuf += decoder.decode(chunk, { stream: true });
      const lines = sseBuf.split("\n");
      sseBuf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const payload = line.slice(6).trim();
        if (payload === "[DONE]") continue;
        try {
          const delta = JSON.parse(payload).choices?.[0]?.delta?.content;
          if (delta) {
            full += delta;
            flushSay(false);
          }
        } catch { /* ignore keep-alive / partial lines */ }
      }
    }
    flushSay(true);

    const decision = tagContent(full, "decision") || "next_question";
    const say = tagContent(full, "say") || "";
    let state = {};
    try { state = extractJson(tagContent(full, "state") || "{}"); } catch { /* keep previous coverage */ }
    send("final", { decision, say, question_id: state.question_id || null, coverage: state.coverage || null });
  } catch (err) {
    console.error(err);
    send("error", { error: String(err.message || err) });
  }
  res.end();
}

async function handleReport(req, res) {
  const body = await readJson(req);
  const report = await llmJson(MODELS.report, reportMessages(body), { maxTokens: 8000, temperature: 0.2 });
  sendJson(res, 200, report);
}

// ---------- ElevenLabs

// Text-to-speech: streams MP3 for one sentence.
async function handleTts(req, res) {
  const { text, voiceId, previousText, speed = 1 } = await readJson(req);
  if (!text?.trim()) return sendJson(res, 400, { error: "No text" });
  const voice = voiceId || process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICES[0].voice_id;
  const r = await elFetch(`/v1/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      model_id: EL.ttsModel,
      ...(previousText ? { previous_text: previousText.slice(-500) } : {}),
      voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: Math.min(1.2, Math.max(0.7, Number(speed) || 1)) },
    }),
  });
  if (!r.ok) return sendJson(res, r.status, { error: await elError(r) });
  res.writeHead(200, { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" });
  for await (const chunk of r.body) res.write(chunk);
  res.end();
}

// Single-use token so the browser can open a Scribe realtime WebSocket without the API key.
async function handleSttToken(req, res) {
  const r = await elFetch("/v1/single-use-token/realtime_scribe", { method: "POST" });
  if (!r.ok) return sendJson(res, r.status, { error: await elError(r) });
  const { token } = await r.json();
  sendJson(res, 200, { token, modelId: EL.sttRealtimeModel, wsBase: EL_BASE.replace(/^http/, "ws") });
}

// Batch transcription fallback: body is raw 16 kHz mono 16-bit PCM.
async function handleTranscribe(req, res) {
  const pcm = await readRaw(req);
  if (pcm.length < 3200) return sendJson(res, 200, { text: "" });
  const form = new FormData();
  form.append("model_id", EL.sttBatchModel);
  form.append("file_format", "pcm_s16le_16");
  form.append("language_code", "en");
  form.append("tag_audio_events", "false");
  form.append("file", new Blob([pcm]), "answer.pcm");
  const r = await elFetch("/v1/speech-to-text", { method: "POST", body: form });
  if (!r.ok) return sendJson(res, r.status, { error: await elError(r) });
  const data = await r.json();
  sendJson(res, 200, { text: (data.text || "").trim() });
}

async function handleVoices(req, res) {
  if (keys.elevenlabs) {
    try {
      const r = await elFetch("/v2/voices?page_size=100");
      if (r.ok) {
        const { voices } = await r.json();
        if (voices?.length) return sendJson(res, 200, { voices: voices.map((v) => ({ voice_id: v.voice_id, name: v.name })) });
      }
    } catch { /* fall through to defaults */ }
  }
  sendJson(res, 200, { voices: DEFAULT_VOICES });
}

// ---------- settings (keys entered in the app)

function settingsStatus() {
  return {
    openrouterConfigured: Boolean(keys.openrouter),
    elevenlabsConfigured: Boolean(keys.elevenlabs),
    voiceId: process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICES[0].voice_id,
    models: MODELS,
    voice: EL,
  };
}

async function handleSettings(req, res) {
  if (!isLocal(req)) return sendJson(res, 403, { error: "Settings can only be changed from this computer." });
  const body = await readJson(req);
  const updates = {};
  const clean = (v) => String(v).trim().replace(/[\r\n"'\s]/g, "");
  if (body.openrouterKey) updates.OPENROUTER_API_KEY = clean(body.openrouterKey);
  if (body.elevenlabsKey) updates.ELEVENLABS_API_KEY = clean(body.elevenlabsKey);
  if (body.voiceId) updates.ELEVENLABS_VOICE_ID = clean(body.voiceId);
  if (Object.keys(updates).length) writeEnv(updates);
  sendJson(res, 200, settingsStatus());
}

// ---------------------------------------------------------------- server

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".txt": "text/plain" };

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
  const file = path.normalize(path.join(__dirname, "public", rel));
  if (!file.startsWith(path.join(__dirname, "public"))) return sendJson(res, 403, { error: "Forbidden" });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}

const routes = {
  "POST /api/plan": handlePlan,
  "POST /api/turn": handleTurn,
  "POST /api/report": handleReport,
  "POST /api/tts": handleTts,
  "POST /api/stt-token": handleSttToken,
  "POST /api/transcribe": handleTranscribe,
  "GET /api/voices": handleVoices,
  "POST /api/settings": handleSettings,
  "GET /api/health": (req, res) => sendJson(res, 200, { ok: true, ...settingsStatus() }),
};

http.createServer(async (req, res) => {
  const route = routes[`${req.method} ${req.url.split("?")[0]}`];
  if (!route) return req.method === "GET" ? serveStatic(req, res) : sendJson(res, 404, { error: "Not found" });
  try {
    await route(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: String(err.message || err) });
    else res.end();
  }
}).listen(PORT, HOST, () => {
  console.log(`AI Video Interviewer running at http://localhost:${PORT}`);
  console.log(`LLM:   plan=${MODELS.plan} turn=${MODELS.turn} report=${MODELS.report}`);
  console.log(`Voice: ${keys.elevenlabs ? `ElevenLabs (tts=${EL.ttsModel}, stt=${EL.sttRealtimeModel})` : "browser speech (no ElevenLabs key)"}`);
});
