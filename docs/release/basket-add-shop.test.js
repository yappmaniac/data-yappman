"use strict";
// Putting a fifth shop on the basket page: node --test docs/release/basket-add-shop.test.js
// Runs on a copy of the page's files in the temp folder. Skipped once Morrisons is on the list.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const ROOT = path.resolve(__dirname, "../.."), LIST = "data/basket-pilot-list.json";
const read = (r, f) => fs.readFileSync(path.join(r, f), "utf8").replace(/\r\n/g, "\n");
const LIVE = JSON.parse(read(ROOT, LIST)), skip = LIVE.shops.includes("morrisons") ? "Morrisons is on the list already" : false;
const SENT = JSON.parse(read(ROOT, "docs/release/basket-shop-sentences.json")).morrisons;

function site() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "bk-add-"));
  const copy = f => { fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true }); fs.writeFileSync(path.join(t, f), read(ROOT, f)); };
  for (const d of ["docs/release", "data/basket-pilot", "_template"]) for (const f of fs.readdirSync(path.join(ROOT, d))) if (/\.(js|json|html)$/.test(f) && !/\.test\.js$/.test(f)) copy(`${d}/${f}`);
  for (const f of new Set([LIST, "data/basket-pilot.json", "data/basket-example.json", "data/basket-photos.json", "assets/basket.js", "basket/index.html", "basket/prices/index.html", "basket/week-by-week/index.html", "notices/w41-skipped/index.html", ...SENT.map(s => s.file)])) copy(f);
  return t;
}
const items = LIVE.items.filter(i => Object.keys(i.cells).length >= 3 && i.kind === "o" && !/fillet|fat|frozen/i.test(i.name)).slice(0, 12);
const cells = items.map((it, k) => { const c = { n: it.n, item: it.id, id: String(800000 + k), name: `Morrisons plain thing ${k}`, pack: "1", q: "o" }; c.url = `https://groceries.morrisons.com/products/morrisons-plain-thing-${k}/${c.id}`; return c; });
const given = c => ({ shop: "morrisons", cells: c || cells });
const run = (t, args, file = given()) => { const f = path.join(t, "cells.json"); fs.writeFileSync(f, JSON.stringify(file)); return cp.spawnSync(process.execPath, ["docs/release/basket-add-shop.js", ...args.map(a => a === "CELLS" ? f : a), "--root", t], { cwd: t, encoding: "utf8" }); };
const all = t => { const o = {}; const walk = d => { for (const e of fs.readdirSync(path.join(t, d), { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : e.name !== "cells.json" && e.name !== "rows.json" && (o[path.join(d, e.name)] = read(t, path.join(d, e.name))); }; walk("."); return o; };
const changed0 = t => ["assets/basket.js", "basket/index.html", "basket/prices/index.html", "basket/week-by-week/index.html", ...SENT.map(s => s.file)];
const row = (c, more) => ({ retailer: "morrisons", retailerProductId: c.id, name: c.name, price: 1.5, ...more });

test("the products go on the list, the price files get 'not read' cells and no price, the page and the sentences name five shops, and the four shops' cells are untouched", { skip }, () => {
  const t = site(), before = all(t), r = run(t, ["morrisons", "CELLS"]);
  assert.strictEqual(r.status, 0, r.stderr); assert.match(r.stdout, /added morrisons: 12 products/);
  const l = JSON.parse(read(t, LIST)), was = JSON.parse(before[path.normalize(LIST)]);
  assert.deepStrictEqual(l.shops, ["aldi", "asda", "morrisons", "sainsburys", "tesco"]); assert.strictEqual(l.version, was.version, "the version stays: no shop loses its history");
  for (const it of l.items) { const c = it.cells.morrisons; delete it.cells.morrisons; if (c) assert.strictEqual(c.ean, undefined); }
  l.shops = was.shops; assert.strictEqual(JSON.stringify(l), JSON.stringify(was), "nothing else in the list changed");
  const P = require(path.join(t, "docs/release/build-basket-pilot.js")), now = P.readSplit(t); let n = 0;
  const old = require("./build-basket-pilot.js").readSplit(ROOT);
  for (const c of Object.values(now.cells)) if (c.morrisons) { n++; assert.deepStrictEqual(c.morrisons, { s: "x" }); delete c.morrisons; }
  assert.strictEqual(n, 12); assert.deepStrictEqual(now.cells, old.cells); assert.strictEqual(now.asOf.morrisons, undefined);
  assert.ok(!read(t, "data/basket-pilot.json").includes("morrisons"), "the old single file stays at four shops");
  for (const s of SENT) assert.ok(read(t, s.file).includes(s.to) && !read(t, s.file).includes(s.from), s.file);
  for (const f of ["basket/index.html", "basket/prices/index.html"]) assert.match(read(t, f), /Aldi, Asda, Morrisons, Sainsbury&rsquo;s and Tesco/, f);
  const why = read(t, "basket/prices/index.html"); assert.match(why, /Morrisons 12,/); assert.doesNotMatch(why, /not in this comparison|not included/);
  for (const s of ["We added Morrisons in January 2027. Morrisons shows no barcodes, so software matched its products by name, brand and size, and a second software read checked each match. A person has not checked the Morrisons matches line by line.",
    "A person checked the original 98 matches at Aldi, Asda, Sainsbury&rsquo;s and Tesco on 17 November 2026.", "Loyalty-card prices are left out unless you switch them on in the Basket check. Morrisons More Card prices are always left out.",
    "Morrisons is not read on Sundays. If we did not read a shop on a day, its prices say so and it has no total. Every price shows the date it was read.", "Morrisons, Sainsbury&rsquo;s and Tesco: prices are read with no store chosen. Aldi and Asda: prices are read for one fixed store"]) assert.ok(why.includes(s), s);
  const desc = /name="description" content="([^"]*)/.exec(read(t, "basket/index.html"))[1]; assert.ok(desc.length <= 160 && desc.includes("pick items, see the total at Aldi, Asda, Morrisons, Sainsbury's and Tesco"), desc);
  for (const f of changed0(t)) assert.doesNotMatch(read(t, f), /Morrisons (has )?joined/, f + ": it did not join, we added it");
  const week = read(t, "basket/week-by-week/index.html"); for (const s of ["We added Morrisons to the Basket check after this list was fixed, so it is not on this list.", "It covers Aldi, Asda, Sainsbury&rsquo;s and Tesco; Morrisons is not on this list.</p>",
    "Aldi, Asda, Sainsbury&rsquo;s and Tesco are named only to say where each price was read. Morrisons is named only to say it is not on this list. We are not affiliated with, endorsed by or supplied by any of them, and we do not have their permission."]) assert.ok(week.includes(s), s); assert.doesNotMatch(week, /<th scope="col">Morrisons|no total/);
  const changed = Object.keys(before).filter(f => all(t)[f] !== before[f]).map(f => f.replace(/\\/g, "/"));
  for (const f of changed) assert.ok([LIST, "basket/index.html", "basket/prices/index.html", "basket/week-by-week/index.html", ...SENT.map(s => s.file)].includes(f) || f.startsWith("data/basket-pilot/"), f);
});

test("the example list keeps its shops and its weeks: a shop that joined later is named, not counted", { skip }, () => {
  const t = site(), r = run(t, ["morrisons", "CELLS"]); assert.strictEqual(r.status, 0, r.stderr);
  const E = require(path.join(t, "docs/release/build-basket-example.js")), ex = E.load(t), h = E.html(ex, JSON.parse(read(t, LIST)));
  assert.deepStrictEqual(E.shopsIn(ex, JSON.parse(read(t, LIST))), ["aldi", "asda", "sainsburys", "tesco"]);
  assert.ok(h.includes("We added Morrisons to the Basket check after this list was fixed, so it is not on this list.")); assert.ok(!/no total|<th scope="col">Morrisons/.test(h));
});

test("with a proof read only products that were found, priced and carry the listed name go on; the others are named", { skip }, () => {
  const t = site(), f = path.join(t, "rows.json");
  fs.writeFileSync(f, JSON.stringify([...cells.slice(3).map(c => row(c)), row(cells[1], { price: null }), row(cells[2], { name: "Morrisons OTHER thing" }), { retailer: "tesco", retailerProductId: "1", name: "x", price: 1 }]));
  const rep = run(t, ["--report", "morrisons", "CELLS", "--proof", f]);
  assert.strictEqual(rep.status, 0, rep.stderr); assert.match(rep.stdout, /9 as listed, 1 gone, 1 without a price, 1 under another name, 1 rows of something else/); assert.match(rep.stdout, /is now "Morrisons OTHER thing"/);
  for (const enc of ["utf16le", "utf8"]) { const g = path.join(t, "rows-" + enc + ".json"); fs.writeFileSync(g, "\uFEFF" + fs.readFileSync(f, "utf8"), enc); assert.strictEqual(run(t, ["--report", "morrisons", "CELLS", "--proof", g]).stdout, rep.stdout, enc); fs.unlinkSync(g); }
  assert.deepStrictEqual(JSON.parse(read(t, LIST)).shops.length, 4, "a report writes nothing");
  const r = run(t, ["morrisons", "CELLS", "--proof", f]); assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(JSON.parse(read(t, LIST)).items.filter(i => i.cells.morrisons).length, 9);
});

test("anything wrong changes nothing: a page script that does not know the shop, a wrong item, link, host or double, a barcode, a sentence that moved, a failing match", { skip }, () => {
  const one = x => given([{ ...cells[0], ...x }, ...cells.slice(1)]);
  const cases = [[one({ item: "milk-of-another-kind" }), /not the item/], [one({ url: "https://www.tesco.com/shop/en-GB/products/800000" }), /not the product's page/], [one({ url: cells[0].url + "?x=1" }), /not the product's page/],
    [one({ id: cells[1].id }), /twice/], [one({ ean: ["5000181024043"] }), /no barcode/], [one({ q: "u" }), /malformed/], [{ ...given(), shop: "tesco" }, /not one for morrisons/], [one({ name: "Morrisons Savers Everyday Essentials thing" }), /value-tier/]];
  const t = site(), before = all(t);
  for (const [g, re] of cases) { const r = run(t, ["morrisons", "CELLS"], g); assert.strictEqual(r.status, 1, String(re)); assert.match(r.stderr, re); assert.match(r.stderr, /NOTHING CHANGED/); assert.deepStrictEqual(all(t), before, String(re)); }
  fs.writeFileSync(path.join(t, "llms.txt"), "moved"); const moved = all(t), r = run(t, ["morrisons", "CELLS"]); assert.match(r.stderr, /llms\.txt: expected 1/); assert.deepStrictEqual(all(t), moved);
  // a page script that does not know the shop, or knows another address for it: refused, in both modes
  for (const [from, to, re] of [[/'asda', 'morrisons', /, "'asda', ", /assets\/basket\.js is not ready/], [/groceries\.morrisons\.com/, "www.morrisons.com", /not the product's page/]]) {
    const u = site(), js = read(u, "assets/basket.js"), cut = js.replace(from, to); assert.notStrictEqual(cut, js); fs.writeFileSync(path.join(u, "assets/basket.js"), cut); const b = all(u);
    const q = run(u, ["morrisons", "CELLS"]); assert.match(q.stderr, re); assert.deepStrictEqual(all(u), b);
  }
});

test("the way back on a written objection: basket-remove-shop.js and --sentences-back leave no product, price or sentence of the shop as compared", { skip }, () => {
  const t = site(), before = all(t); assert.strictEqual(run(t, ["morrisons", "CELLS"], { ...given(), exceptions: [{ rule: "grade", n: cells[0].n, reason: "an accepted difference, for the test" }] }).status, 1, "an exception that matches nothing is refused");
  assert.deepStrictEqual(all(t), before); assert.strictEqual(run(t, ["morrisons", "CELLS"]).status, 0);
  const rm = cp.spawnSync(process.execPath, ["docs/release/basket-remove-shop.js", "morrisons", "--root", t], { cwd: t, encoding: "utf8" }); assert.strictEqual(rm.status, 0, rm.stderr);
  const bk = run(t, ["--sentences-back", "morrisons"]); assert.strictEqual(bk.status, 0, bk.stderr);
  for (const s of SENT) assert.strictEqual(read(t, s.file), before[path.normalize(s.file)], s.file);
  assert.ok(!read(t, LIST).includes("groceries.morrisons.com")); for (const [f, n] of [["basket/index.html", 0], ["basket/prices/index.html", 2], ["basket/week-by-week/index.html", 0]]) assert.strictEqual(read(t, f).replace(/^[\s\S]*<main|<\/main>[\s\S]*$/g, "").split("Morrisons").length - 1, n, f + ": named on the prices page only, as not compared");
});

test("the page script: the list file says which shops are shown; a shop not read that day has no read time of another shop; saved links keep their shops", () => {
  const B = require("../../assets/basket.js"), five = ["aldi", "asda", "morrisons", "sainsburys", "tesco"], four = five.filter(s => s !== "morrisons");
  try {
    assert.deepStrictEqual([...B.setRemoved([], four)], four); assert.deepStrictEqual(B.notCompared(), ["Morrisons"]); assert.deepStrictEqual([...B.setRemoved([])], four, "no list read yet: the first four");
    assert.deepStrictEqual([...B.setRemoved(["morrisons"], five)], four); assert.deepStrictEqual(B.notCompared(), ["Morrisons"]);
    assert.deepStrictEqual([...B.setRemoved([], five)], five); assert.deepStrictEqual(B.notCompared(), []);
    const p = { readFrom: "2027-01-10T05:45Z", readTo: "2027-01-10T06:18Z", asOf: Object.fromEntries(four.map(s => [s, "2027-01-10T06:18Z"])) }, f = B.freshness(p, Date.parse("2027-01-10T09:00Z")).find(x => x.shop === "morrisons");
    assert.strictEqual(f.text, "Morrisons: no prices read on Sunday 10 January 2027."); assert.strictEqual(f.stale, false); assert.strictEqual(f.unread, true);
    const o = s => ({ shop: s, schemes: {}, includeDiff: false }), code = s => B.encodeShare({ 1: 1 }, o(s));
    assert.deepStrictEqual(["aldi", "asda", "sainsburys", "tesco", "morrisons"].map(s => /v2\.(.)/.exec(code(s))[1]), ["0", "1", "2", "3", "4"], "old numbers stay, the new shop is last");
    assert.strictEqual(B.decodeShare(code("morrisons"), LIVE).opts.shop, "morrisons"); B.setRemoved([], four); assert.strictEqual(B.decodeShare(code("morrisons"), LIVE).opts.shop, null);
  } finally { B.setRemoved(LIVE.removedShops, LIVE.shops); }
});
