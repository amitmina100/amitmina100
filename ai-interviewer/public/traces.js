// Agent traces window. Receives every model call from the interview tab (trace.js) over a
// BroadcastChannel and shows them per exchange: what each agent was given (the exact prompt),
// what it returned, and what happened to it.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const AGENTS = {
  interviewer: { name: "Interviewer", color: "var(--int)" },
  director: { name: "Mood", color: "var(--dir)" },
  memory: { name: "Memory", color: "var(--mem)" },
  score: { name: "Scorer", color: "var(--sco)" },
  market: { name: "Industry insights", color: "var(--mkt)" },
  candidate: { name: "Test candidate", color: "var(--cand)" },
  turn: { name: "End of answer", color: "var(--text-2)" },
  reader: { name: "Reader", color: "var(--pl)" },
  balance: { name: "Balance", color: "var(--pl)" },
  options: { name: "Options", color: "var(--pl)" },
  choose: { name: "Chooser", color: "var(--pl)" },
  check: { name: "Final check", color: "var(--pl)" },
  "ideas:director": { name: "Ideas · mood", color: "var(--dir)" },
  "ideas:memory": { name: "Ideas · memory", color: "var(--mem)" },
  "ideas:profile": { name: "Ideas · profile", color: "var(--cand)" },
  "ideas:market": { name: "Ideas · industry insights", color: "var(--mkt)" },
  "ideas:plan": { name: "Ideas · scorer", color: "var(--sco)" },
  understand: { name: "Live understanding", color: "var(--pl)" },
};

const V = { list: [], transcript: [], title: "", startedAt: 0, open: new Set(), hidden: new Set(), lastSeen: 0, fromFile: false, dopen: new Map(), mode: (() => { try { return localStorage.getItem("traces.mode") || "turns"; } catch { return "turns"; } })() };
// <details> open/closed as the user left them, so live updates don't collapse what they're reading.
const dOpen = (key, dflt) => (V.dopen.has(key) ? V.dopen.get(key) : dflt) ? "open" : "";

// ---------- live connection
const ch = typeof BroadcastChannel === "function" ? new BroadcastChannel("interview-traces") : null;
ch?.addEventListener("message", (e) => {
  const m = e.data || {};
  if (V.fromFile) return;
  V.lastSeen = Date.now();
  if (m.type === "snapshot") Object.assign(V, { list: m.list || [], transcript: m.transcript || [], title: m.title || "", startedAt: m.startedAt || 0 });
  else if (m.type === "add") V.list.push(m.entry);
  else if (m.type === "update") { const i = V.list.findIndex((x) => x.id === m.id); if (i !== -1) V.list[i] = m.patch; }
  else if (m.type === "transcript") V.transcript = m.transcript || [];
  else return;
  schedule();
});
ch?.postMessage({ type: "hello" });
setInterval(() => { if (!V.fromFile) ch?.postMessage({ type: "ping" }); liveState(); }, 3000);
function liveState() {
  const on = !V.fromFile && Date.now() - V.lastSeen < 60000 && V.lastSeen;
  $("live").classList.toggle("on", Boolean(on));
  $("live-text").textContent = V.fromFile ? "showing a saved file" : V.lastSeen ? `connected · ${V.list.length} calls` : "no interview tab yet: start an interview, or reopen this from its tab";
}

let pending = false;
function schedule() { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; render(); }); } }
// Don't redraw under the user's selection (copying part of a prompt); try again shortly.
function selecting() {
  const sel = window.getSelection();
  return sel && !sel.isCollapsed && $("out").contains(sel.anchorNode);
}

// ---------- toolbar
function renderChips() {
  $("chips").innerHTML = Object.entries(AGENTS).map(([k, a]) =>
    `<button class="chip ${V.hidden.has(k) ? "off" : ""}" data-k="${k}"><span class="dot" style="background:${a.color}"></span>${a.name}</button>`).join("");
}
$("chips").addEventListener("click", (e) => {
  const k = e.target.closest(".chip")?.dataset.k;
  if (!k) return;
  V.hidden.has(k) ? V.hidden.delete(k) : V.hidden.add(k);
  renderChips(); render();
});
$("stale").addEventListener("change", render);
$("download").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ title: V.title, startedAt: V.startedAt, transcript: V.transcript, list: V.list }, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `traces-${new Date(V.startedAt || Date.now()).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
  a.click();
});
$("load").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    Object.assign(V, { list: d.list || [], transcript: d.transcript || [], title: d.title || f.name, startedAt: d.startedAt || 0, fromFile: true });
    liveState(); render();
  } catch (err) { alert(`Couldn't read that file: ${err.message}`); }
});

