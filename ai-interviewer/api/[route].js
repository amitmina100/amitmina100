// The single Vercel function for every /api/<route> (the Hobby plan allows at most 12
// functions per deployment). It dispatches to the handlers in lib/core.js. One function
// also means one cold start: the page's warm-up ping readies every route at once.

import { handler, ROUTES } from "../lib/core.js";

const handlers = Object.fromEntries(Object.keys(ROUTES).map((name) => [name, handler(name)]));

export default async function api(req, res) {
  const name = req.query?.route || new URL(req.url, "http://localhost").pathname.replace(/^\/api\//, "").split(/[/?]/)[0];
  const fn = handlers[name];
  if (!fn) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ error: `No such API route: ${name}` }));
  }
  return fn(req, res);
}
