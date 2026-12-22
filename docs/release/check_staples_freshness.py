"""Staples files: is the last published staple week recent enough? No network, no write.

    python -I -B docs/release/check_staples_freshness.py --today YYYY-MM-DD [--max-age-days 14]

Reads data/staples-weekly.json and prints ONE JSON line, for the weekly duties check to read:
    {"check": "staples-freshness", "status": "fresh" | "stale" | "empty", "lastWeek": "2026-W48", "weekEnd": "2026-11-29",
     "ageDays": 23, "limitDays": 14}
`--today` is required (the script reads no clock, so a run can be repeated and tested). ageDays is today minus the SUNDAY that ends
the last staple week (the latest `lastWeek` of any staple). Exit 0: fresh (ageDays <= limit). Exit 3: stale, or no staple has a
series. Exit 2: usage or an unreadable file. The weekly duty (docs/release/index-publish-checklist.md) is: pull the daily
basket into the local price history, run stored_rows_to_csv.py, then build_staples.py, then this check.
"""

from __future__ import annotations

import argparse
import datetime
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
FILE = Path('data/staples-weekly.json')
WEEK_RE = re.compile(r'^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$')


def week_end(week: str) -> datetime.date:
    m = WEEK_RE.fullmatch(week)
    if not m:
        raise ValueError(f'bad week {week!r}')
    return datetime.date.fromisocalendar(int(m[1]), int(m[2]), 7)


def check(root: Path, today: datetime.date, max_age_days: int) -> tuple[int, dict]:
    document = json.loads((root / FILE).read_text(encoding='utf-8'))
    weeks = [s['lastWeek'] for s in document['staples'] if s.get('lastWeek')]
    out = {'check': 'staples-freshness', 'limitDays': max_age_days}
    if not weeks:
        return 3, {**out, 'status': 'empty', 'lastWeek': None, 'weekEnd': None, 'ageDays': None}
    last = max(weeks, key=week_end)
    end = week_end(last)
    age = (today - end).days
    return (0 if age <= max_age_days else 3), {**out, 'status': 'fresh' if age <= max_age_days else 'stale', 'lastWeek': last, 'weekEnd': end.isoformat(), 'ageDays': age}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--today', required=True)
    ap.add_argument('--max-age-days', type=int, default=14)
    ap.add_argument('--root', type=Path, default=REPO)
    args = ap.parse_args(argv)
    try:
        today = datetime.date.fromisoformat(args.today)
        code, line = check(args.root, today, args.max_age_days)
    except (OSError, ValueError, KeyError) as e:
        print(f'staples-freshness: cannot check ({e.__class__.__name__}: {e})', file=sys.stderr)
        return 2
    print(json.dumps(line))
    return code


if __name__ == '__main__':
    sys.exit(main())
