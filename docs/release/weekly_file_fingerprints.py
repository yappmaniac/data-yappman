"""Fingerprints (SHA-256) of the weekly UK supermarket price files that Yappman Data supplies under licence.

The public list is https://data.yappman.com/data/weekly-file-fingerprints.csv. It holds one line for each shop and week: the
SHA-256 and the number of rows of the file, or the reason why there is no file. Lines are only ever added at the end.

FOR A BUYER. Download the list yourself, from the page or from the public history on GitHub, and run (Python, tested with
3.12, nothing else to install, no network):

    python weekly_file_fingerprints.py check <the folder, zip or CSV file you received> --list weekly-file-fingerprints.csv

You do not need this program for it: any SHA-256 program gives the same figure for the CSV file (Windows PowerShell:
Get-FileHash asda-2026-W51.csv; Mac: shasum -a 256; Linux: sha256sum). Unzip the delivery first. Capital and small letters make no
difference. Check the file before you save it in Excel or any other program: that changes it.

    python weekly_file_fingerprints.py compare-lists <a list you kept, or one from an archive> <the list of today>

says whether every line of the older list is still there, unchanged. Exit code: 0 good, 1 something differs, 2 could not check.

WHAT IS HASHED. The bytes of the CSV file as delivered, one file per shop and week, and nothing else: UTF-8 with a byte-order mark,
the 20 columns below in this order, every cell in quotation marks, CRLF line ends, one row per product in the order of our reading.

WHAT IT SHOWS. The file is, character for character, the one we held on the day its line became public. It does not show that a
price was right, or when it was read, and says nothing about the time before that day.

FOR US (each Monday, on the files that the delivery tool has built and checked; nothing is written without --write):

    python weekly_file_fingerprints.py add <delivery folder> --list data/weekly-file-fingerprints.csv
        [--not-supplied sainsburys:2026-W52=record] [--reason "<why a corrected file replaces the first>"] [--write]
    python weekly_file_fingerprints.py withdraw asda:2027-W05 --list data/weekly-file-fingerprints.csv [--write]

From week 47 of 2026 to the newest week of the list, every shop without a file must be named with --not-supplied (record, no-reading or
shop-not-supplied): no week can be left out unseen. A corrected file gets a new line with the next revision; the first line stays. A
withdrawn file carries one fixed sentence. A file under 1,000 rows is refused: the fewer the rows, the sooner somebody who
knows most of a file could try out the rest. For the same reason a public reason may not hold a price.
"""

from __future__ import annotations

import argparse
import csv
import datetime
import hashlib
import io
import re
import sys
import zipfile
from pathlib import Path
from typing import Iterator, NamedTuple

SHOPS = ('aldi', 'asda', 'sainsburys')
FIRST_WEEK = '2026-W47'
MIN_ROWS = 1000
FILE_COLUMNS = (
    'isoWeek', 'retailer', 'retailerProductId', 'ean', 'name', 'brand', 'packSize', 'price', 'wasPrice', 'loyaltyPrice',
    'promotionText', 'promotionEndsAt', 'unitPrice', 'unitPriceMeasure', 'inStock', 'category', 'url', 'imageUrl',
    'matchKey', 'scrapedAt',
)
LIST_COLUMNS = ('isoWeek', 'retailer', 'revision', 'status', 'rows', 'sha256', 'note')
LISTED, NOT_SUPPLIED, WITHDRAWN = 'listed', 'not-supplied', 'withdrawn'
WHY_NOT = {
    'record': 'Our record of that reading does not show how every row was read.',
    'no-reading': 'We have no reading of the shop for that week.',
    'shop-not-supplied': 'We do not supply this shop.',
}
WHY_WITHDRAWN = 'We no longer supply this file.'  # the only public reason: the list never says that a shop objected
WEEK_RE = re.compile(r'20[0-9]{2}-W(?:0[1-9]|[1-4][0-9]|5[0-3])')
SHA_RE = re.compile(r'[0-9a-f]{64}')
NAME_RE = re.compile(r'(' + '|'.join(SHOPS) + r')-(20[0-9]{2}-W[0-9]{2})(?:-r[2-9])?\.csv', re.IGNORECASE)


class Problem(Exception):
    """The work cannot be done; the text says why."""


class Entry(NamedTuple):
    week: str
    shop: str
    revision: int
    status: str
    rows: int | None
    sha256: str
    note: str

    def line(self) -> str:
        text = io.StringIO(newline='')
        rows = '' if self.rows is None else str(self.rows)
        csv.writer(text, lineterminator='\n').writerow([self.week, self.shop, self.revision, self.status, rows, self.sha256, self.note])
        return text.getvalue()


