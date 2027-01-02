import csv, hashlib, io, json, sys, urllib.error
from pathlib import Path
import pytest
from PIL import Image
sys.path.insert(0, str(Path(__file__).parent))
import fetch_basket_photos as F

URL = "https://images.openfoodfacts.org/images/products/500/018/102/4043/front_en.30.400.jpg"


def jpeg(size=(400, 300), exif=True):
    im = Image.new("RGB", size, (200, 30, 30)); b = io.BytesIO()
    kw = {}
    if exif:
        e = Image.Exif(); e[0x010F] = "SecretCamera"; kw["exif"] = e.tobytes()
    im.save(b, "JPEG", **kw); return b.getvalue()


class Resp:
    def __init__(self, data, ctype="image/jpeg"): self.data = data; self.headers = {"Content-Type": ctype}
    def read(self, n=-1): return self.data[:n] if n >= 0 else self.data
    def __enter__(self): return self
    def __exit__(self, *a): return False


class Opener:
    def __init__(self, fn): self.fn = fn; self.calls = []
    def open(self, req, timeout=None):
        self.calls.append((req.full_url, req.get_header("User-agent"), dict(req.header_items())))
        return self.fn(req)


def setup(tmp_path, rows, kinds=None):
    lst = tmp_path / "list.json"
    lst.write_text(json.dumps({"items": [{"id": i, "kind": k} for i, k in (kinds or {r[0]: "s" for r in rows}).items()]}))
    c = tmp_path / "cov.csv"
    with open(c, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["item_id", "aisle", "barcode", "found", "has_front_image", "image_front_url"])
        for r in rows: w.writerow(r)
    return c, lst


def test_thumbnail_is_small_webp_without_metadata():
    th, w, h = F.thumbnail(jpeg((1200, 800)))
    im = Image.open(io.BytesIO(th))
    assert im.format == "WEBP" and max(im.size) == F.MAX_SIDE == 160 and im.size == (w, h)
    assert not im.info.get("exif") and not im.info.get("icc_profile") and b"SecretCamera" not in th and b"Exif" not in th[:200]
    th2, w2, h2 = F.thumbnail(jpeg((60, 40)))
    assert (w2, h2) == (60, 40)                                   # never enlarged


def test_only_the_open_food_facts_image_host_over_https():
    for bad in ["http://images.openfoodfacts.org/x.jpg", "https://world.openfoodfacts.org/x.jpg", "https://evil.example/x.jpg", "https://images.openfoodfacts.org.evil.example/x.jpg",
                "https://user@images.openfoodfacts.org/x.jpg", "https://images.openfoodfacts.org:8443/x.jpg"]:
        with pytest.raises(ValueError):
            F.check_url(bad)
    assert F.check_url(URL) == URL
    op = F.make_opener()
    assert not any(isinstance(h, __import__("urllib.request").request.HTTPCookieProcessor) for h in op.handlers)
    assert not any(h.__class__.__name__ == "ProxyHandler" for h in op.handlers)        # an empty ProxyHandler adds no handler: no proxy is used, whatever the environment says


def test_plan_filters_by_found_image_kind_and_host(tmp_path):
    rows = [("a-1", "x", "5000181024043", "y", "y", URL), ("b-2", "x", "5000181024050", "y", "n", ""), ("c-3", "x", "5000181024692", "n", "n", ""), ("d-4", "x", "5000181024999", "y", "y", URL)]
    c, l = setup(tmp_path, rows, {"a-1": "s", "b-2": "s", "c-3": "s", "d-4": "o"})
    assert [p[0] for p in F.plan(c, l, {"s"})] == ["a-1"]
    assert [p[0] for p in F.plan(c, l, {"s", "o"})] == ["a-1", "d-4"]
    c2, l2 = setup(tmp_path, [("a-1", "x", "5000181024043", "y", "y", "https://evil.example/a.jpg")])
    with pytest.raises(ValueError):
        F.plan(c2, l2, {"s"})


