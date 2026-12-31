"use strict";
// The shop front of /basket/ (31 December 2026): brand names, filters, sorting, similar items, suggestions, starter lists, whose pack a photo shows, the display
// settings, and the contrast of both colour schemes.   node --test docs/release/basket-shop-front.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const B = require("../../assets/basket.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const LIST = JSON.parse(read("data/basket-pilot-list.json")), JS = read("assets/basket.js"), CSS = read("assets/basket.css").replace(/\/\*[\s\S]*?\*\//g, ""), HTML = read("basket/index.html");
const NOW = Date.parse("2026-12-31T09:00Z"), O = (shop, more) => ({ shop: shop || null, schemes: { tesco: false, sainsburys: false }, includeDiff: false, ...more });
const cell = (sz, su = "g", q = "o") => ({ id: "1", name: "Test", pack: "", url: "", q, sz, su });
// invented items and prices
const L = { groups: [{ id: "dairy-eggs", name: "Dairy and eggs", subs: [{ id: "cheese", name: "Cheese" }] }, { id: "bakery", name: "Bakery" }], items: [
  { n: 1, id: "a", g: "dairy-eggs", s: "cheese", name: "Mild cheddar, 400 g", kind: "o", cells: { asda: cell(400), tesco: cell(400) } },
  { n: 2, id: "b", g: "dairy-eggs", s: "cheese", name: "Mature cheddar, 200 g", kind: "o", a: "2026-12-21", cells: { aldi: cell(200), asda: cell(200), sainsburys: cell(200), tesco: cell(200) } },
  { n: 3, id: "c", g: "dairy-eggs", s: "cheese", name: "Halloumi, 225 g", kind: "s", cells: { aldi: cell(225), tesco: cell(225) } },
  { n: 4, id: "d", g: "bakery", name: "Cheddar rolls, pack of 4", kind: "s", cells: { asda: cell(4, "ea"), tesco: cell(4, "ea") } } ] };
const P = { readTo: "2026-12-31T06:15Z", readFrom: "2026-12-31T05:45Z", asOf: { aldi: "2026-12-31T06:15Z", asda: "2026-12-31T06:15Z", sainsburys: "2026-12-31T06:15Z", tesco: "2026-12-31T06:15Z" }, lastWeek: { asda: "2026-12-24T06:15Z" },
  cells: { 1: { asda: { p: 300, f: 1 }, tesco: { p: 280 } }, 2: { aldi: { p: 190 }, asda: { p: 200, l: 220 }, sainsburys: { p: 210 }, tesco: { p: 205 } }, 3: { aldi: { s: "x" }, tesco: { p: 250, f: 1, m: 200 } }, 4: { asda: { p: 100 }, tesco: { p: 120 } } } };
const ids = a => a.map(i => i.id).join("");

