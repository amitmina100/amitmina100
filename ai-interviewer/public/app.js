// AI Video Interviewer: browser side.
// Voice: ElevenLabs (TTS + Scribe realtime STT) when a key is configured, otherwise
// the browser's Web Speech API. Video: getUserMedia preview + MediaRecorder.

import { api, password, setUnauthorizedHandler } from "./api.js";
import { hooks, audioGraph, elevenTts, elevenStt, browserTts, browserStt, browserVoices, bargeIn, fillers, pauseAudio, resumeAudio } from "./voice.js";
import { avatar, avatarTts } from "./avatar.js";
import { createAgents } from "./agents.js";
import { createPlanner } from "./planner.js";
import { createPool } from "./pool.js";
import { traces } from "./trace.js";
import { smartTurn } from "./smart-turn.js";

const $ = (id) => document.getElementById(id);

const S = {
  profile: "",
  profileMap: null,        // roles, education, projects, skills, career moves (from /api/research)
  briefing: "",            // company & industry briefing (from /api/research)
  marketSeed: [],          // company & industry findings, there for the market from the start
  durationMin: 20,
  maxFollowUps: 2,
  plan: null,
  transcript: [],          // [{role: 'interviewer'|'candidate', text, decision?, interrupted?}]
  coverage: [],            // [{focus_area_id, evidence, note}]
  currentQuestionId: null,
  followUpsOnCurrent: 0,
  asked: new Set(),
  startedAt: 0,
  active: false,
  report: null,
  busy: true,              // true while the interviewer is thinking or speaking
  fromBarge: false,        // the current answer began by interrupting the interviewer
  falseBarges: 0,          // interruptions that contained no words (likely echo of the interviewer)
  answerPrefix: "",        // candidate kept talking after a pause: their earlier words, to join with the rest
  threads: [],             // things the candidate mentioned that the interviewer may come back to
  turnClock: null,         // timings for the response-time readout
};

// Background agents (memory, scorer, market) keep a briefing for the interviewer.
const agents = createAgents({ S, elapsedMin, onChange: () => { renderCoverage(); renderThreads(); renderNotes(); } });
const planner = createPlanner({ S, agents, elapsedMin, onChange: () => renderNotes() });
const pool = createPool({ S, agents, elapsedMin, onChange: () => renderNotes() });
window.__agents = agents.state;

// ======================================================= navigation

function show(view) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll(".steps li").forEach((li) => li.classList.toggle("active", li.dataset.step === view));
  window.scrollTo(0, 0);
}

// ======================================================= setup

$("profile").addEventListener("input", () => {
  const words = $("profile").value.trim().split(/\s+/).filter(Boolean).length;
  $("profile-count").textContent = words ? `${words} words` : "";
});

$("load-sample").addEventListener("click", async () => {
  $("profile").value = await (await fetch("sample-profile.txt")).text();
  $("profile").dispatchEvent(new Event("input"));
});

// Profile from links: LinkedIn and/or GitHub, read from their public pages, for review.
$("build-profile").addEventListener("click", async () => {
  const btn = $("build-profile");
  const linkedin = $("linkedin-url").value.trim(), github = $("github-url").value.trim();
  $("setup-error").textContent = "";
  if (!linkedin && !github) return ($("build-status").textContent = "Add a LinkedIn or GitHub link first.");
  btn.disabled = true;
  $("build-status").textContent = "Reading their public pages (~20 s)…";
  try {
    const r = await api("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ linkedin, github }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error([data.error || `error ${r.status}`, ...(data.notes || [])].join(" "));
    $("profile").value = data.profile;
    $("profile").dispatchEvent(new Event("input"));
    $("build-status").textContent = `Built from ${data.sources.map((x) => x.name).join(" + ")}. Review it below and edit anything that's wrong.${data.notes?.length ? ` Note: ${data.notes.join(" ")}` : ""}`;
  } catch (e) {
    $("build-status").textContent = `Couldn't build the profile: ${e.message}`;
  } finally {
    btn.disabled = false;
  }
});

// Profile map and company & industry briefing, made alongside the plan.
async function loadResearch(profile) {
  try {
    const r = await api("/api/research", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || `error ${r.status}`);
    return data;
  } catch (e) {
    console.warn("research:", e.message);
    return null;
  }
}

function renderBackground() {
  const m = S.profileMap;
  $("plan-background").hidden = !m && !S.briefing;
  if (!m && !S.briefing) return;
  const li = (label, items) => (items?.length ? `<p><b>${label}</b><br>${items.map(esc).join("<br>")}</p>` : "");
  $("plan-map").innerHTML = m ? [
    li("Roles", (m.roles || []).map((r) => [r.title, r.company, r.dates].filter(Boolean).join(" · ") + (r.what ? ` — ${r.what}` : ""))),
    li("Education", (m.education || []).map((e) => `${e.school}${e.what ? `, ${e.what}` : ""}`)),
    li("Projects", (m.projects || []).map((p) => `${p.name}${p.what ? ` — ${p.what}` : ""}`)),
    li("Career moves", m.moves),
    li("Skills", m.skills?.length ? [m.skills.join(", ")] : []),
  ].join("") : "(not available)";
  $("plan-briefing").innerHTML = `${esc(S.briefing || "(no companies or industries found)")}${S.marketSeed?.length ? `<br><br><b>Market findings, there from the first answer:</b><br>${S.marketSeed.map((x) => `· ${esc(x.about)}: ${esc(x.insight)} <a href="${esc(x.source.url)}" target="_blank" rel="noopener">source</a>`).join("<br>")}` : ""}`;
  $("plan-background-status").textContent = `· ${(m?.roles || []).length} roles, ${(m?.projects || []).length} projects${S.briefing ? ", briefing ready" : ""}${S.marketSeed?.length ? `, ${S.marketSeed.length} market findings` : ""}`;
}

$("gen-plan").addEventListener("click", async () => {
  const btn = $("gen-plan");
  $("setup-error").textContent = "";
  S.profile = $("profile").value.trim();
  S.durationMin = Number($("duration").value);
  S.maxFollowUps = Number($("max-followups").value);
  if (S.profile.length < 20) return ($("setup-error").textContent = "Please paste a candidate profile first.");

  btn.disabled = true;
  btn.textContent = "Designing interview (~30s)…";
  const research = loadResearch(S.profile);
  try {
    const r = await api("/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: S.profile, role: $("role").value.trim(), durationMin: S.durationMin }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Plan generation failed");
    S.plan = data;
    S.savedId = null;
    const bg = await research;
    S.profileMap = bg?.map || null;
    S.briefing = bg?.briefing || "";
    S.marketSeed = bg?.insights || [];
    saveCurrent();
    renderPlan();
    show("plan");
    loadAvatars();
    loadSmartTurn();
    warmUp();
  } catch (e) {
    $("setup-error").textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate interview plan →";
  }
});

// ======================================================= saved interviews
// Profile + plan (with edits) + settings, kept in this browser, so an interview with the same
// candidate can be run again without regenerating the plan.

const SAVED_KEY = "interviewer.saved";
const savedList = () => { try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || []; } catch { return []; } };
function storeSaved(list) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 30))); }
  catch (e) { console.warn("Couldn't save the interview:", e); }
  renderSaved();
}

function saveCurrent() {
  if (!S.plan) return;
  const role = $("role").value.trim();
  const list = savedList();
  // Same profile and role: update that entry rather than adding another.
  const existing = list.find((x) => x.id === S.savedId) || list.find((x) => x.profile === S.profile && (x.role || "") === role);
  const entry = {
    id: existing?.id || (crypto.randomUUID?.() || String(Date.now())),
    name: S.plan.candidate_name || S.profile.split("\n").find((l) => l.trim())?.trim().slice(0, 60) || "Interview",
    role, roleHypothesis: S.plan.role_hypothesis || "",
    profile: S.profile, durationMin: S.durationMin, maxFollowUps: S.maxFollowUps,
    plan: S.plan, profileMap: S.profileMap, briefing: S.briefing, marketSeed: S.marketSeed, savedAt: Date.now(),
  };
  S.savedId = entry.id;
  storeSaved([entry, ...list.filter((x) => x.id !== entry.id)]);
}

function renderSaved() {
  const list = savedList();
  $("saved-list").innerHTML = !list.length
    ? `<p class="muted small">None yet. When you generate an interview plan, it's saved here with its profile and settings, so you can run it again without setting it up.</p>`
    : list.map((x) => `
    <div class="saved-row">
      <div class="who"><b>${esc(x.name)}</b><span>${esc(x.role || x.roleHypothesis || "")}${x.role || x.roleHypothesis ? " · " : ""}${x.durationMin} min · saved ${new Date(x.savedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span></div>
      <button data-open="${esc(x.id)}" class="primary">Open</button>
      <button data-delete="${esc(x.id)}" class="link" title="Delete">Delete</button>
    </div>`).join("");
}

function openSaved(id) {
  const x = savedList().find((e) => e.id === id);
  if (!x) return;
  $("profile").value = x.profile;
  $("role").value = x.role || "";
  if ([...$("duration").options].some((o) => o.value === String(x.durationMin))) $("duration").value = String(x.durationMin);
  if ([...$("max-followups").options].some((o) => o.value === String(x.maxFollowUps))) $("max-followups").value = String(x.maxFollowUps);
  Object.assign(S, { profile: x.profile, durationMin: x.durationMin, maxFollowUps: x.maxFollowUps, plan: structuredClone(x.plan), savedId: x.id, profileMap: x.profileMap || null, briefing: x.briefing || "", marketSeed: x.marketSeed || [] });
  renderPlan();
  // Interviews saved before the profile map existed: make it now, in the background.
  if (!S.profileMap || !x.marketSeed) loadResearch(S.profile).then((bg) => { if (bg && S.savedId === x.id) { S.profileMap = bg.map; S.briefing = bg.briefing || ""; S.marketSeed = bg.insights || []; renderBackground(); saveCurrent(); } });
  show("plan");
  loadAvatars();
  loadSmartTurn();
  warmUp();
}

$("saved-list").addEventListener("click", (e) => {
  const open = e.target.closest("[data-open]")?.dataset.open;
  if (open) return openSaved(open);
  const del = e.target.closest("[data-delete]")?.dataset.delete;
  if (del && confirm("Delete this saved interview?")) storeSaved(savedList().filter((x) => x.id !== del));
});
renderSaved();

// Edits to the questions and opening are saved as you type.
let editSaveTimer = null;
$("view-plan").addEventListener("input", (e) => {
  if (!S.plan || !e.target.closest("#plan-questions, #plan-opening")) return;
  clearTimeout(editSaveTimer);
  editSaveTimer = setTimeout(flushPlanEdits, 400);
});
function flushPlanEdits() {
  if (!editSaveTimer) return;
  clearTimeout(editSaveTimer);
  editSaveTimer = null;
  collectPlanEdits();
  saveCurrent();
}
window.addEventListener("pagehide", flushPlanEdits);

