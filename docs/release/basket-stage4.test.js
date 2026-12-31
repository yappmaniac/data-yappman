"use strict";
// Stage 4 (b) return visit and (c) new items: node --test docs/release/basket-stage4.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const B = require("../../assets/basket.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const LIVE = JSON.parse(read("data/basket-pilot-list.json")), PRICES = JSON.parse(read("docs/release/fixtures/basket-pilot-16dec-t4-frozen.json"))   /* a frozen copy of the 16 Dec price file: the live data/basket-pilot.json changes every day */;
B.setRemoved([]);

test("(c) an item added after the last read says 'New: first price after the next daily read', not 'No price read'; after a read on or after its date it is an ordinary unread cell", () => {
  const it = LIVE.items.find(i => i.a), shop = Object.keys(it.cells)[0];
  const before = Object.assign({}, PRICES, { readTo: "2026-12-16T05:50Z", cells: Object.assign({}, PRICES.cells, { [it.n]: { [shop]: { s: "x" } } }) });
  const ci = B.cellInfo(it, shop, before, {}, "16 Dec 2026");
  assert.strictEqual(ci.state, "none"); assert.strictEqual(ci.isNew, true); assert.strictEqual(ci.counts, false);
  assert.strictEqual(ci.text, "New: first price after the next daily read.");
  const after = Object.assign({}, before, { readTo: it.a + "T05:50Z" });
  const c2 = B.cellInfo(it, shop, after, {}, "17 Dec 2026");
  assert.strictEqual(c2.isNew, undefined); assert.strictEqual(c2.text, "No price read on 17 Dec 2026.");
  const priced = Object.assign({}, before, { cells: Object.assign({}, before.cells, { [it.n]: { [shop]: { p: 150 } } }) });
  assert.strictEqual(B.cellInfo(it, shop, priced, {}, "x").state, "priced");     // a price always wins
  const old = LIVE.items.find(i => !i.a);
  assert.strictEqual(B.isNewItem(old, before), false);
});

