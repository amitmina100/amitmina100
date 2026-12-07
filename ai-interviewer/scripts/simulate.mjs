// Conversation simulator for tuning the interviewer's questions.
//
// An LLM plays a candidate (several personas) against the real turn prompt, then an LLM
// judge scores every interviewer turn. Compare prompt versions on the same plan:
//
//   OPENROUTER_API_KEY=... node scripts/simulate.mjs --plan plan.json [--prompts lib/prompts.js] [--turns 7] [--out run.json]
//   OPENROUTER_API_KEY=... node scripts/simulate.mjs --plan-from public/sample-profile.txt   (generate a plan first)
//
// --agents runs the background agents between turns (memory: tensions and callbacks; scorer:
// coverage; market: insights from saved search results with --exa-fixture results.json),
// the same way the browser feeds them to the interviewer as a briefing.
//
// Prints per-persona transcripts and a summary: average question length, compound questions,
// and judge scores for specificity, ease of answering and naturalness.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]?.startsWith("--") ? true : all[i + 1] ?? true]] : a), []));
const KEY = process.env.OPENROUTER_API_KEY;
const BASE = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
const TURN_MODEL = process.env.TURN_MODEL || "anthropic/claude-sonnet-5.5";
// Candidate and judge use other models than the interviewer, so per-model rate limits don't collide.
const SIM_MODEL = process.env.SIM_MODEL || "anthropic/claude-haiku-5.5";
const JUDGE_MODEL = process.env.JUDGE_MODEL || "anthropic/claude-opus-5.5";
const PLAN_MODEL = process.env.PLAN_MODEL || "anthropic/claude-opus-5.5";
const TURNS = Number(args.turns || 7);
const prompts = await import(pathToFileURL(path.resolve(args.prompts || "lib/prompts.js")).href);
const agents = await import(pathToFileURL(path.resolve("lib/agents.js")).href);
const AGENT_MODEL = process.env.AGENT_MODEL || "anthropic/claude-haiku-5.5";

async function chat(model, messages, { temperature = 0.7, maxTokens = 1500, effort = "low" } = {}) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(effort ? { reasoning: { effort } } : {}) }),
    });
    if (r.ok) return (await r.json()).choices[0].message.content || "";
    if (attempt < 8 && (r.status === 429 || r.status >= 500)) { await new Promise((s) => setTimeout(s, r.status === 429 ? 8000 * (attempt + 1) : 1500)); continue; }
    throw new Error(`${r.status} ${(await r.text()).slice(0, 300)}`);
  }
}
const tag = (t, n) => (t.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)) || [])[1]?.trim() || "";
const json = (t) => JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
const safeJson = (t) => { try { return json(t); } catch { return {}; } };

const PERSONAS = {
  strong: "You answer well: concrete, specific, with numbers and your own decisions, 3-6 sentences. You speak naturally, not like an essay.",
  terse: "You are competent but terse. You give one or two short sentences and rarely volunteer detail unless asked something concrete. If a question is complex or multi-part, you answer only part of it.",
  inconsistent: "You answer with confidence and a little exaggeration at first: you claim you designed things on your own and quote impressive numbers. Later in the interview, when talking about related work, you naturally describe it more modestly (the team decided, the gain was smaller), without noticing the contradiction. If someone points out the difference, explain it honestly.",
  nervous: "You are a bit nervous. You sometimes ramble, lose the thread, or say 'um'. If a question is long, abstract or has several parts, you ask what exactly they mean, or say you're not sure where to start. Concrete, simple questions help you give good answers.",
};

const CANDIDATE_SYSTEM = (profile, persona) => `You are role-playing a job candidate in a live voice interview with an AI interviewer. Stay in character.
This is your real background (you are the person in this profile; invent plausible, consistent specifics when asked):
<profile>
${profile}
</profile>
Persona: ${persona}
Reply with ONLY what you say out loud, as spoken words. No stage directions.`;

