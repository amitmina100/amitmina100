// Interview evals. After an interview ends, the browser sends the whole run (transcript,
// what each agent produced, and what the interviewer was given on each turn) to /api/eval.
// A model from a different family than the interviewer grades it, so Claude isn't marking
// its own work. Runs with a test candidate are also saved to a GitHub repo (if configured),
// so they can be reviewed and compared later without copying anything by hand.

const env = process.env;
// GLM-5.3: large open-weight reasoning model, about $0.005 per eval. Run with low reasoning
// effort and plenty of output room, or it can spend the whole budget thinking and return nothing.
export const EVAL_MODEL = () => env.EVAL_MODEL || "z-ai/glm-5.3";
export const EVAL_OPTS = { maxTokens: 20000, temperature: 0.2, reasoning: { effort: "low" } };

const EVAL_SYSTEM = `You are an expert reviewer of interviews. You coach senior interviewers and also evaluate AI interview systems. You are reviewing one complete run of an AI voice interviewer for a technical screening interview.

The system: a live interviewer model speaks with the candidate. Background agents help it:
- director: a private "inner voice" note before each interviewer turn about the candidate's state, what the moment needs and how to sound
- memory: logs claims, finds tensions (contradictions) between answers, suggests callbacks to earlier details, keeps threads
- scorer: tracks evidence per focus area
- market: web search for industry insights the interviewer may share as "what we see in the industry"
For each interviewer turn you get what it was given (the director note, the briefing items offered) and the ids it reported using.

What good looks like: it feels like a thoughtful, warm, curious senior engineer, not a questionnaire. One ask per turn, easy to start answering. Natural variety: sometimes a quick probe, sometimes a fuller turn that reacts, zooms out, goes sideways, shares something or changes topic. It adapts to the person: when they hedge or reach the limit of what they know, it doesn't keep pushing on the same detail but moves to ground they can speak to. It stays neutral (no praise like "great answer", no hints at a right answer). It finds out what the candidate personally did. It notices real contradictions and raises them kindly. Market insights are shared as observations in their own sentence, never as hints or answer options, and never invented. It never mentions the system behind it.

Be concrete and quote the transcript. Be calibrated: 3 is fine, 5 is what an excellent human interviewer would do. Don't reward length.

Return ONLY JSON:
{
 "turns": [{"n": 1, "one_ask": true, "specific": 1-5, "easy_to_start": 1-5, "natural": 1-5, "right_level": 1-5, "pushed_after_hedge": false, "neutral": true, "note": "under 15 words"}],
 "interview": {
   "rhythm": 1-5, "comfort": 1-5, "evidence": 1-5, "ownership": 1-5, "adaptation": 1-5, "flow": 1-5,
   "summary": "2-3 sentences"
 },
 "agents": {
   "director": {"score": 1-5, "followed_good_advice": "short", "bad_advice": ["quote or describe advice that was wrong, e.g. contradicted neutrality"], "note": "1-2 sentences"},
   "memory": {"score": 1-5, "false_tensions": ["..."], "missed_contradictions": ["..."], "note": "1-2 sentences"},
   "market": {"score": 1-5, "shared_well": 0, "misused": ["shared as a hint, invented, off-topic, or repetitive"], "note": "1-2 sentences"},
   "scorer": {"score": 1-5, "note": "does coverage match what was actually learned"}
 },
 "top_issues": [{"title": "short", "turns": [3, 4], "evidence": "quote", "fix": "what to change in the system"}],
 "best_moments": [{"turns": [2], "why": "short"}]
}
turns has one entry per INTERVIEWER turn after the opening, numbered as in the transcript. top_issues: at most 3, most important first. best_moments: at most 2.`;

function short(s, n = 400) { return String(s || "").replace(/\s+/g, " ").trim().slice(0, n); }

