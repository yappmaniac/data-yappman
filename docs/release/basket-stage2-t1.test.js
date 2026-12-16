"use strict";
// Stage 2 full set after tranche 2 (297 items after tranche 3 of 16 Dec; tranche 1 was the first 155, tranche 2 the next 68 after the name pass of 16 Dec): properties of the committed list and prices file that the daily collector and the page rely on.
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

test("297 items, 896 cells, under the read cap, with the per-shop counts after tranche 3", () => {
  assert.strictEqual(list.items.length, 297);
  assert.strictEqual(cells.length, 896);
  assert.ok(cells.length < pilot.CAP);
  const per = {}; for (const x of cells) per[x.shop] = (per[x.shop] || 0) + 1;
  assert.deepStrictEqual(per, { aldi: 172, asda: 215, sainsburys: 245, tesco: 264 });
});

test("every item has at least two shops; slot ids and item numbers are unique; numbers 0 to 97 are the original items", () => {
  assert.ok(list.items.every(it => Object.keys(it.cells).length >= 2));
  assert.strictEqual(new Set(list.items.map(it => it.id)).size, list.items.length);
  assert.strictEqual(new Set(list.items.map(it => it.n)).size, list.items.length);
  assert.strictEqual(list.items.filter(it => it.n < 98).length, 98);
  assert.deepStrictEqual(list.retired, [163]);        // pancakes (163) fell to one shop in the name pass and was dropped; no number is reused or shifted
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

test("a day that reads 896 rows plus the tail of the day before builds one run and ignores the older rows", () => {
  const mk = (x, at) => ({ retailerProductId: x.c.id, retailer: x.shop, name: x.c.name, price: 1.5, loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: at });
  const rows = cells.slice(0, 150).map(x => mk(x, "2026-12-15T05:50:00.000Z")).concat(cells.map(x => mk(x, "2026-12-16T05:50:00.000Z")));
  assert.strictEqual(rows.length, 1046);
  const out = pilot.build(ROOT, rows, null);
  assert.strictEqual(out.rowsRead, 896);
  assert.strictEqual(out.ignoredOlder, 150);
});

test("coverage: how many items are priced at two, three and four shops (the page wording says two to four, never 'four shops')", () => {
  const cov = {}; for (const it of list.items) { const k = Object.keys(it.cells).length; cov[k] = (cov[k] || 0) + 1; }
  assert.deepStrictEqual(cov, { 2: 79, 3: 134, 4: 84 });
});

test("the first 98 items are the checked ones and the page says so; no sample-check date is set", () => {
  assert.strictEqual(list.sampleCheckedOn, undefined);
  assert.strictEqual(list.checkedItems, 98);
  const page = fs.readFileSync(path.join(ROOT, "basket/index.html"), "utf8");
  assert.match(page, /We chose the original 98 items by hand; the other 199 were picked by a script from product types we named by hand\./);
  assert.match(page, /each matched to a product at two to four of Aldi, Asda, Sainsbury&rsquo;s and Tesco \(Aldi 172, Asda 215, Sainsbury&rsquo;s 245, Tesco 264\)/);
  assert.doesNotMatch(page, /A person checked every match/);
});

test("the committed prices file agrees with the list (a bridge or a collector file)", () => {
  assert.deepStrictEqual(pilot.check(ROOT), []);
  assert.ok(fs.statSync(path.join(ROOT, pilot.OUT)).size < 60000);
});

test("the size-differs cells (Bramley sauce 270 g vs 280 g) show the 'differs' notice and stay out of totals unless the box is ticked", () => {
  const B = require("../../assets/basket.js");
  const rows = cells.map(x => ({ retailerProductId: x.c.id, retailer: x.shop, name: x.c.name, price: 1.5, loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: "2026-12-16T05:50:00.000Z" }));
  const prices = pilot.build(ROOT, rows, null), now = Date.parse("2026-12-16T09:00:00Z");
  for (const [id, shop, here] of [["bramley-apple-sauce-270g", "asda", "280g"]]) {
    const it = list.items.find(i => i.id === id);
    assert.strictEqual(it.cells[shop].q, "d", id);
    const off = B.compute(list, prices, { [it.n]: 1 }, { schemes: {}, includeDiff: false }, now).per[shop];
    assert.strictEqual(off.priced, 0, id);
    assert.match(off.missing[0].why, new RegExp(`Pack size differs \\(${here} here; the item is `), id);
    assert.match(off.missing[0].why, /left out of totals/, id);
    const on = B.compute(list, prices, { [it.n]: 1 }, { schemes: {}, includeDiff: true }, now).per[shop];
    assert.strictEqual(on.priced, 1, id);
  }
});

test("each item sits in a group that fits it: carrots in water are fruit and vegetables, not drinks", () => {
  const g = id => list.items.find(i => i.id === id).g;
  assert.strictEqual(g("sliced-carrots-in-water-300g"), "fruit-veg");
  assert.deepStrictEqual(list.retired, [163]);
  assert.ok(!list.items.some(i => i.id === "cream-of-tomato-soup-400g"), "near-duplicate of soup-tomato-400g");
});

test("two Tasks, each at most 500 product URLs (Actor input schema): Task A is the 155 tranche 1 items (500 cells), Task B the 142 later items (396 cells), no URL in both", () => {
  const a = cells.filter(x => x.it.n < 155), b = cells.filter(x => x.it.n >= 155);
  assert.strictEqual(a.length, 500);
  assert.strictEqual(b.length, 396);
  assert.ok(a.length <= 500 && b.length <= 500);
  assert.strictEqual(a.length + b.length, cells.length);
  const ua = new Set(a.map(x => x.c.url));
  assert.ok(b.every(x => !ua.has(x.c.url)));
  assert.strictEqual(list.items.filter(it => it.n >= 155).length, 142);
  const per = x => { const o = {}; for (const c of x) o[c.shop] = (o[c.shop] || 0) + 1; return o; };
  assert.deepStrictEqual(per(a), { aldi: 101, asda: 125, sainsburys: 132, tesco: 142 });
  assert.deepStrictEqual(per(b), { aldi: 71, asda: 90, sainsburys: 113, tesco: 122 });
});

test("the four two-shop items dropped from tranche 1 on 16 Dec are back as tranche 2 items (numbers 155 or more)", () => {
  for (const id of ["pepper-black-ground-50g", "yogurt-natural-1000g", "beef-burgers-quarter-pounders-4", "cherry-tomatoes-330g"]) {
    const it = list.items.find(i => i.id === id);
    assert.ok(it && it.n >= 155, id);
  }
});