# --- the list ---


def check_note(note: str) -> None:
    if not 10 <= len(note) <= 200 or not note.isascii() or not note.isprintable():
        raise Problem('A reason has 10 to 200 plain characters on one line.')
    if re.search(r'[0-9][.,][0-9]', note):
        raise Problem('A reason may not hold a price.')


def load_list(path: Path) -> list[Entry]:
    """The lines of the list. Anything that `add` and `withdraw` would not have written is refused."""
    try:
        text = path.read_bytes().decode('ascii')
        rows = list(csv.reader(io.StringIO(text, newline=''), strict=True))
    except (OSError, UnicodeDecodeError, csv.Error) as exc:
        raise Problem(f'The list cannot be read: {path}') from exc
    if not rows or tuple(rows[0]) != LIST_COLUMNS:
        raise Problem('This is not the list of fingerprints: another first line.')
    entries: list[Entry] = []
    last: dict[tuple[str, str], Entry] = {}
    seen: set[str] = set()
    for number, row in enumerate(rows[1:], start=2):
        try:
            week, shop, revision, status, count, sha256, note = row
            entry = Entry(week, shop, int(revision), status, int(count) if count else None, sha256, note)
        except ValueError as exc:
            raise Problem(f'The list is damaged at line {number}.') from exc
        before = last.get((week, shop))
        if status == LISTED:
            good = (SHA_RE.fullmatch(sha256) and sha256 not in seen and entry.rows is not None and entry.rows >= MIN_ROWS
                    and entry.revision == (before.revision if before else 0) + 1 and bool(note) == bool(before))
        elif status == NOT_SUPPLIED:
            good = before is None and entry.revision == 0 and entry.rows is None and not sha256 and note in WHY_NOT.values()
        else:
            good = (status == WITHDRAWN and before is not None and before.status == LISTED and note == WHY_WITHDRAWN
                    and entry[2:3] + entry[4:6] == before[2:3] + before[4:6])
        if not good or not WEEK_RE.fullmatch(week) or week < FIRST_WEEK or shop not in SHOPS:
            raise Problem(f'The list is damaged at line {number}.')
        entries.append(entry)
        last[week, shop] = entry
        seen.add(sha256)
    if text != ','.join(LIST_COLUMNS) + '\n' + ''.join(entry.line() for entry in entries):
        raise Problem('The list was saved again by another program or is cut off. Please download it again.')
    return entries


def append(path: Path, new: list[Entry], write: bool) -> None:
    for entry in new:
        print(entry.line(), end='')
    if not new:
        print('Nothing to add.')
    elif not write:
        print('NOT WRITTEN: run it again with --write.')
    else:
        with path.open('ab') as handle:  # only ever at the end: no earlier byte can change
            handle.write(''.join(entry.line() for entry in new).encode('ascii'))
        load_list(path)
        print(f'{len(new)} lines added.')


# --- the files ---


class Weekly(NamedTuple):
    name: str
    shop: str  # as the rows say, or else as the name says; '' for a file that is not a weekly file
    week: str
    rows: int
    sha256: str
    rewritten: str  # the SHA-256 of the same rows in the delivered form; '' when they cannot be read as such
    fault: str  # why the file is not in the delivered form


def delivered_form(rows: list[list[str]]) -> bytes:
    text = io.StringIO(newline='')
    writer = csv.writer(text, lineterminator='\r\n', quoting=csv.QUOTE_ALL)
    writer.writerow(FILE_COLUMNS)
    writer.writerows(rows)
    return text.getvalue().encode('utf-8-sig')


