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

## Next steps
2. Image embeddings (Marqo-FashionSigLIP) for every product image.
3. Similarity search: same category, different brand, optional price cap.
4. Simple web page: paste a product URL or upload a photo, see matches.
