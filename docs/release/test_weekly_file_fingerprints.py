"""Tests for docs/release/weekly_file_fingerprints.py and for the public list itself: invented rows, no network."""
import csv
import hashlib
import io
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import weekly_file_fingerprints as wf  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
REAL_LIST = ROOT / 'data' / 'weekly-file-fingerprints.csv'
EMPTY = (','.join(wf.LIST_COLUMNS) + '\n').encode('ascii')


def weekly(shop, week, rows=1000, price='1.25', **changes):
    """An invented weekly file in the delivered form."""
    text = io.StringIO(newline='')
    writer = csv.writer(text, lineterminator='\r\n', quoting=csv.QUOTE_ALL)
    writer.writerow(wf.FILE_COLUMNS)
    for n in range(rows):
        cells = {'isoWeek': week, 'retailer': shop, 'retailerProductId': f'{n:07d}', 'name': f'Invented caf\u00e9 "item" {n}', 'price': price,
                 'inStock': 'true', 'scrapedAt': '2027-01-01T03:00:00Z', **changes}
        writer.writerow([cells.get(name, '') for name in wf.FILE_COLUMNS])
    return text.getvalue().encode('utf-8-sig')


def put(folder, shop, week, content=None, suffix=''):
    path = folder / week / f'{shop}-{week}{suffix}.csv'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(weekly(shop, week) if content is None else content)
    return path


@pytest.fixture
def listed(tmp_path):
    """A list with three files of an invented week, and the folder they came from."""
    target, folder = tmp_path / 'list.csv', tmp_path / 'delivery'
    target.write_bytes(EMPTY)
    for shop in wf.SHOPS:
        put(folder, shop, '2026-W47')
    assert wf.main(['add', str(folder), '--list', str(target), '--write']) == 0
    return target, folder


def lines(target):
    return list(csv.DictReader(io.StringIO(target.read_text(encoding='ascii'))))


def test_add_writes_one_line_a_file_with_the_plain_sha256_of_its_bytes(listed):
    target, folder = listed
    got = lines(target)
    assert [(line['isoWeek'], line['retailer'], line['revision'], line['status'], line['rows']) for line in got] == [
        ('2026-W47', shop, '1', 'listed', '1000') for shop in ('aldi', 'asda', 'sainsburys')]
    for line in got:
        assert line['sha256'] == hashlib.sha256((folder / '2026-W47' / f"{line['retailer']}-2026-W47.csv").read_bytes()).hexdigest()
    assert b'\r' not in target.read_bytes()


def test_add_without_write_changes_nothing(tmp_path, capsys):
    target = tmp_path / 'list.csv'
    target.write_bytes(EMPTY)
    for shop in wf.SHOPS:
        put(tmp_path / 'd', shop, '2026-W47')
    assert wf.main(['add', str(tmp_path / 'd'), '--list', str(target)]) == 0
    assert target.read_bytes() == EMPTY
    assert 'NOT WRITTEN' in capsys.readouterr().out


def test_add_keeps_every_earlier_byte_and_does_nothing_twice(listed):
    target, folder = listed
    before = target.read_bytes()
    assert wf.main(['add', str(folder), '--list', str(target), '--write']) == 0
    assert target.read_bytes() == before
    for shop in wf.SHOPS:
        put(folder, shop, '2026-W48')
    assert wf.main(['add', str(folder), '--list', str(target), '--write']) == 0
    assert target.read_bytes().startswith(before) and len(lines(target)) == 6


def test_a_missing_shop_must_be_explained(tmp_path, capsys):
    target = tmp_path / 'list.csv'
    target.write_bytes(EMPTY)
    put(tmp_path / 'd', 'asda', '2026-W47')
    put(tmp_path / 'd', 'aldi', '2026-W47')
    command = ['add', str(tmp_path / 'd'), '--list', str(target), '--write']
    assert wf.main(command) == 2
    assert 'sainsburys 2026-W47' in capsys.readouterr().out and target.read_bytes() == EMPTY
    assert wf.main([*command, '--not-supplied', 'sainsburys:2026-W47=record']) == 0
    last = lines(target)[-1]
    assert (last['retailer'], last['status'], last['rows'], last['sha256']) == ('sainsburys', 'not-supplied', '', '')
    assert 'does not show how every row was read' in last['note']


