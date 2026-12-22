"""Stored daily-basket rows to the CSV that build_staples.py reads. No network, no clock, no token.

    python -I docs/release/stored_rows_to_csv.py --series-dir DIR --out FILE.csv

DIR is one dataset's folder in the local price history, for example
C:\\Code\\_price-history\\series\\uk-grocery-price-index\\ynAT9NPps2EdjMOJa, holding rows-<start>-<stop>.jsonl.gz files and a
.manifest.json beside each (written by the price backup tool). The files are checked before anything is written: every
manifest must belong to its file (name, row count and SHA-256 of the file), the row ranges must run from 0 with no gap and no
overlap, and each file must hold exactly the rows its manifest says. Then the six columns build_staples.py uses are written
in row order: retailer, retailerProductId, price, scrapedAt, unitPrice/value, unitPrice/measure. A row with no unit price gets
two empty cells. The output is written whole and then renamed, so a failed run leaves no half file.

Exit codes: 0 written; 2 usage or unreadable folder; 3 a check failed (nothing written).
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import os
import re
import sys
import tempfile
from pathlib import Path

FILE_RE = re.compile(r'rows-(\d{7})-(\d{7})\.jsonl\.gz')
COLUMNS = ['retailer', 'retailerProductId', 'price', 'scrapedAt', 'unitPrice/value', 'unitPrice/measure']


class StoredRowsError(Exception):
    pass


def _manifest(path: Path) -> dict:
    try:
        return json.loads(path.with_name(path.name + '.manifest.json').read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        raise StoredRowsError(f'{path.name}: manifest cannot be read ({e.__class__.__name__})') from e


def read_series(series_dir: Path) -> list[dict]:
    """Every stored row, in order, after the checks described above."""
    files = sorted(p for p in series_dir.iterdir() if FILE_RE.fullmatch(p.name))
    if not files:
        raise StoredRowsError('no rows-*.jsonl.gz files in the folder')
    rows: list[dict] = []
    expect = 0
    for path in files:
        start, stop = (int(g) for g in FILE_RE.fullmatch(path.name).groups())
        if start != expect:
            raise StoredRowsError(f'{path.name}: starts at row {start}, expected {expect} (a gap or an overlap)')
        manifest = _manifest(path)
        body = path.read_bytes()
        if manifest.get('sha256') != hashlib.sha256(body).hexdigest():
            raise StoredRowsError(f'{path.name}: its SHA-256 does not match the manifest')
        if manifest.get('fileName') != path.name or manifest.get('rowStart') != start or manifest.get('rowEnd') != stop:
            raise StoredRowsError(f'{path.name}: the manifest names another file or row range')
        lines = gzip.decompress(body).decode('utf-8').splitlines()
        if len(lines) != stop - start + 1 or manifest.get('rows') != len(lines):
            raise StoredRowsError(f'{path.name}: holds {len(lines)} rows, the manifest says {manifest.get("rows")} and the name {stop - start + 1}')
        rows.extend(json.loads(line) for line in lines)
        expect = stop + 1
    return rows


def to_csv_rows(rows: list[dict]) -> list[list[str]]:
    out = []
    for r in rows:
        unit = r.get('unitPrice') or {}
        value = unit.get('value')
        out.append([r['retailer'], str(r['retailerProductId']), repr(r['price']) if isinstance(r['price'], float) else str(r['price']), r['scrapedAt'],
                    '' if value is None else (repr(value) if isinstance(value, float) else str(value)), unit.get('measure') or ''])
    return out


def write_csv(path: Path, rows: list[dict]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.rows-', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as f:
            w = csv.writer(f)
            w.writerow(COLUMNS)
            w.writerows(to_csv_rows(rows))
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    return len(rows)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--series-dir', type=Path, required=True)
    ap.add_argument('--out', type=Path, required=True)
    args = ap.parse_args(argv)
    if not args.series_dir.is_dir():
        print(f'{args.series_dir}: not a folder', file=sys.stderr)
        return 2
    try:
        n = write_csv(args.out, read_series(args.series_dir))
    except StoredRowsError as e:
        print(f'NOTHING WRITTEN: {e}', file=sys.stderr)
        return 3
    print(f'wrote {n} rows to {args.out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
