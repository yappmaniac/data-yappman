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
  const pb = B.splitPlan(LIST, big, ALL, O(), NOW); assert.strictEqual(pb.kind, "none"); assert.strictEqual(pb.why, "small");   // over £1 but only about 0.74%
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
  assert.match(t, /Together £14.00, £10.00 less than /); assert.match(t, /Delivery, minimum spend and store choice are not included, and a split means two trips or two orders\./);
  assert.doesNotMatch(t, /\bsave|cheapest|bargain|\bdeal\b|\bbest\b/i);
});

test("the page code shows the split only through the planner, uses the constants in its words, and does not add a network call or storage", () => {
  const fs = require("fs"), js = fs.readFileSync(require("path").join(__dirname, "../../assets/basket.js"), "utf8");
  assert.match(js, /renderSplit\(box\);/); assert.match(js, /B\.splitPlan\(data\.list, data\.prices, picks, opts, Date\.now\(\)\)/);
  assert.match(js, /T\.minPercent \+ '% and ' \+ B\.fmt\(T\.minSaving\)/);
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1); assert.strictEqual((js.match(/localStorage/g) || []).length, 10);
});

test("when every pair would put everything at one shop the planner says so ('nopair'), and the page words are the reviewed ones", () => {
  const P = PRICES({ 0: { asda: 100, tesco: 900 }, 1: { asda: 100, tesco: 900 }, 2: { asda: 100, tesco: 900 }, 3: { asda: 100, tesco: 900 } });
  const plan = B.splitPlan(LIST, P, ALL, O(), NOW);
  assert.strictEqual(plan.kind, "none"); assert.strictEqual(plan.why, "nopair");
  const fs = require("fs"), js = fs.readFileSync(require("path").join(__dirname, "../../assets/basket.js"), "utf8");
  assert.match(js, /'No split across two shops comes to less than buying everything at one shop\.'/);
  assert.doesNotMatch(js, /No pair of shops prices every item|Buy ' \+ B\.itemsWord/);
  assert.match(js, /'Split: ' \+ B\.itemsWord\(plan\.sides\[a\]\.length\) \+ ' at '/);
  assert.match(js, /without a price that counts today /);
});

test("a cell that read as out of stock is never chosen for a line in a split", () => {
  const P = PRICES({ 0: { asda: 400, tesco: 900 }, 1: { asda: 400, tesco: 900 }, 2: { asda: 900, tesco: 300 }, 3: { asda: 900, tesco: 300 } });
  const ok = B.splitPlan(LIST, P, ALL, O(), NOW); assert.strictEqual(ok.kind, "split"); assert.deepStrictEqual(ok.sides.asda.map(x => x.item.n), [0, 1]);
  P.cells[0].asda.o = 2;                                                    // item 0 read as out of stock at asda
  const plan = B.splitPlan(LIST, P, ALL, O(), NOW);
  for (const side of Object.values(plan.sides || {})) assert.ok(!side.some(x => x.item.n === 0 && x.p.asda !== undefined && plan.sides.asda && plan.sides.asda.includes(x)), "item 0 is not bought at asda");
  assert.ok(!(plan.sides && plan.sides.asda && plan.sides.asda.some(x => x.item.n === 0)));
});

test("member-priced lines carry the Clubcard or Nectar label in the split text, and the split text states the two-trips caveat", () => {
  const P = PRICES({ 0: { asda: 400, tesco: 900 }, 1: { asda: 400, tesco: 900 }, 2: { asda: 900, tesco: 300 }, 3: { asda: 900, tesco: 300 } });
  P.cells[2].tesco.m = 250;                                                 // a Clubcard Price on item 2
  const o = { schemes: { tesco: true, sainsburys: false }, includeDiff: false };
  const plan = B.splitPlan(LIST, P, ALL, o, NOW), t = B.toSplitText(LIST, P, ALL, o, plan);
  assert.strictEqual(plan.kind, "split");
  const x = plan.sides.tesco.find(r => r.item.n === 2); assert.strictEqual(x.p.tesco, 250); assert.strictEqual(x.m.tesco, true);
  assert.match(t, /\[ \] 1 x Item 2: tesco item 2, 1kg, £2\.50 each \(Clubcard Price\)/);
  assert.doesNotMatch(t, /Item 3: [^\n]*\(Clubcard Price\)/);
  assert.match(t, /Delivery, minimum spend and store choice are not included, and a split means two trips or two orders\./);
  const js = require("fs").readFileSync(require("path").join(__dirname, "../../assets/basket.js"), "utf8");
  assert.match(js, /' each' \+ \(x\.m && x\.m\[s\] \? ' \(' \+ B\.SCHEME\[s\] \+ '\)' : ''\)/);       // the on-page list shows it too
});

// ---- edge cases (22 Dec): thresholds are inclusive ("at least"), ties, missing prices, one item, an item sold at one shop only ----
const plan2 = (rows, picks) => B.splitPlan(LIST, PRICES(rows), picks || ALL, O(), NOW);

test("exactly 5% (and over £1) is a split; a hair under 5% is not", () => {
  const at = tesco23 => plan2({ 0: { asda: 1000, tesco: 1500 }, 1: { asda: 1000, tesco: 1500 }, 2: { asda: 1000, tesco: tesco23 }, 3: { asda: 1000, tesco: tesco23 } });
  const p = at(900);                                                                   // base asda 4,000p; split 2,000 + 1,800 = 3,800p: saving 200p = exactly 5%
  assert.strictEqual(p.kind, "split"); assert.strictEqual(p.saving, 200); assert.strictEqual(p.percent, 5);
  const q = at(905);                                                                   // 3,810p: saving 190p = 4.75%
  assert.strictEqual(q.kind, "none"); assert.strictEqual(q.why, "small"); assert.strictEqual(q.saving, 190);
});

test("exactly £1 (and over 5%) is a split; 99p is not", () => {
  const at = tesco23 => plan2({ 0: { asda: 250, tesco: 400 }, 1: { asda: 250, tesco: 400 }, 2: { asda: 250, tesco: tesco23[0] }, 3: { asda: 250, tesco: tesco23[1] } });
  const p = at([200, 200]);                                                            // base 1,000p; split 500 + 400 = 900p: saving exactly 100p = 10%
  assert.strictEqual(p.kind, "split"); assert.strictEqual(p.saving, 100);
  const q = at([200, 201]);                                                            // saving 99p
  assert.strictEqual(q.kind, "none"); assert.strictEqual(q.why, "small"); assert.strictEqual(q.saving, 99);
});

test("exactly 5% and exactly £1 together is a split", () => {
  const p = plan2({ 0: { asda: 500, tesco: 800 }, 1: { asda: 500, tesco: 800 }, 2: { asda: 500, tesco: 450 }, 3: { asda: 500, tesco: 450 } });   // base 2,000p; split 1,000 + 900 = 1,900p
  assert.strictEqual(p.kind, "split"); assert.strictEqual(p.saving, 100); assert.strictEqual(p.percent, 5);
});

test("ties: equal prices at both shops stay with the one-shop base, both sides still get an item, and the result is the same on a second call", () => {
  const rows = { 0: { asda: 400, tesco: 400 }, 1: { asda: 400, tesco: 400 }, 2: { asda: 900, tesco: 300 }, 3: { asda: 300, tesco: 900 } };
  const a = plan2(rows), b = plan2(rows);
  assert.strictEqual(a.kind, "split"); assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(a.sides[a.base.shop].map(x => x.item.n).sort().slice(0, 2), [0, 1]);   // the tied items 0 and 1 are on the base shop's side
  assert.ok(a.sides[a.shops[0]].length >= 1 && a.sides[a.shops[1]].length >= 1);
  const flat = plan2({ 0: { asda: 400, tesco: 400 }, 1: { asda: 400, tesco: 400 } });             // all tied: nothing saved, never a split
  assert.strictEqual(flat.kind, "none");
});

test("a missing price at one shop: that shop cannot be the single-shop base, but can still be one side of a split; with two shops missing prices no pair covers the list", () => {
  const p = plan2({ 0: { asda: 400, tesco: 900, aldi: 450 }, 1: { asda: 400, tesco: 900, aldi: 450 }, 2: { asda: 900, tesco: 300 }, 3: { asda: 900, tesco: 300 } });   // aldi prices only items 0 and 1
  assert.strictEqual(p.kind, "split");
  assert.notStrictEqual(p.base.shop, "aldi");                                          // aldi does not price every item, so it is not the base
  const hole = plan2({ 0: { asda: 400 }, 1: { tesco: 400 }, 2: { aldi: 400 }, 3: { sainsburys: 400 } });   // four different single shops: no one shop prices all, no pair covers all
  assert.strictEqual(hole.kind, "none"); assert.strictEqual(hole.why, "nowhole");
});

test("a one-item list never splits, at any quantity; two items at one shop each need both priced", () => {
  const P = { 0: { asda: 400, tesco: 100 }, 1: { asda: 400, tesco: 400 } };
  assert.notStrictEqual(plan2(P, { 0: 1 }).kind, "split"); assert.notStrictEqual(plan2(P, { 0: 5 }).kind, "split");
  assert.strictEqual(plan2(P, { 0: 1 }).kind, "none");
});

test("an item sold at one shop only goes to that shop's side; a split can still be suggested, and one shop that prices everything is the base", () => {
  const p = plan2({ 0: { asda: 400, tesco: 900 }, 1: { asda: 400, tesco: 900 }, 2: { asda: 400, tesco: 900 }, 3: { tesco: 300 } });   // item 3 is priced at tesco only
  assert.strictEqual(p.kind, "split"); assert.strictEqual(p.base.shop, "tesco"); assert.strictEqual(p.base.total, 3000);
  assert.deepStrictEqual(p.sides.tesco.map(x => x.item.n), [3]); assert.deepStrictEqual(p.sides.asda.map(x => x.item.n).sort(), [0, 1, 2]);
  assert.strictEqual(p.total, 1500);
  const sole = plan2({ 0: { tesco: 300 }, 1: { tesco: 300 } });                         // every item at one shop only: nothing to split
  assert.strictEqual(sole.kind, "none");
});

// ---- out-of-stock cells (review of 22 Dec, M1): the single shop to compare with is the one the comparison table shows; the split never uses an out-of-stock cell ----
const PRICESO = rows => ({ schema: 1, readFrom: "2026-12-16T05:45Z", readTo: "2026-12-16T05:45Z", asOf: Object.fromEntries(SH.map(s => [s, "2026-12-16T05:45Z"])),
  cells: Object.fromEntries(Object.entries(rows).map(([n, o]) => [n, Object.fromEntries(Object.entries(o).map(([s, v]) => [s, Array.isArray(v) ? { p: v[0], o: v[1] } : { p: v }]))])) });
const LIST2 = Object.assign({}, LIST, { items: [0, 1].map(mk) });

test("the review's example: Asda's out-of-stock £10.00 still counts in the single-shop total the page shows (£20.00), so the saving is £1.00, not £8.00", () => {
  const P = PRICESO({ 0: { asda: [1000, 2], tesco: 1400, aldi: 900 }, 1: { asda: 1000, tesco: 1300 } }), picks = { 0: 1, 1: 1 };
  const r = B.compute(LIST2, P, picks, O(), NOW); assert.strictEqual(r.per.asda.total, 2000); assert.strictEqual(r.per.tesco.total, 2700);
  const plan = B.splitPlan(LIST2, P, picks, O(), NOW);
  assert.strictEqual(plan.kind, "split"); assert.strictEqual(plan.base.shop, "asda"); assert.strictEqual(plan.base.total, 2000); assert.strictEqual(plan.base.oos, 1);
  assert.strictEqual(plan.total, 1900); assert.strictEqual(plan.saving, 100);
  assert.deepStrictEqual(plan.shops.slice().sort(), ["aldi", "asda"]);
  assert.deepStrictEqual(plan.sides.asda.map(x => x.item.n), [1]);                           // item 0 goes to Aldi, never to Asda's out-of-stock cell
  assert.deepStrictEqual(plan.sides.aldi.map(x => x.item.n), [0]);
  const t = B.toSplitText(LIST2, P, picks, O(), plan);
  assert.match(t, /£1\.00 less than Asda for all 2 items \(£20\.00\)\. 1 item is shown out of stock at Asda today and counted at its shelf price\./);
});

test("when a shop prices every item only by counting an out-of-stock cell, the planner does not say that no shop prices every item", () => {
  const P = PRICESO({ 0: { asda: [1000, 2] }, 1: { asda: 1000, tesco: 500 } }), picks = { 0: 1, 1: 1 };
  assert.strictEqual(B.compute(LIST2, P, picks, O(), NOW).per.asda.complete, true);
  assert.notStrictEqual(B.splitPlan(LIST2, P, picks, O(), NOW).why, "nowhole");
});

test("the saving is never more than the gap to the cheapest whole-list total the page shows, and no side uses an out-of-stock cell (1,000 invented lists)", () => {
  let seed = 12345; const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  let splits = 0, withOos = 0;
  for (let k = 0; k < 1000; k++) {
    const rows = {}; for (let n = 0; n < 4; n++) { rows[n] = {}; for (const s of SH) if (rnd(5)) rows[n][s] = [200 + rnd(1800), rnd(4) === 0 ? 2 : 1]; }
    const P = PRICESO(rows), r = B.compute(LIST, P, ALL, O(), NOW), plan = B.splitPlan(LIST, P, ALL, O(), NOW);
    const whole = SH.filter(s => r.per[s].complete); if (!whole.length || plan.kind !== "split") continue;
    splits++;
    const cheapest = Math.min(...whole.map(s => r.per[s].total)), comparable = plan.items === 4;
    if (comparable) assert.ok(plan.saving <= cheapest - plan.total, `saving ${plan.saving} against a page gap of ${cheapest - plan.total}`);
    for (const s of plan.shops) for (const x of plan.sides[s]) { assert.notStrictEqual(rows[x.item.n][s][1], 2, "split used an out-of-stock cell"); if (rows[x.item.n][s][1] === 2) withOos++; }
  }
  assert.ok(splits > 30, "enough splits were exercised: " + splits); assert.strictEqual(withOos, 0);
});
