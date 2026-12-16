#!/usr/bin/env python3
"""Fetch product photos for the Basket check from Open Food Facts, once each, and store small thumbnails in this repo.

    python tools/basket-photos/fetch_basket_photos.py --csv COVERAGE.csv [--kinds s] [--limit N] [--dry-run]

Rules (all enforced here, none left to the caller):
  * only https://images.openfoodfacts.org/ URLs; no proxy, no cookies, no login, no redirect to another host;
  * one request every 2 seconds or slower (a delay below 2 is refused); an identifiable User-Agent;
  * the run STOPS at the first 429 or 403 (exit 3); there is no retry ladder: any other failure is recorded and skipped;
  * each source image is downloaded once: an item already in the manifest with its thumbnail on disk and the right sha256 is skipped;
  * the thumbnail is a WebP, at most 160 px on its long side, with no metadata (EXIF, ICC and the like are not written);
  * one thumbnail per product barcode (assets/basket-photos/<barcode>.webp); an item can have several (one per shop's product), and the page shows the one
    for the shop the visitor chose as theirs, else the first, each with its own Open Food Facts link;
  * the page never hotlinks: it shows only the thumbnails stored under assets/basket-photos/, listed in the slim page file data/basket-photos.json
    (item -> barcode and shops); the full record (source URLs, hashes, sizes) is tools/basket-photos/photos-full.json.
Kinds: 's' (the same product at the shops) by default; --kinds s,o adds own-label items, whose photo shows one shop's pack (the page picks by the visitor's shop).
Needs Pillow (with WebP). No other dependency.
"""
import argparse, csv, hashlib, io, json, re, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

UA = "YappmanData-BasketPhotos/1.0 (+https://data.yappman.com; data@yappman.com)"
HOST = "images.openfoodfacts.org"
MIN_DELAY = 2.0
MAX_BYTES = 6_000_000
MAX_SIDE = 160
LICENSE = {"name": "CC BY-SA 3.0", "url": "https://creativecommons.org/licenses/by-sa/3.0/"}
PRODUCT = "https://world.openfoodfacts.org/product/"
ID_RE = re.compile(r"^[a-z0-9][a-z0-9.-]*$")
EXIT = {"ok": 0, "usage": 2, "blocked": 3}


class Blocked(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def make_opener():
    """No proxy, no cookie jar, no redirects."""
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def check_url(url):
    u = urllib.parse.urlparse(url)
    if u.scheme != "https" or u.hostname != HOST or u.username or u.password or (u.port not in (None, 443)):
        raise ValueError(f"not an https://{HOST}/ URL: {url}")
    return url


def download(url, opener):
    check_url(url)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "image/*"}, method="GET")
    try:
        with opener.open(req, timeout=30) as r:
            ctype = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            data = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise Blocked(f"HTTP {e.code} from {HOST}")
        raise
    if len(data) > MAX_BYTES:
        raise ValueError("image too large")
    if ctype not in ("image/jpeg", "image/png", "image/webp"):
        raise ValueError(f"unexpected content type {ctype!r}")
    return data


def thumbnail(data):
    """WebP, long side at most MAX_SIDE, alpha flattened on white, no metadata. Returns (bytes, width, height)."""
    from PIL import Image
    im = Image.open(io.BytesIO(data)); im.load()
    if im.width * im.height > 40_000_000:
        raise ValueError("image has too many pixels")
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA"); bg = Image.new("RGB", im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[-1]); im = bg
    else:
        im = im.convert("RGB")
    im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    out = io.BytesIO(); im.save(out, format="WEBP", quality=80, method=6, exif=b"", icc_profile=None)
    return out.getvalue(), im.width, im.height


def load_manifest(path):
    if path.exists():
        m = json.loads(path.read_text(encoding="utf-8"))
        if m.get("schema") != 2 or not isinstance(m.get("photos"), dict) or not isinstance(m.get("items"), dict):
            raise SystemExit("manifest is not the expected shape")
        return m
    return {"schema": 2, "source": "Open Food Facts", "license": LICENSE, "photos": {}, "items": {}}


def write_manifest(path, m):
    m["photos"] = dict(sorted(m["photos"].items())); m["items"] = dict(sorted(m["items"].items()))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(m, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="")


def gtin(x):
    return str(x).strip().lstrip("0")