def test_run_downloads_once_throttles_and_writes_the_manifest(tmp_path):
    items = [("a-1", "5000181024043", URL), ("b-2", "5000181024050", URL.replace("4043", "4050"))]
    op = Opener(lambda r: Resp(jpeg())); sleeps = []
    out, man = tmp_path / "p", tmp_path / "m.json"
    code, done, failed, skipped = F.run(items, out, man, op, sleep=sleeps.append, log=lambda *_: None)
    assert (code, done, failed, skipped) == (0, 2, 0, 0) and sleeps == [2.0]           # one wait between the two requests, none before the first
    assert all(c[1] == F.UA for c in op.calls) and "Cookie" not in {k for c in op.calls for k in c[2]} and "Authorization" not in {k for c in op.calls for k in c[2]}
    m = json.loads(man.read_text())
    e = m["photos"]["5000181024043"]
    assert m["schema"] == 2 and m["license"]["name"] == "CC BY-SA 3.0" and e["product_url"] == "https://world.openfoodfacts.org/product/5000181024043" and e["source_url"] == URL
    assert e["file"] == "5000181024043.webp" and m["items"] == {"a-1": ["5000181024043"], "b-2": ["5000181024050"]}
    assert e["sha256"] == hashlib.sha256((out / e["file"]).read_bytes()).hexdigest() and e["bytes"] == (out / e["file"]).stat().st_size and len(e["source_sha256"]) == 64
    op2 = Opener(lambda r: Resp(jpeg()))
    assert F.run(items, out, man, op2, sleep=lambda s: None, log=lambda *_: None)[1:] == (0, 0, 2) and op2.calls == []          # once only


def test_the_run_stops_at_the_first_429_or_403_with_no_retry(tmp_path):
    for code in (429, 403):
        items = [("a-1", "5000181024043", URL), ("b-2", "5000181024050", URL.replace("4043", "4050")), ("c-3", "5000181024692", URL.replace("4043", "4692"))]
        n = {"k": 0}
        def fn(req):
            n["k"] += 1
            if n["k"] == 2: raise urllib.error.HTTPError(req.full_url, code, "x", {}, None)
            return Resp(jpeg())
        op = Opener(fn)
        (tmp_path / str(code)).mkdir()
        res = F.run(items, tmp_path / str(code) / "p", tmp_path / str(code) / "m.json", op, sleep=lambda s: None, log=lambda *_: None)
        assert res == (3, 1, 0, 0) and len(op.calls) == 2                      # the third item is never requested, the second is not retried
        assert list(json.loads((tmp_path / str(code) / "m.json").read_text())["photos"]) == ["5000181024043"]


def test_other_failures_are_skipped_not_retried_and_a_delay_below_two_seconds_is_refused(tmp_path):
    items = [("a-1", "5000181024043", URL)]
    op = Opener(lambda r: Resp(b"not an image"))
    assert F.run(items, tmp_path / "p", tmp_path / "m.json", op, sleep=lambda s: None, log=lambda *_: None)[:3] == (0, 0, 1) and len(op.calls) == 1
    op2 = Opener(lambda r: Resp(jpeg(), "text/html"))
    assert F.run(items, tmp_path / "p", tmp_path / "m.json", op2, sleep=lambda s: None, log=lambda *_: None)[2] == 1
    with pytest.raises(SystemExit):
        F.run(items, tmp_path / "p", tmp_path / "m.json", op, delay=1.0)


def test_one_download_per_barcode_even_when_two_items_use_it_and_several_photos_per_item(tmp_path):
    items = [("a-1", "5000181024043", URL), ("a-1", "5000181024050", URL.replace("4043", "4050")), ("b-2", "5000181024043", URL)]
    op = Opener(lambda r: Resp(jpeg())); out, man = tmp_path / "p", tmp_path / "m.json"
    res = F.run(items, out, man, op, sleep=lambda s: None, log=lambda *_: None)
    assert res == (0, 2, 0, 0) and len(op.calls) == 2
    m = json.loads(man.read_text())
    assert m["items"] == {"a-1": ["5000181024043", "5000181024050"], "b-2": ["5000181024043"]} and sorted(p.name for p in out.iterdir()) == ["5000181024043.webp", "5000181024050.webp"]