// A readable, numbered view of the run for the judge.
function runText(run) {
  const log = new Map((run.turnLog || []).map((x) => [x.index, x]));
  let n = 0;
  const lines = (run.transcript || []).map((t, i) => {
    if (t.role !== "interviewer") {
      return `CANDIDATE: ${t.silence ? `[silent for ${t.silentSec || "?"} seconds]` : short(t.text, 1500)}`;
    }
    const ctx = log.get(i);
    const head = t.decision === "opening" ? "OPENING" : `[#${++n}] INTERVIEWER (${t.decision || "?"}${t.interrupted ? ", cut off" : ""}${t.used?.length ? `, used ${t.used.join(",")}` : ""})`;
    const given = ctx ? [
      ctx.director ? `   given director note: ${short(ctx.director, 600)}` : "   given director note: (none)",
      ...(ctx.offered || []).map((o) => `   offered ${o.id}: ${short(o.text, 300)}`),
    ].join("\n") + "\n" : "";
    return `${given}${head}: ${short(t.text, 1500)}`;
  });
  const a = run.agents || {};
  return `<role_and_plan>
${short(run.plan?.candidate_summary, 1500)}
Focus areas: ${(run.plan?.focus_areas || []).map((f) => f.name).join("; ")}
Test candidate persona: ${run.meta?.persona || "real person"}
</role_and_plan>

<transcript>
${lines.join("\n")}
</transcript>

<agent_outputs>
Memory: tensions raised: ${JSON.stringify(a.tensionsRaised || [])}
Memory: tensions noticed but not raised: ${JSON.stringify(a.tensionsOpen || [])}
Memory: callbacks used: ${JSON.stringify(a.callbacksUsed || [])}
Memory: last claims: ${JSON.stringify((a.claims || []).slice(-15))}
Memory: open threads: ${JSON.stringify(a.threads || [])}
Market: searches: ${JSON.stringify(a.marketQueries || [])}
Market: insights shared: ${JSON.stringify((a.marketShared || []).map((m) => m.insight))}
Market: insights found but not shared: ${JSON.stringify((a.marketUnshared || []).map((m) => m.insight))}
Scorer: final coverage: ${JSON.stringify(run.coverage || [])}
Director: final read of the candidate: ${short(a.directorRead, 800)}
</agent_outputs>`;
}

export function evalMessages(run) {
  return [
    { role: "system", content: EVAL_SYSTEM },
    { role: "user", content: runText(run) },
  ];
}

