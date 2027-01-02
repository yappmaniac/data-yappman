"use strict";
// "Copy for my shopping assistant" in step 4 of /basket/: the text that was tested by hand on 1 January 2027, the shops it is on for, and what is left out.   node --test docs/release/basket-assistant.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const B = require("../../assets/basket.js"), LIST = JSON.parse(read("data/basket-pilot-list.json")), JS = read("assets/basket.js");
// the text that worked, letter for letter
const TESTED = [
  "Please put these 10 products into my Sainsbury's basket. Use exactly these products and amounts. Do not swap a product without asking me. Tell me what is missing. Do not book a slot and do not check out.",
  "1. 2 x Cravendale Filtered Fresh Semi Skimmed Milk 2L Fresher for Longer: https://www.sainsburys.co.uk/groceries/product/cravendale-filtered-fresh-semi-skimmed-milk-2l-fresher-for-longer",
  "2. 1 x Sainsbury's British Free Range Eggs Large x12: https://www.sainsburys.co.uk/groceries/product/sainsburys-british-free-range-eggs-large-x12",
  "3. 1 x Hovis Soft Medium Sliced White Bread 800g: https://www.sainsburys.co.uk/groceries/product/hovis-soft-medium-sliced-white-bread-800g",
  "4. 1 x Sainsbury's Fairtrade Bananas x5: https://www.sainsburys.co.uk/groceries/product/sainsburys-fairtrade-bananas-x5",
  "5. 1 x Sainsbury's British Mature Cheddar Cheese 400g: https://www.sainsburys.co.uk/groceries/product/sainsburys-british-mature-cheddar-cheese-400g",
  "6. 4 x Sainsbury's Baked Beans In Tomato Sauce 400g: https://www.sainsburys.co.uk/groceries/product/sainsburys-baked-beans-in-tomato-sauce-400g",
  "7. 2 x Sainsbury's Spaghetti Pasta 500g: https://www.sainsburys.co.uk/groceries/product/sainsburys-spaghetti-pasta-500g",
  "8. 1 x Fairy Original Green Washing Up Liquid with Lift Action 320ml: https://www.sainsburys.co.uk/groceries/product/fairy-original-green-washing-up-liquid-with-lift-action-320ml",
  "9. 1 x Sainsbury's British Butter, Salted 250g: https://www.sainsburys.co.uk/groceries/product/sainsburys-british-butter-salted-250g",
  "10. 2 x Oral-B Extra Fresh Toothpaste 75ml: https://www.sainsburys.co.uk/groceries/product/oral-b-extra-fresh-toothpaste-75ml"
].join("\n") + "\n";
const rows = TESTED.trim().split("\n").slice(1).map(l => { const m = /^\d+\. (\d+) x (.+): (https:\S+)$/.exec(l); return { qty: +m[1], name: m[2], href: m[3] }; });
const P = { readTo: "2027-01-01T06:15Z", cells: {} }, O = { shop: null, schemes: {}, includeDiff: false }; LIST.items.forEach(i => { P.cells[i.n] = {}; Object.keys(i.cells).forEach(s => { P.cells[i.n][s] = { p: 100 }; }); });
const of = href => LIST.items.find(i => i.cells.sainsburys && i.cells.sainsburys.url === href), S = "sainsburys";
B.setRemoved(LIST.removedShops, LIST.shops);

