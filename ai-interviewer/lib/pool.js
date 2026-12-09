// Question pool: the interviewer's background mind suggests fully formed questions, and the
// interviewer chooses one.
//
//   sources (while the candidate talks, side by side):
//     director  the person: what they enjoyed, what was hard, motivation, what next
//     memory    what they said: deeper on a detail, a link to earlier, something that doesn't fit
//     market    what's happening in the industry, then their experience
//     plan      what the team still needs to hear about (the next plan question, with a bridge)
//   live understanding (after each answer): what the conversation so far has shown about the candidate
//   pick (at the pause): the interviewer chooses one question, and writes a short link to it
//
// No sorting in code: every question goes to the interviewer. Code only keeps each question to
// one ask, and drops a link that rates the candidate.

const env = process.env;
export const SUGGEST_MODEL = () => env.POOL_SUGGEST_MODEL || "anthropic/claude-haiku-5.5";
export const UNDERSTAND_MODEL = () => env.POOL_UNDERSTAND_MODEL || "anthropic/claude-sonnet-5.5";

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

// ---------------------------------------------------------------- sources

const RULES = `Each question must be fully formed, ready to say out loud. Start with the question itself (or a short bridge if it changes topic): no "Thanks", no reaction to their answer. One question only (no "and how…", no second question), under 30 words, plain spoken English, specific to this candidate, neutral (never praise or rate them). Refer to the candidate as "they" or by name, never "he" or "she".`;