def read_weekly(name: str, content: bytes) -> Weekly:
    sha256 = hashlib.sha256(content).hexdigest()
    named = NAME_RE.fullmatch(name)
    shop, week = (named.group(1).lower(), named.group(2).upper()) if named else ('', '')
    try:
        header, *rows = csv.reader(io.StringIO(content.decode('utf-8-sig'), newline=''), strict=True)
    except (UnicodeDecodeError, csv.Error, ValueError):
        return Weekly(name, shop, week, 0, sha256, '', 'it cannot be read as CSV in UTF-8')
    if tuple(header) != FILE_COLUMNS or any(len(row) != len(FILE_COLUMNS) for row in rows):
        return Weekly(name, shop, week, len(rows), sha256, '', 'it does not have the 20 columns')
    again = delivered_form(rows)
    rewritten = hashlib.sha256(again).hexdigest()
    inside = {(row[1], row[0]) for row in rows}
    if len(inside) != 1:
        return Weekly(name, shop, week, len(rows), sha256, rewritten, 'it does not hold exactly one shop and one week')
    found = inside.pop()
    if named and found != (shop, week):
        fault = 'its rows are of another shop or week than its name says'
    elif len({row[2] for row in rows}) != len(rows) or not all(row[2].strip() for row in rows):
        fault = 'a product stands in it twice, or has no number'
    else:
        fault = '' if again == content else 'its byte-order mark, quotation marks or line ends are not those of a delivery'
    return Weekly(name, *found, len(rows), sha256, rewritten, fault)


def contents(path: Path) -> Iterator[tuple[str, bytes]]:
    """The CSV files at `path`: a CSV file, a zip, or a folder. A folder's zips are opened only when it holds no CSV file."""
    if path.is_dir():
        found = sorted(path.rglob('*.csv')) or sorted(path.rglob('*.zip'))
        for each in found:
            yield from contents(each)
    elif path.suffix.lower() == '.zip':
        try:
            with zipfile.ZipFile(path) as archive:
                for name in sorted(archive.namelist()):
                    if name.lower().endswith('.csv'):
                        yield name.rpartition('/')[2], archive.read(name)
        except (OSError, zipfile.BadZipFile, RuntimeError) as exc:
            raise Problem(f'The zip cannot be read: {path}') from exc
    else:
        try:
            yield path.name, path.read_bytes()
        except OSError as exc:
            raise Problem(f'The file cannot be read: {path}') from exc


# --- the commands ---


def check(path: Path, entries: list[Entry]) -> int:
    by_sha = {entry.sha256: entry for entry in entries if entry.status == LISTED}
    last = {(entry.week, entry.shop): entry for entry in entries}
    good, bad, seen = 0, 0, set()
    for name, content in contents(path):
        file = read_weekly(name, content)
        if not file.shop:
            print(f'NOT A WEEKLY FILE, not checked: {name}')
            continue
        entry = by_sha.get(file.sha256)
        if entry:
            good += 1
            seen.add((entry.week, entry.shop))
            now = last[entry.week, entry.shop]
            extra = ''
            if now.revision > entry.revision:
                extra = f', replaced by revision {now.revision}: {now.note}'
            elif now.status == WITHDRAWN:
                extra = f', withdrawn: {now.note}'
            print(f'UNCHANGED: {entry.shop} {entry.week}, {entry.rows} rows, revision {entry.revision}{extra}')
            continue
        bad += 1
        seen.add((file.week, file.shop))
        if file.rewritten in by_sha:
            print(f'SAME ROWS, SAVED AGAIN: {file.shop} {file.week} ({name}). Another program saved this file. Its rows are those of the list.')
        else:
            why = f' {file.fault[0].upper()}{file.fault[1:]}.' if file.fault else ''
            held = 'The list has another fingerprint for it.' if last.get((file.week, file.shop)) else 'The list has no line for it: is your list new enough?'
            print(f'CHANGED OR NOT LISTED: {file.shop} {file.week} ({name}). {held}{why}')
    if path.is_dir() or path.suffix.lower() == '.zip':
        weeks = {week for week, _ in seen}
        for (week, shop), entry in sorted(last.items()):
            if week in weeks and entry.status == LISTED and (week, shop) not in seen:
                print(f'NOT IN THIS FOLDER: {shop} {week}, which is in the list.')
    if not good and not bad:
        raise Problem('No weekly file was found there.')
    print(f'{good} unchanged, {bad} not.')
    return 1 if bad else 0


def pair(text: str) -> tuple[str, str]:
    shop, _, week = text.partition(':')
    if shop not in SHOPS or not WEEK_RE.fullmatch(week) or week < FIRST_WEEK:
        raise Problem(f'Not a shop and week that we list: {text}')
    return week, shop


def weeks_from_first(newest: str) -> Iterator[str]:
    """Every ISO week from the first licensed one to `newest`."""
    day = datetime.date.fromisocalendar(int(FIRST_WEEK[:4]), int(FIRST_WEEK[6:]), 1)
    while True:
        year, week, _ = day.isocalendar()
        text = f'{year}-W{week:02d}'
        if text > newest:
            return
        yield text
        day += datetime.timedelta(days=7)


