"use strict";
// The Trustworthiness, Quality and Value statement (/tqv/): its dated figures equal the published index file, and every update keeps
// a dated revision note and an archived copy, as the statement itself promises.
// Run: node --test docs/release/tqv-statement.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const main = f => (read(f).match(/<main[\s\S]*<\/main>/) || [""])[0].replace(/<[^>]*>/g, " ").replace(/&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

const WEEK = "2026-W52";                                                // the week the statement's figures stop at: change it with the next revision
const FIRST = "2026-W43";                                               // the first weekly change of the current series
const rows = JSON.parse(read("data/uk-shelf-price-index.json"));
const heads = rows.filter(r => r.recordType === "headline" && r.vintage <= WEEK);
const shops = rows.filter(r => r.recordType === "retailer" && r.vintage <= WEEK);
const thousands = n => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
const most = (list, to) => Math.max(...list.filter(r => r.vintage >= FIRST && r.vintage <= to).map(r => Math.abs(r.weekOnWeekPct))).toFixed(2);

test("products a week: about 75,000, and the latest week's own count", () => {
  const t = main("tqv/index.html"), h = heads.find(r => r.vintage === WEEK);
  // the revision note and the revision history quote the old wording; nothing else may use it
  const body = read("tqv/index.html").split("\n").filter(l => !/^<p>(<strong>Revision note|Revision history)/.test(l)).join("\n");
  assert.doesNotMatch(body, /(over|more than) 75,000|published in full|counted in each week's data/i);
  assert.ok(t.includes(`(we read about 75,000 products a week; ${thousands(h.matched + h.entered)} in week 52 of 2026, of which ${thousands(h.matched)} were also found the week before)`));
});

test("the note at the top names every correction of revision 5 that the history names", () => {
  const top = (read("tqv/index.html").match(/<p><strong>Revision note, 29 December 2026 \(revision 5\)[^\n]*/) || [""])[0];
  for (const s of ["keyword list", "suspect moves", "a late week was not always announced the same day", "publishing steps", "cannot be worked out again", "where passwords are held", "gaps in our collection records"]) assert.ok(top.includes(s), s);
});

test("the index and method pages say the same about suspect moves, late weeks and early access", () => {
  const index = main("shelf-price-index/index.html"), method = main("shelf-price-index/method/index.html");
  for (const t of [index, method]) {
    assert.doesNotMatch(t, /listed in the weekly (note|report)/);
    assert.match(t, /do not publish either at present/);
    assert.match(t, /may be sent product prices for up to three of the retailers before the index for that week is out/);
  }
  assert.doesNotMatch(index, /on Sunday or Monday|late or skipped we say so/);
  assert.match(index, /Weeks 46, 48 and 49 were late/);
});

test("the sentence about telling OSR of each revised version is gone, and the revision 5 note and history line say so", () => {
  const html = read("tqv/index.html"), lines = html.split("\n"), said = "Later the same day we removed the sentence about telling OSR of each revised version.</p>";
  assert.doesNotMatch(html, /We tell OSR/);
  assert.match(html, /earlier versions stay available\. We will confirm each year that we continue to apply the Code, as OSR asks of register members\.<\/p>/);
  for (const start of ["<p><strong>Revision note, 29 December 2026 (revision 5).</strong>", "<p>Revision history:"]) assert.ok((lines.find(l => l.startsWith(start)) || "").endsWith(said), start);
});

test("weeks published and the size of the weekly moves equal the index file", () => {
  const t = main("tqv/index.html");
  assert.strictEqual(heads.length, 13);
  assert.match(t, /Thirteen weeks are published so far, the latest 2026-W52, published on Monday 28 December 2026/);
  assert.ok(t.includes(`the headline moved by at most ${most(heads, "2026-W51")}% a week up to week 51 and by ${most(heads, WEEK)}% in week 52`));
  assert.ok(t.includes(`a single retailer by at most ${most(shops, "2026-W51")}% up to week 51 and by ${most(shops, WEEK)}% (Aldi) in week 52`));
});

test("the share of products matched equals the index file", () => {
  const t = main("tqv/index.html"), s = shops.filter(r => r.vintage >= FIRST);
  const low = s.reduce((a, b) => (a.matchedShare < b.matchedShare ? a : b)), top = Math.max(...s.map(r => r.matchedShare));
  assert.strictEqual(low.retailer + low.vintage, "aldi2026-W49");
  assert.ok(t.includes(`between ${(low.matchedShare * 100).toFixed(1)}% (Aldi in week 49) and ${(top * 100).toFixed(1)}% of a retailer's products`));
});

test("every published row is revision 1, as the statement says", () => {
  assert.ok(rows.every(r => r.revision === 1));
  assert.match(main("tqv/index.html"), /There have been no corrections so far \(every row is revision 1\)/);
});

test("each revision has a dated note, and the version before it is kept as an archived copy", () => {
  const t = read("tqv/index.html"), notes = [...t.matchAll(/<strong>Revision note, (\d+ \w+ \d{4}) \(revision (\d+)\)\.<\/strong>/g)].map(m => Number(m[2]));
  assert.deepStrictEqual(notes, [5, 4, 3]);
  const copies = fs.readdirSync(path.join(ROOT, "tqv/archive")).sort();
  assert.deepStrictEqual(copies, ["2026-12-15", "2026-12-22", "2026-12-22-revision-4"]);
  for (const c of copies) {
    assert.ok(t.includes(`href="/tqv/archive/${c}/"`), c);
    const a = read(`tqv/archive/${c}/index.html`);
    assert.match(a, /<meta name="robots" content="noindex">/, c);
    assert.match(a, /<strong>This is an archived copy\.<\/strong>/, c);
    assert.match(a, /<link rel="canonical" href="https:\/\/data\.yappman\.com\/tqv\/">/, c);
    assert.ok(!read("sitemap.xml").includes(`/tqv/archive/${c}/`), c);
  }
});

test("the licensed files are described as on the licences page", () => {
  for (const f of ["tqv/index.html", "licences/index.html"]) assert.match(main(f), /Sainsbury's week 48 and week 52 are not supplied/, f);
});
