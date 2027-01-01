"""The notebook guide: its cells run in order with a fake Apify client on INVENTED rows. Offline.

    python -B -m unittest docs/release/test_notebook_guide.py

With UK_ACTOR_DIR set to a clone of the UK Actor, the input, field names, prices and limits are also checked against
commit ACTOR_COMMIT (read with `git show`; nothing in that clone is changed). UK_ACTOR_COMMIT names another commit.
With UK_ACTOR_REQUIRED=1 (before a push of the guides) nothing is skipped: what is missing, those two among it, is a failure.
"""
import contextlib
import html
import inspect
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import types
import unittest
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from unittest import mock

import pandas as pd

PAGE = (Path(__file__).resolve().parents[2] / "guides/uk-shop-prices-python-notebook/index.html").read_text(encoding="utf-8")
CELLS = [html.unescape(code) for code in re.findall(r'<pre data-cell="\d+"[^>]*><code[^>]*>(.*?)</code></pre>', PAGE, re.S)]
ACTOR = "yappman/uk-supermarket-price-scraper"
ACTOR_COMMIT = os.environ.get("UK_ACTOR_COMMIT", "dc92bfa1b3b86a7ed9fcfb5b25a75da0ebe74663")
REQUIRED = os.environ.get("UK_ACTOR_REQUIRED") == "1"
TOKEN = "invented-token"
SHOPS = ["tesco", "sainsburys", "asda", "aldi"]


def row(shop, ident, pack, price, per_litre, ean=(), loyalty=None):
    return {"retailer": shop, "retailerProductId": ident, "ean": list(ean), "name": "Invented Semi Skimmed Milk",
            "packSize": pack, "price": price, "loyaltyPrice": loyalty, "unitPriceGbpPerLitre": per_litre,
            "loyaltyUnitPriceGbpPerLitre": None, "scrapedAt": "2026-12-31T07:00:05Z",
            "url": "https://example.invalid/p"}


ROWS = [
    row("tesco", "000123", "2L", 1.50, 0.75, ["0000000000017", "0000000000024"]),
    row("tesco", "000124", "1L", 0.95, 0.95),
    row("sainsburys", "555", "1L", 0.90, 0.90, ["0000000000031"], loyalty=0.80),
    row("asda", "777", "2L", 1.45, 0.725, ["0000000000048"]),
    row("aldi", "999", "2L", 1.40, 0.70),
    row("aldi", "998", None, 2.00, None),
]


class Fake:
    """The parts of apify_client.ApifyClient that the cells use."""

    def __init__(self, rows=ROWS, status="SUCCEEDED", summary=True, task_run=True):
        self.rows, self.summary, self.task_run, self.calls = rows, summary, task_run, []
        self.run = types.SimpleNamespace(id="run1", status=status, status_message="invented message",
                                         default_dataset_id="data1", default_key_value_store_id="store1")

    def __call__(self, token):
        self.calls.append(("client", token))
        return self

    def actor(self, name):
        def call(**kwargs):
            self.calls.append(("call", name, kwargs))
            return self.run
        return types.SimpleNamespace(call=call)

    def task(self, task_id):
        def last_run(**kwargs):
            self.calls.append(("last_run", task_id, kwargs))
            return types.SimpleNamespace(get=lambda: self.run if self.task_run else None)
        return types.SimpleNamespace(last_run=last_run)

    def dataset(self, ident):
        self.calls.append(("dataset", ident))
        return types.SimpleNamespace(iterate_items=lambda: iter(json.loads(json.dumps(self.rows))))

    def key_value_store(self, ident):
        def get_record(key):
            self.calls.append(("record", ident, key))
            if not self.summary:
                return None
            return {"value": {"perRetailer": {"tesco": {"status": "ok"},
                                              "asda": {"status": "failed", "reason": "invented reason"}}}}
        return types.SimpleNamespace(get_record=get_record)