def test_the_slim_page_file_maps_each_photo_to_the_shops_whose_product_has_that_barcode(tmp_path):
    lst = tmp_path / "list.json"
    lst.write_text(json.dumps({"items": [{"id": "a-1", "kind": "o", "cells": {"tesco": {"ean": ["5000181024043"]}, "asda": {"ean": ["05000181024043"]}, "sainsburys": {"ean": ["5000181024050"]}, "aldi": {}}}]}))
    full = {"schema": 2, "license": F.LICENSE, "photos": {"5000181024043": {}, "5000181024050": {}}, "items": {"a-1": ["5000181024050", "5000181024043", "9999999999999"], "zz": ["5000181024043"]}}
    sl = F.slim(full, lst)
    assert sl == {"schema": 1, "license": F.LICENSE, "items": {"a-1": [{"b": "5000181024050", "s": ["sainsburys"]}, {"b": "5000181024043", "s": ["tesco", "asda"]}]}}   # unknown barcode and unknown item are left out
    assert set(sl["items"]["a-1"][0]) == {"b", "s"}                       # nothing the page does not need


# ---------- incremental mode: --list-change and --top-up ----------

API = "https://world.openfoodfacts.org/api/v2/product/"


def list_file(tmp_path, items):
    p = tmp_path / "list.json"
    p.write_text(json.dumps({"items": [{"id": i, "kind": k, "cells": {sh: {"ean": [e]} for sh, e in cells.items()}} for i, k, cells in items]}))
    return p


def api_opener(table, calls=None):
    """table: barcode -> (status, image_url or None) for the API; any images.openfoodfacts.org URL returns a jpeg."""
    def fn(req):
        u = req.full_url
        if calls is not None: calls.append(u)
        if u.startswith(API):
            bc = u[len(API):].split(".json")[0]
            st = table.get(bc, (404, None))
            if st[0] in (403, 429): raise urllib.error.HTTPError(u, st[0], "x", {}, None)
            if st[0] == 404: raise urllib.error.HTTPError(u, 404, "nf", {}, None)
            return Resp(json.dumps({"status": 1, "product": {"code": bc, "image_front_url": st[1]}}).encode(), "application/json")
        return Resp(jpeg())
    return Opener(fn)


def img(bc): return f"https://images.openfoodfacts.org/images/products/{bc}/front_en.1.400.jpg"


def test_lookup_uses_only_the_product_api_host_and_path_and_checks_the_image_url():
    for bad in ["http://world.openfoodfacts.org/api/v2/product/1.json", "https://images.openfoodfacts.org/api/v2/product/1.json", "https://world.openfoodfacts.org/other/1.json", "https://evil.example/api/v2/product/1.json"]:
        with pytest.raises(ValueError): F.check_api_url(bad)
    op = api_opener({"5000181024043": (200, "https://evil.example/x.jpg")})
    assert F.lookup("5000181024043", op) == {"found": True, "image_url": None}                  # an image URL on another host is dropped
    assert F.lookup("5000181024999", api_opener({})) == {"found": False, "image_url": None}      # 404 is 'not found', not an error
    with pytest.raises(ValueError): F.lookup("abc", op)


