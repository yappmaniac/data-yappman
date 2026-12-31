"use strict";
// Stage 3.1 (shop first) tests: the shop-choice screen, the remembered shop, the offer shelf counts, the chosen shop's trolley total, the quiet totals for the other shops,
// the last-week shelf (flag off), and the words the page must not use.   node --test docs/release/basket-stage31.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const B = require("../../assets/basket.js");
const pageBuilder = require("./build-basket-page.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const LIVE = JSON.parse(read("data/basket-pilot-list.json")), PRICES = JSON.parse(read("docs/release/fixtures/basket-pilot-16dec-t4-frozen.json"))   /* a frozen copy of the 16 Dec price file: the live data/basket-pilot.json changes every day */;
const FIVE = LIVE.shops.includes("morrisons") && !LIVE.removedShops.includes("morrisons");
const NOW = Date.parse("2026-12-16T09:00Z");
B.setRemoved([]);

const cell = (id, name, extra) => Object.assign({ id, name, pack: "1kg", url: `https://www.tesco.com/shop/en-GB/products/${id}`, q: "o", sz: 1000, su: "g", ean: ["5000000000000"] }, extra);
const LIST = { schema: 1, retired: [], removedShops: [], shops: ["aldi", "asda", "sainsburys", "tesco"], groups: [{ id: "g1", name: "Dairy" }],
  items: [0, 1, 2, 3].map(n => ({ n, id: "i" + n, g: "g1", name: "Item " + n, kind: "o", cells: { tesco: cell("t" + n, "T" + n), asda: cell("a" + n, "A" + n), aldi: n < 2 ? cell("l" + n, "L" + n) : undefined } })) };
LIST.items.forEach(it => { if (!it.cells.aldi) delete it.cells.aldi; });
const P = { schema: 1, readFrom: "2026-12-16T05:45Z", readTo: "2026-12-16T05:45Z", asOf: { aldi: "2026-12-16T05:45Z", asda: "2026-12-16T05:45Z", sainsburys: "2026-12-16T05:45Z", tesco: "2026-12-16T05:45Z" },
  cells: { 0: { tesco: { p: 100, f: 1, m: 90 }, asda: { p: 110 }, aldi: { p: 95, f: 1 } }, 1: { tesco: { p: 200 }, asda: { p: 190, f: 1 }, aldi: { p: 180 } }, 2: { tesco: { p: 300, f: 1, s: "h" }, asda: { p: 310 } }, 3: { tesco: { p: 50 }, asda: { p: 40, f: 1 } } } };
const O = x => Object.assign({ schemes: {}, includeDiff: false }, x);

test("offer shelf: counts come from the data (the offer flag on a priced cell), never from a constant; a held cell is not on a shelf", () => {
  const c = B.offerCounts(LIST, P);
  assert.deepStrictEqual(B.offerItems(LIST, P, "tesco").map(i => i.n), [0]);                 // item 2 is flagged but held while the match is checked
  assert.deepStrictEqual(B.offerItems(LIST, P, "asda").map(i => i.n), [1, 3]);
  assert.deepStrictEqual(B.offerItems(LIST, P, "aldi").map(i => i.n), [0]);
  assert.deepStrictEqual(B.offerItems(LIST, P, "sainsburys").map(i => i.n), []);
  assert.deepStrictEqual([c.tesco, c.asda, c.aldi, c.sainsburys, c.any], [1, 2, 1, 0, 3]);
  assert.deepStrictEqual(B.offerShops(LIST.items[0], P), ["aldi", "tesco"]);
  assert.strictEqual(B.offerMemberCount(LIST, P, "tesco"), 1);
  // the real files: recompute independently and compare
  const want = {};
  for (const it of LIVE.items) for (const s of B.SHOPS) { const x = (PRICES.cells[it.n] || {})[s]; if (it.cells[s] && x && x.s === undefined && x.f === 1) want[s] = (want[s] || 0) + 1; }
  const got = B.offerCounts(LIVE, PRICES);
  for (const s of B.SHOPS) assert.strictEqual(got[s], want[s] || 0, s);
  assert.ok(got.any >= Math.max(...B.SHOPS.map(s => got[s])) && got.any <= B.SHOPS.reduce((t, s) => t + got[s], 0));
  assert.ok(got.aldi > 0 && got.aldi < got.tesco, "Aldi's shelf is the small one");
});

test("the shop switch: no gate; until the visitor picks a shop all shops are compared; an unknown value is not a choice", () => {
  assert.strictEqual(B.isChoice(null), false); assert.strictEqual(B.isChoice(undefined), false); assert.strictEqual(B.isChoice("morrisons"), false);
  assert.ok(B.isChoice("tesco")); assert.ok(B.isChoice(B.ALL));
  const js = read("assets/basket.js"), html = read("basket/index.html");
  assert.match(js, /opts = \{ shop: null, schemes/);                              // the starting state has no shop
  assert.match(js, /\(s === B\.ALL \? !shopMode\(\) : opts\.shop === s\) \? 'true' : 'false'/);   // "All four" is the pressed button until a shop is chosen; no shop is preselected
  assert.match(html, /<div id="bk-shops" role="group" aria-labelledby="bk-shops-l"><\/div>/); assert.doesNotMatch(html, /bk-v-choose/);
  assert.match(js, /\[B\.ALL\]\.concat\(S\)/); assert.match(js, /'All ' \+ B\.WORD\[S\.length\]/);
  assert.doesNotMatch(html, /type="radio"[^>]*checked|<input[^>]*checked/);
  // a shared link or an old saved list with no shop compares all shops, and "all" shares as no shop
  assert.strictEqual(B.decodeShare(B.encodeShare({ 0: 1 }, { shop: B.ALL, schemes: {}, includeDiff: false }), LIVE).opts.shop, null);
});

test("the remembered shop: kept only through the one existing storage key and only while the box is ticked; nothing new is stored", () => {
  const js = read("assets/basket.js").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(js, /function save\(keep\) \{ if \(keep !== true\) ui\.returned = false; try \{ if \(remember\(\)\) localStorage\.setItem\(KEY, JSON\.stringify\(\{ picks: picks, opts: opts, seen: seenNow\(\) \}\)\); else localStorage\.removeItem\(KEY\); \}/);
  assert.strictEqual((js.match(/localStorage/g) || []).length, 10); assert.strictEqual((js.match(/KEY = 'yd-basket-v1'/g) || []).length, 1);
  assert.doesNotMatch(js, /sessionStorage|indexedDB|document\.cookie/);
  const choose = /function chooseShop\(s\) \{[\s\S]*?\n  \}/.exec(js)[0];
  assert.match(choose, /opts\.shop = s;[^]*save\(\)/);                             // choosing goes through save(), which stores nothing unless the box is ticked
  assert.match(js, /\$\('bk-remember'\)\.addEventListener\('change', save\)/);
  const html = read("basket/index.html");
  assert.match(html, /<input type="checkbox" id="bk-remember"> Remember my list and settings on this device \(kept in your browser only; your list is not sent anywhere\)/);
  assert.doesNotMatch(html, /id="bk-remember"[^>]*checked/);
  // what the privacy page says is stored is still all that is stored: the list and the settings
  assert.match(read("privacy/index.html"), /Remember my list and settings on this device/);
});

test("trolley: the chosen shop's total leads, the other shops follow quietly on their own terms, nobody is called cheaper, a partial total says so", () => {
  const picks = { 0: 1, 1: 2 };
  let r = B.compute(LIST, P, picks, O(), NOW), q = B.quietTotals(r, "tesco", NOW, P);
  assert.strictEqual(q.head, "This list: £5.00 at Tesco");
  assert.deepStrictEqual(q.others.map(o => o.text), ["Aldi would be £4.55.", "Asda would be £4.90.", "Sainsbury's prices none of these items."]);
  const picks2 = { 0: 1, 1: 1, 2: 1 };                                                // Aldi prices 2 of 3; Tesco's held cell is not counted
  r = B.compute(LIST, P, picks2, O(), NOW); q = B.quietTotals(r, "asda", NOW, P);
  assert.strictEqual(q.head, "This list: " + B.fmt(110 + 190 + 310) + " at Asda");
  assert.ok(q.others.some(o => o.text === "Aldi: " + B.fmt(95 + 180) + " for those 2 of 3 items only."));
  assert.ok(q.others.some(o => o.text === "Tesco: " + B.fmt(100 + 200) + " for those 2 of 3 items only."));
  q = B.quietTotals(r, "tesco", NOW, P);
  assert.match(q.head, /^This list: £3\.00 at Tesco, for the 2 of your 3 items it prices$/);
  assert.ok(q.others.some(o => o.text === "Asda: " + B.fmt(610) + " for all 3 items."), "a complete shop beside an incomplete one is not 'would be'");
  for (const o of q.others) assert.doesNotMatch(o.text, /cheap|lowest|less|more|save|best/i);
  // an old read is flagged
  r = B.compute(LIST, Object.assign({}, P, { asOf: Object.assign({}, P.asOf, { asda: "2026-12-10T05:45Z" }) }), picks, O(), NOW);
  assert.match(B.quietTotals(r, "tesco", NOW, Object.assign({}, P, { asOf: Object.assign({}, P.asOf, { asda: "2026-12-10T05:45Z" }) })).others.find(o => o.shop === "asda").text, /Prices may be out of date\.$/);
  // the page keeps the existing rules (every-item rule, stale withdrawal, partial totals, Totals by shop) in the same file
  const js = read("assets/basket.js");
  assert.match(js, /dt\.appendChild\(el\('summary', 'Totals by shop'\)\)/); assert.match(js, /markLine\(r, date, B\.basisText\(opts\)\)/);
  assert.match(js, /B\.quietTotals\(r, opts\.shop, Date\.now\(\), data\.prices\)/);
});

test("the last-week shelf is on and data-driven (18 Dec): no data means no shelf; it needs a last-week price, a fresh read and a date 5 to 9 days back", () => {
  assert.strictEqual(B.FLAGS.lastWeekShelf, true); assert.match(read("assets/basket.js"), /var FLAGS = \{ lastWeekShelf: true \}/);
  assert.ok(!Object.values(PRICES.cells).some(o => Object.values(o).some(c => "l" in c)) && !("lastWeek" in PRICES), "the published file carries no last-week field yet");
  const P2 = JSON.parse(JSON.stringify(P)); P2.lastWeek = { tesco: "2026-12-09T05:45Z", asda: "2026-12-09T05:45Z" };
  P2.cells[1].tesco.l = 230; P2.cells[0].tesco.l = 100; P2.cells[3].asda.l = 60;   // item 1 lower than last week; item 0 same; item 3 at Asda lower
  assert.deepStrictEqual(B.lastWeekItems(LIST, P2, "tesco", { lastWeekShelf: false }, NOW), [], "flag off: nothing, even with data");
  assert.deepStrictEqual(B.lastWeekItems(LIST, P, "tesco", B.FLAGS, NOW), [], "the shipped flag with no last-week data: no shelf");
  const on = { lastWeekShelf: true };
  assert.deepStrictEqual(B.lastWeekItems(LIST, P2, "tesco", on, NOW).map(i => i.n), [1]);
  assert.deepStrictEqual(B.lastWeekItems(LIST, P2, "asda", on, NOW).map(i => i.n), [3]);
  assert.deepStrictEqual(B.lastWeekItems(LIST, P, "tesco", on, NOW), [], "no last-week data: no shelf");
  assert.deepStrictEqual(B.lastWeekItems(LIST, Object.assign({}, P2, { lastWeek: { tesco: "2026-12-12T05:45Z" } }), "tesco", on, NOW), [], "only 4 days back: not a week");
  assert.deepStrictEqual(B.lastWeekItems(LIST, Object.assign({}, P2, { lastWeek: { tesco: "2026-12-01T05:45Z" } }), "tesco", on, NOW), [], "15 days back: not a week");
  assert.deepStrictEqual(B.lastWeekItems(LIST, P2, "tesco", on, Date.parse("2026-12-20T09:00Z")), [], "a stale read shows no shelf");
  assert.deepStrictEqual(B.lastWeekItems(LIST, P2, "aldi", on, NOW), [], "a shop with no last-week date");
});

test("words: no discount, save, cheapest, bargain, deal or was-price claim anywhere in the page, the script strings or the styles; 'On offer' only from the offer flag; member prices labelled", () => {
  const html = read("basket/index.html").replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]*>/g, " ");
  const js = read("assets/basket.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const strings = [...js.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)].map(m => m[1] || m[2] || "").filter(t => /\s/.test(t.trim()) && t.length > 8).join("\n");
  const BAN = [/discount/i, /\bsav(e|es|ed|ing|ings)\b/i, /cheapest/i, /bargain/i, /\bdeals?\b/i, /\bwas[ -]?price/i, /\bwas £/i, /\breduced\b/i, /\bhalf price\b/i, /\bbest\b/i, /\bcut price/i];
  for (const re of BAN) { assert.doesNotMatch(html, re, `page ${re}`); assert.doesNotMatch(strings, re, `script ${re}`); }
  assert.doesNotMatch(read("assets/basket.css"), /discount|bargain/i);
  // the published file holds no was-price, so nothing may speak of one
  assert.ok(!JSON.stringify(PRICES).match(/was/i));
  // the only place the badge is set is the offer flag, and the member line is labelled as a member price
  assert.match(js, /if \(c\.f === 1\) top\.appendChild\(el\('span', B\.offerBadge\(s, c\), 'bk-offer'\)\)/);
  assert.match(js, /'Member price: ' \+ B\.SCHEME\[s\]/);
  assert.strictEqual((js.match(/'On offer'/g) || []).length, 2, "the plain label is set in offerBadge and compared in the shelf line, nowhere else");
});

test("the first screen: one short line and a link; every claims-bearing sentence of the old intro and disclaimer is still on the page, in the About section or the trolley", () => {
  const html = pageBuilder.all(pageBuilder.build(ROOT)), js = read("assets/basket.js");
  assert.match(html, /<p id="bk-head"><\/p>/);
  assert.match(js, /'Prices read ' \+ B\.dateText\(p\.readTo\)/); assert.match(js, /a\.href = '\/basket\/prices\/'; newTab\(a\)/);
  assert.match(html, /<h2 id="about-these-prices" tabindex="-1">About these prices<\/h2>/);
  const prices = read(pageBuilder.PRICES), about = prices.slice(prices.indexOf('id="about-these-prices"'), prices.indexOf('id="how-this-works"'));
  assert.match(about, /id="bk-about-head"/); assert.match(about, /id="bk-fresh"/); assert.match(about, /id="bk-about-disclaimer"/);
  assert.match(about, /the order is not a ranking/); assert.match(about, /Your trolley is a list: nothing is ordered in the Basket check\./); if (!FIVE) assert.match(about, /is not in this comparison/);
  assert.match(js, /\$\('bk-about-disclaimer'\)\.textContent = disclaimerText\(\)/); assert.match(js, /B\.checkedNote\(data\.list\)/);
  assert.match(js, /not the whole market and not everything a shop sells/);
  assert.match(js, /were read more than two days ago and may be out of date/);          // the stale warning stays on the first screen
  assert.match(html, /Your trolley is a list: nothing is ordered here\./);
  assert.match(html, /order is not a ranking/);
  assert.deepStrictEqual(pageBuilder.check(ROOT), []);
});

test("the shelves: a front-page shelf for the chosen shop (six shown, the rest one button away), one combined shelf when all shops are compared, no image from anywhere else", () => {
  const js = read("assets/basket.js"), css = read("assets/basket.css");
  assert.match(js, /SHELF = 6/); assert.match(js, /'On offer at ' \+ N\[shop\]/); assert.match(js, /: 'On offer today', 'bk-h-offers'/);
  assert.match(js, /B\.offerItems\(data\.list, p, shop\) : B\.offerAny\(data\.list, p\)/);
  assert.doesNotMatch(js, /el\('img'|<img|imageUrl/); assert.strictEqual((js.match(/createElement\('img'\)/g) || []).length, 2);   // the aisle icon in icon() and the self-hosted thumbnail in thumbNode(); never a hotlinked or retailer image assert.doesNotMatch(css, /url\(|background-image/);
  assert.match(js, /B\.lastWeekItems\(data\.list, p, s, B\.FLAGS, Date\.now\(\)\)/);
  assert.match(js, /'Show all ' \+ items\.length \+ ' on offer'/);
  assert.doesNotMatch(js, /if \(S\.indexOf\(opts\.shop\) >= 0\) return opts\.shop;/, "the hand-off list does not start with a shop"); assert.match(js, /function defaultHand\(r\) \{\r?\n    if \(ui\.hand && S\.indexOf\(ui\.hand\) >= 0\) return ui\.hand;\r?\n    return null;/, "no shop is preselected in the hand-off");
});

test("accessibility of the new parts: the shop switch is a labelled group of buttons, targets are 44px, colours come from the named sets only (basket-shop-front.test.js measures them)", () => {
  const css = read("assets/basket.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.bk-seg, \.bk-sub, \.bk-aisle, \.bk-step \{[^}]*min-height: 44px/);
  assert.doesNotMatch(css, /transition|animation|@keyframes/);
  const colours = [...css.matchAll(/(?:color|background|border(?:-color)?):[^;]*?(#[0-9a-f]{3,8})\b/gi)].map(m => m[1].toLowerCase());
  assert.deepStrictEqual(colours.filter(c => c !== "#fff"), [], "no colour outside the named sets, white apart");
  const js = read("assets/basket.js");
  assert.match(js, /announce\(s === B\.ALL \? 'Comparing all '/); assert.match(js, /refocus\('shop-' \+ s\)/);
  assert.match(js, /sec\.setAttribute\('aria-labelledby', id\)/);
});

test("member-price rule: an offer cell that carries a member price reads 'Offer: may need Clubcard' or 'may need Nectar', never plain 'On offer'", () => {
  assert.strictEqual(B.offerBadge("tesco", { p: 100, f: 1, m: 90 }), "Offer: may need Clubcard");
  assert.strictEqual(B.offerBadge("sainsburys", { p: 100, f: 1, m: 90 }), "Offer: may need Nectar");
  assert.strictEqual(B.offerBadge("tesco", { p: 100, f: 1 }), "On offer");
  assert.strictEqual(B.offerBadge("sainsburys", { p: 100, f: 1 }), "On offer");
  assert.strictEqual(B.offerBadge("asda", { p: 100, f: 1 }), "On offer"); assert.strictEqual(B.offerBadge("aldi", { p: 100, f: 1 }), "On offer");
  assert.strictEqual(B.offerBadge("tesco", { p: 100, m: 90 }), "", "a member price with no offer flag is not an offer");
  assert.strictEqual(B.offerBadge("tesco", undefined), "");
  // the real file: only Sainsbury's and Tesco carry m; no cell has both m and a plain badge
  const withM = new Set();
  for (const n of Object.keys(PRICES.cells)) for (const s of Object.keys(PRICES.cells[n])) { const c = PRICES.cells[n][s]; if ("m" in c) withM.add(s); const b = B.offerBadge(s, c); if (c.m && c.f === 1) assert.match(b, /^Offer: may need (Clubcard|Nectar)$/); if (b === "On offer") assert.ok(!c.m); }
  assert.deepStrictEqual([...withM].sort(), ["sainsburys", "tesco"]);
  // the short flag (price lists, hand-off list) follows the same rule
  const it = { n: 0, cells: { tesco: {} } }, ci = { state: "priced", counts: true };
  assert.deepStrictEqual(B.cellFlags(ci, it, "tesco", { cells: { 0: { tesco: { p: 1, f: 1, m: 1 } } } }), ["offer: may need Clubcard"]);
  assert.deepStrictEqual(B.cellFlags(ci, it, "tesco", { cells: { 0: { tesco: { p: 1, f: 1 } } } }), ["offer listed"]);
  const js = read("assets/basket.js");
  assert.match(js, /'Offer at ' \+ N\[s\] \+ ': may need '/);            // Compare all four rows
  assert.match(js, /Offer: may need Clubcard or Nectar: a member price is also shown\./);   // the note above the cards of one shop; the About text says it for all shops
});

// ---- on tranche 3: 297 items, retired number 163, unread cells, last-week fields ----
test("tranche 4 list: 542 items, numbers 163, 301 and 543 retired and absent, aisle counts add up, sub-aisles on Dairy, Fruit and veg and Cupboard each cover their aisle", () => {
  assert.strictEqual(LIVE.items.length, 542); assert.ok(LIVE.retired.includes(163)); assert.ok(LIVE.retired.includes(301)); assert.ok(!LIVE.items.some(i => i.n === 301)); assert.ok(!LIVE.items.some(i => i.n === 163));
  assert.strictEqual(new Set(LIVE.items.map(i => i.n)).size, 542);
  assert.strictEqual(B.aisles(LIVE).reduce((t, a) => t + a.count, 0), 542);
  for (const g of LIVE.groups.filter(g => g.subs)) { const its = LIVE.items.filter(i => i.g === g.id); assert.ok(its.every(i => g.subs.some(s => s.id === i.s)), g.name); }
  assert.deepStrictEqual(LIVE.groups.filter(g => g.subs).map(g => g.id).sort(), ["cupboard", "dairy-eggs", "drinks", "fruit-veg", "household", "meat", "personal-care"].sort().filter(id => LIVE.groups.some(g => g.id === id && g.subs)));
  for (const id of ["dairy-eggs", "fruit-veg"]) assert.ok(LIVE.groups.find(g => g.id === id).subs.length >= 2, id);
});

test("a retired number and a saved or shared list that holds it: left out, nothing breaks, the rest of the list is kept", () => {
  const share = B.encodeShare({ 0: 1, 163: 2, 164: 1 }, { shop: "tesco", schemes: {}, includeDiff: false });
  const d = B.decodeShare(share, LIVE);
  assert.deepStrictEqual(Object.keys(d.picks).sort(), ["0", "164"]); assert.strictEqual(d.retired, 1); assert.strictEqual(d.unknown, 0);
  const picks = { 0: 1, 163: 2, 164: 1 };                                             // as a saved list would hold it
  assert.deepStrictEqual(B.lines(LIVE, PRICES, picks, O(), NOW).map(l => l.item.n), [0, 164].filter(n => LIVE.items.some(i => i.n === n)));
  const r = B.compute(LIVE, PRICES, picks, O(), NOW); assert.strictEqual(r.chosen.length, 2);
  assert.ok(B.units({ 163: 3 }) === 3, "units counts raw picks; every list view drops the retired line");
  assert.ok(B.search(LIVE, B.buildIndex(LIVE), "milk").every(i => i.n !== 163));
});

test("unread cells (status x) never break the shop-first parts: not on a shelf, never zero in a total, never 'lowest', named as unpriced in the trolley text", () => {
  const unread = [];
  for (const it of LIVE.items) for (const s of B.SHOPS) { const c = (PRICES.cells[it.n] || {})[s]; if (it.cells[s] && c && c.s === "x") unread.push([it, s]); }
  assert.ok(unread.length > 0);
  for (const [it, s] of unread) {
    assert.ok(!B.offerItems(LIVE, PRICES, s).includes(it));
    const ci = B.cellInfo(it, s, PRICES, O(), "16 Dec 2026"); assert.strictEqual(ci.state, "none"); assert.strictEqual(ci.counts, false);
    const v = B.itemView(it, PRICES, O(), NOW); assert.ok(!v.priced.includes(s)); if (v.low) assert.ok(!v.low.shops.includes(s));
  }
  const [it, s] = unread.find(([i, sh]) => B.SHOPS.some(x => x !== sh && B.cellInfo(i, x, PRICES, O(), "16 Dec 2026").state === "priced")), picks = { [it.n]: 2 }, r = B.compute(LIVE, PRICES, picks, O(), NOW);
  assert.strictEqual(r.per[s].total, 0); assert.strictEqual(r.per[s].priced, 0); assert.ok(!r.per[s].complete);
  assert.match(B.quietTotals(r, B.SHOPS.find(x => x !== s && r.per[x].priced), NOW, PRICES).others.find(o => o.shop === s).text, /prices none of these items\./);
  assert.match(B.quietTotals(r, s, NOW, PRICES).head, /^This list at .*: not priced \(.* prices none of these items\)\.$/);
});

test("the prices file may carry the last-week fields (hd, h, l, lastWeek): every read the page makes is unchanged, and the shelf follows the flag", () => {
  const P2 = JSON.parse(JSON.stringify(PRICES)); P2.hd = ["2026-12-15", "2026-12-14"]; P2.lastWeek = { tesco: "2026-12-09T05:45Z", asda: "2026-12-09T05:45Z", aldi: "2026-12-09T05:45Z", sainsburys: "2026-12-09T05:45Z" };
  for (const n of Object.keys(P2.cells)) for (const s of Object.keys(P2.cells[n])) { const c = P2.cells[n][s]; if (c.p) { c.h = [c.p, c.p + 5]; c.l = c.p + 20; } }
  const picks = { 0: 1, 1: 2, 164: 1, 170: 1 }, opts = O({ shop: "tesco" });
  assert.deepStrictEqual(B.compute(LIVE, P2, picks, opts, NOW), B.compute(LIVE, PRICES, picks, opts, NOW));
  assert.deepStrictEqual(B.compare(LIVE, P2, picks, opts, NOW), B.compare(LIVE, PRICES, picks, opts, NOW));
  assert.deepStrictEqual(B.offerCounts(LIVE, P2), B.offerCounts(LIVE, PRICES));
  assert.strictEqual(B.toCsv(LIVE, P2, picks, opts), B.toCsv(LIVE, PRICES, picks, opts));
  assert.strictEqual(B.toShopText(LIVE, P2, picks, opts, "tesco"), B.toShopText(LIVE, PRICES, picks, opts, "tesco"));
  for (const s of B.SHOPS) assert.deepStrictEqual(B.lastWeekItems(LIVE, P2, s, { lastWeekShelf: false }, NOW), []);
  assert.ok(B.lastWeekItems(LIVE, P2, "tesco", { lastWeekShelf: true }, NOW).length > 0, "with the flag on and a fresh read, the same file feeds the shelf");
  assert.strictEqual(B.FLAGS.lastWeekShelf, true);
});

test("unread-cell wording: 'No price read on <date>.' in the detail and 'No price read' on the row; the old 'could not read' sentence is gone from the script and the page", () => {
  const ci = B.cellInfo(LIST.items[0], "asda", { cells: { 0: { asda: { s: "x" } } } }, O(), "16 Dec 2026");
  assert.strictEqual(ci.text, "No price read on 16 Dec 2026."); assert.strictEqual(ci.short, "No price read");
  assert.doesNotMatch(read("assets/basket.js") + read("basket/index.html"), /could not read a price/);
});

test("claims review fixes: 'matched to a product at', the no-price-read count is computed, the offer/member sentence and the size sentence are in the About text", () => {
  const html = pageBuilder.all(pageBuilder.build(ROOT)), js = read("assets/basket.js"), c = B.coverage(LIVE, PRICES);
  assert.doesNotMatch(html, /each priced at/); assert.match(html, FIVE ? /each matched to a product at two to five of Aldi, Asda, Morrisons/ : /each matched to a product at two to four of Aldi, Asda/);
  const none = LIVE.items.length - c[4] - c[3] - c[2] - c[1];
  assert.strictEqual(none, LIVE.items.filter(it => !B.SHOPS.some(s => B.cellInfo(it, s, PRICES, {}, "x").state === "priced" && B.cellInfo(it, s, PRICES, {}, "x").counts)).length);
  assert.strictEqual(none, 387);
  assert.match(js, /none === 1 \? 'One has no price read today\. ' : none > 1 \? none \+ ' have no price read today\. ' : ''/);
  assert.match(html, /we can&rsquo;t tell whether the offer needs a loyalty card, so the item says &lsquo;may need Clubcard&rsquo; or &lsquo;may need Nectar&rsquo;\./);
  assert.match(html, /Comparable own-label pack sizes can differ a little between shops; each item&rsquo;s panel shows the pack size\./); assert.doesNotMatch(html, /same stated size/);
});

test("the home page, the free-data catalogue, the shelf-price index and the supermarket-data guide no longer say the basket items are 'priced at two to four'; every item is matched at as many shops as they say", () => {
  const per = LIVE.items.map(i => Object.keys(i.cells).length), most = Math.max(...per);
  assert.ok(Math.min(...per) === 2 && [4, 5].includes(most), "the wording 'two to four' (or five, with a fifth shop) is true for every item in the list");
  for (const f of ["index.html", "free-data/index.html", "shelf-price-index/index.html", "guides/uk-supermarket-price-data/index.html"]) {
    const h = read(f), said = [...h.matchAll(/matched to a product at two to (\w+)/g)].map(m => m[1]);
    assert.doesNotMatch(h, /priced at two to (four|five)/, f); assert.ok(said.length, f); assert.ok(said.every(w => w === { 4: "four", 5: "five" }[most]), `${f}: ${said}`);
  }
});

test("one item reads '1 item', never '1 items': the hand-off radios, totals sentences and text outputs", () => {
  assert.strictEqual(B.itemsWord(1), "1 item"); assert.strictEqual(B.itemsWord(2), "2 items"); assert.strictEqual(B.itemsWord(0), "0 items");
  const js = read("assets/basket.js");
  assert.match(js, /hh\.of === 1 \? 'prices the 1 item, ' : 'prices all ' \+ hh\.of \+ ' items, '/);
  assert.doesNotMatch(js, /' items priced'/);                                   // every "N of M items priced" goes through itemsWord
  const it = LIVE.items.find(i => Object.keys(i.cells).length === 4), picks = { [it.n]: 1 };
  const r = B.compute(LIVE, PRICES, picks, O(), NOW), s = B.SHOPS.find(x => r.per[x].complete);
  const t = B.toShopText(LIVE, PRICES, picks, O(), s);
  assert.doesNotMatch(t, /\b1 items\b/); assert.match(t, /1 of 1 item priced/);
  assert.doesNotMatch(B.toCompareText ? B.toCompareText(LIVE, PRICES, picks, O()) : "", /\b1 items\b/);
  const other = B.SHOPS.find(x => x !== s && r.per[x].complete);
  if (other) assert.match(B.quietTotals(r, s, NOW, PRICES).others.find(o => o.shop === other).text, /would be £|for all 1 item\./);
});
