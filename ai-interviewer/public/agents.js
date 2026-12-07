// Background agents (browser side). They run alongside the conversation and keep a short
// "briefing" that the live interviewer reads on its next turn. They never delay a reply:
// the interviewer uses whatever is ready when it's asked, and late results are used next turn.
//
//   memory  while the candidate talks (every few seconds of new speech) and after each
//           answer: claim log, tensions with earlier answers, callbacks, threads
//   score   after each answer: evidence per focus area, with quotes
//   market  while the interviewer talks: web search (Exa) -> an industry insight to share

import { api } from "./api.js";

const MAX_TENSIONS_RAISED = 2;   // per interview: more than that starts to feel like an interrogation
const TENSION_TTL_TURNS = 2;     // an unused tension goes stale after this many interviewer turns
const MARKET_EVERY_ANSWERS = 3;  // at most one shared insight per this many answers
const LIVE_MIN_NEW_WORDS = 12;   // re-run memory mid-answer after this much new speech
const LIVE_MIN_GAP_MS = 4000;

const norm = (t) => (t || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

export function createAgents({ S, elapsedMin, onChange = () => {} }) {
  const B = {
    claims: [],        // [{line, text}]
    tensions: [],      // [{id, ..., bornAt}] pending, not yet raised
    raised: [],        // tension lines already raised
    callbacks: [],     // [{id, detail, link}]
    market: [],        // [{id, insight, lead_in, angle, source, used}]
    marketAngles: [],
    lastMarketShareAt: -99, // candidate-answer count when an insight was last shared
    exa: null,         // null = unknown, false = not configured
    log: [],           // timings, for tuning
    // For the agent panel: activity per agent, and what was used.
    runs: { memory: { n: 0, ms: 0, running: false, error: "" }, score: { n: 0, ms: 0, running: false, error: "" }, market: { n: 0, ms: 0, running: false, error: "" } },
    lastQuery: "",
    raisedItems: [],   // tensions the interviewer raised
    shared: [],        // market insights the interviewer shared
    usedCallbacks: [],
    offered: { tensions: [], callbacks: [], market: [] }, // the briefing sent with the latest turn
  };
  let seq = 0, ids = 0, interviewerTurns = 0;
  const id = (p) => `${p}${++ids}`;
  const currentFocusArea = () => S.plan?.questions.find((x) => x.id === S.currentQuestionId)?.focus_area_id;
  const answers = () => S.transcript.filter((t) => t.role === "candidate" && !t.silence).length;

  async function post(path, body) {
    const name = body.agent || "market";
    const run = B.runs[name];
    const t0 = performance.now();
    run.running = true; onChange();
    try {
      const r = await api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      const ms = Math.round(performance.now() - t0);
      B.log.push({ path, agent: body.agent, ms, ok: r.ok });
      Object.assign(run, { n: run.n + 1, ms, error: r.ok ? "" : data.error || `error ${r.status}` });
      if (!r.ok) throw new Error(data.error || `${path} ${r.status}`);
      return data;
    } catch (e) {
      run.error = e.message;
      throw e;
    } finally {
      run.running = false;
      onChange();
    }
  }

  // ---------- memory
  let memInFlight = false, memQueued = null, liveWords = 0, liveAt = 0;

  function runMemory(transcript) {
    if (!S.active) return;
    if (memInFlight) { memQueued = transcript; return; }
    memInFlight = true;
    const mine = ++seq;
    post("/api/observe", { agent: "memory", transcript, claims: B.claims, threads: S.threads, profile: S.profile, raised: B.raised })
      .then((out) => { if (S.active) applyMemory(out, mine); })
      .catch((e) => console.warn("memory agent:", e.message))
      .finally(() => {
        memInFlight = false;
        if (memQueued) { const t = memQueued; memQueued = null; runMemory(t); }
      });
  }

  let appliedSeq = 0;
  function applyMemory(out, mine) {
    if (mine < appliedSeq) return;
    appliedSeq = mine;
    const known = new Set(B.claims.map((c) => norm(c.text)));
    for (const c of out.claims) if (!known.has(norm(c.text))) { B.claims.push(c); known.add(norm(c.text)); }
    B.claims = B.claims.slice(-60);
    if (B.raised.length < MAX_TENSIONS_RAISED) {
      const seen = new Set([...B.raised, ...B.tensions.map((t) => t.suggested_line)].map(norm));
      for (const t of out.tensions) {
        const dup = [...seen].some((s) => s && (s === norm(t.suggested_line) || norm(t.now) && s.includes(norm(t.now))));
        if (!dup) B.tensions.push({ ...t, id: id("t"), bornAt: interviewerTurns });
      }
      B.tensions = B.tensions.slice(-2);
    }
    B.callbacks = out.callbacks.map((c) => ({ ...c, id: id("c") }));
    if (out.threads.length || !S.threads.length) S.threads = out.threads;
    onChange();
  }

  // ---------- score
  let scoreInFlight = false, scoreQueued = false;
  function runScore() {
    if (!S.active) return;
    if (scoreInFlight) { scoreQueued = true; return; }
    scoreInFlight = true;
    post("/api/observe", { agent: "score", plan: S.plan, transcript: S.transcript, coverage: S.coverage })
      .then((out) => { if (S.active && out.coverage?.length) { S.coverage = out.coverage; onChange(); } })
      .catch((e) => console.warn("score agent:", e.message))
      .finally(() => { scoreInFlight = false; if (scoreQueued) { scoreQueued = false; runScore(); } });
  }

  // ---------- market
  let marketInFlight = false, lastMarketKey = "";
  function runMarket() {
    if (!S.active || B.exa === false || marketInFlight) return;
    if (B.market.filter((m) => !m.used && m.focusAreaId === currentFocusArea()).length >= 2) return;
    const q = S.plan.questions.find((x) => x.id === S.currentQuestionId);
    const fa = S.plan.focus_areas.find((f) => f.id === q?.focus_area_id);
    const key = `${q?.id}|${answers() >> 1}`; // new topic, or every couple of answers
    if (key === lastMarketKey) return;
    lastMarketKey = key;
    marketInFlight = true;
    post("/api/market", { topic: fa ? `${fa.name}: ${fa.why || ""}` : "", question: q?.text || "", threads: S.threads.slice(0, 4), used: B.marketAngles })
      .then((out) => {
        if (out.configured === false) { B.exa = false; return; }
        B.exa = true;
        if (out.query) B.lastQuery = out.query;
        for (const m of out.insights || []) {
          if (B.marketAngles.includes(m.angle)) continue;
          B.marketAngles.push(m.angle);
          B.market.push({ ...m, id: id("m"), used: false, focusAreaId: q?.focus_area_id });
        }
        B.market = B.market.filter((m) => !m.used).slice(-3);
        onChange();
      })
      .catch((e) => console.warn("market agent:", e.message))
      .finally(() => { marketInFlight = false; });
  }

  // ---------- public API
  return {
    state: B,

    reset() {
      Object.assign(B, { claims: [], tensions: [], raised: [], callbacks: [], market: [], marketAngles: [], lastMarketShareAt: -99, log: [], lastQuery: "", raisedItems: [], shared: [], usedCallbacks: [], offered: { tensions: [], callbacks: [], market: [] } });
      for (const r of Object.values(B.runs)) Object.assign(r, { n: 0, ms: 0, running: false, error: "" });
      seq = 0; appliedSeq = 0; ids = 0; interviewerTurns = 0; lastMarketKey = ""; liveWords = 0; liveAt = 0;
    },

    // Live transcript while the candidate talks: refresh memory every few seconds of new speech,
    // so a tension in this answer is usually flagged before they finish.
    onLiveText(text) {
      const words = norm(text).split(" ").filter(Boolean).length;
      if (words - liveWords < LIVE_MIN_NEW_WORDS || performance.now() - liveAt < LIVE_MIN_GAP_MS) return;
      liveWords = words; liveAt = performance.now();
      const full = S.answerPrefix ? `${S.answerPrefix} ${text}` : text;
      runMemory([...S.transcript, { role: "candidate", text: full, inProgress: true }]);
    },

    // A candidate answer was recorded.
    onAnswer() {
      liveWords = 0; liveAt = 0;
      const last = S.transcript.at(-1);
      if (last?.silence) return;
      runMemory(S.transcript.slice());
      runScore();
    },

    // The interviewer has its reply and is now speaking: search the web for the topic.
    onInterviewerSpeaking() { runMarket(); },

    // The interviewer's turn ended (fully or partly spoken). `used` = briefing ids it used.
    onInterviewerTurn(used = []) {
      interviewerTurns++;
      for (const u of used) {
        const t = B.tensions.find((x) => x.id === u);
        if (t) { B.raised.push(t.suggested_line); B.raisedItems.push(t); B.tensions = B.tensions.filter((x) => x !== t); }
        const m = B.market.find((x) => x.id === u);
        if (m) { m.used = true; B.shared.push(m); B.lastMarketShareAt = answers(); }
        const c = B.callbacks.find((x) => x.id === u);
        if (c) B.usedCallbacks.push(c);
      }
      B.tensions = B.tensions.filter((t) => interviewerTurns - t.bornAt <= TENSION_TTL_TURNS);
      B.market = B.market.filter((m) => !m.used);
      B.callbacks = B.callbacks.filter((c) => !used.includes(c.id));
      onChange();
    },

    // What the interviewer sees this turn. Kept small so the reply stays fast.
    briefing() {
      const last = S.transcript.at(-1);
      const struggling = last?.silence;
      const nearlyUp = elapsedMin() >= S.durationMin - 2;
      const tensions = struggling || B.raised.length >= MAX_TENSIONS_RAISED ? [] : B.tensions.slice(-1);
      const market = struggling || nearlyUp || answers() - B.lastMarketShareAt < MARKET_EVERY_ANSWERS || answers() < 2
        ? [] : B.market.filter((m) => !m.used && m.focusAreaId === currentFocusArea()).slice(-1);
      const strip = ({ id, earlier, now, suggested_line, detail, link, insight, lead_in }) => ({ id, earlier, now, suggested_line, detail, link, insight, lead_in });
      B.offered = { tensions, callbacks: B.callbacks.slice(0, 1), market };
      return { tensions: tensions.map(strip), callbacks: B.callbacks.slice(0, 1).map(strip), market: market.map(strip) };
    },

    // For the report: what the memory agent noticed.
    notes() {
      return { tensions_raised: B.raised, tensions_open: B.tensions.map((t) => `${t.earlier} / ${t.now}`), claims: B.claims.map((c) => c.text) };
    },
  };
}