def add(path: Path, entries: list[Entry], missing: list[str], reason: str) -> list[Entry]:
    last = {(entry.week, entry.shop): entry for entry in entries}
    known = {entry.sha256 for entry in entries}
    new: dict[tuple[str, str], Entry] = {}
    found = 0
    for name, content in contents(path):
        found += 1
        file = read_weekly(name, content)
        fault = file.fault
        if not fault and (file.shop not in SHOPS or not WEEK_RE.fullmatch(file.week) or file.week < FIRST_WEEK):
            fault = 'we supply no file of that shop or week'
        if not fault and file.rows < MIN_ROWS:
            fault = f'it has fewer than {MIN_ROWS} rows'
        if fault or not file.shop:
            raise Problem(f'{name} is refused: {fault}.')
        key = file.week, file.shop
        if file.sha256 in known:
            continue
        if key in new:
            raise Problem(f'Two files of {file.shop} {file.week}.')
        before = last.get(key)
        if before and not reason:
            raise Problem(f'The list already has a line for {file.shop} {file.week}. A corrected file needs --reason.')
        new[key] = Entry(*key, (before.revision if before else 0) + 1, LISTED, file.rows, file.sha256, reason if before else '')
    if reason:
        check_note(reason)
        if not any(entry.note for entry in new.values()):
            raise Problem('--reason is only for a corrected file, and there is none.')
    for text in missing:
        named, _, why = text.partition('=')
        key = pair(named)
        if why not in WHY_NOT:
            raise Problem(f'--not-supplied needs one of: {", ".join(WHY_NOT)}.')
        if key in new or (key in last and last[key].status != NOT_SUPPLIED):
            raise Problem(f'There is a file for {named}.')
        if key not in last:
            new[key] = Entry(*key, 0, NOT_SUPPLIED, None, '', WHY_NOT[why])
    if not found and not missing:
        raise Problem('No weekly file was found there.')
    newest = max(week for week, _ in (*new, *last)) if new or last else FIRST_WEEK
    weeks = list(weeks_from_first(newest))
    if newest not in weeks:
        raise Problem(f'There is no week {newest}.')
    unnamed = [f'{shop} {week}' for week in weeks for shop in SHOPS if (week, shop) not in new and (week, shop) not in last]
    if unnamed:
        raise Problem(f'No file and no reason for: {", ".join(unnamed)}. Use --not-supplied.')
    return [new[key] for key in sorted(new)]


def withdraw(text: str, entries: list[Entry]) -> list[Entry]:
    last = {(entry.week, entry.shop): entry for entry in entries}.get(pair(text))
    if last is None or last.status != LISTED:
        raise Problem(f'The list has no file to withdraw for {text}.')
    return [last._replace(status=WITHDRAWN, note=WHY_WITHDRAWN)]


def compare_lists(older: Path, newer: Path) -> int:
    before, now = load_list(older), load_list(newer)
    if now[:len(before)] == before:
        print(f'All {len(before)} lines of the older list are in the newer one, unchanged. {len(now) - len(before)} were added.')
        return 0
    number = next((n for n, (a, b) in enumerate(zip(before, now)) if a != b), len(now))
    print(f'THE LISTS DIFFER from line {number + 2} on: {before[number].line().strip()}')
    return 1


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description='Check weekly price files against the public list of fingerprints.')
    commands = parser.add_subparsers(dest='command', required=True)
    for name in ('check', 'add', 'withdraw'):
        command = commands.add_parser(name)
        command.add_argument('what')
        command.add_argument('--list', required=True, type=Path)
        if name != 'check':
            command.add_argument('--write', action='store_true')
        if name == 'add':
            command.add_argument('--reason', default='')
            command.add_argument('--not-supplied', action='append', default=[], metavar='SHOP:WEEK=WHY')
    command = commands.add_parser('compare-lists')
    command.add_argument('older', type=Path)
    command.add_argument('newer', type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == 'compare-lists':
            return compare_lists(args.older, args.newer)
        entries = load_list(args.list)
        if args.command == 'check':
            return check(Path(args.what), entries)
        if args.command == 'add':
            append(args.list, add(Path(args.what), entries, args.not_supplied, args.reason), args.write)
        else:
            append(args.list, withdraw(args.what, entries), args.write)
        return 0
    except Problem as exc:
        print(f'STOPPED: {exc}')
        return 2


if __name__ == '__main__':
    sys.stdout.reconfigure(errors='backslashreplace')  # a file name that the window cannot show must not stop a check
    raise SystemExit(main(sys.argv[1:]))
