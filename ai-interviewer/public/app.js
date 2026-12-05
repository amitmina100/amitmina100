// AI Video Interviewer: browser side.
// Voice: ElevenLabs (TTS + Scribe realtime STT) when a key is configured, otherwise
// the browser's Web Speech API. Video: getUserMedia preview + MediaRecorder.

import { api, password, setUnauthorizedHandler } from "./api.js";
import { hooks, audioGraph, elevenTts, elevenStt, browserTts, browserStt, browserVoices } from "./voice.js";

const $ = (id) => document.getElementById(id);

const S = {
  profile: "",
  durationMin: 20,
  maxFollowUps: 2,
  plan: null,
  transcript: [],          // [{role: 'interviewer'|'candidate', text, decision?}]
  coverage: [],            // [{focus_area_id, evidence, note}]
  currentQuestionId: null,
  followUpsOnCurrent: 0,
  asked: new Set(),
  startedAt: 0,
  active: false,
  report: null,
  busy: true,              // true while the interviewer is thinking or speaking
};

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

$("gen-plan").addEventListener("click", async () => {
  const btn = $("gen-plan");
  $("setup-error").textContent = "";
  S.profile = $("profile").value.trim();
  S.durationMin = Number($("duration").value);
  S.maxFollowUps = Number($("max-followups").value);
  if (S.profile.length < 20) return ($("setup-error").textContent = "Please paste a candidate profile first.");

  btn.disabled = true;
  btn.textContent = "Designing interview (~30s)…";
  try {
    const r = await api("/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: S.profile, role: $("role").value.trim(), durationMin: S.durationMin }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Plan generation failed");
    S.plan = data;
    renderPlan();
    show("plan");
  } catch (e) {
    $("setup-error").textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate interview plan →";
  }
});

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
}

function collectPlanEdits() {
  document.querySelectorAll("#plan-questions textarea").forEach((ta) => {
    S.plan.questions[Number(ta.dataset.q)].text = ta.value.trim();
  });
  S.plan.opening = $("plan-opening").value.trim();
}

$("back-setup").addEventListener("click", () => show("setup"));
$("consent").addEventListener("change", () => ($("start-interview").disabled = !$("consent").checked));
$("silence").addEventListener("input", () => ($("silence-label").textContent = `${$("silence").value}s`));

// ======================================================= settings (API keys)

let config = { openrouterConfigured: false, elevenlabsConfigured: false, voiceId: "" };

function renderSettings() {
  if (config.hosted) {
    $("settings").classList.add("hosted");
    $("settings-summary").textContent = `Hosted · OpenRouter ${config.openrouterConfigured ? "✓" : "✗ missing"} · ElevenLabs ${config.elevenlabsConfigured ? "✓" : "– (browser voices)"}`;
    $("settings-note").textContent = "On this deployment the API keys are set in the Vercel project's environment variables (OPENROUTER_API_KEY, ELEVENLABS_API_KEY).";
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
let elevenVoices = [];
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
    if (!elevenVoices.length) elevenVoices = (await (await api("/api/voices")).json()).voices;
    const saved = localStorage.getItem("interviewer.voice") || config.voiceId;
    fillVoices(elevenVoices.map((v) => ({ id: v.voice_id, name: v.name, preferred: v.voice_id === saved })), true);
    checkVoice();
  } else {
    fillVoices(browserVoices(), false);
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
  // Remember the choice in this browser.
  if (voiceEngine === "elevenlabs" && $("voice").value !== "__custom") localStorage.setItem("interviewer.voice", $("voice").value);
});
speechSynthesis.onvoiceschanged = () => { if (voiceEngine === "browser") fillVoices(browserVoices(), false); };

Object.assign(hooks, {
  setOrb: (m) => setOrb(m),
  setStatus: (t) => setStatus(t),
  rate: () => Number($("rate").value),
  voice: () => ($("voice").value === "__custom" ? $("custom-voice").value.trim() : $("voice").value),
  silenceMs: () => Number($("silence").value) * 1000,
  onLive: ({ final, interim, note }) => {
    $("live-text").innerHTML = note
      ? `<span class="interim">${esc(note)}</span>`
      : esc(final) + ` <span class="interim">${esc(interim)}</span>`;
  },
  onLevel: (v) => { $("level-fill").style.width = `${Math.round(v * 100)}%`; },
  onAutoEnd: () => endAnswer(),
  warn: (msg) => {
    if (S.active) $("voice-warning").textContent = voiceFixHint(msg);
    else showVoiceProblem(msg);
  },
});

$("test-voice").addEventListener("click", () => tts.say("Hi, I'm your AI interviewer. This is how I'll sound during the conversation."));
$("skip-speech").addEventListener("click", () => tts.cancel());

// ======================================================= answering

function startListening() {
  S.busy = false;
  setOrb("listening");
  setStatus("Listening…");
  $("done-answer").disabled = false;
  stt.start();
}

