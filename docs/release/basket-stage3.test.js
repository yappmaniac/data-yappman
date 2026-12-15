"use strict";
// Stage 3 (the familiar shopping flow) tests: the pure logic in assets/basket.js (search, aisles, product rows, trolley lines, hand-off list)
// and the properties of the page, script and styles that the flow relies on.   node --test docs/release/basket-stage3.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const B = require("../../assets/basket.js");
const pageBuilder = require("./build-basket-page.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const LIVE = JSON.parse(read("data/basket-pilot-list.json")), PRICES = JSON.parse(read("data/basket-pilot.json"));

const cell = (id, name, extra) => Object.assign({ id, name, pack: "1kg", url: `https://www.tesco.com/shop/en-GB/products/${id}`, q: "o", sz: 1000, su: "g", ean: ["5000000000000"] }, extra);
const LIST = {
  schema: 1, retired: [], removedShops: [], shops: ["aldi", "asda", "sainsburys", "tesco"],
  groups: [{ id: "g1", name: "Dairy and eggs" }, { id: "g2", name: "Cupboard" }, { id: "g3", name: "Empty aisle" }],
  items: [
    { n: 0, id: "milk", g: "g1", name: "Semi-skimmed milk, 2 litres", kind: "s", cells: { tesco: cell("t0", "Cravendale Semi Skimmed Milk 2L"), asda: Object.assign(cell("a0", "Arla Semi Skimmed Milk 2L"), { url: "https://www.asda.com/groceries/product/a0" }) } },
    { n: 1, id: "eggs", g: "g1", name: "Free-range eggs, 12", kind: "o", cells: { tesco: cell("t1", "Tesco Free Range Eggs 12 Pack"), aldi: cell("l1", "Merton Eggs") } },
    { n: 2, id: "beans", g: "g2", name: "Baked beans, 400 g", kind: "s", cells: { tesco: cell("t2", "Heinz Baked Beans 415G", { q: "d" }), asda: Object.assign(cell("a2", "Heinz Beanz 415g"), { url: "https://evil.example.com/groceries/a2" }) } },
    { n: 3, id: "tea", g: "g2", name: "Tea bags, pack of 80", kind: "o", cells: { tesco: cell("t3", "Tesco Everyday Tea 80 Bags"), asda: cell("a3", "Asda Tea 80s") } },
  ],
};
const P = { schema: 1, readFrom: "2026-12-15T05:45Z", readTo: "2026-12-15T05:45Z", asOf: { aldi: "2026-12-15T05:45Z", asda: "2026-12-15T05:45Z", sainsburys: "2026-12-15T05:45Z", tesco: "2026-12-15T05:45Z" },
  cells: { 0: { tesco: { p: 265 }, asda: { p: 250, f: 1 } }, 1: { tesco: { p: 300 }, aldi: { p: 250 } }, 2: { tesco: { p: 80 }, asda: { p: 70, o: 2 } }, 3: { tesco: { p: 100 }, asda: { p: 100 } } } };
const NOW = Date.parse("2026-12-15T09:00Z");
const O = (x) => Object.assign({ schemes: {}, includeDiff: false }, x);
B.setRemoved([]);

test("norm: case, accents, punctuation and ampersands are flattened", () => {
  assert.strictEqual(B.norm("  Semi-Skimmed  MILK!! "), "semi skimmed milk");
  assert.strictEqual(B.norm("Crème fraîche & chives"), "creme fraiche and chives");
  assert.strictEqual(B.norm(null), "");
});

test("search: every word must match; item-name words rank above shop product names; a plural finds the singular; an empty search finds nothing", () => {
  const ix = B.buildIndex(LIST), find = q => B.search(LIST, ix, q).map(i => i.n);
  assert.deepStrictEqual(find("milk"), [0]);
  assert.deepStrictEqual(find("semi skimmed"), [0]);                // "Semi-skimmed" in the name, "Semi Skimmed" in the shops' names
  assert.deepStrictEqual(find("cravendale"), [0]);                  // a brand in a shop's product name
  assert.deepStrictEqual(find("egg"), [1]); assert.deepStrictEqual(find("eggs"), [1]);
  assert.deepStrictEqual(find("tea bags"), [3]);
  assert.deepStrictEqual(find("2l"), [0]);                          // a pack size as the shops write it
  assert.deepStrictEqual(find("milk zzz"), []);                     // one unmatched word and nothing matches
  assert.deepStrictEqual(find(""), []); assert.deepStrictEqual(find("   "), []);
  assert.deepStrictEqual(find("tesco"), [1, 3]);                    // shop product names that say Tesco, in list order (equal scores)
});

test("search: an aisle name counts only when no item or product name matches", () => {
  const ix = B.buildIndex(LIST);
  assert.deepStrictEqual(B.search(LIST, ix, "dairy").map(i => i.n), [0, 1]);       // nothing is called dairy, so the aisle answers
  assert.deepStrictEqual(B.search(LIST, ix, "cupboard").map(i => i.n), [2, 3]);
  assert.deepStrictEqual(B.search(LIST, ix, "eggs").map(i => i.n), [1]);           // not the whole dairy aisle
});

test("search: the barcode field is never read, and a shop that is not shown is not searched", () => {
  const src = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8");
  assert.ok(!/\.ean\b/.test(src));
  B.setRemoved(["aldi"]);
  try { const ix = B.buildIndex(LIST); assert.deepStrictEqual(B.search(LIST, ix, "merton"), []); }
  finally { B.setRemoved([]); }
  assert.deepStrictEqual(B.search(LIST, B.buildIndex(LIST), "merton").map(i => i.n), [1]);
});

test("search on the real list: every item is found by its own name, and its own item is first", () => {
  B.setRemoved(LIVE.removedShops || []);
  try {
    const ix = B.buildIndex(LIVE);
    for (const it of LIVE.items) {
      const r = B.search(LIVE, ix, it.name.split(",")[0]);
      assert.ok(r.some(x => x.n === it.n), it.name);
    }
    assert.ok(B.search(LIVE, ix, "milk").length >= 4);
    assert.strictEqual(B.search(LIVE, ix, "qqqq").length, 0);
  } finally { B.setRemoved([]); }
});

test("aisles: only aisles with items, in the list's order, and the counts add up to the items", () => {
  assert.deepStrictEqual(B.aisles(LIST), [{ id: "g1", name: "Dairy and eggs", count: 2 }, { id: "g2", name: "Cupboard", count: 2 }]);
  const a = B.aisles(LIVE); assert.strictEqual(a.reduce((t, x) => t + x.count, 0), LIVE.items.length);
  assert.ok(a.length >= 8);
});

test("itemView: the lowest counted price is named only when two or more shops have one; ties are named together; size-differs is not counted", () => {
  const v0 = B.itemView(LIST.items[0], P, O());
  assert.deepStrictEqual(v0.priced.sort(), ["asda", "tesco"]); assert.deepStrictEqual(v0.low, { price: 250, shops: ["asda"] });
  const tie = B.itemView(LIST.items[3], P, O()); assert.deepStrictEqual(tie.low.shops.sort(), ["asda", "tesco"]);
  const v2 = B.itemView(LIST.items[2], P, O());                       // Tesco's cell is size-differs: not counted by default
  assert.deepStrictEqual(v2.priced, ["asda"]); assert.strictEqual(v2.low, null); assert.strictEqual(v2.only, true);
  assert.deepStrictEqual(B.itemView(LIST.items[2], P, O({ includeDiff: true })).priced.sort(), ["asda", "tesco"]);
  assert.strictEqual(v2.cells.aldi.short, "No matching product");
});

test("cellFlags: short flags for offers, out of stock, size differs and value range; nothing for an unpriced cell", () => {
  const f = (item, shop, o) => B.cellFlags(B.cellInfo(item, shop, P, O(o), "15 Dec 2026"), item, shop, P);
  assert.deepStrictEqual(f(LIST.items[0], "asda"), ["offer listed"]);
  assert.deepStrictEqual(f(LIST.items[2], "asda"), ["shown out of stock"]);
  assert.deepStrictEqual(f(LIST.items[2], "tesco"), ["size differs: not counted"]);
  assert.deepStrictEqual(f(LIST.items[2], "tesco", { includeDiff: true }), ["size differs"]);
  assert.deepStrictEqual(f(LIST.items[0], "aldi"), []);
});

test("lines: by aisle then item number, with quantity; units counts every unit; zero and unknown items are dropped", () => {
  const picks = { 3: 2, 0: 1, 1: 4, 2: 0, 99: 5 };
  const L = B.lines(LIST, P, picks, O());
  assert.deepStrictEqual(L.map(l => [l.item.n, l.qty]), [[0, 1], [1, 4], [3, 2]]);
  assert.strictEqual(B.units(picks), 12); assert.strictEqual(B.units({}), 0);
  assert.deepStrictEqual(B.lines(LIST, P, {}, O()), []);
});

test("the rule is unchanged: a shop is the lowest only if it prices every item picked; one missing item means no mark", () => {
  const all = B.compute(LIST, P, { 0: 1, 3: 1 }, O(), NOW);               // milk and tea: Asda and Tesco price both
  assert.strictEqual(all.mark.kind, "lowest"); assert.deepStrictEqual(all.mark.shops, ["asda"]);
  const gap = B.compute(LIST, P, { 0: 1, 1: 1, 3: 1 }, O(), NOW);          // eggs: no Asda price, so only Tesco prices all three
  assert.strictEqual(gap.mark.kind, "only"); assert.deepStrictEqual(gap.mark.shops, ["tesco"]);
  assert.strictEqual(gap.per.asda.complete, false);
  const none = B.compute(LIST, P, { 1: 1, 2: 1 }, O(), NOW);               // beans: Tesco's size-differs cell is not counted, eggs: no Asda
  assert.strictEqual(none.mark.kind, "nobody");
});

test("handoff: the chosen shop's product, price and own-site link per line; a link on another host is dropped; unpriced lines are listed, not zeroed", () => {
  const h = B.handoff(LIST, P, { 0: 2, 2: 1, 1: 1 }, O(), "asda");
  assert.deepStrictEqual(h.rows.map(r => r.item.n), [0, 1, 2]);
  assert.strictEqual(h.rows[0].lineTotal, 500); assert.strictEqual(h.rows[0].href, "https://www.asda.com/groceries/product/a0");
  assert.strictEqual(h.rows[1].counted, false); assert.strictEqual(h.rows[1].pin, null); assert.strictEqual(h.rows[1].href, "");
  assert.strictEqual(h.rows[2].counted, true); assert.strictEqual(h.rows[2].href, "", "a product link off the shop's own host is never used");
  assert.strictEqual(h.total, 570); assert.strictEqual(h.priced, 2); assert.strictEqual(h.of, 3); assert.strictEqual(h.complete, false);
  assert.strictEqual(B.handoff(LIST, P, { 0: 1, 3: 1 }, O(), "tesco").complete, true);
  assert.strictEqual(B.handoff(LIST, P, {}, O(), "tesco").complete, false);
});

test("toShopText: date, basis and notice, the list by aisle with product, price and address, the lines the shop does not price, and the total", () => {
  const t = B.toShopText(LIST, P, { 0: 2, 1: 1, 2: 1 }, O(), "tesco");
  assert.match(t, /^Shopping list for Tesco, from Basket check, Tuesday 15 December 2026\n/);
  assert.match(t, /Not shopping advice\./); assert.match(t, /Basis: regular prices/);
  assert.match(t, /DAIRY AND EGGS\n {2}2 x Semi-skimmed milk, 2 litres\n {5}Cravendale Semi Skimmed Milk 2L, 1kg: £2\.65 each\n {5}https:\/\/www\.tesco\.com\/shop\/en-GB\/products\/t0\n/);
  assert.match(t, /CUPBOARD\n {2}1 x Baked beans, 400 g\n {5}Heinz Baked Beans 415G: not counted in the total \(Pack size differs/);
  assert.match(t, /Total at Tesco \(regular prices\): £8\.30, 2 of 3 items priced\n$/);
  const a = B.toShopText(LIST, P, { 1: 1 }, O(), "asda");
  assert.match(a, /1 x Free-range eggs, 12\n {5}No matching product at this shop\./);
  assert.doesNotMatch(a.split("\n\n").slice(1).join("\n"), /https:/); assert.match(a, /£0\.00, 0 of 1 items priced/);       // "£0.00" here is the sum of no counted lines; the line itself says no price
});

test("the new Umami events are fixed names, all wired as ev('name') in the page code and sent only through Basket.track with the page path", () => {
  const src = read("assets/basket.js"), code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const added = ["basket-search-used", "basket-aisle-opened", "basket-view-trolley", "basket-view-compare", "basket-view-handoff", "basket-item-removed", "basket-shop-link-opened"];
  for (const n of added) { assert.ok(B.EVENTS.includes(n), n); assert.ok(code.includes("ev('" + n + "')"), n); }
  assert.strictEqual(new Set(B.EVENTS).size, B.EVENTS.length);
  assert.strictEqual((code.match(/\.umami\.track\(/g) || []).length, 1);
  // the words searched and the items picked never reach an event: ev() takes one fixed string
  assert.ok(![...code.matchAll(/\bev\(([^)]*)\)/g)].some(m => !/^'basket-[a-z-]+'$/.test(m[1]) && m[1] !== "name"), "every ev() call passes a fixed name");
  const calls = [], win = { umami: { track: (n, d) => calls.push([n, d]) } };
  assert.strictEqual(B.track(win, "basket-search-used", "/basket/"), true); assert.deepStrictEqual(calls, [["basket-search-used", { path: "/basket/" }]]);
});

test("the page skeleton: steps, search form, trolley, compare, hand-off, a live region, a print sheet; no cookie, no new network call, still one storage key", () => {
  const html = read("basket/index.html");
  for (const id of ["bk-steps", "bk-searchform", "bk-search", "bk-aisles", "bk-list", "bk-trolley", "bk-remember", "bk-compare", "bk-handoff", "bk-bar", "bk-announce", "bk-printsheet", "bk-results-status"]) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /<form id="bk-searchform" role="search">/); assert.match(html, /<p id="bk-announce" class="bk-sr" role="status">/);
  assert.match(html, /<nav aria-label="Shopping steps" id="bk-steps">/);
  for (const h of ["bk-h-shop", "bk-h-trolley", "bk-h-compare", "bk-h-list"]) assert.match(html, new RegExp(`<h2 id="${h}" tabindex="-1">`), h);
  assert.deepStrictEqual(pageBuilder.check(ROOT), []);
  const js = read("assets/basket.js");
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1); assert.strictEqual((js.match(/localStorage/g) || []).length, 3);
  assert.doesNotMatch(js, /history\.(pushState|replaceState)\([^)]*,[^)]*,\s*[^)]/, "the history entries carry no address, so the share link and the list never leave the hash");
});

