// Reply planner (browser side). Decides the interviewer's next move in small steps, mostly
// while the candidate is still talking, so no reasoning sits between their last word and
// the interviewer's first (see lib/planner.js for the prompts):
//
//   while the interviewer asks:   options, seeded from the question (in case the answer is short)
//   while the candidate answers:  reader -> options -> chooser, re-run as the answer grows
//   at the pause:                 check (only if words came after the choice)
//   then:                         the interviewer says the chosen move (speakMessages)
//
// If anything isn't ready or fails, moveFor() returns null and the interviewer decides on its
// own with the full prompt, as before.

import { api } from "./api.js";
import { traces } from "./trace.js";

// A planning round (reader -> balance -> options -> chooser) takes about 5 s, so the first one
// starts early in the answer: otherwise answers under ~15 s end before any choice is made.
const FIRST_WORDS = 8;      // first round after this many words
const MIN_NEW_WORDS = 15;   // re-plan after this much new speech
const MIN_GAP_MS = 3000;
const CHECK_TIMEOUT_MS = 1100;
const PICK_TIMEOUT_MS = 1500; // no choice yet: the check picks, with a little more time
const CHOOSER_WAIT_MS = 1200; // the chooser is already running at the pause: wait this long for it
// The final check only runs when the words after the choice could change it: a question for
// the interviewer, a sign they're stuck, or a long stretch the chooser hasn't seen.
const ASKS = /\?|\b(can i ask|could i ask|may i ask|what about you|how about you|is (this|the) (role|team|job)|what does the team|do you (use|have|work))\b/i;
const STUCK = /\b(i don'?t know|not sure|no idea|sorry|i'?m lost|can you repeat|say that again|what do you mean|i don'?t understand|i'?m blanking)\b/i;
const LONG_TAIL_WORDS = 30;
const SEED_WAIT_MS = 800;   // a very short answer: wait this long for the options still being prepared

// When nothing better is available in time: the required option, else the first that fits the
// balance lean and isn't a third "deeper" in a row, else the first.
function fallbackPick(options = [], balance = null, recentMoves = []) {
  const fam = { deeper: "evidence", tension: "evidence", new_area: "evidence", human: "conversation", look_ahead: "conversation", connect: "conversation", insight: "conversation", room: "conversation" };
  const deepRun = recentMoves.slice(-2).length === 2 && recentMoves.slice(-2).every((k) => k === "deeper");
  const ok = (o) => !(deepRun && o.kind === "deeper") && o.kind !== "wrap_up" && o.kind !== "answer_them";
  let i = options.findIndex((o) => o.required);
  if (i === -1 && balance?.lean && balance.lean !== "either") i = options.findIndex((o) => ok(o) && (fam[o.kind] || "both") !== (balance.lean === "evidence" ? "conversation" : "evidence"));
  if (i === -1) i = options.findIndex(ok);
  return i === -1 ? 0 : i;
}