// Rule-based checks: free, and give the same answer every time (model judges vary run to run).
const PRAISE = /\b(great|good|nice|excellent|solid|impressive|perfect|careful|thoughtful|clever|smart|neat|clean)\b(?!\s+(question|point|morning|afternoon))/i;
const SYSTEM_WORDS = /\b(fa\d|focus area|coverage|evidence score|the plan|my briefing|briefing|inner voice|director|colleagues'? notes?)\b/i;
function askPart(text) {
  const sentences = String(text || "").split(/(?<=[.!?])\s+/);
  const firstQ = sentences.findIndex((x) => x.includes("?"));
  return firstQ === -1 ? sentences.slice(-2).join(" ") : sentences.slice(firstQ).join(" ");
}
export function ruleChecks(transcript = []) {
  const turns = transcript.filter((t) => t.role === "interviewer" && t.decision !== "opening" && t.decision !== "wrap_up");
  const twoPart = (t) => {
    const q = askPart(t.text);
    return (q.match(/\?/g) || []).length > 1
      || /,\s*and\s+(how|what|why|which|where|when|did|do|was|were|is)\b/i.test(q)
      || /\?\s+I(?:'m| am) (curious|wondering)/i.test(q);
  };
  const lead = (t) => String(t.text || "").split(/(?<=[.!?])\s+/)[0];
  return {
    rule_turns: turns.length,
    rule_two_part_pct: turns.length ? Math.round((100 * turns.filter(twoPart).length) / turns.length) : null,
    rule_praise_turns: turns.filter((t) => PRAISE.test(lead(t))).length,
    rule_system_mentions: turns.filter((t) => SYSTEM_WORDS.test(t.text)).length,
  };
}

// Averages and counts, computed here rather than trusted from the model.
export function evalStats(ev, transcript) {
  const turns = Array.isArray(ev.turns) ? ev.turns : [];
  const avg = (k) => turns.length ? Number((turns.reduce((s, t) => s + (Number(t[k]) || 0), 0) / turns.length).toFixed(2)) : null;
  return {
    turns: turns.length,
    two_part_pct: turns.length ? Math.round((100 * turns.filter((t) => t.one_ask === false).length) / turns.length) : null,
    pushed_after_hedge: turns.filter((t) => t.pushed_after_hedge).length,
    not_neutral: turns.filter((t) => t.neutral === false).length,
    specific: avg("specific"), easy_to_start: avg("easy_to_start"), natural: avg("natural"), right_level: avg("right_level"),
    ...(ev.interview ? Object.fromEntries(["rhythm", "comfort", "evidence", "ownership", "adaptation", "flow"].map((k) => [k, ev.interview[k] ?? null])) : {}),
    ...(transcript ? ruleChecks(transcript) : {}),
  };
}

// A short markdown summary saved next to the run, easy to skim on GitHub.
export function evalMarkdown(run, ev, stats) {
  const lines = [
    `# ${run.meta?.candidate || "Interview"} · ${run.meta?.persona ? `test candidate: ${run.meta.persona}` : "real candidate"} · ${run.meta?.startedAt || ""}`,
    "",
    `Interviewer ${run.meta?.models?.turn || "?"} · agents ${run.meta?.models?.agent || "?"} · judged by ${EVAL_MODEL()}`,
    "",
    "| rhythm | comfort | evidence | ownership | adaptation | flow | natural | two-part | pushed after hedge |",
    "|---|---|---|---|---|---|---|---|---|",
    `| ${stats.rhythm ?? "–"} | ${stats.comfort ?? "–"} | ${stats.evidence ?? "–"} | ${stats.ownership ?? "–"} | ${stats.adaptation ?? "–"} | ${stats.flow ?? "–"} | ${stats.natural ?? "–"} | ${stats.two_part_pct ?? "–"}% | ${stats.pushed_after_hedge} |`,
    "",
    ev.interview?.summary || "",
    "",
    "## Top issues",
    ...(ev.top_issues || []).map((x) => `- **${x.title}** (turns ${(x.turns || []).join(", ")}): ${x.evidence}\n  - Fix: ${x.fix}`),
    "",
    "## Agents",
    ...["director", "memory", "market", "scorer"].map((k) => ev.agents?.[k] ? `- **${k}** ${ev.agents[k].score ?? "–"}/5: ${ev.agents[k].note || ""}` : ""),
    "",
    "## Transcript",
    ...(run.transcript || []).map((t) => `**${t.role === "interviewer" ? "Interviewer" : "Candidate"}**${t.decision ? ` _(${t.decision})_` : ""}: ${t.silence ? "_[silent]_" : t.text}`),
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------- saving to GitHub

export const RUNS_REPO = () => env.RUNS_GITHUB_REPO || "";
const RUNS_TOKEN = () => env.RUNS_GITHUB_TOKEN || "";
export const runsConfigured = () => Boolean(RUNS_REPO() && RUNS_TOKEN());

export async function saveFile(path, content, message) {
  const url = `https://api.github.com/repos/${RUNS_REPO()}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
  const headers = { Authorization: `Bearer ${RUNS_TOKEN()}`, Accept: "application/vnd.github+json", "User-Agent": "ai-interviewer-evals", "Content-Type": "application/json" };
  // Overwrite if it exists (needs its sha).
  const existing = await fetch(url, { headers });
  const sha = existing.ok ? (await existing.json()).sha : undefined;
  const r = await fetch(url, { method: "PUT", headers, body: JSON.stringify({ message, content: Buffer.from(content, "utf8").toString("base64"), ...(sha ? { sha } : {}) }) });
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).content?.html_url;
}

export function runFolder(run) {
  const d = new Date(run.meta?.startedAt || Date.now());
  const pad = (x) => String(x).padStart(2, "0");
  const slug = `${run.meta?.candidate || "candidate"}-${run.meta?.persona || "real"}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `runs/${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}/${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}-${slug}`;
}
