"""Australia food prices: read the Australian Bureau of Statistics (ABS) monthly Consumer Price Index from the ABS Data API
and write this site's static copy of it. No login, no key, no proxy.

    python -I -B docs/release/fetch_abs_food_cpi.py --fetch              # ONE GET to the ABS Data API, once per ABS release
    python -I -B docs/release/fetch_abs_food_cpi.py --from-raw FILE      # no network: rebuild the copies from a saved reply
    python -I -B docs/release/fetch_abs_food_cpi.py --check              # no network: the copies on disk are valid and agree

then the page (no network): node docs/release/build-au-food-prices-page.js

What it reads. ONE URL, fixed in this file (API_URL): dataflow ABS,CPI,2.0.0 (the full monthly CPI), measures 1 (index numbers),
2 (percentage change on the previous month) and 3 (percentage change on the same month a year earlier), nine index codes (the
food group, its six sub-groups, meals out and take away foods, and All groups CPI), region 50
(Australia), original (not seasonally adjusted), monthly, from April 2024, as CSV with labels. ABS website material is CC BY 4.0.

Rules (modelled on fetch_driving_test_waits.py and fetch_authority_yield.py, whose reviewed TLS context and no-redirect opener are reused):
- the only host is data.api.abs.gov.au, HTTPS with a verified TLS context (1.2 or later, no key log), no proxy from the environment,
  NO redirect followed, a timeout, a size cap, GET only, no cookie, no credential;
- the User-Agent names us and says how to reach us (USER_AGENT below);
- one request per run. One more try only after a 5xx, after a 60 second pause. A 401, 403 or 429 (or any other 4xx) stops the run and
  nothing is retried: the run also refuses a second --fetch on the same UTC day (a marker file in _incoming/), so a block is never
  worked around by asking again;
- the raw reply is saved first to the git-ignored _incoming/au-abs-food-cpi/raw.csv, so a fault in our parsing never costs a second request;
- the reply is validated before anything is written (columns, base period, every series, every month, numbers only, no month dropped
  against the copy we already hold); on any fault NOTHING in the site is written and the run exits 3;
- the copies are written whole (as .part files, then renamed): data/au-abs-food-cpi.json (what the page reads) and
  data/au-abs-food-cpi.csv (the download).

Exit codes: 0 done; 2 refused (nothing requested); 3 the reply failed validation (nothing written); 4 the request failed or was
blocked (nothing written); 5 a --fetch was already attempted today (UTC; nothing requested).
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_authority_yield as fay  # noqa: E402  (its reviewed TLS context and no-redirect opener; nothing else is used)

REPO = Path(__file__).resolve().parents[2]
HOST = 'data.api.abs.gov.au'
SERIES = (  # (ABS index code, name on the page, role)
    ('20001', 'Food and non-alcoholic beverages', 'headline'),
    ('30002', 'Bread and cereal products', 'sub'),
    ('30003', 'Meat and seafoods', 'sub'),
    ('30001', 'Dairy and related products', 'sub'),
    ('114120', 'Fruit and vegetables', 'sub'),
    ('131179', 'Food products n.e.c.', 'sub'),
    ('131180', 'Non-alcoholic beverages', 'sub'),
    ('30007', 'Meals out and take away foods', 'sub'),
    ('10001', 'All groups CPI', 'all'),
)
MEASURES = {'1': 'index', '2': 'pctMonth', '3': 'pctYear'}
START = '2024-04'
API_URL = (f'https://{HOST}/rest/data/ABS,CPI,2.0.0/1+2+3.' + '+'.join(c for c, _, _ in SERIES)
           + f'.10.50.M?startPeriod={START}&format=csvfilewithlabels')
USER_AGENT = 'YappmanData/1.0 (+https://data.yappman.com; data@yappman.com)'
TIMEOUT_SECONDS = 60
RETRY_PAUSE_SECONDS = 60
MAX_RESPONSE_BYTES = 5_000_000
INCOMING = Path('_incoming/au-abs-food-cpi')
JSON_FILE = Path('data/au-abs-food-cpi.json')
CSV_FILE = Path('data/au-abs-food-cpi.csv')
BASE_LABEL = 'Sep 2025 = 100.0'
MONTH_RE = re.compile(r'^\d{4}-(0[1-9]|1[0-2])$')
LICENCE = 'https://creativecommons.org/licenses/by/4.0/'
DATAFLOW = 'ABS,CPI,2.0.0'
SOURCE_PAGE = 'https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/consumer-price-index-australia/latest-release'
# ABS release days (ABS release page, 21 Dec 2026): reference month -> day published. Hand-kept: add a line when the ABS announces one.
# Written into the data file's meta (releasedOn, nextMonth, nextReleaseOn) so every page that quotes the figures reads one source.
RELEASES = {'2026-10': '2026-11-25', '2026-11': '2027-01-06', '2026-12': '2027-01-27', '2027-01': '2027-02-24'}
CSV_HEADER = ['month', 'series_code', 'series', 'index_sep_2025_100', 'pct_change_on_month', 'pct_change_on_year']


class RunError(Exception):
    def __init__(self, code: str, exit_code: int) -> None:
        super().__init__(code)
        self.code, self.exit_code = code, exit_code


def code_of(value: str) -> str:
    """'3: Percentage Change from Corresponding Period of Previous Year' -> '3'; a bare code stays as it is."""
    return value.split(':', 1)[0].strip()


def next_month(m: str) -> str:
    y, mo = int(m[:4]), int(m[5:])
    return f'{y + (mo == 12):04d}-{mo % 12 + 1:02d}'


# --------------------------------------------------------------------------------------------- parse and validate
def parse_csv(raw: str) -> dict[str, Any]:
    """The ABS reply -> {'months': [...], 'series': {code: {'index': {m: v}, 'pctMonth': {...}, 'pctYear': {...}}}, 'base': str|None}."""
    rows = list(csv.reader(io.StringIO(raw.lstrip('﻿'))))
    if len(rows) < 2:
        raise RunError('reply-empty', 3)
    head = [h.strip() for h in rows[0]]

    def col(prefix: str) -> int:
        hits = [i for i, h in enumerate(head) if h == prefix or h.startswith(prefix + ':') or h.startswith(prefix + ' ')]
        if len(hits) != 1:
            raise RunError(f'column-missing-{prefix}', 3)
        return hits[0]

    c_measure, c_index, c_time, c_obs = col('MEASURE'), col('INDEX'), col('TIME_PERIOD'), col('OBS_VALUE')
    c_tsest = col('TSEST')
    c_region = col('REGION')
    c_freq = col('FREQ')
    c_base = head.index('Reference Base Period') if 'Reference Base Period' in head else None     # the label column; BASE_PERIOD holds a code
    wanted = {c for c, _, _ in SERIES}
    out: dict[str, dict[str, dict[str, float]]] = {}
    bases: set[str] = set()
    for r in rows[1:]:
        if not r or all(not x.strip() for x in r):
            continue
        if len(r) != len(head):
            raise RunError('row-width', 3)
        if code_of(r[c_tsest]) != '10' or code_of(r[c_region]) != '50' or code_of(r[c_freq]) != 'M':
            raise RunError('unexpected-slice', 3)
        idx, meas, month = code_of(r[c_index]), code_of(r[c_measure]), r[c_time].strip()
        if idx not in wanted or meas not in MEASURES:
            raise RunError('unexpected-series', 3)
        if not MONTH_RE.match(month):
            raise RunError('bad-month', 3)
        try:
            value = float(r[c_obs])
        except ValueError:
            raise RunError('non-numeric-value', 3) from None
        if value != value or value in (float('inf'), float('-inf')):
            raise RunError('non-numeric-value', 3)
        slot = out.setdefault(idx, {k: {} for k in MEASURES.values()})[MEASURES[meas]]
        if month in slot:
            raise RunError('duplicate-row', 3)
        slot[month] = value
        if c_base is not None and r[c_base].strip():
            bases.add(r[c_base].strip())
    months = sorted({m for s in out.values() for k in s.values() for m in k})
    return {'months': months, 'series': out, 'bases': sorted(bases)}


def base_ok(bases: list[str]) -> bool:
    """The reply's BASE_PERIOD, when it carries one: every value must say September 2025 = 100 (e.g. 'Sep-25 = 100.0')."""
    if not bases:
        return True
    return all(re.search(r'(sep|september)\D{0,3}(20)?25', b, re.I) and re.search(r'100', b) for b in bases)