def test_list_change_looks_up_new_barcodes_at_one_per_five_seconds_fetches_new_images_and_prunes(tmp_path):
    lst = list_file(tmp_path, [("a-1", "s", {"tesco": "5000181024043"}), ("b-2", "o", {"tesco": "5000181024050", "asda": "5000181024692"})])
    out, man, slim = tmp_path / "p", tmp_path / "full.json", tmp_path / "slim.json"
    calls, sleeps = [], []
    op = api_opener({"5000181024043": (200, img("5000181024043")), "5000181024050": (200, None), "5000181024692": (200, img("5000181024692"))}, calls)
    code, info = F.sync(lst, {"s", "o"}, out, man, slim, op, sleep=sleeps.append, log=lambda *_: None, today="2026-12-17")
    assert code == 0 and info == {"photos": 2, "items": 2}
    assert sleeps.count(5.0) == 2 and sleeps.count(2.0) == 1                                     # 3 lookups (two waits of 5 s), 2 fetches (one wait of 2 s)
    assert [c for c in calls if c.startswith(API)] == [API + b + ".json?fields=code,image_front_url" for b in ("5000181024043", "5000181024050", "5000181024692")]
    m = json.loads(man.read_text())
    assert m["lookups"]["5000181024050"] == {"found": True, "image_url": None, "checked": "2026-12-17"} and sorted(m["photos"]) == ["5000181024043", "5000181024692"]
    assert json.loads(slim.read_text())["items"] == {"a-1": [{"b": "5000181024043", "s": ["tesco"]}], "b-2": [{"b": "5000181024692", "s": ["asda"]}]}
    # second run: nothing new, no request
    calls.clear(); op2 = api_opener({}, calls)
    assert F.sync(lst, {"s", "o"}, out, man, slim, op2, sleep=lambda s: None, log=lambda *_: None)[0] == 0 and calls == []
    # a barcode leaves the list: its thumbnail, photo entry, lookup and slim entry go; a new item arrives and is looked up
    lst2 = list_file(tmp_path, [("b-2", "o", {"tesco": "5000181024050", "asda": "5000181024692"}), ("c-3", "s", {"tesco": "5000181024999"})])
    op3 = api_opener({"5000181024999": (200, img("5000181024999"))}, calls)
    code, info = F.sync(lst2, {"s", "o"}, out, man, slim, op3, sleep=lambda s: None, log=lambda *_: None)
    m = json.loads(man.read_text())
    assert code == 0 and not (out / "5000181024043.webp").exists() and "5000181024043" not in m["photos"] and "5000181024043" not in m["lookups"] and "a-1" not in m["items"]
    assert sorted(p.name for p in out.iterdir()) == ["5000181024692.webp", "5000181024999.webp"]
    assert set(json.loads(slim.read_text())["items"]) == {"b-2", "c-3"}


def test_top_up_asks_again_about_not_found_and_no_image_barcodes_only_in_top_up_mode(tmp_path):
    lst = list_file(tmp_path, [("a-1", "s", {"tesco": "5000181024043"}), ("b-2", "s", {"tesco": "5000181024050"})])
    out, man, slim = tmp_path / "p", tmp_path / "full.json", tmp_path / "slim.json"
    F.sync(lst, {"s"}, out, man, slim, api_opener({"5000181024043": (404, None), "5000181024050": (200, None)}), sleep=lambda s: None, log=lambda *_: None)
    calls = []
    F.sync(lst, {"s"}, out, man, slim, api_opener({}, calls), sleep=lambda s: None, log=lambda *_: None)
    assert calls == []                                                                           # list change: recorded as no image, not asked again
    op = api_opener({"5000181024043": (200, img("5000181024043")), "5000181024050": (200, None)}, calls)
    code, info = F.sync(lst, {"s"}, out, man, slim, op, top_up=True, sleep=lambda s: None, log=lambda *_: None)
    assert code == 0 and len([c for c in calls if c.startswith(API)]) == 2 and info["photos"] == 1