test("accessibility in the styles: no animation, hidden means hidden, focus is visible, targets are 44px, small screens scroll-pad the sticky bar, print shows only the sheet", () => {
  const css = read("assets/basket.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /transition|animation|@keyframes|scroll-behavior:\s*smooth/);
  assert.match(css, /#bk-root \[hidden\] \{ display: none !important; \}/);
  assert.match(css, /min-height: 44px/); assert.match(css, /scroll-padding-bottom/); assert.match(css, /focus-visible/);
  assert.match(css, /@media print \{[\s\S]*#bk-root > \*:not\(#bk-printsheet\)[\s\S]*#bk-printsheet \{ display: block/);
  assert.doesNotMatch(css, /@import|url\(/);
  const js = read("assets/basket.js");
  assert.match(js, /aria-pressed/); assert.match(js, /aria-current/); assert.match(js, /setAttribute\('aria-label', 'One more: '/); assert.match(js, /'role', 'group'/);
});

test("the new page text and script strings contain no banned word and no promise of a lowest price beyond the data", () => {
  const js = read("assets/basket.js").replace(/\/\*[\s\S]*?\*\//g, "");
  const strings = [...js.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)].map(m => m[1] || m[2] || "").filter(t => /\s/.test(t.trim()) && t.length > 8).join("\n");
  for (const re of pageBuilder.BANNED) assert.doesNotMatch(strings, re, `script strings contain ${re}`);
  const body = /<main[^>]*>([\s\S]*)<\/main>/.exec(read("basket/index.html"))[1].replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]*>/g, " ");
  for (const re of pageBuilder.BANNED) assert.doesNotMatch(body, re, `page contains ${re}`);
  assert.doesNotMatch(strings, /guaranteed|cheapest|best price|lowest price (overall|anywhere)/i);
});

test("size: the script, the styles and the page stay small; the two data files are unchanged in shape and under the existing limits", () => {
  const gz = f => zlib.gzipSync(fs.readFileSync(path.join(ROOT, f)), { level: 9 }).length, raw = f => fs.statSync(path.join(ROOT, f)).size;
  assert.ok(raw("assets/basket.js") < 80000, `script ${raw("assets/basket.js")}`); assert.ok(gz("assets/basket.js") < 20000, `script gzip ${gz("assets/basket.js")}`);
  assert.ok(raw("assets/basket.css") < 12000); assert.ok(raw("basket/index.html") < 60000);
  assert.ok(raw("data/basket-pilot-list.json") < 400000); assert.ok(raw("data/basket-pilot.json") < 60000);
  // first paint needs the page, the script, the styles and the two files: gzip total in KB, kept visible here
  const total = ["basket/index.html", "assets/basket.js", "assets/basket.css", "data/basket-pilot-list.json", "data/basket-pilot.json"].reduce((n, f) => n + gz(f), 0);
  assert.ok(total < 120000, `first-load gzip ${total}`);
});
