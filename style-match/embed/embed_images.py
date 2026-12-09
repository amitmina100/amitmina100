"""Compute a style fingerprint (image embedding) for every catalog image that doesn't have one yet.

Usage:
    python embed/embed_images.py               # all active clothing products
    python embed/embed_images.py --limit 500   # quick trial

Fingerprints are keyed by image URL. Shopify image URLs carry a version (?v=...) that
changes when the photo changes, so a price or stock change never triggers re-embedding,
and a re-run only processes new or re-shot images. Progress is committed every batch,
so the script can be stopped and restarted safely.

Model: Marqo-FashionSigLIP (open_clip), 768-dim, L2-normalised, stored as float16.
"""
from __future__ import annotations

import argparse
import io
import os
import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")  # plain HTTPS download of the weights

import numpy as np
import requests
import torch
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("STYLE_MATCH_DB", ROOT / "data" / "catalog.db"))
MODEL_ID = "hf-hub:Marqo/marqo-fashionSigLIP"
MODEL_NAME = "marqo-fashionSigLIP"
IMAGE_WIDTH = 384          # Shopify's CDN resizes on the fly; the model needs 224px
BATCH = 64
DOWNLOAD_WORKERS = 16

# Categories we search over. Jewellery, footwear, bags etc. are left out of the prototype.
APPAREL = (
    "shirt", "ethnic-set", "saree", "t-shirt", "trousers", "jeans", "kurta", "dress", "jacket",
    "men-ethnic", "blouse", "co-ord", "top", "hoodie-sweatshirt", "polo", "lehenga", "sweater",
    "shorts", "joggers", "overshirt", "cargo", "skirt", "anarkali-gown", "blazer", "dupatta", "jumpsuit",
)

SCHEMA = """
CREATE TABLE IF NOT EXISTS embeddings (
    image_url   TEXT NOT NULL,
    model       TEXT NOT NULL,
    vector      BLOB,          -- float16[768], L2-normalised; NULL if the image failed
    error       TEXT,
    created_at  TEXT,
    PRIMARY KEY (image_url, model)
);
"""


def sized(url: str) -> str:
    return f"{url}{'&' if '?' in url else '?'}width={IMAGE_WIDTH}"


def pending_images(db: sqlite3.Connection, limit: int | None) -> list[str]:
    q = f"""
        SELECT p.image_url FROM products p
        LEFT JOIN embeddings e ON e.image_url = p.image_url AND e.model = ?
        WHERE p.active = 1 AND p.image_url IS NOT NULL
          AND p.category IN ({','.join('?' * len(APPAREL))})
          AND (e.image_url IS NULL OR e.vector IS NULL)   -- new, or failed last time
        GROUP BY p.image_url
        ORDER BY MAX(p.available) DESC   -- in-stock products first
    """
    rows = db.execute(q, (MODEL_NAME, *APPAREL)).fetchall()
    urls = [r[0] for r in rows]
    return urls[:limit] if limit else urls


def load_model():
    import open_clip
    model, _, preprocess = open_clip.create_model_and_transforms(MODEL_ID)
    model.eval()
    return model, preprocess


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()

    torch.set_num_threads(os.cpu_count() or 4)
    db = sqlite3.connect(DB_PATH)
    db.executescript(SCHEMA)
    urls = pending_images(db, args.limit)
    print(f"{len(urls)} images to embed", flush=True)
    if not urls:
        return

    model, preprocess = load_model()
    session = requests.Session()
    session.headers["User-Agent"] = "style-match-prototype/0.1"

    def fetch(url: str):
        """Download and preprocess one image. Returns (url, tensor | None, error | None)."""
        try:
            r = session.get(sized(url), timeout=30)
            r.raise_for_status()
            img = Image.open(io.BytesIO(r.content)).convert("RGB")
            return url, preprocess(img), None
        except Exception as e:
            return url, None, f"{type(e).__name__}: {e}"[:300]

    done, failed, t0 = 0, 0, time.time()
    batches = [urls[i:i + BATCH] for i in range(0, len(urls), BATCH)]
    with ThreadPoolExecutor(DOWNLOAD_WORKERS) as pool:
        # Download batch n+1 while the model works on batch n.
        upcoming = [pool.submit(fetch, u) for u in batches[0]]
        for n in range(len(batches)):
            results = [f.result() for f in upcoming]
            upcoming = [pool.submit(fetch, u) for u in batches[n + 1]] if n + 1 < len(batches) else []
            ok = [(u, t) for u, t, _ in results if t is not None]
            now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            rows = []
            if ok:
                with torch.no_grad():
                    vecs = model.encode_image(torch.stack([t for _, t in ok]), normalize=True)
                for (u, _), v in zip(ok, vecs.numpy().astype(np.float16)):
                    rows.append((u, MODEL_NAME, v.tobytes(), None, now))
            for u, t, err in results:
                if t is None:
                    rows.append((u, MODEL_NAME, None, err, now))
                    failed += 1
            db.executemany("INSERT OR REPLACE INTO embeddings VALUES (?,?,?,?,?)", rows)
            db.commit()
            done += len(results)
            rate = done / (time.time() - t0)
            eta = (len(urls) - done) / rate / 60
            print(f"{done}/{len(urls)}  {rate:.1f} img/s  failed={failed}  eta {eta:.0f} min", flush=True)

    print(f"finished: {done - failed} embedded, {failed} failed", flush=True)


if __name__ == "__main__":
    sys.exit(main())
