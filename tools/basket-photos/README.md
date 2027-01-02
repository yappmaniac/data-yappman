# Basket product photos (Open Food Facts)

`fetch_basket_photos.py` downloads each product's front image once from `images.openfoodfacts.org` (https only; no proxy, cookies or login; one request every 2 seconds or slower; identifiable User-Agent; stops at the first 429 or 403; no retries), makes a WebP thumbnail of at most 160 px with no metadata, writes it to `assets/basket-photos/<barcode>.webp` and records it in `tools/basket-photos/photos-full.json` (barcode, Open Food Facts product URL, source image URL, sha256 of the source and of the thumbnail, size; item to barcodes) and the slim page file `data/basket-photos.json` (item, barcode, shops). The page shows only these self-hosted thumbnails; it never requests anything from Open Food Facts. An item without a thumbnail shows its aisle icon.

Photos are CC BY-SA 3.0 (Open Food Facts contributors); the page's credits block says so and says our resized copies are shared under the same licence.

Bigger versions: `--large` also keeps a WebP of at most 400 px (never enlarged, no metadata) in `assets/basket-photos-400/<barcode>.webp`, made from the same download. The 160 px thumbnails stay byte for byte. A picture already held without a large version is downloaded once more (one request each, counted in the dry run and in `--max-requests`). The full record keeps it under the photo's `large` (file, size, bytes, sha256, source sha256); the slim page file marks the entry with `"l": 1`. Same licence and credit as the small ones (CC BY-SA 3.0, Open Food Facts contributors; our resized copies are shared under the same licence). The page does not show them yet. Once large versions are kept, give `--large` with every `--list-change` and `--top-up`.

Kinds: `s` by default; `--kinds s,o` adds own-label items (the page shows the photo of the shop the visitor chose as theirs, else the first).

    python tools/basket-photos/fetch_basket_photos.py --csv COVERAGE.csv --dry-run      # counts only, no request
    python tools/basket-photos/fetch_basket_photos.py --csv COVERAGE.csv [--kinds s,o] [--limit N]

Run it only with a go that names the file, the kinds, the count and the pace. Tests: `python -m pytest tools/basket-photos` (no network).

## The routine step: run it with every list change and on the 24th

Photos follow the list. After any change to `data/basket-pilot-list.json` (a tranche, a pin edit, a retired item) and once a month on the 24th, run, from the repo root:

    python tools/basket-photos/fetch_basket_photos.py --list-change --dry-run     # counts only, no request
    python tools/basket-photos/fetch_basket_photos.py --list-change               # after a list change
    python tools/basket-photos/fetch_basket_photos.py --top-up                    # on the 24th: also asks again about barcodes recorded as not found or without an image

What it does, in order:
1. looks up each barcode in the current list (the EANs of its cells, same-product and own-label items) that the full record has never seen, in the Open Food Facts product API (`https://world.openfoodfacts.org/api/v2/product/<barcode>.json`), one request every 5 seconds, same User-Agent, https only, stop at the first 429 or 403, no retry; the answer (found, image URL, date) is recorded in `photos-full.json` under `lookups`;
2. downloads, as above (one request every 2 seconds), only the image URLs it has not yet fetched;
3. drops the thumbnail, photo entry, lookup and item entry of every barcode that is no longer in the list;
4. rewrites the slim page file `data/basket-photos.json`.
Then run the site tests and commit `assets/basket-photos/`, `tools/basket-photos/photos-full.json` and `data/basket-photos.json` with the list change.

Each real run (not the dry run) is a network action on a public service: it is run under a go that names the command, the expected counts from the dry run and the pace. `--seed-from-csv CSV` records the results of an earlier coverage CSV as lookups without any request (it was run once, on 16 December 2026, from the coverage file the first run used).

## Limits added after the security read (16 Dec 2026)
- `--max-requests N`: the count in the go. A run that needs more requests (lookups plus known downloads) is refused before any request, and the tool never makes more than N (exit 4 if it reaches N).
- After a 403 or 429 the tool writes `tools/basket-photos/STOP_<UTC date>.flag` and exits 3; no run (real or incremental) starts on a day that has such a flag, and the flag is deleted only by a person after looking. A dry run makes no request and may still run.
- Images: only JPEG, PNG and WebP are opened, the size is checked before decoding (limit 40 million pixels), a decompression-bomb warning is an error, and the thumbnail is built from copied pixels so EXIF, XMP and ICC profiles cannot come along. The committed 590 thumbnails were checked: every file holds a single `VP8 ` image chunk and nothing else (none needed re-encoding).
- The manifest is validated on every load, before anything is deleted or requested: barcode keys (8 to 14 digits), `file` equal to key plus `.webp`, source and image URLs on `images.openfoodfacts.org` over https, item ids and barcodes in the item lists.

Look at the new pictures after every run. A picture that shows another product, the back of the pack or a blur goes into `left-out.json` with the reason; it is then never fetched or shown again. A site test fails when the list holds a barcode that was never looked up.
