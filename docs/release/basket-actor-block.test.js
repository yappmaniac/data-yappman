"use strict";
// The "Prices as data" block on /basket/: a plain, factual pointer to the UK Supermarket & Grocery Prices Actor on the Apify Store.
//   node --test docs/release/basket-actor-block.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const pageBuilder = require("./build-basket-page.js");
const ROOT = path.resolve(__dirname, "../..");
const html = fs.readFileSync(path.join(ROOT, "basket/prices/index.html"), "utf8");
const block = /<section id="bk-data"[\s\S]*?<\/section>/.exec(html);

test("one block, a plain link to the Actor (no query string, no tracking, not marked as sponsored), facts only", () => {
  assert.ok(block, "the block is on the page"); assert.strictEqual(html.split('id="bk-data"').length - 1, 1);
  const links = [...block[0].matchAll(/<a [^>]*href="([^"]*)"[^>]*>/g)];
  // the Actor link, and (when the page lists Tesco, Sainsbury's and Asda) the link to its 10-item basket example Task: both plain
  assert.strictEqual(links.length, 2);
  assert.strictEqual(links[0][1], "https://apify.com/yappman/uk-supermarket-price-scraper");
  assert.strictEqual(links[1][1], "https://apify.com/yappman/uk-supermarket-price-scraper/examples/uk-basket-10-items-three-shops");
  for (const l of links) assert.doesNotMatch(l[0], /sponsored|utm_|fpr=|\?/);
  const t = block[0].replace(/<[^>]*>/g, " ");
  assert.match(t, /reads shelf prices for individual products at .*on demand\. An example Task, .*prices the same ten branded staples at those three shops\. It is charged per event on Apify\./);
  assert.doesNotMatch(t, /permission|permitted|authori[sz]ed|licen[cs]ed|partner|official|best|cheapest|live|real-time|guarantee/i);
});

test("the block is built from the page's own shop list (a removed shop is not named) and the page stays within its size limits", () => {
  const src = fs.readFileSync(path.join(__dirname, "build-basket-page.js"), "utf8");
  assert.match(src, /individual products at \$\{names\} on demand/);
  // raised on 31 December 2026 (from 60,000 and 16,000) for the weekly example list, which shows at most 12 weeks
  assert.ok(Buffer.byteLength(html) < 64000, "page " + Buffer.byteLength(html));
  assert.ok(zlib.gzipSync(html).length < 18000, "page gzip " + zlib.gzipSync(html).length);
  // the size of the committed file: line endings are LF in the repository, so a Windows working copy with CRLF is measured as LF
  const base = Buffer.from(fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8").replace(/\r\n/g, "\n"));
  assert.ok(zlib.gzipSync(base).length < 55000,   // raised on 31 December 2026 (from 30,000) for the shop front and My lists, on 1 January 2027 from 50,000 for one card for each shop and the text for an assistant
    "script gzip " + zlib.gzipSync(base).length);
});
