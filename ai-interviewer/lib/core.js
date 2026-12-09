// Shared request handlers, used by both the local server (dev-server.js) and the
// Vercel functions (api/*.js). They call OpenRouter (LLM) and ElevenLabs (voice)
// so API keys never reach the browser.

import crypto from "node:crypto";
import { planMessages, turnMessages, speakMessages, reportMessages } from "./prompts.js";
import * as planner from "./planner.js";
import * as pool from "./pool.js";
import * as prof from "./profile.js";
import * as evals from "./evals.js";
import * as agents from "./agents.js";

const env = process.env;
const BASE_URL = () => env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
const EL_BASE = () => env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io";
const LA_BASE = () => env.LIVEAVATAR_BASE_URL || "https://api.liveavatar.com";
// LiveAvatar's free Sandbox Mode avatar ("Wayne"): no credits, sessions end after about a minute.
export const SANDBOX_AVATAR_ID = "dd73ea75-1218-4ef3-92ce-606d5f7fbc0a";

export const MODELS = {
  get plan() { return env.PLAN_MODEL || "anthropic/claude-opus-5.5"; },
  get turn() { return env.TURN_MODEL || "anthropic/claude-sonnet-5.5"; },
  get report() { return env.REPORT_MODEL || "anthropic/claude-opus-5.5"; },
  get agent() { return agents.AGENT_MODEL(); },
  get director() { return agents.DIRECTOR_MODEL(); },
  get candidate() { return agents.CANDIDATE_MODEL(); },
  toJSON() {
    return { plan: this.plan, turn: this.turn, report: this.report, agent: this.agent, director: this.director, candidate: this.candidate,
      planner: { reader: planner.READER_MODEL(), options: planner.OPTIONS_MODEL(), chooser: planner.CHOOSER_MODEL(), check: planner.CHECK_MODEL(), balance: planner.BALANCE_MODEL() },
      pool: { suggest: pool.SUGGEST_MODEL(), understand: pool.UNDERSTAND_MODEL(), reader: pool.READER_MODEL(), pick: pool.PICK_MODEL() },
      profile: { merge: prof.PROFILE_MODEL(), map: prof.MAP_MODEL() } };
  },
};

// Models the interviewer may be voiced by, chosen per interview (POST /api/turn turnModel).
export const TURN_MODELS = ["anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5"];
const turnModel = (body) => (TURN_MODELS.includes(body?.turnModel) ? body.turnModel : MODELS.turn);

export const EL = {
  get ttsModel() { return env.ELEVENLABS_TTS_MODEL || "eleven_flash_v2_5"; },
  get sttRealtimeModel() { return env.ELEVENLABS_STT_REALTIME_MODEL || "scribe_v2_realtime"; },
  get sttBatchModel() { return env.ELEVENLABS_STT_BATCH_MODEL || "scribe_v2"; },
  toJSON() { return { ttsModel: this.ttsModel, sttRealtimeModel: this.sttRealtimeModel, sttBatchModel: this.sttBatchModel }; },
};

export const keys = {
  get openrouter() { return env.OPENROUTER_API_KEY || ""; },
  get elevenlabs() { return env.ELEVENLABS_API_KEY || ""; },
  get liveavatar() { return env.LIVEAVATAR_API_KEY || ""; },
  get exa() { return env.EXA_API_KEY || ""; },
};

export const isHosted = () => Boolean(env.VERCEL);

// The interviewer always speaks in this voice (Amit Mina's ElevenLabs voice clone).
// ELEVENLABS_VOICE_ID overrides it. The test candidate uses a premade voice instead.
export const INTERVIEWER_VOICE_ID = () => env.ELEVENLABS_VOICE_ID || "UoxJRRyfsU5Oy0PhJv7a";
export const CANDIDATE_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"; // George

// ElevenLabs premade voices. Used when the key can't list the account's voices.
export const DEFAULT_VOICES = [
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

// ---------------------------------------------------------------- request helpers

// Vercel pre-parses request bodies into req.body; the local server doesn't.
export async function readJson(req) {
  if (req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString("utf8") || "{}");
    if (typeof req.body === "string") return JSON.parse(req.body || "{}");
    return req.body || {};
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2_000_000) throw new Error("Request body too large");
  }
  return body ? JSON.parse(body) : {};
}

