"""Tests for docs/release/check_staples_freshness.py (invented files in tmp_path, plus the committed one)."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).with_name('check_staples_freshness.py')
ROOT = Path(__file__).resolve().parents[2]


def make(tmp_path, last_weeks):
    (tmp_path / 'data').mkdir()
    doc = {'staples': [{'id': f's{i}', 'lastWeek': w} for i, w in enumerate(last_weeks)]}
    (tmp_path / 'data' / 'staples-weekly.json').write_text(json.dumps(doc), encoding='utf-8')


def run(root, today, *extra):
    r = subprocess.run([sys.executable, '-I', '-B', str(SCRIPT), '--root', str(root), '--today', today, *extra], capture_output=True, text=True)
    return r.returncode, (json.loads(r.stdout) if r.stdout.strip() else None), r.stderr


def test_age_counts_from_the_sunday_that_ends_the_last_week(tmp_path):
    make(tmp_path, ['2026-W47', '2026-W48', None])                       # W48 ends Sunday 2026-11-29
    code, line, _ = run(tmp_path, '2026-12-13')                          # exactly 14 days after: still fresh
    assert code == 0 and line['status'] == 'fresh' and line['lastWeek'] == '2026-W48' and line['weekEnd'] == '2026-11-29' and line['ageDays'] == 14
    code, line, _ = run(tmp_path, '2026-12-14')                          # one day more: stale
    assert code == 3 and line['status'] == 'stale' and line['ageDays'] == 15


def test_the_limit_can_be_changed_and_the_line_says_what_it_was(tmp_path):
    make(tmp_path, ['2026-W48'])
    code, line, _ = run(tmp_path, '2026-12-22', '--max-age-days', '30')
    assert code == 0 and line['limitDays'] == 30 and line['ageDays'] == 23


def test_no_series_at_all_is_not_fresh(tmp_path):
    make(tmp_path, [None, None])
    code, line, _ = run(tmp_path, '2026-12-22')
    assert code == 3 and line['status'] == 'empty'


def test_a_missing_file_or_a_bad_date_is_a_usage_error(tmp_path):
    assert run(tmp_path, '2026-12-22')[0] == 2
    make(tmp_path, ['2026-W48'])
    assert run(tmp_path, 'not-a-date')[0] == 2


def test_the_committed_file_gives_a_well_formed_line():
    code, line, _ = run(ROOT, '2026-12-22')
    assert code in (0, 3) and line['check'] == 'staples-freshness' and line['status'] in ('fresh', 'stale')
    assert line['lastWeek'] >= '2026-W48' and line['ageDays'] is not None