// ---------- summaries
const clock = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, "0")}`;
function summary(e) {
  const r = e.result || {};
  if (e.status === "running" && !e.result) return `<span class="muted">working…</span>`;
  if (e.error) return `<span style="color:var(--error)">${esc(e.error)}</span>`;
  switch (e.agent) {
    case "interviewer": return `<b>${esc((r.decision || "").replace(/_/g, " "))}</b> · ${esc(r.say || "")}${r.used?.length ? ` <span class="muted">(used ${esc(r.used.join(", "))})</span>` : ""}`;
    case "director": return `${r.comfort ? `<b>${esc(r.comfort.replace("_", " "))}</b> · ` : ""}${esc(r.note || "(no note)")}`;
    case "memory": return `${esc(e.why || "")}${(r.tensions || []).length ? ` · <b>tension:</b> ${esc(r.tensions.map((t) => t.suggested_line || `${t.earlier} / ${t.now}`).join(" | "))}` : ""}`;
    case "score": return esc((r.coverage || []).map((c) => `${c.focus_area_id} ${c.evidence}/3${c.level ? ` ${c.level}` : ""}`).join(" · "));
    case "market": return `${r.query ? `searched “${esc(r.query)}” · ` : ""}${(r.insights || []).length} insight${(r.insights || []).length === 1 ? "" : "s"}${r.insights?.[0] ? `: ${esc(r.insights[0].insight)}` : ""}`;
    case "candidate": return r.silent ? "(silent)" : esc(r.text || "");
    case "reader": return `${esc(r.answered || "")} answer · ${esc(r.mood || "")}${r.hedging ? " · hedging" : ""}${r.topic_done ? " · topic done" : ""}${r.new ? ` · new: ${esc(r.new)}` : ""}${r.asked_interviewer ? ` · <b>asked: ${esc(r.asked_interviewer)}</b>` : ""}`;
    case "balance": return `<b>lean ${esc(r.lean || "")}</b>${r.must ? ` · must ${esc(r.must)}` : ""}${r.why ? ` · ${esc(r.why)}` : ""}`;
    case "options": return (r.options || []).map((o) => `<b>${esc(o.kind)}</b>`).join(" · ") + (r.options?.[0] ? ` · e.g. ${esc(r.options[0].intent)}` : "");
    case "choose": return `${esc(e.why || "")}${r.tone ? ` · tone: ${esc(r.tone)}` : ""}`;
    case "check": return `${r.changed ? "<b>changed</b>" : "kept"} the choice${r.why ? ` · ${esc(r.why)}` : ""}`;
    case "turn": return `<b>${Math.round((r.probability || 0) * 100)}% finished</b> (Smart Turn, from the audio) · ends after ${((r.wait || 0) / 1000).toFixed(1)} s of silence · “…${esc((r.text || "").slice(-70))}”`;
    default: return "";
  }
}
const statusClass = (s) => (s === "cut off" ? "cut" : (s || "").split(" ")[0]);
const isDim = (e) => ["stale", "discarded"].includes(e.status);

// ---------- prompt rendering
// The prompts are XML-tagged: colour the tags, and highlight what the interviewer is told by its
// colleagues (inner voice, briefing) so it's easy to see what it was given.
function prettyPrompt(text, highlight = []) {
  let h = esc(text);
  for (const tag of highlight) {
    h = h.replace(new RegExp(`(&lt;${tag}(?:\\s[^&]*?)?&gt;)([\\s\\S]*?)(&lt;/${tag}&gt;)`, "g"), (_, a, body, b) => `${a}<span class="hl">${body}</span>${b}`);
  }
  return h.replace(/&lt;(\/?)([a-z_]+)((?:\s[^&]*?)?)&gt;/g, (_, sl, name, rest) => `<span class="tag">&lt;${sl}${name}${rest}&gt;</span>`);
}

const seenSystems = new Map(); // system prompt text -> first trace id that used it
function renderCall(c, e, idx) {
  if (c.kind === "search") {
    return `<div class="call"><div class="call-h"><span>web search (Exa)</span><span>${c.ms ?? "–"} ms</span><span>${(c.results || []).length} results</span></div>
      <div style="padding:10px 14px" class="small"><p style="margin:0 0 6px">Query: <b>${esc(c.query)}</b></p>
      <ol class="results" style="margin:0;padding-left:18px">${(c.results || []).map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title || x.url)}</a> <span class="muted">${esc((x.published || "").slice(0, 10))}</span></li>`).join("")}</ol></div></div>`;
  }
  const u = c.usage || {};
  const head = [
    esc(c.model || ""), c.ms != null ? `${c.ms} ms` : "", c.ttft != null ? `first word ${c.ttft} ms` : "",
    u.prompt_tokens ? `${u.prompt_tokens} in / ${u.completion_tokens} out tokens` : "",
    u.prompt_tokens_details?.cached_tokens ? `${u.prompt_tokens_details.cached_tokens} cached` : "",
    c.params ? `temp ${c.params.temperature ?? "–"}${c.params.reasoning ? ` · reasoning ${c.params.reasoning.effort}` : ""}` : "",
    idx > 0 ? "retry (the first reply wasn't valid JSON)" : "",
  ].filter(Boolean).map((x) => `<span>${x}</span>`).join("");
  const hl = e.agent === "interviewer" ? ["inner_voice", "briefing"] : [];
  const msgs = (c.messages || []).map((m, i) => {
    const text = typeof m.content === "string" ? m.content : (m.content || []).map((p) => p.text || "").join("\n");
    const isSystem = m.role === "system";
    let note = `${text.length.toLocaleString()} chars`;
    if (isSystem) {
      const first = seenSystems.get(text);
      if (!first) seenSystems.set(text, e.id);
      else if (first !== e.id) note += " · same as earlier calls";
    }
    const open = !isSystem && i === c.messages.length - 1;
    return `<details class="msg" data-key="${e.id}:${idx}:${i}" ${dOpen(`${e.id}:${idx}:${i}`, open)}><summary><b>${esc(m.role)}</b><span>${note}</span></summary><pre class="p">${prettyPrompt(text, hl)}</pre></details>`;
  }).join("");
  return `<div class="call"><div class="call-h">${head}</div>${msgs}
    <details class="msg" data-key="${e.id}:${idx}:out" ${dOpen(`${e.id}:${idx}:out`, true)}><summary><b>raw output</b><span>${(c.output || "").length.toLocaleString()} chars${c.error ? ` · error ${esc(c.error)}` : ""}</span></summary><pre class="p">${prettyPrompt(c.output || "(still streaming…)")}</pre></details></div>`;
}

