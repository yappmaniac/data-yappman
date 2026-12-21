"""Tests for fetch_abs_food_cpi.py: fake replies only, no network."""

from __future__ import annotations

import io
import json
import sys
import urllib.error
from datetime import UTC, datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_abs_food_cpi as f  # noqa: E402

HEADER = ('STRUCTURE,STRUCTURE_ID,STRUCTURE_NAME,ACTION,MEASURE,Measure,INDEX,Index,TSEST,Adjustment Type,REGION,Region,FREQ,Frequency,'
          'TIME_PERIOD,Time Period,OBS_VALUE,Observation Value,UNIT_MEASURE,Unit of Measure,OBS_STATUS,Observation Status,DECIMALS,Decimals,'
          'OBS_COMMENT,Observation Comment,BASE_PERIOD,Reference Base Period')
NOW = datetime(2026, 12, 21, 11, 40, 0, tzinfo=UTC)


def months(n: int = 31) -> list[str]:
    out, m = [], f.START
    for _ in range(n):
        out.append(m)
        m = f.next_month(m)
    return out


def reply(n: int = 31, *, base: str = 'Sep 2025 = 100.0', skip: set[tuple[str, str, str]] = frozenset(), junk: str | None = None) -> str:
    lines = [HEADER]
    for code, _, _ in f.SERIES:
        for meas in ('1', '2', '3'):
            for i, m in enumerate(months(n)):
                if meas != '1' and i < 12 and meas == '3':
                    continue
                if meas == '2' and i == 0:
                    continue
                if (code, meas, m) in skip:
                    continue
                v = {'1': f'{100 + (i - 17) * 0.4:.2f}', '2': '0.4', '3': '3.5'}[meas]
                if junk and (code, meas, m) == ('20001', '1', '2025-02'):
                    v = junk
                lines.append(f'DATAFLOW,ABS:CPI(2.0.0),Consumer Price Index (CPI),I,{meas},x,{code},y,10,Original,50,Australia,M,Monthly,{m},,{v},,IDX,Index,,,,,,,25,{base}')
    return '\n'.join(lines) + '\n'


class Reply:
    def __init__(self, status: int, body: bytes) -> None:
        self.status, self._b = status, body

    def read(self, n: int = -1) -> bytes:
        return self._b[:n] if n >= 0 else self._b

    def __enter__(self) -> Reply:
        return self

    def __exit__(self, *a: object) -> None:
        return None


class Opener:
    def __init__(self, *answers: object) -> None:
        self.answers, self.requests = list(answers), []

    def open(self, request: object, timeout: float = 0) -> Reply:
        self.requests.append(request)
        a = self.answers.pop(0)
        if isinstance(a, int):
            raise urllib.error.HTTPError(request.full_url, a, 'x', {}, io.BytesIO(b''))   # type: ignore[attr-defined]
        return a  # type: ignore[return-value]


def run(tmp: Path, *answers: object, args: tuple[str, ...] = ('--fetch',)) -> tuple[int, Opener]:
    op = Opener(*answers)
    return f.main(list(args), opener=op, root=tmp, now=NOW, sleep=lambda s: None), op


def test_fetch_writes_both_copies_and_check_agrees(tmp_path: Path) -> None:
    code, op = run(tmp_path, Reply(200, reply().encode()))
    assert code == 0 and len(op.requests) == 1
    req = op.requests[0]
    assert req.full_url == f.API_URL and req.get_method() == 'GET'                       # type: ignore[attr-defined]
    assert req.headers['User-agent'] == f.USER_AGENT and 'data.yappman.com' in f.USER_AGENT  # type: ignore[attr-defined]
    assert 'Authorization' not in req.headers and 'Cookie' not in req.headers            # type: ignore[attr-defined]
    doc = json.loads((tmp_path / f.JSON_FILE).read_text(encoding='utf-8'))
    assert doc['meta']['lastMonth'] == '2026-10' and doc['meta']['retrievedAt'] == '2026-12-21T11:40:00Z' and len(doc['months']) == 31
    assert doc['meta']['attribution'].startswith('Source: Australian Bureau of Statistics')
    head = (tmp_path / f.CSV_FILE).read_text(encoding='utf-8').splitlines()
    assert head[0] == ','.join(f.CSV_HEADER) and len(head) == 1 + 9 * 31
    assert (tmp_path / f.INCOMING / 'raw.csv').exists()
    assert f.main(['--check'], root=tmp_path) == 0
    assert list(tmp_path.rglob('*.part')) == []


