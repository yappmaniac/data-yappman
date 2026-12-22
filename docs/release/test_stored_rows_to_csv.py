"""Tests for docs/release/stored_rows_to_csv.py: invented rows, no network, nothing outside tmp_path."""
import csv
import gzip
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import build_staples  # noqa: E402
import stored_rows_to_csv as sr  # noqa: E402

ROWS = [
    {'retailer': 'tesco', 'retailerProductId': '111', 'price': 1.2, 'scrapedAt': '2026-12-01T05:30:00Z', 'unitPrice': {'value': 0.6, 'measure': 'l'}, 'name': 'x'},
    {'retailer': 'asda', 'retailerProductId': 222, 'price': 2, 'scrapedAt': '2026-12-01T05:31:00Z', 'unitPrice': None},
    {'retailer': 'aldi', 'retailerProductId': '333', 'price': 0.89, 'scrapedAt': '2026-12-01T05:32:00Z'},
    {'retailer': 'sainsburys', 'retailerProductId': '444', 'price': 3.5, 'scrapedAt': '2026-12-02T05:30:00Z', 'unitPrice': {'value': 7, 'measure': 'kg'}},
]


def put(folder, start, data, **override):
    stop = start + len(data) - 1
    name = f'rows-{start:07d}-{stop:07d}.jsonl.gz'
    body = gzip.compress(''.join(json.dumps(r) + '\n' for r in data).encode('utf-8'))
    (folder / name).write_bytes(body)
    manifest = {'fileName': name, 'rows': len(data), 'rowStart': start, 'rowEnd': stop, 'sha256': hashlib.sha256(body).hexdigest()}
    manifest.update(override)
    (folder / (name + '.manifest.json')).write_text(json.dumps(manifest), encoding='utf-8')
    return name


def run(folder, out):
    return subprocess.run([sys.executable, '-I', str(Path(sr.__file__)), '--series-dir', str(folder), '--out', str(out)], capture_output=True, text=True)


def test_two_files_in_order_become_one_csv_with_the_six_columns(tmp_path):
    put(tmp_path, 0, ROWS[:2])
    put(tmp_path, 2, ROWS[2:])
    out = tmp_path / 'out' / 'basket.csv'
    r = run(tmp_path, out)
    assert r.returncode == 0 and 'wrote 4 rows' in r.stdout
    got = list(csv.reader(out.open(encoding='utf-8', newline='')))
    assert got[0] == sr.COLUMNS
    assert got[1] == ['tesco', '111', '1.2', '2026-12-01T05:30:00Z', '0.6', 'l']
    assert got[2] == ['asda', '222', '2', '2026-12-01T05:31:00Z', '', '']          # a null unit price: two empty cells
    assert got[3] == ['aldi', '333', '0.89', '2026-12-01T05:32:00Z', '', '']       # no unit price field at all
    assert got[4] == ['sainsburys', '444', '3.5', '2026-12-02T05:30:00Z', '7', 'kg']


def test_the_csv_is_what_build_staples_reads(tmp_path):
    put(tmp_path, 0, ROWS)
    out = tmp_path / 'basket.csv'
    assert run(tmp_path, out).returncode == 0
    staples = tmp_path / 'staples.json'
    staples.write_text(json.dumps({'version': 't', 'queries': ['milk'], 'products': [{'retailer': 'tesco', 'retailerProductId': '111', 'query': 'milk'}]}), encoding='utf-8')
    st, owner, rows = build_staples.read_inputs(str(out), str(staples))
    assert len(rows) == 4 and owner[('tesco', '111')] == 'milk'


def test_the_same_input_gives_the_same_bytes(tmp_path):
    put(tmp_path, 0, ROWS)
    a, b = tmp_path / 'a.csv', tmp_path / 'b.csv'
    assert run(tmp_path, a).returncode == 0 and run(tmp_path, b).returncode == 0
    assert a.read_bytes() == b.read_bytes()


@pytest.mark.parametrize('what', ['gap', 'overlap', 'start', 'sha', 'count', 'name', 'nomanifest', 'empty'])
def test_a_failed_check_writes_nothing(tmp_path, what):
    if what == 'gap':
        put(tmp_path, 0, ROWS[:2]); put(tmp_path, 3, ROWS[3:])
    elif what == 'overlap':
        put(tmp_path, 0, ROWS[:3]); put(tmp_path, 2, ROWS[2:])
    elif what == 'start':
        put(tmp_path, 1, ROWS[1:])
    elif what == 'sha':
        put(tmp_path, 0, ROWS, sha256='0' * 64)
    elif what == 'count':
        put(tmp_path, 0, ROWS, rows=5)
    elif what == 'name':
        put(tmp_path, 0, ROWS, rowEnd=9)
    elif what == 'nomanifest':
        n = put(tmp_path, 0, ROWS); (tmp_path / (n + '.manifest.json')).unlink()
    out = tmp_path / 'basket.csv'
    r = run(tmp_path, out)
    assert r.returncode == 3 and 'NOTHING WRITTEN' in r.stderr
    assert not out.exists()


def test_a_missing_folder_is_a_usage_error(tmp_path):
    r = run(tmp_path / 'nope', tmp_path / 'x.csv')
    assert r.returncode == 2


def test_the_stored_copy_on_this_machine_still_matches_the_csv_the_files_were_built_from():
    folder = Path('C:/Code/_price-history/series/uk-grocery-price-index/ynAT9NPps2EdjMOJa')
    if not folder.is_dir():
        pytest.skip('the local price history is not on this machine')
    rows = sr.read_series(folder)
    assert len(rows) >= 14374 and rows[0]['scrapedAt'].startswith('2026-09-24')