def validate(parsed: dict[str, Any], existing_months: list[str] | None = None) -> None:
    months = parsed['months']
    if not months or months[0] != START:
        raise RunError('series-start-moved', 3)
    m = months[0]
    for want in months[1:]:
        m = next_month(m)
        if m != want:
            raise RunError('month-gap', 3)
    if len(months) < 24:
        raise RunError('too-few-months', 3)
    if existing_months and not set(existing_months) <= set(months):
        raise RunError('month-dropped', 3)
    if not base_ok(parsed['bases']):
        raise RunError('base-period-changed', 3)
    for code, _, _ in SERIES:
        s = parsed['series'].get(code)
        if not s:
            raise RunError(f'series-missing-{code}', 3)
        if set(s['index']) != set(months):
            raise RunError(f'index-incomplete-{code}', 3)
        for k in ('pctMonth', 'pctYear'):          # the first months have no change on a year earlier; a gap inside is a fault
            have = sorted(s[k])
            if not have or have[-1] != months[-1]:
                raise RunError(f'latest-month-missing-{code}-{k}', 3)
            if have != months[months.index(have[0]):]:
                raise RunError(f'change-gap-{code}-{k}', 3)
        for v in s['index'].values():
            if not 50 < v < 200:
                raise RunError(f'index-out-of-range-{code}', 3)
        for k in ('pctMonth', 'pctYear'):
            if any(abs(v) > 60 for v in s[k].values()):
                raise RunError(f'change-out-of-range-{code}-{k}', 3)
    # the base month must be 100 (to the published decimal) for the headline series
    base_month = '2025-09'
    if base_month in parsed['series']['20001']['index'] and abs(parsed['series']['20001']['index'][base_month] - 100.0) > 0.5:
        raise RunError('base-month-not-100', 3)


