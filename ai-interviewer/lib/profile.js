// Candidate profile from links, and research on their companies and industries.
//
//   POST /api/profile  {linkedin, github}  -> a readable profile, built from public pages (Exa) and
//                                             the GitHub API, for you to review and edit
//   POST /api/research {profile}           -> a profile map (roles, education, projects, skills,
//                                             career moves) and a company & industry briefing (Exa)
//
// The profile map feeds the "profile" question source (breadth: parts of their background that
// haven't come up); the briefing feeds the market source; the understanding tracks the map.

const env = process.env;
const EXA_BASE = () => env.EXA_BASE_URL || "https://api.exa.ai";
const GITHUB_API = () => env.GITHUB_API_BASE || "https://api.github.com";
export const PROFILE_MODEL = () => env.PROFILE_MODEL || "anthropic/claude-sonnet-5.5";
export const MAP_MODEL = () => env.MAP_MODEL || "anthropic/claude-haiku-5.5";

const str = (v, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");

// ---------------------------------------------------------------- inputs

export function linkedinUrl(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  const m = s.match(/linkedin\.com\/(in|pub)\/([^/?#\s]+)/i);
  return m ? `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}` : "";
}

export function githubUser(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  const m = s.match(/github\.com\/([A-Za-z0-9-]{1,39})(?:[/?#]|$)/i);
  if (m) return m[1];
  return /^[A-Za-z0-9-]{1,39}$/.test(s) ? s : "";
}

// ---------------------------------------------------------------- fetching

export async function exaContents(urls, key) {
  const r = await fetch(`${EXA_BASE()}/contents`, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ urls, text: { maxCharacters: 15000 }, livecrawl: "fallback" }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Exa ${r.status}: ${JSON.stringify(data.error || data).slice(0, 300)}`);
  return (data.results || []).map((x) => ({ url: x.url || x.id || "", title: x.title || "", text: String(x.text || "") }));
}

export async function exaFind(query, key, { numResults = 4, sinceDays = 0 } = {}) {
  const body = { query, type: "auto", numResults, contents: { highlights: { numSentences: 4, highlightsPerUrl: 3 } } };
  if (sinceDays) body.startPublishedDate = new Date(Date.now() - sinceDays * 24 * 3600 * 1000).toISOString();
  const r = await fetch(`${EXA_BASE()}/search`, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Exa ${r.status}: ${JSON.stringify(data.error || data).slice(0, 300)}`);
  return (data.results || []).map((x) => ({
    title: x.title || "", url: x.url || "", published: x.publishedDate ? String(x.publishedDate).slice(0, 10) : "",
    text: (Array.isArray(x.highlights) ? x.highlights.join(" … ") : String(x.text || "")).slice(0, 1500),
  })).filter((x) => x.url && x.text);
}

// Public GitHub data: the account and its most recently updated own repositories.
export async function githubData(user, token) {
  const h = { Accept: "application/vnd.github+json", "User-Agent": "ai-interviewer", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const [u, repos] = await Promise.all([
    fetch(`${GITHUB_API()}/users/${encodeURIComponent(user)}`, { headers: h }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch(`${GITHUB_API()}/users/${encodeURIComponent(user)}/repos?sort=updated&per_page=40&type=owner`, { headers: h }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  if (!u && !repos) return null;
  const list = (Array.isArray(repos) ? repos : []).filter((x) => !x.fork)
    .sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0) || String(b.pushed_at).localeCompare(String(a.pushed_at)))
    .slice(0, 15)
    .map((x) => `- ${x.name}${x.language ? ` (${x.language})` : ""}, ${x.stargazers_count || 0} stars, last pushed ${String(x.pushed_at || "").slice(0, 10)}${x.description ? `: ${x.description}` : ""}`);
  const head = u ? [`GitHub account ${u.login}${u.name ? ` (${u.name})` : ""}`, u.bio && `Bio: ${u.bio}`, u.company && `Company: ${u.company}`, u.location && `Location: ${u.location}`, u.blog && `Website: ${u.blog}`, `Public repos: ${u.public_repos ?? "?"}, followers: ${u.followers ?? "?"}, on GitHub since ${String(u.created_at || "").slice(0, 4)}`].filter(Boolean) : [];
  return [...head, list.length ? `Own repositories (most starred / recent first):\n${list.join("\n")}` : ""].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------- the readable profile

const PROFILE_SYSTEM = `You write a candidate profile for an interviewer, from the raw text of the candidate's public pages (LinkedIn, GitHub). Use only facts that are in the sources: never invent or guess. If the sources disagree or something is unclear, say so briefly. If a source is clearly about a different person, ignore it and say so.

Write plain text in exactly these sections (leave out a section only if there's nothing for it):
NAME AND HEADLINE
LOCATION
SUMMARY (2-4 sentences: who they are professionally, from the sources)
EXPERIENCE (one entry per role, most recent first: Title · Company · dates; then 1-3 lines on what they did there)
EDUCATION (school, degree, field, years)
PROJECTS AND OPEN SOURCE (notable repositories or projects: name, what it is, language, stars)
SKILLS
OTHER (certifications, publications, talks, volunteering, languages)
GAPS (what the sources didn't show, e.g. no dates for a role, no education listed)`;

export function profileMessages({ sources }) {
  return [
    { role: "system", content: PROFILE_SYSTEM },
    { role: "user", content: sources.map((s) => `<source name="${s.name}" url="${s.url}">\n${s.text.slice(0, 15000)}\n</source>`).join("\n\n") },
  ];
}

// ---------------------------------------------------------------- profile map

const MAP_SYSTEM = `Turn a candidate profile into a structured map of their background, for an interviewer who wants to make sure the conversation covers more than one project. Use only what's in the profile.

Return ONLY JSON:
{"roles": [{"company": "", "title": "", "dates": "", "what": "under 20 words"}],
 "education": [{"school": "", "what": "degree and field, years"}],
 "projects": [{"name": "", "what": "under 15 words"}],
 "skills": ["up to 12"],
 "moves": ["career moves or turning points worth asking about, under 15 words each, e.g. 'left full-time work for consulting in 2019'"],
 "companies": ["the companies they worked at, most recent first, up to 5"],
 "industries": ["the industries those companies are in, up to 3"]}`;

export function mapMessages({ profile }) {
  return [{ role: "system", content: MAP_SYSTEM }, { role: "user", content: `<profile>\n${str(profile, 20000)}\n</profile>` }];
}

export function cleanMap(out = {}) {
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  return {
    roles: arr(out.roles, 12).map((r) => ({ company: str(r.company, 80), title: str(r.title, 80), dates: str(r.dates, 40), what: str(r.what, 160) })).filter((r) => r.company || r.title),
    education: arr(out.education, 5).map((e) => ({ school: str(e.school, 100), what: str(e.what, 120) })).filter((e) => e.school),
    projects: arr(out.projects, 10).map((p) => ({ name: str(p.name, 80), what: str(p.what, 140) })).filter((p) => p.name),
    skills: arr(out.skills, 12).map((s) => str(s, 40)).filter(Boolean),
    moves: arr(out.moves, 6).map((s) => str(s, 140)).filter(Boolean),
    companies: arr(out.companies, 5).map((s) => str(s, 80)).filter(Boolean),
    industries: arr(out.industries, 3).map((s) => str(s, 60)).filter(Boolean),
  };
}

// A compact text form of the map, for prompts.
export function mapText(map) {
  if (!map || typeof map !== "object") return "";
  const L = [];
  (map.roles || []).forEach((r) => L.push(`Role: ${[r.title, r.company, r.dates].filter(Boolean).join(" · ")}${r.what ? ` (${r.what})` : ""}`));
  (map.education || []).forEach((e) => L.push(`Education: ${e.school}${e.what ? `, ${e.what}` : ""}`));
  (map.projects || []).forEach((p) => L.push(`Project: ${p.name}${p.what ? ` (${p.what})` : ""}`));
  (map.moves || []).forEach((m) => L.push(`Career move: ${m}`));
  if ((map.skills || []).length) L.push(`Skills: ${map.skills.join(", ")}`);
  return L.join("\n").slice(0, 6000);
}

// ---------------------------------------------------------------- briefing

const BRIEFING_SYSTEM = `You write a short company and industry briefing for an interviewer, from web search results about the companies a candidate worked at and their industries. It's background, so the interviewer understands the world the candidate worked in and can ask about their experience of it. Use only what's in the search results; skip anything you can't support.

Return ONLY JSON:
{"briefing": "plain text, under 350 words: COMPANIES (for each company, 2-3 lines: what it does, its industry, size or stage if known, anything notable in the last couple of years), then INDUSTRY (for each industry, 3-4 short points on what's changing now and what teams in it are working on)",
 "insights": [{"about": "the company or industry it's about", "insight": "one specific, concrete observation an interviewer could share in conversation, under 30 words, e.g. 'LNG buyers in India are moving from oil-indexed to hybrid pricing'", "source_index": 1}]}
Each insight is an observation about the company or industry, not advice to the interviewer and not about the candidate. Give 4-8 insights, spread across the companies and industries, each backed by the numbered search result in source_index. No opinions about the candidate, and nothing about a company's legal or financial troubles.`;

export function briefingMessages({ companies = [], industries = [], results = [] }) {
  return [
    { role: "system", content: BRIEFING_SYSTEM },
    {
      role: "user",
      content: `Companies: ${companies.join(", ") || "(none)"}\nIndustries: ${industries.join(", ") || "(none)"}\n\n<search_results>\n${results.map((r, i) => `[${i + 1}] (about ${r.about}) ${r.title} (${r.published || "date unknown"}) ${r.url}\n${r.text}`).join("\n\n").slice(0, 24000)}\n</search_results>`,
    },
  ];
}

export function cleanBriefing(out = {}, results = []) {
  const insights = (Array.isArray(out.insights) ? out.insights : []).map((x) => {
    const src = results[(Number(x.source_index) || 0) - 1];
    const insight = str(x.insight, 240);
    return src && insight ? { about: str(x.about, 80), insight, source: { title: str(src.title, 160), url: src.url } } : null;
  }).filter(Boolean).slice(0, 8);
  return { briefing: str(out.briefing, 4000), insights };
}
