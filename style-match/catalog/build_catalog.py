"""Build and re-sync a cross-brand product catalog from public Shopify /products.json feeds.

Usage:
    python build_catalog.py                 # all brands in brands.json
    python build_catalog.py --brands snitch libas --max-pages 2

Writes style-match/data/catalog.db (SQLite, one row per product).
Re-running is a sync: new products are added, changed ones updated (keeping their
category and first_seen), and products missing from a complete sweep are marked
active = 0 so search hides them. Categories are refreshed at the end.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sqlite3
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
BRANDS_FILE = Path(__file__).with_name("brands.json")
DB_PATH = ROOT / "data" / "catalog.db"

PAGE_SIZE = 250          # Shopify's maximum
DELAY_S = 1.0            # be polite: one request per second per run
HEADERS = {"User-Agent": "style-match-prototype/0.1 (catalog research)", "Accept": "application/json"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS products (
    brand         TEXT NOT NULL,
    product_id    INTEGER NOT NULL,
    title         TEXT,
    url           TEXT,
    product_type  TEXT,
    vendor        TEXT,
    tags          TEXT,     -- JSON list
    description   TEXT,     -- plain text, trimmed
    price_min     REAL,
    price_max     REAL,
    mrp           REAL,     -- highest compare_at_price, if any
    available     INTEGER,  -- 1 if any variant is in stock
    options       TEXT,     -- JSON {option name: [values]}
    image_url     TEXT,     -- primary image
    image_urls    TEXT,     -- JSON list of all images
    segment       TEXT,
    currency      TEXT,     -- store currency from /meta.json (e.g. INR, USD)
    created_at    TEXT,
    updated_at    TEXT,
    fetched_at    TEXT,
    PRIMARY KEY (brand, product_id)
);
"""

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def clean_text(body_html: str | None, limit: int = 1000) -> str:
    text = html.unescape(TAG_RE.sub(" ", body_html or ""))
    return WS_RE.sub(" ", text).strip()[:limit]


def to_float(v) -> float | None:
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def normalize(p: dict, brand: dict, fetched_at: str) -> dict:
    variants = p.get("variants") or []
    prices = [x for x in (to_float(v.get("price")) for v in variants) if x is not None]
    mrps = [x for x in (to_float(v.get("compare_at_price")) for v in variants) if x]
    images = [i["src"] for i in (p.get("images") or []) if i.get("src")]
    tags = p.get("tags") or []
    if isinstance(tags, str):
        tags = [t.strip() for t in tags.split(",") if t.strip()]
    return {
        "brand": brand["slug"],
        "product_id": p["id"],
        "title": p.get("title"),
        "url": f"https://{brand['host']}/products/{p.get('handle')}",
        "product_type": (p.get("product_type") or "").strip(),
        "vendor": p.get("vendor"),
        "tags": json.dumps(tags, ensure_ascii=False),
        "description": clean_text(p.get("body_html")),
        "price_min": min(prices) if prices else None,
        "price_max": max(prices) if prices else None,
        "mrp": max(mrps) if mrps else None,
        "available": int(any(v.get("available") for v in variants)),
        "options": json.dumps({o["name"]: o.get("values", []) for o in (p.get("options") or [])}, ensure_ascii=False),
        "image_url": images[0] if images else None,
        "image_urls": json.dumps(images),
        "segment": brand["segment"],
        "currency": brand.get("currency"),
        "created_at": p.get("created_at"),
        "updated_at": p.get("updated_at"),
        "fetched_at": fetched_at,
    }


class FeedCapped(Exception):
    """Shopify refuses pages past 100 (25,000 products); the sweep is incomplete."""


def fetch_brand(session: requests.Session, brand: dict, max_pages: int | None):
    page = 1
    while max_pages is None or page <= max_pages:
        url = f"https://{brand['host']}/products.json"
        for attempt in range(4):
            r = session.get(url, params={"limit": PAGE_SIZE, "page": page}, timeout=30)
            if r.status_code in (429, 500, 502, 503):
                time.sleep(2 ** attempt * 2)
                continue
            break
        if r.status_code == 400 and page > 100:
            raise FeedCapped()
        r.raise_for_status()
        products = r.json().get("products", [])
        if not products:
            return
        yield from products
        page += 1
        time.sleep(DELAY_S)


