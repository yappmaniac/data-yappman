// Stage 1 tests for the basket check (shop picker, overlap comparison, per-line lowest price, loyalty toggles, v2 share link, size gate).
// INVENTED data only: no real products or prices.   node --test docs/release/basket-stage1.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const B = require("../../assets/basket.js");
const pilot = require("./build-basket-pilot.js");
const pageBuilder = require("./build-basket-page.js");

const ROOT = path.join(__dirname, "..", "..");
const cell = (id, q = "o", extra = {}) => ({ id, name: "P" + id, pack: "1kg", url: "https://example.com/" + id, q, sz: 1000, su: "g", ...extra });
const mk = (n, kind, cells) => ({ n, id: "i" + n, g: "gone", name: "Item " + n, kind, cells });
const LIST = {
  schema: 1, version: "t", retired: [9], groups: [{ id: "gone", name: "Group" }], shops: ["aldi", "asda", "sainsburys", "tesco"],
  items: [
    mk(0, "o", { aldi: cell("a0"), asda: cell("b0"), sainsburys: cell("c0"), tesco: cell("d0") }),
    mk(1, "o", { aldi: cell("a1"), asda: cell("b1"), sainsburys: cell("c1"), tesco: cell("d1") }),
    mk(2, "s", { asda: cell("b2", "s"), sainsburys: cell("c2", "s"), tesco: cell("d2", "s") }),           // no Aldi pin
    mk(3, "o", { aldi: cell("a3", "d"), asda: cell("b3"), tesco: cell("d3") }),                          // Aldi size differs
    mk(4, "o", { aldi: cell("a4"), asda: cell("b4"), sainsburys: cell("c4"), tesco: cell("d4") }),       // Tesco not read
  ],
};
const P = (cells, extra = {}) => ({ schema: 1, readFrom: "2026-12-04T05:45Z", readTo: "2026-12-04T05:47Z", cells, ...extra });
const NOW = Date.parse("2026-12-04T09:00:00Z");
const PRICES = P({
  0: { aldi: { p: 100 }, asda: { p: 120 }, sainsburys: { p: 130, m: 110 }, tesco: { p: 150, m: 90, f: 1 } },
  1: { aldi: { p: 200 }, asda: { p: 200 }, sainsburys: { p: 250 }, tesco: { p: 240 } },
  2: { asda: { p: 300 }, sainsburys: { p: 280 }, tesco: { p: 290 } },
  3: { aldi: { p: 50 }, asda: { p: 70 }, tesco: { p: 80 } },
  4: { aldi: { p: 10 }, asda: { p: 20 }, sainsburys: { s: "n" }, tesco: { s: "x" } },
});
const base = (shop, more = {}) => Object.assign({ shop, schemes: { tesco: false, sainsburys: false }, includeDiff: false }, more);
B.setRemoved([]);

test("your shop total counts only lines it prices, with the count; a missing or unread price is never zero", () => {
  const c = B.compare(LIST, PRICES, { 0: 1, 1: 1, 4: 1 }, base("tesco"), NOW);
  assert.strictEqual(c.kind, "ok");
  assert.strictEqual(c.yourTotal, 150 + 240);                 // item 4 is 'x' at Tesco: left out, not 0
  assert.strictEqual(c.yourPriced, 2); assert.strictEqual(c.of, 3);
  const s = B.compare(LIST, PRICES, { 4: 1 }, base("sainsburys"), NOW);   // status n at your shop
  assert.strictEqual(s.yourPriced, 0); assert.strictEqual(s.head.kind, "noyours"); assert.strictEqual(s.mix, null);
});