test("a brand is named for the 39 branded items whose own name does not say it, and for no own-label item", () => {
  const got = LIST.items.map(i => [i, B.brandOf(i)]).filter(x => x[1]);
  assert.strictEqual(got.length, 39); assert.ok(got.every(([i]) => i.kind === "s"));
  const of = id => B.brandOf(LIST.items.find(i => i.id === id));
  assert.deepStrictEqual(["milk-whole-2l", "bread-white-800g", "rice-long-grain-1kg", "olive-oil-500ml", "toothpaste-75ml"].map(of), ["Cravendale", "Hovis", "Ben's Original", "Filippo Berio", "Oral-B"]);
  assert.strictEqual(of("cheese-cathedral-city-mature-350g"), "", "the name says it already");
  for (const [i, b] of got) assert.ok(Object.values(i.cells).some(c => c.name.startsWith(b)) , `${i.id}: ${b} is the first word of the product's own name`);
});
test("an item name is shown as name and size, and nothing of it is lost", () => {
  assert.deepStrictEqual(B.nameParts("Whole milk, 2 litres"), ["Whole milk", "2 litres"]); assert.deepStrictEqual(B.nameParts("Avocado"), ["Avocado", ""]);
  for (const it of LIST.items) assert.strictEqual(B.nameParts(it.name).filter(Boolean).join(", "), it.name);
});
test("filters: offer and last week follow the chosen shop; own label and brands are the two kinds; every shop; new on the list for 14 days", () => {
  const f = (k, shop) => ids(L.items.filter(B.keepers(L, P, O(shop), NOW)[k]));
  assert.strictEqual(f("offer"), "ac"); assert.strictEqual(f("offer", "tesco"), "c"); assert.strictEqual(f("offer", "aldi"), "");
  assert.strictEqual(f("lower"), "b"); assert.strictEqual(f("lower", "tesco"), "");
  assert.strictEqual(f("own"), "ab"); assert.strictEqual(f("brand"), "cd"); assert.strictEqual(f("every"), "b"); assert.strictEqual(f("fresh"), "b");
});
test("sorting: name, price and unit price; an item without a counted price comes last; the order of the list is the default and is not changed", () => {
  const s = (how, shop) => ids(B.sortItems(L.items, how, P, O(shop), NOW));
  assert.strictEqual(s(""), "abcd"); assert.strictEqual(s("name"), "dcba"); assert.strictEqual(s("price"), "dbca"); assert.strictEqual(s("price", "aldi"), "bacd");
  assert.strictEqual(s("unit"), "abcd"); assert.strictEqual(ids(L.items), "abcd");
});
test("the unit-price line gives one range in one unit, or nothing", () => {
  assert.strictEqual(B.unitRange(B.itemView(L.items[0], P, O(), NOW)), "£7.00 to £7.50 per kg"); assert.strictEqual(B.unitRange(B.itemView(L.items[2], P, O(), NOW)), "£11.11 per kg");
  const odd = { ...L.items[0], cells: { asda: cell(400), tesco: cell(400, "ml") } }; assert.strictEqual(B.unitRange(B.itemView(odd, P, O(), NOW)), "");
});
test("a swap is offered only from the same part of the list, with a word in common, and only where it is priced; it changes no rule", () => {
  assert.strictEqual(ids(B.similar(L, P, O("aldi"), L.items[0], "aldi", NOW)), "b"); assert.strictEqual(ids(B.similar(L, P, O(), L.items[1], null, NOW)), ""); assert.strictEqual(ids(B.similar(L, P, O("aldi"), L.items[2], "aldi", NOW)), "");
});
test("suggestions: parts of the list first, then items, never more than asked", () => {
  const ix = B.buildIndex(L), r = B.suggest(L, ix, "che", 3); assert.deepStrictEqual(r.parts.map(p => p.name), ["Cheese"]); assert.strictEqual(r.items.length, 2);
  assert.deepStrictEqual(B.suggest(L, ix, "", 8), { parts: [], items: [] });
});
test("starter lists: 4 to 12 of our own items each, no item twice, all in the list; the page says how they were chosen", () => {
  assert.ok(B.STARTERS.length >= 3);
  for (const s of B.STARTERS) { assert.strictEqual(new Set(s.ids).size, s.ids.length); assert.strictEqual(B.starterItems(LIST, s).length, s.ids.length, s.name); assert.ok(s.ids.length >= 4 && s.ids.length <= 12); }
  assert.match(JS, /chosen by kind and never by price\. On 31 December 2026 all four shops priced every item in them\. Most items are shops\\' own label\./);
  const shops = B.ALL_SHOPS.filter(x => !(LIST.removedShops || []).includes(x));
  for (const s of B.STARTERS) { const xs = B.starterItems(LIST, s); assert.ok(xs.filter(i => i.kind === "o").length * 2 > xs.length, s.name); for (const i of xs) assert.ok(shops.every(x => i.cells[x]), `${i.id} has a product at every shop`); }
});
test("a fifth shop: the counts by number of shops hold one more", () => {
  assert.deepStrictEqual(Object.keys(B.coverage(L, P)), ["1", "2", "3", "4"]); assert.match(JS, /for \(var k = Math\.max\(4, SHOPS\.length\); k > 0; k--\) out\[k\] = 0;/);
});
const photoOf = (photos, shop, shops, ownPhoto) => new Function("data", "opts", "S", "B", JS.match(/  function photoOf\(it\) \{[\s\S]*?\n  \}\n/)[0] + JS.match(/  function packNote\(it\) \{[\s\S]*?\n  \}\n/)[0] +
  "var N = B.NAME, shopMode = function () { return S.indexOf(opts.shop) >= 0; }; return function (it) { var e = photoOf(it); return e && { file: e.file, shops: e.shops, note: packNote(it) }; };")({ photos }, { shop }, shops, { SITE: { ownPhoto }, NAME: B.NAME });
test("photos: one shop chosen: an own-label item shows that shop's pack or none; all shops compared: our drawing, or with the other setting one shop's pack, named; a brand's photo stays", () => {
  const ph = { items: { x: [{ b: "12345678", s: ["tesco"] }] } }, get = (kind, shop, own) => photoOf(ph, shop, B.ALL_SHOPS, own)({ id: "x", kind });
  for (const own of ["drawing", "pack"]) { assert.strictEqual(get("o", "aldi", own), null); assert.strictEqual(get("o", "tesco", own).file, "12345678.webp"); assert.ok(get("s", "aldi", own)); assert.ok(get("s", null, own)); }
  assert.strictEqual(get("o", null, "drawing"), null); assert.strictEqual(get("o", "all", "drawing"), null); assert.strictEqual(get("o", null, "pack").note, "Photo: Tesco pack");
  assert.ok(["drawing", "pack"].includes(B.SITE.ownPhoto));
});
test("each shop removed in turn, with both photo settings: no own-label item shows a pack of that shop, and no pack stands without the words that say whose it is", () => {
  const photos = JSON.parse(read("data/basket-photos.json")), own = LIST.items.filter(i => i.kind === "o"); let packs = 0;
  for (const gone of [null, ...B.ALL_SHOPS]) for (const setting of ["drawing", "pack"]) {
    const shops = B.ALL_SHOPS.filter(s => s !== gone);
    for (const shop of [null, "all", ...shops, gone]) { const f = photoOf(photos, shop, shops, setting); for (const it of own) {
      const e = f(it); if (!e) continue; packs++;
      const live = e.shops.filter(s => shops.includes(s)); assert.ok(live.length, `${it.id}: only a removed shop's pack (${gone})`);
      if (shops.includes(shop)) assert.ok(e.shops.includes(shop), `${it.id}: another shop's pack at ${shop}`); else assert.strictEqual(e.note, `Photo: ${B.NAME[live[0]]} pack`);
    } }
  }
  assert.ok(packs > 500);
});
test("the headline box: the short sentence and the words of the mark are two paragraphs with the link to the matching rule; it stands only on the existing rule and on fresh prices of every shop", () => {
  const head = JS.match(/  function headLine\(r\) \{[\s\S]*?\n  \}\n/)[0];
  assert.match(head, /if \(r\.stale \|\| r\.mark\.kind !== 'lowest' \|\| S\.some\(function \(s\) \{ return B\.shopStale\(data\.prices, s, Date\.now\(\)\); \}\)\) return null;/);
  assert.match(head, /\.total\) \+ '\.', 'bk-wintop'\)/); assert.match(head, /'How items are matched\.'\); a\.href = '#matching'/); assert.match(head, /' shops that price every item on it\. Prices read '/); assert.match(head, /' same product, '/);
  assert.strictEqual((JS.match(/costs least/g) || []).length, 1); assert.match(JS, /if \(!hl\) box\.appendChild\(markLine\(r, date, B\.basisText\(opts\)\)\);/);
});
test("beside the totals: lower member prices that are not counted are said, one or both, in the singular too", () => {
  const src = JS.match(/  function memberLine\(r\) \{[\s\S]*?\n  \}\n/)[0], line = (t, s, S = B.ALL_SHOPS) => new Function("S", "B", "el", src + "; return memberLine;")(S, B, (tag, text) => text)({ memberNotUsed: { tesco: t, sainsburys: s } });
  assert.strictEqual(line(0, 0), null); assert.strictEqual(line(0, 1), "1 of your items showed a lower Nectar Price. It is not in these totals.");
  assert.strictEqual(line(2, 1), "2 of your items showed a lower Clubcard Price and 1 a lower Nectar Price. They are not in these totals."); assert.strictEqual(line(2, 1, ["aldi", "asda"]), null);
});
test("undo: the focus goes to the control in use or a heading, never to the search box, and the page does not move", () => {
  const undo = JS.slice(JS.indexOf("btn('Undo'"), JS.indexOf("ub.dataset.k = 'undo'")); assert.doesNotMatch(undo, /bk-search|renderAll/); assert.match(undo, /changed\(\);[\s\S]*stay\(x\.keys\)/);
  const st = JS.match(/  function stay\(keys\) \{[\s\S]*?\n  \}\n/)[0]; assert.match(st, /focus\(\{ preventScroll: true \}\)/); assert.doesNotMatch(st, /bk-search/);
});
test("the Back button: history entries hold a number and no address and nothing about the list or the search; the first entry is the view shown", () => {
  assert.strictEqual((JS.match(/history\.pushState\(/g) || []).length, 1); assert.strictEqual((JS.match(/history\.replaceState\(/g) || []).length, 1);
  assert.match(JS, /function entry\(more\) \{ return Object\.assign\(\{ bk: ui\.view, visit: visit, p: here \}, more\); \}/); assert.match(JS, /history\.replaceState\(entry\(\), ''\)/);
});
test("the three choices stand on one line each; the page follows them", () => {
  for (const k of ["ownPhoto", "scheme", "theme"]) assert.strictEqual((JS.match(new RegExp(`^    ${k}: '`, "gm")) || []).length, 1, k);
  assert.ok(HTML.includes(`<html lang="en-GB" data-bk-scheme="${B.SITE.scheme}"${B.SITE.theme === "auto" ? "" : ` data-bk-theme="${B.SITE.theme}"`}>`));
});
test("display settings travel with the remembered list only: never in a shared link, never stored without the box", () => {
  assert.strictEqual(B.encodeShare({ 1: 1 }, O(null, { look: { theme: "dark" } })), B.encodeShare({ 1: 1 }, O()));
  assert.strictEqual((JS.match(/localStorage\.setItem/g) || []).length, 1); assert.match(JS, /if \(remember\(\)\) localStorage\.setItem/); assert.match(JS, /LOOK\[k\]\.indexOf\(l\[k\]\) >= 0 \? l\[k\] : k === 'theme' \? B\.SITE\.theme : LOOK\[k\]\[0\]/);
});
test("the page: a labelled search box with a listbox, a labelled panel, the aisles as navigation, the shop switch, the date and the affiliate line still there", () => {
  assert.match(HTML, /<label for="bk-search"/); assert.match(HTML, /role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="bk-suggest"/); assert.match(HTML, /<ul id="bk-suggest" role="listbox" aria-label="Suggestions" hidden>/);
  assert.match(HTML, /<dialog id="bk-sheet" aria-labelledby="bk-sheet-h">/); assert.match(HTML, /<nav aria-label="Aisles" id="bk-aisles">/); assert.match(HTML, /<p id="bk-head"><\/p>/); assert.match(HTML, /id="affiliate-disclosure"/);
});
test("contrast of both schemes, light and dark: text 4.5 or more, the edges of controls and the focus ring 3 or more", () => {
  const vars = sel => { const i = CSS.indexOf(sel + " {"); assert.ok(i >= 0, sel); return Object.fromEntries([...CSS.slice(i, CSS.indexOf("}", i)).matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/g)].map(m => [m[1], m[2]])); };
  const base = vars(":root"), lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const sets = { "a light": base, "b light": { ...base, ...vars(":root[data-bk-scheme=b]") }, "a dark": { ...base, ...vars(":root[data-bk-theme=dark]") }, "b dark": { ...base, ...vars(":root[data-bk-scheme=b]"), ...vars(":root[data-bk-scheme=b][data-bk-theme=dark]") } };
  for (const [name, v] of Object.entries(sets)) {
    for (const [f, bs] of [["--ink", ["--bg", "--card", "--tint"]], ["--muted", ["--bg", "--card", "--tint"]], ["--accent", ["--bg", "--card", "--tint"]], ["--on", ["--brand", "--brand-hover"]], ["--down-ink", ["--down-bg", "--card"]], ["--offer-ink", ["--offer"]]])
      for (const b of bs) assert.ok(ratio(v[f], v[b]) >= 4.5, `${name}: ${f} on ${b} ${ratio(v[f], v[b]).toFixed(2)}`);
    for (const [f, b] of [["--edge", "--bg"], ["--edge", "--card"], ["--brand", "--bg"], ["--accent", "--card"]]) assert.ok(ratio(v[f], v[b]) >= 3, `${name}: ${f} against ${b} ${ratio(v[f], v[b]).toFixed(2)}`);
  }
  // the device's own dark setting and the visitor's choice give the same colours
  assert.deepStrictEqual(vars(":root:not([data-bk-theme=light])"), vars(":root[data-bk-theme=dark]")); assert.deepStrictEqual(vars(":root[data-bk-scheme=b]:not([data-bk-theme=light])"), vars(":root[data-bk-scheme=b][data-bk-theme=dark]"));
});
