// The reply planner: instead of one large prompt weighing everything at once, the next
// interviewer turn is decided in small steps, most of them while the candidate is still
// talking, so the reasoning costs no waiting time:
//
//   reader   what did this answer give? (small, fast model, re-run as they talk)
//   options  3-5 possible next moves, each a different KIND (mid-size model)
//   chooser  which one, right now, and how to say it (the strongest model: the judgement)
//   check    at the pause: do the last words change the choice? (small, fast model)
//
// The interviewer (the "speaker", lib/prompts.js) then says the chosen move in its own words.

const env = process.env;
export const READER_MODEL = () => env.READER_MODEL || "qwen/qwen4-35b-a3b";
export const OPTIONS_MODEL = () => env.OPTIONS_MODEL || "anthropic/claude-haiku-5.5";
export const CHOOSER_MODEL = () => env.CHOOSER_MODEL || "anthropic/claude-sonnet-5.5";
export const CHECK_MODEL = () => env.CHECK_MODEL || "anthropic/claude-haiku-5.5";
export const BALANCE_MODEL = () => env.BALANCE_MODEL || "qwen/qwen4-35b-a3b";

// Fast settings: no hidden reasoning, and the quickest provider (measured: ~0.4-0.8 s).
export const FAST = { temperature: 0.2, reasoning: { enabled: false }, provider: { sort: "latency" } };

export const MOVES = {
  deeper: "follow something interesting they just said, further",
  human: "the human side: how it felt, whether they enjoyed it, what they're proud of, what was hardest, what they learned",
  step_back: "zoom out: why they chose it, the trade-offs, the team around them, what they'd do differently",
  look_ahead: "the future: what they'd like to work on if they could choose, where they want to grow, what excites them now",
  connect: "link to something they said earlier (a callback or an unexplored thread)",
  insight: "share an industry observation from the notes, then ask about their experience",
  tension: "gently raise something that doesn't quite fit an earlier answer",
  new_area: "move to a part of their background the team would like to hear about, with a natural bridge",
  answer_them: "they asked you something: answer it",
  room: "they're strained, stuck or quiet: reassure, slow down, make the next step easy",
  wrap_up: "time is up: thank them warmly and close",
};
const KINDS = Object.keys(MOVES);
// The two families the balance gate weighs: learning what the team needs, and the conversation.
export const FAMILY = {
  deeper: "evidence", tension: "evidence", new_area: "evidence",
  human: "conversation", look_ahead: "conversation", connect: "conversation", insight: "conversation", room: "conversation",
  step_back: "both", answer_them: "both", wrap_up: "both",
};

const PURPOSE = `This is a conversation, not an interrogation: a senior engineer talking with someone about their work and career, grounded in their profile (the projects they've done, the choices they made, what they enjoyed, what was hard, where they want to go). The team needs to learn some things, in the plan, but that comes naturally from a good conversation: people show how they think when they're comfortable and talking about something they care about. The candidate should leave feeling it was a good, human conversation.`;

const lines = (transcript = [], n = 6) =>
  transcript.slice(-n).map((t) => {
    const who = t.role === "interviewer" ? `INTERVIEWER${t.interrupted ? " (cut off)" : ""}` : "CANDIDATE";
    return `${who}${t.inProgress ? " (still speaking)" : ""}: ${t.silence ? `[silent for ${t.silentSec || 8} seconds]` : t.text}`;
  }).join("\n");

