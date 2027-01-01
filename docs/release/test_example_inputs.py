"""The 24 inputs of guides/uk-supermarket-price-inputs/ against the UK grocery Actor of commit dc92bfa1 (0.2.73): its input schema,
its own input reader and work builder, its own row limit code, and the price table of its README. Offline: the child
process that loads the Actor cannot open a connection.

The Actor's code is not part of this site. The tests take it from a local clone with `git archive` (YAPPMAN_UK_ACTOR_REPO,
default C:/Code/personal/GroceryPricesActor) and run it with that clone's own Python environment (YAPPMAN_UK_ACTOR_PYTHON),
and are skipped where either is missing. Schema check: jsonschema, from YAPPMAN_SCHEMA_PYTHON. UK_ACTOR_COMMIT names another
commit than dc92bfa1. With UK_ACTOR_REQUIRED=1 (before a push of the guides) nothing is skipped: what is missing, UK_ACTOR_DIR
and UK_ACTOR_COMMIT among it, is a failure.
"""
import io
import json
import os
import re
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
COMMIT = os.environ.get('UK_ACTOR_COMMIT', 'dc92bfa1')
REPO = Path(os.environ.get('YAPPMAN_UK_ACTOR_REPO', 'C:/Code/personal/GroceryPricesActor'))
ACTOR_PYTHON = Path(os.environ.get('YAPPMAN_UK_ACTOR_PYTHON', str(REPO / '.venv/Scripts/python.exe')))
SCHEMA_PYTHON = Path(os.environ.get('YAPPMAN_SCHEMA_PYTHON', 'C:/Code/personal/AviationDataActor/.venv/Scripts/python.exe'))

SCHEMA_CHECK = r'''
import json, sys
from jsonschema import Draft7Validator
data = json.load(sys.stdin)
schema = {k: v for k, v in data['schema'].items() if k != '$schema'}
validator = Draft7Validator(schema)
print(json.dumps({key: [e.message[:150] for e in validator.iter_errors(given)] + ['unknown field ' + k for k in given if k not in schema['properties']]
                  for key, given in data['inputs'].items()}))
'''

READER = r'''
import json, logging, socket, sys

def refuse(*args, **kwargs):
    raise RuntimeError('this test makes no connection')

socket.socket.connect = socket.socket.connect_ex = refuse
socket.create_connection = socket.getaddrinfo = refuse

from pathlib import Path
import re
folder = sys.argv[1]
sys.path.insert(0, folder)
from datetime import UTC, datetime
from types import SimpleNamespace

from src.adapters.asda import AsdaAdapter
from src.adapters.tesco import TescoAdapter
from src.config import Mode, Retailer, RunInput
from src.dedupe import Decision, Deduper
from src.pipeline import query_share
from src.router import build_work
from src.snapshot_search.runner import shares
from src.summary import RunSummary
from src.watchlist.models import is_pure_id_item

listed = {shop: set(re.findall(r'https://[^"\s]+', Path(folder, 'tools', 'snapshots', shop + '-category-urls.json').read_text(encoding='utf8')))
          for shop in ('tesco', 'sainsburys', 'asda', 'aldi')}
out = {}
for key, given in json.load(sys.stdin).items():
    problems, per_shop = [], {}
    try:
        r = RunInput.model_validate(given)
        cap = r.max_items
        if cap != given['maxItems']:
            problems.append('maxItems not as written')
        if r.mode in (Mode.SEARCH, Mode.CATEGORY, Mode.PRODUCT):
            summary = RunSummary(started_at=datetime.now(UTC), mode=r.mode.value, max_items=cap)
            work = build_work(r, summary, logging.getLogger('inputs'))
            asked = len(r.queries) * len(r.retailers) if r.mode is Mode.SEARCH else len(r.category_urls or r.product_urls)
            if len(work) != asked or summary.unrecognised_urls or summary.per_retailer:
                problems.append(f'{len(work)} pieces of work, expected {asked}; {summary.unrecognised_urls}')
            shops = list(dict.fromkeys(item.retailer for item in work))
            if r.mode is Mode.CATEGORY:
                for item in work:
                    if item.arg not in listed[item.retailer.value]:
                        problems.append('aisle link is not in the weekly list: ' + item.arg)
                    if item.retailer is Retailer.TESCO and not TescoAdapter._parse_category_segments(item.arg):
                        problems.append('Tesco aisle not read')
                    if item.retailer is Retailer.ASDA and not AsdaAdapter._parse_category_slugs(item.arg):
                        problems.append('Asda aisle not read')
            if r.mode is Mode.SEARCH and r.source == 'snapshot':
                per_shop = dict(zip([s.value for s in shops], shares(cap, len(shops)), strict=True))
            else:
                deduper = Deduper(max_items=cap, retailers=shops)
                number = 0
                for item in work:  # each search or aisle never runs out; a product link gives one row
                    index = [w for w in work if w.retailer is item.retailer]
                    share = query_share(deduper.retailer_remaining(item.retailer), index, index.index(item))
                    kept = 0
                    while kept < (1 if r.mode is Mode.PRODUCT else share or 10**9):
                        number += 1
                        if deduper.offer(SimpleNamespace(retailer=item.retailer, retailer_product_id=str(number))) is not Decision.KEEP:
                            break
                        kept += 1
                    per_shop[item.retailer.value] = per_shop.get(item.retailer.value, 0) + kept
                    if not kept:
                        problems.append(item.retailer.value + ': a search, aisle or link gets no row under the limit')
            rows = sum(per_shop.values())
        elif r.mode is Mode.WATCHLIST:
            s = r.watchlist_settings()
            rows = sum(1 if is_pure_id_item(i) else len(s.retailers) for i in s.watchlist)
            if rows > cap:
                problems.append('the limit is below the prices watched')
        else:
            products = r.point_in_time_selection()[1] if r.mode is Mode.POINT_IN_TIME else r.changes_since_selection()[2]
            rows = len({(p.retailer, p.retailer_product_id) for p in products})
        out[key] = {'problems': problems, 'rows': rows, 'history': r.include_price_history}
    except Exception as exc:
        out[key] = {'problems': [f'the reader refused: {exc}'[:300]]}
print(json.dumps(out))
'''


