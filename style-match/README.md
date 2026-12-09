# style-match

Prototype: see a product you like on one Indian brand's site, find similar products from **other** brands.

## Step 1: catalog (done)

A cross-brand catalog built from the public Shopify `/products.json` feeds of 13 Indian D2C fashion brands
(no marketplace scraping). Brands are listed in `catalog/brands.json`.

```bash
python catalog/build_catalog.py      # fetch all brands  -> data/catalog.db  (~10 min, ~95k products)
python catalog/categorize.py         # add clean category + gender columns
```

Options: `build_catalog.py --brands snitch libas --max-pages 2` for a quick partial run.

Each row in `data/catalog.db` (table `products`) has brand, title, product URL, price range, MRP,
store currency, stock status, options (sizes/colours), primary + all image URLs, a clean `category`
(32 values: saree, ethnic-set, kurta, shirt, t-shirt, jeans, ...) and `gender`.

Known limits:
- Shopify caps `/products.json` at 100 pages, so Libas is truncated at 25,000 products.
- Kalki's `www` domain is its US store; its prices are in **USD** (see the `currency` column).
- `category` is keyword based; ~130 products land in `other`. The image model can fill those in later.
- `data/` is not committed (the database is ~300 MB). Rebuild it with the commands above.

Re-running `build_catalog.py` is a **sync**: it adds new products, updates changed ones (keeping
their category), and marks products that vanished from a full sweep as `active = 0`. It prints
seen / new / changed / removed per brand.

## Step 2: style fingerprints

```bash
python embed/embed_images.py          # ~87k images, ~2.5 h on 4 CPUs; resumable
python embed/embed_images.py --limit 500
```

Every clothing image goes through **Marqo-FashionSigLIP** (open_clip) and becomes a 768-number
fingerprint; similar-looking products get similar fingerprints. They are stored in the `embeddings`
table **keyed by image URL**. Shopify image URLs change only when the photo changes, so price or
stock changes never cause re-embedding and a re-run only processes new images. In-stock products
are processed first.

## Step 3: similarity search

```bash
python search/engine.py https://www.snitch.co.in/products/<handle> [max_price_inr]
```

`search/engine.py` loads all fingerprints into memory, fingerprints the query image, and ranks by
cosine similarity, keeping only: same category, same gender (unisex matches both), **other brands**,
in stock, and under the price cap. Results are capped per brand and near-identical images
(colourways of one garment) are collapsed. Query by catalog link, any Shopify product link,
any page with an `og:image`, or an uploaded image (category guessed by the model).

Gender: product text wins when it says men/women; otherwise a confident read of the photo by the
same model (99.8% accurate on products whose gender is in the title); otherwise the brand's usual
gender. This catches e.g. Aachho's and Kalki's menswear.

`python search/demo.py` renders sample searches to `data/demo.html`.

## Step 4: web page

```bash
pip install fastapi uvicorn python-multipart
uvicorn app.server:app --port 8000      # then open http://localhost:8000
```

Paste a product link (any of our brands, any Shopify product page, or any page with an `og:image`)
or upload a photo/screenshot. Optional: max price, category and gender overrides. Results link
straight to the product page. `POST /api/reload` picks up new fingerprints without a restart.

## Hosting

- **Web page**: Vercel (static `index.html` + `config.js` pointing at the API).
- **Search API**: Hugging Face Docker Space `amitmina/style-match` (`deploy/space/`), needs HF PRO.
- **Data**: private HF dataset `amitmina/style-match-data` holding the slim `catalog.db`
  (active clothing products with fingerprints, ~150-210 MB), downloaded by the Space at startup.
  The Space needs a read token as the secret `HF_TOKEN`.

```bash
python deploy/deploy.py data     # export + upload data (after a sync/embed run)
python deploy/deploy.py space    # upload API code; the Space rebuilds
python deploy/deploy.py web      # deploy the page to Vercel (VERCEL_TEAM_ID optional)
python deploy/deploy.py status
```
Tokens come from `HF_TOKEN` / `VERCEL_TOKEN`.

## Next steps
5. Quality check on ~30 hand-picked products.
6. Scheduled daily sync + embed + `deploy.py data`.
