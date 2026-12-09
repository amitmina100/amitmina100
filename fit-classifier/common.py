"""Shared prompt and helpers for the resume / job fit classifier."""
import json
import os
import time
import urllib.error
import urllib.request

LABELS = ["No Fit", "Potential Fit", "Good Fit"]

SYSTEM_PROMPT = (
    "You are a recruiting screener. Read the job description and the resume, "
    "then decide how well the candidate fits the job. "
    "Answer with exactly one of these labels and nothing else: "
    "No Fit, Potential Fit, Good Fit."
)

# Character caps keep each example near 2,500 tokens.
MAX_JOB_CHARS = 4000
MAX_RESUME_CHARS = 6000

API_BASE = "https://api.together.xyz/v1"
# The key is injected by the session's network proxy. Outside this session,
# set TOGETHER_API_KEY to a real key.
API_KEY = os.environ.get("TOGETHER_API_KEY", "proxy-injected")


def build_messages(job: str, resume: str, label: str | None = None) -> list[dict]:
    user = (
        f"JOB DESCRIPTION:\n{job[:MAX_JOB_CHARS].strip()}\n\n"
        f"RESUME:\n{resume[:MAX_RESUME_CHARS].strip()}"
    )
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user},
    ]
    if label is not None:
        messages.append({"role": "assistant", "content": label})
    return messages


def api(method: str, path: str, body: dict | None = None, base: str = API_BASE,
        timeout: int = 120, retries: int = 5) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(retries):
        req = urllib.request.Request(
            f"{base}{path}", data=data, method=method,
            headers={"Authorization": f"Bearer {API_KEY}",
                     "Content-Type": "application/json",
                     # Together's edge rejects Python's default user agent.
                     "User-Agent": "fit-classifier/0.1"},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:500]
            if e.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise RuntimeError(f"{method} {path} -> {e.code}: {detail}") from None
        except (urllib.error.URLError, TimeoutError):
            if attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise
    raise RuntimeError("unreachable")
