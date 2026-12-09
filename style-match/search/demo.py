"""Run sample searches and write an HTML gallery: query product on the left, matches from other brands on the right.

    python search/demo.py                  # default sample of queries -> data/demo.html
    python search/demo.py --seed 7 --per-query 8
    python search/demo.py --url https://www.snitch.co.in/products/<handle> --max-price 1500
"""
from __future__ import annotations

import argparse
import html
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from engine import Engine  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / "data" / "demo.html"

# (brand, category, max_price or None): one random in-stock product from each.
SAMPLES = [
    ("snitch", "shirt", None), ("rarerabbit", "shirt", None), ("bonkers", "top", None),
    ("powerlook", "cargo", None), ("snitch", "jeans", None), ("bearhouse", "polo", None),
    ("campussutra", "hoodie-sweatshirt", None), ("offduty", "t-shirt", None),
    ("suta", "saree", None), ("masaba", "saree", 8000), ("libas", "ethnic-set", None),
    ("aachho", "kurta", None), ("bunaai", "dress", None), ("masaba", "lehenga", None),
    ("rarerabbit", "dress", 2000), ("libas", "co-ord", None),
]


def thumb(url: str, w: int = 300) -> str:
    return f"{url}{'&' if '?' in url else '?'}width={w}"


def price(it: dict) -> str:
    if it["price"] is None:
        return ""
    sym = "₹" if it["currency"] == "INR" else (it["currency"] + " ")
    return f"{sym}{it['price']:,.0f}"


def card(it: dict, sim: float | None = None) -> str:
    s = f'<div class="sim">{sim:.2f}</div>' if sim is not None else ""
    return (f'<a class="card" href="{html.escape(it["url"])}" target="_blank" rel="noopener">'
            f'<img loading="lazy" src="{html.escape(thumb(it["image_url"]))}" alt="">{s}'
            f'<div class="b">{html.escape(it["brand"])}</div>'
            f'<div class="t">{html.escape((it["title"] or "")[:70])}</div>'
            f'<div class="p">{price(it)}</div></a>')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--per-query", type=int, default=6)
    ap.add_argument("--url", help="search a single product link instead of the sample set")
    ap.add_argument("--max-price", type=float)
    args = ap.parse_args()

    eng = Engine()
    rng = random.Random(args.seed)
    print(f"{len(eng.items)} fingerprinted products loaded", flush=True)

    jobs = []
    if args.url:
        jobs.append((args.url, args.max_price))
    else:
        for brand, cat, cap in SAMPLES:
            pool = [it for it in eng.items if it["brand"] == brand and it["category"] == cat and it["available"]]
            if pool:
                jobs.append((rng.choice(pool)["url"], cap))

    sections = []
    for url, cap in jobs:
        t = time.time()
        out = eng.similar_to_url(url, k=args.per_query, max_price=cap)
        ms = (time.time() - t) * 1000
        q = out["query"]
        qi = eng.items[eng.by_url[q["url"]]] if q["url"] in eng.by_url else None
        left = card(qi) if qi else f'<a class="card" href="{html.escape(url)}">{html.escape(url)}</a>'
        cap_txt = f" · under ₹{cap:,.0f}" if cap else ""
        head = (f'<h2>{html.escape(q["category"] or "?")} · {html.escape(q["gender"] or "")}{cap_txt}'
                f' <span>{out["candidates"]:,} candidates from other brands · {ms:.0f} ms</span></h2>')
        right = "".join(card(r, r["similarity"]) for r in out["results"]) or "<p>no matches</p>"
        sections.append(f'<section>{head}<div class="row"><div class="q">{left}</div>'
                        f'<div class="arrow">→</div><div class="res">{right}</div></div></section>')
        print(f"{q['brand']:<12} {q['category']:<18} -> {len(out['results'])} results "
              f"(top sim {out['results'][0]['similarity'] if out['results'] else '-'}) {ms:.0f} ms", flush=True)

    OUT.write_text(f"""<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>style-match · sample searches</title>
<style>
 body{{font-family:system-ui,-apple-system,sans-serif;margin:24px;background:#fafafa;color:#222}}
 h1{{font-size:20px;margin:0 0 4px}} .sub{{color:#666;margin:0 0 24px;font-size:14px}}
 section{{background:#fff;border:1px solid #e5e5e5;border-radius:10px;padding:14px 16px;margin-bottom:18px}}
 h2{{font-size:15px;margin:0 0 10px;text-transform:capitalize}} h2 span{{color:#888;font-weight:400;font-size:13px;text-transform:none;margin-left:8px}}
 .row{{display:flex;gap:14px;align-items:flex-start}} .q{{flex:none;padding-right:14px;border-right:2px solid #222}}
 .arrow{{font-size:26px;color:#aaa;align-self:center}} .res{{display:flex;gap:10px;overflow-x:auto}}
 .card{{position:relative;display:block;width:150px;flex:none;text-decoration:none;color:inherit}}
 .card img{{width:150px;height:200px;object-fit:cover;border-radius:6px;background:#eee}}
 .b{{font-size:12px;font-weight:600;margin-top:4px;text-transform:uppercase;letter-spacing:.03em}}
 .t{{font-size:12px;color:#555;line-height:1.3;height:32px;overflow:hidden}} .p{{font-size:13px;font-weight:600}}
 .sim{{position:absolute;top:6px;left:6px;background:rgba(0,0,0,.65);color:#fff;font-size:11px;padding:2px 6px;border-radius:4px}}
</style></head><body>
<h1>style-match · sample searches</h1>
<p class="sub">Left: a product from one brand. Right: the most similar in-stock products from <b>other</b> brands,
same category and gender. Badge = similarity (0–1). Searched over {len(eng.items):,} fingerprinted products from 13 brands.</p>
{''.join(sections)}
</body></html>""")
    print(f"\nwrote {OUT}")


if __name__ == "__main__":
    main()
