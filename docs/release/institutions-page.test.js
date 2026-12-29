"use strict";
// /institutions/: the page for public bodies, universities, charities and consultancies. Its table must agree with the public fingerprint
// list, its prices with the licences page, and its limits must stay on it. It collects nothing.   node --test docs/release/institutions-page.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { plainText, PRICES } = require("./plain-text.js");
const root = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const FILE = "institutions/index.html";
const mainOf = h => h.slice(h.indexOf("<main"), h.indexOf("</main>"));
const text = h => plainText("<body>" + h + "</body>");

test("one address, a sitemap entry, a canonical link and a line in llms.txt", () => {
  const page = read(FILE), main = mainOf(page);
  assert.deepStrictEqual([...new Set([...main.matchAll(/mailto:([^"?]+)/g)].map(m => m[1]))], ["info@yappman.com"]);
  assert.match(page, /<link rel="canonical" href="https:\/\/data\.yappman\.com\/institutions\/">/);
  assert.match(read("sitemap.xml"), /<loc>https:\/\/data\.yappman\.com\/institutions\/<\/loc>/);
  assert.match(read("llms.txt"), /\]\(https:\/\/data\.yappman\.com\/institutions\/\)/);
});

test("the page collects nothing: no form, no analytics, no script in its text, no script from another site, no tracked link", () => {
  const page = read(FILE), main = mainOf(page);
  assert.doesNotMatch(page, /<form|<input|<textarea|<iframe|umami/i);
  assert.doesNotMatch(main, /<script|<img|\son[a-z]+=|utm_|fpr=|apify\.com/i);
  assert.deepStrictEqual([...page.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]), ["/assets/site.js"]);
});

test("the coverage table is that of the public fingerprint list, week by week, without a gap", () => {
  const list = new Map(read("data/weekly-file-fingerprints.csv").trim().split("\n").slice(1).map(l => l.split(",")).map(c => [`${c[0]}|${c[1]}`, c]));
  const rows = [...mainOf(read(FILE)).matchAll(/<tr><th scope="row">Week (\d+), \d+ [A-Z][a-z]+<\/th>((?:<td class="num">[^<]*<\/td>){3})<\/tr>/g)];
  assert.deepStrictEqual(rows.map(r => r[1]), ["47", "48", "49", "50", "51", "52"]);
  let files = 0, sum = 0;
  for (const [, week, cells] of rows) {
    const shown = [...cells.matchAll(/>([^<]*)<\/td>/g)].map(m => m[1]);
    ["sainsburys", "asda", "aldi"].forEach((shop, i) => {
      const line = list.get(`2026-W${week}|${shop}`);
      assert.ok(line, `${week} ${shop}`);
      assert.strictEqual(shown[i], line[3] === "not-supplied" ? "not supplied" : Number(line[4]).toLocaleString("en-GB"), `${week} ${shop}`);
      if (line[3] === "listed") { files++; sum += Number(line[4]); }
    });
  }
  assert.ok(text(mainOf(read(FILE))).includes(`${files} files and ${sum.toLocaleString("en-GB")} rows`));
});

test("the only prices are the pilot and the annual licence, in the words of the licences page", () => {
  const t = text(mainOf(read(FILE)));
  assert.deepStrictEqual(t.match(/[£$]\d[\d,.]*\d/g), [PRICES.pilot, PRICES.licence]);
  assert.match(t, /£600, plus VAT where it applies/);
  assert.match(t, /From £6,000 a year, indicative, excluding VAT, confirmed in a written quote/);
  assert.match(t, /credited against the annual licence fee if you take an annual licence for the same series within 30 days of the pilot ending/);
});

test("free things come before the priced ones, and the limits are stated", () => {
  const t = text(mainOf(read(FILE)));
  assert.ok(t.indexOf("Free now") > 0 && t.indexOf("Free now") < t.indexOf("£600"));
  for (const re of [/week 47 of 2026 \(the collection of 22 November 2026\)/, /Tesco is not in the weekly files/, /Not a consumer price index/, /Not what shoppers paid/,
    /no permission from any retailer and claim none/, /terms restrict automated or commercial use/, /We give no warranty of rights/, /does not show that a price was right, or when it was read/]) assert.match(t, re);
});

test("the ONS change is stated neutrally, with its source and the day it was read", () => {
  const main = mainOf(read(FILE)), t = text(main);
  assert.ok(main.includes('href="https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/consumerpriceindicescpiandretailpricesindexrpiitemindicesandpricequotes"'));
  assert.match(t, /COICOP divisions 1 and 2/);
  assert.match(t, /read on 29 December 2026/);
  assert.match(t, /do not replace/);
  assert.match(t, /ONS says that from March 2026 its price quote data leave out/);   // what ONS says, not a finding of ours
  assert.doesNotMatch(t, /no longer releases|combined there/);
});

test("the correction line stands here as long as the index page carries its own, and leads to the notice", () => {
  const line = 'A correction to weeks 46 to 52 of 2026 is announced (<a href="/notices/#uk-index-correction">notice</a>).';
  assert.strictEqual(mainOf(read(FILE)).includes(line), read("shelf-price-index/index.html").includes('id="correction-line"'));
});

test("the row count of a file is that of the index: matched plus entered in the revision 1 rows", () => {
  assert.match(text(mainOf(read(FILE))), /matched plus entered in the revision 1 rows of the index file/);
  const rows = read("data/uk-shelf-price-index.csv").trim().split("\n").map(l => l.split(",")), at = n => rows[0].indexOf(n);
  const count = new Map(rows.slice(1).filter(r => r[at("recordType")] === "retailer" && r[at("revision")] === "1").map(r => [`${r[at("vintage")]}|${r[at("retailer")]}`, Number(r[at("matched")]) + Number(r[at("entered")])]));
  const listed = read("data/weekly-file-fingerprints.csv").trim().split("\n").slice(1).map(l => l.split(",")).filter(c => c[2] === "1" && c[3] === "listed");
  assert.ok(listed.length >= 16);
  for (const c of listed) assert.strictEqual(count.get(`${c[0]}|${c[1]}`), Number(c[4]), `${c[0]} ${c[1]}`);
});

test("no customer is claimed, nobody is named, and no other data set is offered", () => {
  const t = text(mainOf(read(FILE))).replace(/\[[^\]\n]*\]/g, "");   // the words, without the link addresses
  assert.doesNotMatch(t, /our (?:customers|clients)|used by|trusted by|Russell|Datarade|Gumroad/i);
  assert.doesNotMatch(t, /contracts|company accounts|energy|Australia|hotel|property|importers|fuel/i);
});

test("three pages lead here", () => {
  for (const f of ["licences/index.html", "contact/index.html", "shelf-price-index/index.html"]) assert.ok(mainOf(read(f)).includes('href="/institutions/"'), f);
});