export function createPlanner({ S, agents, elapsedMin, onChange = () => {} }) {
  const P = {
    enabled: true,
    reader: null, balance: null, options: [], choice: null,
    chosenOn: "",          // the answer text the chooser saw
    recentMoves: [],       // kinds of the last moves actually made
    running: false, queued: null, stage: "", choosing: null,
    words: 0, at: 0,
    cache: new Map(),      // answer text -> move (a speculative reply and the real one share it)
    seeding: null,         // the options being prepared while the interviewer asks
    seq: 0,
  };

  async function call(name, body, phase) {
    const tid = traces.start(name, { phase });
    const t0 = performance.now();
    try {
      const r = await api("/api/observe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agent: name, ...body, trace: true }), signal: AbortSignal.timeout(20000) });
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
  function notes() {
    const b = agents.briefing(); // what the timing rules allow right now
    return { tensions: b.tensions, callbacks: b.callbacks, market: b.market, threads: (S.threads || []).slice(0, 4) };
  }
  const answerText = (transcript) => { const t = transcript.at(-1); return t?.role === "candidate" ? String(t.text || "") : ""; };

  function optionsBody(transcript, extra = {}) {
    return {
      plan: S.plan, transcript, asked: [...(S.asked || [])], coverage: S.coverage, reader: P.reader,
      notes: notes(), director: director(), elapsedMin: elapsedMin(), durationMin: S.durationMin,
      balance: P.balance, recentMoves: P.recentMoves.slice(-4), ...extra,
    };
  }

  // The balance gate: should the next move gather evidence, build the conversation, or either?
  async function balance(transcript, phase) {
    try {
      const n = notes();
      P.balance = await call("balance", {
        transcript: transcript.slice(-2), plan: S.plan, coverage: S.coverage, elapsedMin: elapsedMin(), durationMin: S.durationMin, tensions: n.tensions,
        reader: P.reader, director: director(), recentMoves: P.recentMoves.slice(-4), asked: [...(S.asked || [])],
      }, phase);
      traces.update(P.balance._trace, { status: "applied", why: `lean ${P.balance.lean}${P.balance.must ? `, must ${P.balance.must}` : ""}` });
    } catch (e) {
      console.warn("planner balance:", e.message);
      P.balance = null;
    }
  }

  // reader -> options -> chooser on the answer so far.
  async function pipeline(transcript) {
    if (!P.enabled || !S.active) return;
    if (P.running) { P.queued = transcript; return; }
    P.running = true;
    const mine = ++P.seq;
    const text = answerText(transcript);
    try {
      const phase = transcript.at(-1)?.inProgress ? "mid-answer" : "after the answer";
      P.reader = await call("reader", { transcript }, phase);
      if (mine !== P.seq || !S.active) return;
      await balance(transcript, phase);
      if (mine !== P.seq || !S.active) return;
      const out = await call("options", optionsBody(transcript), phase);
      if (mine !== P.seq || !S.active || !out.options?.length) return;
      P.options = out.options;
      P.optionsOn = text;
      onChange();
      P.stage = "choose";
      let release; P.choosing = new Promise((r) => { release = r; });
      const choice = await call("choose", {
        options: P.options, reader: P.reader, director: director(), recentMoves: P.recentMoves.slice(-4),
        elapsedMin: elapsedMin(), durationMin: S.durationMin, coverage: S.coverage, plan: S.plan, transcript,
        turnsOnTopic: (S.followUpsOnCurrent || 0) + 1, balance: P.balance,
      }, phase).finally(() => { P.stage = ""; release(); });
      if (mine !== P.seq || !S.active) return;
      P.choice = choice;
      P.chosenOn = text;
      traces.update(choice._trace, { status: "applied", why: `picked ${P.options[choice.pick]?.kind}: ${choice.why}` });
      onChange();
    } catch (e) {
      console.warn("planner:", e.message);
    } finally {
      P.running = false;
      if (P.queued) { const t = P.queued; P.queued = null; pipeline(t); }
    }
  }

  function noteFor(id) {
    if (!id) return "";
    const B = agents.state;
    const t = B.tensions.find((x) => x.id === id);
    if (t) return `earlier "${t.earlier}", now "${t.now}". A friendly way to raise it: "${t.suggested_line}"`;
    const c = B.callbacks.find((x) => x.id === id);
    if (c) return `${c.detail}. ${c.link}`;
    const m = B.market.find((x) => x.id === id);
    if (m) return m.insight;
    return "";
  }

  return {
    state: P,

    reset() {
      Object.assign(P, { reader: null, balance: null, options: [], choice: null, chosenOn: "", recentMoves: [], running: false, queued: null, stage: "", choosing: null, words: 0, at: 0, seq: P.seq + 1 });
      P.cache.clear();
    },

    // The interviewer has started its question: prepare options for whatever the answer is.
    onInterviewerSpeaking(say) {
      if (!P.enabled || !S.active || !S.plan) return;
      P.seq++;
      Object.assign(P, { reader: null, balance: null, options: [], choice: null, chosenOn: "", words: 0, at: 0 });
      P.cache.clear();
      const mine = P.seq;
      P.seeding = balance(S.transcript.slice(), "while the interviewer speaks")
        .then(() => (mine === P.seq ? call("options", optionsBody(S.transcript.slice(), { pendingQuestion: say }), "while the interviewer speaks") : {}))
        .then((out) => { if (mine === P.seq && out.options?.length && !P.options.length) { P.options = out.options; onChange(); } })
        .catch((e) => console.warn("planner seed:", e.message))
        .finally(() => { if (mine === P.seq) P.seeding = null; });
    },

    // Live words while the candidate answers.
    onLiveText(text) {
      if (!P.enabled || !S.active) return;
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      if (words < FIRST_WORDS || (P.words && (words - P.words < MIN_NEW_WORDS || performance.now() - P.at < MIN_GAP_MS))) return;
      P.words = words; P.at = performance.now();
      const full = S.answerPrefix ? `${S.answerPrefix} ${text}` : text;
      pipeline([...S.transcript, { role: "candidate", text: full, inProgress: true }]);
    },

    // The move for the reply to this transcript, or null (the interviewer then decides itself).
    async moveFor(transcript) {
      if (!P.enabled || !S.plan) return null;
      const last = transcript.at(-1);
      if (last?.role !== "candidate" || last.silence) return null; // silences: the interviewer handles them
      const text = answerText(transcript);
      if (P.cache.has(text)) return P.cache.get(text);
      const promise = (async () => {
        if (!P.options.length && P.seeding) await Promise.race([P.seeding, new Promise((r) => setTimeout(r, SEED_WAIT_MS))]);
        // The chooser is finishing a round right now: worth a short wait rather than guessing.
        if (P.stage === "choose" && P.choosing) await Promise.race([P.choosing, new Promise((r) => setTimeout(r, CHOOSER_WAIT_MS))]);
        if (!P.options.length) return null;
        let pick = P.choice?.pick ?? null;
        let source = pick == null ? "" : "chosen while they talked";
        let why = P.choice?.why || "";
        const options = P.options;
        // No choice yet, or words after the choice that could change it: a quick check.
        const tail = P.chosenOn && text.startsWith(P.chosenOn) ? text.slice(P.chosenOn.length) : text;
        const tailWords = tail.trim().split(/\s+/).filter(Boolean).length;
        const mightChange = tailWords > 0 && (ASKS.test(tail) || STUCK.test(tail) || tailWords > LONG_TAIL_WORDS);
        if (pick == null || mightChange) {
          const before = pick;
          try {
            const check = await Promise.race([
              call("check", { options, chosen: pick, transcript, seenText: P.chosenOn, balance: P.balance, recentMoves: P.recentMoves.slice(-4) }, "at the pause"),
              new Promise((_, rej) => setTimeout(() => rej(new Error("check took too long")), before == null ? PICK_TIMEOUT_MS : CHECK_TIMEOUT_MS)),
            ]);
            if (check.pick !== pick) why = check.why || why;
            pick = check.pick;
            source = before == null ? "picked at the pause (answer too short to finish planning)" : pick !== before ? "changed at the pause" : source;
          } catch (e) {
            console.warn("planner check:", e.message);
            if (pick == null) { pick = fallbackPick(options, P.balance, P.recentMoves); source = "fallback by the balance lean (no time to choose)"; }
          }
        }
        const o = options[pick];
        if (!o) return null;
        return { ...o, why: why || o.why, tone: P.choice?.tone || "", note: noteFor(o.uses), source, lean: P.balance?.lean || "" };
      })();
      P.cache.set(text, promise);
      return promise;
    },

    // A turn was spoken: remember the move, for variety.
    onTurn(final) {
      const kind = final?.planned ? (final.followed_plan ? final.planned : "own") : (final?.decision === "next_question" ? "new_area" : "own");
      P.recentMoves = [...P.recentMoves, kind].slice(-6);
    },
  };
}
