// Question pool, with one shared vocabulary of tags (the glossary below) used by every part:
//
//   background brain (while the candidate talks, side by side): five sources each suggest
//     fully formed questions, tagged with their own tags from the glossary
//       memory    follow-up · callback · mismatch · decisions · technical skills
//       director  motivation · challenges · teamwork · ambitions
//       profile   career · education · projects
//       market    industry · company
//       plan      role · <area>
//   forward brain:
//     live understanding (after each answer, transcript only): tagged lines of what the
//       conversation has shown, and what it hasn't
//     reader (at the pause, fast): tags the last question and answer
//   pick (at the pause, fast): reconciles the forward brain with the options; the chosen
//     question is spoken exactly as written
//
// No sorting in code. Code only keeps each question to one ask, drops questions tagged outside
// their source's tags, and drops near-duplicates.

const env = process.env;
export const SUGGEST_MODEL = () => env.POOL_SUGGEST_MODEL || "anthropic/claude-haiku-5.5";
export const UNDERSTAND_MODEL = () => env.POOL_UNDERSTAND_MODEL || "anthropic/claude-sonnet-5.5";
export const READER_MODEL = () => env.POOL_READER_MODEL || "deepseek/deepseek-v4.1-flash";
export const PICK_MODEL = () => env.POOL_PICK_MODEL || "deepseek/deepseek-v4.1-flash";

