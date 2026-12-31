"use strict";
// The page's price history and last-week shelf (client side): built from the real builder's own output over 2, 8 and 9 daily runs. Invented prices; no network.
//   node --test docs/release/basket-history-ui.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const pilot = require("./build-basket-pilot.js");
const B = require("../../assets/basket.js");
const ROOT = path.resolve(__dirname, "../..");
const list = pilot.loadList(ROOT);
const cells = [];
for (const it of list.items) for (const [shop, c] of Object.entries(it.cells)) cells.push({ it, shop, c });
const day = n => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);
function rowsFor(n, price, member) {
  const at = `${day(n)}T05:50:00.000Z`;
  return cells.map(x => { const p = price(x, n); return { retailerProductId: x.c.id, retailer: x.shop, name: x.c.name, price: p === null ? null : p / 100,
    loyaltyPrice: member && (x.shop === "tesco" || x.shop === "sainsburys") && p ? (p - 10) / 100 : null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: at }; });
}
const some = cells.find(x => x.shop === "tesco"), other = cells.find(x => x.shop === "tesco" && x.it.n !== some.it.n);
const falling = (x, n) => (x === some ? 1000 - n * 10 : 100 + (x.it.n % 50) * 10);
function runDays(count, price, member) { let prev = null; for (let n = 0; n < count; n++) prev = pilot.build(ROOT, rowsFor(n, price, member), prev); return prev; }
const at = (out, shop) => Date.parse(out.asOf[shop].slice(0, 10) + "T09:00:00Z");

test("no earlier day (first run), or a file with no history: no price history and nothing else changes", () => {
  const one = runDays(1, falling);
  assert.strictEqual(B.priceHistory(some.it, "tesco", one), null);
  assert.strictEqual(B.priceHistory(some.it, "tesco", Object.assign({}, one, { hd: [] })), null);
});

test("1 earlier day (second run): a history of two points, today's and one earlier, worded with '1 earlier day'", () => {
  const out = runDays(2, falling), h = B.priceHistory(some.it, "tesco", out);
  assert.deepStrictEqual(h.pts.map(x => [x.d, x.p]), [[day(0), 1000], [day(1), 990]]);
  assert.strictEqual(h.read, 1); assert.strictEqual(h.same, false);
  assert.strictEqual(B.historyText(h), "Regular price: £9.90 today; £10.00 on the 1 earlier day we read it.");
  const s = B.priceHistory(other.it, "tesco", out);
  assert.strictEqual(B.historyText(s), "Regular price: " + B.fmt(s.today) + " today, the same on the 1 earlier day we read it.");
  assert.deepStrictEqual(B.lastWeekItems(list, out, "tesco", B.FLAGS, at(out, "tesco")), [], "one day is not a week: no shelf");
});

test("5 earlier days (six runs): no last-week price yet, so no shelf; 6 earlier days (seven runs): the builder takes a read 6 days back, the shelf appears; 7 earlier days: exactly a week back", () => {
  const five = runDays(6, falling);
  assert.strictEqual(five.lastWeek, undefined); assert.strictEqual(B.priceHistory(some.it, "tesco", five).read, 5);
  assert.deepStrictEqual(B.lastWeekItems(list, five, "tesco", B.FLAGS, at(five, "tesco")), []);
  const six = runDays(7, falling);
  assert.strictEqual(B.priceHistory(some.it, "tesco", six).read, 6);
  assert.deepStrictEqual(B.lastWeekItems(list, six, "tesco", B.FLAGS, at(six, "tesco")).map(i => i.n), [some.it.n]);
  const out = runDays(8, falling), h = B.priceHistory(some.it, "tesco", out);
  assert.strictEqual(h.pts.length, 8); assert.strictEqual(h.read, 7);
  assert.deepStrictEqual(h.pts.map(x => x.p), [1000, 990, 980, 970, 960, 950, 940, 930]);
  assert.strictEqual(h.lo, 940); assert.strictEqual(h.hi, 1000);          // the earlier days only: today's £9.30 is not in the range
  assert.match(B.historyText(h), /on the 7 earlier days we read it, between £9\.40 and £10\.00\.$/);
  assert.deepStrictEqual(B.lastWeekItems(list, out, "tesco", B.FLAGS, at(out, "tesco")).map(i => i.n), [some.it.n]);
});