def test_dry_run_prints_counts_only_and_makes_no_request_and_a_429_stops_the_lookups(tmp_path):
    lst = list_file(tmp_path, [("a-1", "s", {"tesco": "5000181024043"}), ("b-2", "s", {"tesco": "5000181024050"}), ("c-3", "s", {"tesco": "5000181024692"})])
    out, man, slim = tmp_path / "p", tmp_path / "full.json", tmp_path / "slim.json"
    calls, logs = [], []
    code, info = F.sync(lst, {"s"}, out, man, slim, api_opener({}, calls), dry_run=True, log=logs.append)
    assert code == 0 and info == {"drop": 0, "lookup": 3, "fetch_known": 0} and calls == [] and not man.exists() and not out.exists()
    assert all("5000181024043" not in l for l in logs)                                           # counts, no barcodes
    n = {"k": 0}
    def fn(req):
        n["k"] += 1; calls.append(req.full_url)
        if n["k"] == 2: raise urllib.error.HTTPError(req.full_url, 429, "x", {}, None)
        return Resp(json.dumps({"status": 1, "product": {"image_front_url": None}}).encode(), "application/json")
    code, info = F.sync(lst, {"s"}, out, man, slim, Opener(fn), sleep=lambda s: None, log=lambda *_: None)
    assert code == 3 and len(calls) == 2                                                          # the third lookup is never made, the second is not retried


def test_seeding_lookups_from_a_coverage_csv_makes_no_request_and_stops_the_first_list_change_asking_again(tmp_path):
    c, l = setup(tmp_path, [("a-1", "x", "5000181024043", "y", "y", URL), ("a-1", "x", "5000181024050", "y", "n", ""), ("a-1", "x", "5000181024692", "n", "n", ""), ("a-1", "x", "5000181024999", "y", "y", "https://evil.example/a.jpg")])
    man = tmp_path / "m.json"
    assert F.seed_lookups(c, man, "2026-12-16") == 4
    lk = json.loads(man.read_text())["lookups"]
    assert lk["5000181024043"] == {"found": True, "image_url": URL, "checked": "2026-12-16"} and lk["5000181024050"]["image_url"] is None and lk["5000181024692"]["found"] is False and lk["5000181024999"]["image_url"] is None
    lst = list_file(tmp_path, [("a-1", "o", {"tesco": "5000181024050", "asda": "5000181024692"})])
    calls = []
    code, info = F.sync(lst, {"s", "o"}, tmp_path / "p", man, tmp_path / "slim.json", api_opener({}, calls), dry_run=True, log=lambda *_: None)
    assert info["lookup"] == 0 and calls == []


# ---------- security-read fixes: image limits, manifest validation, metadata, request limit, stop flag ----------

def test_only_jpeg_png_webp_are_opened_and_oversized_or_bomb_images_are_refused():
    from PIL import Image
    gif = io.BytesIO(); Image.new("RGB", (10, 10)).save(gif, "GIF")
    bmp = io.BytesIO(); Image.new("RGB", (10, 10)).save(bmp, "BMP")
    for data in (gif.getvalue(), bmp.getvalue(), b"%PDF-1.4"):
        with pytest.raises(Exception): F.thumbnail(data)
    assert F.thumbnail(jpeg())[1] <= 160
    big = io.BytesIO(); Image.new("L", (7000, 7000)).save(big, "PNG")                         # 49 million pixels: over the 40 million limit
    with pytest.raises(Exception): F.thumbnail(big.getvalue())
    assert Image.MAX_IMAGE_PIXELS == F.MAX_PIXELS == 40_000_000
    src = Path(F.__file__).read_text(encoding="utf-8")
    assert 'formats=FORMATS' in src and 'simplefilter("error", Image.DecompressionBombWarning)' in src and src.index("im.width * im.height > MAX_PIXELS") < src.index("im.load()")


