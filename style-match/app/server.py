"""Web page for style-match: paste a product link or upload a photo, see similar products from other brands.

    cd style-match && uvicorn app.server:app --port 8000
    open http://localhost:8000
"""
from __future__ import annotations

import io
import sys
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "search"))
from engine import CATEGORY_PROMPTS, Engine, Query  # noqa: E402

app = FastAPI(title="style-match")
engine: Engine | None = None


@app.on_event("startup")
def load():
    global engine
    engine = Engine()


@app.get("/")
def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/api/info")
def info():
    brands = sorted({i["brand_name"] for i in engine.items})
    return {"products": len(engine.items), "brands": brands, "categories": list(CATEGORY_PROMPTS)}


@app.post("/api/search")
async def search(
    url: str = Form(""),
    image: UploadFile | None = File(None),
    max_price: float | None = Form(None),
    category: str = Form(""),          # "" = automatic
    gender: str = Form(""),            # "" = automatic, "men", "women", "any"
    k: int = Form(12),
):
    try:
        if image is not None and image.filename:
            q_img = Image.open(io.BytesIO(await image.read())).convert("RGB")
            q = Query(q_img)
        elif url.strip():
            q = engine.query_from_url(url.strip())
        else:
            raise HTTPException(400, "Paste a product link or upload a photo.")
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(422, f"Couldn't use that link: {e}.")
    except Exception:
        raise HTTPException(422, "Couldn't load a product image from that link. Try uploading a screenshot instead.")

    if category:
        q.category = category
    return engine.search(q, k=max(1, min(k, 48)), max_price=max_price or None, gender=gender or None)


@app.post("/api/reload")
def reload():
    """Pick up new fingerprints / a catalog sync without restarting."""
    engine.reload()
    return {"products": len(engine.items)}