test("8 earlier days (nine runs, the most the file keeps): eight earlier points; the shelf lists the item that fell and nothing else", () => {
  const out = runDays(9, falling), h = B.priceHistory(some.it, "tesco", out);
  assert.strictEqual(h.pts.length, 9); assert.strictEqual(h.read, 8);
  assert.strictEqual(h.today, 920);
  const shelf = B.lastWeekItems(list, out, "tesco", B.FLAGS, at(out, "tesco"));
  assert.deepStrictEqual(shelf.map(i => i.n), [some.it.n]);
  const c = out.cells[some.it.n].tesco; assert.ok(c.l > c.p);
  assert.deepStrictEqual(B.lastWeekItems(list, out, "tesco", B.FLAGS, at(out, "tesco") + 3 * 86400000), [], "a read more than two days old shows no shelf");
  assert.strictEqual(B.priceHistory(other.it, "tesco", out).same, true);
});

test("a day with no read is a gap ('no read'), not a price; member prices never enter the history; unpriced and mismatched cells show none", () => {
  const price = (x, n) => (n === 3 && x.shop === "tesco" ? null : falling(x, n));                    // Tesco gave no price on day 3
  const out = runDays(6, price, true), h = B.priceHistory(some.it, "tesco", out);
  assert.deepStrictEqual(h.pts.map(x => x.p), [1000, 990, 980, 0, 960, 950]);
  assert.strictEqual(h.read, 4);
  const withMember = runDays(3, falling, true), m = B.priceHistory(some.it, "tesco", withMember);
  assert.deepStrictEqual(m.pts.map(x => x.p), [1000, 990, 980], "the regular price only, though a member price is read every day");
  const broken = JSON.parse(JSON.stringify(withMember)); broken.cells[some.it.n].tesco.h.pop();
  assert.strictEqual(B.priceHistory(some.it, "tesco", broken), null, "h not aligned to hd");
  const nopin = list.items.find(i => !i.cells.aldi); if (nopin) assert.strictEqual(B.priceHistory(nopin, "aldi", withMember), null);
  const held = JSON.parse(JSON.stringify(withMember)); held.cells[some.it.n].tesco.s = "h";
  assert.strictEqual(B.priceHistory(some.it, "tesco", held), null, "a held cell has no history shown");
});

test("the page code: history is a closed disclosure with text and a list; the line is drawn from characters (no image, no URL, no network), hidden from screen readers; the last-week shelf flag is on", () => {
  const js = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8"), css = fs.readFileSync(path.join(ROOT, "assets/basket.css"), "utf8");
  assert.match(js, /el\('details', null, 'bk-hist'\)/); assert.match(js, /'Price history at ' \+ N\[s\] \+ ' \(regular price\)'/);
  assert.match(js, /sp\.setAttribute\('aria-hidden', 'true'\)/); assert.match(js, /\(latest read\)/); assert.match(js, /'no read'/);
  const hist = js.slice(js.indexOf("function historyNode"), js.indexOf("function productDetails"));
  assert.ok(hist.length > 300); assert.doesNotMatch(hist, /createElementNS|<svg|\.src\s*=|new Image|https?:/);
  assert.match(css, /\.bk-hist\b/); assert.match(css, /\.bk-spark\b/); assert.doesNotMatch(css, /url\(|@import/);
  assert.strictEqual(B.FLAGS.lastWeekShelf, true);
  assert.match(fs.readFileSync(path.join(ROOT, "basket/prices/index.html"), "utf8"), /the panel that opens from its name has a price history for that shop/);
  assert.doesNotMatch(js.match(/function historyText[\s\S]*?\r?\n  }\r?\n/)[0], /cheaper|dearer|saving|rise|rose|fell|drop|increase|discount|bargain/i, "the history says what was read, never a trend or a verdict");
});