// ======================================================= plan review

function renderPlan() {
  const p = S.plan;
  $("plan-summary").textContent = [p.candidate_name, p.role_hypothesis].filter(Boolean).join(" · ") + (p.candidate_summary ? ` — ${p.candidate_summary}` : "");
  $("plan-areas").innerHTML = p.focus_areas.map((fa) => `
    <div class="area"><b>${esc(fa.name)}</b><p>${esc(fa.why || "")}</p></div>`).join("");
  const areaName = Object.fromEntries(p.focus_areas.map((fa) => [fa.id, fa.name]));
  $("plan-questions").innerHTML = p.questions.map((q, i) => `
    <li>
      <span class="tag">${esc(areaName[q.focus_area_id] || q.focus_area_id)}</span>
      <textarea rows="2" data-q="${i}">${esc(q.text)}</textarea>
      <div class="intent">${esc(q.intent || "")}</div>
    </li>`).join("");
  $("plan-opening").value = p.opening || "";
  renderBackground();
}

function collectPlanEdits() {
  document.querySelectorAll("#plan-questions textarea").forEach((ta) => {
    S.plan.questions[Number(ta.dataset.q)].text = ta.value.trim();
  });
  S.plan.opening = $("plan-opening").value.trim();
}

$("back-setup").addEventListener("click", () => { flushPlanEdits(); show("setup"); });
$("consent").addEventListener("change", updateStartButton);
// A test candidate needs no consent, camera or microphone.
function updateStartButton() {
  const sim = Boolean($("answerer").value);
  $("consent-row").hidden = sim;
  $("answerer-note").textContent = sim
    ? "An AI plays the candidate from the profile and speaks its answers in a second voice. No camera or microphone is used. Good for watching all the features work."
    : "";
  $("start-interview").disabled = !sim && !$("consent").checked;
}
$("answerer").addEventListener("change", updateStartButton);
$("silence").addEventListener("input", () => ($("silence-label").textContent = `${$("silence").value}s`));
// End-of-answer model (Smart Turn): on by default, loaded in the background once a plan exists.
if (localStorage.getItem("interviewer.smartTurn") === "off") $("smart-turn").checked = false;
function loadSmartTurn() {
  smartTurn.enabled = $("smart-turn").checked;
  if (!smartTurn.enabled) return renderSmartTurn();
  $("smart-turn-note").textContent = "loading…";
  smartTurn.load().then(renderSmartTurn);
}
function renderSmartTurn() {
  $("smart-turn-note").textContent = !smartTurn.enabled ? "off: timing rules only"
    : smartTurn.ready ? "ready" : smartTurn.error ? `unavailable (${smartTurn.error.slice(0, 80)}): timing rules only` : "loading…";
}
// How the interviewer decides its reply: question pool (default), reply planner, or single prompt.
{
  const saved = localStorage.getItem("interviewer.replyMode") || "";
  if (["pool", "planner", "single"].includes(saved)) $("reply-mode").value = saved;
  $("reply-mode").addEventListener("change", () => localStorage.setItem("interviewer.replyMode", $("reply-mode").value));
}
// Streamed voice playback (ElevenLabs): on by default.
if (localStorage.getItem("interviewer.streamVoice") === "off") $("stream-voice").checked = false;
elevenTts.streamingOn = $("stream-voice").checked;
$("stream-voice").addEventListener("change", () => {
  elevenTts.streamingOn = $("stream-voice").checked;
  localStorage.setItem("interviewer.streamVoice", $("stream-voice").checked ? "on" : "off");
});
$("smart-turn").addEventListener("change", () => { localStorage.setItem("interviewer.smartTurn", $("smart-turn").checked ? "on" : "off"); loadSmartTurn(); });
// Which model voices the interviewer. Remembered in this browser.
if (localStorage.getItem("interviewer.turnModel")) $("turn-model").value = localStorage.getItem("interviewer.turnModel");
if (!$("turn-model").value) $("turn-model").selectedIndex = 0;
$("turn-model").addEventListener("change", () => localStorage.setItem("interviewer.turnModel", $("turn-model").value));

// ======================================================= settings (API keys)

let config = { openrouterConfigured: false, elevenlabsConfigured: false, voiceId: "" };

function renderSettings() {
  if (config.hosted) {
    $("settings").classList.add("hosted");
    $("settings-summary").textContent = `Hosted · OpenRouter ${config.openrouterConfigured ? "✓" : "✗ missing"} · ElevenLabs ${config.elevenlabsConfigured ? "✓" : "– (browser voices)"}${config.liveavatarConfigured ? " · LiveAvatar ✓" : ""}${config.exaConfigured ? " · Exa: checking…" : " · Exa – (no market insights)"}`;
    $("settings-note").textContent = "On this deployment the API keys are set in the Vercel project's environment variables (OPENROUTER_API_KEY, ELEVENLABS_API_KEY, and optionally LIVEAVATAR_API_KEY for the video avatar and EXA_API_KEY for market insights).";
    if (config.exaConfigured) checkExa();
    $("settings").open = !config.openrouterConfigured;
    return;
  }
  const badge = (ok) => ok ? `<span class="ok">✓ configured</span>` : `<span class="warn">not set</span>`;
  $("or-status").innerHTML = badge(config.openrouterConfigured);
  $("el-status").innerHTML = badge(config.elevenlabsConfigured);
  $("settings").open = !config.openrouterConfigured;
  $("settings-summary").textContent = config.openrouterConfigured
    ? `API keys: OpenRouter ✓ · ElevenLabs ${config.elevenlabsConfigured ? "✓" : "– (browser voices)"}`
    : "API keys: add your OpenRouter key to start";
}

// Market insights need a working Exa key: one tiny search to confirm, shown in the summary.
async function checkExa() {
  let msg;
  try {
    const r = await api("/api/exa-check");
    const d = await r.json();
    msg = !r.ok ? `Exa ⚠ ${d.error || r.status}` : d.ok ? `Exa ✓ (${d.ms} ms)` : `Exa ⚠ ${d.error}`;
    if (d.ok === false) console.warn("Exa check:", d.error);
  } catch (e) { msg = `Exa ⚠ ${e.message}`; }
  const el = $("settings-summary");
  el.textContent = el.textContent.replace(/Exa: checking…/, msg);
}

async function loadConfig() {
  try {
    const r = await api("/api/health");
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    config = await r.json();
  } catch (e) {
    return lock(`Can't reach the interviewer's server (${e.message}). If this is a Vercel deployment, check the function logs in Vercel.`, false);
  }
  if (config.setupError) return lock(config.setupError, false);
  if (config.passwordRequired && !config.authorized) return lock(password.get() ? "That password didn't work." : "", true);
  document.body.classList.remove("locked");
  renderSettings();
  setupVoiceEngine();
}

// ---------- access password (hosted deployments)

function lock(message, canUnlock) {
  document.body.classList.add("locked");
  $("unlock-error").textContent = message;
  $("unlock-form").hidden = !canUnlock;
  if (canUnlock) $("pw").focus();
}

$("unlock-form").addEventListener("submit", (e) => {
  e.preventDefault();
  password.set($("pw").value);
  $("pw").value = "";
  loadConfig();
});

setUnauthorizedHandler(() => {
  if (S.active) $("interview-error").textContent = "The access password is no longer valid. Reload the page to sign in again.";
  else loadConfig();
});

