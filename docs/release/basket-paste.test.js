"use strict";
// "Paste your list" on /basket/ (assets/basket-paste.js): reading a visitor's own text and matching it with our list. A wrong match is worse than "not on our list".
//   node --test docs/release/basket-paste.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const B = require("../../assets/basket.js"), P = require("../../assets/basket-paste.js"), LIST = JSON.parse(read("data/basket-pilot-list.json")), SRC = read("assets/basket-paste.js"), JS = read("assets/basket.js");
B.setRemoved(LIST.removedShops, LIST.shops);
const one = t => P.match(B, LIST, t).rows[0], says = t => { const r = one(t); return r.kind === "found" ? `${r.qty} x ${r.item.name}` : r.kind; };

test("lines and commas: one item each; a comma before a size belongs to the item; bullets, boxes, numbers, prices and links are not items", () => {
  assert.deepStrictEqual(P.pieces("milk, eggs\r\nFeta, 200 g; bread,,\n\n - \nhttps://example.com/x\n1,5 l water"), ["milk", "eggs", "Feta, 200 g", "bread", "1,5 l water"]);
  for (const t of ["- feta", "* feta", "• Feta", "[ ] feta", "[x] feta", "☐ feta", "1. feta", "2) feta", "feta £2.50", "FETA", "some feta please"]) assert.strictEqual(says(t), "1 x Feta, 200 g", t);
});
test("amounts: before, after, in words; a number of tins or packs; a number of pieces against the pack", () => {
  for (const [t, want] of [["2 x feta", "2 x Feta, 200 g"], ["2x feta", "2 x Feta, 200 g"], ["feta x2", "2 x Feta, 200 g"], ["feta x 2", "2 x Feta, 200 g"], ["3 feta", "3 x Feta, 200 g"], ["two feta", "2 x Feta, 200 g"], ["feta 2", "2 x Feta, 200 g"], ["4 cans of baked beans", "4 x Baked beans, 400 g"], ["baked beans x4", "4 x Baked beans, 400 g"],
    ["6 eggs", "1 x Free-range eggs, 6"], ["half a dozen eggs", "1 x Free-range eggs, 6"], ["2 lemons", "1 x Lemons, pack of 4"], ["8 lemons", "2 x Lemons, pack of 4"], ["two avocados", "2 x Avocado, one"], ["99 feta", "20 x Feta, 200 g"], ["24 cans coke", "1 x Coca-Cola original, 24 cans"]]) assert.strictEqual(says(t), want, t);
});
test("sizes: before and after, in the usual units; another size is never taken for ours without asking", () => {
  const z = t => P.parseLine(t).size; for (const [t, a, u] of [["500g pasta", 500, "g"], ["pasta 500 g", 500, "g"], ["1.5kg flour", 1500, "g"], ["1,5 l water", 1500, "ml"], ["2L coke", 2000, "ml"], ["330ml cola", 330, "ml"], ["4 pints milk", 2272, "ml"], ["half a litre milk", 500, "ml"]]) assert.deepStrictEqual(z(t), { a, u }, t);
  assert.strictEqual(P.parseLine("2 gala apples").size, null, "the g of gala is not grams"); assert.strictEqual(P.parseLine("6 large eggs").size, null);
  assert.strictEqual(says("2x500g spaghetti"), "2 x Spaghetti, 500 g"); assert.strictEqual(says("1kg carrots"), "1 x Carrots, 1 kg"); assert.strictEqual(says("basmati rice 1kg"), "1 x Basmati rice, 1 kg");
  const r = one("2kg carrots"); assert.strictEqual(r.kind, "choose"); assert.strictEqual(r.why, "size"); assert.deepStrictEqual([r.options[0].item.name, r.options[0].qty], ["Carrots, 1 kg", 2], "two packs are offered, not taken");
  assert.ok(one("500g pasta").options.length >= 5 && one("500g pasta").options.every(o => /500 g$/.test(o.item.name)));
});
test("every one of our own item names, as it stands and with an amount, comes back as that item and no other", () => {
  const names = LIST.items.map(i => B.norm(i.name)); for (const it of LIST.items) { if (names.filter(n => n === B.norm(it.name)).length > 1) continue; for (const [t, q] of [[it.name, 1], [`  [ ] 3 x ${it.name}`, 3]]) { const r = one(t); assert.ok(r.kind === "found" && r.item.n === it.n && r.qty === q, `${t} gave ${says(t)}`); } }
});
test("what could be several things is asked, and a brand that the visitor did not write is asked when there is anything else", () => {
  for (const t of ["milk", "bread", "butter", "cheese", "onions", "12 eggs", "chicken", "toilet roll", "white bread", "semi skimmed milk", "olive oil", "shampoo", "pepper", "sugar"]) assert.strictEqual(one(t).kind, "choose", t);
  assert.ok(!one("butter").options.some(o => /peanut/i.test(o.item.name))); assert.ok(!one("skimmed milk").options.some(o => /semi/i.test(o.item.name))); assert.ok(one("cheese").options.some(o => o.item.name.startsWith("Feta")));
});
test("no wrong match: what we do not have is never taken for something we have", () => {
  for (const t of ["nappies", "cat food", "weetabix", "chicken kiev", "light bulbs", "birthday cake", "coconut milk", "almond milk", "rice pudding", "red wine", "potato salad", "tomato plants", "12", "x", "fruit"]) assert.strictEqual(one(t) ? one(t).kind : "none", "none", t);
  for (const t of ["organic bananas", "gluten free bread", "banana milk", "goats cheese", "vegan sausages", "egg mayonnaise", "diet coke", "spring onions", "decaf tea", "satsumas", "broccolli", "2 tins of tuna", "apple pie"]) { const r = one(t); assert.strictEqual(r.kind, "choose", t); assert.strictEqual(r.why, "near", t); }
});
// three lists as people write them; the numbers are what the report of 1 January 2027 gives, and every match was read by hand
const LISTS = [
  "2 x semi skimmed milk\nwhite bread\n6 eggs\n500g pasta\nmature cheddar\nbananas\n1kg carrots\nchicken breast\nbaked beans x4\ntoilet roll\norange juice\nbutter\ntomatoes\ncucumber\n2 tins of tuna\nwashing up liquid\ntea bags\nfrozen peas\nstrawberry jam\nnappies",
  "- Milk 4 pints\n- Wholemeal bread\n- dozen free range eggs\n- Greek yoghurt\n- Cathedral City cheese\n- Onions\n- Garlic\n- 2 peppers\n- 500g beef mince\n- Chopped tomatoes x 3\n- Spaghetti\n- Basmati rice 1kg\n- Olive oil\n- Coke Zero 2L\n- Crisps\n- Kitchen roll\n- Fairy liquid\n- Dishwasher tablets\n- Shampoo\n- Cat food",
  "skimmed milk 2 litres, hovis bread, lurpak, feta, hummus, broccolli, 6 apples, lemons, baking potatoes, mushrooms 250g, salmon, fish fingers, pepsi max x2, weetabix, peanut butter (crunchy), plain flour, caster sugar, brown sauce, ice cream, bin bags" ];
