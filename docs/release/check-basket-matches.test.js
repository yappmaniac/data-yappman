"use strict";
// The basket match check (docs/release/check-basket-matches.js): the committed list passes with its reviewed exceptions, every error of 22 December 2026 is caught when put back,
// an exception that matches nothing fails, and the check is quick.   node --test docs/release/check-basket-matches.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const M = require("./check-basket-matches.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
const LIST = read(M.LIST), EX = M.validateExceptions(read(M.EXC));
const clone = () => JSON.parse(JSON.stringify(LIST));
const item = (l, n) => l.items.find(i => i.n === n);
const rules = (l, prices) => M.check(l, prices).fails.map(f => `${f.rule}:${f.n}${f.shop ? ":" + f.shop : ""}`);
const has = (l, tag, prices) => assert.ok(rules(l, prices).includes(tag), `expected ${tag}, got ${rules(l, prices).join(", ")}`);

test("the committed list passes: no failure, no stale exception, and every accepted exception has a reason", () => {
  const t0 = Date.now(), r = M.apply(M.check(LIST), EX);
  assert.deepStrictEqual(r.fails, []);
  assert.deepStrictEqual(r.stale, []);
  assert.ok(r.accepted.length === EX.length && r.accepted.every(a => a.reason.length >= 12));
  assert.ok(Date.now() - t0 < 5000, "well under a minute (offline, one pass)");
  assert.ok(Object.values(r.unchecked).every(Number.isInteger));
});

test("the run helper and the exceptions file agree with the committed files", () => {
  const r = M.run(ROOT, false);
  assert.strictEqual(r.fails.length, 0); assert.strictEqual(r.stale.length, 0);
});

test("exceptions need a rule, an item number and a real reason", () => {
  assert.throws(() => M.validateExceptions([{ rule: "size-name", n: 1, reason: "short" }]));
  assert.throws(() => M.validateExceptions([{ rule: "size-name", reason: "a long enough reason here" }]));
  assert.throws(() => M.validateExceptions({}));
  assert.doesNotThrow(() => M.validateExceptions([{ rule: "size-name", n: 1, reason: "a long enough reason here" }]));
});

test("an exception that matches no failure is reported as stale, so the list cannot grow quietly", () => {
  const r = M.apply(M.check(LIST), EX.concat([{ rule: "size-name", n: 78, reason: "no longer true: the name is fixed" }]));
  assert.strictEqual(r.stale.length, 1); assert.strictEqual(r.stale[0].n, 78);
});

test("replay of the 22 December errors: item 78 (name 500 ml, cells 320 ml) is caught", () => {
  const l = clone(); item(l, 78).name = "Washing-up liquid, 500 ml"; has(l, "size-name:78");
});
test("replay: items 44, 58, 61, 79, 83, 85, 87 (names at the wrong size) are caught", () => {
  const l = clone(), old = { 44: "Basmati rice, 1 kg", 58: "Cornflakes, 500 g", 61: "Instant coffee, 100 g", 79: "Laundry liquid, 1.5 litres", 83: "Fabric conditioner, 1.5 litres", 85: "Shampoo, 400 ml", 87: "Hand wash, 250 ml" };
  for (const [n, name] of Object.entries(old)) { item(l, Number(n)).name = name; has(l, "size-name:" + n); }
});
test("replay: item 75 'about 350 g' against 245 g packs is caught (about allows 20%, not 30%)", () => {
  const l = clone(); item(l, 75).name = "Margherita pizza, about 350 g"; has(l, "size-name:75");
  const ok = clone(); item(ok, 75).name = "Margherita pizza, about 250 g"; assert.ok(!rules(ok).includes("size-name:75"));
});
test("replay: item 357 (Asda size 2 against 90) is caught by the 10x rule", () => {
  const l = clone(); item(l, 357).cells.asda.sz = 2; has(l, "size-ratio:357:asda");
});
test("replay: item 42 (Tesco fresh penne at 250p against about 70p) is caught as a price outlier, which is advisory in the live check", () => {
  const l = clone(), p = { cells: { 42: { tesco: { p: 250 }, sainsburys: { p: 69 }, asda: { p: 71 }, aldi: { p: 69 } } } };
  has(l, "price-outlier:42:tesco", p);
  assert.ok(!rules(l).some(t => t.startsWith("price-outlier")), "without prices there is no price rule");
  const flat = { cells: { 42: { tesco: { p: 75 }, sainsburys: { p: 69 }, asda: { p: 71 }, aldi: { p: 69 } } } };
  assert.ok(!rules(l, flat).some(t => t.startsWith("price-outlier:42")));
  const two = { cells: { 42: { tesco: { p: 250 }, asda: { p: 71 } } } };                         // two prices are not enough to judge
  assert.ok(!rules(l, two).some(t => t.startsWith("price-outlier:42")));
});

