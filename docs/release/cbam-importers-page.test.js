"use strict";
// /uk-cbam-importers/: the codes, the counts, the plan prices and the limits of the page, and the links to it.
//   node --test docs/release/cbam-importers-page.test.js
// CODES is the table "UK CBAM goods" in the README of the Actor uk-importers-exporters 0.1.24 (commit 021a3be5), which follows GOV.UK's list of
// 16 July 2026. COUNTS is `matched` in the RUN_SUMMARY of our own run of each example Task. When GOV.UK, a price or a count changes, change it here too.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { plainText } = require("./plain-text.js");
const { pictureFor, PICTURES } = require("./page-head.js");
const root = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const FILE = "uk-cbam-importers/index.html";
const mainOf = h => h.slice(h.indexOf("<main"), h.indexOf("</main>"));
const text = h => plainText("<body>" + h + "</body>").replace(/\[[^\]\n]*\]/g, "").replace(/\s+/g, " ");   // the words, without the link addresses

const CODES = {
  "Aluminium": "7601, 7603 to 7614, 7616",
  "Iron and steel: sheet, bars, sections and wire": "7208 to 7217, 7219 to 7223, 7225 to 7229",
  "Iron and steel: pipes, structures, tanks, fixings and other articles": "7301 to 7311, 7318, 7326",
  "Iron and steel: ore, pig iron, ferro-alloys and semi-finished steel": "2601 12, 7201, 7202 in part, 7203, 7205 to 7207, 7218, 7224",
  "Cement": "2507 00 80, 2523 10, 2523 21, 2523 29, 2523 30, 2523 90",
  "Fertiliser": "2808, 2814, 2834 21, 3102, 3105 without 3105 60",
  "Hydrogen": "2804 10",
};
const COUNTS = ["3,891", "1,206", "7,607", "not counted", "196 for these three together"];   // runs 3ioCtNi6NzUHgospD, 4BzawPCGkSVauuo6Z, 0LmhB0SHWPkxZZNR3, KOOLK2YeAG0jdZC90
const TASKS = ["aluminium", "steel-products", "iron-and-steel-articles", "cement-fertiliser-hydrogen"].map(t => `uk-importers-of-cbam-${t}`);
const RUN = 0.005, ROW = { "Free": 0.003, "Starter": 0.0027, "Scale": 0.0024, "Business and above": 0.0018 };

test("the sectors with their codes and the counts of our own runs", () => {
  const table = mainOf(read(FILE)).split('id="sectors"')[1].split("</table>")[0];
  assert.deepStrictEqual(Object.fromEntries([...table.matchAll(/<th scope="row">([^<]+)<\/th><td>([^<]+)<\/td>/g)].map(m => [m[1], m[2]])), CODES);
  assert.deepStrictEqual([...table.matchAll(/<td class="num"[^>]*>([^<]+)<\/td>/g)].map(m => m[1]), COUNTS);
});

test("the price of each plan is the row price times the rows, plus the run fee", () => {
  const table = mainOf(read(FILE)).split('id="cost"')[1].split("</table>")[0];
  const rows = [...table.matchAll(/<th scope="row">([^<]+)<\/th>((?:<td class="num">[^<]+<\/td>)+)/g)].map(m => [m[1], [...m[2].matchAll(/\$([\d.]+)</g)].map(x => Number(x[1]))]);
  assert.deepStrictEqual(rows, Object.entries(ROW).map(([plan, p]) => [plan, [p, ...[20, 1000].map(n => Number((RUN + n * p).toFixed(3)))]]));
});

test("the four example Tasks are linked, each once", () => {
  const got = [...mainOf(read(FILE)).matchAll(/href="https:\/\/apify\.com\/yappman\/uk-importers-exporters\/examples\/([a-z-]+)\?/g)].map(m => m[1]);
  assert.deepStrictEqual(got, TASKS);
});

test("the four facts about the tax each have their GOV.UK page", () => {
  const list = mainOf(read(FILE)).split('id="cbam"')[1].split("</ul>")[0], items = list.split("<li>").slice(1);
  assert.strictEqual(items.length, 4);
  for (const i of items) assert.match(i, /href="https:\/\/www\.gov\.uk\/[a-z0-9/-]+"/);
  const t = text(list);
  for (const re of [/1 January 2027/, /aluminium, cement, fertiliser, hydrogen, and iron and steel/, /£50,000 or more/, /next 30 days/, /previous 12 months/, /1 January 2028/]) assert.match(t, re);
});

test("what the list does not show stands on the page", () => {
  const t = text(mainOf(read(FILE)));
  for (const re of [/No value or quantity/, /No country of origin/, /does not mean that it has to register or pay/, /No sole traders or other people/, /still draft law ?: it is expected to pass after 1 January 2027 and then to apply from that date/, /plans to leave out code 7202 29/, /from before the tax/, /not a register of CBAM importers/,
    /Not affiliated with or endorsed by HMRC/, /not tax advice/, /Open Government Licence v3\.0/]) assert.match(t, re);
  assert.doesNotMatch(t, /\ball (?:UK )?importers\b|complete list|largest|top importers/i);
});

test("no company is named, in the text or in the head", () => {
  const page = read(FILE), t = text(mainOf(page)) + page.slice(0, page.indexOf("</head>"));
  assert.doesNotMatch(t, /\b(?:Ltd|Limited|LLP|PLC|GmbH|Inc)\b/i);
});

test("found by the words people search, and reached from the importers page, the home page, the sitemap and llms.txt", () => {
  const page = read(FILE), title = /<title>([^<]*)<\/title>/.exec(page)[1], desc = /<meta name="description" content="([^"]*)">/.exec(page)[1];
  assert.match(title, /UK CBAM importers list/);
  assert.match(title, /2027/);
  assert.ok(title.length <= 65 && desc.length <= 160, `${title.length} ${desc.length}`);
  for (const f of ["uk-importers-exporters/index.html", "index.html"]) assert.ok(mainOf(read(f)).includes('href="/uk-cbam-importers/"'), f);
  assert.ok(mainOf(page).includes('href="/uk-importers-exporters/"'));
  assert.match(read("sitemap.xml"), /<loc>https:\/\/data\.yappman\.com\/uk-cbam-importers\/<\/loc>/);
  assert.match(read("llms.txt"), /\]\(https:\/\/data\.yappman\.com\/uk-cbam-importers\/\)/);
  assert.strictEqual(pictureFor(FILE), PICTURES.actors);
});
