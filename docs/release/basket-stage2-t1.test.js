"use strict";
// Stage 2 full set after tranche 4 (542 items; tranche 1 was the first 155, tranche 2 the next 68 after the name pass of 16 Dec, tranche 3 the next 74, tranche 4 items numbered 298 and up): properties of the committed list and prices file that the daily collector and the page rely on.
// Invented prices only (rows are built from the committed list's own product ids). No network.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");
const pilot = require("./build-basket-pilot.js");
const ROOT = path.resolve(__dirname, "../..");
const list = pilot.loadList(ROOT);
const cells = [];
// the four main shops; Morrisons, once basket-add-shop.js has put it on the list, is counted apart (fifth): it has one Task of its own
const fifth = [];
for (const it of list.items) for (const [shop, c] of Object.entries(it.cells)) (pilot.OPTIONAL.has(shop) ? fifth : cells).push({ it, shop, c });

test("542 items, 1,608 cells at the four main shops, under the read cap, with the per-shop counts after tranche 4", () => {
  assert.strictEqual(list.items.length, 542);
  assert.strictEqual(cells.length, 1608);
  assert.ok(cells.length < pilot.CAP);
  const per = {}; for (const x of cells) per[x.shop] = (per[x.shop] || 0) + 1;
  assert.deepStrictEqual(per, { aldi: 186, asda: 440, sainsburys: 478, tesco: 504 });
});

test("the fifth shop, if it is on the list: its links fit one Task (500), all links together the rule's 2,100 and the read with room for the day before, and every link is a product page of its own", () => {
  assert.ok(fifth.length <= 500 && cells.length + fifth.length <= 2100 && 2100 < pilot.CAP);
  assert.strictEqual(new Set(fifth.map(x => x.c.id)).size, fifth.length);
  for (const x of fifth) { assert.match(x.c.url, new RegExp(`^https://groceries\\.morrisons\\.com/products/[A-Za-z0-9_-]+/${x.c.id}$`)); assert.strictEqual(x.c.ean, undefined); }
});

test("every item has at least two shops; slot ids and item numbers are unique; numbers 0 to 97 are the original items", () => {
  assert.ok(list.items.every(it => Object.keys(it.cells).length >= 2));
  assert.strictEqual(new Set(list.items.map(it => it.id)).size, list.items.length);
  assert.strictEqual(new Set(list.items.map(it => it.n)).size, list.items.length);
  assert.strictEqual(list.items.filter(it => it.n < 98).length, 98);
  assert.deepStrictEqual(list.retired, [163, 301, 543]);        // pancakes (163) fell to one shop in the name pass; 301 (cream of tomato soup) is a near-duplicate of 65; both dropped, no number is reused or shifted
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
  const out = pilot.build(ROOT, rows, null), sp = pilot.splitOut(out, list);
  const legacy = pilot.dump(pilot.legacyView(out, list));               // the single file, frozen to the items numbered up to 297
  assert.ok(legacy.length < 60000, `${legacy.length} bytes`);
  for (const [id, f] of Object.entries(sp.files)) assert.ok(pilot.dump(f).length < pilot.MAX_FILE, id);
  assert.ok(Object.values(sp.files).reduce((n, f) => n + pilot.dump(f).length, pilot.dump(sp.index).length) < pilot.MAX_SET);
  assert.ok(rows.length <= pilot.CAP);
});

test("a day that reads 1,608 rows plus the tail of the day before builds one run and ignores the older rows", () => {
  const mk = (x, at) => ({ retailerProductId: x.c.id, retailer: x.shop, name: x.c.name, price: 1.5, loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: at });
  const rows = cells.slice(0, 150).map(x => mk(x, "2026-12-15T05:50:00.000Z")).concat(cells.map(x => mk(x, "2026-12-16T05:50:00.000Z")));
  assert.strictEqual(rows.length, 1758);
  const out = pilot.build(ROOT, rows, null);
  assert.strictEqual(out.rowsRead, 1608);
  assert.strictEqual(out.ignoredOlder, 150);
});

test("coverage: how many items are priced at two, three and four of the main shops (the page wording says two to four, never 'four shops')", () => {
  const cov = {}; for (const it of list.items) { const k = Object.keys(it.cells).filter(s => pilot.MAIN.includes(s)).length; cov[k] = (cov[k] || 0) + 1; }
  assert.deepStrictEqual(cov, { 2: 106, 3: 348, 4: 88 });
});

test("the first 98 items are the checked ones and the page says so; no sample-check date is set", () => {
  assert.strictEqual(list.sampleCheckedOn, undefined);
  assert.strictEqual(list.checkedItems, 98);
  const page = fs.readFileSync(path.join(ROOT, "basket/prices/index.html"), "utf8");
  assert.match(page, /We chose the original 98 items by hand; the other 444 were picked by a script from product types we named by hand\./);
  if (fifth.length) assert.ok(page.includes(`each matched to a product at two to five of Aldi, Asda, Morrisons, Sainsbury&rsquo;s and Tesco (Aldi 186, Asda 440, Morrisons ${fifth.length}, Sainsbury&rsquo;s 478, Tesco 504)`));
  else assert.match(page, /each matched to a product at two to four of Aldi, Asda, Sainsbury&rsquo;s and Tesco \(Aldi 186, Asda 440, Sainsbury&rsquo;s 478, Tesco 504\)/);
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
  assert.deepStrictEqual(list.retired, [163, 301, 543]);
  assert.ok(!list.items.some(i => i.id === "cream-of-tomato-soup-400g"), "near-duplicate of soup-tomato-400g");
});

test("four Tasks, each at most 500 product URLs (Actor input schema): A the 155 tranche 1 items (500 cells), B items 155 to 297 (396), C items 298 to 468 (500), D items 469 and up (212); no URL in two Tasks", () => {
  const part = (lo, hi) => cells.filter(x => x.it.n >= lo && x.it.n < hi);
  const T = { A: part(0, 155), B: part(155, 298), C: part(298, 469), D: part(469, 1e9) };
  assert.deepStrictEqual(Object.fromEntries(Object.entries(T).map(([k, v]) => [k, v.length])), { A: 500, B: 396, C: 500, D: 212 });
  assert.ok(Object.values(T).every(v => v.length <= 500));
  assert.strictEqual(Object.values(T).reduce((n, v) => n + v.length, 0), cells.length);
  const all = Object.values(T).flat().map(x => x.c.url);
  assert.strictEqual(new Set(all).size, all.length);
  const count = (lo, hi) => list.items.filter(it => it.n >= lo && it.n < hi).length;
  assert.deepStrictEqual([count(0, 155), count(155, 298), count(298, 469), count(469, 1e9)], [155, 142, 170, 75]);
  const per = x => { const o = {}; for (const c of x) o[c.shop] = (o[c.shop] || 0) + 1; return o; };
  assert.deepStrictEqual(per(T.A), { aldi: 101, asda: 125, sainsburys: 132, tesco: 142 });
  assert.deepStrictEqual(per(T.B), { aldi: 71, asda: 90, sainsburys: 113, tesco: 122 });
  assert.deepStrictEqual(per(T.C), { aldi: 8, asda: 162, sainsburys: 164, tesco: 166 });
  assert.deepStrictEqual(per(T.D), { aldi: 6, asda: 63, sainsburys: 69, tesco: 74 });
});