test("brand: a same-product cell whose title and address both omit the brand fails; the address alone is enough (Aldi Fairy)", () => {
  const l = clone(), a = item(l, 78).cells.aldi;
  assert.ok(!rules(l).includes("brand:78:aldi"), "the Aldi address says fairy: passes");
  a.url = "https://www.aldi.co.uk/product/washing-up-liquid-000000000000540616"; has(l, "brand:78:aldi");
});
test("ean-conflict: two cells of a same-product item with unrelated barcodes fail", () => {
  const l = clone(), it = item(l, 357); it.cells.tesco.ean = ["5029053570136"]; it.cells.sainsburys.ean = ["5029053570136"]; it.cells.asda.ean = ["1111111111111"];
  has(l, "ean-conflict:357");
});
test("value-tier: a value-range title in a cell not marked v fails; marked v it passes", () => {
  const l = clone(), c = item(l, 183).cells.asda; assert.strictEqual(c.q, "v"); assert.ok(!rules(l).includes("value-tier:183:asda"));
  c.q = "o"; has(l, "value-tier:183:asda");
});
test("fresh-dried: one cell fresh and another dried fails", () => {
  const l = clone(), it = item(l, 42); it.cells.tesco.name = "Tesco Fresh Penne 500G"; it.cells.asda.name = "Dried Penne 500g"; has(l, "fresh-dried:42:asda");
});
test("size-name: an exact name inside the cells' range passes, a range or one-sided about is judged only as written", () => {
  assert.deepStrictEqual(M.nameSize("Easy peelers, 500 to 600 g"), { skip: "range" });
  assert.strictEqual(M.nameSize("Still water, 6 x 2 litres").v, 12000);
  assert.strictEqual(M.nameSize("Washing-up liquid, 320 ml").fam, "ml");
  assert.strictEqual(M.nameSize("Baby wipes, pack of 60").v, 60);
  assert.strictEqual(M.nameSize("Cucumber, one"), null);
});

