"use strict";
// Stage 5: the split-basket planner and the aisle-order text.  node --test docs/release/basket-stage5.test.js
const test = require("node:test");
const assert = require("node:assert");
const B = require("../../assets/basket.js");
B.setRemoved([]);

const SH = ["aldi", "asda", "sainsburys", "tesco"], HOST = { aldi: "www.aldi.co.uk", asda: "www.asda.com", sainsburys: "www.sainsburys.co.uk", tesco: "www.tesco.com" };
const cell = (shop, n) => ({ id: shop[0] + n, name: shop + " item " + n, pack: "1kg", url: `https://${HOST[shop]}/p/${n}`, q: "o", sz: 1000, su: "g" });
const mk = n => ({ n, id: "i" + n, g: n % 2 ? "g2" : "g1", name: "Item " + n, kind: "o", cells: Object.fromEntries(SH.map(s => [s, cell(s, n)])) });
const LIST = { schema: 1, retired: [], removedShops: [], shops: SH, groups: [{ id: "g1", name: "First aisle" }, { id: "g2", name: "Second aisle" }], items: [0, 1, 2, 3].map(mk) };
const PRICES = rows => ({ schema: 1, readFrom: "2026-12-16T05:45Z", readTo: "2026-12-16T05:45Z", asOf: Object.fromEntries(SH.map(s => [s, "2026-12-16T05:45Z"])),
  cells: Object.fromEntries(Object.entries(rows).map(([n, o]) => [n, Object.fromEntries(Object.entries(o).map(([s, p]) => [s, { p }]))])) });
const NOW = Date.parse("2026-12-16T09:00Z"), O = () => ({ schemes: {}, includeDiff: false }), ALL = { 0: 1, 1: 1, 2: 1, 3: 1 };

test("the thresholds are named constants: 5 percent, 1 pound, two shops", () => {
  assert.deepStrictEqual(B.SPLIT, { minPercent: 5, minSaving: 100, maxShops: 2 });
});

test("a split is suggested when two shops together come to at least 5% and £1 less than the best single shop, with at most two shops", () => {
  // asda is cheap on items 0 and 1, tesco on 2 and 3; everyone prices everything
  const P = PRICES({ 0: { aldi: 900, asda: 400, sainsburys: 900, tesco: 900 }, 1: { aldi: 900, asda: 400, sainsburys: 900, tesco: 900 }, 2: { aldi: 900, asda: 900, sainsburys: 900, tesco: 300 }, 3: { aldi: 900, asda: 900, sainsburys: 900, tesco: 300 } });
  const plan = B.splitPlan(LIST, P, ALL, O(), NOW);
  assert.strictEqual(plan.kind, "split"); assert.strictEqual(plan.shops.length, 2); assert.deepStrictEqual(plan.shops.slice().sort(), ["asda", "tesco"]);
  assert.strictEqual(plan.total, 1400); assert.strictEqual(plan.base.total, 2400); assert.strictEqual(plan.saving, 1000); assert.strictEqual(plan.percent, 41.7);
  assert.deepStrictEqual(plan.sides.asda.map(x => x.item.n), [0, 1]); assert.deepStrictEqual(plan.sides.tesco.map(x => x.item.n), [2, 3]);
});

test("no split below £1, none below 5%, none when no single shop prices everything, none from a stale shop", () => {
  const near = PRICES({ 0: { asda: 500, tesco: 505 }, 1: { asda: 500, tesco: 505 }, 2: { asda: 500, tesco: 505 }, 3: { asda: 500, tesco: 495 } });
  assert.strictEqual(B.splitPlan(LIST, near, ALL, O(), NOW).why, "small");                      // under £1 and under 5%
  const big = PRICES({ 0: { asda: 10000, tesco: 10300 }, 1: { asda: 10000, tesco: 10300 }, 2: { asda: 10300, tesco: 10000 }, 3: { asda: 10000, tesco: 10000 } });
  const pb = B.splitPlan(LIST, big, ALL, O(), NOW); assert.strictEqual(pb.kind, "none"); assert.strictEqual(pb.why, "small");   // over £1 but about 1.5%
  const none = PRICES({ 0: { asda: 400 }, 1: { tesco: 400 }, 2: { asda: 400 }, 3: { tesco: 400 } });
  assert.strictEqual(B.splitPlan(LIST, none, ALL, O(), NOW).why, "nowhole");
  const P = PRICES({ 0: { asda: 400, tesco: 900 }, 1: { asda: 400, tesco: 900 }, 2: { asda: 900, tesco: 300 }, 3: { asda: 900, tesco: 300 } });
  assert.strictEqual(B.splitPlan(LIST, P, ALL, O(), NOW).kind, "split");
  const stale = Object.assign({}, P, { asOf: Object.assign({}, P.asOf, { tesco: "2026-12-10T05:45Z" }) });
  assert.notStrictEqual(B.splitPlan(LIST, stale, ALL, O(), NOW).kind, "split");                 // tesco is stale: it is not used
});

test("an unpriced item is left out of both sides, and a single-item list never splits", () => {
  const P = PRICES({ 0: { asda: 400, tesco: 900 }, 1: { asda: 400, tesco: 900 }, 2: { asda: 900, tesco: 300 } });          // item 3 has no price anywhere
  const plan = B.splitPlan(LIST, P, ALL, O(), NOW);
  assert.strictEqual(plan.kind, "split"); assert.strictEqual(plan.left, 1); assert.strictEqual(plan.items, 3);
  assert.notStrictEqual(B.splitPlan(LIST, P, { 0: 1 }, O(), NOW).kind, "split");
});

test("the split text is in aisle order with tick boxes, one section per shop, and carries the caveat and no banned word", () => {
  const P = PRICES({ 0: { asda: 400, tesco: 900 }, 1: { asda: 400, tesco: 900 }, 2: { asda: 900, tesco: 300 }, 3: { asda: 900, tesco: 300 } });
  const plan = B.splitPlan(LIST, P, ALL, O(), NOW), t = B.toSplitText(LIST, P, ALL, O(), plan);
  assert.match(t, /^Split shopping list, from Basket check, /);
  assert.match(t, /ASDA: 2 items, £8\.00\n {2}First aisle\n {4}\[ \] 1 x Item 0: asda item 0, 1kg, £4\.00 each\n {8}https:\/\/www\.asda\.com\/p\/0\n {2}Second aisle\n {4}\[ \] 1 x Item 1/);
  assert.match(t, /TESCO: 2 items, £6\.00/);
  assert.match(t, /Together £14.00, £10.00 less than /); assert.match(t, /Delivery, minimum spend and store choice are not included\./);
  assert.doesNotMatch(t, /\bsave|cheapest|bargain|\bdeal\b|\bbest\b/i);
});

test("the page code shows the split only through the planner, uses the constants in its words, and does not add a network call or storage", () => {
  const fs = require("fs"), js = fs.readFileSync(require("path").join(__dirname, "../../assets/basket.js"), "utf8");
  assert.match(js, /renderSplit\(box\);/); assert.match(js, /B\.splitPlan\(data\.list, data\.prices, picks, opts, Date\.now\(\)\)/);
  assert.match(js, /T\.minPercent \+ '% and ' \+ B\.fmt\(T\.minSaving\)/);
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1); assert.strictEqual((js.match(/localStorage/g) || []).length, 4);
});
