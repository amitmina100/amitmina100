"""Export the slim database the hosted search API needs: active clothing products that have a
fingerprint, only the columns search uses, plus their fingerprints. ~150 MB instead of ~450 MB.

    python deploy/export_bundle.py        # -> data/bundle/catalog.db
"""
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "embed"))
from embed_images import APPAREL, DB_PATH, MODEL_NAME  # noqa: E402

OUT = ROOT / "data" / "bundle" / "catalog.db"
COLS = ("brand, product_id, title, url, product_type, price_min, price_max, mrp, available, image_url, "
        "segment, currency, category, gender, gender_source, active, updated_at, last_seen")


def main():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.unlink(missing_ok=True)
    db = sqlite3.connect(OUT)
    db.execute("ATTACH DATABASE ? AS src", (str(DB_PATH),))
    cats = ",".join(f"'{c}'" for c in APPAREL)
    db.execute(f"""CREATE TABLE products AS SELECT {COLS} FROM src.products p
                   WHERE p.active = 1 AND p.category IN ({cats}) AND EXISTS (
                     SELECT 1 FROM src.embeddings e WHERE e.image_url = p.image_url
                     AND e.model = '{MODEL_NAME}' AND e.vector IS NOT NULL)""")
    db.execute("CREATE INDEX products_url ON products(url)")
    db.execute(f"""CREATE TABLE embeddings AS SELECT image_url, model, vector, error, created_at
                   FROM src.embeddings WHERE model = '{MODEL_NAME}' AND vector IS NOT NULL
                   AND image_url IN (SELECT image_url FROM products)""")
    db.commit()
    n_p = db.execute("SELECT COUNT(*) FROM products").fetchone()[0]
    n_e = db.execute("SELECT COUNT(*) FROM embeddings").fetchone()[0]
    db.execute("DETACH DATABASE src")
    db.execute("VACUUM")
    db.close()
    print(f"{n_p} products, {n_e} fingerprints -> {OUT} ({OUT.stat().st_size / 1e6:.0f} MB)")


if __name__ == "__main__":
    main()
