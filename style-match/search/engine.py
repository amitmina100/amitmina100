"""Find visually similar products from other brands.

    from search.engine import Engine
    eng = Engine()                                   # loads fingerprints + catalog into memory
    eng.similar_to_url("https://www.snitch.co.in/products/<handle>", max_price=1500)
    eng.similar_to_image(pil_image, category="kurta")

Pipeline for one query:
  1. get the query image (and, if the link is a product we know, its category/gender/brand)
  2. fingerprint it with the same model used for the catalog
  3. cosine similarity against every catalog fingerprint (a matrix product; ~90k x 768 is instant)
  4. keep: same category, same gender (unisex matches both), other brands, in stock, under price cap
  5. de-duplicate: at most `per_brand` results per brand, and skip near-identical images
     (the same garment in another colourway is often a separate product)
"""
from __future__ import annotations

import io
import json
import os
import re
import sqlite3
import sys
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

import numpy as np
import requests
import torch
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "embed"))
from embed_images import APPAREL, DB_PATH, MODEL_ID, MODEL_NAME, sized  # noqa: E402

HEADERS = {"User-Agent": "style-match-prototype/0.1"}
DUPLICATE_SIM = 0.97     # two results this similar to each other are treated as the same look

# Text prompts used to guess the category of an uploaded photo / unknown product.
CATEGORY_PROMPTS = {
    "saree": "a saree", "lehenga": "a lehenga choli", "ethnic-set": "a salwar kurta suit set with dupatta",
    "kurta": "a kurta", "anarkali-gown": "an anarkali gown", "blouse": "a saree blouse",
    "men-ethnic": "a men's sherwani or indo-western outfit", "dress": "a dress", "top": "a women's top",
    "co-ord": "a co-ord set", "jumpsuit": "a jumpsuit", "skirt": "a skirt", "shirt": "a shirt",
    "overshirt": "an overshirt", "t-shirt": "a t-shirt", "polo": "a polo t-shirt",
    "hoodie-sweatshirt": "a hoodie or sweatshirt", "sweater": "a sweater", "jacket": "a jacket",
    "blazer": "a blazer", "jeans": "jeans", "trousers": "trousers", "cargo": "cargo pants",
    "joggers": "joggers", "shorts": "shorts", "dupatta": "a dupatta",
}


@dataclass
class Query:
    image: Image.Image
    brand: str | None = None
    category: str | None = None
    gender: str | None = None
    title: str | None = None
    url: str | None = None


