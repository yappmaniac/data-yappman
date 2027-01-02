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
  const f = fn("fold"); assert.match(f, /el\('details', null, 'bk-fold'\); d\.open = !!ui\.open\[key\]; d\.addEventListener\('toggle'/); assert.match(f, /el\('p', x, 'meta'\)/); assert.match(JS, /next: null, open: \{\}, notes: \[\] \}/);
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

// ---- missing items: one card for each shop (invented items and prices)
const B = require("../../assets/basket.js");
const cell = (q = "o") => ({ id: "1", name: "T", pack: "", url: "", q, sz: 400, su: "g" }), shops4 = ["aldi", "asda", "sainsburys", "tesco"];
const LIST = { groups: [{ id: "d", name: "Dairy" }], items: [
  { n: 1, id: "a", g: "d", name: "Mild cheddar, 400 g", kind: "o", cells: { asda: cell(), sainsburys: cell(), tesco: cell() } },
  { n: 2, id: "b", g: "d", name: "Mature cheddar, 400 g", kind: "o", cells: { aldi: cell(), asda: cell(), sainsburys: cell("d"), tesco: cell() } },
  { n: 3, id: "c", g: "d", name: "Feta, 200 g", kind: "o", cells: { asda: cell(), tesco: cell() } } ] };
const P = { readTo: "2027-01-01T06:15Z", cells: { 1: { asda: { p: 300 }, sainsburys: { p: 310 }, tesco: { p: 280 } }, 2: { aldi: { p: 190 }, asda: { p: 200 }, sainsburys: { p: 210 }, tesco: { p: 205 } }, 3: { asda: { s: "x" }, tesco: { p: 100 } } } };
const O = { shop: null, schemes: {}, includeDiff: false }, NOW = Date.parse("2027-01-01T09:00Z");
test("one card for each shop: the total, how many items it covers, and every missing item by name with the reason; lowest only among complete shops", () => {
  B.setRemoved([], shops4);
  const c = Object.fromEntries(B.shopCards(LIST, P, { 1: 2, 3: 1 }, O, NOW).map(x => [x.shop, x]));
  assert.deepStrictEqual(Object.keys(c), shops4); assert.deepStrictEqual([c.tesco.total, c.tesco.priced, c.tesco.of, c.tesco.complete, c.tesco.missing.length], [660, 2, 2, true, 0]);
  assert.deepStrictEqual([c.aldi.total, c.aldi.priced, c.aldi.complete, c.aldi.low], [0, 0, false, false]);
  assert.deepStrictEqual(c.aldi.missing.map(m => [m.item.id, m.qty, m.why, m.similar]), [["a", 2, "", true], ["c", 1, "", false]], "a similar item only where that shop prices one in the same part of the list");
  assert.deepStrictEqual([c.asda.total, c.asda.priced, c.asda.complete], [600, 1, false]); assert.deepStrictEqual(c.asda.missing.map(m => [m.item.id, m.why]), [["c", "No price read"]]);
  assert.ok(shops4.every(s => !c[s].low), "one complete shop is not the lowest of anything");
  for (const x of Object.values(c)) assert.strictEqual(x.missing.length, x.of - x.priced, "every item left out of a total is named");
});
test("a size that differs is not called missing but said to be left out; once it is counted it is no longer named", () => {
  const at = o => B.shopCards(LIST, P, { 2: 1 }, { ...O, ...o }, NOW).find(c => c.shop === "sainsburys"); assert.deepStrictEqual(at({}).missing.map(m => m.why), ["Another size, not counted"]); assert.deepStrictEqual(at({ includeDiff: true }).missing, []);
});
test("the cards take any number of shops: three, and all the script knows", () => {
  for (const s of [["aldi", "asda", "tesco"], B.ALL_SHOPS.slice()]) { B.setRemoved([], s); assert.deepStrictEqual(B.shopCards(LIST, P, { 1: 1 }, O, NOW).map(c => c.shop), s); } B.setRemoved([], shops4);
});
test("on the page: an incomplete total is never bold and says for how many items it is, in the cards, in the basket and in the bar at the foot; the word stands beside the colour; no table of four columns is left", () => {
  const t = new Function("el", "B", fn("totalNode") + "return totalNode;")((tag, text, cls) => ({ tag, text, cls }), B);
  assert.deepStrictEqual(t({ complete: false, priced: 2, total: 349 }), { tag: "span", text: "£3.49 for 2 items", cls: "bk-part" }); assert.deepStrictEqual(t({ complete: false, priced: 0, total: 0 }).text, "no total"); assert.strictEqual(t({ complete: true, priced: 2, total: 349 }).tag, "strong");
  assert.match(JS, /el\(p\.complete \? 'strong' : 'span', p\.priced \? B\.fmt\(p\.total\) : 'none'\)/); assert.match(fn("totalsTable"), /' missing', 'bk-lack'/); assert.doesNotMatch(JS, /'Not priced'|withMissing/); assert.match(JS, /box\.appendChild\(cardsNode\(\)\);/);
  assert.match(fn("lackNode"), /'Missing at ' \+ B\.joinNames\(by\[w\]\)/); assert.match(fn("renderTrolley"), /var ln = lackNode\(l\); if \(ln\) mid\.appendChild\(ln\);/);
  assert.match(fn("cardsNode"), /'See similar items at ' \+ N\[c\.shop\] \+ ': ' \+ m\.item\.name/); assert.match(read("basket/prices/index.html"), /it is never counted as zero/);
});
test("a swap made on the comparison is shown there at once and can be undone there", () => { assert.match(fn("changed"), /renderCompare\(\);/); assert.match(JS, /compare: ui\.view === 'compare' \}; \}/); assert.match(JS, /\(ui\.view === 'compare' && !ui\.undo\.compare\)/); assert.match(fn("stay"), /seen\(\$\('bk-h-compare'\)\)/); });