function interviewerBoxes(e) {
  const g = e.given || {};
  const r = e.result || {};
  const offered = (g.offered || []).map((o) => `<p><b>${esc(o.id)}</b> ${esc(o.text)}${(r.used || []).includes(o.id) ? ` <span class="st applied">used</span>` : ""}</p>`).join("");
  const mv = g.move;
  const pk = r.picked;
  const poolBox = g.pool ? `<div class="box" style="grid-column:1/-1"><h4>Question pool: ${g.pool.length} questions${pk ? ` · picked <b>${esc(pk.id)}</b> (${esc(pk.from)} · ${esc(pk.tag)})` : ""}</h4>${
    pk?.reader ? `<p class="muted small">Reader: last question [${esc(pk.reader.question_tag)}] · their answer [${esc(pk.reader.answer_tag)}] ${esc(pk.reader.answer_did)}</p>` : ""}${pk?.why ? `<p class="muted small">Why: ${esc(pk.why)}</p>` : ""}${r.pool_skipped ? `<p class="muted small">Not used: ${esc(r.pool_skipped)}</p>` : ""}${pk?.link_dropped ? `<p class="muted small">Link dropped (it rated the candidate): "${esc(pk.link_dropped)}"</p>` : ""}${
    g.pool.map((o) => `<p>${pk?.id === o.id ? `<span class="st applied">picked</span> ` : ""}<b>${esc(o.id)}</b> <span class="muted">${esc(o.from)} · ${esc(o.tag)}${(g.fresh || []).includes(o.from) ? "" : " · from before this answer"}</span> ${esc(o.q)}</p>`).join("")}${
    pk?.id === "own" ? `<p><span class="st applied">own question</span> ${esc(pk.question)}</p>` : ""}${
    g.understanding ? `<details class="msg" data-key="${e.id}:understanding" ${dOpen(`${e.id}:understanding`, false)}><summary><b>Live understanding it was given</b></summary><p class="small" style="white-space:pre-wrap">${esc(g.understanding)}</p></details>` : ""}</div>` : "";
  const planBox = mv ? `<div class="box" style="grid-column:1/-1"><h4>Planned move: ${esc(mv.kind.replace("_", " "))}${r.planned ? (r.followed_plan ? ` · <span class="st applied">followed</span>` : ` · <span class="st cut">set aside</span>`) : ""}</h4><p>${esc(mv.intent)}</p>${mv.why ? `<p class="muted small">Why: ${esc(mv.why)}</p>` : ""}${mv.source || mv.lean ? `<p class="muted small">How it was decided: ${esc(mv.source || "?")}${mv.lean ? ` · balance leaned ${esc(mv.lean)}` : ""}</p>` : ""}</div>`
    : g.noPlan ? `<div class="box" style="grid-column:1/-1"><h4>No planned move</h4><p class="none">${esc(g.noPlan)}</p></div>` : "";
  return `<div class="gs">${poolBox}${planBox}
    <div class="box"><h4>Given: inner voice (director)</h4>${g.director ? `<p>${esc(g.director)}</p>` : `<p class="none">no director note yet</p>`}
      <h4 style="margin-top:10px">Given: briefing offered</h4>${offered || `<p class="none">nothing offered this turn</p>`}</div>
    <div class="box"><h4>Did: ${esc((r.decision || "…").replace(/_/g, " "))}${r.question_id ? ` · ${esc(r.question_id)}` : ""}</h4><p>${esc(r.say || "")}</p>
      <h4 style="margin-top:10px">Used from the briefing</h4>${r.used?.length ? `<p>${esc(r.used.join(", "))}</p>` : `<p class="none">nothing</p>`}</div>
  </div>`;
}