export async function readRaw(req, limit = 10_000_000) {
  if (req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) return req.body;
    if (typeof req.body === "string") return Buffer.from(req.body, "binary");
    return Buffer.alloc(0);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

// ---------------------------------------------------------------- access password
// Off by default: anyone with the link can use the app (and spend API credit).
// To turn it back on, set REQUIRE_APP_PASSWORD=true and APP_PASSWORD in the environment.

const passwordOn = () => env.REQUIRE_APP_PASSWORD === "true";

function passwordOk(req) {
  const expected = env.APP_PASSWORD || "";
  const given = String(req.headers["x-app-password"] || "");
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function authError(req) {
  if (!passwordOn()) return null;
  if (env.APP_PASSWORD) return passwordOk(req) ? null : { status: 401, error: "Access password required." };
  return { status: 503, error: "REQUIRE_APP_PASSWORD is on but APP_PASSWORD isn't set. Add it in the Vercel project's environment variables." };
  return null; // local use without a password
}

// ---------------------------------------------------------------- LLM (OpenRouter)

function llmRequest(model, messages, { stream = false, maxTokens = 4000, temperature = 0.4, reasoning, provider } = {}) {
  return fetch(`${BASE_URL()}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${keys.openrouter || "missing-key"}`,
      "Content-Type": "application/json",
      "X-Title": "AI Video Interviewer",
    },
    body: JSON.stringify({ model, messages, stream, max_tokens: maxTokens, temperature, ...(reasoning ? { reasoning } : {}), ...(provider ? { provider } : {}) }),
  });
}

// opts.trace: an array to record the exact call in (model, messages, raw output, timing),
// for the agent traces window.
async function llmText(model, messages, opts = {}) {
  const t0 = Date.now();
  const r = await llmRequest(model, messages, opts);
  const data = await r.json().catch(() => ({}));
  const output = data.choices?.[0]?.message?.content ?? "";
  if (opts.trace) {
    const { trace, ...params } = opts;
    trace.push({ kind: "llm", model, params, messages, output, ms: Date.now() - t0, usage: data.usage || null, ...(r.ok ? {} : { error: `${r.status}` }) });
  }
  if (!r.ok) throw new Error(`LLM error ${r.status}: ${JSON.stringify(data.error || data).slice(0, 500)}`);
  return output;
}

const newTrace = (body) => (body && body.trace ? [] : null);
const withTrace = (out, trace) => (trace ? { ...out, trace } : out);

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

// ---------------------------------------------------------------- ElevenLabs helpers

