"use strict";
// Morrisons as an optional shop: a bad, late or missing read of it never refuses the file or changes a price of the four main shops. node --test docs/release/basket-optional-shop.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const pilot = require("./build-basket-pilot.js");
const ROOT = path.resolve(__dirname, "../..");
const LIVE = JSON.parse(fs.readFileSync(path.join(ROOT, pilot.LIST), "utf8"));
const clone = o => JSON.parse(JSON.stringify(o));
const M = "morrisons";
// the four-shop list, and the same list with an invented Morrisons product at three items of four
const FOUR = clone(LIVE); FOUR.shops = pilot.MAIN; for (const it of FOUR.items) delete it.cells[M];
const FIVE = clone(FOUR); FIVE.shops = pilot.SHOPS; for (const it of FIVE.items) if (it.n % 4) it.cells[M] = { id: String(900000 + it.n), name: `Morrisons thing ${it.n}`, pack: "1", url: `https://groceries.morrisons.com/products/thing/${900000 + it.n}`, q: it.kind };
const price = (it, day) => (100 + ((it.n * 37 + day * 113) % 7000)) / 100;
const at = (day, hm) => `2027-01-${String(day).padStart(2, "0")}T${hm}:00.000Z`;
const rows = (list, day, shops, hm = "05:50") => list.items.flatMap(it => Object.entries(it.cells).filter(([s]) => shops.includes(s)).map(([s, c]) => ({ retailerProductId: c.id, retailer: s, name: c.name, price: price(it, day), loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: at(day, hm) })));
const main = (day, hm) => rows(FIVE, day, pilot.MAIN, hm), morr = (day, hm = "04:40") => rows(FIVE, day, [M], hm);
const build = (r, prev = null, list = FIVE) => pilot.build(ROOT, clone(r), prev, list);
const without = o => { const c = clone(o); for (const x of Object.values(c.cells)) delete x[M]; for (const k of ["asOf", "ids", "lastWeek"]) if (c[k]) delete c[k][M]; return c; };
const states = out => { const n = {}; for (const c of Object.values(out.cells)) if (c[M]) { const k = c[M].s || "priced"; n[k] = (n[k] || 0) + 1; } return n; };
const COUNT = FIVE.items.filter(i => i.cells[M]).length;
const root = list => { const t = fs.mkdtempSync(path.join(os.tmpdir(), "bk-opt-")); fs.mkdirSync(path.join(t, "data/basket-pilot"), { recursive: true }); fs.writeFileSync(path.join(t, pilot.LIST), JSON.stringify(list)); return t; };

test("a good day: Morrisons, read before the others, is priced with its own read time, and the window of the read includes it", () => {
  const out = build([...morr(5), ...main(5)]);
  assert.deepStrictEqual(states(out), { priced: COUNT });
  assert.strictEqual(out.asOf[M], "2027-01-05T04:40Z"); assert.strictEqual(out.readFrom, "2027-01-05T04:40Z"); assert.strictEqual(out.readTo, "2027-01-05T05:50Z");
  assert.strictEqual(out.rowsRead, COUNT + main(5).length);
  assert.deepStrictEqual(pilot.checkData(out, FIVE, "x"), []);
});

test("no Morrisons row, or one that cannot be used: every Morrisons cell says 'not read', it has no read time, and the four other shops are byte for byte the same", () => {
  const want = build(main(5)), cases = {
    none: [], "another day": morr(4), "more than three hours before": morr(5, "02:30"), "more than three hours after": morr(5, "09:30"),
    "a price of 0": morr(5).map((r, i) => i === 7 ? { ...r, price: 0 } : r), "a price as text": morr(5).map((r, i) => i ? r : { ...r, price: "2.50" }),
    "a card price over 1000": morr(5).map((r, i) => i ? r : { ...r, loyaltyPrice: 5000 }), "no product id": morr(5).map((r, i) => i ? r : { ...r, retailerProductId: null }),
    "no time": morr(5).map((r, i) => i ? r : { ...r, scrapedAt: null }), "a time that is not one": morr(5).map((r, i) => i ? r : { ...r, scrapedAt: "soon" }),
    "500 products that are not on the list": morr(5).slice(0, 500).map((r, i) => ({ ...r, retailerProductId: "x" + i })),
  };
  assert.deepStrictEqual(states(want), { x: COUNT }); assert.strictEqual(want.asOf[M], undefined);
  assert.deepStrictEqual(pilot.checkData(want, FIVE, "x"), []);
  for (const [name, m] of Object.entries(cases)) {
    const out = build([...m, ...main(5)]);
    assert.deepStrictEqual(states(out), { x: COUNT }, name);
    out.ignoredOlder = want.ignoredOlder; assert.strictEqual(JSON.stringify(out), JSON.stringify(want), name);
  }
});

test("a part-read Morrisons (stopped after some products) gives prices for those and 'not read' for the rest; the main shops do not change", () => {
  const out = build([...morr(5).slice(0, 100), ...main(5)]);
  assert.deepStrictEqual(states(out), { priced: 100, x: COUNT - 100 });
  assert.deepStrictEqual(without(out).cells, without(build(main(5))).cells);
});

