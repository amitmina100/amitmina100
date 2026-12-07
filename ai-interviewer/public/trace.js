// Agent traces: every model call made during an interview, with the exact prompt the model
// received, its raw output, timing, and what happened to the result (applied, stale,
// discarded…). Kept in this tab and broadcast to the traces window (traces.html), which can
// be opened at any time: on open it asks this tab for everything recorded so far.

const CHANNEL = "interview-traces";
const ch = typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null;

const T = { list: [], transcript: [], startedAt: 0, title: "", seq: 0 };
let exchangeOf = () => 0;
let elapsedSec = () => (T.startedAt ? (Date.now() - T.startedAt) / 1000 : 0);

const post = (msg) => { try { ch?.postMessage(msg); } catch (e) { console.warn("trace broadcast:", e.message); } };
const snapshot = () => ({ type: "snapshot", list: T.list, transcript: T.transcript, startedAt: T.startedAt, title: T.title });

ch?.addEventListener("message", (e) => {
  if (e.data?.type === "hello") post(snapshot());
  else if (e.data?.type === "ping") post({ type: "pong" });
});

export const traces = {
  // exchange(): which exchange a call belongs to = number of interviewer turns so far
  // (exchange n = the interviewer's question n, the answer to it, and the reply to that answer).
  reset({ title = "", exchange } = {}) {
    Object.assign(T, { list: [], transcript: [], startedAt: Date.now(), title, seq: 0 });
    if (exchange) exchangeOf = exchange;
    post(snapshot());
  },

  // Start a call. `info` = {agent, label, given, phase}. Returns an id for update().
  start(agent, info = {}) {
    const entry = {
      id: `x${++T.seq}`, agent, exchange: exchangeOf(), at: Number(elapsedSec().toFixed(1)),
      status: "running", ms: null, calls: [], result: null, ...info,
    };
    T.list.push(entry);
    post({ type: "add", entry });
    return entry.id;
  },

  update(id, patch) {
    const e = T.list.find((x) => x.id === id);
    if (!e) return;
    Object.assign(e, patch);
    post({ type: "update", id, patch: e });
  },

  transcript(t) {
    T.transcript = t.map(({ role, text, decision, interrupted, silence, atMin, used }) => ({ role, text, decision, interrupted, silence, atMin, used }));
    post({ type: "transcript", transcript: T.transcript });
  },

  all: () => T,
  json: () => JSON.stringify(snapshot(), null, 1),
};