function detail(e) {
  const r = e.result || {};
  let extra = "";
  if (e.agent === "interviewer") extra = interviewerBoxes(e);
  else if (e.agent === "director" && (r.candidate || r.note)) {
    extra = `<div class="gs"><div class="box"><h4>Read of the candidate</h4><p>${esc(r.candidate || "")}</p></div><div class="box"><h4>Note for the interviewer · ${esc(r.comfort || "")}</h4><p>${esc(r.note || "")}</p></div></div>`;
  }
  return `<div class="detail">
    ${e.why ? `<p class="why">${esc(e.why)}</p>` : ""}
    ${extra}
    ${(e.calls || []).length ? e.calls.map((c, i) => renderCall(c, e, i)).join("") : e.agent === "turn" ? `<p class="why">Runs in the browser on the last 8 seconds of audio; there's no prompt. Above 75% with finished-sounding words, the answer ends after 0.3 s of silence; 50–75%, 0.7 s; when the model and the words disagree, 1.2 s; below 50% with unfinished words, the patience setting.</p>` : `<p class="why">No prompt recorded${e.status === "running" ? " yet" : ""}.</p>`}
    <details class="msg call" data-key="${e.id}:parsed" ${dOpen(`${e.id}:parsed`, false)}><summary><b>parsed result</b></summary><pre class="p">${esc(JSON.stringify(r, null, 2))}</pre></details>
  </div>`;
}

// ---------- main render
// ---------- turns view: one card per interviewer reply, built around how the reply was chosen:
// forward brain (live understanding + the reader's tags), background brain (the options), the pick.
const SRCNAME = { memory: "Memory", director: "Mood", profile: "Profile", market: "Industry insights", plan: "Scorer" };
function understandingLines(text) {
  return String(text || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^\[([^\]]+)\]\s*(shown|not shown yet|not asked yet|open thread|doesn't fit yet)\s*:\s*(.*)$/i);
    if (!m) return `<p class="ln">${esc(l)}</p>`;
    const st = m[2].toLowerCase();
    const cls = st === "shown" ? "shown" : st === "not shown yet" || st === "not asked yet" ? "notshown" : st === "open thread" ? "open" : "doesnt";
    return `<p class="ln ${cls}"><span class="tg">${esc(m[1])}</span><span class="stt">${esc(st)}</span>${esc(m[3])}</p>`;
  }).join("");
}
function turnCard(e, n) {
  const g = e.given || {}, r = e.result || {}, pk = r.picked;
  const q = V.transcript.filter((t) => t.role === "interviewer")[n - 1];
  const ans = (() => { let c = 0; const res = []; for (const t of V.transcript) { if (t.role === "interviewer") { c++; continue; } if (c === n) res.push(t); } return res; })();
  const pool = g.pool || [];
  const bySrc = {};
  for (const o of pool) (bySrc[o.from] ||= []).push(o);
  const options = Object.keys(SRCNAME).filter((s) => bySrc[s]).map((s) => `<div class="src">${SRCNAME[s]}${(g.fresh || []).includes(s) ? "" : " · from before this answer"}</div>${bySrc[s].map((o) =>
    `<div class="opt ${pk?.id === o.id ? "picked" : ""} ${(g.fresh || []).includes(s) ? "" : "old"}"><span class="tg">${esc(o.tag)}</span>${esc(o.q)}</div>`).join("")}`).join("");
  const rd = pk?.reader;
  const ms = e.calls?.[0]?.ttft || e.ms;
  return `<section class="turn"><div class="turn-h"><h2>Turn ${n}</h2>${q?.atMin != null ? `<small>${clock(q.atMin * 60)}</small>` : ""}<small>${pool.length ? `${pool.length} options` : ""}${ms ? ` · chosen in ${(ms / 1000).toFixed(1)} s` : ""}</small><span class="st ${statusClass(e.status)}">${esc(e.status || "")}</span></div>
    <div class="ex2">${q ? `<p><b>Asked</b>${esc(q.text)}</p>` : ""}${ans.map((a) => `<p><b>Answer</b>${a.silence ? `<i class="muted">silent</i>` : esc(a.text)}</p>`).join("")}</div>
    ${pool.length ? `<div class="cols">
      <div class="col"><h3>Forward brain · live understanding</h3>${understandingLines(g.understanding) || `<p class="none muted">nothing yet</p>`}
        ${rd ? `<div class="reader"><h3>Forward brain · reader</h3><p class="ln">Last question <span class="tg">${esc(rd.question_tag)}</span> · their answer <span class="tg">${esc(rd.answer_tag)}</span> <b>${esc(rd.answer_did)}</b></p></div>` : ""}</div>
      <div class="col"><h3>Background brain · options</h3>${options}</div>
    </div>` : ""}
    <div class="pickbar">${pk ? `<b>Picked</b> <span class="tg">${esc(pk.tag)}</span> from ${esc(SRCNAME[pk.from] || pk.from)}` : `<b>Not from the pool</b> <span class="muted">${esc(r.pool_skipped || g.noPlan || "")}</span>`}
      <p class="said">“${esc(r.say || "")}”</p></div></section>`;
}
function renderTurns() {
  const out = $("out");
  const seen = new Set();
  const replies = V.list.filter((e) => e.agent === "interviewer" && !["discarded", "stale"].includes(e.status)).filter((e) => (seen.has(e.exchange) ? false : seen.add(e.exchange)));
  const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
  out.innerHTML = replies.length ? replies.map((e) => turnCard(e, e.exchange)).join("") : `<div class="empty">No replies yet. Each interviewer reply appears here as one card: what the forward brain knew, the options the background brain offered, and what was picked.</div>`;
  if ($("follow").checked && atBottom) window.scrollTo(0, document.body.scrollHeight);
  liveState();
}
function setMode(m) {
  V.mode = m;
  try { localStorage.setItem("traces.mode", m); } catch {}
  document.querySelectorAll("#mode button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  $("chips").hidden = m === "turns";
  $("stale").parentElement.hidden = m === "turns";
  render();
}
$("mode").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setMode(b.dataset.mode); });

function render() {
  if (selecting()) { setTimeout(schedule, 1500); return; }
  if (V.mode === "turns" && (V.list.length || V.transcript.length)) return renderTurns();
  seenSystems.clear();
  const out = $("out");
  if (!V.list.length && !V.transcript.length) return liveState();
  const interviewer = V.transcript.filter((t) => t.role === "interviewer");
  // Exchange n: the interviewer's turn n, the candidate's answer to it, and the calls made
  // until the interviewer's next turn (which is what that answer led to).
  const groups = new Map();
  for (const e of V.list) {
    if (V.hidden.has(e.agent) || (!$("stale").checked && isDim(e))) continue;
    if (!groups.has(e.exchange)) groups.set(e.exchange, []);
    groups.get(e.exchange).push(e);
  }
  const answersAfter = (n) => {
    // candidate turns between interviewer turn n and n+1
    let count = 0; const res = [];
    for (const t of V.transcript) {
      if (t.role === "interviewer") { count++; continue; }
      if (count === n) res.push(t);
    }
    return res;
  };
  const max = Math.max(interviewer.length, ...[...groups.keys()].map(Number), 0);
  let html = V.title ? `<p class="muted small" style="margin:0 0 12px">${esc(V.title)}</p>` : "";
  for (let n = 0; n <= max; n++) {
    const calls = groups.get(n) || [];
    const q = interviewer[n - 1];
    const ans = answersAfter(n);
    if (!q && !calls.length && !ans.length) continue;
    html += `<section class="ex"><div class="ex-head"><h2>${n === 0 ? "Before the interview" : `Exchange ${n}`}${q?.atMin != null ? `<small>${clock(q.atMin * 60)}</small>` : ""}</h2>
      ${q ? `<div class="say q"><b>${n === 1 ? "Opening" : "Interviewer"}</b><span>${esc(q.text)}${q.decision && n > 1 ? ` <span class="muted small">(${esc(q.decision.replace(/_/g, " "))})</span>` : ""}</span></div>` : ""}
      ${ans.map((a) => `<div class="say"><b>Candidate</b><span>${a.silence ? `<i class="muted">silent</i>` : esc(a.text)}</span></div>`).join("") || (q ? `<div class="say"><b>Candidate</b><span class="muted">…</span></div>` : "")}
    </div><div class="rows">${calls.map((e) => {
      const a = AGENTS[e.agent] || { name: e.agent, color: "var(--text-3)" };
      const open = V.open.has(e.id);
      return `<div class="r ${e.agent} ${open ? "open" : ""} ${isDim(e) ? "dim" : ""}" data-id="${e.id}">
          <span class="t">${clock(e.at)}</span><span class="ag" style="color:${a.color}">${a.name}</span><span class="ph">${esc(e.phase || "")}</span>
          <span class="st ${statusClass(e.status)}">${esc(e.status || "")}</span><span class="ms">${e.ms != null ? `${(e.ms / 1000).toFixed(1)}s` : ""}</span>
          <span class="sum">${summary(e)}</span></div>${open ? detail(e) : ""}`;
    }).join("")}</div></section>`;
  }
  const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
  out.innerHTML = html || `<div class="empty">No calls match the filters.</div>`;
  if ($("follow").checked && atBottom) window.scrollTo(0, document.body.scrollHeight);
  liveState();
}

$("out").addEventListener("toggle", (e) => {
  const key = e.target.dataset?.key;
  if (key) V.dopen.set(key, e.target.open);
}, true);
$("out").addEventListener("click", (e) => {
  if (e.target.closest(".detail")) return;
  const row = e.target.closest(".r");
  if (!row) return;
  const id = row.dataset.id;
  V.open.has(id) ? V.open.delete(id) : V.open.add(id);
  render();
});

renderChips();
setMode(V.mode);
liveState();