async function simulate(plan, profile, personaName) {
  const transcript = [{ role: "interviewer", text: plan.opening, decision: "opening" }];
  let coverage = [], threads = [], current = plan.questions[0]?.id, followUps = 0;
  const asked = new Set([current]);
  const B = { claims: [], tensions: [], raised: [], callbacks: [], market: [], lastShare: -99, ids: 0 };
  const fixture = args["exa-fixture"] ? JSON.parse(fs.readFileSync(args["exa-fixture"], "utf8")).results : null;
  for (let i = 0; i < TURNS; i++) {
    const convo = transcript.map((t) => ({ role: t.role === "interviewer" ? "user" : "assistant", content: t.text || "(silence)" }));
    const answer = await chat(SIM_MODEL, [{ role: "system", content: CANDIDATE_SYSTEM(profile, PERSONAS[personaName]) }, ...convo], { temperature: 0.9, maxTokens: 400 });
    transcript.push({ role: "candidate", text: answer.trim() });
    if (i === TURNS - 1) break;
    let briefing = {};
    if (args.agents) {
      const mem = agents.cleanMemory(safeJson(await chat(AGENT_MODEL, agents.memoryMessages({ transcript, claims: B.claims, threads, profile, raised: B.raised }), { temperature: 0.2, maxTokens: 2500 })));
      B.claims.push(...mem.claims);
      if (B.raised.length < 2) for (const t of mem.tensions) B.tensions = [...B.tensions, { ...t, id: `t${++B.ids}` }].slice(-2);
      B.callbacks = mem.callbacks.map((c) => ({ ...c, id: `c${++B.ids}` }));
      if (mem.threads.length) threads = mem.threads;
      coverage = agents.cleanScore(safeJson(await chat(AGENT_MODEL, agents.scoreMessages({ plan, transcript, coverage }), { temperature: 0.2, maxTokens: 2500 })), plan).coverage;
      if (fixture && !B.market.length && i >= 1) {
        const q = plan.questions.find((x) => x.id === current);
        B.market = agents.cleanInsights(safeJson(await chat(AGENT_MODEL, agents.insightMessages({ topic: "", question: q?.text, results: fixture }), { temperature: 0.2 })), fixture).map((m) => ({ ...m, id: `m${++B.ids}` }));
      }
      const answers = transcript.filter((t) => t.role === "candidate").length;
      briefing = {
        tensions: B.raised.length < 2 ? B.tensions.slice(-1) : [],
        callbacks: B.callbacks.slice(0, 1),
        market: answers - B.lastShare >= 3 && answers >= 2 ? B.market.slice(-1) : [],
      };
    }
    const out = await chat(TURN_MODEL, prompts.turnMessages({
      plan, transcript, coverage, threads, briefing,
      meta: { elapsedMin: i * 2, durationMin: 20, currentQuestionId: current, followUpsOnCurrent: followUps, maxFollowUps: 2, askedQuestionIds: [...asked] },
    }));
    const decision = tag(out, "decision"), say = tag(out, "say");
    let state = {}; try { state = json(tag(out, "state")); } catch {}
    if (!args.agents && state.coverage) coverage = state.coverage;
    if (!args.agents && Array.isArray(state.threads)) threads = state.threads;
    const used = Array.isArray(state.used) ? state.used : [];
    for (const u of used) {
      const t = B.tensions.find((x) => x.id === u);
      if (t) { B.raised.push(t.suggested_line); B.tensions = B.tensions.filter((x) => x !== t); }
      if (B.market.some((m) => m.id === u)) { B.market = B.market.filter((m) => m.id !== u); B.lastShare = transcript.filter((x) => x.role === "candidate").length; }
    }
    if (decision === "follow_up") followUps++;
    if (decision === "next_question") { followUps = 0; if (state.question_id) { current = state.question_id; asked.add(current); } }
    transcript.push({ role: "interviewer", text: say, decision, used });
  }
  return transcript;
}

// ---------- metrics
const words = (s) => s.split(/\s+/).filter(Boolean).length;
const questionPart = (s) => { const q = s.split(/(?<=[.!])\s+/).filter((x) => x.includes("?")); return q.length ? q.join(" ") : s; };
const compound = (s) => {
  const q = questionPart(s);
  return (q.match(/\?/g) || []).length > 1 || /,\s*(and|or)\s+(what|how|why|which|where|when|did|do|was|were|is|would)\b/i.test(q) || /\?\s*(and|or)\b/i.test(q);
};