test("the sentence's range comes from the earlier days only: all earlier days equal to today, all one other value, or varied", () => {
  const out = runDays(3, falling);
  const set = (h, p) => { const o = JSON.parse(JSON.stringify(out)); o.cells[some.it.n].tesco.h = h; o.cells[some.it.n].tesco.p = p; return B.historyText(B.priceHistory(some.it, "tesco", o)); };
  assert.strictEqual(set([200, 200], 200), "Regular price: £2.00 today, the same on the 2 earlier days we read it.");
  assert.strictEqual(set([200, 200], 300), "Regular price: £3.00 today; £2.00 on the 2 earlier days we read it.", "never 'between £2.00 and £3.00'");
  assert.strictEqual(set([250, 200], 300), "Regular price: £3.00 today; on the 2 earlier days we read it, between £2.00 and £2.50.", "today's price is outside the range");
  assert.strictEqual(set([0, 200], 300), "Regular price: £3.00 today; £2.00 on the 1 earlier day we read it.", "a gap day is not counted and not a price");
  assert.strictEqual(set([250, 0], 200), "Regular price: £2.00 today; £2.50 on the 1 earlier day we read it.");
});

test("the last-week shelf is behind its data check: it shows only when the last-week read is 5 to 9 days back, the read is fresh and the flag is on; fixtures only, nothing else decides it", () => {
  const out = runDays(9, falling), asOf = Date.parse(out.asOf.tesco), fix = d => Object.assign({}, out, { lastWeek: Object.assign({}, out.lastWeek, { tesco: new Date(asOf - d * 86400000).toISOString().slice(0, 16) + "Z" }) });
  const shown = o => B.lastWeekItems(list, o, "tesco", B.FLAGS, at(o, "tesco")).length;
  for (const d of [0, 1, 4]) assert.strictEqual(shown(fix(d)), 0, d + " days back is not a week");
  for (const d of [5, 6, 7, 9]) assert.strictEqual(shown(fix(d)), 1, d + " days back is shown");
  assert.strictEqual(shown(fix(10)), 0, "10 days back is too old");
  const none = Object.assign({}, out); delete none.lastWeek; assert.strictEqual(shown(none), 0, "no lastWeek in the file: nothing");
  assert.deepStrictEqual(B.lastWeekItems(list, out, "tesco", { lastWeekShelf: false }, at(out, "tesco")), [], "flag off: nothing");
  assert.deepStrictEqual(B.lastWeekItems(list, out, "tesco", null, at(out, "tesco")), [], "no flags object: nothing");
});

test("a last-week row names the two days it compares (earlier day first, from lastWeek and asOf); a missing or unusable date gives no row, never a guess; no word for a saving", () => {
  const P = (lw, as) => ({ lastWeek: lw === undefined ? undefined : { tesco: lw }, asOf: as === undefined ? undefined : { tesco: as } });
  assert.deepStrictEqual(B.lastWeekDates(P("2026-12-16T06:15Z", "2026-12-23T06:15Z"), "tesco"), { last: "16 December", today: "23 December" });
  assert.strictEqual(B.lastWeekRow(P("2026-12-16T06:15Z", "2026-12-23T06:15Z"), "tesco", { l: 75, p: 69 }), "16 December £0.75; 23 December £0.69.");
  assert.strictEqual(B.lastWeekRow(P("2026-12-28T06:15Z", "2027-01-04T06:15Z"), "tesco", { l: 200, p: 150 }), "28 December £2.00; 4 January £1.50.", "a year change");
  assert.strictEqual(B.lastWeekRow(P("2026-11-27T06:15Z", "2026-12-04T06:15Z"), "tesco", { l: 100, p: 90 }), "27 November £1.00; 4 December £0.90.", "a month change");
  assert.strictEqual(B.lastWeekRow(P("2026-12-16T06:15Z", undefined), "tesco", { l: 75, p: 69 }), null, "no asOf: no row (readTo is not used)");
  assert.strictEqual(B.lastWeekRow(P(undefined, "2026-12-23T06:15Z"), "tesco", { l: 75, p: 69 }), null, "no lastWeek: no row");
  assert.strictEqual(B.lastWeekRow({ asOf: { tesco: "2026-12-23T06:15Z" }, lastWeek: { asda: "2026-12-16T06:15Z" } }, "tesco", { l: 75, p: 69 }), null, "lastWeek for another shop only");
  assert.strictEqual(B.lastWeekRow(P("garbage", "2026-12-23T06:15Z"), "tesco", { l: 75, p: 69 }), null, "unreadable date");
  assert.strictEqual(B.lastWeekRow(P("2026-12-23T06:15Z", "2026-12-16T06:15Z"), "tesco", { l: 75, p: 69 }), null, "the later day must be later");
  assert.strictEqual(B.lastWeekRow(null, "tesco", { l: 75, p: 69 }), null);
  const src = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8");
  assert.ok(!/off in this build/.test(src), "the stale comment is gone");
  assert.ok(/Cheaper than last week at /.test(src) && !/saving|saved|you save/i.test(src.slice(src.indexOf("lastWeekDates"), src.indexOf("quietTotals"))), "heading kept; no saving word in the shelf code");
});