def child(python, code, payload, *args):
    done = subprocess.run([str(python), '-I', '-B', '-c', code, *args], input=json.dumps(payload), capture_output=True,
                          text=True, encoding='utf-8', timeout=120)
    assert done.returncode == 0, done.stderr[-1500:]
    return json.loads(done.stdout.strip().splitlines()[-1])


def missing(why):
    (pytest.fail if os.environ.get('UK_ACTOR_REQUIRED') == '1' else pytest.skip)(why)


@pytest.fixture(scope='module')
def page():
    done = subprocess.run(['node', str(ROOT / 'docs/release/build-example-inputs.js'), '--json'], capture_output=True, text=True,
                          encoding='utf-8', timeout=60, check=True)
    return json.loads(done.stdout)


@pytest.fixture(scope='module')
def actor(tmp_path_factory):
    for name in ('UK_ACTOR_DIR', 'UK_ACTOR_COMMIT') if os.environ.get('UK_ACTOR_REQUIRED') == '1' else ():
        if not os.environ.get(name):
            pytest.fail(f'{name} is not set')
    if not REPO.is_dir() or not ACTOR_PYTHON.is_file():
        missing('the UK Actor clone or its Python environment is not on this PC')
    archive = subprocess.run(['git', '-C', str(REPO), 'archive', COMMIT, 'actors/uk', 'src', 'tools/snapshots'], capture_output=True, timeout=120)
    if archive.returncode:
        missing(f'commit {COMMIT} is not in {REPO}')
    folder = tmp_path_factory.mktemp('actor')
    with tarfile.open(fileobj=io.BytesIO(archive.stdout)) as tar:
        tar.extractall(folder, filter='data')
    return folder


def schema_of(actor):
    return json.loads((actor / 'actors/uk/.actor/input_schema.json').read_text(encoding='utf-8'))


def both_forms(page, schema):
    """Each input as the page shows it, and with the schema's defaults filled in, as Apify does."""
    shown = {e['slug']: json.loads(e['shown']) for e in page['examples']}
    defaults = {k: v['default'] for k, v in schema['properties'].items() if v.get('default') is not None}
    return shown | {f'{slug}+defaults': defaults | given for slug, given in shown.items()}


def test_schema_accepts_every_input(page, actor):
    if not SCHEMA_PYTHON.is_file():
        missing('no Python with jsonschema (YAPPMAN_SCHEMA_PYTHON)')
    schema = schema_of(actor)
    inputs = both_forms(page, schema) | {'broken': {'mode': 'nonsense', 'maxItems': -1, 'madeUp': 1}}
    faults = child(SCHEMA_PYTHON, SCHEMA_CHECK, {'schema': schema, 'inputs': inputs})
    assert len(faults.pop('broken')) == 3
    assert len(faults) == 48
    assert {k: v for k, v in faults.items() if v} == {}


def test_the_actors_own_reader_takes_every_input_and_keeps_to_the_row_limit(page, actor):
    inputs = both_forms(page, schema_of(actor))
    broken = {
        'bad-mode': {'mode': 'nonsense', 'maxItems': 5},
        'foreign-link': {'mode': 'product', 'maxItems': 1, 'productUrls': ['https://example.com/a']},
        'low-limit': {'mode': 'watchlist', 'maxItems': 1, 'watchlist': [{'name': 'x', 'packSize': '1kg'}]},
    }
    read = child(ACTOR_PYTHON, READER, inputs | broken, str(actor))
    for key in broken:
        assert read.pop(key)['problems'], key
    assert {k: v['problems'] for k, v in read.items() if v['problems']} == {}
    for e in page['examples']:
        for key in (e['slug'], e['slug'] + '+defaults'):
            assert read[key]['rows'] == e['input']['maxItems'], key
            assert read[key]['history'] == e['input'].get('includePriceHistory', False), key


def test_prices_are_the_readme_price_table(page, actor):
    readme = (actor / 'actors/uk/README.md').read_text(encoding='utf-8')
    table = readme[readme.index('| Charged for |'):]

    def row(label):
        cells = next(line for line in table.splitlines() if line.startswith(f'| {label}')).split('|')
        return [round(float(re.search(r'\$([0-9.]+)', c).group(1)) * 1e6) for c in cells[2:4]]

    # Bronze is Apify's price-list name of the Starter plan; the README uses it up to 0.2.73 and the plan's own name from the 7 January release.
    assert table.splitlines()[0].startswith(('| Charged for | Free | Starter |', '| Charged for | Free | Bronze |'))
    prices = page['prices']
    assert row('One product row') == [prices['row']['free'], prices['row']['starter']]
    assert row('Price history') == [prices['history'], prices['history']]
    start = f"${prices['start'] / 1e6}"
    assert f'The start fee is {start} per run at the default 512 MB' in readme or f'**{start}** start fee per run at the default 512 MB' in readme
    # Nothing in these inputs raises a further event.
    for e in page['examples']:
        assert e['input']['mode'] not in ('compare', 'basket')
        assert 'includeDetails' not in e['input']


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