// Called when the candidate finishes (pause detected, Space, or the button).
async function endAnswer() {
  if (!S.active || S.busy || !stt.listening) return;
  S.busy = true;
  $("done-answer").disabled = true;
  setOrb("thinking");
  const text = await stt.finish();
  if (!S.active) return;
  if (!text) {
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

// ======================================================= interview loop

function setOrb(mode) { $("orb").className = `orb ${mode || ""}`; }
function setStatus(text) { $("status").textContent = text; }

function elapsedMin() { return (Date.now() - S.startedAt) / 60000; }

let timerHandle = null;
function startTimer() {
  const fmt = (m) => `${Math.floor(m)}:${String(Math.floor((m % 1) * 60)).padStart(2, "0")}`;
  timerHandle = setInterval(() => {
    $("timer").textContent = `${fmt(elapsedMin())} / ${fmt(S.durationMin)}`;
  }, 500);
}

$("start-interview").addEventListener("click", async () => {
  collectPlanEdits();
  Object.assign(S, {
    transcript: [], coverage: S.plan.focus_areas.map((fa) => ({ focus_area_id: fa.id, evidence: 0, note: "" })),
    currentQuestionId: S.plan.questions[0]?.id, followUpsOnCurrent: 0, asked: new Set([S.plan.questions[0]?.id]),
    active: true, busy: true, report: null, startedAt: Date.now(),
  });
  show("interview");
  renderCoverage();
  renderTranscript();
  startTimer();
  await startCamera();

  const opening = S.plan.opening || `Hi, I'm an AI interviewer. ${S.plan.questions[0].text}`;
  addTurn("interviewer", opening, "opening");
  $("caption").textContent = opening;
  setStatus("Speaking");
  await tts.say(opening);
  if (S.active) startListening();
});

async function submitAnswer(text) {
  addTurn("candidate", text);
  $("live-text").textContent = "";
  await runInterviewerTurn();
}

async function runInterviewerTurn() {
  $("retry-turn").hidden = true;
  $("interview-error").textContent = "";
  $("voice-warning").textContent = "";
  setOrb("thinking");
  setStatus("Thinking…");
  $("caption").textContent = "";

  let final = null;
  tts.begin();
  try {
    const r = await api("/api/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan: S.plan,
        transcript: S.transcript,
        coverage: S.coverage,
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

    // Parse the Server-Sent Events stream.
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const event = block.match(/^event: (.*)$/m)?.[1];
        const data = JSON.parse(block.match(/^data: (.*)$/m)?.[1] || "{}");
        if (event === "say") {
          if (!S.active) continue;
          setStatus("Speaking");
          $("caption").textContent += data.text;
          tts.feed(data.text);
        } else if (event === "final") final = data;
        else if (event === "error") throw new Error(data.error);
      }
    }
    if (!final || !final.say) throw new Error("The interviewer returned an empty reply.");
  } catch (e) {
    tts.cancel();
    setOrb("");
    setStatus("Error");
    $("interview-error").textContent = `${e.message}. Press Retry to try again.`;
    $("retry-turn").hidden = false;
    return;
  }
  tts.end();

  // Update interview state from the model's decision.
  if (final.coverage?.length) S.coverage = final.coverage;
  if (final.decision === "follow_up") {
    S.followUpsOnCurrent++;
  } else if (final.decision === "next_question") {
    if (final.question_id) { S.currentQuestionId = final.question_id; S.asked.add(final.question_id); }
    S.followUpsOnCurrent = 0;
  }
  addTurn("interviewer", final.say, final.decision);
  renderCoverage();

  await tts.finished();
  if (!S.active) return;
  if (final.decision === "wrap_up") return endInterview();
  startListening();
}

$("retry-turn").addEventListener("click", () => runInterviewerTurn());
$("end-interview").addEventListener("click", () => {
  if (S.transcript.filter((t) => t.role === "candidate").length === 0 && !confirm("No answers recorded yet. End anyway?")) return;
  endInterview();
});

function addTurn(role, text, decision) {
  S.transcript.push({ role, text, decision, atMin: Number(elapsedMin().toFixed(2)) });
  renderTranscript();
}

function renderTranscript() {
  const labels = { follow_up: "follow-up", next_question: "new question", answer_candidate: "clarification", wrap_up: "wrap-up", opening: "opening" };
  $("transcript").innerHTML = S.transcript.map((t) => `
    <div class="t ${t.role}">
      <div class="who">${t.role}${t.decision ? `<span class="badge">${labels[t.decision] || t.decision}</span>` : ""}</div>
      <div>${esc(t.text)}</div>
    </div>`).join("");
  $("transcript").scrollTop = $("transcript").scrollHeight;
}

function renderCoverage() {
  const byId = Object.fromEntries(S.coverage.map((c) => [c.focus_area_id, c]));
  $("coverage").innerHTML = S.plan.focus_areas.map((fa) => {
    const c = byId[fa.id] || { evidence: 0, note: "" };
    return `<div class="cov">
      <div class="name"><span>${esc(fa.name)}</span><span class="muted">${c.evidence}/3</span></div>
      <div class="bar"><div class="fill" style="width:${(c.evidence / 3) * 100}%"></div></div>
      ${c.note ? `<div class="note">${esc(c.note)}</div>` : ""}
    </div>`;
  }).join("");
}

// ======================================================= report

async function endInterview() {
  if (!S.active) return;
  S.active = false;
  stt.stop();
  tts.cancel();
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
      body: JSON.stringify({ plan: S.plan, transcript: S.transcript, profile: S.profile }),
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
      <h2 style="margin-top:0">Consistency with the Veblen profile</h2>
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
