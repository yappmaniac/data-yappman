"use strict";
// My lists on /basket/ (31 December 2026): named lists in the visitor's own browser, "then and now", items that are gone, links with a name, the file.
//   node --test docs/release/basket-lists.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const B = require("../../assets/basket.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const JS = read("assets/basket.js"), HTML = read("basket/index.html"), LIVE = JSON.parse(read("data/basket-pilot-list.json"));
const O = more => ({ shop: null, schemes: { tesco: false, sainsburys: false }, includeDiff: false, ...more });
// invented items and prices
const cell = (id, sz = 500, su = "g", q = "o") => ({ id, name: "Test", pack: "", url: "", q, sz, su });
const item = (n, name, cells) => ({ n, id: "i" + n, g: "cupboard", s: "tins", name, kind: "o", cells });
const LIST = (items, retired = []) => ({ groups: [{ id: "cupboard", name: "Cupboard", subs: [{ id: "tins", name: "Tins" }] }], items, retired });
const I1 = item(1, "Baked beans, 500 g", { aldi: cell("a1"), tesco: cell("t1") }), I2 = item(2, "Penne, 500 g", { aldi: cell("a2"), tesco: cell("t2") }), I3 = item(3, "Tomato soup, 500 g", { aldi: cell("a3"), tesco: cell("t3") }),
  I4 = item(4, "Large baked beans, 1 kg", { aldi: cell("a4", 1000), tesco: cell("t4", 1000) }), I5 = item(5, "Reduced sugar baked beans, 500 g", { tesco: cell("t5") }), I6 = item(6, "Baked beans, pack of 4", { tesco: cell("t6", 2000) }), I7 = item(7, "Baked beans in chilli sauce, 500 g", { tesco: cell("t7") });
const DAY = (d, cells) => ({ readTo: `${d}T06:15Z`, readFrom: `${d}T05:45Z`, asOf: Object.fromEntries(B.ALL_SHOPS.map(s => [s, `${d}T06:15Z`])), cells });
const at = d => Date.parse(`${d}T09:00Z`);
const P1 = DAY("2026-12-31", { 1: { aldi: { p: 50 }, tesco: { p: 60, m: 45 } }, 2: { aldi: { p: 70 }, tesco: { p: 80 } }, 3: { aldi: { p: 90 }, tesco: { p: 95 } }, 4: { aldi: { p: 100 }, tesco: { p: 110 } } });
const L1 = LIST([I1, I2, I3, I4]);
const kept = (list, prices, picks, opts, now) => { const items = B.keptItems(list, picks); return { id: "k1", name: "Weekly shop", items, last: B.snapshot(list, prices, items.map(i => i.n), opts, now), prev: null }; };
const K = kept(L1, P1, { 1: 2, 2: 1, 3: 1 }, O(), at("2026-12-31"));