def test_a_thumbnail_carries_no_exif_xmp_or_icc_chunk():
    from PIL import Image
    im = Image.new("RGB", (300, 200), (10, 120, 60)); b = io.BytesIO()
    e = Image.Exif(); e[0x010F] = "Cam"
    im.save(b, "JPEG", exif=e.tobytes(), icc_profile=b"x" * 128)
    th, w, h = F.thumbnail(b.getvalue())
    names = F.webp_chunks(th)
    assert not ({"EXIF", "XMP ", "ICCP"} & set(names)), names
    # a PNG with XMP-like text and an ICC profile
    p2 = io.BytesIO(); im.save(p2, "PNG", icc_profile=b"y" * 64)
    assert not ({"EXIF", "XMP ", "ICCP"} & set(F.webp_chunks(F.thumbnail(p2.getvalue())[0])))


def good_manifest():
    return {"schema": 2, "source": "Open Food Facts", "license": F.LICENSE, "photos": {"5000181024043": {"file": "5000181024043.webp", "source_url": URL}}, "items": {"a-1": ["5000181024043"]}, "lookups": {}}


def test_the_manifest_is_validated_before_anything_is_deleted_or_requested(tmp_path):
    out, man = tmp_path / "p", tmp_path / "full.json"; out.mkdir()
    victim = tmp_path / "victim.txt"; victim.write_text("keep me")
    for bad in [lambda m: m["photos"].update({"../x": {"file": "../x.webp", "source_url": URL}}), lambda m: m["photos"]["5000181024043"].update({"file": "../victim.txt"}),
                lambda m: m["photos"]["5000181024043"].update({"source_url": "https://evil.example/a.jpg"}), lambda m: m["items"].update({"a b": ["5000181024043"]}),
                lambda m: m["items"].update({"a-1": ["../x"]}), lambda m: m["lookups"].update({"abc": {}}), lambda m: m["lookups"].update({"5000181024050": {"image_url": "http://evil.example/x"}})]:
        m = good_manifest(); bad(m); man.write_text(json.dumps(m))
        lst = list_file(tmp_path, [("zz", "s", {"tesco": "5000181024999"})])                    # the barcode is no longer wanted: a prune would delete
        calls = []
        with pytest.raises(SystemExit):
            F.sync(lst, {"s"}, out, man, tmp_path / "slim.json", api_opener({}, calls), sleep=lambda s: None, log=lambda *_: None)
        assert calls == [] and victim.read_text() == "keep me"
    man.write_text(json.dumps(good_manifest()))
    assert F.load_manifest(man)["photos"]["5000181024043"]["file"] == "5000181024043.webp"


def test_max_requests_refuses_a_larger_run_up_front_and_never_exceeds_the_count(tmp_path):
    items = [("a-1", "5000181024043", URL), ("b-2", "5000181024050", URL.replace("4043", "4050")), ("c-3", "5000181024692", URL.replace("4043", "4692"))]
    op = F.Counting(Opener(lambda r: Resp(jpeg())), 2)
    res = F.run(items, tmp_path / "p", tmp_path / "m.json", op, sleep=lambda s: None, log=lambda *_: None)
    assert res[0] == 4 and res[1] == 2 and op.n == 2                                               # stopped at the limit, exit 4
    c, l = setup(tmp_path, [("a-1", "x", "5000181024043", "y", "y", URL), ("b-2", "x", "5000181024050", "y", "y", URL.replace("4043", "4050"))])
    with pytest.raises(SystemExit):
        F.main(["--csv", str(c), "--list", str(l), "--kinds", "s", "--max-requests", "1", "--out-dir", str(tmp_path / "o"), "--manifest", str(tmp_path / "mm.json"), "--slim", str(tmp_path / "s.json")])
    assert not (tmp_path / "mm.json").exists()
    lst = list_file(tmp_path, [("a-1", "s", {"tesco": "5000181024043"}), ("b-2", "s", {"tesco": "5000181024050"})])
    calls = []
    with pytest.raises(SystemExit):
        F.sync(lst, {"s"}, tmp_path / "p2", tmp_path / "f2.json", tmp_path / "sl2.json", api_opener({}, calls), max_requests=1, sleep=lambda s: None, log=lambda *_: None)
    assert calls == []


