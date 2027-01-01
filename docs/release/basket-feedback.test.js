"use strict";
// What a visitor's feedback of 1 January 2027 changed on /basket/: larger pictures, fewer words, missing items said plainly.   node --test docs/release/basket-feedback.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const JS = read("assets/basket.js"), CSS = read("assets/basket.css").replace(/\/\*[\s\S]*?\*\//g, "");
const fn = name => JS.match(new RegExp(`  function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\n`))[0];

test("pictures on a phone: 88 to 96 px in the list, beside the prices and not above them; the quantity stands under the picture", () => {
  const rows = CSS.split("\n").filter(l => l.startsWith("#bk-app[data-look=rows]")).join("\n"), px = +/\.bk-card \.bk-photo \{ width: (\d+)px; height: \1px; \}/.exec(rows)[1];
  assert.ok(px >= 88 && px <= 96, String(px)); assert.match(rows, /\.bk-card \.bk-thumb \{ grid-row: 1 \/ span 2; grid-column: 1;/); assert.match(rows, /\.bk-pr \{ grid-row: 2 \/ span 2; grid-column: 2; \}/); assert.match(rows, /\.bk-card \.bk-qty \{ grid-row: 3; grid-column: 1;/);
  assert.match(rows, /\.bk-pt \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/, "two shops in a line, whatever their number");
});
test("the photo in the item's panel: sized from the file, never more than one and a half times its width, so a larger file fills the panel without a change here", () => {
  const made = (w, photo) => { const i = { naturalWidth: w, style: {}, attrs: { width: 1, height: 1 }, removeAttribute(k) { delete this.attrs[k]; }, addEventListener(e, f) { this.on = f; } }, box = { firstChild: i };
    new Function("thumbNode", "photoOf", "SHARP", fn("bigPhoto") + "return bigPhoto;")(() => box, () => photo, 1.5)({}); return { box, i }; };
  for (const [w, px] of [[160, "240px"], [50, "75px"], [600, "900px"]]) { const { i, box } = made(w, {}); assert.strictEqual(i.style.width, px); assert.deepStrictEqual(i.attrs, {}); assert.match(box.className, /bk-big/); }
  const late = made(0, {}); assert.strictEqual(late.i.style.width, undefined); late.i.naturalWidth = 100; late.i.on(); assert.strictEqual(late.i.style.width, "150px", "set when the file has come");
  assert.strictEqual(made(24, null).i.style.width, undefined, "our own drawing is not touched"); assert.match(JS, /var SHARP = 1\.5;/); assert.match(CSS, /\.bk-photo \{ max-width: 100%;/);
});
test("a press on the photo shows it alone: a real button with a name, the credit stays beside it, and the way back returns to the same button", () => {
  assert.match(JS, /var pb = el\('button', null, 'bk-photobtn'\); pb\.type = 'button'; pb\.dataset\.k = 'photo'; pb\.setAttribute\('aria-label', 'Show only the photo of ' \+ it\.name\)/);
  const f = fn("openPhoto"); assert.match(f, /creditNode\(it\)/); assert.match(f, /openItem\(it\); refocus\('photo'\)/);
});

// ---- fewer words: what moved stands one press away, in a closed box (fold) or on /basket/prices/
const inFold = (key, text) => { const i = JS.indexOf(`fold('${key}'`); assert.ok(i > 0, key); return text; };
test("a closed box is a details element that stays as the visitor left it while the page is redrawn; text goes in as text", () => {
  const f = fn("fold"); assert.match(f, /el\('details', null, 'bk-fold'\); d\.open = !!ui\.open\[key\]; d\.addEventListener\('toggle'/); assert.match(f, /el\('p', x, 'meta'\)/); assert.match(JS, /next: null, open: \{\} \}/);
  for (const k of ["words", "basis", "about", "settings", "items", "split"]) inFold(k);
});
test("nothing that fairness or the licence needs is gone: the marks, the offer terms, the basis and the disclaimer are in closed boxes; the date, the missing affiliation and permission and the credit stay in sight", () => {
  const PRICES = read("basket/prices/index.html"), SHOP = read("basket/index.html");
  assert.match(JS, /var LOWEST = 'lowest: the lowest price among the shops that price that item, on the date shown\.', ONEITEM = 'Offers: the price is for one item; multibuy and card terms are not applied\./);
  assert.match(JS, /fold\('words', 'What the marks mean', words\)/); assert.match(JS, /fold\('words', 'What the marks mean', \[LOWEST, ONEITEM\]\)/); assert.match(JS, /var words = \[LOWEST\];/);
  assert.match(JS, /function disclaimer\(\) \{ return fold\('about', 'About these prices', disclaimerText\(\)\); \}/);
  assert.match(fn("headLine"), /fold\('basis', 'Based on ' \+ B\.basisText\(opts\) \+ ', ' \+ B\.shortDate\(data\.prices\.readTo\), p\)/, "the basis and the date are the words on the box itself");
  assert.match(fn("renderHeader"), /'Prices read ' \+ B\.dateText/); assert.match(SHOP, /We are not affiliated with any of them, and we do not have their permission\./); assert.match(fn("creditNode"), /Product photo: /);
  assert.match(PRICES, /multibuy and card terms are not applied/); assert.match(PRICES, /named only to say where each price was read/);
});
test("the item's panel: one row for each shop, the offer sentence once and not for each shop, the shops without a product named in one line", () => {
  const f = fn("productDetails"); assert.match(f, /if \(t\.indexOf\('An offer is listed'\) !== 0\)/); assert.strictEqual((f.match(/multibuy and card terms not applied/g) || []).length, 1);
  assert.match(f, /if \(!pin\) \{ none\.push\(N\[s\]\); return; \}/); assert.match(f, /'Missing at ' \+ B\.joinNames\(none\) \+ ': no matching product\.', 'bk-miss'/);
  const note = require("../../assets/basket.js").cellInfo({ n: 1, name: "x", cells: { tesco: { q: "s", sz: 1, su: "g" } } }, "tesco", { readTo: "2027-01-01T06:15Z", cells: { 1: { tesco: { p: 1, f: 1 } } } }, {}, "1 Jan 2027").note;
  assert.ok(note.some(t => t.startsWith("An offer is listed")), "the sentence the panel leaves out is the one the rules write");
});
test("a card: an offer is a word beside the shop's name; only an offer that may need a card takes a line; on a phone the last-week shelf is a heading and a button", () => {
  assert.match(fn("cardPrices"), /if \(plainOffer\(v\.item, s\)\) \{ var of = el\('span', 'offer', 'bk-of'\)/); assert.match(fn("offerLine"), /return !plainOffer\(it, s\);/); assert.match(fn("shelf"), /var shut = ctx === 'w' && SMALL\.matches;/);
});