def slim(full, list_path):
    """The page-facing file: item -> [{b: barcode, s: [shops whose product has that barcode in our list]}]. Nothing else the page does not need."""
    cells = {i["id"]: i["cells"] for i in json.loads(Path(list_path).read_text(encoding="utf-8"))["items"]}
    items = {}
    for iid, bcs in sorted(full["items"].items()):
        out = []
        for bc in bcs:
            if bc not in full["photos"] or iid not in cells:
                continue
            shops = [sh for sh, c in cells[iid].items() if any(gtin(e) == gtin(bc) for e in (c.get("ean") or []))]
            out.append({"b": bc, "s": shops})
        if out:
            items[iid] = out
    return {"schema": 1, "license": full["license"], "items": items}


def write_slim(path, full, list_path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(slim(full, list_path), indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="")


def plan(csv_path, list_path, kinds):
    kind = {i["id"]: i["kind"] for i in json.loads(Path(list_path).read_text(encoding="utf-8"))["items"]}
    out = []
    for r in csv.DictReader(open(csv_path, encoding="utf-8", newline="")):
        iid, bc, url = r["item_id"], r["barcode"].strip(), (r["image_front_url"] or "").strip()
        if r["found"] != "y" or r["has_front_image"] != "y" or not url:
            continue
        if iid not in kind or kind[iid] not in kinds or not ID_RE.match(iid) or not re.fullmatch(r"\d{8,14}", bc):
            continue
        check_url(url)
        out.append((iid, bc, url))
    return out


def run(items, out_dir, manifest_path, opener, delay=MIN_DELAY, sleep=time.sleep, limit=None, log=print):
    if delay < MIN_DELAY:
        raise SystemExit(f"--delay must be at least {MIN_DELAY} seconds")
    out_dir.mkdir(parents=True, exist_ok=True)
    m = load_manifest(manifest_path)
    done = failed = skipped = 0
    first = True
    seen = set()
    for iid, bc, url in items:
        lst = m["items"].setdefault(iid, [])
        if bc in seen:                                     # the same barcode under another item: one download serves both
            if bc in m["photos"] and bc not in lst: lst.append(bc)
            continue
        seen.add(bc)
        e = m["photos"].get(bc); f = out_dir / f"{bc}.webp"
        if e and f.exists() and hashlib.sha256(f.read_bytes()).hexdigest() == e.get("sha256") and e.get("source_url") == url:
            skipped += 1
            if bc not in lst: lst.append(bc)
            continue
        if limit is not None and done >= limit:
            break
        if not first:
            sleep(delay)
        first = False
        try:
            raw = download(url, opener)
            th, w, h = thumbnail(raw)
        except Blocked as ex:
            log(f"STOP: {ex}; nothing more is requested"); write_manifest(manifest_path, m)
            return EXIT["blocked"], done, failed, skipped
        except Exception as ex:
            failed += 1; log(f"skip {iid}/{bc}: {type(ex).__name__}: {ex}"); continue
        f.write_bytes(th)
        m["photos"][bc] = {"file": f.name, "barcode": bc, "product_url": PRODUCT + bc, "source_url": url, "source_sha256": hashlib.sha256(raw).hexdigest(),
                           "sha256": hashlib.sha256(th).hexdigest(), "w": w, "h": h, "bytes": len(th)}
        if bc not in lst: lst.append(bc)
        done += 1; write_manifest(manifest_path, m)
    m["items"] = {k: v for k, v in m["items"].items() if v}
    write_manifest(manifest_path, m)
    return EXIT["ok"], done, failed, skipped


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--list", default="data/basket-pilot-list.json")
    ap.add_argument("--out-dir", default="assets/basket-photos")
    ap.add_argument("--manifest", default="tools/basket-photos/photos-full.json")
    ap.add_argument("--slim", default="data/basket-photos.json")
    ap.add_argument("--kinds", default="s")
    ap.add_argument("--delay", type=float, default=MIN_DELAY)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    kinds = set(a.kinds.split(","))
    if not kinds <= {"s", "o"}:
        return EXIT["usage"]
    items = plan(a.csv, a.list, kinds)
    if a.dry_run:
        print(f"{len(items)} images would be requested from {HOST}, one every {a.delay:g} s (no request is made)"); return 0
    code, done, failed, skipped = run(items, Path(a.out_dir), Path(a.manifest), make_opener(), a.delay, limit=a.limit)
    write_slim(Path(a.slim), load_manifest(Path(a.manifest)), a.list)
    print(f"downloaded {done}, failed {failed}, already held {skipped}, exit {code}")
    return code


if __name__ == "__main__":
    sys.exit(main())
