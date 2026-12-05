// AI Video Interviewer: zero-dependency Node server (Node 18+).
// Serves the frontend and proxies LLM calls to OpenRouter so the API key
// never reaches the browser.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planMessages, turnMessages, reportMessages } from "./prompts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.OPENROUTER_API_KEY || "";
const BASE_URL = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
const MODELS = {
  plan: process.env.PLAN_MODEL || "anthropic/claude-opus-5.5",
  turn: process.env.TURN_MODEL || "anthropic/claude-sonnet-5.5",
  report: process.env.REPORT_MODEL || "anthropic/claude-opus-5.5",
};

if (!API_KEY) {
  console.warn("WARNING: OPENROUTER_API_KEY is not set. Copy .env.example to .env and add your key.");
}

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

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

function llmRequest(model, messages, { stream = false, maxTokens = 4000, temperature = 0.4 } = {}) {
  return fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY || "missing-key"}`,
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
  "GET /api/health": (req, res) => sendJson(res, 200, { ok: true, keyConfigured: Boolean(API_KEY), models: MODELS }),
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
}).listen(PORT, () => {
  console.log(`AI Video Interviewer running at http://localhost:${PORT}`);
  console.log(`Models: plan=${MODELS.plan} turn=${MODELS.turn} report=${MODELS.report}`);
});