test("(c) never-read items are counted apart: the live list's 319 never-read items (74 of tranche 3 dated 17 Dec, 245 of tranche 4 dated 21 Dec, the day of their first read) are 'new' until a read of that date, and 'no price read today' does not count them", () => {
  const before = Object.assign({}, PRICES, { readTo: "2026-12-16T05:50Z" });
  const f = B.newItems(LIVE, before);
  assert.strictEqual(f.n, LIVE.items.filter(i => i.a).length); assert.strictEqual(f.n, 319); assert.strictEqual(f.a, "2026-12-21");
  const mid = Object.assign({}, PRICES, { readTo: "2026-12-17T05:50Z" });
  assert.strictEqual(B.newItems(LIVE, mid).n, 245);
  const after = Object.assign({}, PRICES, { readTo: "2026-12-21T05:50Z" });
  assert.strictEqual(B.newItems(LIVE, after).n, 0);
  const js = read("assets/basket.js");
  assert.match(js, /var fresh = B\.newItems\(data\.list, p\), lost = [^;]*; none = |var fresh = B\.newItems\(data\.list, p\), lost = [\s\S]*?none = n - priced - fresh\.n - lost;/);
  assert.match(js, /after the next daily read\. '/);
});

test("(c) a trolley holding only new items shows 'not priced', never £0.00, and the new cells are not on any shelf or 'lowest'", () => {
  const before = Object.assign({}, PRICES, { readTo: "2026-12-16T05:50Z" });
  const it = LIVE.items.find(i => i.a), r = B.compute(LIVE, before, { [it.n]: 1 }, { schemes: {}, includeDiff: false }, Date.parse("2026-12-16T09:00Z"));
  for (const s of Object.keys(it.cells)) if (r.per[s] || s !== "morrisons") assert.strictEqual(r.per[s].priced, 0);
  assert.notStrictEqual(r.mark.kind, "lowest");
  const v = B.itemView(it, before, { schemes: {}, includeDiff: false }, Date.parse("2026-12-16T09:00Z"));
  assert.strictEqual(v.low, null);
});

test("(b) return visit: opens on the trolley, one line, only the totals are kept, the same single storage key, a Forget button, no network", () => {
  const js = read("assets/basket.js");
  assert.match(js, /if \(!shared && B\.units\(picks\) && remember\(\)\) \{ ui\.view = 'trolley'; ui\.returned = true; \}/);
  assert.match(js, /'Your list from your last visit: '/);
  assert.match(js, /seen: seenNow\(\)/);
  assert.match(js, /function seenNow\(\) \{ if \(!data \|\| !B\.units\(picks\)\) return null;/);
  assert.match(js, /btn\('Forget my list on this device', 'btn-outline', forget\)/);
  assert.match(js, /function forget\(\) \{ try \{ localStorage\.removeItem\(KEY\); \}/);
  assert.strictEqual((js.match(/KEY = 'yd-basket-v1'/g) || []).length, 1);          // still the one key
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1);                        // and no new network call
  // only counts and pence are kept in `seen`: no product names, no ids
  const seen = js.match(/function seenNow\(\)[^\n]*/)[0];
  assert.doesNotMatch(seen, /\.name|\.id\b|url/);
  assert.doesNotMatch(js, /'[^'\n]*\b(saved)\b[^'\n]*'/);          // no "saved" wording in strings
});

test("(b) security read notes: stored totals are validated on load (a malformed value is dropped, never thrown on), and Forget shows for a remembered list even when no line survives", () => {
  const js = read("assets/basket.js");
  assert.match(js, /ui\.back = validSeen\(s\.seen\);/);
  const src = js.match(/function validSeen\(x\) \{[\s\S]*?\n  \}\r?\n/)[0];
  const validSeen = new Function("S", src + "; return validSeen;")(["aldi", "asda", "sainsburys", "tesco"]);
  const good = { at: "2026-12-16T05:45Z", t: { aldi: [0, 0, 1], asda: [250, 1, 1], sainsburys: [285, 1, 1], tesco: [265, 1, 1] } };
  assert.strictEqual(validSeen(good), good);
  for (const bad of [null, undefined, "x", 5, {}, { at: "garbage", t: good.t }, { at: "2026-13-45T99:99Z", t: good.t }, { at: good.at }, { at: good.at, t: "x" },
    { at: good.at, t: { aldi: [0, 0, 1] } }, { at: good.at, t: { ...good.t, asda: [1, 2] } }, { at: good.at, t: { ...good.t, asda: ["1", 1, 1] } }, { at: good.at, t: { ...good.t, asda: [-1, 1, 1] } },
    { at: good.at, t: { ...good.t, asda: [NaN, 1, 1] } }, { at: good.at, t: { ...good.t, asda: [1e999, 1, 1] } }]) assert.strictEqual(validSeen(bad), null, JSON.stringify(bad));
  assert.match(js, /if \(!L\.length\) \{[\s\S]{0,400}remember\(\) && \(Object\.keys\(picks\)\.length \|\| kept\(\)\.lists\.length[\s\S]{0,200}forgetButton\(\)/);
});

test("the privacy line on the same branch names what is stored: the date of the prices, and for My lists the name, the items, the prices and the settings", () => {
  const p = read("privacy/index.html");
  assert.match(p, /the total of your list at each shop and the date of those prices;/); assert.doesNotMatch(p, /amounts, counts and a date only, no product names/);
  assert.match(p, /\(20 at most\), it also keeps which list is open and, for each list, the name you give it, the names, quantities and place on our list of its items, and the prices on up to two days with the shop, the product number, the pack size, whether it was a member price or an offer was listed, and the price settings that applied/);
  assert.match(p, /a link copied under &ldquo;My lists&rdquo; also holds the name of the list\./); assert.match(p, /list totals and their date from your last visit/);
});