def test_a_changed_file_is_refused_without_a_reason_and_keeps_the_old_line_with_one(listed, capsys):
    target, folder = listed
    before = target.read_bytes()
    put(folder, 'asda', '2026-W47', weekly('asda', '2026-W47', price='1.30'))
    command = ['add', str(folder), '--list', str(target), '--write']
    assert wf.main(command) == 2 and target.read_bytes() == before
    assert wf.main([*command, '--reason', 'Asda prices of one aisle were read wrongly.']) == 0
    assert target.read_bytes().startswith(before)
    assert [(line['revision'], line['status']) for line in lines(target) if line['retailer'] == 'asda'] == [('1', 'listed'), ('2', 'listed')]


@pytest.mark.parametrize('reason', ['the price was 1.25', 'it cost \u00a32', 'short', 'x' * 201, 'two\nlines of text'])
def test_a_reason_never_carries_a_price(listed, reason):
    target, folder = listed
    before = target.read_bytes()
    put(folder, 'asda', '2026-W47', weekly('asda', '2026-W47', price='1.30'))
    assert wf.main(['add', str(folder), '--list', str(target), '--write', '--reason', reason]) == 2
    assert target.read_bytes() == before


@pytest.mark.parametrize('content', [
    weekly('asda', '2026-W47', rows=999),  # too small: a price could be tried out
    weekly('tesco', '2026-W47'),  # never supplied
    weekly('asda', '2026-W46'),  # before the first licensed week
    weekly('asda', '2026-W47', isoWeek='2026-W48'),  # another week than the name says
    weekly('asda', '2026-W47', retailerProductId='1'),  # the same product twice
    weekly('asda', '2026-W47').replace(b'\r\n', b'\n'),
    weekly('asda', '2026-W47')[3:],
    weekly('asda', '2026-W47').replace(b'"price"', b'"cost"', 1),
], ids=['small', 'shop', 'early', 'week', 'twice', 'line-ends', 'no-bom', 'header'])
def test_add_refuses_a_file_that_is_not_in_the_delivered_form(tmp_path, content):
    target = tmp_path / 'list.csv'
    target.write_bytes(EMPTY)
    put(tmp_path / 'd', 'asda', '2026-W47', content)
    for shop in ('aldi', 'sainsburys'):
        put(tmp_path / 'd', shop, '2026-W47')
    assert wf.main(['add', str(tmp_path / 'd'), '--list', str(target), '--write']) == 2
    assert target.read_bytes() == EMPTY


def test_check_passes_for_a_folder_a_file_and_a_zip(listed, tmp_path, capsys):
    target, folder = listed
    assert wf.main(['check', str(folder), '--list', str(target)]) == 0
    assert capsys.readouterr().out.count('UNCHANGED') == 3
    assert wf.main(['check', str(folder / '2026-W47' / 'asda-2026-W47.csv'), '--list', str(target)]) == 0
    packed = tmp_path / 'sent' / 'week.zip'
    packed.parent.mkdir()
    with zipfile.ZipFile(packed, 'w') as archive:
        for path in folder.rglob('*.csv'):
            archive.write(path, path.name)
        archive.writestr('LICENCE.txt', 'x')
    capsys.readouterr()
    assert wf.main(['check', str(packed), '--list', str(target)]) == 0
    assert wf.main(['check', str(packed.parent), '--list', str(target)]) == 0
    assert capsys.readouterr().out.count('UNCHANGED') == 6


def test_check_finds_one_changed_price(listed, capsys):
    target, folder = listed
    path = folder / '2026-W47' / 'asda-2026-W47.csv'
    path.write_bytes(path.read_bytes().replace(b'"1.25"', b'"1.26"', 1))
    assert wf.main(['check', str(folder), '--list', str(target)]) == 1
    out = capsys.readouterr().out
    assert 'CHANGED OR NOT LISTED: asda 2026-W47' in out and out.count('UNCHANGED') == 2


def test_check_says_when_only_the_way_of_saving_differs(listed, capsys):
    target, folder = listed
    path = folder / '2026-W47' / 'asda-2026-W47.csv'
    path.write_bytes(path.read_bytes()[3:].replace(b'\r\n', b'\n'))
    assert wf.main(['check', str(path), '--list', str(target)]) == 1
    assert 'SAME ROWS, SAVED AGAIN: asda 2026-W47' in capsys.readouterr().out