$("save-keys").addEventListener("click", async () => {
  const body = { openrouterKey: $("or-key").value.trim(), elevenlabsKey: $("el-key").value.trim() };
  if (!body.openrouterKey && !body.elevenlabsKey) return;
  const r = await api("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) return ($("settings-msg").textContent = data.error);
  config = data;
  $("or-key").value = $("el-key").value = "";
  $("settings-msg").textContent = "Saved to .env on this computer.";
  renderSettings();
  setupVoiceEngine();
});

// ======================================================= voice engine selection

let tts = browserTts;
let stt = browserStt;
let voiceEngine = "browser";
let elevenUsable = true; // false when the voice check found a problem with the ElevenLabs key

async function setupVoiceEngine() {
  const engineSel = $("engine");
  engineSel.querySelector('[value="elevenlabs"]').disabled = !config.elevenlabsConfigured;
  if (!engineSel.dataset.touched) engineSel.value = config.elevenlabsConfigured ? "elevenlabs" : "browser";
  await applyEngine();
}

async function applyEngine() {
  voiceEngine = $("engine").value;
  tts = voiceEngine === "elevenlabs" ? elevenTts : browserTts;
  if (voiceEngine === "elevenlabs") {
    // Always the interviewer's own voice (set on the server); no picker.
    fillVoices([{ id: config.voiceId, name: "Amit Mina (cloned voice)", preferred: true }], false);
    $("voice").hidden = true;
    $("voice-note").textContent = "Amit Mina (cloned voice)";
    checkVoice();
  } else {
    fillVoices(browserVoices(), false);
    $("voice").hidden = false;
    $("voice-note").textContent = "";
    $("browser-support").textContent = browserStt.available
      ? "✓ Browser speech recognition available"
      : "⚠ This browser has no speech recognition. Use Chrome or Edge, or type answers.";
  }
}

// ---------- ElevenLabs key check (runs when the plan screen loads)

async function checkVoice() {
  const el = $("browser-support");
  el.className = "muted small";
  el.textContent = "Checking ElevenLabs…";
  let result;
  try {
    const r = await api("/api/voice-check");
    result = await r.json();
    if (!r.ok) result = { ok: false, tts: { error: result.error || `voice check failed (${r.status})` } };
  } catch (e) {
    result = { ok: false, tts: { error: e.message } };
  }
  if (voiceEngine !== "elevenlabs") return;
  if (result.ok) {
    elevenUsable = true;
    tts = elevenTts;
    el.className = "ok small";
    el.textContent = "✓ ElevenLabs voice and live transcription are working";
    return;
  }
  elevenUsable = false;
  tts = browserTts; // don't hit a failing ElevenLabs request for every sentence
  showVoiceProblem([...new Set([result.tts?.error, result.stt?.error].filter(Boolean))].join(" "));
}

// Turns an ElevenLabs error into what to do about it.
function voiceFixHint(msg) {
  const where = config.hosted
    ? "Update ELEVENLABS_API_KEY in Vercel (Settings → Environment Variables), then redeploy."
    : "Update the ElevenLabs key in the API keys panel on the first screen.";
  if (/API key ID/i.test(msg)) return `The ElevenLabs key is the key's ID, not the secret key. Use the secret key, which starts with sk_ and is shown only when the key is created. ${where}`;
  if (/missing the permission|missing_permissions/i.test(msg)) return `The ElevenLabs key is missing a permission (${msg.replace(/^ElevenLabs \d+: /, "")}). In ElevenLabs, give the key Text to Speech and Speech to Text access.`;
  if (/invalid.?api.?key|ElevenLabs 401/i.test(msg)) return `The ElevenLabs key isn't valid. ${where}`;
  if (/quota|credit/i.test(msg)) return `ElevenLabs reports a quota or credit problem: ${msg}`;
  return msg;
}

function showVoiceProblem(msg) {
  const el = $("browser-support");
  el.className = "warn small";
  el.textContent = `⚠ ${voiceFixHint(msg)} Until it's fixed, the interview uses the browser's built-in voice.`;
}

function fillVoices(list, allowCustom) {
  const sel = $("voice");
  sel.innerHTML = list.map((v) => `<option value="${esc(v.id)}" ${v.preferred ? "selected" : ""}>${esc(v.name)}</option>`).join("")
    + (allowCustom ? `<option value="__custom">Custom voice ID…</option>` : "");
  $("custom-voice").hidden = sel.value !== "__custom";
}

$("engine").addEventListener("change", () => { $("engine").dataset.touched = "1"; applyEngine(); });
$("voice").addEventListener("change", () => {
  $("custom-voice").hidden = $("voice").value !== "__custom";
  if ($("voice").value === "__custom") $("custom-voice").focus();
  // Remember the choice in this browser.
  if (voiceEngine === "elevenlabs" && $("voice").value !== "__custom") localStorage.setItem("interviewer.voice", $("voice").value);
});
speechSynthesis.onvoiceschanged = () => { if (voiceEngine === "browser") fillVoices(browserVoices(), false); };

Object.assign(hooks, {
  setOrb: (m) => setOrb(m),
  setStatus: (t) => setStatus(t),
  rate: () => (S.speaker === "candidate" ? 1.05 : Number($("rate").value)),
  voice: () => (S.speaker === "candidate" ? S.candidateVoice
    : $("voice").value === "__custom" ? $("custom-voice").value.trim() : $("voice").value),
  silenceMs: () => Number($("silence").value) * 1000,
  onFirstSound: (kind) => {
    const c = S.turnClock;
    if (!c || c[kind] != null) return;
    c[kind] = (performance.now() - c.start) / 1000;
    renderLatency();
  },
  onLive: ({ final, interim, note }) => {
    $("live-text").innerHTML = note
      ? `<span class="interim">${esc(note)}</span>`
      : esc(final) + ` <span class="interim">${esc(interim)}</span>`;
    if (!note && S.active && !S.busy) { agents.onLiveText(`${final} ${interim}`.trim()); planner.onLiveText(`${final} ${interim}`.trim()); pool.onLiveText(`${final} ${interim}`.trim()); }
  },
  onLevel: (v) => { $("level-fill").style.width = `${Math.round(v * 100)}%`; },
  onAutoEnd: () => endAnswer(),
  onTurnGuess: (g) => {
    const id = traces.start("turn", { phase: `pause of ${(g.silentMs / 1000).toFixed(1)} s` });
    traces.update(id, { status: "done", ms: g.ms, result: { probability: Number(g.probability.toFixed(3)), wait: g.wait, text: g.text.slice(-160) } });
  },
  onPause: (text) => { stats.pauses++; if (S.active && !S.busy && stt.listening) startSpeculation(text); },
  onResume: () => { stats.resumes++; cancelSpeculation(); },
  noSpeechMs: () => {
    // More room after "take your time", after a nudge, or when they asked to think.
    const lastCand = [...S.transcript].reverse().find((t) => t.role === "candidate");
    const lastInt = S.transcript.at(-1);
    const gaveTime = lastInt?.role === "interviewer" && /take your time|no rush|no hurry/i.test(lastInt.text);
    // The first answer gets more room: people often take a moment to get going.
    return gaveTime || lastCand?.silence ? 18000 : lastCand ? 9000 : 14000;
  },
  onNoSpeech: (sec) => onSilence(sec),
  warn: (msg) => {
    if (S.active) $("voice-warning").textContent = voiceFixHint(msg);
    else showVoiceProblem(msg);
  },
});

$("test-voice").addEventListener("click", () => tts.say("Hi, I'm your AI interviewer. This is how I'll sound during the conversation."));
$("skip-speech").addEventListener("click", () => { tts.cancel(); if (S.speaker === "candidate") candidateTts().cancel(); });

// ======================================================= answering

function startListening(preroll = []) {
  if (S.sim) return simulatedAnswer();
  S.busy = false;
  bargeIn.disarm();
  if (avatar.active) avatar.listen(true);
  setOrb("listening");
  setStatus(S.answerPrefix ? "Go on…" : "Listening…");
  $("done-answer").disabled = false;
  stt.start(preroll);
}

// The candidate hasn't said anything since the interviewer finished. Let the interviewer
// respond like a person would: give room, rephrase, and after repeated silence move on.
function onSilence(sec) {
  if (!S.active || S.busy || !stt.listening || S.answerPrefix) return;
  S.busy = true;
  cancelSpeculation();
  stt.stop();
  $("done-answer").disabled = true;
  S.turnClock = { start: performance.now() };
  addTurn("candidate", "", null, false, { silence: true, silentSec: sec });
  runInterviewerTurn();
}

// The candidate started talking while the interviewer was thinking or speaking.
let currentTurn = null;
function onBargeIn(preroll) {
  const turn = currentTurn;
  if (!turn || !S.active) return;
  turn.interrupted = true;
  turn.preroll = preroll;
  turn.controller?.abort();
  tts.cancel();
}

function renderLatency() {
  const c = S.turnClock;
  if (!c) return;
  const parts = [];
  if (c.filler != null) parts.push(`sound ${c.filler.toFixed(1)}s`);
  if (c.reply != null) parts.push(`reply ${c.reply.toFixed(1)}s`);
  $("latency").textContent = parts.length ? `Response time: ${parts.join(" · ")}` : "";
}

// Called when the candidate finishes (pause detected, Space, or the button).
async function endAnswer() {
  if (!S.active || S.busy || !stt.listening) return;
  S.busy = true;
  $("done-answer").disabled = true;
  setOrb("thinking");
  setStatus("Thinking…");
  // Measure from when the candidate actually stopped talking, which is what they experience.
  S.turnClock = { start: stt.speechEndedAt?.() || performance.now() };

  // Is a reply already prepared for exactly what they said? Then play it right away.
  const spec = S.spec;
  S.spec = null;
  const liveText = stt.currentText?.() || "";
  if (spec && liveText && sameAnswer(spec.text, liveText)) {
    const prefix = S.answerPrefix;
    S.answerPrefix = "";
    S.fromBarge = false;
    const finishing = stt.finish(); // stops listening now; the final transcript arrives shortly
    addTurn("candidate", prefix ? `${prefix} ${liveText}` : liveText);
    const entry = S.transcript.at(-1);
    finishing.then((t) => { if (t && norm(t) !== norm(liveText)) { entry.text = prefix ? `${prefix} ${t}` : t; renderTranscript(); } });
    $("live-text").textContent = "";
    return runInterviewerTurn(spec);
  }
  if (spec) { S.spec = spec; cancelSpeculation(); }
  // A human says "mm-hm" within a beat. If the reply isn't ready in ~0.6 s, play a short sound.
  clearTimeout(S.fillerTimer);
  if (tts !== browserTts) {
    S.fillerTimer = setTimeout(() => {
      const blob = fillers.pick();
      if (blob && S.active && S.busy && !tts.played.length) tts.playFiller(blob);
    }, 600);
  }
  const text = await stt.finish();
  if (!S.active) return;
  if (!text && S.fromBarge) {
    // Nothing was said: probably the mic picking up the interviewer's own voice.
    S.fromBarge = false;
    if (++S.falseBarges >= 2 && bargeIn.enabled) {
      bargeIn.enabled = false;
      S.stickyWarning = "Interrupting is now off: the microphone seems to pick up the interviewer's voice. Headphones fix this.";
      $("voice-warning").textContent = S.stickyWarning;
    }
    if (S.answerPrefix) { const t = S.answerPrefix; S.answerPrefix = ""; return submitAnswer(t); }
    if (S.resume) { const r = S.resume; S.resume = null; return resumeSpeech(r); } // finish the sentence
    return runInterviewerTurn(); // pick up where it left off
  }
  S.fromBarge = false;
  S.resume = null;
  if (!text) {
    clearTimeout(S.fillerTimer);
    if (S.answerPrefix) { const t = S.answerPrefix; S.answerPrefix = ""; return submitAnswer(t); }
    $("interview-error").textContent = "I didn't catch that. Please answer again, or type below.";
    return startListening();
  }
  await submitAnswer(text);
}

$("done-answer").addEventListener("click", () => endAnswer());
document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && S.active && stt.listening && document.activeElement !== $("type-input")) {
    e.preventDefault();
    endAnswer();
  }
});
$("type-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const t = $("type-input").value.trim();
  if (!t || !S.active || S.busy) return;
  $("type-input").value = "";
  S.busy = true;
  S.turnClock = { start: performance.now() };
  cancelSpeculation();
  stt.stop();
  $("done-answer").disabled = true;
  submitAnswer(t);
});

// ======================================================= camera + recording

const media = { stream: null, recorder: null, chunks: [], url: null };

async function startCamera() {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try {
    media.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio });
  } catch (e) {
    $("interview-error").textContent = `Camera unavailable (${e.message}). Continuing with audio only.`;
    try { media.stream = await navigator.mediaDevices.getUserMedia({ audio }); } catch {
      $("interview-error").textContent = "Camera and microphone are unavailable. Type answers below.";
    }
  }
  try {
    await audioGraph.init(media.stream);
  } catch (e) {
    console.warn("Audio setup failed", e);
  }
  // ElevenLabs transcription needs the mic pipeline; otherwise fall back to the browser.
  stt = voiceEngine === "elevenlabs" && elevenUsable && elevenStt.available ? elevenStt : browserStt;
  if (!media.stream) return;
  try {
    $("camera").srcObject = media.stream;
    // Record the camera plus a mix of candidate and interviewer audio.
    const mixed = audioGraph.recordingTracks();
    const recStream = new MediaStream([...media.stream.getVideoTracks(), ...(mixed.length ? mixed : media.stream.getAudioTracks())]);
    const type = ["video/webm;codecs=vp9,opus", "video/webm", "video/mp4", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    media.recorder = new MediaRecorder(recStream, type ? { mimeType: type } : undefined);
    media.chunks = [];
    media.recorder.ondataavailable = (e) => e.data.size && media.chunks.push(e.data);
    media.recorder.start(1000);
    $("rec-indicator").classList.add("on");
  } catch (e) {
    console.warn("Recording unavailable", e);
  }
}