class Engine:
    def __init__(self, db_path: Path = DB_PATH):
        import open_clip

        torch.set_num_threads(os.cpu_count() or 4)
        self.model, _, self.preprocess = open_clip.create_model_and_transforms(MODEL_ID)
        self.model.eval()
        self.tokenizer = open_clip.get_tokenizer(MODEL_ID)
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.session = requests.Session()
        self.session.headers.update(HEADERS)
        self.reload()
        with torch.no_grad():
            self.cat_names = list(CATEGORY_PROMPTS)
            self.cat_vecs = self.model.encode_text(
                self.tokenizer(list(CATEGORY_PROMPTS.values())), normalize=True).numpy()

    # ---------- catalog ----------
    def reload(self):
        """(Re)load active products that have a fingerprint. Call after a catalog sync / embed run."""
        q = f"""
            SELECT p.brand, p.product_id, p.title, p.url, p.category, p.gender, p.price_min, p.mrp,
                   p.currency, p.available, p.image_url, e.vector
            FROM products p JOIN embeddings e ON e.image_url = p.image_url AND e.model = ?
            WHERE p.active = 1 AND e.vector IS NOT NULL
              AND p.category IN ({','.join('?' * len(APPAREL))})
        """
        rows = self.db.execute(q, (MODEL_NAME, *APPAREL)).fetchall()
        self.items = [dict(zip(("brand", "product_id", "title", "url", "category", "gender", "price",
                                "mrp", "currency", "available", "image_url"), r[:-1])) for r in rows]
        self.vectors = (np.frombuffer(b"".join(r[-1] for r in rows), dtype=np.float16)
                        .reshape(len(rows), -1).astype(np.float32)) if rows else np.zeros((0, 768), np.float32)
        self.brand_arr = np.array([i["brand"] for i in self.items])
        self.cat_arr = np.array([i["category"] for i in self.items])
        self.gender_arr = np.array([i["gender"] for i in self.items])
        self.avail_arr = np.array([bool(i["available"]) for i in self.items])
        # Prices in INR; non-INR stores (Kalki's US site) are excluded from price filters.
        self.price_arr = np.array([i["price"] if i["currency"] == "INR" and i["price"] else np.nan
                                   for i in self.items], dtype=np.float64)
        self.by_url = {i["url"]: k for k, i in enumerate(self.items)}

    # ---------- query building ----------
    def _image(self, url: str) -> Image.Image:
        r = self.session.get(sized(url) if "cdn.shopify.com" in url else url, timeout=30)
        r.raise_for_status()
        return Image.open(io.BytesIO(r.content)).convert("RGB")

    def query_from_url(self, url: str) -> Query:
        """A product page link. Known catalog products use their stored data; other Shopify
        product pages are read from /products/<handle>.js; anything else from og:image."""
        url = url.split("?")[0].split("#")[0].rstrip("/")
        row = self.db.execute("SELECT brand, title, category, gender, image_url FROM products WHERE url = ?",
                              (url,)).fetchone()
        if row:
            brand, title, category, gender, image_url = row
            return Query(self._image(image_url), brand, category, gender, title, url)

        m = re.search(r"/products/([^/?#]+)", url)
        if m:  # probably Shopify: the .js endpoint gives the live product
            host = urlparse(url).netloc
            try:
                r = self.session.get(f"https://{host}/products/{m.group(1)}.js", timeout=30)
                if r.ok:
                    p = r.json()
                    img = p.get("featured_image") or (p.get("images") or [None])[0]
                    if img:
                        img = "https:" + img if img.startswith("//") else img
                        return Query(self._image(img), title=p.get("title"), url=url)
            except (requests.RequestException, ValueError):
                pass

        page = self.session.get(url, timeout=30).text
        m = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)', page)
        if not m:
            raise ValueError("couldn't find a product image on that page")
        img = m.group(1)
        return Query(self._image("https:" + img if img.startswith("//") else img), url=url)

    # ---------- search ----------
    def embed(self, image: Image.Image) -> np.ndarray:
        with torch.no_grad():
            return self.model.encode_image(self.preprocess(image).unsqueeze(0), normalize=True).numpy()[0]

    def guess_category(self, vec: np.ndarray) -> tuple[str, float]:
        probs = np.exp(100 * self.cat_vecs @ vec)
        probs /= probs.sum()
        k = int(probs.argmax())
        return self.cat_names[k], float(probs[k])

    def search(self, q: Query, k: int = 12, max_price: float | None = None, in_stock: bool = True,
               per_brand: int = 3, same_category: bool = True) -> dict:
        vec = self.embed(q.image)
        guessed = None
        if q.category is None:
            q.category, conf = self.guess_category(vec)
            guessed = round(conf, 2)

        mask = np.ones(len(self.items), bool)
        if q.brand:
            mask &= self.brand_arr != q.brand
        if same_category and q.category:
            mask &= self.cat_arr == q.category
        if q.gender in ("men", "women"):
            mask &= (self.gender_arr == q.gender) | (self.gender_arr == "unisex")
        if in_stock:
            mask &= self.avail_arr
        if max_price:
            mask &= self.price_arr <= max_price      # NaN (non-INR) compares False -> excluded

        idx = np.flatnonzero(mask)
        sims = self.vectors[idx] @ vec
        order = idx[np.argsort(-sims)]

        results, per = [], {}
        for j in order[: k * 20]:
            it = self.items[j]
            if per.get(it["brand"], 0) >= per_brand:
                continue
            if any(float(self.vectors[j] @ self.vectors[r["_i"]]) > DUPLICATE_SIM for r in results):
                continue
            per[it["brand"]] = per.get(it["brand"], 0) + 1
            results.append({**it, "similarity": round(float(self.vectors[j] @ vec), 3), "_i": int(j)})
            if len(results) == k:
                break
        for r in results:
            r.pop("_i")
        return {
            "query": {"brand": q.brand, "title": q.title, "url": q.url, "category": q.category,
                      "category_guessed_confidence": guessed, "gender": q.gender},
            "candidates": int(mask.sum()),
            "results": results,
        }

    def similar_to_url(self, url: str, **kw) -> dict:
        return self.search(self.query_from_url(url), **kw)

    def similar_to_image(self, image: Image.Image, category: str | None = None,
                         gender: str | None = None, **kw) -> dict:
        return self.search(Query(image, category=category, gender=gender), **kw)


if __name__ == "__main__":
    # python search/engine.py <product url> [max_price]
    eng = Engine()
    out = eng.similar_to_url(sys.argv[1], max_price=float(sys.argv[2]) if len(sys.argv) > 2 else None)
    print(json.dumps(out["query"], indent=1), f"\n{out['candidates']} candidates\n")
    for r in out["results"]:
        print(f"{r['similarity']:.3f}  {r['brand']:<12} {r['currency']} {r['price']:>8}  {r['title'][:60]}\n       {r['url']}")