def test_check_matches_by_content_whatever_the_name(listed, capsys):
    """A buyer who joins after a correction gets revision 2 under the first name."""
    target, folder = listed
    newer = put(folder, 'asda', '2026-W47', weekly('asda', '2026-W47', price='1.30'))
    assert wf.main(['add', str(folder), '--list', str(target), '--write', '--reason', 'One aisle was read wrongly.']) == 0
    assert wf.main(['check', str(newer), '--list', str(target)]) == 0
    newer.write_bytes(weekly('asda', '2026-W47'))
    capsys.readouterr()
    assert wf.main(['check', str(newer), '--list', str(target)]) == 0
    assert 'revision 1, replaced by revision 2: One aisle was read wrongly.' in capsys.readouterr().out


def test_check_names_a_listed_file_that_is_not_there(listed, capsys):
    target, folder = listed
    (folder / '2026-W47' / 'aldi-2026-W47.csv').unlink()
    assert wf.main(['check', str(folder), '--list', str(target)]) == 0
    assert 'NOT IN THIS FOLDER: aldi 2026-W47' in capsys.readouterr().out


def test_check_does_not_pass_when_there_is_nothing_to_check(listed, tmp_path):
    target, _ = listed
    (tmp_path / 'empty').mkdir()
    (tmp_path / 'empty' / 'dropped-products-2026-W47.csv').write_text('a,b\r\n1,2\r\n')
    assert wf.main(['check', str(tmp_path / 'empty'), '--list', str(target)]) == 2


def test_withdraw_keeps_the_line_and_check_says_it(listed, capsys):
    target, folder = listed
    before = target.read_bytes()
    assert wf.main(['withdraw', 'asda:2026-W47', '--list', str(target), '--write']) == 0
    assert target.read_bytes().startswith(before) and lines(target)[-1]['status'] == 'withdrawn'
    assert lines(target)[-1]['sha256'] == lines(target)[1]['sha256']
    assert lines(target)[-1]['note'] == 'We no longer supply this file.'
    assert wf.main(['check', str(folder), '--list', str(target)]) == 0
    assert 'withdrawn: We no longer supply this file.' in capsys.readouterr().out


def test_nobody_can_type_a_reason_for_a_withdrawn_file(listed):
    """A public line must never say that a shop objected."""
    target, _ = listed
    before = target.read_bytes()
    with pytest.raises(SystemExit):
        wf.main(['withdraw', 'asda:2026-W47', '--list', str(target), '--write', '--reason', 'The retailer objected in writing.'])
    assert target.read_bytes() == before
    assert wf.main(['withdraw', 'asda:2026-W47', '--list', str(target), '--write']) == 0
    target.write_bytes(target.read_bytes().replace(b'We no longer supply this file.', b'The retailer objected in writing.'))
    with pytest.raises(wf.Problem):
        wf.load_list(target)


@pytest.mark.parametrize('kind', ['empty', 'other-files', 'not-there', 'empty-zip'])
def test_add_fails_loudly_when_there_is_no_weekly_file(listed, tmp_path, capsys, kind):
    target, _ = listed
    before = target.read_bytes()
    where = tmp_path / kind
    if kind == 'empty-zip':
        where = where.with_suffix('.zip')
        with zipfile.ZipFile(where, 'w') as archive:
            archive.writestr('LICENCE.txt', 'x')
    elif kind != 'not-there':
        where.mkdir()
        if kind == 'other-files':
            (where / 'manifest.json').write_text('{}')
    capsys.readouterr()
    assert wf.main(['add', str(where), '--list', str(target), '--write']) == 2
    assert 'STOPPED' in capsys.readouterr().out and target.read_bytes() == before


def test_a_week_left_out_is_named_until_every_shop_has_a_reason(listed, capsys):
    target, folder = listed
    before = target.read_bytes()
    for shop in wf.SHOPS:
        put(folder, shop, '2026-W49')
    command = ['add', str(folder), '--list', str(target), '--write']
    assert wf.main(command) == 2
    assert 'aldi 2026-W48, asda 2026-W48, sainsburys 2026-W48' in capsys.readouterr().out and target.read_bytes() == before
    assert wf.main([*command, *(f'--not-supplied={shop}:2026-W48=no-reading' for shop in wf.SHOPS)]) == 0
    assert [line['isoWeek'] for line in lines(target)] == ['2026-W47'] * 3 + ['2026-W48'] * 3 + ['2026-W49'] * 3


def test_the_weeks_run_through_week_53_into_the_new_year():
    assert list(wf.weeks_from_first('2027-W02'))[-4:] == ['2026-W52', '2026-W53', '2027-W01', '2027-W02']


