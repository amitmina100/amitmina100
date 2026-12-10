"""Map each product's messy Shopify product_type / title / tags to a clean category and gender.

Usage:
    python categorize.py            # updates data/catalog.db in place and prints a summary

Rules are keyword based and ordered: the first category whose pattern matches wins.
product_type is checked first, then the title, then the tags, because brands fill
product_type with things like "All Products" or "Men". Anything left unmatched gets
category "other"; the image model can classify those later.
"""
from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "catalog.db"

# (category, pattern). Order matters: more specific before more general.
CATEGORIES: list[tuple[str, str]] = [
    ("non-apparel",   r"gift ?card|fabric|unstitched|mask|perfume|fragrance|candle|home|cushion|sample"),
    ("jewellery",     r"jewel|jewelry|earring|necklace|bangle|bracelet|ring\b|rings\b|maang|jhumka|choker|anklet"),
    ("footwear",      r"shoe|sneaker|sandal|slider|flip ?flop|loafer|boot|heel|jutti|mojari|kolhapuri|footwear"),
    ("bag",           r"\bbag|tote|clutch|potli|wallet|backpack|sling"),
    ("accessory",     r"belt|cap\b|caps\b|hat\b|sock|scarf|stole|tie\b|sunglass|watch|accessor|hair|scrunchie|keychain|perfume"),
    ("saree",         r"saree|sari\b"),
    ("lehenga",       r"lehenga|lehnga|ghagra|chaniya|skirt,? blouse"),
    ("ethnic-set",    r"salwar|kurta set|kurti set|suit set|\bsuits?\b|sharara|gharara|anarkali set|palazzo set|kurta pajama|kurta with|kurti with"),
    ("men-ethnic",    r"sherwani|tuxedo|jodhpuri|indo ?-?western|bandhgala|achkan"),
    ("anarkali-gown", r"anarkali|gown"),
    ("kurta",         r"kurta|kurti|tunic"),
    ("dupatta",       r"dupatta"),
    ("blouse",        r"blouse"),
    ("co-ord",        r"co-?ord|coord|two ?piece|matching set|\bset\b"),
    ("jumpsuit",      r"jumpsuit|playsuit|romper|dungaree"),
    ("dress",         r"dress|kaftan|maxi"),
    ("skirt",         r"skirt"),
    ("overshirt",     r"overshirt|shacket|shirt jacket"),
    ("blazer",        r"blazer|suit jacket|waistcoat|nehru|bandhgala|bundi"),
    ("jacket",        r"jacket|coat|bomber|puffer|windcheater|gilet"),
    ("hoodie-sweatshirt", r"hoodie|sweatshirt|pullover"),
    ("sweater",       r"sweater|cardigan|knit|jumper"),
    ("polo",          r"polo"),
    ("t-shirt",       r"t-?shirt|\btee\b|tees\b|henley|vest|tank"),
    ("shirt",         r"shirt"),
    ("top",           r"\btop|crop|cami|bodysuit|corset|bralette|tube"),
    ("jeans",         r"jeans|denim pant|denims?\b"),
    ("shorts",        r"shorts|bermuda|boxer"),
    ("joggers",       r"jogger|track ?pant|sweatpant|lounge pant|pyjama|pajama"),
    ("cargo",         r"cargo|parachute"),
    ("trousers",      r"trouser|pant|chino|palazzo|culotte|legging|churidar|salwar|dhoti|bottom"),
]
COMPILED = [(c, re.compile(p, re.I)) for c, p in CATEGORIES]

# product_type values that say nothing about the garment; skip them and fall through to the title.
GENERIC_TYPES = {"all products", "all product", "men", "women", "bridal", "kidswear", "couple edit",
                 "new arrivals", "sale", "default", "clothing", "apparel"}

WOMEN_RE = re.compile(r"\b(women|womens|women's|woman|ladies|girls?|her)\b", re.I)
MEN_RE = re.compile(r"\b(men|mens|men's|man|boys?|his)\b", re.I)


def categorize(product_type: str, title: str, tags: list[str]) -> str:
    if product_type.strip().lower() in GENERIC_TYPES:
        product_type = ""
    for text in (product_type, title, " ".join(tags)):
        if not text:
            continue
        for cat, rx in COMPILED:
            if rx.search(text):
                return cat
    return "other"


def gender(segment: str, product_type: str, title: str, tags: list[str]) -> tuple[str, str]:
    """Returns (gender, source). source is 'text' when the product says so explicitly, else
    'brand' (a guess from the brand's segment, which search overrides with the image model)."""
    text = " ".join([product_type, title, *tags])
    w, m = bool(WOMEN_RE.search(text)), bool(MEN_RE.search(text))
    if w and not m:
        return "women", "text"
    if m and not w:
        return "men", "text"
    if segment.startswith("womens"):
        return "women", "brand"
    if segment.startswith("mens"):
        return "men", "brand"
    return "unisex", "brand"


def main(verbose: bool = True):
    db = sqlite3.connect(DB_PATH)
    cols = {r[1] for r in db.execute("PRAGMA table_info(products)")}
    for col in ("category", "gender", "gender_source"):
        if col not in cols:
            db.execute(f"ALTER TABLE products ADD COLUMN {col} TEXT")

    rows = db.execute("SELECT brand, product_id, product_type, title, tags, segment FROM products").fetchall()
    updates = []
    for brand, pid, ptype, title, tags, segment in rows:
        tags = json.loads(tags or "[]")
        g, src = gender(segment or "", ptype or "", title or "", tags)
        updates.append((categorize(ptype or "", title or "", tags), g, src, brand, pid))
    db.executemany("UPDATE products SET category = ?, gender = ?, gender_source = ? "
                   "WHERE brand = ? AND product_id = ?", updates)
    db.commit()
    if not verbose:
        return

    print("category counts:")
    for cat, n in db.execute("SELECT category, COUNT(*) FROM products GROUP BY 1 ORDER BY 2 DESC"):
        print(f"  {cat:<18} {n:>6}")
    print("\ngender counts:")
    for g, n in db.execute("SELECT gender, COUNT(*) FROM products GROUP BY 1 ORDER BY 2 DESC"):
        print(f"  {g:<18} {n:>6}")


if __name__ == "__main__":
    main()