class Notebook:
    def __init__(self, test, fake, env=None):
        folder = tempfile.TemporaryDirectory()
        test.addCleanup(folder.cleanup)
        back = os.getcwd()
        os.chdir(folder.name)
        test.addCleanup(os.chdir, back)
        test.addCleanup(mock.patch.stopall)
        mock.patch.dict(sys.modules, {"apify_client": types.SimpleNamespace(ApifyClient=fake)}).start()
        mock.patch.dict(os.environ, {"APIFY_TOKEN": TOKEN, **(env or {})}).start()
        if not env:
            os.environ.pop("TASK_ID", None)
        self.ns, self.folder = {}, Path(folder.name)

    def run(self, *numbers):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            for n in numbers:
                body = CELLS[n - 1]
                if body.rstrip().endswith("\ndf"):  # a notebook shows the last expression
                    body = body.rstrip() + ".head()\n"
                exec(compile(body, f"cell {n}", "exec"), self.ns)
        return out.getvalue()


class Cells(unittest.TestCase):
    def test_every_code_block_of_the_page_is_a_cell_that_is_run_here(self):
        self.assertEqual(len(CELLS), 7)
        self.assertEqual(PAGE.count("<pre"), 7)
        self.assertEqual(re.findall(r'data-cell="(\d+)"', PAGE), [str(n) for n in range(1, 8)])

    def test_in_order_one_capped_run_and_no_other(self):
        fake = Fake()
        book = Notebook(self, fake)
        out = book.run(1, 2, 3, 4, 5, 6, 7)
        calls = [c for c in fake.calls if c[0] == "call"]
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][1], ACTOR)
        self.assertEqual(calls[0][2], {"run_input": book.ns["RUN_INPUT"], "max_total_charge_usd": Decimal("0.11"),
                                       "run_timeout": timedelta(minutes=10), "logger": None})
        self.assertEqual(fake.calls[0], ("client", TOKEN))
        self.assertIn(("record", "store1", "RUN_SUMMARY"), fake.calls)
        self.assertIn("asda failed invented reason", out)
        self.assertIn("tesco ok", out)
        self.assertNotIn(TOKEN, out)
        self.assertFalse([c for c in fake.calls if c[0] == "last_run"])

    def test_table_and_the_sample_on_the_page(self):
        book = Notebook(self, Fake())
        book.run(1, 2, 3, 4, 5)
        df = book.ns["df"]
        self.assertEqual(list(df.columns), book.ns["COLUMNS"])
        self.assertEqual(df.loc[0, "ean"], "0000000000017;0000000000024")
        lowest = book.ns["lowest"]
        shown = [[r.retailer, r.name_, r.packSize, f"{r.price:.2f}", f"{r.unitPriceGbpPerLitre:.3f}"]
                 for r in lowest.rename(columns={"name": "name_"}).itertuples()]
        table = PAGE[PAGE.index('<table id="sample">'):]
        table = table[:table.index("</table>")]
        on_page = [re.findall(r"<td>(.*?)</td>", tr) for tr in re.findall(r"<tr>(.*?)</tr>", table) if "<td>" in tr]
        self.assertEqual(on_page, shown)
        self.assertIn("Invented example", table)

    def test_history_adds_no_duplicates_keeps_leading_zeros_and_gains_a_later_day(self):
        fake = Fake()
        book = Notebook(self, fake)
        book.run(1, 2, 3, 4, 6, 6)
        def saved():
            return pd.read_csv(book.folder / "uk_prices.csv", dtype={"retailerProductId": str, "ean": str})
        self.assertEqual(len(saved()), len(ROWS))
        self.assertIn("000123", set(saved()["retailerProductId"]))
        self.assertIn("0000000000031", set(saved()["ean"].dropna()))
        fake.rows = [{**r, "scrapedAt": "2027-01-01T07:00:05Z"} for r in ROWS]
        book.run(4, 6)
        self.assertEqual(len(saved()), 2 * len(ROWS))

    def test_a_task_run_is_read_without_starting_a_run(self):
        fake = Fake()
        book = Notebook(self, fake, env={"TASK_ID": "someone~prices"})
        out = book.run(1, 7, 3, 4, 5, 6)
        self.assertIn(("last_run", "someone~prices", {"status": "SUCCEEDED"}), fake.calls)
        self.assertFalse([c for c in fake.calls if c[0] == "call"])
        self.assertIn("run1", out)

    def test_no_rows_no_summary_and_no_successful_run(self):
        book = Notebook(self, Fake(rows=[], summary=False))
        out = book.run(1, 2, 3, 4, 5, 6)
        self.assertIn("could not be read", out)
        self.assertEqual(len(book.ns["df"]), 0)
        for fake, env, first in ((Fake(status="FAILED"), None, 2), (Fake(task_run=False), {"TASK_ID": "t"}, 7)):
            book = Notebook(self, fake, env)
            book.run(1, first)
            with self.assertRaisesRegex(RuntimeError, "No successful run"):
                book.run(3)

    def test_rows_without_barcodes_stop_cell_4_so_the_page_does_not_offer_such_inputs(self):
        # The shape of a pointInTime row: shop, id and stored prices, no ean. example-inputs.test.js holds the page to it.
        book = Notebook(self, Fake(rows=[{"retailer": "tesco", "retailerProductId": "1", "price": 1.5}]))
        book.run(1, 2, 3)
        with self.assertRaises(AttributeError):
            book.run(4)
        self.assertIn("return other columns, which cells 4 to 6 do not read", PAGE)

    def test_the_page_installs_the_pandas_version_that_is_tested_here(self):
        self.assertIn(f"pandas=={pd.__version__}</code>", PAGE)

    def test_the_token_is_read_from_the_environment_only(self):
        self.assertIn('ApifyClient(os.environ["APIFY_TOKEN"])', CELLS[0])
        self.assertNotRegex(PAGE, r"apify_api_|[?&]token=")


