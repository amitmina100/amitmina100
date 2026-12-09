// Question pool (browser side): the interviewer's background mind suggests questions while the
// candidate talks, and the interviewer chooses one (see lib/pool.js for the prompts).
//
//   while the candidate answers:  director, memory, profile, market and plan each suggest questions,
//                                 side by side, re-run as the answer grows
//   after each answer:            the understanding of the candidate is rewritten
//   at the pause:                 snapshot() hands the whole pool and the understanding to the
//                                 interviewer, which chooses (POST /api/turn with pool)
//
// No sorting: every question goes to the interviewer. If the pool is empty, snapshot() returns
// null and the interviewer decides on its own with the single prompt, as before.

import { api } from "./api.js";
import { traces } from "./trace.js";

const SOURCES = ["director", "memory", "profile", "market", "plan"];
const PREFIX = { director: "d", memory: "m", profile: "r", market: "k", plan: "p" };
const FIRST_WORDS = 8;      // first round after this many words of the answer
const MIN_NEW_WORDS = 15;   // then again after this much new speech
const MIN_GAP_MS = 3000;
const WAIT_MS = 1200;       // at the pause, wait this long for a round still running if nothing new is in

export function createPool({ S, agents, elapsedMin, onChange = () => {} }) {
  const P = {
    enabled: false,
    questions: Object.fromEntries(SOURCES.map((s) => [s, []])), // latest suggestions per source
    fresh: new Set(),          // sources that have suggested since this answer started
    running: new Map(),        // source -> promise of its call
    understanding: "", understandingRunning: false,
    words: 0, at: 0, seq: 0,
    lastPick: null,
    askedTags: new Set(),      // tags of the questions asked so far (from the picks and the reader)
    cache: new Map(),          // answer text -> snapshot (a speculative reply and the real one share it)
  };

  async function call(name, body, phase) {
    const tid = traces.start(name, { phase });
    const agent = name.startsWith("ideas:") ? "suggest" : name;
    const t0 = performance.now();
    try {
      const r = await api("/api/observe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agent, ...body, trace: true }), signal: AbortSignal.timeout(25000) });
      const data = await r.json().catch(() => ({}));
      const { trace: calls = [], ...result } = data;
      traces.update(tid, { ms: Math.round(performance.now() - t0), calls, result, status: r.ok ? "done" : "error", error: r.ok ? "" : data.error || `error ${r.status}` });
      if (!r.ok) throw new Error(data.error || `error ${r.status}`);
      result._trace = tid;
      return result;
    } catch (e) {
      traces.update(tid, { status: "error", error: e.message, ms: Math.round(performance.now() - t0) });
      throw e;
    }
  }

  const director = () => (agents.state.director?.note ? { note: agents.state.director.note, comfort: agents.state.director.comfort } : null);
  // The interviewer chooses, so the sources see every unused market insight (no timing rules);
  // contradictions still follow memory's limits.
  function notes() {
    const b = agents.briefing();
    const strip = ({ id, insight }) => ({ id, insight });
    return { tensions: b.tensions, callbacks: b.callbacks, market: agents.state.market.filter((m) => !m.used).map(strip), threads: (S.threads || []).slice(0, 4) };
  }

  function suggest(source, transcript, phase) {
    if (P.running.has(source)) return P.running.get(source);
    const mine = P.seq;
    const p = call(`ideas:${source}`, {
      source, profile: S.profile, plan: S.plan, transcript, notes: notes(), director: director(), elapsedMin: elapsedMin(), durationMin: S.durationMin,
      profileMap: S.profileMap || null, briefing: source === "market" ? S.briefing || "" : "",
      asked: [...(S.asked || [])], coverage: S.coverage,
    }, phase)
      .then((out) => {
        if (mine !== P.seq || !S.active) return;
        if (out.questions?.length) {
          P.questions[source] = out.questions;
          P.fresh.add(source);
          traces.update(out._trace, { status: "applied", why: `${out.questions.length} question${out.questions.length > 1 ? "s" : ""}: ${out.questions.map((q) => q.tag).join(", ")}` });
          onChange();
        }
      })
      .catch((e) => console.warn(`pool ${source}:`, e.message))
      .finally(() => { if (P.running.get(source) === p) P.running.delete(source); });
    P.running.set(source, p);
    return p;
  }

  function round(transcript, phase) {
    if (!P.enabled || !S.active || !S.plan) return;
    for (const s of SOURCES) suggest(s, transcript, phase);
  }

  async function understand(transcript) {
    if (!P.enabled || !S.active || P.understandingRunning) return;
    P.understandingRunning = true;
    try {
      const out = await call("understand", { transcript }, "after the answer");
      if (out.understanding) {
        P.understanding = out.understanding;
        traces.update(out._trace, { status: "applied", why: out.understanding.split(/(?<=\.)\s/)[0].slice(0, 140) });
        onChange();
      }
    } catch (e) {
      console.warn("pool understand:", e.message);
    } finally {
      P.understandingRunning = false;
    }
  }

  // Default lines for the forward brain: every area tag no question has been asked in yet, unless
  // the live understanding already has a line for it. Follow-up, callback and mismatch are about
  // the conversation itself, so they get no default line.
  const AREA_TAGS = ["decisions", "technical skills", "motivation", "challenges", "teamwork", "ambitions", "career", "education", "projects", "industry", "company"];
  function withDefaults(understanding) {
    const has = (tag) => new RegExp(`^\\[${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`, "im").test(understanding || "");
    const roles = (S.plan?.focus_areas || []).map((f) => `role · ${String(f.name || "").toLowerCase()}`);
    const lines = [...AREA_TAGS, ...roles]
      .filter((t) => !P.askedTags.has(t) && !has(t))
      .map((t) => `[${t}] not asked yet: no question has been asked in this area yet, a potential area to explore next`);
    return [understanding || "", ...lines].filter(Boolean).join("\n");
  }

  // Near-duplicates (most of their words shared) are dropped: the first one stays.
  const words = (t) => new Set(String(t).toLowerCase().match(/[a-z0-9']{4,}/g) || []);
  const similar = (a, b) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(1, Math.min(A.size, B.size)) > 0.6; };
  function snapshotNow() {
    const pool = [];
    for (const s of SOURCES) P.questions[s].forEach((q, i) => { if (!pool.some((o) => similar(o.q, q.q))) pool.push({ id: `${PREFIX[s]}${i + 1}`, from: s, ...q }); });
    return pool;
  }

  return {
    state: P,
    sources: SOURCES,

    reset() {
      Object.assign(P, { questions: Object.fromEntries(SOURCES.map((s) => [s, []])), understanding: "", understandingRunning: false, words: 0, at: 0, seq: P.seq + 1, lastPick: null, askedTags: new Set() });
      P.fresh.clear(); P.running.clear(); P.cache.clear();
    },

    // The interview has started: a first understanding, from the profile alone.
    begin() {},  // the live understanding starts with the first answer: there's nothing to understand before it

    // The interviewer has started its next question: a new answer is coming. Earlier questions
    // stay in the pool until each source suggests again (so a very short answer still has some).
    onInterviewerSpeaking() {
      if (!P.enabled) return;
      P.seq++;
      P.fresh.clear(); P.running.clear(); P.cache.clear();
      Object.assign(P, { words: 0, at: 0 });
    },

    // Live words while the candidate answers.
    onLiveText(text) {
      if (!P.enabled || !S.active) return;
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      if (words < FIRST_WORDS || (P.words && (words - P.words < MIN_NEW_WORDS || performance.now() - P.at < MIN_GAP_MS))) return;
      P.words = words; P.at = performance.now();
      const full = S.answerPrefix ? `${S.answerPrefix} ${text}` : text;
      round([...S.transcript, { role: "candidate", text: full, inProgress: true }], "mid-answer");
    },

    // The pool and the understanding for the reply to this transcript, or null.
    async snapshot(transcript) {
      if (!P.enabled || !S.plan) return null;
      const last = transcript.at(-1);
      if (last?.role !== "candidate" || last.silence) return null; // silences: the interviewer handles them
      const key = String(last.text || "");
      if (P.cache.has(key)) return P.cache.get(key);
      const promise = (async () => {
        // Nothing new since this answer started (a very short answer): run a round on the full
        // answer and give it a moment; otherwise wait briefly for rounds still running.
        if (!P.fresh.size) round(transcript, "after the answer");
        if (P.running.size && P.fresh.size < SOURCES.length) await Promise.race([Promise.allSettled([...P.running.values()]), new Promise((r) => setTimeout(r, WAIT_MS))]);
        const pool = snapshotNow();
        return pool.length ? { pool, understanding: withDefaults(P.understanding), fresh: [...P.fresh] } : null;
      })();
      P.cache.set(key, promise);
      return promise;
    },

    // A reply was spoken: remember the pick, drop the question that was asked, and rewrite the
    // understanding with the answer it replied to.
    onTurn(final, transcript) {
      if (!P.enabled) return;
      if (final?.picked) {
        P.lastPick = final.picked;
        if (final.picked.tag) P.askedTags.add(final.picked.tag.toLowerCase());
        if (final.picked.reader?.question_tag) P.askedTags.add(final.picked.reader.question_tag.toLowerCase());
        for (const s of SOURCES) P.questions[s] = P.questions[s].filter((q) => q.q !== final.picked.question);
      }
      understand(transcript);
      onChange();
    },
  };
}