const str = (v, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const lines = (transcript = [], n = 0) =>
  (n ? transcript.slice(-n) : transcript).map((t) => {
    const who = t.role === "interviewer" ? `INTERVIEWER${t.interrupted ? " (cut off)" : ""}` : "CANDIDATE";
    return `${who}${t.inProgress ? " (still speaking)" : ""}: ${t.silence ? `[silent for ${t.silentSec || 8} seconds]` : t.text}`;
  }).join("\n");

// One question per entry: keep up to the first question mark, and drop a second ask joined by
// ", and how/what/did…".
export function oneAsk(text) {
  let t = String(text || "").trim();
  const q = t.indexOf("?");
  if (q !== -1) t = t.slice(0, q + 1);
  const m = t.match(/^(.{20,}?),?\s+(and|or)\s+(how|what|why|where|when|which|who|did|does|do|is|was|were|are|has|have|had|can|could|would)\b/i);
  if (m) t = `${m[1].replace(/[,;:\s]+$/, "")}?`;
  return t;
}

// ---------------------------------------------------------------- the shared vocabulary

export const GLOSSARY = `GLOSSARY OF TAGS
- [follow-up]: more on what they just said in their last answer: a detail, an example, what happened next.
- [callback]: something they said earlier in the interview that nobody followed up.
- [mismatch]: two things they said don't match and it hasn't been cleared up. Ask it gently, never as a gotcha, and only while they're at ease.
- [decisions]: why or how they decided something: the options they had, the trade-offs they weighed, what they'd do differently now.
- [technical skills]: how deep their technical knowledge goes: tools, languages, systems, how things work under the hood.
- [motivation]: what drives them: what they enjoy in their work, what they're proud of, why they chose this field.
- [challenges]: what was hard for them: problems, failures, mistakes, and what they learned.
- [teamwork]: how they work with other people: collaboration, disagreement, code review, convincing others, mentoring.
- [ambitions]: what they want next: the work they'd choose, where they want to grow.
- [career]: their other roles and companies, and why they moved between them.
- [education]: what they studied, and how it shaped the way they work.
- [projects]: other projects or open-source work of theirs that hasn't come up yet.
- [industry]: where their industry is going, what's changing in it, and how they see it.
- [company]: how their company or its customers work, and their experience of it.
- [role · <area>]: a skill this role needs that the team has little or no evidence on yet, e.g. [role · low-level debugging].`;

export const TAGS = ["follow-up", "callback", "mismatch", "decisions", "technical skills", "motivation", "challenges", "teamwork", "ambitions", "career", "education", "projects", "industry", "company"];
const cleanTag = (t) => String(t || "").replace(/^\[|\]$/g, "").trim().toLowerCase();

// ---------------------------------------------------------------- background brain: the sources

const RULES = `Each question must be ready to say out loud: one question only (no "and how…", no second question), under 30 words, plain spoken English, specific to this candidate, neutral (never praise or rate them). Start with the question itself or a short bridge: no "Thanks", no reaction to their answer. Refer to the candidate as "they" or by name, never "he" or "she".`;

const sourceSystem = (who, n, tags, extra = "") => `You are ${who}, in a live voice interview. Suggest ${n} questions the interviewer could ask next. Tag each with exactly one of these tags from the glossary: ${tags.map((t) => `[${t}]`).join(", ")}.${extra ? `\n${extra}` : ""}
${RULES}
Return ONLY JSON: {"questions": [{"tag": "...", "q": "..."${n === "1" ? ', "question_id": "the plan question id"' : ', "uses": "id of the note it uses, or empty"'}}]}

${GLOSSARY}`;

export const SOURCES = {
  memory: {
    tags: ["follow-up", "callback", "mismatch", "decisions", "technical skills"],
    system: sourceSystem("the part of an interviewer's mind that remembers everything the candidate said", "2 or 3", ["follow-up", "callback", "mismatch", "decisions", "technical skills"],
      "A [callback] question must go back to something from an earlier topic of the interview, not the one being discussed now. A [mismatch] question only for something in the notes that doesn't fit and hasn't been cleared up. If you use a note, give its id in \"uses\"."),
  },
  director: {
    tags: ["motivation", "challenges", "teamwork", "ambitions"],
    system: sourceSystem("the part of an interviewer's mind that pays attention to the candidate as a person", "2", ["motivation", "challenges", "teamwork", "ambitions"]),
  },
  profile: {
    tags: ["career", "education", "projects"],
    system: sourceSystem("the part of an interviewer's mind that holds the candidate's whole background in view", "2", ["career", "education", "projects"],
      "Conversations tend to stay on whatever came up first; your job is breadth. From <background>, pick parts of their background that haven't come up in the conversation yet. Ask about their experience and choices, never about a company's news or troubles."),
  },
  market: {
    tags: ["industry", "company"],
    system: sourceSystem("the part of an interviewer's mind that knows the candidate's industry and companies", "1 or 2", ["industry", "company"],
      "Share a short, specific observation from the industry notes (give the id in \"uses\") or the company and industry briefing, then ask for their experience or their view. Without either, keep the observation general and certainly true. Never ask about a company's news or troubles."),
  },
  plan: {
    tags: ["role"],
    system: sourceSystem("the part of an interviewer's mind that keeps track of what the hiring team still needs to hear about", "1", ["role · <area>"],
      "From the plan, pick the area with the least evidence that still has an unasked question, and write that question with a short, natural bridge from the conversation. With less than a third of the interview left, the most important area the team still has no evidence on. Tag it [role · <the area's name>] and give the plan question id."),
  },
};

export function suggestMessages({ source, profile = "", plan = {}, transcript = [], notes = {}, director = null, asked = [], coverage = [], profileMap = "", briefing = "", elapsedMin = 0, durationMin = 20 }) {
  const s = SOURCES[source];
  const parts = [`<profile>\n${str(profile, 12000) || str(plan.candidate_summary, 1500)}\n</profile>`];
  if (source === "profile") parts.push(`<background>\n${str(profileMap, 6000) || "(use the profile)"}\n</background>`);
  if (source === "market" && briefing) parts.push(`<company_and_industry_briefing>\n${str(briefing, 4000)}\n</company_and_industry_briefing>`);
  if (source === "plan") {
    const askedSet = new Set(asked);
    const cov = Object.fromEntries((coverage || []).map((c) => [c.focus_area_id, c.evidence]));
    parts.push(`<time>${Number(elapsedMin).toFixed(1)} of ${durationMin} minutes used</time>`);
    parts.push(`<plan>\nFocus areas:\n${(plan.focus_areas || []).map((f) => `- ${f.id} ${f.name}: evidence ${cov[f.id] ?? 0}/3`).join("\n")}\nQuestions:\n${(plan.questions || []).map((q) => `- ${q.id} (${q.focus_area_id}${askedSet.has(q.id) ? ", already asked" : ""}): ${q.text}`).join("\n")}\n</plan>`);
  }
  if (source === "memory") {
    const n = [
      ...(notes.tensions || []).map((t) => `Doesn't fit (id ${t.id}): earlier "${t.earlier}", now "${t.now}". A friendly way to ask: "${t.suggested_line}"`),
      ...(notes.callbacks || []).map((c) => `Earlier detail (id ${c.id}): ${c.detail}. ${c.link}`),
      ...(notes.threads || []).map((t) => `Unexplored thread: ${t}`),
    ];
    parts.push(`<notes>\n${n.join("\n") || "(none)"}\n</notes>`);
  }
  if (source === "market") parts.push(`<industry_notes>\n${(notes.market || []).map((m) => `(id ${m.id}) ${m.insight}`).join("\n") || "(none)"}\n</industry_notes>`);
  if (source === "director" && director?.note) parts.push(`<read_of_the_room>${director.note}${director.comfort ? ` (comfort: ${director.comfort})` : ""}</read_of_the_room>`);
  parts.push(`<transcript>\n${lines(transcript, 16)}\n</transcript>\nSuggest the questions.`);
  return [{ role: "system", content: s.system }, { role: "user", content: parts.join("\n") }];
}

// A suggested question starts with the question (or a short bridge), never with thanks or a rating.
const OPENER = /^(?:(?:thanks|thank you|great|good|nice|interesting|okay|ok|right|got it|that makes sense|makes sense)[^.!,:;—-]*[.!,:;—-]\s*)+/i;
const stripOpener = (q) => { const t = q.replace(OPENER, "").trim(); return t ? t[0].toUpperCase() + t.slice(1) : q; };

// Keeps only questions tagged with their source's own tags. A plan question's tag is
// "role · <area name>", from its plan question's focus area.
export function cleanSuggest(out = {}, source, plan = {}) {
  const s = SOURCES[source];
  const byId = Object.fromEntries((plan.questions || []).map((q) => [q.id, q]));
  const areaName = (id) => (plan.focus_areas || []).find((f) => f.id === id)?.name || "";
  return {
    source,
    questions: (Array.isArray(out.questions) ? out.questions : [])
      .map((q) => {
        let tag = cleanTag(q.tag);
        if (source === "plan") {
          const pq = byId[q.question_id];
          const area = (pq && areaName(pq.focus_area_id)) || tag.replace(/^role\s*·?\s*/, "");
          tag = tag.startsWith("role") || pq ? `role · ${area.toLowerCase()}` : "";
        } else if (!s.tags.includes(tag)) tag = "";
        return {
          q: oneAsk(stripOpener(str(q.q, 300))),
          tag,
          uses: /^[tcm]\d+$/.test(String(q.uses || "")) ? String(q.uses) : "",
          question_id: byId[q.question_id] ? q.question_id : "",
        };
      })
      .filter((q) => q.tag && q.q.length > 8)
      .slice(0, 3),
  };
}

// ---------------------------------------------------------------- forward brain: live understanding

const UNDERSTAND_SYSTEM = `You keep the interviewer's forward brain: the live understanding of the candidate, from this conversation only. You get only the transcript; don't add anything that wasn't said in it.

Write one line per item, in exactly this form:
[<tag>] <shown | not shown yet | open thread | doesn't fit yet>: a short note, under 15 words, in their words where you can

Use one tag from the glossary per line.
- "shown": what the conversation has clearly shown.
- "not shown yet": what the team would want to know that hasn't come up; cover the tags the conversation hasn't touched.
- "open thread": something they mentioned in an earlier topic of the interview, not the one being discussed now, that nobody followed up (tag it [callback]).
- "doesn't fit yet": two things they said that don't match and haven't been cleared up (tag it [mismatch]); leave it out if they already explained it.
Write 6 to 10 lines, shown first. No other text.

${GLOSSARY}`;

export function understandMessages({ transcript = [] }) {
  return [
    { role: "system", content: UNDERSTAND_SYSTEM },
    { role: "user", content: `<transcript>\n${lines(transcript)}\n</transcript>` },
  ];
}

// ---------------------------------------------------------------- forward brain: the reader

const DID = ["opened something new", "added detail", "repeated", "didn't answer", "asked you something"];
const READER_SYSTEM = `You are part of the interviewer's forward brain. You read the last exchange of a live voice interview, after what the conversation had shown before it. Using the glossary, give:
- "question_tag": the one tag that best says what the interviewer's question was about
- "answer_tag": the one tag that best says what the candidate's answer was about
- "answer_did": compared with everything before it, one of: ${DID.join(" · ")} (an answer that goes further into a topic the conversation already had is "added detail")
Reply with ONLY JSON: {"question_tag": "", "answer_tag": "", "answer_did": ""}

${GLOSSARY}`;

export function readerMessages({ transcript = [] }) {
  const lastA = transcript.at(-1);
  const qi = transcript.map((t) => t.role).lastIndexOf("interviewer");
  const before = transcript.slice(0, Math.max(0, qi));
  return [
    { role: "system", content: READER_SYSTEM },
    { role: "user", content: `<before>\n${lines(before, 12) || "(nothing yet)"}\n</before>\nINTERVIEWER: ${transcript[qi]?.text || ""}\nCANDIDATE: ${lastA?.role === "candidate" ? lastA.text : ""}` },
  ];
}

export function cleanReader(out = {}) {
  const tag = (t) => { const c = cleanTag(t); return TAGS.includes(c) || c.startsWith("role") ? c : ""; };
  return { question_tag: tag(out.question_tag), answer_tag: tag(out.answer_tag), answer_did: DID.includes(String(out.answer_did || "").toLowerCase()) ? String(out.answer_did).toLowerCase() : "added detail" };
}

// ---------------------------------------------------------------- pick

const PICK_SYSTEM = `You decide the next question in a live voice interview.

You have two brains feeding you:
- Your forward brain tells you what is happening now: the live understanding of the candidate (what the conversation has shown so far, and what it hasn't), and the reader's read of the last question and their answer.
- Your background brain gives you options: questions it prepared while the candidate was talking.

Reconcile the two. Given the live understanding and the last question and answer, pick the option that will show the team the most they don't yet know about the candidate, while following naturally from what they just said.

Both brains tag everything with the same tags, explained in the glossary below. Use them to match what the forward brain says is happening, or missing, with the options the background brain offers.

If their answer added detail or repeated, don't pick [follow-up], [callback], [decisions] or [technical skills]: pick from the other tags, to fill something the forward brain marks not shown yet.

Reply with ONLY JSON: {"pick": "option N"}

${GLOSSARY}`;

export function pickMessages({ pool = [], understanding = "", transcript = [], reader = {} }) {
  const lastA = transcript.at(-1);
  const lastQ = [...transcript].reverse().find((t) => t.role === "interviewer");
  const forward = [
    "Forward brain",
    str(understanding, 3000) || "(nothing shown yet: this is their first answer)",
    `Last question [${reader.question_tag || "?"}]: ${lastQ?.text || ""}`,
    `Their answer [${reader.answer_tag || "?"}] ${reader.answer_did || ""}: ${lastA?.role === "candidate" ? lastA.text : ""}`,
  ].join("\n");
  const background = ["Background brain", ...pool.map((o, i) => `[option ${i + 1} · ${o.tag}] ${o.q}`)].join("\n");
  return [{ role: "system", content: PICK_SYSTEM }, { role: "user", content: `${forward}\n\n${background}` }];
}

// The pick, checked: "option N" -> that question, spoken exactly as written.
export function cleanPick(out = {}, pool = []) {
  const n = Number(String(out.pick || "").match(/\d+/)?.[0]);
  const o = pool[n - 1];
  if (!o) return null;
  return { pick: o.id, n, from: o.from, tag: o.tag, question: o.q, uses: o.uses || "", question_id: o.question_id || "", say: o.q };
}