# --------------------------------------------------------------------------------------------- the copies
def build_json(parsed: dict[str, Any], retrieved_at: str) -> dict[str, Any]:
    months = parsed['months']
    series = []
    for code, name, role in SERIES:
        s = parsed['series'][code]
        series.append({'code': code, 'name': name, 'role': role,
                       'index': [s['index'].get(m) for m in months],
                       'pctMonth': [s['pctMonth'].get(m) for m in months],
                       'pctYear': [s['pctYear'].get(m) for m in months]})
    return {
        'meta': {
            'dataset': 'Australia food prices: ABS monthly Consumer Price Index, food groups',
            'source': 'Australian Bureau of Statistics, Consumer Price Index, Australia',
            'sourceUrl': SOURCE_PAGE,
            'dataflow': DATAFLOW,
            'basePeriod': BASE_LABEL,
            'adjustment': 'Original (not seasonally adjusted)',
            'region': 'Australia',
            'frequency': 'Monthly',
            'firstMonth': months[0],
            'lastMonth': months[-1],
            'releasedOn': RELEASES.get(months[-1]),
            'nextMonth': next_month(months[-1]),
            'nextReleaseOn': RELEASES.get(next_month(months[-1])),
            'retrievedAt': retrieved_at,
            'licence': 'CC BY 4.0',
            'licenceUrl': LICENCE,
            'attribution': 'Source: Australian Bureau of Statistics, Consumer Price Index, Australia (CC BY 4.0). Yappman Data is not affiliated with the ABS.',
            'note': 'Index numbers have Sep 2025 = 100.0. Percentage changes are the ABS published figures. Our reformatting only; revised figures replace earlier ones at each ABS release.',
        },
        'months': months,
        'series': series,
    }