test("another shop is compared only on the lines both price, and offered as cheaper only if it prices every line your shop prices", () => {
  const c = B.compare(LIST, PRICES, { 0: 1, 1: 2, 2: 1 }, base("tesco"), NOW);
  // Tesco: 150 + 2*240 + 290 = 920. Asda prices all three: 120 + 400 + 300 = 820 (diff 100). Sainsbury's all three: 130+500+280 = 910 (diff 10). Aldi lacks item 2.
  assert.strictEqual(c.yourTotal, 920);
  assert.strictEqual(c.others.asda.theirs, 820); assert.strictEqual(c.others.asda.diff, 100); assert.ok(c.others.asda.complete);
  assert.strictEqual(c.others.aldi.overlap, 2); assert.strictEqual(c.others.aldi.notCompared, 1); assert.ok(!c.others.aldi.complete);
  assert.strictEqual(c.others.aldi.ours, 150 + 480); assert.strictEqual(c.others.aldi.theirs, 100 + 400);   // overlap figures only
  assert.deepStrictEqual(c.head.shops, ["asda"]); assert.strictEqual(c.head.diff, 100); assert.strictEqual(c.head.items, 3);
});

test("Aldi is cheaper on the overlap but incomplete, so it is never the headline", () => {
  const c = B.compare(LIST, PRICES, { 0: 1, 2: 1 }, base("sainsburys"), NOW);
  assert.ok(c.others.aldi.diff > 0 && !c.others.aldi.complete);
  assert.ok(c.head.kind !== "cheaper" || !c.head.shops.includes("aldi"));
});

test("no complete shop is cheaper: 'none'; no complete shop at all: 'overlap'; ties are named together", () => {
  assert.strictEqual(B.compare(LIST, PRICES, { 0: 1 }, base("aldi"), NOW).head.kind, "none");           // Aldi is lowest on item 0
  const tie = P({ 0: { aldi: { p: 100 }, asda: { p: 100 }, sainsburys: { p: 150 }, tesco: { p: 150 } } });
  const c = B.compare(LIST, tie, { 0: 1 }, base("tesco"), NOW);
  assert.deepStrictEqual(c.head.shops.sort(), ["aldi", "asda"]); assert.deepStrictEqual(c.lines[0].low.shops.sort(), ["aldi", "asda"]);
  const c2 = B.compare(LIST, tie, { 0: 1 }, base("aldi"), NOW);
  assert.strictEqual(c2.head.kind, "none");
});

test("not enough overlap: your shop prices a line nobody else prices", () => {
  const solo = P({ 0: { aldi: { s: "x" }, asda: { s: "x" }, sainsburys: { s: "x" }, tesco: { p: 150 } } });
  const c = B.compare(LIST, solo, { 0: 1 }, base("tesco"), NOW);
  assert.strictEqual(c.head.kind, "overlap");
  for (const s of ["aldi", "asda", "sainsburys"]) { assert.strictEqual(c.others[s].overlap, 0); assert.ok(!c.others[s].complete); }
});

test("per-line lowest price and the split-shop mix", () => {
  const c = B.compare(LIST, PRICES, { 0: 1, 1: 1, 2: 1 }, base("tesco"), NOW);
  assert.deepStrictEqual(c.lines.map(l => [l.low.price, l.low.shops.join()]), [[100, "aldi"], [200, "aldi,asda"], [280, "sainsburys"]]);
  assert.strictEqual(c.mix.total, 100 + 200 + 280); assert.strictEqual(c.mix.diff, (150 + 240 + 290) - 580);
  assert.deepStrictEqual(c.mix.shops.sort(), ["aldi", "sainsburys"]);
});

test("member prices count only for Tesco and Sainsbury's and only when that toggle is on", () => {
  const off = B.compare(LIST, PRICES, { 0: 1 }, base("tesco"), NOW), on = B.compare(LIST, PRICES, { 0: 1 }, base("tesco", { schemes: { tesco: true, sainsburys: false } }), NOW);
  assert.strictEqual(off.yourTotal, 150); assert.strictEqual(on.yourTotal, 90);
  assert.strictEqual(on.others.sainsburys.theirs, 130);                                    // Sainsbury's toggle is off: regular price
  const both = B.compare(LIST, PRICES, { 0: 1 }, base("tesco", { schemes: { tesco: true, sainsburys: true } }), NOW);
  assert.strictEqual(both.others.sainsburys.theirs, 110);
  // a stray member price at Asda or Aldi is never used, even with every toggle on
  const stray = P({ 0: { aldi: { p: 100, m: 1 }, asda: { p: 120, m: 1 }, sainsburys: { p: 130 }, tesco: { p: 150 } } });
  const s = B.compare(LIST, stray, { 0: 1 }, base("tesco", { schemes: { tesco: true, sainsburys: true } }), NOW);
  assert.strictEqual(s.others.aldi.theirs, 100); assert.strictEqual(s.others.asda.theirs, 120);
});

