"""Web page for style-match: paste a product link or upload a photo, see similar products from other brands.

    cd style-match && uvicorn app.server:app --port 8000
    open http://localhost:8000
"""
from __future__ import annotations

import io
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Hosted mode: fetch the slim catalog + fingerprints from a (private) Hugging Face dataset.
#   STYLE_MATCH_DATA_REPO=<user>/style-match-data  and  HF_TOKEN=<read token>
if os.environ.get("STYLE_MATCH_DATA_REPO") and not os.environ.get("STYLE_MATCH_DB"):
    from huggingface_hub import hf_hub_download
    os.environ["STYLE_MATCH_DB"] = hf_hub_download(
        os.environ["STYLE_MATCH_DATA_REPO"], "catalog.db", repo_type="dataset")

from fastapi import FastAPI, File, Form, HTTPException, UploadFile  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import FileResponse, Response  # noqa: E402
from PIL import Image  # noqa: E402

sys.path.insert(0, str(ROOT / "search"))
from engine import CATEGORY_PROMPTS, Engine, Query  # noqa: E402

app = FastAPI(title="style-match")
# The web page may be served from elsewhere (e.g. Vercel); ALLOWED_ORIGINS is a comma-separated list.
app.add_middleware(CORSMiddleware, allow_origins=os.environ.get("ALLOWED_ORIGINS", "*").split(","),
                   allow_methods=["GET", "POST"], allow_headers=["*"])
engine: Engine | None = None


@app.on_event("startup")
def load():
    global engine
    engine = Engine()


@app.get("/")
def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/config.js")
def config():
    """Same-origin API when the page is served by this server. The Vercel copy overrides this file."""
    return Response(f"window.STYLE_MATCH_API = {json.dumps(os.environ.get('PUBLIC_API', ''))};",
                    media_type="application/javascript")


@app.get("/health")
def health():
    return {"ok": engine is not None, "products": len(engine.items) if engine else 0}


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