class RealClient(unittest.TestCase):
    """The calls the cells make exist in the installed apify-client (skipped without it). No request is made."""

    def test_signatures(self):
        try:
            import apify_client
            from apify_client._models import Run
        except ImportError:
            if REQUIRED:
                raise
            self.skipTest("apify-client is not installed")
        self.assertIn(f"apify-client=={apify_client.__version__}", PAGE)
        client = apify_client.ApifyClient("invented")
        inspect.signature(client.actor(ACTOR).call).bind(
            run_input={}, max_total_charge_usd=Decimal("0.11"), run_timeout=timedelta(minutes=10), logger=None)
        inspect.signature(client.task("t").last_run).bind(status="SUCCEEDED")
        for name in ("status", "status_message", "default_dataset_id", "default_key_value_store_id", "id"):
            self.assertIn(name, Run.model_fields)
        for method in (client.task("t").last_run(status="SUCCEEDED").get, client.dataset("d").iterate_items):
            inspect.signature(method).bind()
        inspect.signature(client.key_value_store("s").get_record).bind("RUN_SUMMARY")


@unittest.skipUnless(REQUIRED or os.environ.get("UK_ACTOR_DIR"), "set UK_ACTOR_DIR to check against the UK Actor")
class AgainstActor(unittest.TestCase):
    @staticmethod
    def show(path):
        return subprocess.run(["git", "-C", os.environ["UK_ACTOR_DIR"], "show", f"{ACTOR_COMMIT}:{path}"],
                              capture_output=True, check=True).stdout.decode("utf-8")

    def setUp(self):
        for name in ("UK_ACTOR_DIR", "UK_ACTOR_COMMIT") if REQUIRED else ():
            self.assertTrue(os.environ.get(name), f"{name} is not set")
        self.book = Notebook(self, Fake())
        self.book.run(1, 2, 3, 4)
        self.readme = self.show("actors/uk/README.md")

    def test_input(self):
        props = json.loads(self.show("actors/uk/.actor/input_schema.json"))["properties"]
        run_input = self.book.ns["RUN_INPUT"]
        self.assertLessEqual(set(run_input), set(props))
        self.assertIn(run_input["mode"], props["mode"]["enum"])
        self.assertLessEqual(set(run_input["retailers"]), set(props["retailers"]["items"]["enum"]))
        self.assertEqual(run_input["retailers"], props["retailers"]["default"])
        self.assertLessEqual(len(run_input["queries"]), 50)  # live search: up to 50
        self.assertIn("Up to 50 queries", props["queries"]["description"])
        self.assertGreaterEqual(run_input["maxItems"], props["maxItems"]["minimum"])
        self.assertIn("Split equally between the shops", props["maxItems"]["description"])
        self.assertEqual(run_input["maxItems"] // len(run_input["retailers"]), 10)

    def test_field_names(self):
        fields = json.loads(self.show("actors/uk/.actor/dataset_schema.json"))["fields"]["properties"]
        prose = set(re.findall(r"<code>(unitPrice\w+|scrapedAt|price|loyaltyPrice|ean)</code>", PAGE))
        self.assertLessEqual(set(self.book.ns["COLUMNS"]) | prose, set(fields))
        summary = self.show("src/summary.py")
        self.assertIn("alias='perRetailer'", summary)
        self.assertIn("RetailerStatus = Literal['pending', 'ok',", summary)
        self.assertRegex(summary, r"class RetailerSummary.*?\n(.*\n)*?    reason: str \| None")
        self.assertIn("RUN_SUMMARY", self.show("src/main.py"))

    def test_prices_and_limits(self):
        def cells(label, text):
            line = next(x for x in text.splitlines() if x.startswith(f"| {label}"))
            return [c.strip() for c in line.strip("|").split("|")][1:]

        table = PAGE[PAGE.index('<table id="cost">'):]
        table = table[:table.index("</table>")]
        page = [re.findall(r"<td>(.*?)</td>", tr) for tr in re.findall(r"<tr>(.*?)</tr>", table) if "<td>" in tr]
        pricing = self.readme[self.readme.index("## Pricing"):]
        per_row, start = cells("One product row", pricing), cells("Run start, at the default 512 MB", pricing)
        self.assertEqual(page[0], per_row)
        self.assertEqual(page[1], start)
        rows = self.book.ns["RUN_INPUT"]["maxItems"]
        most = [Decimal(s[1:]) + rows * Decimal(r[1:]) for r, s in zip(per_row, start)]
        self.assertEqual([Decimal(x[1:]) for x in page[2]], most)
        self.assertEqual(page[3], cells("One product at four shops, 40 rows every day for 30 days", self.readme))
        self.assertEqual([Decimal(x[1:]) for x in page[3]], [30 * m for m in most])
        cap = Decimal(re.search(r'max_total_charge_usd=Decimal\("([\d.]+)"\)', CELLS[1]).group(1))
        self.assertTrue(most[0] <= cap <= most[0] + Decimal("0.01"))
        self.assertIn("The Free plan includes $5 of usage a month", self.readme)
        self.assertEqual(json.loads(self.show("actors/uk/.actor/actor.json"))["defaultMemoryMbytes"], 512)
        # One fact, in the words of the README of the 7 January release or of the one before it (0.2.73).
        self.assertTrue("stops saving rows at Apify's maximum-charge setting" in self.readme
                        or "Apify's maximum-charge setting on the run: the Actor stops saving rows at that figure" in self.readme)
        self.assertIn("from ISO week 42 of 2026", self.readme)


class Strict(unittest.TestCase):
    """UK_ACTOR_REQUIRED=1 makes the check against the Actor fail, not skip, when the Actor is not named."""

    def check(self, required):
        env = {k: v for k, v in os.environ.items() if k not in ("UK_ACTOR_DIR", "UK_ACTOR_COMMIT")} | {"UK_ACTOR_REQUIRED": required}
        return subprocess.run([sys.executable, "-B", str(Path(__file__).resolve()), "AgainstActor"], env=env, capture_output=True,
                              text=True, encoding="utf-8", timeout=120)

    def test_missing_names_fail_when_required_and_skip_when_not(self):
        strict, loose = self.check("1"), self.check("")
        self.assertNotEqual(strict.returncode, 0)
        self.assertIn("UK_ACTOR_DIR is not set", strict.stderr)
        self.assertEqual(loose.returncode, 0, loose.stderr[-500:])
        self.assertIn("skipped=3", loose.stderr)


if __name__ == "__main__":
    unittest.main()
