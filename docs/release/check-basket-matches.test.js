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
