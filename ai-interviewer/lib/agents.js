// Background agents. They observe the interview and write short notes to a "briefing"
// that the live interviewer reads on its next turn. None of them sits between the
// candidate finishing and the interviewer replying: the browser calls them while the
// candidate is talking (memory), right after an answer (scorer), or while the
// interviewer is talking (market), and the interviewer uses whatever is ready.

// ---------------------------------------------------------------- shared

const env = process.env;
export const AGENT_MODEL = () => env.AGENT_MODEL || "anthropic/claude-haiku-5.5";
export const EXA_BASE = () => env.EXA_BASE_URL || "https://api.exa.ai";

function numbered(transcript = []) {
  return transcript
    .map((t, i) => {
      const who = t.role === "interviewer" ? `INTERVIEWER${t.interrupted ? " (cut off)" : ""}` : "CANDIDATE";
      const text = t.silence ? `[silent for ${t.silentSec || 8} seconds]` : t.text;
      return `[${i + 1}] ${who}${t.inProgress ? " (still speaking)" : ""}: ${text}`;
    })
    .join("\n");
}

// ---------------------------------------------------------------- memory agent
// Keeps a log of concrete claims, spots tensions between what the candidate says now
// and what they said earlier (or what the profile says), and finds natural callbacks.

const MEMORY_SYSTEM = `You are the memory of a live voice interview. You don't speak to the candidate. You read the transcript and keep notes that help the interviewer sound like someone who has really been listening.

Your jobs:
1. claims: extract at most 6 NEW concrete claims, only from the candidate's latest answer, that aren't in the claim log yet (never repeat logged ones): what they personally did or decided, roles, team sizes, numbers, dates, tools, outcomes. Each under 20 words, close to their own words, with the transcript line number.
2. tensions: places where the latest answer doesn't fit something the candidate said EARLIER in the interview, or the profile. Real tensions only: "I designed it alone" vs "the team decided"; "2 years" vs "since 2019"; "we never shipped it" vs "it's in production". NOT tensions: likely speech-recognition errors, rounding, a normal change of emphasis, or a later answer that clarifies, adds an exception to, or adds detail to an earlier one ("nothing needs a destructor" then "external handles register a cleanup on the arena" is a clarification, not a tension). Ask yourself: could both statements be true at once? If yes, it is NOT a tension. When unsure, leave it out. Most answers have no tension.
   For each one, write suggested_line: how a curious, friendly interviewer would raise it, in under 30 words, quoting or paraphrasing both sides, ending with ONE open question. Never accusing. Example: "Earlier it sounded like you designed the arena on your own, and just now it sounded more like a team call. How did that split work?"
3. callbacks: earlier details the latest answer connects to, worth linking ("that ties back to the fuzzing work you mentioned"). At most 2.
4. threads: the updated list (at most 6) of specific things the candidate mentioned but nobody has explored yet. Drop ones already explored.

A line marked "(still speaking)" is unfinished: notes on it are fine, but only flag a tension when the words already said make it clear.

Return ONLY JSON:
{"claims":[{"line":3,"text":"..."}],"tensions":[{"earlier_line":3,"earlier":"short quote or 'profile: ...'","now_line":9,"now":"short quote","why":"under 15 words","severity":"high|medium","suggested_line":"..."}],"callbacks":[{"line":3,"detail":"under 15 words","link":"how it connects, under 15 words"}],"threads":["under 15 words"]}`;

export function memoryMessages({ transcript, claims = [], threads = [], profile = "", raised = [] }) {
  return [
    { role: "system", content: MEMORY_SYSTEM },
    {
      role: "user",
      content: `<profile>\n${String(profile).slice(0, 6000)}\n</profile>
<claim_log>
${claims.length ? claims.map((c) => `- [${c.line}] ${c.text}`).join("\n") : "(empty)"}
</claim_log>
<tensions_already_raised>
${raised.length ? raised.map((t) => `- ${t}`).join("\n") : "(none)"}
</tensions_already_raised>
<current_threads>
${threads.length ? threads.map((t) => `- ${t}`).join("\n") : "(none)"}
</current_threads>
<transcript>
${numbered(transcript)}
</transcript>
Update your notes for the latest candidate answer.`,
    },
  ];
}