test("the shelf is built only when both days are known: a held or replaced item, a shop with no read (x) and an unchanged price never get a row", () => {
  const out = runDays(9, falling), shelf = B.lastWeekItems(list, out, "tesco", B.FLAGS, at(out, "tesco"));
  assert.ok(shelf.length >= 1 && B.lastWeekDates(out, "tesco"));
  for (const it of shelf) { const c = out.cells[it.n].tesco; assert.ok(c.s === undefined && c.l > c.p); assert.match(B.lastWeekRow(out, "tesco", c), /^\d+ [A-Z][a-z]+ £\d+\.\d\d; \d+ [A-Z][a-z]+ £\d+\.\d\d\.$/); }
  const held = JSON.parse(JSON.stringify(out)); held.cells[some.it.n].tesco.s = "h";
  assert.ok(!B.lastWeekItems(list, held, "tesco", B.FLAGS, at(held, "tesco")).some(i => i.n === some.it.n), "held: no row");
  const same = JSON.parse(JSON.stringify(out)); same.cells[some.it.n].tesco.l = same.cells[some.it.n].tesco.p;
  assert.ok(!B.lastWeekItems(list, same, "tesco", B.FLAGS, at(same, "tesco")).some(i => i.n === some.it.n), "price did not change: no row");
  const noRead = JSON.parse(JSON.stringify(out)); noRead.cells[some.it.n].tesco.s = "x";
  assert.ok(!B.lastWeekItems(list, noRead, "tesco", B.FLAGS, at(noRead, "tesco")).some(i => i.n === some.it.n), "no read today: no row");
  const noAsOf = JSON.parse(JSON.stringify(out)); delete noAsOf.asOf.tesco;
  assert.strictEqual(B.lastWeekDates(noAsOf, "tesco"), null, "no asOf for the shop: the page builds no shelf");
});

test("the shelf line says what is compared (one item, no loyalty card, today may be an offer) and an offer row shows its offer badge; p is the price without a loyalty scheme", () => {
  const src = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8");
  assert.ok(src.includes("The price of one item without a loyalty card on each of the two days. Today\\'s price may be an offer."), "the shelf line");
  assert.ok(!src.includes("Regular price on the later date"), "the old line is gone");
  assert.strictEqual(B.offerBadge("tesco", { p: 80, f: 1 }), "On offer");
  assert.strictEqual(B.offerBadge("sainsburys", { p: 80, f: 1, m: 70 }), "Offer: may need Nectar");
  assert.strictEqual(B.offerBadge("aldi", { p: 62, f: 1 }), "On offer");
  assert.strictEqual(B.offerBadge("aldi", { p: 62 }), "");
  assert.match(src, /if \(c\.f === 1\) top\.appendChild\(el\('span', B\.offerBadge\(s, c\), 'bk-offer'\)\)/, "the shop-mode row (which the shelf uses) shows the badge when f = 1");
  const b = fs.readFileSync(path.join(ROOT, "docs/release/build-basket-pilot.js"), "utf8");
  assert.match(b, /c\.p = pence\(r\.price\)/, "p is the shelf price field");
  assert.match(b, /MEMBER_SHOPS\.has\(w\.shop\) && typeof r\.loyaltyPrice === "number" && pence\(r\.loyaltyPrice\) < c\.p\) c\.m = /, "a loyalty price is kept apart in m, never in p");
});