function stopCamera() {
  return new Promise((resolve) => {
    $("rec-indicator").classList.remove("on");
    const finish = () => {
      media.stream?.getTracks().forEach((t) => t.stop());
      audioGraph.close();
      if (media.chunks.length) {
        media.url = URL.createObjectURL(new Blob(media.chunks, { type: media.recorder?.mimeType || "video/webm" }));
      }
      resolve();
    };
    if (media.recorder && media.recorder.state !== "inactive") {
      media.recorder.onstop = finish;
      media.recorder.stop();
    } else finish();
  });
}

// ======================================================= video avatar (LiveAvatar)

let avatarList = null;
async function loadAvatars() {
  const row = $("face-row");
  row.hidden = !config.liveavatarConfigured;
  if (!config.liveavatarConfigured || avatarList) return;
  avatarList = { avatars: [] };
  try {
    const r = await api("/api/avatars");
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    avatarList = data;
  } catch (e) {
    $("face-note").textContent = `Couldn't list your LiveAvatar avatars: ${e.message}`;
  }
  const saved = localStorage.getItem("interviewer.face");
  const opts = [`<option value="orb">Voice only (animated orb)</option>`]
    .concat(avatarList.avatars.map((a) => `<option value="avatar:${esc(a.id)}">${esc(a.name)} (your LiveAvatar)</option>`))
    .concat(`<option value="sandbox">Sandbox test avatar (free, about 1 minute)</option>`);
  $("face").innerHTML = opts.join("");
  const preferred = saved && [...$("face").options].some((o) => o.value === saved) ? saved
    : avatarList.defaultId ? `avatar:${avatarList.defaultId}` : "orb";
  $("face").value = [...$("face").options].some((o) => o.value === preferred) ? preferred : "orb";
  if (!avatarList.avatars.length && !$("face-note").textContent) {
    $("face-note").textContent = "No custom avatar in your LiveAvatar account yet. Create one at app.liveavatar.com (from a photo or a 2-minute video), or try the sandbox avatar.";
  }
}
$("face").addEventListener("change", () => localStorage.setItem("interviewer.face", $("face").value));

function showAvatar(on) {
  $("avatar-video").hidden = !on;
  document.querySelector(".tiles").classList.toggle("with-avatar", on);
  $("orb").hidden = on;
  $("ai-label").textContent = on ? "AI interviewer · video avatar" : "AI interviewer";
}

async function startAvatar() {
  const face = config.liveavatarConfigured ? $("face").value : "orb";
  if (face === "orb") return;
  if (tts !== elevenTts) {
    $("voice-warning").textContent = "The video avatar needs a working ElevenLabs voice. Continuing with voice only.";
    return;
  }
  setStatus("Connecting avatar…");
  avatar.onAudioTrack = (track) => audioGraph.addRecordingTrack(track);
  avatar.onLost = (reason) => {
    if (tts === avatarTts) tts = elevenTts;
    showAvatar(false);
    fillers.load();
    if (S.active) {
      S.stickyWarning = `${reason} Continuing with voice only.`;
      $("voice-warning").textContent = S.stickyWarning;
    }
  };
  try {
    await avatar.start({ sandbox: face === "sandbox", avatarId: face.startsWith("avatar:") ? face.slice(7) : null, videoEl: $("avatar-video") });
    tts = avatarTts;
    showAvatar(true);
  } catch (e) {
    console.warn(e);
    S.stickyWarning = `The video avatar couldn't start (${e.message}). Continuing with voice only.`;
    $("voice-warning").textContent = S.stickyWarning;
  }
}

// ======================================================= interview loop

function setOrb(mode) { $("orb").className = `orb ${mode || ""}`; }
function setStatus(text) {
  // While paused, keep showing "Paused" and remember the latest status for when it resumes.
  if (S.simPaused && text !== "Paused") { statusBeforePause = text; return; }
  $("status").textContent = text;
}

// Interview time excludes time spent paused (test candidate mode).
let statusBeforePause = "";
function pausedMs() { return (S.pausedMs || 0) + (S.pausedAt ? Date.now() - S.pausedAt : 0); }
function elapsedMin() { return (Date.now() - S.startedAt - pausedMs()) / 60000; }

let timerHandle = null;
function startTimer() {
  const fmt = (m) => `${Math.floor(m)}:${String(Math.floor((m % 1) * 60)).padStart(2, "0")}`;
  timerHandle = setInterval(() => {
    $("timer").textContent = `${fmt(elapsedMin())} / ${fmt(S.durationMin)}`;
  }, 500);
}

// Watch a whole interview with an AI playing the candidate.
$("watch-test").addEventListener("click", () => {
  if (!$("answerer").value) $("answerer").value = "inconsistent";
  updateStartButton();
  $("start-interview").click();
});

$("start-interview").addEventListener("click", async () => {
  collectPlanEdits();
  saveCurrent(); // keeps edits to the questions and opening
  Object.assign(S, {
    transcript: [], coverage: S.plan.focus_areas.map((fa) => ({ focus_area_id: fa.id, evidence: 0, note: "" })),
    currentQuestionId: S.plan.questions[0]?.id, followUpsOnCurrent: 0, asked: new Set([S.plan.questions[0]?.id]),
    active: true, busy: true, report: null, startedAt: Date.now(), turnLog: [], lastCtx: null, evalBusy: false, evalResult: null,
  });
  show("interview");
  renderCoverage();
  renderTranscript();
  startTimer();
  S.sim = $("answerer").value || null;
  S.simPaused = false;
  S.pausedMs = 0;
  S.pausedAt = null;
  bargeIn.enabled = !S.sim && $("barge-in").checked;
  setupSimTile();
  Object.assign(S, { answerPrefix: "", fromBarge: false, falseBarges: 0, stickyWarning: "", threads: [] });
  agents.reset();
  agents.seedMarket(S.marketSeed || []);
  planner.reset();
  pool.reset();
  planner.state.enabled = $("reply-mode").value === "planner";
  pool.state.enabled = $("reply-mode").value === "pool";
  S.replyMode = $("reply-mode").value;
  traces.reset({ title: S.plan.title || S.plan.role || "Interview", exchange: () => S.transcript.filter((t) => t.role === "interviewer").length });
  renderThreads();
  renderNotes();
  $("latency").textContent = "";
  warmUp();
  if (!S.sim) await startCamera();
  await startAvatar();
  if (tts !== browserTts) fillers.load(tts === avatarTts ? "pcm_24000" : undefined); // in the background

  const opening = S.plan.opening || `Hi, I'm an AI interviewer. ${S.plan.questions[0].text}`;
  $("caption").textContent = opening;
  setStatus("Speaking");
  // The greeting can't be interrupted: it's short, and the mic picking up the interviewer's
  // own voice (speakers, no headphones) would otherwise cut it off before the first question.
  const turn = (currentTurn = { interrupted: false });
  const greeting = tts.say(opening);
  agents.onInterviewerSpeaking(opening);
  planner.onInterviewerSpeaking(opening);
  pool.onInterviewerSpeaking();
  pool.begin();
  await greeting;
  currentTurn = null;
  if (!S.active) return;
  if (turn.interrupted) {
    const spoken = tts.spokenText();
    addTurn("interviewer", spoken ? `${spoken} …` : "(started to greet the candidate)", "opening", true);
    $("caption").textContent = spoken ? `${spoken} …` : "";
    S.fromBarge = true;
    return startListening(turn.preroll);
  }
  addTurn("interviewer", opening, "opening");
  startListening();
});

async function submitAnswer(text) {
  if (S.answerPrefix) { text = `${S.answerPrefix} ${text}`; S.answerPrefix = ""; }
  addTurn("candidate", text);
  $("live-text").textContent = "";
  await runInterviewerTurn();
}

// The candidate interrupted. Record only what the interviewer actually said, then listen.
function handleInterruption(turn, final) {
  clearTimeout(S.fillerTimer);
  const spoken = tts.spokenText();
  traces.update(turn.traceId, { status: "cut off", why: spoken ? `the candidate cut in after: "${spoken.slice(0, 120)}"` : "the candidate cut in before it said anything" });
  if (!spoken) {
    // Interrupted before saying anything: the candidate wasn't finished. Treat what comes
    // next as the rest of the same answer.
    const last = S.transcript.at(-1);
    if (last?.role === "candidate") {
      S.transcript.pop();
      S.answerPrefix = last.text;
      renderTranscript();
    }
    $("caption").textContent = "";
    S.fromBarge = true;
    return startListening(turn.preroll);
  }
  const decision = final?.decision || "follow_up";
  // Only move the interview forward if most of the reply was heard.
  if (final && spoken.length >= 0.7 * final.say.length) applyTurnState(final);
  else agents.onInterviewerTurn([]);
  addTurn("interviewer", `${spoken} …`, decision, true);
  $("caption").textContent = spoken + " …";
  // If it turns out nothing was said (echo of the interviewer's own voice), finish this line.
  S.resume = final?.say ? { final, spoken, applied: spoken.length >= 0.7 * final.say.length } : null;
  S.fromBarge = true;
  startListening(turn.preroll);
}

// Finish a line that was cut off by a false interruption: say the rest of it, no new reply.
async function resumeSpeech({ final, spoken, applied }) {
  const words = (t) => t.trim().split(/\s+/).filter(Boolean);
  const rest = words(final.say).slice(words(spoken).length).join(" ");
  const last = S.transcript.at(-1);
  if (last?.role === "interviewer" && last.interrupted) { S.transcript.pop(); renderTranscript(); }
  if (!applied) applyTurnState(final);
  clearTimeout(S.fillerTimer);
  setOrb("speaking");
  setStatus("Speaking");
  $("caption").textContent = final.say;
  const turn = (currentTurn = { interrupted: false });
  bargeIn.arm(onBargeIn);
  if (rest) await tts.say(rest);
  currentTurn = null;
  if (!S.active) return;
  if (turn.interrupted) {
    const heard = `${spoken} ${tts.spokenText()}`.trim();
    addTurn("interviewer", `${heard} …`, final.decision, true);
    S.fromBarge = true;
    return startListening(turn.preroll);
  }
  addTurn("interviewer", final.say, final.decision, false, final.used?.length ? { used: final.used } : {});
  if (final.decision === "wrap_up") return endInterview();
  startListening();
}