# Columns added after the first version; created on older databases.
MIGRATIONS = {"currency": "TEXT", "category": "TEXT", "gender": "TEXT",
              "active": "INTEGER DEFAULT 1", "first_seen": "TEXT", "last_seen": "TEXT"}
# Fields whose change we report. Anything else is refreshed silently.
WATCHED = ("price_min", "available", "image_url")


def migrate(db: sqlite3.Connection):
    db.executescript(SCHEMA)
    cols = {r[1] for r in db.execute("PRAGMA table_info(products)")}
    for col, typ in MIGRATIONS.items():
        if col not in cols:
            db.execute(f"ALTER TABLE products ADD COLUMN {col} {typ}")
    db.execute("UPDATE products SET first_seen = fetched_at WHERE first_seen IS NULL")
    db.execute("UPDATE products SET last_seen = fetched_at WHERE last_seen IS NULL")
    db.commit()


def upsert(db: sqlite3.Connection, row: dict, now: str) -> str:
    """Insert or update one product. Returns 'new', 'changed' or 'same'.

    Only fetched fields are overwritten, so category/gender/first_seen survive a re-sync.
    """
    old = db.execute(f"SELECT {','.join(WATCHED)} FROM products WHERE brand=? AND product_id=?",
                     (row["brand"], row["product_id"])).fetchone()
    row = {**row, "active": 1, "last_seen": now}
    if old is None:
        row["first_seen"] = now
        cols = ",".join(row)
        db.execute(f"INSERT INTO products ({cols}) VALUES ({','.join('?' * len(row))})", list(row.values()))
        return "new"
    sets = ",".join(f"{c}=?" for c in row if c not in ("brand", "product_id"))
    vals = [v for c, v in row.items() if c not in ("brand", "product_id")]
    db.execute(f"UPDATE products SET {sets} WHERE brand=? AND product_id=?", vals + [row["brand"], row["product_id"]])
    return "changed" if tuple(old) != tuple(row[c] for c in WATCHED) else "same"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--brands", nargs="*", help="brand slugs to fetch (default: all)")
    ap.add_argument("--max-pages", type=int, default=None, help="pages of 250 per brand (default: all)")
    args = ap.parse_args()

    brands = json.loads(BRANDS_FILE.read_text())
    if args.brands:
        brands = [b for b in brands if b["slug"] in set(args.brands)]

    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    migrate(db)
    session = requests.Session()
    session.headers.update(HEADERS)
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    print(f"{'brand':<12} {'seen':>6} {'new':>6} {'changed':>8} {'removed':>8}  note")
    for brand in brands:
        counts = {"new": 0, "changed": 0, "same": 0}
        complete, note = False, ""
        try:
            meta = session.get(f"https://{brand['host']}/meta.json", timeout=30).json()
            brand["currency"] = meta.get("currency")
            for p in fetch_brand(session, brand, args.max_pages):
                counts[upsert(db, normalize(p, brand, now), now)] += 1
            complete = args.max_pages is None
            if not complete:
                note = "partial run (--max-pages): nothing marked removed"
        except FeedCapped:
            note = "feed capped at 25,000: nothing marked removed"
        except Exception as e:  # keep going if one brand fails
            note = f"FAILED: {e}"

        removed = 0
        if complete:
            # Products not seen in a full sweep are gone (or hidden) on the brand's site.
            removed = db.execute("UPDATE products SET active = 0 WHERE brand = ? AND active = 1 AND last_seen < ?",
                                 (brand["slug"], now)).rowcount
        db.commit()
        seen = sum(counts.values())
        print(f"{brand['slug']:<12} {seen:>6} {counts['new']:>6} {counts['changed']:>8} {removed:>8}  {note}")

    import categorize  # same folder; refresh category/gender for new and changed rows
    categorize.main(verbose=False)

    total, active = db.execute("SELECT COUNT(*), SUM(active) FROM products").fetchone()
    print(f"\ncatalog: {active} active / {total} total products in {DB_PATH}")


if __name__ == "__main__":
    main()
