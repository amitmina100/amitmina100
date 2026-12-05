// AI Video Interviewer: browser side.
// Voice: Web Speech API (speechSynthesis for the interviewer, SpeechRecognition
// for the candidate). Video: getUserMedia preview + MediaRecorder.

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
    const r = await fetch("/api/plan", {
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

// ======================================================= text-to-speech

const tts = {
  voice: null,
  buffer: "",          // streamed text not yet spoken
  pending: 0,          // utterances queued but not finished
  streamDone: true,
  waiters: [],

  init() {
    const fill = () => {
      const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
      if (!voices.length) return;
      const preferred = ["Google US English", "Samantha", "Microsoft Aria", "Microsoft Jenny", "Daniel", "Google UK English Female"];
      const best = preferred.map((n) => voices.find((v) => v.name.includes(n))).find(Boolean) || voices[0];
      $("voice").innerHTML = voices.map((v) => `<option value="${esc(v.name)}" ${v === best ? "selected" : ""}>${esc(v.name)} (${v.lang})</option>`).join("");
      this.voice = best;
    };
    fill();
    speechSynthesis.onvoiceschanged = fill;
    $("voice").addEventListener("change", () => {
      this.voice = speechSynthesis.getVoices().find((v) => v.name === $("voice").value);
    });
  },

  speakNow(text) {
    text = text.trim();
    if (!text) return;
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) u.voice = this.voice;
    u.rate = Number($("rate").value);
    this.pending++;
    let finished = false;
    // Watchdog: some browsers occasionally never fire onend, which would stall the interview.
    const watchdog = setTimeout(() => done(), 4000 + (text.split(/\s+/).length * 650) / u.rate);
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      this.pending--;
      this.check();
    };
    u.onend = done;
    u.onerror = done;
    speechSynthesis.speak(u);
    setOrb("speaking");
  },

  // Streaming: feed partial text and speak each sentence as soon as it's complete.
  begin() { this.buffer = ""; this.streamDone = false; },
  feed(text) {
    this.buffer += text;
    let m;
    while ((m = this.buffer.match(/^([\s\S]*?[.!?])(\s+)/))) {
      this.speakNow(m[1]);
      this.buffer = this.buffer.slice(m[0].length);
    }
  },
  end() { this.speakNow(this.buffer); this.buffer = ""; this.streamDone = true; this.check(); },

  say(text) { this.begin(); this.feed(text + " "); this.end(); return this.finished(); },

  finished() {
    return new Promise((resolve) => { this.waiters.push(resolve); this.check(); });
  },
  check() {
    if (this.streamDone && this.pending <= 0) {
      this.pending = 0;
      const w = this.waiters; this.waiters = [];
      w.forEach((r) => r());
    }
  },
  cancel() { speechSynthesis.cancel(); this.buffer = ""; this.pending = 0; this.streamDone = true; this.check(); },
};

$("test-voice").addEventListener("click", () => tts.say("Hi, I'm your AI interviewer. This is how I'll sound during the conversation."));
$("skip-speech").addEventListener("click", () => tts.cancel());

// ======================================================= speech-to-text

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
$("browser-support").textContent = SR
  ? "✓ Speech recognition available"
  : "⚠ This browser has no speech recognition. Use Chrome or Edge, or type answers.";

const stt = {
  rec: null,
  broken: false,
  listening: false,
  finalText: "",
  interim: "",
  silenceTimer: null,

  start() {
    S.busy = false;
    this.finalText = "";
    this.interim = "";
    this.listening = true;
    renderLive();
    setOrb("listening");
    setStatus("Listening…");
    $("done-answer").disabled = false;
    if (!SR) return;
    this.rec = new SR();
    this.rec.lang = "en-US";
    this.rec.continuous = true;
    this.rec.interimResults = true;
    this.rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.finalText += r[0].transcript.trim() + " ";
        else interim += r[0].transcript;
      }
      this.interim = interim;
      renderLive();
      this.armSilenceTimer();
    };
    this.rec.onerror = (e) => {
      if (["not-allowed", "service-not-allowed", "audio-capture", "network"].includes(e.error)) {
        this.broken = true;
        $("interview-error").textContent = e.error === "network"
          ? "Speech recognition can't reach its service. Type the answer below instead."
          : "Microphone access was blocked. Allow it, or type the answer below.";
      }
    };
    // Chrome stops recognition after silences or ~60s: restart while we still want to listen.
    this.rec.onend = () => {
      if (!this.listening || this.broken) return;
      try { this.rec.start(); } catch {}
    };
    if (this.broken) return;
    try { this.rec.start(); } catch {}
  },

  armSilenceTimer() {
    clearTimeout(this.silenceTimer);
    const ms = Number($("silence").value) * 1000;
    this.silenceTimer = setTimeout(() => {
      if (this.listening && this.text()) submitAnswer(this.text());
    }, ms);
  },

  text() { return (this.finalText + " " + this.interim).replace(/\s+/g, " ").trim(); },

  stop() {
    this.listening = false;
    clearTimeout(this.silenceTimer);
    $("done-answer").disabled = true;
    if (this.rec) { this.rec.onend = null; try { this.rec.stop(); } catch {} this.rec = null; }
  },
};

function renderLive() {
  $("live-text").innerHTML = esc(stt.finalText) + `<span class="interim">${esc(stt.interim)}</span>`;
}

$("done-answer").addEventListener("click", () => {
  const t = stt.text();
  if (t) submitAnswer(t);
});
document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && S.active && stt.listening && document.activeElement !== $("type-input")) {
    e.preventDefault();
    $("done-answer").click();
  }
});
$("type-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const t = $("type-input").value.trim();
  if (!t || !S.active) return;
  $("type-input").value = "";
  submitAnswer(t);
});

// ======================================================= camera + recording

const media = { stream: null, recorder: null, chunks: [], url: null };

async function startCamera() {
  try {
    media.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    $("camera").srcObject = media.stream;
    const type = ["video/webm;codecs=vp9,opus", "video/webm", "video/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
    media.recorder = new MediaRecorder(media.stream, type ? { mimeType: type } : undefined);
    media.chunks = [];
    media.recorder.ondataavailable = (e) => e.data.size && media.chunks.push(e.data);
    media.recorder.start(1000);
    $("rec-indicator").classList.add("on");
  } catch (e) {
    $("interview-error").textContent = `Camera unavailable (${e.message}). The interview continues with voice only.`;
  }
}

function stopCamera() {
  return new Promise((resolve) => {
    $("rec-indicator").classList.remove("on");
    const finish = () => {
      media.stream?.getTracks().forEach((t) => t.stop());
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
  if (S.active) stt.start();
});

async function submitAnswer(text) {
  if (!S.active || !text || S.busy) return;
  S.busy = true;
  stt.stop();
  addTurn("candidate", text);
  $("live-text").textContent = "";
  await runInterviewerTurn();
}

async function runInterviewerTurn() {
  $("retry-turn").hidden = true;
  $("interview-error").textContent = "";
  setOrb("thinking");
  setStatus("Thinking…");
  $("caption").textContent = "";

  let final = null;
  tts.begin();
  try {
    const r = await fetch("/api/turn", {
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
  stt.start();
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
    const r = await fetch("/api/report", {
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
      <h1>Interview report${S.plan.candidate_name ? ` — ${esc(S.plan.candidate_name)}` : ""}</h1>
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

tts.init();