test("a kept list holds number, quantity, name and place of each item, and the counted prices of the day with product and size", () => {
  assert.deepStrictEqual(K.items[0], { n: 1, q: 2, name: "Baked beans, 500 g", g: "cupboard", s: "tins" });
  assert.deepStrictEqual(K.last.p[1], { aldi: [50, "a1", 500, "g", 0, 0], tesco: [60, "t1", 500, "g", 0, 0] }); assert.deepStrictEqual(K.last.basis, [0, 0, 0]);
  const d = B.snapshot(LIST([item(1, "x", { tesco: cell("t", 5, "g", "d") })]), P1, [1], O(), at("2026-12-31")); assert.deepStrictEqual(d.p[1], {}, "a price that does not count is not kept");
  assert.deepStrictEqual(B.snapshot(L1, P1, [1], O(), at("2027-01-04")).p[1], {}, "nothing is kept from prices more than two days old");
});
test("then and now: the same items, products, sizes, quantities and basis on both days; up and down by shop", () => {
  const P2 = DAY("2027-01-07", { 1: { aldi: { p: 55 }, tesco: { p: 60 } }, 2: { aldi: { p: 65 }, tesco: { p: 80 } }, 3: { aldi: { p: 90 }, tesco: { p: 99 } } });
  const r = B.compareAgain(L1, P2, K, K.last, at("2027-01-07"));
  assert.deepStrictEqual([r.shops.aldi.then, r.shops.aldi.now, r.shops.aldi.used], [260, 265, 3]); assert.deepStrictEqual([r.shops.tesco.then, r.shops.tesco.now], [295, 299]);
  assert.deepStrictEqual(r.up.map(x => [x.item.n, x.at.map(a => a.shop)]), [[1, ["aldi"]], [3, ["tesco"]]]); assert.deepStrictEqual(r.down.map(x => x.item.n), [2]);
  assert.strictEqual(r.shops.asda.used, 0); assert.ok(r.shops.asda.left.every(x => x.why === "never"));
});
test("the three cases of an item that is gone: off our list, no price at one shop, another product or size; each is left out of BOTH totals and named", () => {
  const L2 = LIST([I2, { ...I3, cells: { aldi: cell("a3", 400), tesco: cell("other") } }, I4], [1]);
  const P2 = DAY("2027-01-07", { 2: { aldi: { s: "x" }, tesco: { p: 80 } }, 3: { aldi: { p: 60 }, tesco: { p: 70 } } });
  const r = B.compareAgain(L2, P2, K, K.last, at("2027-01-07"));
  assert.deepStrictEqual(r.gone.map(g => g.name), ["Baked beans, 500 g"]); assert.deepStrictEqual(r.lost.map(x => [x.item.n, x.shops]), [[2, ["aldi"]]]);
  assert.deepStrictEqual(r.other[0].at, [{ shop: "aldi", size: true }, { shop: "tesco", size: false }]);
  assert.deepStrictEqual([r.shops.aldi.used, r.shops.aldi.then, r.shops.aldi.now], [0, 0, 0]); assert.deepStrictEqual([r.shops.tesco.used, r.shops.tesco.then, r.shops.tesco.now], [1, 80, 80]);
  assert.deepStrictEqual(r.shops.tesco.left.map(x => [x.name, x.why]), [["Baked beans, 500 g", "gone"], ["Tomato soup, 500 g", "other"]]); assert.ok(!r.up.length && !r.down.length);
});
test("every item of the list is in both totals or named as left out, at every shop, on the live list too", () => {
  const P = { ...P1, cells: {} }, picks = {}; LIVE.items.slice(0, 60).forEach((it, i) => { picks[it.n] = 1 + i % 3; P.cells[it.n] = Object.fromEntries(Object.keys(it.cells).map((s, j) => [s, (i + j) % 5 ? { p: 100 + i } : { s: "x" }])); });
  const k = kept(LIVE, P, picks, O(), at("2026-12-31")), P2 = { ...DAY("2027-01-07", {}), cells: {} }; for (const n in P.cells) P2.cells[n] = Object.fromEntries(Object.entries(P.cells[n]).map(([s, c], j) => [s, (n * 7 + j) % 6 ? c.p ? { p: c.p + 3 } : c : { s: "h" }]));
  const r = B.compareAgain(LIVE, P2, k, k.last, at("2027-01-07")); for (const s of B.SHOPS) assert.strictEqual(r.shops[s].used + r.shops[s].left.length, 60, s);
});
test("the basis of the earlier day is used for both days; a member price on one day only is marked; old prices are not compared", () => {
  const club = O({ schemes: { tesco: true, sainsburys: false } }), k = kept(L1, P1, { 1: 1 }, club, at("2026-12-31")); assert.deepStrictEqual(k.last.p[1].tesco, [45, "t1", 500, "g", 1, 0]);
  const P2 = DAY("2027-01-07", { 1: { aldi: { p: 50 }, tesco: { p: 60 } } }), r = B.compareAgain(L1, P2, k, k.last, at("2027-01-07")); assert.deepStrictEqual(r.up[0].at, [{ shop: "tesco", then: 45, now: 60, member: true, offer: false }]);
  const plain = B.compareAgain(L1, DAY("2027-01-07", { 1: { aldi: { p: 50 }, tesco: { p: 60, m: 40 } } }), K, K.last, at("2027-01-07")); assert.ok(!plain.up.concat(plain.down).some(x => x.item.n === 1), "without the tick a member price changes nothing");
  const old = B.compareAgain(L1, P2, k, k.last, at("2027-01-12")); assert.ok(old.shops.tesco.stale && old.shops.tesco.used === 0);
});
test("the earlier day: the last one, or the one before when the last is today's read; none on the first day", () => {
  assert.strictEqual(B.earlier(K, P1), null); assert.strictEqual(B.earlier(K, DAY("2027-01-07", {})), K.last);
  assert.strictEqual(B.earlier({ ...K, last: { ...K.last, at: "2027-01-07T06:15Z" }, prev: K.last }, DAY("2027-01-07", {})), K.last);
});
test("similar items: at most three, by the swap rule, also for an item that is off our list", () => {
  const L = LIST([I2, I4, I5, I6, I7]), P = DAY("2027-01-07", { 4: { aldi: { p: 1 }, tesco: { p: 1 } }, 5: { tesco: { p: 1 } }, 6: { tesco: { p: 1 } }, 7: { tesco: { p: 1 } } }), g = K.items[0];
  const x = B.instead(L, P, O(), g, null, at("2027-01-07")); assert.strictEqual(x.length, 3); assert.ok(x.every(i => /beans/.test(i.name)));
  assert.deepStrictEqual(B.instead(L, P, O(), g, "aldi", at("2027-01-07")).map(i => i.n), [4]); assert.deepStrictEqual(B.instead(L, P, O(), { n: 9, q: 1, name: "Zebra", g: "cupboard", s: "tins" }, null, at("2027-01-07")), []);
});
test("an offer on one day only is kept with the price and marked; a cell of five values reads as no offer", () => {
  const P2 = DAY("2027-01-07", { 1: { aldi: { p: 40, f: 1 }, tesco: { p: 60, f: 1 } } }), r = B.compareAgain(L1, P2, K, K.last, at("2027-01-07"));
  assert.deepStrictEqual(r.down[0].at, [{ shop: "aldi", then: 50, now: 40, member: false, offer: true }]); assert.deepStrictEqual(B.snapshot(L1, P2, [1], O(), at("2027-01-07")).p[1].aldi, [40, "a1", 500, "g", 0, 1]);
  assert.match(JS, /\(an offer was listed on one of the two days only\)/);
});
test("an aisle that could not be loaded: said so, no suggestion, in neither total, and the kept day is not written over", () => {
  const P2 = { ...DAY("2027-01-07", {}), missing: { cupboard: true } }, r = B.compareAgain(L1, P2, K, K.last, at("2027-01-07"));
  assert.strictEqual(r.unloaded, 1); assert.ok(r.shops.aldi.left.every(x => x.why === "unloaded")); assert.deepStrictEqual([r.lost, r.gone, r.up, r.down], [[], [], [], []]); assert.strictEqual(r.shops.aldi.used, 0);
  assert.match(JS.match(/function refresh\(k\) \{[\s\S]*?\n  \}/)[0], /if \(day > today \|\| data\.prices\.missing \|\|/); assert.match(JS, /could not be loaded just now; reload the page to try again\./);
});
test("suggestions are of the same kind or there are none", () => {
  for (const [a, b] of [["Baked beans, 400 g", "Branston baked beans in tomato sauce, 1.64 kg"], ["Spaghetti, 500 g", "Wholewheat spaghetti, 500 g"], ["Hellmann's mayonnaise, 400 g", "Mayonnaise, 500 ml"], ["Extra mature cheddar, 400 g", "Mature cheddar, 400 g"]]) assert.ok(B.sameKind(a, b) && B.sameKind(b, a), a + " / " + b);
  for (const [a, b] of [["Baked beans, 400 g", "Red kidney beans, 400 g"], ["Baked beans, 400 g", "Butter beans, 400 g tin"], ["Milk chocolate, 100 g", "Milk chocolate digestives, 300 g"], ["Salted butter, 250 g", "Peanut butter, 340 g"], ["Whole milk, 2 litres", "Skimmed milk, 2 litres"], ["", "Penne, 500 g"]]) assert.ok(!B.sameKind(a, b) && !B.sameKind(b, a), a + " / " + b);
  const live = { ...DAY("2027-01-07", {}), cells: Object.fromEntries(LIVE.items.map(i => [i.n, Object.fromEntries(Object.keys(i.cells).map(s => [s, { p: 100 }]))])) }, beans = LIVE.items.find(i => i.id === "baked-beans-400g"), rest = { ...LIVE, items: LIVE.items.filter(i => i !== beans) };
  const x = B.instead(rest, live, O(), { n: beans.n, q: 1, name: beans.name, g: beans.g, s: beans.s }, null, at("2027-01-07")); assert.ok(x.every(i => /baked beans/i.test(i.name)), x.map(i => i.name).join());
});
test("Keep changes can be undone; a list from a link does not come back after it was cleared, forgotten or kept; one button opens the panel at a time", () => {
  assert.match(JS, /change\(keepChanges, function/); assert.match(JS, /ui\.undo\.run = function \(\) \{ putKept\(before\); ui\.off = off; \}/); assert.strictEqual((JS.match(/dropLink\(\);/g) || []).length, 4);
  assert.doesNotMatch(JS, /Keep as a list/); assert.match(JS.replace(/\/\/.*$/gm, ""), /openLists\(\); \}\)\); s3\.appendChild\(t3\);/, "the heading and its button are put on the page"); assert.match(JS, /btn\('My lists', 'btn-outline bk-small-only'/); assert.match(JS, /btn\('All my lists', 'btn-outline bk-small-only'/);
});
test("adding one list to another adds the quantities up to the limit and changes neither list it was given", () => {
  const a = [{ n: 1, q: 15 }], b = [{ n: 1, q: 9 }, { n: 2, q: 1 }], r = B.addKept(a, b); assert.deepStrictEqual(r, [{ n: 1, q: 20 }, { n: 2, q: 1 }]); assert.strictEqual(a[0].q, 15);
});
test("names: 40 characters, no control, direction or hidden characters; a free name gets a number", () => {
  assert.strictEqual(B.cleanName("  Weekly\u202e \n shop\u0000 "), "Weekly shop"); assert.strictEqual(Array.from(B.cleanName("\ud83c\udf4e".repeat(60))).length, 40); assert.strictEqual(B.cleanName("a\ud800b"), "ab"); assert.strictEqual(B.cleanName({ toString: 1 }), ""); assert.deepStrictEqual(B.readKept('{"v":1,"lists":[{"name":{"toString":1},"items":[{"n":1,"q":1,"name":{"toString":1}}]}]}').lists, []);
  assert.strictEqual(B.freeName([{ name: "weekly shop" }, { name: "Weekly shop (2)" }], "Weekly shop"), "Weekly shop (3)"); assert.ok(Array.from(B.freeName([{ name: "x".repeat(40) }], "x".repeat(40))).length <= 40);
});
test("what is read back is checked piece by piece: a good list comes back the same, a bad one is dropped, unreadable text is never written over", () => {
  assert.deepStrictEqual(B.readKept(JSON.stringify({ v: 1, open: "k1", lists: [K] })), { v: 1, open: "k1", lists: [K] });
  assert.deepStrictEqual(B.readKept(null), { v: 1, open: null, lists: [] }); for (const t of ["{", "[]", '{"v":2,"lists":[]}', '"x"']) assert.strictEqual(B.readKept(t).bad, true, t);
  const evil = B.readKept(JSON.stringify({ v: 1, open: "nope", lists: [null, { name: "", items: K.items }, { name: "A", items: [{ n: -1, q: 1 }, { n: 1, q: 99 }, { n: 2, q: 1, name: "<b>x</b>", g: "../x" }, { n: 2, q: 5 }], last: { at: "yesterday" }, prev: { at: "2026-12-31T06:15Z", basis: [0, 0, 0], p: { 2: { tesco: ["1", "a", 1, "g"], aldi: [5, "a", 1, "g", 7] }, __proto__: 1 } } }] }));
  assert.strictEqual(evil.lists.length, 1); assert.strictEqual(evil.open, null); assert.deepStrictEqual(evil.lists[0].items, [{ n: 2, q: 1, name: "<b>x</b>", g: "", s: "" }]); assert.strictEqual(evil.lists[0].last, null); assert.deepStrictEqual(evil.lists[0].prev.p[2], { aldi: [5, "a", 1, "g", 0, 0] });
  assert.strictEqual(B.readKept(JSON.stringify({ v: 1, lists: Array.from({ length: 30 }, (_, i) => ({ ...K, id: "k" + i })) })).lists.length, 20);
  assert.match(JS, /if \(!remember\(\) \|\| kept\(\)\.bad\) return false;/);
});
test("links: a named link carries the list and the name; old links read as before; an unknown number is counted, not guessed; a broken name or link is refused", () => {
  const h = B.encodeNamed({ 1: 2, 2: 1 }, O(), "Mum's ~ week (á)"); assert.match(h, /^#v3\.v1\.[0-9a-z]+~000~[A-Za-z0-9%._-]+$/);
  const d = B.decodeNamed(h, L1); assert.deepStrictEqual(d.picks, { 1: 2, 2: 1 }); assert.strictEqual(d.name, "Mum's ~ week (á)");
  assert.deepStrictEqual(B.decodeNamed(B.encodeShare({ 1: 2 }, O()), L1), B.decodeShare(B.encodeShare({ 1: 2 }, O()), L1)); assert.strictEqual(B.decodeNamed(B.encodeNamed({ 1: 1, 99: 1 }, O({ shop: "tesco" }), "x"), L1).unknown, 1);
  assert.strictEqual(B.decodeNamed("#v3.v1.012~000~%zz", L1).name, ""); assert.strictEqual(B.decodeNamed("#v3.v9.012~000~x", L1), null); assert.strictEqual(B.decodeShare(h, L1), null);
  assert.ok(B.decodeNamed(B.encodeNamed({ 1: 1 }, O(), "\ud83c\udf4e".repeat(40)), L1).name.length === 80);
});
test("the name in a link leaves the address before any other script, and the counter's script comes after", () => {
  const i = HTML.indexOf('location.hash.slice(0,4)==="#v3."'); assert.ok(i > 0 && i < HTML.indexOf("cloud.umami.is") && i < HTML.indexOf("/assets/basket.js"));
});
test("the counter leaves out the part of the address after the #: on the shop page only, put there by the builder, and the privacy page says so for as long as the tag does", () => {
  const { build, OUT, FILES } = require("./build-basket-page.js"), tag = h => h.match(/<script[^>]*cloud\.umami\.is[^>]*>/g) || [], files = build(ROOT), on = / data-exclude-hash="true"/;
  for (const f of FILES) for (const h of [files.get(f), read(f)]) { assert.strictEqual(tag(h).length, 1, f); assert.strictEqual(on.test(tag(h)[0]), f === OUT, f); }
  assert.match(tag(HTML)[0], /data-website-id="[0-9a-f-]{36}" data-domains="data\.yappman\.com" data-exclude-hash="true" data-do-not-track="true"/, "the rest of the tag is the site's own");
  const p = read("privacy/index.html"), entry = p.match(/<li><strong>The basket check\.<\/strong>.*<\/li>/)[0], says = /our analytics is set to leave it out of the addresses it records on the Basket check page/;
  assert.strictEqual(says.test(entry), on.test(tag(HTML)[0]), "the sentence and the tag go together"); assert.doesNotMatch(entry, /analytics may record/);
  const since = entry.match(/A copy of the page from before this change \((\d{1,2} \w+ \d{4})\) did not do this/); assert.ok(since, "what an older copy of the page does is said");
  assert.ok(p.includes(`<li>${since[1]}: the basket check: what the page keeps in your browser when you keep several lists`), "the date is the one of the change log");
});
test("a list from a link that was just kept is also the remembered trolley, so a reload shows that list and not the one before it", () => {
  assert.match(JS.match(/function keepNew\(name, only\) \{[\s\S]*?\n  \}\n/)[0], /if \(!putKept\(st\)\) return FULL;\n    ui\.list = l\.id; ui\.off = \{\}; dropLink\(\); save\(\);/);
});
test("consent: nothing is written without the box; unticking and Forget take the lists away; the one list of the old page keeps its key and its form", () => {
  assert.match(JS, /function putKept\(st\) \{ if \(!remember\(\)/); assert.strictEqual((JS.match(/localStorage\.setItem\(LKEY/g) || []).length, 2, "putKept, and the undo of unticking"); assert.match(JS, /localStorage\.setItem\(KEY, JSON\.stringify\(\{ picks: picks, opts: opts, seen: seenNow\(\) \}\)\)/);
  assert.match(JS.match(/function forget\(\)[^\n]*/)[0], /removeItem\(LKEY\)/); assert.match(JS.match(/function consentChanged\(\) \{[\s\S]*?\n  \}\n/)[0], /localStorage\.removeItem\(LKEY\)/); assert.strictEqual(B.LISTS.key, "yd-basket-lists-v1"); assert.strictEqual(B.LISTS.max, 20);
});
test("decision of 31 December: no word and no code that moves a list to a supermarket", () => {
  assert.doesNotMatch(JS + HTML, /shop this list|send (it|your list|the list) to|transfer|add to (their|the shop)/i);
});