function applyTurnState(final) {
  // A planned move that uses a note counts as using it, even if the interviewer didn't list it.
  if (final.planned && final.followed_plan && final.move?.uses && !(final.used || []).includes(final.move.uses)) final.used = [...(final.used || []), final.move.uses];
  planner.onTurn(final);
  pool.onTurn(final, S.transcript.slice());
  agents.onInterviewerTurn(final.used || []);
  if (final.decision === "follow_up") {
    S.followUpsOnCurrent++;
  } else if (final.decision === "next_question") {
    if (final.question_id) { S.currentQuestionId = final.question_id; S.asked.add(final.question_id); }
    S.followUpsOnCurrent = 0;
  }
  renderCoverage();
}

// Streams one interviewer reply from /api/turn into the TTS queue. Returns the final decision.
// turn.live = false while it's a speculative reply (prepared, not yet shown or played).
async function requestTurn(transcript, turn) {
  // The planned move (reply planner), if it's on and ready; otherwise the interviewer decides.
  const snap = pool.state.enabled ? await pool.snapshot(transcript).catch(() => null) : null;
  const move = pool.state.enabled ? null : await planner.moveFor(transcript).catch(() => null);
  if (turn.cancelled || turn.interrupted) return null;
  const briefing = agents.briefing();
  const director = agents.director();
  // What the interviewer was given for this turn, kept for the eval.
  S.lastCtx = {
    move: move ? { kind: move.kind, intent: move.intent, why: move.why, uses: move.uses || "", source: move.source || "", lean: move.lean || "" } : null,
    noPlan: (planner.state.enabled && !move) || (pool.state.enabled && !snap) ? (pool.state.enabled ? "no questions in the pool: the interviewer decided on its own (the single-prompt way)" : "no move was ready in time: the interviewer decided on its own (the single-prompt way)") : "",
    ...(snap ? { pool: snap.pool, understanding: snap.understanding, fresh: snap.fresh } : {}),
    director: director?.note || "",
    offered: [
      ...briefing.tensions.map((t) => ({ id: t.id, text: `tension: ${t.suggested_line}` })),
      ...briefing.callbacks.map((c) => ({ id: c.id, text: `callback: ${c.detail}. ${c.link}` })),
      ...briefing.market.map((m) => ({ id: m.id, text: `market insight: ${m.insight}` })),
    ],
  };
  const tid = (turn.traceId = traces.start("interviewer", {
    phase: turn.live ? "after the answer" : "prepared early, at a pause (speculative)",
    given: S.lastCtx,
  }));
  const t0 = performance.now();
  let call = null;
  const r = await api("/api/turn", {
    method: "POST",
    signal: turn.controller.signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      plan: S.plan,
      transcript,
      coverage: S.coverage,
      threads: S.threads,
      briefing,
      director,
      move,
      ...(snap ? { pool: snap.pool, understanding: snap.understanding } : {}),
      trace: true,
      turnModel: $("turn-model").value,
      meta: {
        elapsedMin: elapsedMin(),
        durationMin: S.durationMin,
        currentQuestionId: S.currentQuestionId,
        followUpsOnCurrent: S.followUpsOnCurrent,
        maxFollowUps: S.maxFollowUps,
        askedQuestionIds: [...S.asked],
      },
    }),
  });
  if (!r.ok || !r.body) throw new Error(`Server error ${r.status}`);
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buf = "", final = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      if (turn.interrupted || turn.cancelled) return null;
      const event = block.match(/^event: (.*)$/m)?.[1];
      const data = JSON.parse(block.match(/^data: (.*)$/m)?.[1] || "{}");
      if (event === "say") {
        turn.say += data.text;
        if (turn.live) showSay(data.text);
        tts.feed(data.text);
      } else if (event === "final") {
        final = data;
        if (move) final.move = move;
        if (data.picked && S.lastCtx) S.lastCtx.picked = data.picked;
        traces.update(tid, { result: data, ms: Math.round(performance.now() - t0), status: turn.live ? "speaking" : "prepared" });
      } else if (event === "trace_in") {
        call = data;
        traces.update(tid, { calls: [call] });
      } else if (event === "trace_out") {
        if (call) Object.assign(call, data);
        traces.update(tid, { calls: call ? [call] : [] });
      } else if (event === "error") {
        traces.update(tid, { status: "error", error: data.error });
        throw new Error(data.error);
      }
    }
  }
  if (!turn.interrupted && !turn.cancelled) tts.end();
  return final;
}

function showSay(text) {
  if (!S.active) return;
  clearTimeout(S.fillerTimer);
  setStatus("Speaking");
  $("caption").textContent += text;
}

function newTurn(live) {
  return { interrupted: false, cancelled: false, live, say: "", controller: new AbortController(), engine: tts };
}

// Hosted functions start cold after a while idle. Touch the ones a live turn uses so the
// first real reply doesn't pay for the cold start (a GET is rejected right away, cheaply).
function warmUp() {
  for (const p of ["/api/turn", "/api/tts", "/api/stt-token"]) api(p, { method: "HEAD" }).catch(() => {});
}

// Counters for tuning (visible in the console as window.__interviewStats).
const stats = (window.__interviewStats = { pauses: 0, resumes: 0, prepared: 0, used: 0, discarded: 0 });

// ---------- speculative replies
// At the first short pause in a finished-sounding answer, start writing and voicing the reply
// (held back, not played). If the candidate keeps talking it's thrown away; if they're done,
// it plays the moment the answer ends, so the interviewer responds almost immediately.

const norm = (t) => (t || "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
function sameAnswer(a, b) {
  const x = norm(a).split(" "), y = norm(b).split(" ");
  if (Math.abs(x.length - y.length) > 1) return false;
  // The last word must match exactly: a reply prepared from "rewrote the D" must not be
  // used for "rewrote the decoder" (it would answer a cut-off word).
  if (x.at(-1) !== y.at(-1)) return false;
  let diff = 0;
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) diff++;
  return diff <= Math.max(1, Math.floor(x.length / 12)); // tolerate small recognition corrections
}

function startSpeculation(text) {
  if (!S.active || !S.plan) return;
  if (S.spec && sameAnswer(S.spec.text, text)) return;
  cancelSpeculation();
  const full = S.answerPrefix ? `${S.answerPrefix} ${text}` : text;
  tts.begin();
  tts.hold();
  const turn = newTurn(false);
  turn.text = text;
  turn.promise = requestTurn([...S.transcript, { role: "candidate", text: full }], turn);
  turn.promise.catch(() => {});
  S.spec = turn;
  stats.prepared++;
}

function cancelSpeculation() {
  const turn = S.spec;
  if (!turn) return;
  S.spec = null;
  turn.cancelled = true;
  turn.controller.abort();
  turn.engine.cancel();
  stats.discarded++;
  traces.update(turn.traceId, { status: "discarded", why: "the candidate kept talking, so this early reply was thrown away" });
}

async function runInterviewerTurn(adopted = null) {
  $("retry-turn").hidden = true;
  $("interview-error").textContent = "";
  $("voice-warning").textContent = S.stickyWarning || "";
  $("caption").textContent = "";

  let turn;
  if (adopted && adopted.engine === tts) {
    // The speculative reply was for exactly this answer: show what's written so far and play it.
    turn = adopted;
    turn.live = true;
    stats.used++;
    traces.update(turn.traceId, { status: "speaking", why: "prepared at a pause and played the moment the answer ended" });
    if (turn.say) showSay(turn.say);
    else { setOrb("thinking"); setStatus("Thinking…"); }
    tts.release();
  } else {
    if (adopted) {
      adopted.cancelled = true; adopted.controller.abort(); adopted.engine.cancel();
      traces.update(adopted.traceId, { status: "discarded", why: "the voice changed before it played" });
    }
    setOrb("thinking");
    setStatus("Thinking…");
    tts.begin();
    turn = newTurn(true);
    turn.promise = requestTurn(S.transcript, turn);
  }
  currentTurn = turn;
  bargeIn.arm(onBargeIn);

  let final = null;
  try {
    final = await turn.promise;
    if (turn.interrupted) { currentTurn = null; return handleInterruption(turn, final); }
    if (!final || !final.say) throw new Error("The interviewer returned an empty reply.");
  } catch (e) {
    if (turn.interrupted) { currentTurn = null; return handleInterruption(turn, final); }
    clearTimeout(S.fillerTimer);
    currentTurn = null;
    bargeIn.disarm();
    tts.cancel();
    setOrb("");
    setStatus("Error");
    $("interview-error").textContent = `${e.message}. Press Retry to try again.`;
    $("retry-turn").hidden = false;
    return;
  }

  agents.onInterviewerSpeaking(final.say); // web search + director while the reply plays
  planner.onInterviewerSpeaking(final.say); // options for whatever they answer
  pool.onInterviewerSpeaking();
  await tts.finished();
  currentTurn = null;
  if (!S.active) return;
  if (turn.interrupted) return handleInterruption(turn, final);

  traces.update(turn.traceId, { status: "spoken" });
  // Update interview state from the model's decision.
  applyTurnState(final);
  addTurn("interviewer", final.say, final.decision, false, final.used?.length ? { used: final.used } : {});
  if (final.decision === "wrap_up") return endInterview();
  startListening();
}

$("retry-turn").addEventListener("click", () => {
  $("retry-turn").hidden = true;
  if (S.sim && S.transcript.at(-1)?.role === "interviewer") return simulatedAnswer();
  runInterviewerTurn();
});
$("end-interview").addEventListener("click", () => {
  if (S.transcript.filter((t) => t.role === "candidate").length === 0 && !confirm("No answers recorded yet. End anyway?")) return;
  endInterview();
});

function addTurn(role, text, decision, interrupted = false, extra = {}) {
  S.transcript.push({ role, text, decision, ...(interrupted ? { interrupted: true } : {}), ...extra, atMin: Number(elapsedMin().toFixed(2)) });
  if (role === "interviewer" && decision !== "opening" && S.lastCtx) S.turnLog?.push({ index: S.transcript.length - 1, ...S.lastCtx });
  renderTranscript();
  traces.transcript(S.transcript);
  if (role === "candidate") agents.onAnswer();
}

function renderTranscript() {
  const labels = { follow_up: "follow-up", next_question: "new question", answer_candidate: "clarification", wrap_up: "wrap-up", opening: "opening" };
  $("transcript").innerHTML = S.transcript.map((t) => `
    <div class="t ${t.role}">
      <div class="who">${t.role}${t.decision ? `<span class="badge">${labels[t.decision] || t.decision}</span>` : ""}${t.interrupted ? `<span class="badge">cut off</span>` : ""}${(t.used || []).map((u) => `<span class="badge">${{ t: "raised a tension", m: "shared a market insight", c: "callback" }[u[0]] || u}</span>`).join("")}</div>
      <div>${t.silence ? `<span class="muted">(silent for ${t.silentSec}s)</span>` : esc(t.text)}</div>
    </div>`).join("");
  $("transcript").scrollTop = $("transcript").scrollHeight;
}