def test_a_week_that_does_not_exist_is_refused(listed, capsys):
    target, folder = listed
    put(folder, 'asda', '2027-W53')
    assert wf.main(['add', str(folder), '--list', str(target), '--write']) == 2
    assert 'There is no week 2027-W53' in capsys.readouterr().out


def test_compare_lists_finds_a_line_changed_afterwards(listed, tmp_path):
    target, folder = listed
    older = tmp_path / 'older.csv'
    older.write_bytes(target.read_bytes())
    for shop in wf.SHOPS:
        put(folder, shop, '2026-W48')
    wf.main(['add', str(folder), '--list', str(target), '--write'])
    assert wf.main(['compare-lists', str(older), str(target)]) == 0
    first = lines(older)[0]['sha256']
    target.write_bytes(target.read_bytes().replace(first.encode(), b'0' * 64))
    assert wf.main(['compare-lists', str(older), str(target)]) == 1


@pytest.mark.parametrize('damage', [
    lambda text: text.replace('isoWeek', 'week', 1),
    lambda text: text.replace('2026-W47,asda,1', '2026-W47,asda,2'),
    lambda text: text.replace(',1000,', ',12,'),
    lambda text: text + text.splitlines()[1] + '\n',
    lambda text: text.rstrip('\n'),
    lambda text: text.replace('\n', '\r\n'),
], ids=['header', 'revision', 'rows', 'twice', 'cut-off', 'line-ends'])
def test_a_damaged_list_is_refused(listed, damage):
    target, folder = listed
    target.write_bytes(damage(target.read_bytes().decode()).encode())
    assert wf.main(['check', str(folder), '--list', str(target)]) == 2


def test_the_program_runs_by_itself(listed):
    target, folder = listed
    done = subprocess.run([sys.executable, '-I', '-B', wf.__file__, 'check', str(folder), '--list', str(target)], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    assert done.stdout.count('UNCHANGED') == 3


# --- the public list and its page ---


def test_the_public_list_is_sound_and_leaves_no_shop_week_unnamed():
    entries = wf.load_list(REAL_LIST)
    weeks = sorted({entry.week for entry in entries})
    assert weeks[0] == '2026-W47'
    assert weeks == list(wf.weeks_from_first(weeks[-1]))
    assert {(entry.week, entry.shop) for entry in entries} == {(week, shop) for week in weeks for shop in wf.SHOPS}


def test_the_public_list_never_gives_a_fingerprint_for_the_two_weeks_not_supplied():
    for week in ('2026-W48', '2026-W52'):
        found = [entry for entry in wf.load_list(REAL_LIST) if (entry.shop, entry.week) == ('sainsburys', week)]
        assert [entry.status for entry in found] == ['not-supplied'] and not found[0].sha256


def test_the_row_counts_are_those_that_the_public_index_shows_already():
    with (ROOT / 'data' / 'uk-shelf-price-index.csv').open(encoding='utf-8', newline='') as handle:
        index = {(row['vintage'], row['retailer']): int(row['matched']) + int(row['entered'])
                 for row in csv.DictReader(handle) if row['recordType'] == 'retailer' and row['matched'] and row['entered']}
    compared = [entry for entry in wf.load_list(REAL_LIST) if entry.sha256 and entry.revision == 1 and (entry.week, entry.shop) in index]
    assert len(compared) >= 16
    for entry in compared:
        assert entry.rows == index[entry.week, entry.shop], (entry.week, entry.shop)


def test_the_licences_page_points_to_the_list_and_says_what_it_does_not_show():
    page = (ROOT / 'licences' / 'index.html').read_text(encoding='utf-8')
    part = page[page.index('id="fingerprints"'):]
    part = part[:part.index('<h2', 10)]
    assert 'href="/data/weekly-file-fingerprints.csv"' in part
    assert 'commits/main/data/weekly-file-fingerprints.csv' in part and 'docs/release/weekly_file_fingerprints.py' in part
    assert 'It does not show that a price was right, or when it was read.' in part
    # not every weekly file and not every shop is in the list; the dates of the commits are ours, those of the pushes are GitHub's
    assert 'For every file of the UK weekly catalogue that we supply,' in part and 'every weekly file' not in part
    assert 'For Sainsbury&rsquo;s, Asda and Aldi the list also names each week, from week 47 of 2026, for which we supply no file.' in part
    assert 'Unzip the delivery' in part and 'PowerShell shows it in capital letters and the list in small letters' in part
    assert 'The dates in that history are set by us' in part and 'href="https://github.com/yappmaniac/data-yappman/activity"' in part