def test_check_fails_when_a_copy_is_edited(tmp_path: Path) -> None:
    run(tmp_path, Reply(200, reply().encode()))
    p = tmp_path / f.CSV_FILE
    p.write_text(p.read_text(encoding='utf-8').replace('2026-10,20001', '2026-10,20002'), encoding='utf-8')
    assert f.main(['--check'], root=tmp_path) == 1
    assert f.main(['--check'], root=tmp_path / 'nowhere') == 1


@pytest.mark.parametrize('status', [401, 403, 404, 429])
def test_a_block_or_4xx_stops_and_is_not_retried_or_repeated_the_same_day(tmp_path: Path, status: int) -> None:
    code, op = run(tmp_path, status)
    assert code == 4 and len(op.requests) == 1 and not (tmp_path / f.JSON_FILE).exists()
    code2, op2 = run(tmp_path, Reply(200, reply().encode()))
    assert code2 == 5 and op2.requests == []


def test_a_5xx_is_tried_once_more_after_a_pause(tmp_path: Path) -> None:
    pauses: list[float] = []
    op = Opener(503, Reply(200, reply().encode()))
    assert f.main(['--fetch'], opener=op, root=tmp_path, now=NOW, sleep=pauses.append) == 0
    assert len(op.requests) == 2 and pauses == [f.RETRY_PAUSE_SECONDS]
    code, op = run(tmp_path / 'b', 500, 502)
    assert code == 4 and len(op.requests) == 2


def test_a_redirect_is_refused(tmp_path: Path) -> None:
    code, op = run(tmp_path, 302)
    assert code == 4 and len(op.requests) == 1


@pytest.mark.parametrize('bad', [
    pytest.param(reply(base='Sep 2026 = 100.0'), id='base-moved'),
    pytest.param(reply(n=20), id='too-few-months'),
    pytest.param(reply(junk='abc'), id='non-numeric'),
    pytest.param(reply(skip={('30003', '1', '2025-06')}), id='gap-in-a-series'),
    pytest.param(reply(skip={('20001', '3', '2026-10')}), id='latest-annual-change-missing'),
    pytest.param(reply().replace(',30003,', ',99999,'), id='unasked-series'),
    pytest.param(reply().replace(',10,Original,', ',20,Seasonally Adjusted,'), id='not-original'),
    pytest.param('', id='empty'),
])
def test_a_bad_reply_writes_nothing(tmp_path: Path, bad: str) -> None:
    code, _ = run(tmp_path, Reply(200, bad.encode()))
    assert code == 3 and not (tmp_path / f.JSON_FILE).exists() and not (tmp_path / f.CSV_FILE).exists()


def test_a_dropped_month_is_refused_against_the_copy_we_hold(tmp_path: Path) -> None:
    run(tmp_path, Reply(200, reply().encode()))
    before = (tmp_path / f.JSON_FILE).read_text(encoding='utf-8')
    assert f.main(['--from-raw', str(tmp_path / f.INCOMING / 'raw.csv')], root=tmp_path, now=NOW) == 0       # same data again is fine
    short = tmp_path / 'short.csv'
    short.write_text(reply(n=30), encoding='utf-8')
    assert f.main(['--from-raw', str(short)], root=tmp_path, now=NOW) == 3
    assert (tmp_path / f.JSON_FILE).read_text(encoding='utf-8') == before


def test_the_url_is_fixed_to_the_abs_host_and_the_tested_query() -> None:
    assert f.API_URL.startswith('https://data.api.abs.gov.au/rest/data/ABS,CPI,2.0.0/1+2+3.')
    assert '.10.50.M?startPeriod=2024-04&format=csvfilewithlabels' in f.API_URL
    assert f.USER_AGENT == 'YappmanData/1.0 (+https://data.yappman.com; data@yappman.com)'