function elFetch(pathname, init = {}) {
  return fetch(`${EL_BASE()}${pathname}`, {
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

// ---------------------------------------------------------------- handlers

async function plan(req, res) {
  const { profile, role, durationMin = 20 } = await readJson(req);
  if (!profile || profile.trim().length < 20) return sendJson(res, 400, { error: "Please paste a candidate profile." });
  const result = await llmJson(MODELS.plan, planMessages({ profile, role, durationMin }), { maxTokens: 6000 });
  sendJson(res, 200, result);
}

// Profile from links: LinkedIn (via Exa) and GitHub (API, with Exa as a fallback), merged into a
// readable profile for review. POST {linkedin, github}
async function profileFromLinks(req, res) {
  const body = await readJson(req);
  const li = prof.linkedinUrl(body.linkedin);
  const gh = prof.githubUser(body.github);
  if (!li && !gh) return sendJson(res, 400, { error: "Give a LinkedIn profile URL (linkedin.com/in/…) or a GitHub URL or username." });
  const sources = [], notes = [];
  const exaUrls = [li, gh && `https://github.com/${gh}`].filter(Boolean);
  const [pages, ghApi] = await Promise.all([
    keys.exa ? prof.exaContents(exaUrls, keys.exa).catch((e) => { notes.push(`Couldn't read the pages via Exa: ${e.message}`); return []; }) : (notes.push("Exa isn't configured, so the LinkedIn page can't be read."), []),
    gh ? prof.githubData(gh, env.GITHUB_TOKEN || "").catch(() => null) : null,
  ]);
  for (const url of exaUrls) {
    const page = pages.find((p) => p.url.replace(/\/$/, "").toLowerCase().includes(url.replace(/^https:\/\/(www\.)?/, "").toLowerCase()));
    const name = url.includes("linkedin.com") ? "LinkedIn" : "GitHub page";
    if (page && page.text.length > 200) sources.push({ name, url, text: page.text });
    else notes.push(`${name}: little or nothing could be read from ${url}.`);
  }
  if (ghApi) sources.push({ name: "GitHub API", url: `https://github.com/${gh}`, text: ghApi });
  else if (gh) notes.push("GitHub: the account or its repositories couldn't be read from the GitHub API.");
  if (!sources.length) return sendJson(res, 422, { error: "Nothing could be read from those links. Check them, or paste the profile instead.", notes });
  const trace = newTrace(body);
  const text = await llmText(prof.PROFILE_MODEL(), prof.profileMessages({ sources }), { temperature: 0.2, reasoning: { effort: "low" }, maxTokens: 4000, trace });
  sendJson(res, 200, withTrace({ profile: text.trim(), sources: sources.map((s) => ({ name: s.name, url: s.url, chars: s.text.length })), notes }, trace));
}

// Profile map and company & industry briefing, from the final profile text. POST {profile}
async function research(req, res) {
  const body = await readJson(req);
  const profile = String(body.profile || "").trim();
  if (profile.length < 20) return sendJson(res, 400, { error: "No profile" });
  const map = prof.cleanMap(await llmJson(prof.MAP_MODEL(), prof.mapMessages({ profile }), { temperature: 0.1, reasoning: { enabled: false }, maxTokens: 2500 }));
  let briefing = "", insights = [], searched = [];
  if (keys.exa && (map.companies.length || map.industries.length)) {
    const queries = [
      ...map.companies.slice(0, 4).map((c) => ({ about: c, q: `${c} company: what it does, products, industry` })),
      ...map.industries.slice(0, 2).map((i) => ({ about: i, q: `${i} industry trends and what engineering teams are working on`, sinceDays: 540 })),
    ];
    const found = await Promise.all(queries.map((x) => prof.exaFind(x.q, keys.exa, { numResults: 3, sinceDays: x.sinceDays || 0 }).then((r) => r.map((y) => ({ ...y, about: x.about }))).catch(() => [])));
    const results = found.flat();
    searched = queries.map((x, i) => ({ about: x.about, results: found[i].length }));
    if (results.length) ({ briefing, insights } = prof.cleanBriefing(await llmJson(prof.MAP_MODEL(), prof.briefingMessages({ companies: map.companies, industries: map.industries, results }), { temperature: 0.2, reasoning: { enabled: false }, maxTokens: 2500 }), results));
  }
  sendJson(res, 200, { map, briefing, insights, searched });
}

// Streams the interviewer's next utterance as Server-Sent Events:
//   event: say    data: {"text": "..."}       (incremental spoken text)
//   event: final  data: {decision, say, question_id, coverage}
//   event: error  data: {"error": "..."}
async function turn(req, res) {
  const body = await readJson(req);
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  try {
    // Question pool: the interviewer chooses one of the questions its background mind suggested.
    // In the last 2 minutes (and when time is up) the single prompt closes the interview instead.
    if (Array.isArray(body.pool) && body.pool.length && !(body.meta?.elapsedMin >= (body.meta?.durationMin ?? 20) - 2)) {
      const r = await pickTurn(body, send);
      if (r.handled) return res.end();
      body.poolFallback = r.reader?.answer_did === "asked you something" ? "they asked the interviewer something: the single prompt answered" : "no valid pick: the single prompt decided";
    }
    // With a planned move (the reply planner), the interviewer only has to say it.
    const move = plannedMove(body);
    const messages = move ? speakMessages({ ...body, move }) : turnMessages(body);
    const params = {
      stream: true, maxTokens: 1500, temperature: 0.7,
      // Live turns need the first words fast: low effort skips the model's hidden thinking
      // (about 3 s before the first word otherwise). Plan and report keep the default.
      reasoning: { effort: env.TURN_REASONING_EFFORT || "low" },
    };
    const t0 = Date.now();
    let ttft = null;
    const model = turnModel(body);
    if (body.trace) send("trace_in", { kind: "llm", model, params, messages });
    const r = await llmRequest(model, messages, params);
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
            if (ttft === null) ttft = Date.now() - t0;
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
    if (body.trace) send("trace_out", { output: full, ms: Date.now() - t0, ttft });
    send("final", {
      decision, say,
      ...(move ? { planned: move.kind, followed_plan: state.followed_plan !== false } : {}),
      ...(Array.isArray(body.pool) && body.pool.length ? { pool_skipped: body.poolFallback || "the last 2 minutes: the closing prompt decided, not the pool" } : {}),
      question_id: state.question_id || null,
      // Briefing items the interviewer used this turn (a tension, a market insight).
      used: Array.isArray(state.used) ? state.used.filter((t) => typeof t === "string").slice(0, 4) : [],
    });
  } catch (err) {
    console.error(err);
    send("error", { error: String(err.message || err) });
  }
  res.end();
}

// The question pool's turn: one short call that picks a question and writes a link to it. The
// question itself is spoken exactly as the background mind wrote it.
async function pickTurn(body, send) {
  const s = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const options = body.pool.slice(0, 18).map((o) => ({
    id: s(o.id, 8), from: s(o.from, 12), tag: s(o.tag, 60), q: s(o.q, 300), uses: /^[tcm]\d+$/.test(String(o.uses || "")) ? o.uses : "", question_id: s(o.question_id, 20),
  })).filter((o) => o.id && o.q);
  const transcript = body.transcript || [];
  const fast = { temperature: 0.3, reasoning: { enabled: false } };
  const t0 = Date.now();
  // Forward brain, at the pause: the reader tags the last question and answer.
  const readerMessages = pool.readerMessages({ transcript });
  const readerOut = await llmText(pool.READER_MODEL(), readerMessages, { ...fast, maxTokens: 200 });
  let reader = {};
  try { reader = pool.cleanReader(extractJson(readerOut)); } catch { reader = pool.cleanReader({}); }
  // They asked the interviewer something: the single prompt answers it (the pool only holds questions).
  if (reader.answer_did === "asked you something") return { handled: false, reader };
  const messages = pool.pickMessages({ pool: options, understanding: s(body.understanding, 4000), transcript, reader });
  const model = pool.PICK_MODEL();
  const params = { ...fast, maxTokens: 200 };
  if (body.trace) send("trace_in", { kind: "llm", model, params, messages, reader: { model: pool.READER_MODEL(), messages: readerMessages, output: readerOut, ms: Date.now() - t0 } });
  const t1 = Date.now();
  const text = await llmText(model, messages, params);
  let out = {};
  try { out = extractJson(text); } catch { /* handled below */ }
  const p = pool.cleanPick(out, options);
  if (body.trace) send("trace_out", { output: text, ms: Date.now() - t1, ttft: Date.now() - t0 });
  if (!p) return { handled: false, reader };
  send("say", { text: p.say });
  send("final", {
    decision: p.question_id ? "next_question" : "follow_up",
    say: p.say,
    question_id: p.question_id || null,
    used: p.uses ? [p.uses] : [],
    picked: { id: p.pick, n: p.n, from: p.from, tag: p.tag, question: p.question, reader },
  });
  return { handled: true };
}

// The move chosen by the reply planner, checked: {kind, intent, why, tone, uses, note, question_id}.
function plannedMove(body) {
  const m = body?.move;
  if (!m || !planner.MOVES[m.kind] || typeof m.intent !== "string" || !m.intent.trim()) return null;
  const s = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  return {
    kind: m.kind, kindMeaning: planner.MOVES[m.kind], intent: s(m.intent, 300), why: s(m.why, 200), tone: s(m.tone, 120),
    uses: /^[tcm]\d+$/.test(String(m.uses || "")) ? m.uses : "", note: s(m.note, 500), question_id: s(m.question_id, 20),
  };
}

// ---------------------------------------------------------------- background agents

const agentOpts = { maxTokens: 1500, temperature: 0.2, reasoning: { effort: "low" } };

// Memory and scorer: POST {agent: "memory" | "score", ...}
async function observe(req, res) {
  const body = await readJson(req);
  if (!Array.isArray(body.transcript)) return sendJson(res, 400, { error: "No transcript" });
  const trace = newTrace(body);
  if (body.agent === "memory") {
    const out = await llmJson(MODELS.agent, agents.memoryMessages(body), { ...agentOpts, maxTokens: 2500, trace });
    return sendJson(res, 200, withTrace(agents.cleanMemory(out), trace));
  }
  if (body.agent === "score") {
    const out = await llmJson(MODELS.agent, agents.scoreMessages(body), { ...agentOpts, maxTokens: 2500, trace });
    return sendJson(res, 200, withTrace(agents.cleanScore(out, body.plan), trace));
  }
  // The reply planner's steps (lib/planner.js).
  if (body.agent === "reader") {
    const out = await llmJson(planner.READER_MODEL(), planner.readerMessages(body), { ...planner.FAST, maxTokens: 400, trace });
    return sendJson(res, 200, withTrace(planner.cleanReader(out), trace));
  }
  if (body.agent === "balance") {
    const out = await llmJson(planner.BALANCE_MODEL(), planner.balanceMessages(body), { ...planner.FAST, maxTokens: 200, trace });
    return sendJson(res, 200, withTrace(planner.cleanBalance(out, body), trace));
  }
  if (body.agent === "options") {
    const out = await llmJson(planner.OPTIONS_MODEL(), planner.optionsMessages(body), { ...planner.FAST, temperature: 0.7, provider: undefined, maxTokens: 900, trace });
    return sendJson(res, 200, withTrace(planner.cleanOptions(out, body.plan, body), trace));
  }
  if (body.agent === "choose") {
    const out = await llmJson(planner.CHOOSER_MODEL(), planner.chooserMessages(body), { temperature: 0.3, reasoning: { effort: "low" }, maxTokens: 600, trace });
    return sendJson(res, 200, withTrace(planner.cleanChoice(out, (body.options || []).length), trace));
  }
  if (body.agent === "check") {
    const out = await llmJson(planner.CHECK_MODEL(), planner.checkMessages(body), { ...planner.FAST, maxTokens: 200, trace });
    return sendJson(res, 200, withTrace(planner.cleanCheck(out, (body.options || []).length, body.chosen ?? null), trace));
  }
  // The question pool (lib/pool.js).
  if (body.agent === "suggest") {
    if (!pool.SOURCES[body.source]) return sendJson(res, 400, { error: "Unknown source" });
    const out = await llmJson(pool.SUGGEST_MODEL(), pool.suggestMessages({ ...body, profileMap: prof.mapText(body.profileMap), briefing: String(body.briefing || "") }), { temperature: 0.6, reasoning: { enabled: false }, maxTokens: 700, trace });
    return sendJson(res, 200, withTrace(pool.cleanSuggest(out, body.source, body.plan), trace));
  }
  if (body.agent === "understand") {
    const text = await llmText(pool.UNDERSTAND_MODEL(), pool.understandMessages({ transcript: body.transcript || [] }), { temperature: 0.3, reasoning: { effort: "low" }, maxTokens: 1500, trace });
    return sendJson(res, 200, withTrace({ understanding: text.trim().slice(0, 3000) }, trace));
  }
  if (body.agent === "director") {
    const out = await llmJson(MODELS.director, agents.directorMessages(body), { ...agentOpts, temperature: 0.5, maxTokens: 1200, trace });
    return sendJson(res, 200, withTrace(agents.cleanDirector(out), trace));
  }
  sendJson(res, 400, { error: "Unknown agent" });
}

// Market: query -> Exa search -> insights. POST {topic, question, threads, used}
async function market(req, res) {
  if (!keys.exa) return sendJson(res, 200, { configured: false, insights: [] });
  const body = await readJson(req);
  const trace = newTrace(body);
  const { query } = await llmJson(MODELS.agent, agents.queryMessages(body), { ...agentOpts, maxTokens: 300, trace });
  if (!query) return sendJson(res, 200, withTrace({ configured: true, insights: [] }, trace));
  const t0 = Date.now();
  const results = await agents.exaSearch(String(query).slice(0, 200), keys.exa);
  trace?.push({ kind: "search", query: String(query).slice(0, 200), ms: Date.now() - t0, results: results.map((x) => ({ title: x.title, url: x.url, published: x.published || x.publishedDate || "" })) });
  if (!results.length) return sendJson(res, 200, withTrace({ configured: true, query, insights: [] }, trace));
  const out = await llmJson(MODELS.agent, agents.insightMessages({ ...body, results }), { ...agentOpts, maxTokens: 800, trace });
  sendJson(res, 200, withTrace({ configured: true, query, insights: agents.cleanInsights(out, results) }, trace));
}

// Test candidate: the next answer of an LLM playing the candidate. POST {profile, persona, transcript}
async function candidate(req, res) {
  const body = await readJson(req);
  if (!Array.isArray(body.transcript) || body.transcript.at(-1)?.role !== "interviewer") return sendJson(res, 400, { error: "The last turn must be the interviewer's" });
  const trace = newTrace(body);
  const text = (await llmText(MODELS.candidate, agents.candidateMessages(body), { maxTokens: 500, temperature: 0.9, reasoning: { effort: "low" }, trace })).trim();
  const silent = /^\[?silent\]?\.?$/i.test(text) || !text;
  sendJson(res, 200, withTrace({ text: silent ? "" : text, silent }, trace));
}

// One small Exa search, so the setup screen can show whether market insights will work.
async function exaCheck(req, res) {
  if (!keys.exa) return sendJson(res, 200, { configured: false });
  const t0 = Date.now();
  try {
    const results = await agents.exaSearch("engineering blog post on continuous benchmarking in CI", keys.exa, 1);
    sendJson(res, 200, { configured: true, ok: true, results: results.length, ms: Date.now() - t0 });
  } catch (e) {
    sendJson(res, 200, { configured: true, ok: false, error: String(e.message || e) });
  }
}

async function report(req, res) {
  const body = await readJson(req);
  const result = await llmJson(MODELS.report, reportMessages(body), { maxTokens: 8000, temperature: 0.2 });
  sendJson(res, 200, result);
}

// Eval: grades a finished run with a model from another family, and saves test-candidate
// runs to a GitHub repo when RUNS_GITHUB_REPO and RUNS_GITHUB_TOKEN are set.
async function evalRun(req, res) {
  const { run } = await readJson(req);
  if (!Array.isArray(run?.transcript)) return sendJson(res, 400, { error: "No run" });
  run.meta = { ...(run.meta || {}), models: MODELS.toJSON(), evalModel: evals.EVAL_MODEL() };
  const save = evals.runsConfigured() && (Boolean(run.meta.persona) || env.SAVE_REAL_RUNS === "true");
  const folder = evals.runFolder(run);
  let saved = null, saveError = "";
  if (save) {
    try { saved = await evals.saveFile(`${folder}/run.json`, JSON.stringify(run, null, 1), `Run ${folder}`); }
    catch (e) { saveError = e.message; }
  }
  const ev = await llmJson(evals.EVAL_MODEL(), evals.evalMessages(run), evals.EVAL_OPTS);
  const stats = evals.evalStats(ev, run.transcript);
  const score = evals.score100(ev, stats);
  if (save && !saveError) {
    try {
      await evals.saveFile(`${folder}/eval.json`, JSON.stringify({ score, stats, ...ev }, null, 1), `Eval ${folder}`);
      saved = await evals.saveFile(`${folder}/README.md`, evals.evalMarkdown(run, ev, stats), `Summary ${folder}`);
    } catch (e) { saveError = e.message; }
  }
  sendJson(res, 200, { eval: ev, stats, score, saved, saveError, saving: save, evalModel: evals.EVAL_MODEL() });
}

// Text-to-speech: streams MP3 for one sentence.
async function tts(req, res) {
  const { text, voiceId, previousText, speed = 1, format } = await readJson(req);
  // Raw 24 kHz PCM is what the LiveAvatar avatar lip-syncs to; MP3 for playback in the browser.
  const pcm = format === "pcm_24000";
  if (!text?.trim()) return sendJson(res, 400, { error: "No text" });
  if (text.length > 1000) return sendJson(res, 400, { error: "Text too long" });
  const voice = voiceId || INTERVIEWER_VOICE_ID();
  const r = await elFetch(`/v1/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=${pcm ? "pcm_24000" : "mp3_44100_128"}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      model_id: EL.ttsModel,
      ...(previousText ? { previous_text: String(previousText).slice(-500) } : {}),
      voice_settings: { stability: 0.4, similarity_boost: 0.75, use_speaker_boost: true, speed: Math.min(1.2, Math.max(0.7, Number(speed) || 1)) },
    }),
  });
  if (!r.ok) return sendJson(res, r.status, { error: await elError(r) });
  res.writeHead(200, { "Content-Type": pcm ? "application/octet-stream" : "audio/mpeg", "Cache-Control": "no-store" });
  for await (const chunk of r.body) res.write(chunk);
  res.end();
}

// Single-use token so the browser can open a Scribe realtime WebSocket without the API key.
async function sttToken(req, res) {
  const r = await elFetch("/v1/single-use-token/realtime_scribe?max_session_duration_seconds=600", { method: "POST" });
  if (!r.ok) return sendJson(res, r.status, { error: await elError(r) });
  const { token } = await r.json();
  sendJson(res, 200, { token, modelId: EL.sttRealtimeModel, wsBase: EL_BASE().replace(/^http/, "ws") });
}

// Batch transcription fallback: body is raw 16 kHz mono 16-bit PCM (the browser
// sends long answers in pieces, because Vercel caps request bodies at 4.5 MB).
async function transcribe(req, res) {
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

// The account's voices, the user's own (cloned) voices first. Without ELEVENLABS_VOICE_ID,
// the default is the first cloned voice, so a voice clone is used without extra setup.
async function voices(req, res) {
  const configured = env.ELEVENLABS_VOICE_ID || "";
  let error = null;
  if (keys.elevenlabs) {
    try {
      const r = await elFetch("/v2/voices?page_size=100");
      if (r.ok) {
        const data = await r.json();
        const own = (v) => ["cloned", "professional", "generated"].includes(v.category);
        const list = (data.voices || [])
          .map((v) => ({ voice_id: v.voice_id, name: own(v) ? `${v.name} (your voice)` : v.name, own: own(v) }))
          .sort((a, b) => b.own - a.own);
        if (list.length) return sendJson(res, 200, { voices: list, defaultVoiceId: configured || list.find((v) => v.own)?.voice_id || DEFAULT_VOICES[0].voice_id });
      } else error = await elError(r);
    } catch (e) { error = e.message; }
  }
  // Can't list the account's voices (often: the key lacks the voices_read permission).
  const list = configured && !DEFAULT_VOICES.some((v) => v.voice_id === configured)
    ? [{ voice_id: configured, name: "Configured voice (ELEVENLABS_VOICE_ID)" }, ...DEFAULT_VOICES]
    : DEFAULT_VOICES;
  sendJson(res, 200, { voices: list, defaultVoiceId: configured || DEFAULT_VOICES[0].voice_id, error });
}

// ---------------------------------------------------------------- LiveAvatar (HeyGen real-time avatar)
// LITE mode: we keep our own speech recognition, LLM and ElevenLabs voice; LiveAvatar turns the
// voice audio into lip-synced video in a LiveKit room. The browser joins the room to watch and
// sends the audio over the session's WebSocket.

async function laFetch(pathname, init = {}) {
  const headers = { "Content-Type": "application/json", "X-API-KEY": keys.liveavatar, ...(init.headers || {}) };
  for (const k of Object.keys(headers)) if (headers[k] === undefined) delete headers[k]; // session calls use the token only
  const r = await fetch(`${LA_BASE()}${pathname}`, { ...init, headers });
  const text = await r.text();
  let data = {};
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (!r.ok || (data.code && data.code !== 100 && data.code !== 1000)) {
    const detail = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join("; ") : data.detail;
    throw Object.assign(new Error(`LiveAvatar ${r.status}: ${data.message || detail || text.slice(0, 300)}`), { status: r.ok ? 502 : r.status });
  }
  return data.data ?? data;
}

function avatarRoute(fn) {
  return async (req, res) => {
    if (!keys.liveavatar) return sendJson(res, 400, { error: "LIVEAVATAR_API_KEY isn't set." });
    try {
      await fn(req, res);
    } catch (e) {
      sendJson(res, e.status && e.status < 600 ? e.status : 502, { error: e.message });
    }
  };
}

// The account's own (custom) avatars, so the plan screen can offer them.
const avatars = avatarRoute(async (req, res) => {
  const data = await laFetch("/v1/avatars?page_size=100");
  const list = (data.results || []).filter((a) => !a.status || a.status === "ACTIVE").map((a) => ({ id: a.id, name: a.name, preview: a.preview_url }));
  sendJson(res, 200, { avatars: list, defaultId: env.LIVEAVATAR_AVATAR_ID || list[0]?.id || null, sandboxId: SANDBOX_AVATAR_ID });
});

const avatarSession = avatarRoute(async (req, res) => {
  const { avatarId, sandbox = false } = await readJson(req);
  const id = sandbox ? SANDBOX_AVATAR_ID : avatarId || env.LIVEAVATAR_AVATAR_ID;
  if (!id) return sendJson(res, 400, { error: "No avatar chosen. Set LIVEAVATAR_AVATAR_ID or pick an avatar." });
  const token = await laFetch("/v1/sessions/token", {
    method: "POST",
    body: JSON.stringify({ mode: "LITE", avatar_id: id, is_sandbox: Boolean(sandbox), video_settings: { quality: "high", encoding: "H264" } }),
  });
  const sessionToken = token.session_token;
  if (!sessionToken) throw new Error("LiveAvatar didn't return a session token.");
  const started = await laFetch("/v1/sessions/start", { method: "POST", headers: { authorization: `Bearer ${sessionToken}`, "X-API-KEY": undefined } });
  sendJson(res, 200, {
    sessionId: started.session_id || token.session_id,
    livekitUrl: started.livekit_url,
    livekitToken: started.livekit_client_token,
    wsUrl: started.ws_url,
    maxDurationSec: started.max_session_duration || null,
    sandbox: Boolean(sandbox),
  });
});

const avatarStop = avatarRoute(async (req, res) => {
  const { sessionId } = await readJson(req);
  if (!sessionId) return sendJson(res, 400, { error: "No session" });
  await laFetch("/v1/sessions/stop", { method: "POST", body: JSON.stringify({ session_id: sessionId, reason: "USER_CLOSED" }) });
  sendJson(res, 200, { ok: true });
});

export function status(req) {
  return {
    ok: true,
    hosted: isHosted(),
    passwordRequired: passwordOn(),
    authorized: !authError(req),
    setupError: passwordOn() && !env.APP_PASSWORD ? authError(req).error : null,
    openrouterConfigured: Boolean(keys.openrouter),
    elevenlabsConfigured: Boolean(keys.elevenlabs),
    liveavatarConfigured: Boolean(keys.liveavatar),
    exaConfigured: Boolean(keys.exa),
    voiceId: INTERVIEWER_VOICE_ID(),
    candidateVoiceId: CANDIDATE_VOICE_ID,
    models: MODELS,
    evalModel: evals.EVAL_MODEL(),
    runsRepo: evals.runsConfigured() ? evals.RUNS_REPO() : null,
    voice: EL,
  };
}

async function health(req, res) {
  sendJson(res, 200, status(req));
}

// Checks that the ElevenLabs key works for both features the interview needs:
// text-to-speech (a 3-character sample) and realtime transcription (a token, free).
async function voiceCheck(req, res) {
  if (!keys.elevenlabs) return sendJson(res, 200, { configured: false });
  const probe = async (fn) => {
    try {
      const r = await fn();
      return r.ok ? { ok: true } : { ok: false, error: await elError(r) };
    } catch (e) {
      return { ok: false, error: `Couldn't reach ElevenLabs: ${e.message}` };
    }
  };
  const [tts, stt] = await Promise.all([
    probe(() => elFetch(`/v1/text-to-speech/${encodeURIComponent(INTERVIEWER_VOICE_ID())}?output_format=mp3_22050_32`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hi.", model_id: EL.ttsModel }),
    })),
    probe(() => elFetch("/v1/single-use-token/realtime_scribe", { method: "POST" })),
  ]);
  sendJson(res, 200, { configured: true, ok: tts.ok && stt.ok, tts, stt });
}

// ---------------------------------------------------------------- routing

// name -> [method, handler, needsAuth]
export const ROUTES = {
  plan: ["POST", plan, true],
  profile: ["POST", profileFromLinks, true],
  research: ["POST", research, true],
  turn: ["POST", turn, true],
  report: ["POST", report, true],
  eval: ["POST", evalRun, true],
  observe: ["POST", observe, true],
  market: ["POST", market, true],
  "exa-check": ["GET", exaCheck, true],
  candidate: ["POST", candidate, true],
  tts: ["POST", tts, true],
  "stt-token": ["POST", sttToken, true],
  transcribe: ["POST", transcribe, true],
  voices: ["GET", voices, true],
  "voice-check": ["GET", voiceCheck, true],
  avatars: ["GET", avatars, true],
  "avatar-session": ["POST", avatarSession, true],
  "avatar-stop": ["POST", avatarStop, true],
  health: ["GET", health, false],
};

// Wraps a route with method check, access password and error handling.
// Used directly as a Vercel function: export default handler("plan").
export function handler(name) {
  const [method, fn, needsAuth] = ROUTES[name];
  return async (req, res) => {
    // HEAD = warm-up ping from the page: loads this function so the first real call is fast.
    if (req.method === "HEAD") { res.writeHead(204); return res.end(); }
    if (req.method !== method) return sendJson(res, 405, { error: "Method not allowed" });
    if (needsAuth) {
      const err = authError(req);
      if (err) return sendJson(res, err.status, { error: err.error });
    }
    try {
      await fn(req, res);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: String(err.message || err) });
      else res.end();
    }
  };
}