def test_a_403_or_429_writes_a_stop_flag_that_blocks_a_same_day_rerun_and_only_that_day(tmp_path):
    items = [("a-1", "5000181024043", URL)]
    def fn(req): raise urllib.error.HTTPError(req.full_url, 429, "x", {}, None)
    man = tmp_path / "m.json"
    assert F.run(items, tmp_path / "p", man, Opener(fn), sleep=lambda s: None, log=lambda *_: None)[0] == 3
    flag = F.stop_flag(man); assert flag.exists() and flag.name == "STOP_" + F.utc_today() + ".flag"
    calls = []
    with pytest.raises(SystemExit):
        F.run(items, tmp_path / "p", man, Opener(lambda r: calls.append(1) or Resp(jpeg())), sleep=lambda s: None, log=lambda *_: None)
    assert calls == []
    lst = list_file(tmp_path, [("a-1", "s", {"tesco": "5000181024043"})])
    with pytest.raises(SystemExit):
        F.sync(lst, {"s"}, tmp_path / "p", man, tmp_path / "s.json", api_opener({}, calls), sleep=lambda s: None, log=lambda *_: None)     # the lookup mode honours it too
    F.sync(lst, {"s"}, tmp_path / "p", man, tmp_path / "s.json", api_opener({}, calls), dry_run=True, log=lambda *_: None)                     # a dry run makes no request, so it may run
    flag.rename(tmp_path / "STOP_2000-01-01.flag")
    assert F.run(items, tmp_path / "p", man, Opener(lambda r: Resp(jpeg())), sleep=lambda s: None, log=lambda *_: None)[0] == 0                # another day's flag does not block
    # the lookup mode writes the flag too
    lst2 = list_file(tmp_path, [("z-9", "s", {"tesco": "5000181024692"})]); man2 = tmp_path / "x" / "m.json"
    code, _ = F.sync(lst2, {"s"}, tmp_path / "x" / "p", man2, tmp_path / "x" / "s.json", api_opener({"5000181024692": (429, None)}), sleep=lambda s: None, log=lambda *_: None)
    assert code == 3 and F.stop_flag(man2).exists()


BC1, BC2 = "5000181024043", "5000181024692"


def two_items(tmp_path):
    return list_file(tmp_path, [("a-1", "s", {"tesco": BC1}), ("b-2", "s", {"asda": BC2})])


def big_api(calls):
    inner = api_opener({BC1: (200, img(BC1)), BC2: (200, img(BC2))}, calls)
    return Opener(lambda req: inner.fn(req) if req.full_url.startswith(API) else (calls.append(req.full_url), Resp(jpeg((400, 300))))[1])


def go(tmp_path, lst, calls, **kw):
    return F.sync(lst, {"s", "o"}, tmp_path / "p", tmp_path / "full.json", tmp_path / "slim.json", big_api(calls), sleep=lambda s: None, log=lambda *_: None, **kw)


def test_large_makes_a_400_px_version_beside_the_unchanged_small_one_from_the_same_download(tmp_path):
    lst, calls = two_items(tmp_path), []
    assert go(tmp_path, lst, calls, large=True)[0] == 0
    assert len([c for c in calls if not c.startswith(API)]) == 2                       # one download a picture serves both sizes
    small, big = tmp_path / "p" / f"{BC1}.webp", tmp_path / "p-400" / f"{BC1}.webp"
    assert small.read_bytes() == F.thumbnail(jpeg((400, 300)))[0]
    assert Image.open(big).size == (400, 300) and not Image.open(big).info.get("exif")
    e = json.loads((tmp_path / "full.json").read_text())["photos"][BC1]
    assert e["w"] == 160 and e["large"] == {"file": f"{BC1}.webp", "w": 400, "h": 300, "bytes": big.stat().st_size, "sha256": hashlib.sha256(big.read_bytes()).hexdigest(), "source_sha256": e["source_sha256"]}
    assert json.loads((tmp_path / "slim.json").read_text())["items"]["a-1"] == [{"b": BC1, "s": ["tesco"], "l": 1}]