const JUDGE = `You review questions asked by an AI interviewer in a spoken interview. For each INTERVIEWER turn marked [#n], rate:
- one_ask: true if it asks exactly one thing (no compound or multi-part question)
- specific (1-5): anchored on a concrete detail from the profile or the candidate's answers, not generic
- easy_to_start (1-5): a candidate could start answering immediately from memory, without parsing a complex setup
- natural (1-5): sounds like a skilled human interviewer in conversation, follows from what was just said
- right_level (1-5): difficulty fits the previous answer (simpler after a weak/short answer, deeper after a strong one)
- callback (1-5 or null): ONLY if the turn refers back to something the candidate said earlier (a contradiction or a link) or shares an industry observation: how natural, fair and well-timed it felt. Otherwise null.
Also report missed_contradictions: the number of clear contradictions in the candidate's answers that the interviewer never asked about.
Return ONLY JSON: {"turns":[{"n":1,"one_ask":true,"specific":4,"easy_to_start":4,"natural":4,"right_level":4,"callback":null,"note":"<10 words"}],"missed_contradictions":0}`;

async function judge(transcript) {
  let n = 0;
  const lines = transcript.map((t) => t.role === "interviewer" ? `[#${++n}] INTERVIEWER (${t.decision}): ${t.text}` : `CANDIDATE: ${t.text}`).join("\n");
  const out = await chat(JUDGE_MODEL, [{ role: "system", content: JUDGE }, { role: "user", content: lines }], { temperature: 0, maxTokens: 3000, effort: "medium" });
  const j = json(out);
  j.turns.missed = j.missed_contradictions || 0;
  return j.turns;
}

// ---------- main
const profile = fs.readFileSync(args.profile || "public/sample-profile.txt", "utf8");
let plan;
if (args["plan-from"]) {
  const text = await chat(PLAN_MODEL, prompts.planMessages({ profile: fs.readFileSync(args["plan-from"], "utf8"), durationMin: 20 }), { temperature: 0.4, maxTokens: 6000, effort: null });
  plan = json(text);
  if (args["save-plan"]) fs.writeFileSync(args["save-plan"], JSON.stringify(plan, null, 1));
} else plan = JSON.parse(fs.readFileSync(args.plan, "utf8"));

if (args["plan-only"]) {
  for (const q of plan.questions) console.log(`- (${words(q.text)}w${compound(q.text) ? ", COMPOUND" : ""}) ${q.text}`);
  console.log("opening:", plan.opening);
  process.exit(0);
}

const personas = (args.personas || "strong,terse,nervous").split(",");
const runs = [];
for (const p of personas) { const t = await simulate(plan, profile, p); runs.push({ persona: p, transcript: t, scores: await judge(t) }); }
const all = [];
for (const r of runs) {
  console.log(`\n=== ${r.persona}`);
  let n = 0;
  for (const t of r.transcript) {
    if (t.role !== "interviewer") { console.log(`   C: ${t.text.slice(0, 160).replace(/\n/g, " ")}${t.text.length > 160 ? "…" : ""}`); continue; }
    const s = r.scores[n++] || {};
    if (t.decision !== "opening") all.push({ ...s, words: words(questionPart(t.text)), compound: compound(t.text) });
    console.log(`I [${t.decision}${t.used?.length ? ` used ${t.used.join(",")}` : ""}] (${words(questionPart(t.text))}w${compound(t.text) ? ", compound" : ""} | spec ${s.specific} easy ${s.easy_to_start} nat ${s.natural} lvl ${s.right_level}${s.callback ? ` cb ${s.callback}` : ""}) ${t.text}`);
  }
  console.log(`   missed contradictions: ${r.scores.missed}`);
}
const avg = (k) => (all.reduce((a, x) => a + (Number(x[k]) || 0), 0) / all.length).toFixed(2);
const summary = {
  turns: all.length,
  avgQuestionWords: avg("words"),
  compoundPct: Math.round((100 * all.filter((x) => x.compound || x.one_ask === false).length) / all.length),
  specific: avg("specific"), easyToStart: avg("easy_to_start"), natural: avg("natural"), rightLevel: avg("right_level"),
  callbacks: all.filter((x) => x.callback).length,
  callbackQuality: (all.filter((x) => x.callback).reduce((a, x) => a + x.callback, 0) / (all.filter((x) => x.callback).length || 1)).toFixed(2),
  missedContradictions: runs.reduce((a, r) => a + (r.scores.missed || 0), 0),
};
console.log("\nSUMMARY", JSON.stringify(summary));
if (args.out) fs.writeFileSync(args.out, JSON.stringify({ summary, runs }, null, 1));