function renderThreads() {
  $("threads").innerHTML = S.threads.length
    ? `<h3>Threads to come back to</h3><ul class="threads">${S.threads.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`
    : "";
}

// The background agents' live output, for whoever is watching the interview.
function renderNotes() {
  const B = agents.state;
  const status = (r) => r.running ? `<span class="muted busy">working…</span>`
    : r.error ? `<span class="muted error">${esc(r.error.slice(0, 80))}</span>`
    : `<span class="muted">${r.n ? `${r.n} run${r.n > 1 ? "s" : ""} · last ${(r.ms / 1000).toFixed(1)}s` : "waiting"}</span>`;
  const offered = (x) => B.offered.tensions.includes(x) || B.offered.callbacks.includes(x) || B.offered.market.includes(x);
  const tag = (x) => offered(x) ? `<span class="tag on">offered to interviewer</span>` : `<span class="tag">waiting for a good moment</span>`;
  const memory = [
    ...B.tensions.map((t) => `<div class="item">${tag(t)}<b>Tension</b> “${esc(t.earlier)}” → “${esc(t.now)}”<small>Suggested: ${esc(t.suggested_line)}</small></div>`),
    ...B.raisedItems.map((t) => `<div class="item"><span class="tag done">raised ✓</span>“${esc(t.earlier)}” → “${esc(t.now)}”</div>`),
    ...B.callbacks.map((c) => `<div class="item">${tag(c)}<b>Callback</b> ${esc(c.detail)}<small>${esc(c.link)}</small></div>`),
    ...B.usedCallbacks.slice(-3).map((c) => `<div class="item"><span class="tag done">used ✓</span>${esc(c.detail)}</div>`),
    B.claims.length ? `<div class="item"><b>Claims logged: ${B.claims.length}</b>${B.claims.slice(-4).map((c) => `<small>• ${esc(c.text)}</small>`).join("")}</div>` : "",
  ].join("") || `<div class="empty">Listening for claims and contradictions…</div>`;
  const market = B.exa === false
    ? `<div class="empty">Off: this deployment (${esc(location.host)}) has no EXA_API_KEY. Set it in Vercel for this environment and redeploy.</div>`
    : [
      B.lastQuery ? `<div class="item"><small>Last search: “${esc(B.lastQuery)}”${B.marketFound === 0 ? " · nothing usable found" : ""}</small></div>` : "",
      S.briefing ? `<details class="item"><summary><small>Company &amp; industry briefing (given to the market questions)</small></summary><small style="white-space:pre-wrap">${esc(S.briefing)}</small></details>` : "",
      ...B.market.filter((m) => !m.used).map((m) => `<div class="item">${m.seed ? `<span class="tag">from the profile · ${esc(m.about || "")}</span>` : tag(m)}${esc(m.insight)}<small>${m.lead_in ? `Lead-in: ${esc(m.lead_in)} · ` : ""}<a href="${esc(m.source.url)}" target="_blank" rel="noopener">${esc(m.source.title || "source")}</a></small></div>`),
      ...B.shared.map((m) => `<div class="item"><span class="tag done">shared ✓</span>${esc(m.insight)}<small><a href="${esc(m.source.url)}" target="_blank" rel="noopener">${esc(m.source.title || "source")}</a></small></div>`),
    ].join("") || `<div class="empty">Searches while the interviewer talks. Insights can be shared after 2 answers, when the director thinks the moment fits.</div>`;
  const comfort = { at_ease: "at ease", steady: "steady", strained: "under strain" }[B.director.comfort];
  const director = B.director.note
    ? `<div class="item">${comfort ? `<span class="tag${B.director.comfort === "strained" ? " warn" : ""}">candidate ${comfort}</span>` : ""}${esc(B.director.note)}${B.director.candidate ? `<small>Read of the candidate: ${esc(B.director.candidate)}</small>` : ""}</div>`
    : `<div class="empty">Forms a read of the room while the candidate talks and while the interviewer speaks.</div>`;
  const levels = S.coverage.filter((c) => c.level).length;
  const P = planner.state;
  const plannerCard = !P.enabled ? "" : `<div class="agent"><div class="agent-head"><b>Next move</b><span class="muted">${P.running ? "planning…" : P.choice ? "chosen" : P.options.length ? "options ready" : "waiting"}</span></div>${
    P.balance ? `<div class="item"><span class="tag${P.balance.lean === "evidence" ? " on" : ""}">lean ${esc(P.balance.lean)}</span>${P.balance.must ? `<b>must ${esc(P.balance.must)}</b> ` : ""}<small>${esc(P.balance.why)}</small></div>` : ""}${
    P.options.length ? P.options.map((o, i) => `<div class="item">${P.choice?.pick === i ? `<span class="tag on">chosen</span>` : ""}<b>${esc(o.kind.replace("_", " "))}</b> ${esc(o.intent)}${P.choice?.pick === i && P.choice.why ? `<small>${esc(P.choice.why)}</small>` : ""}</div>`).join("")
    : `<div class="empty">Plans the next move while the candidate talks: reads the answer, lists options, chooses one.</div>`}</div>`;
  const Q = pool.state;
  const SRC = { director: "Mood", memory: "Memory", profile: "Profile", market: "Industry insights", plan: "Scorer" };
  const poolCard = !Q.enabled ? "" : `<div class="agent"><div class="agent-head"><b>Question pool</b><span class="muted">${Q.running.size ? "suggesting…" : `${pool.sources.reduce((n, s) => n + Q.questions[s].length, 0)} questions`}</span></div>${
    Q.lastPick ? `<div class="item"><span class="tag on">last pick</span><b>${esc(Q.lastPick.from)} · ${esc(Q.lastPick.tag)}</b> ${esc(Q.lastPick.question)}${Q.lastPick.why ? `<small>${esc(Q.lastPick.why)}</small>` : ""}</div>` : ""}${
    pool.sources.map((s) => `<div class="item"><b>${SRC[s]}</b> <span class="muted small">${Q.running.has(s) ? "suggesting…" : Q.fresh.has(s) ? "for this answer" : Q.questions[s].length ? "from the last answer" : "no questions yet"}</span>${Q.questions[s].map((q) => `<small>· <i>${esc(q.tag)}</i> ${esc(q.q)}</small>`).join("")}</div>`).join("")}${
    Q.understanding ? `<details class="item"><summary><b>Live understanding</b> <span class="muted small">(from the conversation so far)</span></summary><small style="white-space:pre-wrap">${esc(Q.understanding)}</small></details>` : ""}</div>`;
  $("notes").innerHTML = `<h3>Listening agents</h3>${poolCard}${plannerCard}
    <div class="agent"><div class="agent-head"><b>Mood</b> <span class="muted small">(how they're doing)</span>${status(B.runs.director)}</div>${director}</div>
    <div class="agent"><div class="agent-head"><b>Memory</b>${status(B.runs.memory)}</div>${memory}</div>
    <div class="agent"><div class="agent-head"><b>Scorer</b>${status(B.runs.score)}</div><div class="empty">Updates the coverage bars above after each answer${levels ? ` · provisional levels for ${levels} area${levels > 1 ? "s" : ""}` : ""}.</div></div>
    <div class="agent"><div class="agent-head"><b>Industry insights</b>${status(B.runs.market)}</div>${market}</div>`;
}

// ---------- test candidate
// An LLM plays the candidate from the profile and speaks in a second voice, so a whole
// interview can be watched without a microphone.

function candidateTts() {
  return voiceEngine === "elevenlabs" && elevenUsable ? elevenTts : browserTts;
}

function setupSimTile() {
  $("sim-face").hidden = !S.sim;
  $("camera").hidden = Boolean(S.sim);
  $("sim-pause").hidden = !S.sim;
  $("type-form").hidden = Boolean(S.sim);
  $("done-answer").hidden = Boolean(S.sim);
  $("mic-level").hidden = Boolean(S.sim);
  $("sim-pause").textContent = "⏸ Pause test candidate";
  $("cand-label").textContent = S.sim ? "Test candidate" : "Candidate";
  $("sim-persona").textContent = S.sim ? $("answerer").selectedOptions[0].text.replace(/^Test candidate · /, "") : "";
  // A second voice, different from the interviewer's.
  const interviewer = hooks.voice();
  if (voiceEngine === "elevenlabs" && elevenUsable) {
    S.candidateVoice = config.candidateVoiceId || interviewer;
  } else {
    S.candidateVoice = (browserVoices().find((v) => v.id !== interviewer) || {}).id || interviewer;
  }
}

