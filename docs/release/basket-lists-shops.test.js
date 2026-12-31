"use strict";
// My lists when the shops change: a list kept before Morrisons joins, one kept with five shops, and both after a shop is taken off; a day without a Morrisons read;
// links and files from before.   node --test docs/release/basket-lists-shops.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { webcrypto } = require("crypto");
const B = require("../../assets/basket.js");
const pilot = require("./build-basket-pilot.js");
const ROOT = path.resolve(__dirname, "../.."), read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const LIVE = JSON.parse(read(pilot.LIST)), FOUR = pilot.MAIN, FIVE = pilot.SHOPS, M = "morrisons";
// the live list with four shops, or with an invented Morrisons product at every item but every fifth; and without the shops taken off
const shopList = (shops, removed = []) => { const l = JSON.parse(JSON.stringify(LIVE)); l.shops = shops; l.removedShops = removed;
  for (const it of l.items) { delete it.cells[M]; if (shops.includes(M) && it.n % 5) it.cells[M] = { id: String(700000 + it.n), name: `Morrisons ${it.n}`, pack: "1", url: `https://groceries.morrisons.com/products/x/${700000 + it.n}`, q: "o", sz: 500, su: "g" }; for (const s of removed) delete it.cells[s]; } return l; };
// a day's prices: every product at 100 pence and its item number, plus more[shop]; skip = shops with no row that day
const dayOf = (list, d, more = {}, skip = []) => { const shops = list.shops.filter(s => !list.removedShops.includes(s)); return { readFrom: `${d}T04:40Z`, readTo: `${d}T06:15Z`, asOf: Object.fromEntries(shops.filter(s => !skip.includes(s)).map(s => [s, `${d}T06:15Z`])),
  cells: Object.fromEntries(list.items.map(it => [it.n, Object.fromEntries(Object.keys(it.cells).map(s => [s, skip.includes(s) ? { s: "x" } : { p: 100 + it.n + (more[s] || 0) }]))])) }; };
const now = d => Date.parse(d + "T09:00Z"), O = { shop: null, schemes: { tesco: false, sainsburys: false }, includeDiff: false };
const items = LIVE.items.filter(i => FOUR.every(s => i.cells[s] && "so".includes(i.cells[s].q)) && i.n % 5).slice(0, 4), picks = Object.fromEntries(items.map((i, k) => [i.n, k + 1]));
const use = l => B.setRemoved(l.removedShops, l.shops), keep = (list, prices, d) => { use(list); const it = B.keptItems(list, picks); return { id: "k1", name: "Weekly shop", items: it, last: B.snapshot(list, prices, it.map(i => i.n), O, now(d)), prev: null }; };
// as a visitor's browser gives it back: the text is written with the shops of one day and read with those of another
const later = (k, list) => { use(list); return B.readKept(JSON.stringify({ v: 1, open: "k1", lists: [k] })).lists[0]; };
const again = (k, list, prices, d) => { use(list); return B.compareAgain(list, prices, k, B.earlier(k, prices), now(d)); };
const L4 = shopList(FOUR), L5 = shopList(FIVE), OFF = shopList(FIVE, [M]), NO_ASDA = shopList(FIVE, ["asda"]), sum = items.reduce((t, i, k) => t + (100 + i.n) * (k + 1), 0), units = 1 + 2 + 3 + 4;
test.after(() => B.setRemoved(LIVE.removedShops, LIVE.shops));