export const SOURCES = {
  director: {
    tags: ["person", "another area"],
    system: `You are the part of an interviewer's mind that pays attention to the candidate as a person, in a live voice interview. Suggest 2 questions the interviewer could ask next: about them as a person (what they enjoyed, what was hard for them, why they made a choice, how they work with others, what they'd like to do next), or about another part of their profile that hasn't come up yet. Tag each "person" or "another area".
${RULES}
Return ONLY JSON: {"questions": [{"q": "...", "tag": "person|another area", "why": "under 10 words"}]}`,
  },
  memory: {
    tags: ["deeper", "connect"],
    system: `You are the part of an interviewer's mind that remembers everything the candidate said, in a live voice interview. Suggest 2 or 3 questions the interviewer could ask next: going deeper into a specific concept, decision or detail they just mentioned (tag "deeper"), or linking to something they said earlier, or gently, curiously asking about something that doesn't fit what they said before (tag "connect"). If you use one of the notes, give its id in "uses".
${RULES}
Return ONLY JSON: {"questions": [{"q": "...", "tag": "deeper|connect", "why": "under 10 words", "uses": ""}]}`,
  },
  market: {
    tags: ["deeper", "another area"],
    system: `You are the part of an interviewer's mind that knows what's happening in the industry, in a live voice interview. Suggest 1 or 2 questions that share a short observation about how teams work on this today, then ask about the candidate's experience. Use the industry notes (give the id in "uses") or the company and industry briefing; otherwise keep the observation general and certainly true. The observation can be about the current topic, or about the industries the candidate has worked in. Ask about their experience, never about a company's news or troubles. Tag "deeper" if it's about the current topic, "another area" if it opens a new one.
${RULES}
Return ONLY JSON: {"questions": [{"q": "...", "tag": "deeper|another area", "why": "under 10 words", "uses": ""}]}`,
  },
  profile: {
    tags: ["another area", "person"],
    system: `You are the part of an interviewer's mind that holds the candidate's whole background in view, in a live voice interview: every role and company, their education, projects, career moves. Conversations tend to stay on whatever came up first; your job is breadth. From <background>, pick parts of their background that haven't come up in the conversation yet, and suggest 2 general, human questions about them, e.g. "What was your time at X like?", "What made you move from X to Y?", "How did what you studied shape the way you work?". Ask about their experience and choices, never about the company's news or troubles. Tag "another area" for a role, project or skill; "person" for a career choice or what drives them.
${RULES}
Return ONLY JSON: {"questions": [{"q": "...", "tag": "another area|person", "why": "under 10 words"}]}`,
  },
  plan: {
    tags: ["another area"],
    system: `You are the part of an interviewer's mind that keeps track of what the hiring team still needs to hear about, in a live voice interview. From the plan, pick the most useful question that hasn't been asked or covered yet (prefer areas with little evidence), and write it with a short, natural bridge from the conversation. With less than a third of the interview left, suggest the most important area the team still has no evidence on. Suggest 1 question, tag "another area", and give its plan question id.
${RULES}
Return ONLY JSON: {"questions": [{"q": "...", "tag": "another area", "why": "under 10 words", "question_id": "q3"}]}`,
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

export function cleanSuggest(out = {}, source, plan = {}) {
  const s = SOURCES[source];
  const qids = new Set((plan.questions || []).map((q) => q.id));
  return {
    source,
    questions: (Array.isArray(out.questions) ? out.questions : [])
      .map((q) => ({
        q: oneAsk(stripOpener(str(q.q, 300))),
        tag: s.tags.includes(q.tag) ? q.tag : s.tags[0],
        why: str(q.why, 100),
        uses: /^[tcm]\d+$/.test(String(q.uses || "")) ? String(q.uses) : "",
        question_id: qids.has(q.question_id) ? q.question_id : "",
      }))
      .filter((q) => q.q.length > 8)
      .slice(0, 3),
  };
}

// ---------------------------------------------------------------- understanding

const UNDERSTAND_SYSTEM = `This is the interviewer's live understanding of the candidate: what the conversation so far has shown, and nothing else. You get only the transcript of the interview so far; don't add anything that wasn't said in it.

From the transcript, describe the candidate as they've come across: their skills, how deep their knowledge goes and where it thins out, how they think and work, and their personality. Then note what the conversation hasn't shown yet (for example how they handle disagreement, what drives them, how they work with others). Write plain prose, under 200 words. Refer to the candidate as "they" or by name.`;

export function understandMessages({ transcript = [] }) {
  return [
    { role: "system", content: UNDERSTAND_SYSTEM },
    { role: "user", content: `<transcript>\n${lines(transcript)}\n</transcript>` },
  ];
}

// ---------------------------------------------------------------- pick (the interviewer)

const PICK_SYSTEM = `You are an interviewer in a live voice conversation. Your job is to have a real, deep conversation with the candidate, understand their profile (their work, projects, skills and who they are), and gather what the team needs to evaluate them. Your interviewing is evaluated afterwards against a rubric.

While the candidate was talking, your mind was working in the background and came up with possible next questions, in <options>. You're also given your live understanding of the candidate, from the conversation so far (<live_understanding>), and the last question you asked and their answer.

Based on your live understanding of the person and their last answer, choose the best possible next question from the options. Ask yourself whether another question on the same thread would show you something new about them, or whether it would go unnecessarily deeper. Often a different direction (another part of their work, or them as a person) reveals more about the candidate than one more detail on the same story.

The question you choose is asked exactly as written. Before it, you may write a short link (at most 15 words) so it sounds like a conversation: a few words picking up one specific thing from their last answer, or, if you're changing direction, a short bridge ("Let's step back from the code for a moment."). The link is optional: when the question already follows naturally, or already starts with a bridge, leave it empty. Don't summarise their answer back to them, and don't start every turn the same way. The link describes, it doesn't rate: "Three days to get a repro, that's a long hunt." not "That's a smart approach." Never use words that judge what they said or did: great, good, nice, neat, smart, solid, rigorous, interesting, impressive, makes sense, fair, clear. Never thank them. The link must not contain a question. Never mention anything behind the scenes: the options, notes, plan or understanding.

If they asked you something, answer it briefly in the link (for compensation, hiring decisions, timelines or policy: a person on the team will follow up). If none of the options fit, pick "own" and write one question in "own".

Reply with ONLY JSON: {"pick": "option id, or own", "link": "", "own": "", "why": "a few words"}`;

export function pickMessages({ pool = [], understanding = "", transcript = [], elapsedMin = 0, durationMin = 20 }) {
  const lastA = transcript.at(-1);
  const lastQ = [...transcript].reverse().find((t) => t.role === "interviewer");
  return [
    { role: "system", content: PICK_SYSTEM },
    {
      role: "user",
      content: `<live_understanding>\n${str(understanding, 3000) || "(not formed yet: the conversation has just started)"}\n</live_understanding>
<last_question>${lastQ?.text || ""}</last_question>
<last_answer>${lastA?.role === "candidate" ? lastA.text : ""}</last_answer>
<options>\n${pool.map((o) => `${o.id} · ${o.from} · ${o.tag} · ${o.q}`).join("\n")}\n</options>`,
    },
  ];
}

const RATING = /\b(great|good|nice|neat|smart|clever|solid|rigorous|useful|interesting|impressive|healthy|excellent|perfect|strong|insightful|clear|makes sense|fair|thanks|thank you|love|well done|pretty)\b/i;

// The interviewer's choice, checked: the question exactly as written; a link only if it doesn't rate.
export function cleanPick(out = {}, pool = []) {
  const o = pool.find((x) => x.id === out.pick);
  const own = !o ? oneAsk(str(out.own, 300)) : "";
  const question = o ? o.q : own;
  let link = str(out.link, 200);
  const linkDropped = link && (RATING.test(link) || link.includes("?")) ? link : "";
  if (linkDropped) link = "";
  return {
    pick: o ? o.id : own ? "own" : "",
    from: o?.from || "own", tag: o?.tag || "own",
    question, link, linkDropped, why: str(out.why, 160),
    uses: o?.uses || "", question_id: o?.question_id || "",
    say: [link, question].filter(Boolean).join(" "),
  };
}