// Pause stops the interview where it is: the voice that's playing freezes mid-word (an
// avatar finishes the sentence it's already saying), no new sentence starts, the test
// candidate doesn't start its next answer, and the interview clock stops.
function pauseInterview() {
  if (S.simPaused) return;
  S.simPaused = true;
  S.pausedAt = Date.now();
  for (const engine of new Set([tts, candidateTts()])) engine.pause?.();
  pauseAudio();
  statusBeforePause = $("status").textContent;
  setStatus("Paused");
  $("sim-pause").textContent = "▶ Resume test candidate";
}
function resumeInterview() {
  if (!S.simPaused) return;
  S.pausedMs = (S.pausedMs || 0) + (Date.now() - S.pausedAt);
  S.pausedAt = null;
  S.simPaused = false;
  resumeAudio();
  for (const engine of new Set([tts, candidateTts()])) engine.resume?.();
  if (statusBeforePause) setStatus(statusBeforePause);
  $("sim-pause").textContent = "⏸ Pause test candidate";
}
$("sim-pause").addEventListener("click", () => (S.simPaused ? resumeInterview() : pauseInterview()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const untilResumed = async () => { while (S.simPaused && S.active) await sleep(200); };
// A wait that doesn't count time spent paused.
async function pausableSleep(ms) {
  let left = ms;
  while (left > 0 && S.active) { const step = Math.min(200, left); await sleep(step); if (!S.simPaused) left -= step; }
}

async function simulatedAnswer() {
  S.busy = true;
  bargeIn.disarm();
  $("done-answer").disabled = true;
  setOrb("listening");
  if (S.simPaused) setStatus("Paused");
  await untilResumed();
  if (!S.active) return;
  setStatus("Candidate is thinking…");
  let data;
  try {
    const r = await api("/api/candidate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: S.profile, persona: S.sim, transcript: S.transcript, trace: true }),
    });
    data = await r.json();
    const { trace: calls = [], ...result } = data;
    traces.update(traces.start("candidate", { phase: `test candidate (${S.sim})` }), { calls, result, ms: calls[0]?.ms ?? null, status: r.ok ? "done" : "error", error: r.ok ? "" : data.error || "" });
    if (!r.ok) throw new Error(data.error || `error ${r.status}`);
  } catch (e) {
    $("interview-error").textContent = `The test candidate failed (${e.message}). Press Retry.`;
    $("retry-turn").hidden = false;
    setStatus("Error");
    return;
  }
  if (!S.active) return;

  if (data.silent) {
    setStatus("Candidate is silent…");
    $("live-text").innerHTML = `<span class="interim">(the test candidate says nothing)</span>`;
    await pausableSleep(4000);
    if (!S.active) return;
    $("live-text").textContent = "";
    S.turnClock = { start: performance.now() };
    addTurn("candidate", "", null, false, { silence: true, silentSec: 9 });
    return runInterviewerTurn();
  }

  // Speak the answer, revealing the words roughly in step with the voice, and feed them to
  // the memory agent as they come, the way a live transcript would.
  await untilResumed(); // paused while the answer was being written
  if (!S.active) return;
  setStatus("Candidate speaking");
  $("sim-face").classList.add("talking");
  S.speaker = "candidate";
  const words = data.text.split(/\s+/);
  let spokenMs = 0, lastTick = performance.now();
  const ticker = setInterval(() => {
    const now = performance.now();
    if (!S.simPaused) spokenMs += now - lastTick; // the words stop appearing while paused
    lastTick = now;
    const n = Math.min(words.length, Math.ceil((spokenMs / 1000) * 2.7));
    const part = words.slice(0, n).join(" ");
    $("live-text").textContent = part;
    if (n < words.length) { agents.onLiveText(part); planner.onLiveText(part); pool.onLiveText(part); }
  }, 250);
  try { await candidateTts().say(data.text); } catch (e) { console.warn("candidate voice:", e); }
  clearInterval(ticker);
  S.speaker = null;
  $("sim-face").classList.remove("talking");
  if (!S.active) return;
  $("live-text").textContent = "";
  await untilResumed();
  if (!S.active) return;
  S.turnClock = { start: performance.now() };
  addTurn("candidate", data.text);
  runInterviewerTurn();
}

function renderCoverage() {
  const byId = Object.fromEntries(S.coverage.map((c) => [c.focus_area_id, c]));
  $("coverage").innerHTML = S.plan.focus_areas.map((fa) => {
    const c = byId[fa.id] || { evidence: 0, note: "" };
    return `<div class="cov">
      <div class="name"><span>${esc(fa.name)}</span><span class="muted">${c.evidence}/3</span></div>
      <div class="bar"><div class="fill" style="width:${(c.evidence / 3) * 100}%"></div></div>
      ${c.note ? `<div class="note">${c.level ? `level ${c.level}/4 · ` : ""}${esc(c.note)}</div>` : ""}
      ${c.quotes?.[0] ? `<div class="quote">“${esc(c.quotes[0])}”</div>` : ""}
    </div>`;
  }).join("");
}

// ======================================================= report

async function endInterview() {
  if (!S.active) return;
  resumeInterview(); // un-freeze the audio and the voice queues
  S.active = false;
  cancelSpeculation();
  avatar.stop();
  showAvatar(false);
  bargeIn.disarm();
  clearTimeout(S.fillerTimer);
  currentTurn?.controller?.abort();
  currentTurn = null;
  stt.stop();
  tts.cancel();
  if (S.speaker === "candidate") { candidateTts().cancel(); S.speaker = null; }
  clearInterval(timerHandle);
  setOrb("");
  await stopCamera();
  show("report");
  $("report-loading").hidden = false;
  $("report").hidden = true;
  $("report-actions").hidden = true;

  if (!S.transcript.some((t) => t.role === "candidate")) {
    $("report-loading").innerHTML = `<h1>No answers recorded</h1><p class="muted">There's nothing to score.</p>`;
    $("report-actions").hidden = false;
    return;
  }

  try {
    const r = await api("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: S.plan, transcript: S.transcript, profile: S.profile, coverage: S.coverage, notes: agents.notes() }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Report failed");
    S.report = data;
    renderReport();
  } catch (e) {
    $("report-loading").innerHTML = `<h1>Report failed</h1><p class="error">${esc(e.message)}</p><button id="retry-report">Retry</button>`;
    $("retry-report").onclick = () => { S.active = true; endInterview(); };
  }
  $("report-actions").hidden = false;
  if (media.url) { $("dl-video").href = media.url; $("dl-video").hidden = false; }
}

// ---------- eval: graded by another model, and saved to GitHub for test runs (if configured)

function buildRun() {
  const B = agents.state;
  return {
    meta: {
      startedAt: new Date(S.startedAt).toISOString(), durationMin: S.durationMin, elapsedMin: Number(elapsedMin().toFixed(1)),
      candidate: S.plan.candidate_name || "", persona: S.sim || null, host: location.host, maxFollowUps: S.maxFollowUps,
      turnModel: $("turn-model").value,
    },
    plan: S.plan,
    transcript: S.transcript,
    turnLog: S.turnLog,
    coverage: S.coverage,
    agents: {
      directorRead: B.director?.candidate || "", directorHistory: B.directorHistory,
      tensionsRaised: B.raisedItems.map((t) => ({ earlier: t.earlier, now: t.now })), tensionsOpen: B.tensions.map((t) => ({ earlier: t.earlier, now: t.now })),
      callbacksUsed: B.usedCallbacks.map((c) => c.detail), claims: B.claims.map((c) => c.text), threads: S.threads,
      marketQueries: B.queries || [], marketShared: B.shared.map(({ insight, source }) => ({ insight, source })),
      marketUnshared: B.market.map(({ insight, source }) => ({ insight, source })),
      runs: B.runs,
    },
  };
}

// Runs when "Run eval" is clicked after an interview: opens the eval page and fills it in.
async function runEval() {
  show("eval");
  $("eval-actions").hidden = false;
  if (S.evalBusy) return;
  S.evalBusy = true;
  $("run-eval").disabled = true;
  $("eval-rerun").disabled = true;
  const t0 = performance.now();
  $("eval-page").innerHTML = `<div class="card"><h1 class="serif">Evaluating the interview…</h1>
    <p class="muted">A different model (not the interviewer) is reviewing every turn against the rubric, alongside rule-based checks. This takes 10–40 seconds.</p><div class="spinner"></div></div>`;
  try {
    const r = await api("/api/eval", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ run: buildRun() }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || `error ${r.status}`);
    data.secs = Math.round((performance.now() - t0) / 1000);
    renderEval(data);
  } catch (e) {
    $("eval-page").innerHTML = `<div class="card"><h1 class="serif">Eval failed</h1><p class="error">${esc(e.message)}</p></div>`;
  } finally {
    S.evalBusy = false;
    $("run-eval").disabled = false;
    $("eval-rerun").disabled = false;
  }
}
$("run-eval").addEventListener("click", runEval);
$("eval-rerun").addEventListener("click", runEval);
$("eval-back").addEventListener("click", () => show("report"));
$("copy-run-eval").addEventListener("click", (e) => copyRun(e.currentTarget));

// The whole run as readable text, to paste into a conversation with Claude for review.
function runAsText() {
  const run = buildRun();
  const A = run.agents;
  const log = new Map(run.turnLog.map((x) => [x.index, x]));
  const one = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const ev = S.evalResult;
  const lines = [
    `# AI interviewer run · ${run.meta.candidate || "candidate"} · ${run.meta.persona ? `test candidate: ${run.meta.persona}` : "real candidate"}`,
    `${run.meta.startedAt} · ${run.meta.elapsedMin} of ${run.meta.durationMin} min · ${run.meta.host} · interviewer model ${run.meta.turnModel}${S.active ? " · STILL IN PROGRESS" : ""}`,
    "",
    "## Transcript (with what the interviewer was given each turn)",
  ];
  let n = 0;
  run.transcript.forEach((t, i) => {
    const at = t.atMin != null ? `[${t.atMin.toFixed(1)}m] ` : "";
    if (t.role === "interviewer") {
      const ctx = log.get(i);
      if (ctx) {
        if (ctx.pool && ctx.picked) lines.push(`  > picked ${ctx.picked.id} (${ctx.picked.from} · ${ctx.picked.tag}) of ${ctx.pool.length} questions${ctx.picked.why ? ` (why: ${one(ctx.picked.why)})` : ""}`);
        if (ctx.move) lines.push(`  > planned move: ${ctx.move.kind}: ${one(ctx.move.intent)}${ctx.move.why ? ` (why: ${one(ctx.move.why)})` : ""}${ctx.move.source ? ` [${ctx.move.source}]` : ""}`); else if (ctx.noPlan) lines.push(`  > no planned move (decided alone)`);
        lines.push(`  > director: ${one(ctx.director) || "(none)"}`);
        for (const o of ctx.offered) lines.push(`  > offered ${o.id}: ${one(o.text)}`);
      }
      const tags = [t.decision, t.interrupted && "cut off", t.used?.length && `used ${t.used.join(",")}`].filter(Boolean).join(", ");
      lines.push(`${at}INTERVIEWER${t.decision === "opening" ? "" : ` #${++n}`} (${tags}): ${one(t.text)}`);
    } else {
      lines.push(`${at}CANDIDATE: ${t.silence ? `[silent ${t.silentSec || "?"}s]` : one(t.text)}`);
    }
  });
  lines.push("", "## Agents",
    `Director, final read: ${one(A.directorRead) || "(none)"}`,
    `Memory, tensions raised: ${A.tensionsRaised.map((x) => `"${one(x.earlier)}" vs "${one(x.now)}"`).join("; ") || "none"}`,
    `Memory, tensions noticed but not raised: ${A.tensionsOpen.map((x) => `"${one(x.earlier)}" vs "${one(x.now)}"`).join("; ") || "none"}`,
    `Memory, callbacks used: ${A.callbacksUsed.map(one).join("; ") || "none"}`,
    `Memory, open threads: ${A.threads.map(one).join("; ") || "none"}`,
    `Memory, claims (${A.claims.length}): ${A.claims.slice(-12).map(one).join(" | ")}`,
    `Market, searches: ${A.marketQueries.join(" | ") || "none"}`,
    `Market, shared: ${A.marketShared.map((m) => one(m.insight)).join(" | ") || "none"}`,
    `Market, found but not shared: ${A.marketUnshared.map((m) => one(m.insight)).join(" | ") || "none"}`,
    `Scorer, coverage: ${run.coverage.map((c) => `${(S.plan.focus_areas.find((f) => f.id === c.focus_area_id) || {}).name || c.focus_area_id} ${c.evidence}/3${c.level ? ` level ${c.level}` : ""}`).join("; ")}`,
    `Agent runs: ${Object.entries(A.runs).map(([k, r]) => `${k} ${r.n}×, last ${(r.ms / 1000).toFixed(1)}s${r.error ? ` (error: ${r.error})` : ""}`).join("; ")}`,
  );
  if (ev) {
    lines.push("", `## Eval (by ${ev.evalModel}): ${ev.score?.total ?? "?"}/100`,
      ...(ev.score?.areas || []).map((a) => `- ${a.name}: ${a.points}/${a.max} (${a.why})`),
      ...(ev.score?.penalties || []).map((p) => `- penalty: ${p.name} ${p.count}× −${p.each}`),
      JSON.stringify(ev.stats), one(ev.eval.interview?.summary),
      ...(ev.eval.top_issues || []).map((x) => `- ${one(x.title)} (turns ${(x.turns || []).join(", ")}): ${one(x.evidence)} Fix: ${one(x.fix)}`),
      ...["director", "memory", "market", "scorer"].filter((k) => ev.eval.agents?.[k]).map((k) => `- ${k} ${ev.eval.agents[k].score}/5: ${one(ev.eval.agents[k].note)}`));
  }
  return lines.join("\n");
}

async function copyRun(btn) {
  const text = runAsText();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard blocked (e.g. not focused): fall back to a download.
    download("interview-run.txt", text, "text/plain");
  }
  const old = btn.textContent;
  btn.textContent = "Copied ✓";
  setTimeout(() => { btn.textContent = old; }, 1800);
}
$("copy-run").addEventListener("click", (e) => copyRun(e.currentTarget));
$("copy-run-live").addEventListener("click", (e) => copyRun(e.currentTarget));

