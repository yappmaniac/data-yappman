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
Incremental mode (the step to run with every list change and on the 24th; see README):
    python tools/basket-photos/fetch_basket_photos.py --list-change [--dry-run]     # after a tranche or a pin edit
    python tools/basket-photos/fetch_basket_photos.py --top-up [--dry-run]          # monthly: also re-ask for barcodes recorded as not found or without an image
  1. look up, in the Open Food Facts product API (https://world.openfoodfacts.org/api/v2/product/<barcode>.json, one request every 5 s, same rules), each barcode in the current
     list that the full record has never seen (--top-up: also those recorded as not found or without a front image) and record found / image URL;
  2. fetch (as above) only the new image URLs;
  3. drop thumbnails, photo entries and lookups of barcodes that are no longer in the list;
  4. rewrite the slim page file. --dry-run prints counts only and makes no request.
--large also keeps a version of at most 400 px (assets/basket-photos-400/<barcode>.webp) for the product view; the 160 px thumbnails do not change.
Needs Pillow (with WebP). No other dependency.
"""
import argparse, csv, hashlib, io, json, re, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

UA = "YappmanData-BasketPhotos/1.0 (+https://data.yappman.com; data@yappman.com)"
HOST = "images.openfoodfacts.org"
MIN_DELAY = 2.0
MAX_BYTES = 6_000_000
MAX_SIDE = 160
LARGE_SIDE = 400                      # --large: a second version for the product view, in the folder <out-dir>-400
LICENSE = {"name": "CC BY-SA 3.0", "url": "https://creativecommons.org/licenses/by-sa/3.0/"}
PRODUCT = "https://world.openfoodfacts.org/product/"
ID_RE = re.compile(r"^[a-z0-9][a-z0-9.-]*$")
EXIT = {"ok": 0, "usage": 2, "blocked": 3, "limit": 4}
API_HOST = "world.openfoodfacts.org"
LOOKUP_DELAY = 5.0
API_PATH = "/api/v2/product/"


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


def check_api_url(url):
    u = urllib.parse.urlparse(url)
    if u.scheme != "https" or u.hostname != API_HOST or u.username or u.password or (u.port not in (None, 443)) or not u.path.startswith(API_PATH):
        raise ValueError(f"not an https://{API_HOST}{API_PATH} URL: {url}")
    return url


def lookup(bc, opener):
    """One product-API request. Returns {"found": bool, "image_url": str or None}. 403 and 429 raise Blocked; no retry."""
    if not re.fullmatch(r"\d{8,14}", bc):
        raise ValueError("bad barcode")
    url = check_api_url(f"https://{API_HOST}{API_PATH}{bc}.json?fields=code,image_front_url")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"}, method="GET")
    try:
        with opener.open(req, timeout=30) as r:
            data = r.read(1_000_000 + 1)
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise Blocked(f"HTTP {e.code} from {API_HOST}")
        if e.code == 404:
            return {"found": False, "image_url": None}
        raise
    if len(data) > 1_000_000:
        raise ValueError("response too large")
    j = json.loads(data.decode("utf-8"))
    prod = j.get("product") if isinstance(j, dict) else None
    if not isinstance(prod, dict) or j.get("status") == 0:
        return {"found": False, "image_url": None}
    img = prod.get("image_front_url")
    try:
        img = check_url(img) if isinstance(img, str) and img else None
    except ValueError:
        img = None
    return {"found": True, "image_url": img}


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


MAX_PIXELS = 40_000_000
FORMATS = ["JPEG", "PNG", "WEBP"]


def thumbnail(data, side=MAX_SIDE):
    """WebP, long side at most side (never enlarged), alpha flattened on white, no metadata of any kind (the pixels are copied into a fresh image, so EXIF, XMP and ICC cannot come along).
    Only JPEG, PNG and WebP are opened, the size is checked before the pixels are decoded, and a decompression-bomb warning is an error. Returns (bytes, width, height)."""
    import warnings
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        im = Image.open(io.BytesIO(data), formats=FORMATS)
        if im.width * im.height > MAX_PIXELS:
            raise ValueError("image has too many pixels")
        im.load()
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA"); bg = Image.new("RGB", im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[-1]); im = bg
    else:
        im = im.convert("RGB")
    fresh = Image.new("RGB", im.size); fresh.paste(im); im = fresh
    im.thumbnail((side, side), Image.LANCZOS)
    out = io.BytesIO(); im.save(out, format="WEBP", quality=80, method=6, exif=b"", xmp=b"", icc_profile=None)
    return out.getvalue(), im.width, im.height


def webp_chunks(b):
    """The RIFF chunk names of a WebP file (for the test and for a re-encode check)."""
    if b[:4] != b"RIFF" or b[8:12] != b"WEBP":
        raise ValueError("not a WebP")
    i, names = 12, []
    while i + 8 <= len(b):
        names.append(b[i:i + 4].decode("latin-1")); i += 8 + int.from_bytes(b[i + 4:i + 8], "little") + (int.from_bytes(b[i + 4:i + 8], "little") & 1)
    return names


def validate_manifest(m):
    """Everything the tool later turns into a file name, a path to delete or a URL to request is checked here, before any of it is used."""
    bc_re = re.compile(r"\d{8,14}")
    for bc, e in m["photos"].items():
        if not bc_re.fullmatch(bc) or not isinstance(e, dict) or e.get("file") != bc + ".webp":
            raise SystemExit(f"manifest: bad photo entry {bc!r}")
        try:
            check_url(e.get("source_url"))
        except Exception:
            raise SystemExit(f"manifest: bad source URL for {bc}")
        if "large" in e and (not isinstance(e["large"], dict) or e["large"].get("file") != bc + ".webp"):
            raise SystemExit(f"manifest: bad large entry {bc!r}")
    for iid, bcs in m["items"].items():
        if not ID_RE.match(iid) or not isinstance(bcs, list) or not all(isinstance(b, str) and bc_re.fullmatch(b) for b in bcs):
            raise SystemExit(f"manifest: bad item entry {iid!r}")
    for bc, e in m.get("lookups", {}).items():
        if not bc_re.fullmatch(bc) or not isinstance(e, dict):
            raise SystemExit(f"manifest: bad lookup entry {bc!r}")
        if e.get("image_url") is not None:
            try:
                check_url(e["image_url"])
            except Exception:
                raise SystemExit(f"manifest: bad image URL in lookup {bc}")


def load_manifest(path):
    if path.exists():
        m = json.loads(path.read_text(encoding="utf-8"))
        if m.get("schema") != 2 or not isinstance(m.get("photos"), dict) or not isinstance(m.get("items"), dict):
            raise SystemExit("manifest is not the expected shape")
        m.setdefault("lookups", {})
        validate_manifest(m)
        return m
    return {"schema": 2, "source": "Open Food Facts", "license": LICENSE, "photos": {}, "items": {}, "lookups": {}}


def write_manifest(path, m):
    m["photos"] = dict(sorted(m["photos"].items())); m["items"] = dict(sorted(m["items"].items())); m["lookups"] = dict(sorted(m.get("lookups", {}).items()))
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
            out.append({"b": bc, "s": shops, **({"l": 1} if "large" in full["photos"][bc] else {})})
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


def large_dir(out_dir):
    return out_dir.with_name(out_dir.name + "-400")


def has_large(entry, out_dir, bc):
    big = entry.get("large"); f = large_dir(out_dir) / f"{bc}.webp"
    return bool(big) and f.exists() and hashlib.sha256(f.read_bytes()).hexdigest() == big.get("sha256")


def large_record(name, data, w, h, source_sha256):
    return {"file": name, "w": w, "h": h, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "source_sha256": source_sha256}


class LimitReached(Exception):
    pass


class Counting:
    """Wraps an opener: counts requests and refuses to make more than the go's number."""
    def __init__(self, inner, limit=None):
        self.inner, self.limit, self.n = inner, limit, 0
    def open(self, req, timeout=None):
        if self.limit is not None and self.n >= self.limit:
            raise LimitReached(f"--max-requests {self.limit} reached")
        self.n += 1
        return self.inner.open(req, timeout=timeout)


def utc_today():
    return time.strftime("%Y-%m-%d", time.gmtime())


def stop_flag(manifest_path, day=None):
    return manifest_path.parent / f"STOP_{day or utc_today()}.flag"


def check_no_stop_flag(manifest_path, day=None):
    f = stop_flag(manifest_path, day)
    if f.exists():
        raise SystemExit(f"{f.name} exists: Open Food Facts answered 403 or 429 earlier today (UTC); no run until tomorrow, and only after a person has looked")


def set_stop_flag(manifest_path, why, day=None):
    f = stop_flag(manifest_path, day); f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(f"{why}\n", encoding="utf-8")


def run(items, out_dir, manifest_path, opener, delay=MIN_DELAY, sleep=time.sleep, limit=None, log=print, large=False):
    if delay < MIN_DELAY:
        raise SystemExit(f"--delay must be at least {MIN_DELAY} seconds")
    check_no_stop_flag(manifest_path)
    out_dir.mkdir(parents=True, exist_ok=True)
    if large:
        large_dir(out_dir).mkdir(parents=True, exist_ok=True)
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
        held = bool(e) and f.exists() and hashlib.sha256(f.read_bytes()).hexdigest() == e.get("sha256") and e.get("source_url") == url
        if held and (not large or has_large(e, out_dir, bc)):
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
            th, w, h = thumbnail(raw)                     # written only when the small one is not held already
            big = thumbnail(raw, LARGE_SIDE) if large else None
        except Blocked as ex:
            log(f"STOP: {ex}; nothing more is requested"); set_stop_flag(manifest_path, str(ex)); write_manifest(manifest_path, m)
            return EXIT["blocked"], done, failed, skipped
        except LimitReached as ex:
            log(f"STOP: {ex}"); write_manifest(manifest_path, m)
            return EXIT["limit"], done, failed, skipped
        except Exception as ex:
            failed += 1; log(f"skip {iid}/{bc}: {type(ex).__name__}: {ex}"); continue
        source_sha256 = hashlib.sha256(raw).hexdigest()
        if not held:
            f.write_bytes(th)
            m["photos"][bc] = {"file": f.name, "barcode": bc, "product_url": PRODUCT + bc, "source_url": url, "source_sha256": source_sha256,
                               "sha256": hashlib.sha256(th).hexdigest(), "w": w, "h": h, "bytes": len(th)}
            if not big:
                (large_dir(out_dir) / f.name).unlink(missing_ok=True)    # a large one of an earlier picture would no longer match
        if big:
            (large_dir(out_dir) / f.name).write_bytes(big[0])
            m["photos"][bc]["large"] = large_record(f.name, *big, source_sha256)
        if bc not in lst: lst.append(bc)
        done += 1; write_manifest(manifest_path, m)
    m["items"] = {k: v for k, v in m["items"].items() if v}
    write_manifest(manifest_path, m)
    return EXIT["ok"], done, failed, skipped


def seed_lookups(csv_path, manifest_path, today):
    """No network: record what an earlier coverage CSV already says (found, image URL) as lookups, so the first --list-change does not ask again."""
    m = load_manifest(manifest_path); n = 0
    for r in csv.DictReader(open(csv_path, encoding="utf-8", newline="")):
        bc = r["barcode"].strip()
        if not re.fullmatch(r"\d{8,14}", bc) or bc in m["lookups"]:
            continue
        url = (r["image_front_url"] or "").strip()
        try:
            url = check_url(url) if url and r["has_front_image"] == "y" else None
        except ValueError:
            url = None
        m["lookups"][bc] = {"found": r["found"] == "y", "image_url": url, "checked": today}; n += 1
    write_manifest(manifest_path, m)
    return n


LEFT_OUT = Path(__file__).resolve().parent / "left-out.json"


def left_out(path=None):
    """Barcodes whose picture a person looked at and turned down (another product, the back of the pack, badly blurred): {barcode: why}. Never fetched, never shown."""
    path = Path(path or LEFT_OUT)
    return {gtin(b): why for b, why in json.loads(path.read_text(encoding="utf-8")).items()} if path.exists() else {}


def list_barcodes(list_path, kinds):
    """item id -> barcodes of its cells (our list's EANs), in the list's shop order; own-label and same-product items per kinds. Aldi carries none.
    Without the barcodes of left-out.json."""
    out, no = {}, left_out()
    for i in json.loads(Path(list_path).read_text(encoding="utf-8"))["items"]:
        if i["kind"] not in kinds or not ID_RE.match(i["id"]):
            continue
        seen = []
        for sh in ("tesco", "sainsburys", "asda", "aldi"):
            for e in (i["cells"].get(sh) or {}).get("ean") or []:
                e = str(e).strip()
                if re.fullmatch(r"\d{8,14}", e) and gtin(e) not in no and gtin(e) not in [gtin(x) for x in seen]:
                    seen.append(e)
        if seen:
            out[i["id"]] = seen
    return out


def sync(list_path, kinds, out_dir, manifest_path, slim_path, opener, top_up=False, dry_run=False, sleep=time.sleep, log=print, today=None, max_requests=None, large=False):
    """The step to run with every list change (and monthly with top_up): prune, look up what is new, fetch what is new, rewrite the page file."""
    today = today or time.strftime("%Y-%m-%d")
    if not dry_run:
        check_no_stop_flag(manifest_path)
    m = load_manifest(manifest_path)
    want = list_barcodes(list_path, kinds)
    want_norm = {gtin(b) for bs in want.values() for b in bs}
    held = {gtin(b): b for b in m["photos"]}
    drop = [b for b in m["photos"] if gtin(b) not in want_norm]
    lk_drop = [b for b in m["lookups"] if gtin(b) not in want_norm]
    need = []
    for bs in want.values():
        for b in bs:
            n = gtin(b)
            if n in held or any(gtin(x) == n for x in need):
                continue
            e = next((v for k, v in m["lookups"].items() if gtin(k) == n), None)
            if e is None or (top_up and not e.get("image_url")):
                need.append(b)
    have_url = [(i, b, next(v for k, v in m["lookups"].items() if gtin(k) == gtin(b))["image_url"]) for i, bs in want.items() for b in bs
                if gtin(b) not in held and any(gtin(k) == gtin(b) and v.get("image_url") for k, v in m["lookups"].items())]
    log(f"list: {sum(len(v) for v in want.values())} barcodes over {len(want)} items; photos held {len(m['photos'])}; to drop {len(drop)}; to look up {len(need)}; image URLs already known and not yet fetched {len({b for _, b, _ in have_url})}")
    known = len({b for _, b, _ in have_url})
    again = [b for b in m["photos"] if b not in drop and not has_large(m["photos"][b], out_dir, b)] if large else []
    certain = len(need) + known + len(again)
    if large:
        log(f"large: {len(again)} held pictures to fetch once more; at most {certain + len(need)} requests in all")
    if max_requests is not None and certain > max_requests:
        raise SystemExit(f"this run needs at least {certain} requests ({len(need)} lookups, {certain - len(need)} downloads); --max-requests is {max_requests}: nothing is requested")
    if dry_run:
        info = {"drop": len(drop), "lookup": len(need), "fetch_known": known}
        if large:
            info.update(large_again=len(again), at_most=certain + len(need))
        return EXIT["ok"], info
    for b in drop:
        f = out_dir / m["photos"][b]["file"]
        if f.exists(): f.unlink()
        (large_dir(out_dir) / m["photos"][b]["file"]).unlink(missing_ok=True)
        del m["photos"][b]
    for b in lk_drop: m["lookups"].pop(b, None)
    code = EXIT["ok"]
    for k, b in enumerate(need):
        if k: sleep(LOOKUP_DELAY)
        try:
            res = lookup(b, opener)
        except Blocked as ex:
            log(f"STOP: {ex}; nothing more is requested"); code = EXIT["blocked"]; set_stop_flag(manifest_path, str(ex)); break
        except LimitReached as ex:
            log(f"STOP: {ex}"); code = EXIT["limit"]; break
        except Exception as ex:
            log(f"skip lookup {b}: {type(ex).__name__}: {ex}"); continue
        m["lookups"][b] = {"found": res["found"], "image_url": res["image_url"], "checked": today}
        write_manifest(manifest_path, m)
    write_manifest(manifest_path, m)
    if code == EXIT["ok"]:
        held = {gtin(b) for b in m["photos"]}
        rows, seen = [], set()
        for i, bs in want.items():
            for b in bs:
                e = next((v for kk, v in m["lookups"].items() if gtin(kk) == gtin(b)), None)
                if gtin(b) not in held and e and e.get("image_url") and gtin(b) not in seen:
                    seen.add(gtin(b)); rows.append((i, b, e["image_url"]))
        if large:                                      # held pictures without a large version: the same address once more
            by_code = {gtin(b): i for i, bs in want.items() for b in bs}
            rows += [(by_code[gtin(b)], b, p["source_url"]) for b, p in m["photos"].items() if gtin(b) in by_code and not has_large(p, out_dir, b)]
        code, done, failed, skipped = run(rows, out_dir, manifest_path, opener, MIN_DELAY, sleep=sleep, log=log, large=large)
        log(f"fetched {done}, failed {failed}")
    m = load_manifest(manifest_path)
    held = {gtin(b): b for b in m["photos"]}
    m["items"] = {i: [held[gtin(b)] for b in bs if gtin(b) in held] for i, bs in want.items()}
    m["items"] = {i: v for i, v in m["items"].items() if v}
    write_manifest(manifest_path, m)
    write_slim(slim_path, m, list_path)
    return code, {"photos": len(m["photos"]), "items": len(m["items"])}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv")
    ap.add_argument("--list", default="data/basket-pilot-list.json")
    ap.add_argument("--out-dir", default="assets/basket-photos")
    ap.add_argument("--manifest", default="tools/basket-photos/photos-full.json")
    ap.add_argument("--slim", default="data/basket-photos.json")
    ap.add_argument("--kinds", default="s,o")
    ap.add_argument("--delay", type=float, default=MIN_DELAY)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--max-requests", type=int, help="refuse a run that needs more requests than this (the count in the go), and never make more")
    ap.add_argument("--list-change", action="store_true", help="incremental: prune, look up new barcodes (1 per 5 s), fetch new images, rewrite the page file")
    ap.add_argument("--seed-from-csv", metavar="CSV", help="no network: record the found/image results of an earlier coverage CSV as lookups")
    ap.add_argument("--large", action="store_true", help=f"also keep a version of at most {LARGE_SIDE} px in <out-dir>-400; held pictures without one are downloaded once more")
    ap.add_argument("--top-up", action="store_true", help="like --list-change, and also ask again about barcodes recorded as not found or without an image")
    a = ap.parse_args(argv)
    kinds = set(a.kinds.split(","))
    if not kinds <= {"s", "o"}:
        return EXIT["usage"]
    if a.seed_from_csv:
        print(seed_lookups(a.seed_from_csv, Path(a.manifest), time.strftime("%Y-%m-%d")), "lookups recorded from the CSV; no request made"); return 0
    if a.list_change or a.top_up:
        code, info = sync(a.list, kinds, Path(a.out_dir), Path(a.manifest), Path(a.slim), Counting(make_opener(), a.max_requests), top_up=a.top_up, dry_run=a.dry_run, max_requests=a.max_requests, large=a.large)
        print(json.dumps(info), f"exit {code}"); return code
    if not a.csv:
        return EXIT["usage"]
    items = plan(a.csv, a.list, kinds)
    if a.dry_run:
        print(f"{len(items)} images would be requested from {HOST}, one every {a.delay:g} s (no request is made)"); return 0
    if a.max_requests is not None and len({b for _, b, _ in items}) > a.max_requests:
        raise SystemExit(f"{len({b for _, b, _ in items})} images would be requested; --max-requests is {a.max_requests}: nothing is requested")
    code, done, failed, skipped = run(items, Path(a.out_dir), Path(a.manifest), Counting(make_opener(), a.max_requests), a.delay, limit=a.limit, large=a.large)
    write_slim(Path(a.slim), load_manifest(Path(a.manifest)), a.list)
    print(f"downloaded {done}, failed {failed}, already held {skipped}, exit {code}")
    return code


if __name__ == "__main__":
    sys.exit(main())
