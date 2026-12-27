// The privacy page: its dates agree, and statements corrected on 26 December 2026 do not come back.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const page = read("privacy/index.html");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const iso = s => { const [d, m, y] = s.split(" "); return `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, "0")}-${d.padStart(2, "0")}`; };
const row = name => { const m = page.match(new RegExp(`<tr><td>${name}</td><td>(.*?)</td></tr>`)); assert.ok(m, "row missing: " + name); return m[1]; };

test("'Last updated' is the date of the newest change line, and the sitemap date is not older", () => {
  const changes = page.slice(page.indexOf("<h2>Changes</h2>"));
  const updated = iso(changes.match(/Last updated (\d{1,2} \w+ \d{4})\./)[1]);
  const lines = [...changes.matchAll(/<li>(\d{1,2} \w+ \d{4}):/g)].map(m => iso(m[1]));
  assert.ok(lines.length > 20);
  assert.strictEqual(lines[0], updated);
  assert.strictEqual([...lines].sort().pop(), updated);
  const lastmod = read("sitemap.xml").match(/<loc>https:\/\/data\.yappman\.com\/privacy\/<\/loc>\s*<lastmod>([^<]+)/)[1];
  assert.ok(lastmod >= updated, `sitemap ${lastmod} is older than the page ${updated}`);
});

test("no removal list is said to be outside cloud storage, and the FSA files row states the 45-day rule", () => {
  assert.doesNotMatch(row("Removal lists"), /outside any cloud storage/);
  assert.match(row("Removal lists"), /FSA approved establishments:.*?held on our own computer and in our backups of it;/);
  assert.match(row("Removal lists"), /Fuel price history:.*?held on our own computer, outside our code, and in our backups of it,/);
  assert.match(page, /We keep a private record of each request, on our own computer and in our backups of it,/);
  const fsa = row("FSA approved-establishments files we download");
  assert.doesNotMatch(fsa, /only the newest|never any for more than/);
  assert.match(fsa, /once it is more than 45 days old/);
  assert.match(fsa, /Until 26 December 2026 our nightly backup also copied these files/);
});

test("the CQC and FSA history records are said to have a copy on the network storage", () => {
  for (const name of ["CQC history record", "FSA approved-establishments history record"])
    assert.match(row(name), /as a copy, on our own network storage/, name);
});

test("no removal is promised in 'our backup copies' at once: the page says how backup copies go", () => {
  assert.doesNotMatch(page, /dated file[^.]{0,40}(and|,) (all )?our backup copies/);
  // The backup has a second place on the same computer: only the files of the history itself change at once.
  assert.doesNotMatch(page, /from every dated file on our computer/);
  assert.ok(page.match(/from every dated file of (this|the) history on our computer/g).length >= 3);
  assert.match(page, /<strong>Our backups\.<\/strong>/);
  assert.match(page, /Deleting a file on the computer does not delete every backup copy of it/);
});

test("released and stored things are not described as still to come", () => {
  assert.doesNotMatch(page, /once (the lookup|it) is released|We plan to add new notices/);
  assert.match(row("Electricity grid connection registers \\(NESO\\)"), /as published/);
});

test("the weekly recalls list: the page says that some notices carry our own id, not the publisher's reference", () => {
  assert.match(page, /For each notice the list keeps the publisher, the publisher&rsquo;s reference or our own id for the notice,/);
});

test("no date is left to fill in: the push day and the day of a signature are real dates", () => {
  assert.doesNotMatch(page, /\[[^\]<>]*date[^\]<>]*\]/i);
});

test("the Canadian federal corporations entry is there, with its row, its removal list and what a cut-off run leaves", () => {
  assert.match(page, /<strong>Canadian federal corporations\.<\/strong> We keep weekly dated copies/);
  assert.match(page, /If a run is cut off, the file stays in a folder that our nightly backup skips until the next run clears it\./);
  assert.match(row("Canadian federal corporations"), /^Weekly dated copies with the listed details only\./);
  assert.match(row("Removal lists"), /Canadian federal corporations: corporation numbers, never names,/);
  // "Other products: none is in place yet" closes the row, so Canada comes before it, and it is named among the lists in place.
  assert.match(row("Removal lists"), /Canadian federal corporations: corporation numbers,.*Other products, except /);
  assert.match(page, /Until a removal list is in place for a product \([^)]*the Canadian federal corporations copies[^)]*\)/);
});