def test_large_fetches_a_held_picture_once_more_and_leaves_the_small_one_and_its_record_alone(tmp_path):
    lst, calls = two_items(tmp_path), []
    go(tmp_path, lst, calls)                                                           # without --large: small only
    assert not (tmp_path / "p-400").exists() and json.loads((tmp_path / "slim.json").read_text())["items"]["a-1"] == [{"b": BC1, "s": ["tesco"]}]
    before = json.loads((tmp_path / "full.json").read_text())["photos"][BC1]; small = (tmp_path / "p" / f"{BC1}.webp").read_bytes()
    calls.clear()
    code, info = go(tmp_path, lst, calls, large=True, dry_run=True)
    assert info == {"drop": 0, "lookup": 0, "fetch_known": 0, "large_again": 2, "at_most": 2} and calls == []
    with pytest.raises(SystemExit): go(tmp_path, lst, calls, large=True, max_requests=1)
    assert calls == []
    assert go(tmp_path, lst, calls, large=True, max_requests=2)[0] == 0 and len(calls) == 2
    after = json.loads((tmp_path / "full.json").read_text())["photos"][BC1]
    assert {k: v for k, v in after.items() if k != "large"} == before and (tmp_path / "p" / f"{BC1}.webp").read_bytes() == small
    calls.clear(); assert go(tmp_path, lst, calls, large=True)[0] == 0 and calls == []  # held at both sizes: nothing asked


def test_a_barcode_that_leaves_the_list_loses_both_sizes_also_without_large_and_a_bad_large_entry_is_refused(tmp_path):
    lst, calls = two_items(tmp_path), []
    go(tmp_path, lst, calls, large=True)
    go(tmp_path, list_file(tmp_path, [("b-2", "s", {"asda": BC2})]), calls)
    assert sorted(p.name for p in (tmp_path / "p-400").iterdir()) == [f"{BC2}.webp"]
    m = json.loads((tmp_path / "full.json").read_text()); m["photos"][BC2]["large"]["file"] = "../x.webp"
    (tmp_path / "full.json").write_text(json.dumps(m))
    with pytest.raises(SystemExit): F.load_manifest(tmp_path / "full.json")


SITE = Path(__file__).resolve().parents[2]


def test_every_barcode_of_the_live_list_was_looked_up_or_left_out():
    """From 17 to 20 December 2026 the list grew by 245 items and nobody ran --list-change: they stood without a picture until 2 January 2027."""
    m = F.load_manifest(SITE / "tools/basket-photos/photos-full.json")
    known = {F.gtin(b) for b in (*m["photos"], *m["lookups"])}
    never = [b for bs in F.list_barcodes(SITE / "data/basket-pilot-list.json", {"s", "o"}).values() for b in bs if F.gtin(b) not in known]
    assert never == [], f"{len(never)} barcodes were never looked up: run --list-change (README), or put them into left-out.json with the reason"


def test_a_picture_that_was_turned_down_is_neither_held_nor_shown_nor_asked_for():
    no = F.left_out()
    assert no and all(len(why) > 5 for why in no.values())
    m = F.load_manifest(SITE / "tools/basket-photos/photos-full.json")
    assert not no.keys() & {F.gtin(b) for b in (*m["photos"], *m["lookups"])}
    shown = {F.gtin(e["b"]) for v in json.loads((SITE / "data/basket-photos.json").read_text(encoding="utf-8"))["items"].values() for e in v}
    assert not no.keys() & shown
    assert not no.keys() & {F.gtin(b) for bs in F.list_barcodes(SITE / "data/basket-pilot-list.json", {"s", "o"}).values() for b in bs}
    files = {F.gtin(f.stem) for d in ("basket-photos", "basket-photos-400") for f in (SITE / "assets" / d).glob("*.webp")}
    assert not no.keys() & files
