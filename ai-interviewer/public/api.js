// fetch() for our own /api routes: adds the access password a hosted deployment
// requires. The password is kept in this browser's localStorage.

const KEY = "interviewer.password";

export const password = {
  get: () => localStorage.getItem(KEY) || "",
  set: (v) => localStorage.setItem(KEY, v),
  clear: () => localStorage.removeItem(KEY),
};

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export async function api(path, init = {}) {
  const headers = { ...(init.headers || {}) };
  const pw = password.get();
  if (pw) headers["x-app-password"] = pw;
  const r = await fetch(path, { ...init, headers });
  if (r.status === 401) onUnauthorized();
  return r;
}