const str = (v, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");

// ---------------------------------------------------------------- reader

const READER_SYSTEM = `You read the candidate's latest answer in a live voice interview, often while they're still speaking, and note what it gives. You don't speak to anyone.

Return ONLY JSON:
{"answered": "yes|partly|no|not_yet", "new": "what's new in this answer, under 15 words, or ''", "hedging": true|false, "mood": "at_ease|steady|strained", "asked_interviewer": "a question they asked the interviewer, or ''", "topic_done": true|false, "hooks": ["up to 3 specific things in this answer worth following, under 12 words each"]}

- answered: did they answer what was asked? "not_yet" if they're still building up to it.
- hedging: "I think", "not sure", "I'd have to check", vague where you'd expect specifics.
- mood: from how they speak (length, hesitation, warmth, short clipped answers).
- topic_done: they've said what there is to say on this topic; more questions on it would get repetition.`;

export function readerMessages({ transcript = [] }) {
  return [
    { role: "system", content: READER_SYSTEM },
    { role: "user", content: `<recent_conversation>\n${lines(transcript, 4)}\n</recent_conversation>\nRead the latest candidate answer.` },
  ];
}

export function cleanReader(out = {}) {
  const pick = (v, ok, d) => (ok.includes(v) ? v : d);
  return {
    answered: pick(out.answered, ["yes", "partly", "no", "not_yet"], "partly"),
    new: str(out.new, 160),
    hedging: out.hedging === true,
    mood: pick(out.mood, ["at_ease", "steady", "strained"], "steady"),
    asked_interviewer: str(out.asked_interviewer, 200),
    topic_done: out.topic_done === true,
    hooks: (Array.isArray(out.hooks) ? out.hooks : []).map((h) => str(h, 120)).filter(Boolean).slice(0, 3),
  };
}

// ---------------------------------------------------------------- balance gate
// Decides, each turn, whether the next move should gather evidence, build the conversation,
// or either. The numbers are worked out here; the small model only has to weigh them.

export function balanceFacts({ plan = {}, coverage = [], elapsedMin = 0, durationMin = 20, tensions = [], reader = null, director = null, recentMoves = [], asked = [] }) {
  const cov = Object.fromEntries((coverage || []).map((c) => [c.focus_area_id, Number(c.evidence) || 0]));
  const areas = (plan.focus_areas || []).map((f) => ({ id: f.id, name: f.name, evidence: cov[f.id] ?? 0 }));
  const thin = areas.filter((a) => a.evidence < 2);
  const left = Math.max(0, durationMin - elapsedMin);
  const minutesPerThinArea = thin.length ? left / thin.length : null;
  const debt = !thin.length ? "none" : minutesPerThinArea < 3 ? "high" : minutesPerThinArea < 5 ? "medium" : "low";
  const phase = elapsedMin < Math.min(3, durationMin * 0.15) ? "warm-up" : elapsedMin >= durationMin * 0.7 ? "closing" : "middle";
  const last4 = recentMoves.slice(-4);
  const fam = (k) => FAMILY[k] || "both";
  const askedSet = new Set(asked);
  return {
    phase, minutesLeft: Number(left.toFixed(1)), debt,
    thinAreas: thin.map((a) => ({ ...a, unaskedQuestions: (plan.questions || []).filter((q) => q.focus_area_id === a.id && !askedSet.has(q.id)).length })),
    pendingTensions: (tensions || []).map((t) => ({ id: t.id, earlier: t.earlier, now: t.now })),
    mood: reader?.mood || null, hedging: reader?.hedging ?? null, topicDone: reader?.topic_done ?? null,
    comfort: director?.comfort || null,
    recentMix: { evidence: last4.filter((k) => fam(k) === "evidence").length, conversation: last4.filter((k) => fam(k) === "conversation").length, of: last4.length },
    recentMoves: last4,
  };
}

const BALANCE_SYSTEM = `You keep the balance in a live voice interview between two things the interviewer must do: LEARN what the hiring team needs (evidence: specifics, how they think, what they personally did, clearing up contradictions, covering every focus area before time runs out) and keep it a good, human CONVERSATION (comfort, rhythm, curiosity about the person, a two-way exchange). Too much evidence-hunting feels like an interrogation; too much conversation and the team learns too little. You don't speak to the candidate.

From the facts, decide what the NEXT move should lean towards:
- "evidence": the next move should gather evidence (go deeper, raise a contradiction, or move to a thin area).
- "conversation": the next move should build the conversation (the human side, looking ahead, connecting, sharing an observation, giving room).
- "either": both are fine right now.

Guidance, not rules:
- Warm-up: lean conversation, unless the answer clearly invites a follow-up.
- Strained, hedging a lot, or comfort strained: lean conversation, even with evidence debt. Exception: a pending contradiction is never raised on a strained candidate; wait.
- A pending contradiction and the candidate at ease or steady: lean evidence, must = raise it. Contradictions are the most important evidence: don't let one expire unraised.
- Medium or high evidence debt in the middle or closing phase: lean evidence, and if the current topic is done, must = cover the thinnest area that still has unasked questions.
- Three or more of the last four moves in one family, and the candidate is fine: lean the other way or either, so the rhythm varies.

Return ONLY JSON: {"lean": "evidence|conversation|either", "must": "raise <tension id>" | "cover <focus area id>" | "", "why": "under 20 words"}`;

export function balanceMessages(body) {
  const facts = balanceFacts(body);
  return [
    { role: "system", content: BALANCE_SYSTEM },
    { role: "user", content: `<facts>\n${JSON.stringify(facts, null, 1)}\n</facts>\nDecide the balance for the next move.` },
  ];
}

export function cleanBalance(out = {}, body = {}) {
  const lean = ["evidence", "conversation", "either"].includes(out.lean) ? out.lean : "either";
  let must = String(out.must || "").trim().toLowerCase();
  const tensionIds = new Set((body.tensions || []).map((t) => t.id));
  const areaIds = new Set((body.plan?.focus_areas || []).map((f) => f.id));
  const m = must.match(/^(raise|cover)\s+(\w+)$/);
  if (!m || (m[1] === "raise" && !tensionIds.has(m[2])) || (m[1] === "cover" && !areaIds.has(m[2]))) must = "";
  return { lean, must, why: str(out.why, 160) };
}

// ---------------------------------------------------------------- options

const OPTIONS_SYSTEM = `You suggest possible next moves for an interviewer in a live voice conversation. You don't speak to the candidate; another colleague will choose one.

${PURPOSE}

Kinds of move:
${KINDS.map((k) => `- ${k}: ${MOVES[k]}`).join("\n")}

Write 4 or 5 options, each a DIFFERENT kind, each one a real possibility for this exact moment:
- Always include one on the current topic (deeper or step_back) and one about the person (human or look_ahead).
- connect only with a callback or thread from the notes. tension only if a tension is in the notes. insight only if an industry observation is in the notes. new_area only to a plan question not yet asked: give its question_id. answer_them only if they asked the interviewer something. room when they seem strained, stuck or quiet. wrap_up only when little time is left.
- intent: what the interviewer would ask or say, in under 25 words, specific to what they actually said. Not the final wording. ONE question only: no "and how", "and what", no second question.
- Refer to the candidate as "they" (or by name), never "he" or "she": you don't know their pronouns.
- why: under 12 words.
- uses: the id of the note it uses (t1, c2, m3), or "".
- Prefer kinds that haven't been used in the recent moves: a conversation that keeps doing the same thing feels mechanical.

Balance (from a colleague who weighs evidence against conversation):
- lean "evidence": at least 3 options are evidence moves (deeper, tension, new_area, step_back), plus 1 conversation move.
- lean "conversation": at least 3 options are conversation moves (human, look_ahead, connect, insight, room, step_back), plus 1 evidence move.
- lean "either": a mix.
- must "raise t1": include a tension option using t1. must "cover fa2": include a new_area option to an unasked plan question in fa2, with its question_id.

Return ONLY JSON:
{"options": [{"kind": "...", "intent": "...", "why": "...", "uses": "", "question_id": ""}]}`;

export function optionsMessages({ plan = {}, transcript = [], asked = [], coverage = [], reader = null, notes = {}, director = null, elapsedMin = 0, durationMin = 20, pendingQuestion = "", balance = null, recentMoves = [] }) {
  const askedSet = new Set(asked);
  const cov = Object.fromEntries((coverage || []).map((c) => [c.focus_area_id, c.evidence]));
  const questions = (plan.questions || []).map((q) => `- ${q.id} (${q.focus_area_id}${askedSet.has(q.id) ? ", asked" : ""}): ${q.text}`).join("\n");
  const areas = (plan.focus_areas || []).map((f) => `- ${f.id} ${f.name}: evidence ${cov[f.id] ?? 0}/3`).join("\n");
  const n = notes || {};
  const noteLines = [
    ...(n.tensions || []).map((t) => `Tension (id ${t.id}): earlier "${t.earlier}", now "${t.now}". Suggested: "${t.suggested_line}"`),
    ...(n.callbacks || []).map((c) => `Callback (id ${c.id}): ${c.detail}. ${c.link}`),
    ...(n.market || []).map((m) => `Industry observation (id ${m.id}): ${m.insight}`),
    ...(n.threads || []).map((t) => `Unexplored thread: ${t}`),
  ];
  return [
    { role: "system", content: OPTIONS_SYSTEM },
    {
      role: "user",
      content: `<candidate>\n${str(plan.candidate_summary, 1200)}\n</candidate>
<plan_questions>\n${questions}\n</plan_questions>
<what_the_team_has_learned>\n${areas}\n</what_the_team_has_learned>
<time>${elapsedMin.toFixed(1)} of ${durationMin} minutes</time>
<recent_conversation>\n${lines(transcript, 6)}${pendingQuestion ? `\nINTERVIEWER (asking now): ${pendingQuestion}\nCANDIDATE: (hasn't answered yet: suggest moves for after their answer, whatever it is)` : ""}\n</recent_conversation>
<latest_answer_read>\n${reader ? JSON.stringify(reader) : "(not read yet)"}\n</latest_answer_read>
<notes_from_colleagues>\n${noteLines.join("\n") || "(none)"}\n</notes_from_colleagues>
<read_of_the_room>\n${director?.note ? `${director.note}${director.comfort ? ` (comfort: ${director.comfort})` : ""}` : "(none yet)"}\n</read_of_the_room>
<recent_moves>${recentMoves.length ? recentMoves.slice(-4).join(", ") : "(none yet)"}</recent_moves>
<balance>${balance ? `lean ${balance.lean}${balance.must ? `; must: ${balance.must}` : ""} (${balance.why})` : "either"}</balance>
Suggest the options.`,
    },
  ];
}

// One question per move, enforced here rather than trusted to the prompt: keep the intent up
// to its first question, and drop a second ask joined by ", and how/what/did…".
export function oneAsk(intent) {
  let t = String(intent || "").trim();
  const q = t.indexOf("?");
  if (q !== -1) t = t.slice(0, q + 1);
  const m = t.match(/^(.{20,}?),?\s+(and|or)\s+(how|what|why|where|when|which|who|did|does|do|is|was|were|are|has|have|had|can|could|would)\b/i);
  if (m) t = `${m[1].replace(/[,;:\s]+$/, "")}${t.endsWith("?") ? "?" : ""}`;
  return t;
}

export function cleanOptions(out = {}, plan = {}, body = {}) {
  const qids = new Set((plan.questions || []).map((q) => q.id));
  const seen = new Set();
  const options = (Array.isArray(out.options) ? out.options : [])
      .map((o) => ({
        kind: KINDS.includes(o.kind) ? o.kind : "",
        intent: oneAsk(str(o.intent, 220)),
        why: str(o.why, 120),
        uses: /^[tcm]\d+$/.test(String(o.uses || "")) ? String(o.uses) : "",
        question_id: qids.has(o.question_id) ? o.question_id : "",
      }))
      .filter((o) => o.kind && o.intent && !seen.has(o.kind) && seen.add(o.kind))
      .slice(0, 5);
  // The balance gate's "must" is guaranteed to be on the list, not left to the prompt.
  const must = body.balance?.must || "";
  const [verb, id] = must.split(" ");
  if (verb === "raise" && !options.some((o) => o.kind === "tension" && o.uses === id)) {
    const t = (body.notes?.tensions || []).find((x) => x.id === id);
    if (t) { if (options.length >= 5) options.pop(); options.unshift({ kind: "tension", intent: oneAsk(t.suggested_line), why: "a contradiction worth clearing up", uses: id, question_id: "", required: true }); }
  }
  if (verb === "cover") {
    const asked = new Set(body.asked || []);
    const hit = options.find((o) => o.kind === "new_area" && (plan.questions || []).some((q) => q.id === o.question_id && q.focus_area_id === id));
    if (hit) hit.required = true;
    else {
      const q = (plan.questions || []).find((x) => x.focus_area_id === id && !asked.has(x.id));
      if (q) { if (options.length >= 5) options.pop(); options.unshift({ kind: "new_area", intent: `Bridge to: ${q.text}`, why: "the team hasn't heard about this yet", uses: "", question_id: q.id, required: true }); }
    }
  }
  const tagged = options.map((o) => ({ ...o, family: FAMILY[o.kind] || "both" }));
  // Keep each kind once (an added must may duplicate one already there).
  const kinds = new Set();
  return { options: tagged.filter((o) => (kinds.has(o.kind) && !o.required ? false : kinds.add(o.kind))).slice(0, 5) };
}

// ---------------------------------------------------------------- chooser

const CHOOSER_SYSTEM = `You are the judgement of a senior interviewer in a live voice conversation: from a few possible next moves, you choose the one a thoughtful, experienced person would choose right now, and say how it should feel. You don't speak to the candidate.

${PURPOSE}

How to weigh it:
- A conversation has rhythm. Follow a topic for a while, then let it breathe. Mix specific questions with open, general ones ("How was that, working on it?", "If you could pick, what would you work on next?"). Several specific technical questions in a row start to feel like an exam.
- The natural pull is to dig one level deeper into the last sentence. Sometimes that's right: when the answer opened something new and interesting. If the topic is done, or the last follow-ups brought more detail but nothing new, deeper is the wrong move.
- If they hedge or reach the edge of what they know, don't push on that detail: move to ground they're comfortable on.
- Look at the recent moves: never choose "deeper" a third time in a row, and avoid repeating any kind three times in a row.
- The read of the room (how they're doing, the pace) is the best guide to the human side. If they're strained, room or an easy, human question beats anything demanding.
- Notes from colleagues (a callback, a thread, an industry observation, a tension) usually make the conversation feel more attentive than another generic follow-up, when they fit. Raise a tension only when it really matters and they're at ease.
- Keep an eye on time and on what the team still hasn't heard about, but let it guide, not drive: with little time left and areas untouched, moving on matters more.
- If they asked the interviewer something, answer_them almost always comes first.
- The balance (from a colleague who weighs evidence against conversation) tells you which family to lean towards this turn. Choose within that lean unless the candidate's state clearly says otherwise. An option marked REQUIRED is there because the balance asked for it: choose it unless they're strained or asked you something.

Refer to the candidate as "they" (or by name), never "he" or "she".

Return ONLY JSON:
{"pick": <index of the chosen option>, "why": "under 25 words", "tone": "how to say it, under 12 words (e.g. light and curious; brief, then ask). Never appreciative or affirming: the interviewer stays neutral about how they're doing."}`;

export function chooserMessages({ options = [], reader = null, director = null, recentMoves = [], elapsedMin = 0, durationMin = 20, coverage = [], plan = {}, transcript = [], turnsOnTopic = 0, balance = null }) {
  const cov = Object.fromEntries((coverage || []).map((c) => [c.focus_area_id, c.evidence]));
  const areas = (plan.focus_areas || []).map((f) => `${f.name}: ${cov[f.id] ?? 0}/3`).join("; ");
  return [
    { role: "system", content: CHOOSER_SYSTEM },
    {
      role: "user",
      content: `<recent_conversation>\n${lines(transcript, 4)}\n</recent_conversation>
<latest_answer_read>\n${reader ? JSON.stringify(reader) : "(not read yet)"}\n</latest_answer_read>
<read_of_the_room>\n${director?.note ? `${director.note}${director.comfort ? ` (comfort: ${director.comfort})` : ""}` : "(none yet)"}\n</read_of_the_room>
<where_we_are>
Time: ${elapsedMin.toFixed(1)} of ${durationMin} minutes
Interviewer turns on the current topic: ${turnsOnTopic}
Recent moves, oldest first: ${recentMoves.length ? recentMoves.join(", ") : "(none yet)"}${(() => { let n = 0; for (let i = recentMoves.length - 1; i >= 0 && recentMoves[i] === "deeper"; i--) n++; return n >= 2 ? `\nThe last ${n} moves were all "deeper": choose a different kind now.` : ""; })()}
What the team has heard about (0-3): ${areas}
</where_we_are>
<balance>${balance ? `lean ${balance.lean}${balance.must ? `; must: ${balance.must}` : ""} (${balance.why})` : "either"}</balance>
<options>
${options.map((o, i) => `${i}. ${o.kind} [${o.family || FAMILY[o.kind] || "both"}]${o.required ? " REQUIRED" : ""}: ${o.intent}  (why: ${o.why})`).join("\n")}
</options>
Choose.`,
    },
  ];
}

export function cleanChoice(out = {}, n = 0) {
  const pick = Number.isInteger(out.pick) && out.pick >= 0 && out.pick < n ? out.pick : 0;
  return { pick, why: str(out.why, 200), tone: str(out.tone, 100) };
}

// ---------------------------------------------------------------- final check (at the pause)

const CHECK_SYSTEM = `The candidate in a live voice interview has just finished an answer. A next move was chosen while they were still talking, by a colleague with better judgement than you, from these options. Your only job is to catch the rare case where the END of the answer (the words after the choice was made) makes that move wrong.

Change the choice ONLY if, in those last words, the candidate:
- asked the interviewer a question (pick answer_them if it's an option),
- sounded upset, stuck or lost (pick room if it's an option),
- said something that makes the chosen move impossible or awkward (for example, they already answered what it would ask).
Do NOT change it because there's an interesting detail that could be followed: going deeper is not a reason to change. When in doubt, keep it.
If no move was chosen yet (the answer was too short for your colleague to finish), pick one yourself, by these rules in order:
1. If they asked the interviewer something, answer_them. If they sounded stuck or upset, room.
2. An option marked REQUIRED, if it still fits what they said.
3. Follow the balance lean: "evidence" means deeper, tension, new_area or step_back; "conversation" means human, look_ahead, connect, insight, room or step_back.
4. Not deeper if the last two moves were deeper. A short, complete answer usually means the topic has given what it will: moving on or turning to the person often beats digging further.

Return ONLY JSON: {"pick": <index>, "changed": true|false, "why": "under 15 words"}`;

// seenText: the part of the answer the chooser had already seen; the rest is new.
export function checkMessages({ options = [], chosen = null, transcript = [], seenText = "", balance = null, recentMoves = [] }) {
  const last = transcript.at(-1);
  const full = last?.role === "candidate" ? String(last.text || "") : "";
  const newWords = seenText && full.startsWith(seenText) ? full.slice(seenText.length).trim() : "";
  return [
    { role: "system", content: CHECK_SYSTEM },
    {
      role: "user",
      content: `<recent_conversation>\n${lines(transcript, 3)}\n</recent_conversation>
${chosen == null ? "" : `<words_after_the_choice>${newWords || full}</words_after_the_choice>\n`}<options>\n${options.map((o, i) => `${i}. ${o.kind}${o.required ? " REQUIRED" : ""}: ${o.intent}`).join("\n")}\n</options>
<chosen>${chosen == null ? "none yet: pick one by the rules" : `${chosen} (${options[chosen]?.kind})`}</chosen>${chosen == null ? `
<balance>${balance ? `lean ${balance.lean}${balance.must ? `; must: ${balance.must}` : ""}` : "either"}</balance>
<recent_moves>${recentMoves.length ? recentMoves.slice(-4).join(", ") : "(none yet)"}</recent_moves>` : ""}`,
    },
  ];
}

export function cleanCheck(out = {}, n = 0, chosen = null) {
  const pick = Number.isInteger(out.pick) && out.pick >= 0 && out.pick < n ? out.pick : (chosen ?? 0);
  return { pick, changed: pick !== chosen, why: str(out.why, 140) };
}
