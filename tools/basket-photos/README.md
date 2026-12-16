# Basket product photos (Open Food Facts)

`fetch_basket_photos.py` downloads each product's front image once from `images.openfoodfacts.org` (https only; no proxy, cookies or login; one request every 2 seconds or slower; identifiable User-Agent; stops at the first 429 or 403; no retries), makes a WebP thumbnail of at most 160 px with no metadata, writes it to `assets/basket-photos/<barcode>.webp` and records it in `tools/basket-photos/photos-full.json` (barcode, Open Food Facts product URL, source image URL, sha256 of the source and of the thumbnail, size; item to barcodes) and the slim page file `data/basket-photos.json` (item, barcode, shops). The page shows only these self-hosted thumbnails; it never requests anything from Open Food Facts. An item without a thumbnail shows its aisle icon.

Photos are CC BY-SA 3.0 (Open Food Facts contributors); the page's credits block says so and says our resized copies are shared under the same licence.

Kinds: `s` by default; `--kinds s,o` adds own-label items (the page shows the photo of the shop the visitor chose as theirs, else the first).

    python tools/basket-photos/fetch_basket_photos.py --csv COVERAGE.csv --dry-run      # counts only, no request
    python tools/basket-photos/fetch_basket_photos.py --csv COVERAGE.csv [--kinds s,o] [--limit N]

Run it only with a go that names the file, the kinds, the count and the pace. Tests: `python -m pytest tools/basket-photos` (no network).
