"use strict";
// Stage 2 smallest safe first tranche (160 items): properties of the committed list and prices file that the daily collector and the page rely on.
// Invented prices only (rows are built from the committed list's own product ids). No network.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");
const pilot = require("./build-basket-pilot.js");
const ROOT = path.resolve(__dirname, "../..");
const list = pilot.loadList(ROOT);
const cells = [];
for (const it of list.items) for (const [shop, c] of Object.entries(it.cells)) cells.push({ it, shop, c });

test("160 items, 512 cells, under the read cap, with the per-shop counts the install pack gives", () => {
  assert.strictEqual(list.items.length, 160);
  assert.strictEqual(cells.length, 512);
  assert.ok(cells.length < pilot.CAP);
  const per = {}; for (const x of cells) per[x.shop] = (per[x.shop] || 0) + 1;
  assert.deepStrictEqual(per, { aldi: 104, asda: 127, sainsburys: 136, tesco: 145 });
});

test("every item has at least two shops; slot ids and item numbers are unique; numbers 0 to 97 are the original items", () => {
  assert.ok(list.items.every(it => Object.keys(it.cells).length >= 2));
  assert.strictEqual(new Set(list.items.map(it => it.id)).size, list.items.length);
  assert.strictEqual(new Set(list.items.map(it => it.n)).size, list.items.length);
  assert.strictEqual(list.items.filter(it => it.n < 98).length, 98);
  assert.deepStrictEqual(list.retired, []);
});

test("no product appears twice: unique (shop, product id) and unique URL, and each URL belongs to its shop", () => {
  assert.strictEqual(new Set(cells.map(x => `${x.shop}|${x.c.id}`)).size, cells.length);
  assert.strictEqual(new Set(cells.map(x => x.c.url)).size, cells.length);
  const host = { tesco: "www.tesco.com", sainsburys: "www.sainsburys.co.uk", asda: "www.asda.com", aldi: "www.aldi.co.uk" };
  for (const x of cells) assert.strictEqual(new URL(x.c.url).host, host[x.shop], `${x.it.id}/${x.shop}`);
  for (const x of cells) assert.ok(x.c.url.startsWith("https://"), x.it.id);
});

test("a fully priced day with every offer flag stays under the collector's 60,000 byte file limit ()", () => {
  const rows = cells.map(x => ({ retailerProductId: x.c.id, retailer: x.shop, name: x.c.name, price: 12.34, loyaltyPrice: x.shop === "tesco" || x.shop === "sainsburys" ? 10.5 : null,
    wasPrice: 15, promotionText: "offer", inStock: true, scrapedAt: "2026-12-16T05:50:00.000Z" }));
  const text = pilot.dump(pilot.build(ROOT, rows, null));
  assert.ok(text.length < 60000, `${text.length} bytes`);
  assert.ok(text.length < 60000);
  assert.ok(rows.length <= pilot.CAP);
});

test("a day that reads 512 rows plus the tail of the day before builds one run and ignores the older rows", () => {
  const mk = (x, at) => ({ retailerProductId: x.c.id, retailer: x.shop, name: x.c.name, price: 1.5, loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: at });
  const rows = cells.slice(0, 150).map(x => mk(x, "2026-12-15T05:50:00.000Z")).concat(cells.map(x => mk(x, "2026-12-16T05:50:00.000Z")));
  assert.strictEqual(rows.length, 662);
  const out = pilot.build(ROOT, rows, null);
  assert.strictEqual(out.rowsRead, 512);
  assert.strictEqual(out.ignoredOlder, 150);
});

test("coverage: how many items are priced at two, three and four shops (the page wording says two to four, never 'four shops')", () => {
  const cov = {}; for (const it of list.items) { const k = Object.keys(it.cells).length; cov[k] = (cov[k] || 0) + 1; }
  assert.deepStrictEqual(cov, { 2: 24, 3: 80, 4: 56 });
});

test("the first 98 items are the checked ones and the page says so; no sample-check date is set", () => {
  assert.strictEqual(list.sampleCheckedOn, undefined);
  assert.strictEqual(list.checkedItems, 98);
  const page = fs.readFileSync(path.join(ROOT, "basket/index.html"), "utf8");
  assert.match(page, /We chose the first 98 items by hand; the other 62 were picked from common products by a script\./);
  assert.match(page, /each priced at two to four of Aldi, Asda, Sainsbury&rsquo;s and Tesco \(Aldi 104, Asda 127, Sainsbury&rsquo;s 136, Tesco 145\)/);
  assert.doesNotMatch(page, /A person checked every match/);
});

test("the committed prices file agrees with the list (a bridge or a collector file)", () => {
  assert.deepStrictEqual(pilot.check(ROOT), []);
  assert.ok(fs.statSync(path.join(ROOT, pilot.OUT)).size < 60000);
});