test("a renamed product is held, one without a price says so, and the newest of two reads counts", () => {
  const m = morr(5); m[0].name = "Something else"; m[1].price = null; const again = { ...m[2], price: 9.99, scrapedAt: at(5, "04:41") };
  const out = build([...m, again, ...main(5)]), n = FIVE.items.filter(i => i.cells[M]).map(i => i.n);
  assert.deepStrictEqual(states(out), { priced: COUNT - 2, h: 1, n: 1 }); assert.strictEqual(out.cells[n[2]][M].p, 999);
});

test("a More Card price is never published: Morrisons has no card price in the file, and an offer is only flagged", () => {
  const m = morr(5); m[0].loyaltyPrice = 0.5; m[1].promotionText = "2 for 3 pounds";
  const out = build([...m, ...main(5)]), n = FIVE.items.filter(i => i.cells[M]).map(i => i.n);
  assert.strictEqual(out.cells[n[0]][M].m, undefined); assert.strictEqual(out.cells[n[1]][M].f, 1);
});

test("Morrisons can not stand in for a main shop: three of the four must still have rows, and the main shops' own rules refuse as before", () => {
  assert.throws(() => build([...morr(5), ...rows(FIVE, 5, ["asda", "tesco"])]), /only 2 shops have rows/);
  assert.throws(() => build(morr(5)), /no row of the main shops/);
  const bad = main(5); bad[3].price = -1; assert.throws(() => build([...morr(5), ...bad]), /outside 0 to 1000/);
  const strange = main(5).slice(0, 200).map((r, i) => ({ ...r, retailerProductId: "zz" + i })); assert.throws(() => build([...morr(5).slice(0, 40), ...main(5), ...strange.slice(0, 150)]), /are not in the pinned list/);
  assert.throws(() => build([...main(5), { ...main(5)[0], retailer: "lidl" }]), /no valid retailer/);
});

test("Morrisons read today and the main shops only yesterday: nothing is built (their read has not landed), so a cut window never replaces yesterday's file", () => {
  assert.throws(() => build([...main(4), ...morr(5)]), /the main shops have no read yet for the newest day/);
});

test("with a list that has no Morrisons product its rows change nothing at all, not even a read time", () => {
  const plain = build(rows(FOUR, 5, pilot.MAIN), null, FOUR), out = build([...morr(5), ...rows(FOUR, 5, pilot.MAIN)], null, FOUR);
  out.ignoredOlder = plain.ignoredOlder; assert.strictEqual(JSON.stringify(out), JSON.stringify(plain));
  assert.ok(!JSON.stringify(plain).includes(M));
});

test("no barcode can stand at Morrisons", () => {
  const l = clone(FIVE), t = root(l); assert.ok(pilot.loadList.length === 1);
  l.items.find(i => i.cells[M]).cells[M].ean = ["5000181024043"]; fs.writeFileSync(path.join(t, pilot.LIST), JSON.stringify(l));
  assert.throws(() => pilot.loadList(t), /bad ean/);
});

test("nine days, two of them without Morrisons: the history has gaps at Morrisons only, the four-shop history equals a run that never had Morrisons, and every size limit holds", () => {
  const t = root(FIVE), list = pilot.loadList(t); let prev = null, alone = null, one;
  fs.writeFileSync(path.join(t, pilot.OUT), "{}");
  for (let d = 1; d <= 9; d++) {
    const out = build([...(d === 4 || d === 7 ? [] : morr(d)), ...main(d)], prev); pilot.writeSplit(t, out, list); prev = pilot.readSplit(t);
    assert.deepStrictEqual(pilot.check(t), [], "day " + d);
    alone = build(rows(FOUR, d, pilot.MAIN), alone, FOUR);
  }
  one = FIVE.items.find(i => i.cells[M]).n;
  assert.strictEqual(prev.hd.length, 8); assert.deepStrictEqual(prev.cells[one][M].h.map(v => v > 0), [true, false, true, true, false, true, true, true]);
  assert.deepStrictEqual(without(prev).cells, alone.cells); assert.deepStrictEqual(without(prev).lastWeek, alone.lastWeek);
  const dir = path.join(t, pilot.OUT_DIR), size = Object.fromEntries(fs.readdirSync(dir).map(f => [f, fs.statSync(path.join(dir, f)).size])), total = Object.values(size).reduce((a, b) => a + b, 0);
  console.log(`# five shops, ${Object.values(prev.cells).reduce((n, o) => n + Object.keys(o).length, 0)} cells, 8 days: ${total} bytes, largest ${Math.max(...Object.values(size))}, index ${size["index.json"]}, single file ${fs.statSync(path.join(t, pilot.OUT)).size}`);
  assert.ok(total < pilot.MAX_SET && size["index.json"] < pilot.MAX_INDEX && Math.max(...Object.values(size)) < pilot.MAX_FILE);
  const single = fs.readFileSync(path.join(t, pilot.OUT), "utf8"); assert.ok(!single.includes(M), "the old single file stays at four shops"); assert.ok(JSON.parse(single).cells[0].tesco);
});