// ---- 22 Dec (Fable review): size against the item NAME first, and grade words ----
test("replay of 0a232a4e: the nine wrong counted cells and the inverted marks are each caught once the old marks are put back", () => {
  const l = clone(), old = [[13, "asda", "o"], [14, "sainsburys", "o"], [19, "asda", "o"], [39, "tesco", "o"], [55, "tesco", "o"], [55, "sainsburys", "o"], [55, "asda", "o"], [245, "tesco", "d"],
    [81, "tesco", "o"], [81, "asda", "o"], [81, "sainsburys", "d"], [245, "asda", "d"], [245, "aldi", "d"], [239, "tesco", "d"], [254, "tesco", "d"], [184, "sainsburys", "d"], [265, "asda", "d"]];
  for (const [n, shop, q] of old) item(l, n).cells[shop].q = q;
  const got = M.check(l).fails.map(f => `${f.rule}:${f.n}:${f.shop}`);
  const want = ["grade:13:asda", "grade:14:sainsburys", "grade:19:asda", "grade:39:tesco", "grade:55:tesco", "grade:55:sainsburys", "grade:55:asda", "grade:245:tesco",
    "size-cell:81:tesco", "size-cell:81:asda", "size-cell:81:sainsburys", "size-cell:245:asda", "size-cell:245:aldi", "size-cell:239:tesco", "size-cell:254:tesco", "size-cell:184:sainsburys", "size-cell:265:asda"];
  for (const w of want) assert.ok(got.includes(w) || got.includes(w.replace("grade:245:tesco", "size-cell:245:tesco")), `not caught: ${w}`);
  assert.ok(got.includes("size-cell:245:tesco") || got.includes("grade:245:tesco"));
});
test("the committed list passes the new rules with no exception for any of the nine cells or the corrected marks", () => {
  const touched = new Set(["13:asda", "14:sainsburys", "19:asda", "39:tesco", "55:tesco", "55:sainsburys", "55:asda", "245:tesco", "81:tesco", "81:asda", "81:sainsburys", "245:asda", "245:aldi", "239:tesco", "254:tesco", "184:sainsburys", "265:asda", "284:aldi", "230:aldi", "233:asda"]);
  assert.deepStrictEqual(M.check(LIST).fails.filter(f => touched.has(f.n + ":" + f.shop)), []);
  assert.deepStrictEqual(EX.filter(e => touched.has(e.n + ":" + e.shop)), []);
});
test("size is measured against the item name: a counted cell beyond 5% fails, a size-differs cell within 5% fails, and both are fine the other way round", () => {
  const l = clone(), it = item(l, 58);                                              // Cornflakes, 450 g
  it.cells.tesco.sz = 500; has(l, "size-cell:58:tesco");                           // counted at 11% over the name
  it.cells.tesco.sz = 450; it.cells.tesco.q = "d"; has(l, "size-cell:58:tesco");    // size differs but it is the named size
  it.cells.tesco.sz = 500; assert.ok(!rules(l).includes("size-cell:58:tesco"));     // size differs and it is
});
test("grade words: fillets, mini, extra lean, extra mature, frozen, bavarian, a colour, a fat percentage and a kind of oil", () => {
  const g = M.gradeTokens;
  assert.deepStrictEqual([...g("Sainsbury's 1kg British Chicken Breast Mini Fillets")].sort(), ["fillets", "mini"]);
  assert.ok(g("Extra Lean Turkey Mince 500g").has("extra lean") && g("Tesco 10 Extra Mature Cheddar Slices 250G").has("extra mature"));
  assert.ok(g("Tesco 10% Fat Beef Mince 500g").has("fat 10%") && g("Beef Mince <5% Fat 500g").has("fat 5%"));
  assert.ok(g("Tesco Red Seedless Grapes 500G").has("red") && g("Seedless Green Grapes 500g").has("white or green"));
  assert.ok(g("Tesco Pure Vegetable Oil 1L").has("vegetable oil") && g("Sunflower Oil").has("sunflower oil"));
  assert.ok(g("frozen-burgers/asda-8-beef-burgers", true).has("frozen") && !g("grated-sliced-cheese", true).has("sliced") && g("Sliced Mushrooms").has("sliced"));
  assert.strictEqual(g("Tesco Beef Burgers 8 Pack").size, 0);
});
test("a grade word that every counted cell carries, or that the item name carries, is not a difference; a colour or fat percentage only counts against a different one", () => {
  const l = clone(), it = item(l, 14);
  for (const s of Object.keys(it.cells)) it.cells[s].name = it.cells[s].name.replace(/\s*(Thigh Fillets|Thighs)/i, " Thigh Fillets");
  assert.ok(!rules(l).includes("grade:14:sainsburys"), "all three say fillets: no difference");
  const g = clone(), p = item(g, 39); p.cells.tesco.q = "o"; p.cells.tesco.name = "Tesco Red Seedless Grapes 500G"; has(g, "grade:39:tesco");
  p.cells.tesco.name = "Tesco Seedless Grapes 500G"; assert.ok(!rules(g).includes("grade:39:tesco"), "no colour on this cell: not a different colour");
});
