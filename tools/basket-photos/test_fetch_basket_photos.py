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
        res = F.run(items, tmp_path / f"p{code}", tmp_path / f"m{code}.json", op, sleep=lambda s: None, log=lambda *_: None)
        assert res == (3, 1, 0, 0) and len(op.calls) == 2                      # the third item is never requested, the second is not retried
        assert list(json.loads((tmp_path / f"m{code}.json").read_text())["photos"]) == ["5000181024043"]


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