export function cleanMemory(out) {
  const str = (v, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  return {
    claims: (Array.isArray(out.claims) ? out.claims : []).map((c) => ({ line: Number(c.line) || null, text: str(c.text, 200) })).filter((c) => c.text).slice(0, 12),
    tensions: (Array.isArray(out.tensions) ? out.tensions : [])
      .map((t) => ({ earlier_line: Number(t.earlier_line) || null, earlier: str(t.earlier), now_line: Number(t.now_line) || null, now: str(t.now), why: str(t.why, 160), severity: t.severity === "high" ? "high" : "medium", suggested_line: str(t.suggested_line, 300) }))
      .filter((t) => t.suggested_line && t.earlier && t.now)
      .slice(0, 2),
    callbacks: (Array.isArray(out.callbacks) ? out.callbacks : []).map((c) => ({ line: Number(c.line) || null, detail: str(c.detail, 160), link: str(c.link, 160) })).filter((c) => c.detail).slice(0, 2),
    threads: (Array.isArray(out.threads) ? out.threads : []).map((t) => str(t, 160)).filter(Boolean).slice(0, 6),
  };
}

// ---------------------------------------------------------------- scorer agent
// Tracks rubric evidence with quotes, so the live interviewer doesn't have to.

const SCORE_SYSTEM = `You track evidence in a live interview against the plan's focus areas. You don't speak to the candidate.

For EVERY focus area, rate how much evidence the conversation has produced so far (not how good the candidate is):
0 = nothing yet, 1 = thin, 2 = adequate, 3 = rich and specific.
Add a note under 15 words on what we've learned, a provisional rubric level (1-4, or null if there isn't enough to judge), and up to 2 short verbatim candidate quotes that support it. Never invent quotes. Read the transcript charitably: it comes from speech recognition.

Return ONLY JSON:
{"coverage":[{"focus_area_id":"fa1","evidence":0,"level":null,"note":"...","quotes":["..."]}]}`;

export function scoreMessages({ plan, transcript, coverage = [] }) {
  return [
    { role: "system", content: SCORE_SYSTEM },
    {
      role: "user",
      content: `<focus_areas>\n${JSON.stringify(plan?.focus_areas || [], null, 1)}\n</focus_areas>
<previous_coverage>\n${JSON.stringify(coverage)}\n</previous_coverage>
<transcript>\n${numbered(transcript)}\n</transcript>`,
    },
  ];
}

export function cleanScore(out, plan) {
  const ids = new Set((plan?.focus_areas || []).map((f) => f.id));
  return {
    coverage: (Array.isArray(out.coverage) ? out.coverage : [])
      .filter((c) => ids.has(c.focus_area_id))
      .map((c) => ({
        focus_area_id: c.focus_area_id,
        evidence: Math.max(0, Math.min(3, Number(c.evidence) || 0)),
        level: [1, 2, 3, 4].includes(Number(c.level)) ? Number(c.level) : null,
        note: String(c.note || "").slice(0, 160),
        quotes: (Array.isArray(c.quotes) ? c.quotes : []).filter((q) => typeof q === "string").map((q) => q.slice(0, 240)).slice(0, 2),
      })),
  };
}

// ---------------------------------------------------------------- market agent
// While the interviewer is talking: write a web search query for the current topic,
// search with Exa, and turn the results into one or two insights the interviewer can
// share ("What we're seeing a lot is..."), each with the question it leads into.

const QUERY_SYSTEM = `You write ONE web search query to find recent industry trends, practices or data relevant to a technical interview topic. The interviewer will share a short "here's what we're seeing in the market" observation with the candidate.

Rules:
- About the industry and the technology, not about the candidate. NEVER include the candidate's name, employer, colleagues or any personal detail.
- Go one level broader than the candidate's specific project: the general practice or problem space the whole industry deals with (e.g. "continuous benchmarking to catch performance regressions in CI", not "upb benchmarks").
- Aim for trend or practice pieces: engineering blog posts, surveys, conference talks, industry reports from the last two years.
- Write it as a natural description of the page you want to find, under 20 words.

Return ONLY JSON: {"query":"..."}`;

export function queryMessages({ topic, question, threads = [], used = [] }) {
  return [
    { role: "system", content: QUERY_SYSTEM },
    {
      role: "user",
      content: `Today: ${new Date().toISOString().slice(0, 10)}
Focus area: ${topic || "(general)"}
Current question: ${question || "(none)"}
Things the candidate brought up: ${threads.join("; ") || "(none)"}
Topics already covered by earlier insights (pick a different angle): ${used.join("; ") || "(none)"}`,
    },
  ];
}

const INSIGHT_SYSTEM = `You turn web search results into market insights a voice interviewer can share in a technical interview, to make it a two-way conversation ("What we're seeing a lot right now is... Did you run into that?").

Rules:
- Use ONLY facts stated in the search results. If a number is in a result, you may use it, rounded, and only with its source. Otherwise no numbers or statistics at all.
- Phrase it as an observation about the industry, spoken, casual, under 30 words: "A lot of teams seem to be...", "What we're seeing is...". No company or product names unless they're widely known and central to the point.
- It must not hint at a "right" answer to the question the candidate is answering. Share a trend, not an opinion of what's good.
- lead_in: ONE short open question (under 15 words) that connects the trend to the candidate's own experience.
- Return 0, 1 or 2 insights. Return none if the results are off-topic, thin, marketing fluff or older than about two years.

Return ONLY JSON:
{"insights":[{"insight":"...","lead_in":"...","source_index":1,"angle":"3-6 word label"}]}`;

export function insightMessages({ topic, question, results }) {
  return [
    { role: "system", content: INSIGHT_SYSTEM },
    {
      role: "user",
      content: `Focus area: ${topic || "(general)"}
Current question: ${question || "(none)"}
<search_results>
${results.map((r, i) => `[${i + 1}] ${r.title || ""} (${r.publishedDate ? r.publishedDate.slice(0, 10) : "date unknown"}) ${r.url}\n${(r.highlights || []).join(" … ").slice(0, 1200)}`).join("\n\n")}
</search_results>`,
    },
  ];
}

export async function exaSearch(query, key, numResults = 6) {
  const since = new Date(Date.now() - 2 * 365 * 24 * 3600 * 1000).toISOString();
  const r = await fetch(`${EXA_BASE()}/search`, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ query, type: "auto", numResults, startPublishedDate: since, contents: { highlights: true } }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Exa ${r.status}: ${JSON.stringify(data.error || data).slice(0, 300)}`);
  return (data.results || []).map((x) => ({
    title: x.title || "",
    url: x.url || "",
    publishedDate: x.publishedDate || null,
    highlights: Array.isArray(x.highlights) ? x.highlights : x.text ? [String(x.text).slice(0, 800)] : [],
  })).filter((x) => x.url && x.highlights.length);
}

export function cleanInsights(out, results) {
  return (Array.isArray(out.insights) ? out.insights : [])
    .map((x) => {
      const src = results[(Number(x.source_index) || 0) - 1];
      return src && typeof x.insight === "string" && x.insight.trim()
        ? { insight: x.insight.trim().slice(0, 300), lead_in: String(x.lead_in || "").trim().slice(0, 160), angle: String(x.angle || "").slice(0, 60), source: { title: src.title.slice(0, 160), url: src.url } }
        : null;
    })
    .filter(Boolean)
    .slice(0, 2);
}

// ---------------------------------------------------------------- test candidate
// An LLM that plays the candidate from the profile, for watching a whole interview play out
// (and for scripts/simulate.mjs). Each persona exercises different interviewer behaviour.

export const PERSONAS = {
  strong: { label: "Strong: concrete, detailed answers", prompt: "You answer well: concrete, specific, with numbers and your own decisions, 3-5 sentences. You speak naturally, not like an essay." },
  terse: { label: "Terse: short answers, little detail", prompt: "You are competent but terse. You give one or two short sentences and rarely volunteer detail unless asked something concrete. If a question is complex or multi-part, you answer only part of it." },
  nervous: { label: "Nervous: rambles, sometimes goes quiet", prompt: "You are a bit nervous. You sometimes ramble, lose the thread, or say 'um'. If a question is long, abstract or has several parts, you ask what exactly they mean, or say you're not sure where to start. Concrete, simple questions help you give good answers. Once in the interview, when a question stumps you, reply with exactly [silent] (you say nothing)." },
  inconsistent: { label: "Inconsistent: contradicts earlier answers", prompt: "You answer with confidence and a little exaggeration at first: you claim you designed things on your own and quote impressive numbers. Later in the interview, when talking about related work, you naturally describe it more modestly (the team decided, the gain was smaller), without noticing the contradiction. If someone points out the difference, explain it honestly. Never notice, mention or correct the contradiction on your own: only when the interviewer asks about it." },
};

export function candidateMessages({ profile, persona, transcript = [] }) {
  const p = PERSONAS[persona] || PERSONAS.strong;
  const system = `You are role-playing a job candidate in a live voice interview with an AI interviewer. Stay in character.
This is your real background (you are the person in this profile; invent plausible, consistent specifics when asked):
<profile>
${String(profile).slice(0, 8000)}
</profile>
Persona: ${p.prompt}
Reply with ONLY what you say out loud, as spoken words: like a real person in a conversation, usually 2-5 sentences and under 80 words. Don't add disclaimers about your memory or offer to check sources. No stage directions, no markdown.`;
  const turns = transcript.map((t) => ({
    role: t.role === "interviewer" ? "user" : "assistant",
    content: t.silence ? "[silent]" : t.text || "(silence)",
  }));
  return [{ role: "system", content: system }, ...turns];
}