function renderEval({ eval: ev, stats, score, saved, saveError, evalModel, secs }) {
  S.evalResult = { eval: ev, stats, score, evalModel };
  const ag = ev.agents || {};
  const pct = (a) => Math.round((100 * a.points) / a.max);
  const band = (p) => (p >= 85 ? "good" : p >= 70 ? "ok" : "low");
  const interviewerTurns = S.transcript.filter((t) => t.role === "interviewer" && t.decision !== "opening");
  const yesno = (v, bad) => (v === bad ? `<span class="flag">${bad ? "yes" : "no"}</span>` : `<span class="muted">${v ? "yes" : "no"}</span>`);
  const list = (xs) => (xs || []).filter((x) => String(x).trim()).map((x) => `<li>${esc(x)}</li>`).join("");
  const agentCard = (k, label, extra) => ag[k] ? `<div class="agent-eval"><div class="row between" style="margin:0"><b>${label}</b><span class="pill ${band((ag[k].score || 0) * 20)}">${ag[k].score ?? "–"}/5</span></div><p>${esc(ag[k].note || "")}</p>${extra || ""}</div>` : "";
  $("eval-page").innerHTML = `
    <div class="card eval-hero">
      <div>
        <div class="muted small">Interview eval · rubric ${esc(score.rubric)}</div>
        <h1 class="serif" style="margin:4px 0 8px">${esc(S.plan.candidate_name || "Interview")}${S.sim ? ` <span class="muted small">test candidate: ${esc(S.sim)}</span>` : ""}</h1>
        <p class="lead" style="margin:0">${esc(ev.interview?.summary || "")}</p>
        <p class="muted small">Judged by ${esc(evalModel)} plus rule-based checks${secs ? ` · ${secs}s` : ""}${saved ? ` · <a href="${esc(saved)}" target="_blank" rel="noopener">saved to GitHub</a>` : saveError ? ` · <span class="error">not saved: ${esc(saveError)}</span>` : ""}</p>
      </div>
      <div class="big-score ${band(score.total)}"><b>${score.total}</b><span>/ 100</span></div>
    </div>

    <div class="card">
      <h2 style="margin-top:0">Score breakdown</h2>
      ${score.areas.map((a) => `<div class="area">
        <div class="row between" style="margin:0"><span>${esc(a.name)}</span><span class="mono">${a.points} / ${a.max}</span></div>
        <div class="bar"><i class="${band(pct(a))}" style="width:${pct(a)}%"></i></div>
        <div class="muted small">${esc(a.why)}</div></div>`).join("")}
      ${score.penalties.length ? `<h3>Penalties</h3><ul>${score.penalties.map((p) => `<li>${esc(p.name)}: ${p.count} × −${p.each} = <b>−${p.count * p.each}</b></li>`).join("")}</ul>` : `<p class="muted small">No penalties.</p>`}
      <h3>Rule-based checks</h3>
      <div class="stats">
        <div class="stat"><b>${stats.rule_two_part_pct ?? "–"}%</b><span>two-part asks</span></div>
        <div class="stat"><b>${stats.rule_praise_turns ?? "–"}</b><span>turns opening with praise</span></div>
        <div class="stat"><b>${stats.rule_system_mentions ?? "–"}</b><span>mentions of the system</span></div>
        <div class="stat"><b>${stats.pushed_after_hedge ?? "–"}</b><span>pushed after a hedge</span></div>
      </div>
    </div>

    <div class="card two-col">
      <div><h2 style="margin-top:0">Top issues</h2>
        <ol>${(ev.top_issues || []).map((x) => `<li><b>${esc(x.title)}</b> <span class="muted small">turns ${esc((x.turns || []).join(", "))}</span><br>${esc(x.evidence)}<br><span class="fix">Fix: ${esc(x.fix)}</span></li>`).join("") || "<li class='muted'>None</li>"}</ol></div>
      <div><h2 style="margin-top:0">Best moments</h2>
        <ul>${(ev.best_moments || []).map((x) => `<li><span class="muted small">turns ${esc((x.turns || []).join(", "))}</span> ${esc(x.why)}</li>`).join("") || "<li class='muted'>None</li>"}</ul></div>
    </div>

    <div class="card">
      <h2 style="margin-top:0">Agents</h2>
      <div class="agent-grid">
        ${agentCard("director", "Mood", ag.director?.bad_advice?.filter((x) => String(x).trim()).length ? `<div class="muted small">Bad advice:</div><ul>${list(ag.director.bad_advice)}</ul>` : "")}
        ${agentCard("memory", "Memory", `${ag.memory?.false_tensions?.filter((x) => String(x).trim()).length ? `<div class="muted small">False contradictions:</div><ul>${list(ag.memory.false_tensions)}</ul>` : ""}${ag.memory?.missed_contradictions?.filter((x) => String(x).trim()).length ? `<div class="muted small">Missed contradictions:</div><ul>${list(ag.memory.missed_contradictions)}</ul>` : ""}`)}
        ${agentCard("market", "Industry insights", ag.market?.misused?.filter((x) => String(x).trim()).length ? `<div class="muted small">Misused:</div><ul>${list(ag.market.misused)}</ul>` : "")}
        ${agentCard("scorer", "Scorer", "")}
      </div>
    </div>

    <div class="card">
      <h2 style="margin-top:0">Turn by turn</h2>
      <div class="table-wrap"><table class="turns">
        <thead><tr><th>#</th><th>Interviewer said</th><th>One ask</th><th>Specific</th><th>Easy</th><th>Natural</th><th>Level</th><th>Pushed after hedge</th><th>Neutral</th><th>Note</th></tr></thead>
        <tbody>${(ev.turns || []).map((t) => {
          const said = interviewerTurns[(t.n || 0) - 1];
          return `<tr><td>${t.n}</td><td class="said">${esc(said?.text || "")}<div class="muted small">${esc(said?.decision || "")}</div></td>
            <td>${(stats.rule_two_part_turns || []).includes(t.n) ? `<span class="flag" title="The rule-based check found two asks in this turn">no (rule)</span>${t.one_ask === false ? "" : `<div class="muted small">judge: yes</div>`}` : yesno(t.one_ask, false)}</td><td>${t.specific ?? "–"}</td><td>${t.easy_to_start ?? "–"}</td><td>${t.natural ?? "–"}</td><td>${t.right_level ?? "–"}</td>
            <td>${yesno(t.pushed_after_hedge, true)}</td><td>${yesno(t.neutral, false)}</td><td class="muted small">${esc(t.note || "")}</td></tr>`;
        }).join("")}</tbody>
      </table></div>
    </div>`;
}

function renderReport() {
  const R = S.report;
  const recClass = /yes/.test(R.recommendation) && !/lean/.test(R.recommendation) ? "rec-yes"
    : /^(no|lean_no)$/.test(R.recommendation) ? "rec-no" : "rec-mid";
  const list = (xs) => `<ul>${(xs || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  $("report-loading").hidden = true;
  $("report").hidden = false;
  $("report").innerHTML = `
    <div class="card">
      <h1 class="serif">Interview report${S.plan.candidate_name ? ` — ${esc(S.plan.candidate_name)}` : ""}</h1>
      <div class="rec-badge ${recClass}">${esc((R.recommendation || "").replace(/_/g, " "))}</div>
      <p class="lead">${esc(R.overall_summary || "")}</p>
      <p class="muted">${esc(R.recommendation_rationale || "")}</p>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Focus areas</h2>
      ${(R.focus_areas || []).map((fa) => `
        <div class="fa-report">
          <div class="fa-head">
            <h3>${esc(fa.name)}</h3>
            <div><span class="score">${fa.score ?? "–"}</span><span class="muted">/4 · ${esc(fa.confidence || "")} confidence</span></div>
          </div>
          <p>${esc(fa.assessment || "")}</p>
          ${(fa.evidence || []).map((ev) => `<blockquote>“${esc(ev.quote)}”<span class="interp">${esc(ev.interpretation || "")}</span></blockquote>`).join("")}
        </div>`).join("")}
    </div>
    <div class="card two-col">
      <div><h2 style="margin-top:0">Strengths</h2>${list(R.strengths)}</div>
      <div><h2 style="margin-top:0">Concerns</h2>${list(R.concerns)}</div>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Consistency with the profile</h2>
      <p>${esc(R.profile_consistency || "")}</p>
      <h2>Follow up in the human interview</h2>
      ${list(R.recommended_followups)}
      <p class="disclaimer">AI-generated from the transcript content only. Speech recognition errors are possible. This report supports a human hiring decision; it doesn't make one.</p>
    </div>`;
}

function download(name, text, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
}
$("dl-report").addEventListener("click", () => download("interview-report.json", JSON.stringify({ plan: S.plan, report: S.report, transcript: S.transcript }, null, 2)));
$("dl-transcript").addEventListener("click", () => download("transcript.txt",
  S.transcript.map((t) => `[${t.atMin.toFixed(1)}m] ${t.role.toUpperCase()}: ${t.text}`).join("\n\n"), "text/plain"));
$("new-interview").addEventListener("click", () => location.reload());

// ======================================================= utils

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

loadConfig();