def fmt(v: Any) -> str:
    return '' if v is None else repr(float(v))


def build_csv(doc: dict[str, Any]) -> str:
    buf = io.StringIO(newline='')
    w = csv.writer(buf, lineterminator='\n')
    w.writerow(CSV_HEADER)
    for s in doc['series']:
        for i, m in enumerate(doc['months']):
            w.writerow([m, s['code'], s['name'], fmt(s['index'][i]), fmt(s['pctMonth'][i]), fmt(s['pctYear'][i])])
    return buf.getvalue()


def dumps(doc: dict[str, Any]) -> str:
    return json.dumps(doc, ensure_ascii=False, indent=1) + '\n'


def parsed_from_doc(doc: dict[str, Any]) -> dict[str, Any]:
    months = doc['months']
    series = {}
    for s in doc['series']:
        series[s['code']] = {k: {m: v for m, v in zip(months, s[k]) if v is not None} for k in ('index', 'pctMonth', 'pctYear')}
    return {'months': months, 'series': series, 'bases': []}


def existing_months(root: Path) -> list[str] | None:
    p = root / JSON_FILE
    if not p.exists():
        return None
    try:
        return list(json.loads(p.read_text(encoding='utf-8'))['months'])
    except (OSError, ValueError, KeyError):
        raise RunError('existing-copy-unreadable', 3) from None


def write_copies(root: Path, doc: dict[str, Any]) -> None:
    pairs = [(root / JSON_FILE, dumps(doc)), (root / CSV_FILE, build_csv(doc))]
    temps = []
    try:
        for p, text in pairs:
            p.parent.mkdir(parents=True, exist_ok=True)
            t = p.with_name(p.name + '.part')
            with open(t, 'x', encoding='utf-8', newline='') as f:
                f.write(text)
            temps.append((t, p))
        for t, p in temps:
            t.replace(p)
    finally:
        for t, _ in temps:
            t.unlink(missing_ok=True)


