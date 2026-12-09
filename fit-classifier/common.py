"""Shared HTTP helper for calling Together AI."""
import json
import os
import time
import urllib.error
import urllib.request

API_BASE = "https://api.together.xyz/v1"
# The key is injected by the session's network proxy. Outside this session,
# set TOGETHER_API_KEY to a real key.
API_KEY = os.environ.get("TOGETHER_API_KEY", "proxy-injected")


def api(method: str, path: str, body: dict | None = None, base: str = API_BASE,
        timeout: int = 120, retries: int = 6) -> dict:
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