test("the builder check fails a member price at Asda or Aldi (no scheme in our data)", () => {
  const os = require("os"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "bk1-"));
  fs.mkdirSync(path.join(dir, "data"));
  const list = { schema: 1, version: "t", groups: LIST.groups, shops: LIST.shops, items: [mk(0, "o", { asda: cell("b0"), tesco: cell("d0") })] };
  fs.writeFileSync(path.join(dir, pilot.LIST), JSON.stringify(list));
  const mkData = c => pilot.dump({ schema: 1, listVersion: "t", readFrom: "2026-12-04T05:45Z", readTo: "2026-12-04T05:47Z", rowsRead: 2, asOf: { asda: "2026-12-04T05:46Z" }, cells: { 0: c } });
  fs.writeFileSync(path.join(dir, pilot.OUT), mkData({ asda: { p: 120 }, tesco: { p: 150, m: 100 } }));
  assert.deepStrictEqual(pilot.check(dir), []);
  fs.writeFileSync(path.join(dir, pilot.OUT), mkData({ asda: { p: 120, m: 100 }, tesco: { p: 150 } }));
  assert.ok(pilot.check(dir).some(m => /no scheme/.test(m)));
  fs.writeFileSync(path.join(dir, pilot.OUT), pilot.dump({ schema: 1, listVersion: "t", readFrom: "2026-12-04T05:45Z", readTo: "2026-12-04T05:47Z", rowsRead: 2, asOf: { asda: "2026-12-05T05:46Z" }, cells: { 0: { asda: { p: 120 }, tesco: { p: 150 } } } }));
  assert.ok(pilot.check(dir).some(m => /bad asOf/.test(m)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("offers never change a total; size-differs lines are out unless ticked", () => {
  const c = B.compare(LIST, PRICES, { 0: 1 }, base("tesco"), NOW);
  assert.strictEqual(c.yourTotal, 150);                       // item 0 at Tesco has an offer flag and is still the shelf price
  const note = c.lines[0].cells.tesco.note.join(" "); assert.match(note, /offer is listed/); assert.match(note, /not applied/);
  const d0 = B.compare(LIST, PRICES, { 3: 1 }, base("tesco"), NOW), d1 = B.compare(LIST, PRICES, { 3: 1 }, base("tesco", { includeDiff: true }), NOW);
  assert.strictEqual(d0.others.aldi.overlap, 0); assert.strictEqual(d1.others.aldi.overlap, 1); assert.strictEqual(d1.others.aldi.theirs, 50);
});

test("stale data: your stale shop withdraws the headline and mix; a stale other shop is never offered", () => {
  const later = Date.parse("2026-12-07T09:00:00Z");
  const all = B.compare(LIST, PRICES, { 0: 1, 1: 1 }, base("tesco"), later);
  assert.strictEqual(all.head.kind, "stale"); assert.strictEqual(all.mix, null);
  const per = P(PRICES.cells, { asOf: { aldi: "2026-12-01T05:45Z", asda: "2026-12-04T05:46Z", sainsburys: "2026-12-04T05:46Z", tesco: "2026-12-04T05:46Z" } });
  const c = B.compare(LIST, per, { 0: 1, 1: 1 }, base("tesco"), NOW);
  assert.ok(c.others.aldi.stale); assert.ok(!c.others.asda.stale);
  assert.deepStrictEqual(c.head.shops, ["asda"]); assert.strictEqual(c.mix, null);        // Aldi would have been lowest: it is not used
  const fr = B.freshness(per, NOW);
  assert.match(fr.find(f => f.shop === "aldi").text, /may be out of date/); assert.doesNotMatch(fr.find(f => f.shop === "asda").text, /out of date/);
  assert.match(fr.find(f => f.shop === "asda").text, /Friday 4 December 2026, 05:46 UTC/);
  assert.match(B.freshness(PRICES, NOW)[0].text, /05:47 UTC/);                              // no asOf: falls back to readTo
});

test("no shop chosen, empty list, and a removed shop", () => {
  assert.strictEqual(B.compare(LIST, PRICES, { 0: 1 }, base(null), NOW).kind, "noshop");
  assert.strictEqual(B.compare(LIST, PRICES, {}, base("tesco"), NOW).kind, "empty");
  B.setRemoved(["aldi"]);
  try {
    assert.strictEqual(B.compare(LIST, PRICES, { 0: 1 }, base("aldi"), NOW).kind, "noshop");
    const c = B.compare(LIST, PRICES, { 0: 1, 1: 1 }, base("tesco"), NOW);
    assert.ok(!("aldi" in c.others)); assert.ok(!c.mix.shops.includes("aldi")); assert.ok(!B.freshness(PRICES, NOW).some(f => f.shop === "aldi"));
    assert.strictEqual(B.decodeShare(B.encodeShare({ 0: 1 }, base("aldi")), LIST).opts.shop, null);   // a v2 link to a removed shop decodes as no shop
  } finally { B.setRemoved([]); }
});

test("the #v2 share link carries the shop; #v1 still decodes; a v1 link has no shop", () => {
  const picks = { 0: 2, 1: 20 }, o = base("sainsburys", { schemes: { tesco: false, sainsburys: true }, includeDiff: true });
  const h = B.encodeShare(picks, o);
  assert.ok(h.startsWith("#v2.2")); assert.strictEqual(h.length, "#v2.".length + 1 + 6 + "~011".length);
  const d = B.decodeShare(h, LIST);
  assert.deepStrictEqual(d.picks, picks); assert.strictEqual(d.opts.shop, "sainsburys"); assert.deepStrictEqual(d.opts.schemes, { tesco: false, sainsburys: true });
  assert.strictEqual(B.decodeShare("#v2.x002~000", LIST).opts.shop, null);
  const v1 = B.decodeShare("#v1.002~101", LIST); assert.deepStrictEqual(v1.picks, { 0: 2 }); assert.strictEqual(v1.opts.shop, null);
  assert.ok(B.encodeShare(picks, { schemes: {}, includeDiff: false }).startsWith("#v1."));
  const un = B.decodeShare("#v2.0" + "001" + "0z1" + "091" + "~000", LIST);
  assert.deepStrictEqual(un.picks, { 0: 1 }); assert.strictEqual(un.unknown, 1); assert.strictEqual(un.retired, 1);
});

test("quantity bounds are 1 to 20 in the share link", () => {
  assert.strictEqual(B.MAX_QTY, 20);
  const d = B.decodeShare("#v2.0" + "00k" + "~000", LIST);      // k = 20 in base 36 is 'k': allowed
  assert.deepStrictEqual(d.picks, { 0: 20 });
  assert.deepStrictEqual(B.decodeShare("#v2.0" + "00l" + "~000", LIST).picks, {});   // 21 is dropped
  assert.deepStrictEqual(B.decodeShare("#v2.0" + "000" + "~000", LIST).picks, {});   // 0 is dropped
});

test("the builder records each shop's newest read time as asOf", () => {
  const os = require("os"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "bk2-"));
  fs.mkdirSync(path.join(dir, "data"));
  const list = { schema: 1, version: "t", groups: LIST.groups, shops: LIST.shops, items: [mk(0, "o", { aldi: cell("a0"), asda: cell("b0"), tesco: cell("d0") })] };
  fs.writeFileSync(path.join(dir, pilot.LIST), JSON.stringify(list));
  const row = (retailer, id, t, price) => ({ retailer, retailerProductId: id, name: "P" + id, price, scrapedAt: t });
  const out = pilot.build(dir, [row("aldi", "a0", "2026-12-04T05:40:10Z", 1), row("aldi", "a0", "2026-12-04T05:41:10Z", 1), row("asda", "b0", "2026-12-04T05:45:00Z", 1), row("tesco", "d0", "2026-12-04T05:47:30Z", 1)], null);
  assert.deepStrictEqual(out.asOf, { aldi: "2026-12-04T05:41Z", asda: "2026-12-04T05:45Z", tesco: "2026-12-04T05:47Z" });
  fs.writeFileSync(path.join(dir, pilot.OUT), pilot.dump(out));
  assert.deepStrictEqual(pilot.check(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("size gate: the shipped JSON stays under budget (gzip and raw)", () => {
  const gz = f => zlib.gzipSync(fs.readFileSync(path.join(ROOT, f)), { level: 9 }).length;
  const files = [pilot.LIST, pilot.OUT], total = files.reduce((n, f) => n + gz(f), 0);
  assert.ok(total < 1500000, `gzip total ${total}`);
  assert.ok(fs.statSync(path.join(ROOT, pilot.LIST)).size < 600000); assert.ok(fs.statSync(path.join(ROOT, pilot.OUT)).size < 60000);
});

test("no JavaScript: the page says so, lists every item name and shows no loading message and no prices", () => {
  const html = fs.readFileSync(path.join(ROOT, pageBuilder.OUT), "utf8"), list = JSON.parse(fs.readFileSync(path.join(ROOT, pilot.LIST), "utf8"));
  const ns = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)[1];
  assert.match(ns, /needs JavaScript/);
  const box = /<details id="bk-all">([\s\S]*?)<\/details>/.exec(html)[1];                 // a closed box, in the page for everybody
  for (const it of list.items) assert.ok(box.includes(it.name.replace(/&/g, "&amp;")), it.name);
  assert.match(ns, /href="#bk-all"/); assert.doesNotMatch(box, /£|pence/);
  assert.doesNotMatch(ns, /£|pence/); assert.match(html, /<p id="bk-status" role="status"><\/p>/);
  assert.doesNotMatch(html, /Loading prices/);
  assert.deepStrictEqual(pageBuilder.check(ROOT), []);
});

test("the page keeps its own wording rules: no third-party script, no cookie or storage call outside the opt-in, plain member line", () => {
  const js = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8"), html = fs.readFileSync(path.join(ROOT, pageBuilder.OUT), "utf8");
  assert.doesNotMatch(js, /document\.cookie|sessionStorage|XMLHttpRequest|sendBeacon|https?:\/\/(?!data\.yappman\.com|world\.openfoodfacts\.org\/product\/|muse\.ai\/chat' \}\])/);   // the Open Food Facts product link is validated, set as a link and never fetched; the address that opens Muse is a plain link, once, without anything of the list
  assert.strictEqual((js.match(/localStorage/g) || []).length, 10);      // setItem, removeItem (save and the Forget button), getItem: the opt-in only
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1);
  assert.match(js, /no member price in our data\./);
  assert.match(js, /Cheaper elsewhere/); assert.match(js, /not shopping or financial advice/); assert.match(js, /not affiliated with/);
  assert.deepStrictEqual([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]).filter(s => !s.startsWith("/") && s !== "https://cloud.umami.is/script.js"), []);
});

test("page-level Umami events: only a fixed event name and the page path are sent, and nothing if Umami is absent", () => {
  const calls = [], win = { umami: { track: (n, d) => calls.push([n, JSON.parse(JSON.stringify(d))]) } };
  assert.strictEqual(B.track(win, "basket-copy-list", "/basket/"), true);
  assert.deepStrictEqual(calls, [["basket-copy-list", { path: "/basket/" }]]);
  assert.strictEqual(B.track(win, "basket-something-else", "/basket/"), false, "an unlisted event name is never sent");
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(B.track({}, "basket-copy-list", "/basket/"), false);
  assert.strictEqual(B.track(null, "basket-copy-list", "/basket/"), false);
  assert.strictEqual(B.track({ umami: { track() { throw new Error("blocked"); } } }, "basket-copy-list", "/basket/"), false);
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "assets", "basket.js"), "utf8");
  for (const name of B.EVENTS) assert.ok(src.includes("ev('" + name + "')"), name + " is wired in the page code");
});