const FOUND = [
  ["Free-range eggs, 6", "Mature cheddar, 400 g", "Bananas, pack of 5", "Carrots, 1 kg", "Baked beans, 400 g", "Orange juice, 1 litre", "Cucumber, one", "Original washing up liquid, 500 ml", "Frozen peas, 900 g to 1 kg", "Strawberry jam, 454 g"],
  ["Wholemeal sliced bread, 800 g", "Free-range eggs, 12", "Garlic, pack of 4 bulbs", "Peppers, pack of 3", "Spaghetti, 500 g", "Basmati rice, 1 kg", "Coca-Cola Zero Sugar, 2 litres", "Dishwasher tablets, pack of 30"],
  ["Skimmed milk, 2 litres", "Feta, 200 g", "Lemons, pack of 4", "Baking potatoes, about 4", "Fish fingers, pack of 10", "Crunchy peanut butter, 340 g", "Plain flour, 1.5 kg", "Caster sugar, 1 kg", "Bin bags, pack of 20"] ];
test("three lists of 20 lines: what is found is right, the rest is asked or said to be missing, no line is lost", () => {
  LISTS.forEach((t, i) => { const r = P.match(B, LIST, t).rows; assert.strictEqual(r.length, 20); assert.deepStrictEqual(r.filter(x => x.kind === "found").map(x => x.item.name), FOUND[i]); assert.strictEqual(r.filter(x => x.kind === "none").length, 1); assert.ok(r.filter(x => x.kind === "choose").every(x => x.options.length >= 1 && x.options.length <= 8)); });
});
test("limits: 100 items, the rest counted; a very long line is cut; odd text does not stop it and takes no long time", () => {
  const r = P.match(B, LIST, Array(130).fill("feta").join("\n")); assert.strictEqual(r.rows.length, P.MAX_LINES); assert.strictEqual(P.MAX_LINES, 100); assert.strictEqual(r.left, 30);
  const from = Date.now(); for (const t of ["a".repeat(50000), "1 ".repeat(9000), "x x x x ".repeat(2000), "(((((", "2 x 2 x 2 x", "\u0000\u202e", "constructor", "__proto__", "toString", "half half half", "£££", "", null]) assert.doesNotThrow(() => P.match(B, LIST, t), String(t).slice(0, 20)); assert.ok(Date.now() - from < 4000, String(Date.now() - from));
  assert.ok(P.parseLine("b".repeat(500)).raw.length <= 80); for (const t of ["constructor", "__proto__", "toString"]) assert.strictEqual(one(t).kind, "none", t);
});
test("an item that no shop on the page has is not offered, for any set of shops", () => {
  const only = LIST.items.filter(i => Object.keys(i.cells).join() === "tesco")[0]; if (only) { B.setRemoved(["tesco"], LIST.shops); assert.notStrictEqual(one(only.name).kind === "found" && one(only.name).item.n, only.n); B.setRemoved(LIST.removedShops, LIST.shops); }
  assert.ok(P.prepare(LIST, B).items.length <= LIST.items.length);
});
test("the text stays in the browser: no request, no storage, no address, no count of it, never put in as HTML; the panel's controls have names", () => {
  assert.doesNotMatch(SRC, /innerHTML|insertAdjacentHTML|outerHTML|fetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|document\.cookie|location|umami|track\(|eval\(|new Function|https?:\/\/[a-z]/);
  assert.match(SRC, /l\.htmlFor = t\.id = 'bk-paste'/); assert.match(SRC, /setAttribute\('aria-label', 'How many: ' \+ name\)/); assert.match(SRC, /setAttribute\('aria-label', 'Which item: ' \+ w\.x\.raw\)/); assert.match(SRC, /say\.setAttribute\('role', 'status'\)/); assert.match(SRC, /head\.tabIndex = -1/);
  assert.match(SRC, /Your text is not sent anywhere\./); assert.ok(!/aldi|asda|sainsbury|tesco|morrisons/i.test(SRC), "no shop is named here");
  const b = JS.slice(JS.indexOf("  function pasteButton"), JS.indexOf("  // ---- changing the trolley ----")); assert.doesNotMatch(b, /ev\(|localStorage|history\./); assert.match(b, /b\.hidden = !\(window\.BasketPaste && window\.BasketPaste\.open\)/, "without the second file the button is not shown"); assert.match(b, /ui\.undo\.run = function \(\) \{ ui\.notes = was; \}/);
});
test("the page loads the file before its own script, on the shop page only, and it is small; its words pass the page's list of words we do not use", () => {
  const html = read("basket/index.html"), i = html.indexOf('<script src="/assets/basket-paste.js" defer></script>'); assert.ok(i > 0 && i < html.indexOf('<script src="/assets/basket.js" defer></script>')); assert.doesNotMatch(read("basket/prices/index.html"), /basket-paste/);
  assert.ok(zlib.gzipSync(SRC, { level: 9 }).length < 11000, String(zlib.gzipSync(SRC, { level: 9 }).length));
  const words = [...SRC.replace(/^\s*\/\/.*$/gm, "").matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map(m => m[1]).join(" | "); for (const re of require("./build-basket-page.js").BANNED) assert.doesNotMatch(words, re);
});
test("a list kept from a pasted text leaves the trolley as it is; lines without an item are a note for this visit, in the copied and the printed list too, and go with Clear and Forget", () => {
  const k = JS.match(/function keepNew\(name, only\) \{[\s\S]*?\n  \}\n/)[0]; assert.match(k, /if \(only\) return putKept\(st\) \? l : FULL;\n    st\.open = l\.id;/); assert.match(JS, /ui\.notes = \[\]; ui\.report = null;/); assert.match(JS, /var notes = ui\.notes; ui\.notes = \[\];/); assert.strictEqual((JS.match(/withNotes\(/g) || []).length, 4);
  assert.doesNotMatch(JS.match(/function save\(keep\)[^\n]*/)[0], /notes/);
});