// ---- after the second read, 1 January 2027
test("the headline says among how many shops it holds when a shop is left out, for a tie too, and nothing more when every shop is in it", () => {
  const made = (shops, count, S = shops4) => { const el = (tag, text) => ({ text, kids: [], appendChild(k) { this.kids.push(k); } }); return new Function("S", "N", "B", "data", "opts", "el", "newTab", "fold", fn("headLine") + "return headLine;")(S, B.NAME, B, { prices: P }, O, el, () => {}, () => ({}))({ stale: false, mark: { kind: "lowest", shops, count }, per: { aldi: { total: 873 }, tesco: { total: 873 } }, split: { s: 1, o: 1 } }).kids[0].text; };
  const fresh = B.shopStale; B.shopStale = () => false;
  try { assert.strictEqual(made(["aldi"], 2), "Your list costs least at Aldi: £8.73, among the 2 shops that price all of it."); assert.strictEqual(made(["aldi", "tesco"], 3), "Your list costs least at Aldi and Tesco: £8.73, among the 3 shops that price all of it."); assert.strictEqual(made(["aldi"], 4), "Your list costs least at Aldi: £8.73."); assert.strictEqual(made(["aldi"], 4, B.ALL_SHOPS), "Your list costs least at Aldi: £8.73, among the 4 shops that price all of it."); } finally { B.shopStale = fresh; }
});
test("a branded item is the same product at each shop that has it, not at each shop", () => { assert.match(fn("openItem"), /' same product at each shop that has it\.'/); });
test("a long word in a note does not widen the page", () => { assert.match(CSS, /#bk-root \.bk-notes li \{ overflow-wrap: anywhere; \}/); });
test("a card says when a counted item was shown as out of stock, and when its prices may be old; no card is marked lowest while any shop's prices are old", () => {
  const p = JSON.parse(JSON.stringify(P)); p.cells[2].tesco.o = 2; const at = (q, now) => Object.fromEntries(B.shopCards(LIST, q, { 2: 2 }, O, now).map(c => [c.shop, c]));
  assert.strictEqual(at(p, NOW).tesco.out, 1); assert.strictEqual(at(p, NOW).asda.out, 0); assert.strictEqual(at(p, NOW).aldi.low, true);
  const day = "2027-01-01T06:15Z", old = { ...p, asOf: { aldi: day, asda: day, sainsburys: day, tesco: "2026-12-28T06:15Z" } }; assert.strictEqual(at(old, NOW).tesco.old, true); assert.ok(shops4.every(s => !at(old, NOW)[s].low));
  assert.match(fn("cardsNode"), /shown as out of stock, in the total/); assert.match(fn("cardsNode"), /Prices may be out of date/);
});

test("on a phone the minus, the number and the plus fit their column, so that no button covers a price", () => {
  const css = read("assets/basket.css"), one = re => Number((css.match(re) || [])[1]);
  const column = one(/\.bk-card \{ display: grid; grid-template-columns: (\d+)px/), button = one(/\.bk-qty \.bk-sq \{ flex: none; width: (\d+)px/), number = one(/data-look=rows\] \.bk-card \.bk-n \{ min-width: (\d+)px/);
  assert.match(css, /data-look=rows\] \.bk-card \.bk-qty \{[^}]*gap: 0;/);
  assert.ok(button >= 44 && 2 * button + number <= column, `${button} + ${number} + ${button} in ${column}`);
});

test("the item's panel shows the 400 px version where there is one, and every one named is there", () => {
  const made = photo => { const i = { src: "/assets/basket-photos/1.webp", naturalWidth: 400, style: {}, removeAttribute() {}, addEventListener() {} }; new Function("thumbNode", "photoOf", "SHARP", fn("bigPhoto") + "return bigPhoto;")(() => ({ firstChild: i }), () => photo, 1.5)({}); return i.src; };
  assert.strictEqual(made({ file: "1.webp", large: true }), "/assets/basket-photos-400/1.webp"); assert.strictEqual(made({ file: "1.webp", large: false }), "/assets/basket-photos/1.webp");
  for (const l of Object.values(JSON.parse(read("data/basket-photos.json")).items)) for (const e of l) for (const d of ["basket-photos", ...(e.l ? ["basket-photos-400"] : [])]) assert.ok(fs.existsSync(path.join(ROOT, "assets", d, e.b + ".webp")), d + " " + e.b);
});