test("a list kept before Morrisons joins: it opens, the four shops are compared like for like, Morrisons has no 'then', and nothing rises or falls because of it", () => {
  const k = later(keep(L4, dayOf(L4, "2027-01-06"), "2027-01-06"), L5), r = again(k, L5, dayOf(L5, "2027-01-08", { tesco: 7 }), "2027-01-08");
  assert.strictEqual(k.items.length, 4);
  for (const s of FOUR) assert.deepStrictEqual([r.shops[s].used, r.shops[s].then, r.shops[s].now, r.shops[s].fresh], [4, sum, sum + (s === "tesco" ? 7 * units : 0), false], s);
  assert.deepStrictEqual([r.shops[M].used, r.shops[M].then, r.shops[M].now, r.shops[M].fresh], [0, 0, 0, true]);
  assert.deepStrictEqual([...new Set(r.up.flatMap(x => x.at.map(a => a.shop)))], ["tesco"]); assert.deepStrictEqual([r.down, r.lost, r.other, r.gone], [[], [], [], []]);
});
test("a list kept with five shops: Morrisons is compared like the others; after Morrisons, or another shop, is taken off its kept prices are gone and the rest stays the same", () => {
  const kept = keep(L5, dayOf(L5, "2027-01-08"), "2027-01-08"), P = l => dayOf(l, "2027-01-11", { [M]: 3 });
  const r = again(later(kept, L5), L5, P(L5), "2027-01-11"); assert.deepStrictEqual([r.shops[M].used, r.shops[M].then, r.shops[M].now], [4, sum, sum + 3 * units]); assert.strictEqual(r.up.length, 4);
  for (const [list, gone] of [[OFF, M], [NO_ASDA, "asda"]]) for (const from of [kept, keep(L4, dayOf(L4, "2027-01-08"), "2027-01-08")]) {
    const k = later(from, list), x = again(k, list, P(list), "2027-01-11"), left = FIVE.filter(s => s !== gone);
    assert.ok(!JSON.stringify(k).includes(`"${gone}"`), `${gone}: no price of it is left in what the browser keeps next`); assert.deepStrictEqual(Object.keys(x.shops), left);
    for (const s of left) if (s !== M) assert.deepStrictEqual([x.shops[s].used, x.shops[s].then, x.shops[s].now], [4, sum, sum], s);
    assert.deepStrictEqual([x.down, x.lost, x.other, x.gone], [[], [], [], []]); assert.ok(x.up.every(u => u.at.every(a => a.shop === M && gone !== M && from === kept)));
  }
});
test("a day on which Morrisons was not read: said once for the shop; no item is called 'no price today', nothing is offered in its place, and no old price stands as today's", () => {
  const k = keep(L5, dayOf(L5, "2027-01-09"), "2027-01-09"), sun = dayOf(L5, "2027-01-10", { aldi: -5 }, [M]), r = again(k, L5, sun, "2027-01-10");
  assert.deepStrictEqual([r.shops[M].unread, r.shops[M].used, r.shops[M].now, r.shops[M].then], [true, 0, 0, 0]); assert.ok(r.shops[M].left.every(x => x.why === "unread")); assert.strictEqual(r.shops[M].left.length, 4);
  assert.deepStrictEqual(r.lost, []); assert.strictEqual(r.down.length, 4); assert.ok(r.down.every(x => x.at.every(a => a.shop === "aldi")));
  const one = JSON.parse(JSON.stringify(dayOf(L5, "2027-01-11"))); one.cells[items[0].n][M] = { s: "x" }; const m = again(k, L5, one, "2027-01-11"); assert.deepStrictEqual(m.lost.map(x => [x.item.n, x.shops]), [[items[0].n, [M]]], "one missing price is still named");
});
test("the last day with Morrisons stays kept over a day without it, for two days at most, so Monday is compared with Saturday; without such a day every day is kept as before", () => {
  const sat = keep(L5, dayOf(L5, "2027-01-09"), "2027-01-09").last, on = d => dayOf(L5, d, {}, [M]); use(L5);
  assert.strictEqual(B.keepsDay(sat, on("2027-01-10")), true); assert.strictEqual(B.keepsDay(sat, on("2027-01-11")), true); assert.strictEqual(B.keepsDay(sat, on("2027-01-12")), false, "a shop that stays away does not hold the others back");
  assert.strictEqual(B.keepsDay(sat, dayOf(L5, "2027-01-11")), false); assert.strictEqual(B.keepsDay(null, on("2027-01-10")), false); assert.strictEqual(B.keepsDay(keep(L4, dayOf(L4, "2027-01-09"), "2027-01-09").last, on("2027-01-10")), false);
  const js = read("assets/basket.js").match(/function refresh\(k\) \{[\s\S]*?\n  \}/)[0]; assert.match(js, /B\.keepsDay\(k\.last, data\.prices\)/);
});
test("links and files from before: a list, a shop and a name copied with four shops open the same with five; with Morrisons as the shop a link falls back to all shops once it is taken off", () => {
  use(L4); const made = FOUR.map(s => [s, B.encodeShare(picks, { ...O, shop: s }), B.encodeNamed(picks, { ...O, shop: s }, "Mum's list")]), plain = B.encodeShare(picks, O), file = JSON.stringify({ v: 1, open: "k1", lists: [keep(L4, dayOf(L4, "2027-01-06"), "2027-01-06")] });
  for (const list of [L5, OFF]) { use(list); for (const [s, h, n] of made) { assert.deepStrictEqual([B.decodeNamed(h, list).opts.shop, B.decodeNamed(n, list).opts.shop, B.decodeNamed(n, list).name], [s, s, "Mum's list"]); assert.deepStrictEqual(B.decodeNamed(h, list).picks, picks); } assert.deepStrictEqual(B.decodeNamed(plain, list).picks, picks); assert.deepStrictEqual(B.readKept(file), JSON.parse(file), "a file from before reads the same"); }
  use(L5); const m = B.encodeNamed(picks, { ...O, shop: M }, "x"); assert.strictEqual(B.decodeNamed(m, L5).opts.shop, M);
  use(NO_ASDA); assert.strictEqual(B.decodeNamed(made[1][1], NO_ASDA).opts.shop, null); assert.deepStrictEqual(B.decodeNamed(made[1][1], NO_ASDA).picks, picks); assert.strictEqual(B.decodeNamed(made[3][1], NO_ASDA).opts.shop, "tesco");
  use(OFF); assert.strictEqual(B.decodeNamed(m, OFF).opts.shop, null); assert.deepStrictEqual(B.decodeNamed(m, OFF).picks, picks);
});
// the sentences of the panel, from the page code itself
test("the panel: a new shop, and a shop not read today, have a dash and one sentence of their own, and are not listed item by item", () => {
  const js = read("assets/basket.js"), src = js.match(/  function shopThenNow\(c, then, today\) \{[\s\S]*?\n  \}\n/)[0], f = new Function("B", "moreLess", src + "return shopThenNow;")(B, (a, b) => b > a ? "more" : "the same");
  assert.deepStrictEqual(f({ used: 0, fresh: true }, "6 Jan 2027", "8 Jan 2027"), [["-"], ["-", "nothing to compare: no price kept from 6 Jan 2027"]]); assert.deepStrictEqual(f({ used: 0, unread: true, fresh: false }, "9 Jan 2027", "10 Jan 2027"), [["-"], ["-", "not read on 10 Jan 2027"]]);
  assert.deepStrictEqual(f({ used: 0, stale: true }, "a", "b"), [["-"], ["-", "not shown: prices more than two days old"]]); assert.deepStrictEqual(f({ used: 0 }, "a", "b"), [["-"], ["-", "nothing to compare"]]); assert.deepStrictEqual(f({ used: 2, then: 100, now: 120 }, "a", "b"), [["£1.00"], ["£1.20", "more"]]);
  assert.match(js, /shopThenNow\(c, then, today\)/); assert.match(js, /r\.shops\[s\]\.left\.length && !r\.shops\[s\]\.stale && !r\.shops\[s\]\.unread && !r\.shops\[s\]\.fresh/);
});
test("the privacy page names no shop and no number of shops in what the browser keeps, so it holds with four, five or fewer", () => {
  const entry = read("privacy/index.html").match(/<li><strong>The basket check\.<\/strong>.*<\/li>/)[0].replace(/<[^>]*>/g, "");
  assert.doesNotMatch(entry, /Aldi|Asda|Morrisons|Sainsbury|Tesco|(two|three|four|five|all) shops/); assert.match(entry, /the prices on up to two days with the shop, the product number, the pack size/);
  const k = keep(L5, dayOf(L5, "2027-01-09"), "2027-01-09"); assert.deepStrictEqual(Object.keys(k).sort(), ["id", "items", "last", "name", "prev"]); assert.deepStrictEqual(k.last.p[items[0].n][M].length, 6, "shop, product number, size and unit, price, member price, offer: as the page says");
});