def check(root: Path) -> list[str]:
    """No network. The copies on disk are valid and agree with each other."""
    bad: list[str] = []
    try:
        text = (root / JSON_FILE).read_text(encoding='utf-8')
        doc = json.loads(text)
    except (OSError, ValueError):
        return [f'{JSON_FILE}: cannot be read as JSON']
    try:
        validate(parsed_from_doc(doc))
    except (RunError, KeyError, TypeError, ValueError) as e:
        bad.append(f'{JSON_FILE}: {getattr(e, "code", e)}')
        return bad
    meta = doc.get('meta', {})
    if meta.get('firstMonth') != doc['months'][0] or meta.get('lastMonth') != doc['months'][-1]:
        bad.append(f'{JSON_FILE}: meta first or last month does not match the months')
    if meta.get('basePeriod') != BASE_LABEL or meta.get('dataflow') != DATAFLOW or meta.get('licence') != 'CC BY 4.0':
        bad.append(f'{JSON_FILE}: meta base period, dataflow or licence is not what this script writes')
    if not re.match(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$', str(meta.get('retrievedAt', ''))):
        bad.append(f'{JSON_FILE}: meta.retrievedAt is not a UTC time')
    if text != dumps(doc):
        bad.append(f'{JSON_FILE}: not in the form this script writes')
    try:
        if (root / CSV_FILE).read_text(encoding='utf-8') != build_csv(doc):
            bad.append(f'{CSV_FILE}: does not equal the CSV built from {JSON_FILE}')
    except OSError:
        bad.append(f'{CSV_FILE}: cannot be read')
    return bad


# --------------------------------------------------------------------------------------------- the request
def get_once(opener: Any) -> tuple[int, bytes]:
    if not API_URL.startswith(f'https://{HOST}/') or any(c in API_URL for c in ' #\\') or '..' in API_URL:
        raise RunError('url-refused', 2)
    request = urllib.request.Request(API_URL, headers={'Accept': '*/*', 'User-Agent': USER_AGENT}, method='GET')
    try:
        with (opener or fay.build_opener()).open(request, timeout=TIMEOUT_SECONDS) as reply:
            status, data = int(reply.status), reply.read(MAX_RESPONSE_BYTES + 1)
    except urllib.error.HTTPError as error:
        status = int(error.code)
        error.close()
        return status, b''
    except Exception:  # noqa: BLE001 - the type, URL and message are dropped
        raise RunError('network-failure', 4) from None
    if len(data) > MAX_RESPONSE_BYTES:
        raise RunError('response-too-large', 4)
    return status, data


def fetch(opener: Any = None, sleep: Callable[[float], None] = time.sleep) -> str:
    status, data = get_once(opener)
    if status >= 500:
        sleep(RETRY_PAUSE_SECONDS)
        status, data = get_once(opener)
    if 300 <= status < 400:
        raise RunError('redirect-refused', 4)
    if status != 200:
        raise RunError(f'status-{status}', 4)
    try:
        return data.decode('utf-8')
    except UnicodeDecodeError:
        raise RunError('reply-not-utf8', 3) from None


def process(root: Path, raw: str, now: datetime) -> dict[str, Any]:
    parsed = parse_csv(raw)
    validate(parsed, existing_months(root))
    doc = build_json(parsed, now.strftime('%Y-%m-%dT%H:%M:%SZ'))
    write_copies(root, doc)
    return doc


def incoming(root: Path) -> Path:
    d = root / INCOMING
    for p in (root / '_incoming', d):
        if p.is_symlink():
            raise RunError('incoming-is-a-link', 2)
    d.mkdir(parents=True, exist_ok=True)
    return d


def main(argv: list[str] | None = None, *, opener: Any = None, root: Path | None = None, now: datetime | None = None,
         sleep: Callable[[float], None] = time.sleep) -> int:
    ap = argparse.ArgumentParser(description='ABS monthly CPI, food groups: fetch once per release, or check the copies.')
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--fetch', action='store_true')
    g.add_argument('--from-raw', metavar='FILE')
    g.add_argument('--check', action='store_true')
    a = ap.parse_args(argv)
    root = root or REPO
    now = now or datetime.now(UTC)
    try:
        if a.check:
            bad = check(root)
            for b in bad:
                print(b, file=sys.stderr)
            if not bad:
                print('the ABS food CPI copies are valid and agree')
            return 1 if bad else 0
        if a.from_raw:
            raw = Path(a.from_raw).read_text(encoding='utf-8')
        else:
            d = incoming(root)
            marker = d / 'LAST-FETCH-ATTEMPT'
            today = now.strftime('%Y-%m-%d')
            if marker.exists() and marker.read_text(encoding='utf-8').strip() == today:
                raise RunError('already-attempted-today', 5)
            marker.write_text(today + '\n', encoding='utf-8')            # written BEFORE the request: a block is never retried the same day
            raw = fetch(opener, sleep)
            (d / 'raw.csv').write_text(raw, encoding='utf-8', newline='')
        doc = process(root, raw, now)
        m = doc['meta']
        print(json.dumps({'ok': True, 'months': len(doc['months']), 'first': m['firstMonth'], 'last': m['lastMonth'], 'retrievedAt': m['retrievedAt']}))
        return 0
    except RunError as e:
        print(f'NOTHING WRITTEN: {e.code}', file=sys.stderr)
        return e.exit_code


if __name__ == '__main__':
    sys.exit(main())