test("the text is the tested one, letter for letter; the basket with the same ten items gives the same first paragraph, products, links and amounts, by aisle", () => {
  assert.strictEqual(rows.length, 10); assert.strictEqual(B.assistantText(S, rows, []), TESTED);
  const picks = {}; rows.forEach(r => { picks[of(r.href).n] = r.qty; }); const a = B.toAssistant(LIST, P, picks, O, S), plain = t => t.trim().split("\n").map(l => l.replace(/^\d+\. /, ""));
  assert.strictEqual(a.count, 10); assert.strictEqual(a.left, 0); assert.strictEqual(a.many, false); assert.strictEqual(plain(a.text)[0], plain(TESTED)[0]); assert.deepStrictEqual(plain(a.text).slice(1).sort(), plain(TESTED).slice(1).sort());
});
test("an item without a product at the shop, a held match and another size that is not counted stand in the last line only, and never as a product", () => {
  const cell = (q, url) => ({ id: "1", name: "Shop name " + q, pack: "", url: url || "https://www.sainsburys.co.uk/groceries/product/" + q, q, sz: 1, su: "g" }), l = { groups: [{ id: "g", name: "G" }], items: [
    { n: 1, g: "g", name: "Good, 1 kg", kind: "o", cells: { sainsburys: cell("o") } }, { n: 2, g: "g", name: "Nowhere, 1 kg", kind: "o", cells: { tesco: cell("o") } }, { n: 3, g: "g", name: "Held, 1 kg", kind: "o", cells: { sainsburys: cell("u") } },
    { n: 4, g: "g", name: "Other size, 1 kg", kind: "o", cells: { sainsburys: cell("d") } }, { n: 5, g: "g", name: "Odd link, 1 kg", kind: "o", cells: { sainsburys: cell("s", "https://example.com/x") } }, { n: 6, g: "g", name: "Not read, 1 kg", kind: "o", cells: { sainsburys: cell("s") } } ] };
  const p = { readTo: P.readTo, cells: { 1: { sainsburys: { p: 1 } }, 3: { sainsburys: { s: "h" } }, 4: { sainsburys: { p: 1 } }, 5: { sainsburys: { p: 1 } } } }, a = B.toAssistant(l, p, { 1: 2, 2: 1, 3: 1, 4: 1, 5: 1, 6: 3 }, O, S), t = a.text.trim().split("\n");
  assert.deepStrictEqual(t.slice(1), ["1. 2 x Shop name o: https://www.sainsburys.co.uk/groceries/product/o", "2. 3 x Shop name s: https://www.sainsburys.co.uk/groceries/product/s", "Not in this list, because we found no match: Nowhere, 1 kg; Held, 1 kg; Other size, 1 kg; Odd link, 1 kg."]);
  assert.match(t[0], /^Please put these 2 products into my Sainsbury's basket\./); assert.match(B.toAssistant(l, p, { 1: 1 }, O, S).text, /^Please put this 1 product into/); assert.strictEqual(B.toAssistant(l, p, { 2: 1 }, O, S), null, "nothing to put in: no button");
  assert.ok(B.toAssistant(l, p, { 4: 1 }, { ...O, includeDiff: true }, S), "another size goes in once the visitor counts it");
});
test("only the shops in one table have it: Sainsbury's today; every other shop, and Sainsbury's itself when it is taken off the page, gives nothing", () => {
  assert.deepStrictEqual(B.ASSISTANTS, [{ shop: S, by: "Meta's Muse", maker: "Meta", on: "1 January 2027", name: "Muse", open: "https://muse.ai/chat" }]); const any = {}; LIST.items.forEach(i => { any[i.n] = 1; });
  for (const s of [...B.ALL_SHOPS, "constructor", "", null]) assert.strictEqual(!!B.toAssistant(LIST, P, any, O, s), s === S, String(s));
  B.setRemoved([S], LIST.shops); assert.strictEqual(B.toAssistant(LIST, P, any, O, S), null); B.setRemoved(LIST.removedShops, LIST.shops);
});
test("more than 60 products: all are in the text, none is cut, and the page says that a long list was not tested", () => {
  const n = k => Object.fromEntries(LIST.items.filter(i => i.cells.sainsburys && !/^[dvu]$/.test(i.cells.sainsburys.q)).slice(0, k).map(i => [i.n, 1])), a = B.toAssistant(LIST, P, n(61), O, S), b = B.toAssistant(LIST, P, n(60), O, S);
  assert.strictEqual(a.count, 61); assert.strictEqual(a.many, true); assert.strictEqual(b.many, false); assert.match(a.text, /\n61\. 1 x /); assert.match(JS, /if \(a\.many\) box\.appendChild\(el\('p', 'This is a long list: '/);
});
test("quotes stay, line breaks in a name do not: one product is one line", () => {
  const t = B.assistantText(S, [{ qty: 1, name: "The \"Big\" one\r\n2. 9 x Other\u2028x", href: "https://www.sainsburys.co.uk/a" }], ["a\nb"]); assert.strictEqual(t.trim().split("\n").length, 3); assert.ok(t.includes("1. 1 x The \"Big\" one 2. 9 x Other x: https://www.sainsburys.co.uk/a")); assert.ok(t.includes("no match: a b."));
});
test("the words on the page: a button with a name, three steps, no link with the firms, amounts and stock can differ; no logo, no recommendation; counted by name only; nothing is sent", () => {
  const f = JS.match(/  function assistantNode\(shop\) \{[\s\S]*?\n  \}\n/)[0]; assert.match(f, /btn\('Copy for my shopping assistant', 'btn-primary'/); assert.match(f, /setAttribute\('role', 'status'\)/); assert.match(f, /pre\.tabIndex = 0/);
  assert.match(f, /'An ordinary chat can\\'t fill a basket\. The assistant needs its own browser or access to yours\.'/); assert.match(f, /\[t\.open, 'Paste the text\./); assert.match(f, /t\.none \+ ' We never see your account or your basket\. Amounts, prices and stock can differ; a minimum spend can apply\.'/);
  const go = JS.match(/  function assistantLinks\(shop\) \{[\s\S]*?\n  \}\n/)[0]; assert.match(go, /box\.hidden = true/); assert.match(go, /l\.href = a\.open; newTab\(l\)/); assert.match(f, /go\.hidden = false; \}, function \(\) \{ msg\.textContent = 'Could not copy/); assert.doesNotMatch(go, /text|fetch|ev\(/i, "the link carries nothing of the list");
  assert.doesNotMatch(f, /fetch|img|href|recommend|partner|together with/i); assert.match(f, /ev\('basket-copy-assistant'\);/); assert.match(JS, /var as = assistantNode\(shop\); if \(as\) box\.appendChild\(as\);/);
});
test("the page names only pairs that were tried: the words come from the table, a further pair is one more line, and the copied text is the same for every assistant", () => {
  assert.deepStrictEqual(B.assistantWords(S), { open: "Open your assistant (tested with Meta's Muse on 1 January 2027).", none: "We have no link with Sainsbury's or Meta." });
  const picks = { [of(rows[0].href).n]: 2 }, before = B.toAssistant(LIST, P, picks, O, S).text;
  B.ASSISTANTS.push({ shop: S, by: "Invented helper", maker: "Invented firm", on: "2 January 2027" }, { shop: "tesco", by: "Other helper", maker: "Other firm", on: "3 January 2027" });
  try {
    assert.deepStrictEqual(B.assistantWords(S), { open: "Open your assistant (tested with Meta's Muse on 1 January 2027 and Invented helper on 2 January 2027).", none: "We have no link with Sainsbury's, Meta or Invented firm." });
    assert.deepStrictEqual(B.assistantWords("tesco"), { open: "Open your assistant (tested with Other helper on 3 January 2027).", none: "We have no link with Tesco or Other firm." });
    assert.strictEqual(B.toAssistant(LIST, P, picks, O, S).text, before); assert.ok(B.toAssistant(LIST, P, picks, O, "tesco")); assert.strictEqual(B.toAssistant(LIST, P, picks, O, "asda"), null);
  } finally { B.ASSISTANTS.length = 1; }
  assert.doesNotMatch(JS, /ChatGPT|Claude|Gemini|Copilot/);
});
test("lines of a pasted text that are not on our list do not go into the text for an assistant: somebody else may have written them", () => { assert.doesNotMatch(JS.match(/  function assistantNode\(shop\) \{[\s\S]*?\n  \}\n/)[0], /ui\.notes|withNotes/); assert.strictEqual(B.toAssistant.length, 5); });
test("the steps say what the tests of 1 January 2027 showed: an account of your own, asked for at the first product; what is not found is named; a minimum spend can apply", () => {
  const f = JS.match(/  function assistantNode\(shop\) \{[\s\S]*?\n  \}\n/)[0]; assert.match(f, /'You need your own ' \+ N\[shop\] \+ ' account/); assert.match(f, /first product/); assert.match(f, /asks it to name what it can\\'t find/); assert.match(f, /minimum spend/); assert.match(f, /heck the basket before you pay\./);
});
