// Tests for the basket check: docs/release/build-basket-pilot.js, build-basket-page.js and assets/basket.js.   node --test docs/release/basket-pilot.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const B = require("../../assets/basket.js");
const pilot = require("./build-basket-pilot.js");
const pageBuilder = require("./build-basket-page.js");

const ROOT = path.join(__dirname, "..", "..");
const TPL = '<!DOCTYPE html>\n<html>\n<head>\n<title>x</title>\n<meta name="description" content="x">\n<meta property="og:title" content="x">\n<meta property="og:description" content="x">\n<meta property="og:url" content="x">\n<link rel="canonical" href="x">\n<link rel="stylesheet" href="/assets/site.css">\n</head>\n<body>\n<!-- site:nav active=institutions -->\n<nav aria-label="Main"><button class="nav-top" aria-expanded="false" aria-controls="panel-actors">actors</button><button class="nav-top" aria-expanded="false" aria-controls="panel-free">free</button><button class="nav-top active" aria-current="true" aria-expanded="false" aria-controls="panel-institutions">institutions</button></nav>\n<!-- /site:nav -->\n<main id="main" tabindex="-1">\nold\n</main>\n<footer>f</footer>\n</body>\n</html>\n';

// a small list: item 0 priced at all four shops, item 1 at three (not Aldi), item 2 with a size-differs cell, item 3 unconfirmed at Tesco
const cell = (id, name, q, extra = {}) => ({ id, name, pack: "1kg", url: "https://example.com/" + id, q, sz: 1000, su: "g", ...extra });
const LIST = {
  schema: 1, version: "t1", checkedOn: "2026-11-17", retired: [9],
  groups: [{ id: "gone", name: "Group one" }, { id: "gtwo", name: "Group two" }],
  shops: ["aldi", "asda", "sainsburys", "tesco"],
  items: [
    { n: 0, id: "a", g: "gone", name: "Item A, 1 kg", kind: "o", cells: { aldi: cell("a1", "Aldi A", "o"), asda: cell("a2", "Asda A", "o"), sainsburys: cell("a3", "Sains A", "o"), tesco: cell("a4", "Tesco A", "o") } },
    { n: 1, id: "b", g: "gone", name: "Item B, 1 kg", kind: "s", cells: { asda: cell("b2", "Brand B", "s"), sainsburys: cell("b3", "Brand B", "s"), tesco: cell("b4", "Brand B", "s") } },
    { n: 2, id: "c", g: "gtwo", name: "Item C, 1 kg", kind: "o", cells: { aldi: cell("c1", "Aldi C", "d", { d: 14 }), asda: cell("c2", "Asda C", "o"), sainsburys: cell("c3", "Sains C", "v"), tesco: cell("c4", "Tesco C", "o") } },
    { n: 3, id: "d", g: "gtwo", name: "Item D, 1 kg", kind: "o", cells: { aldi: cell("d1", "Aldi D", "o"), asda: cell("d2", "Asda D", "o"), tesco: cell("d4", "Tesco D", "u") } },
  ],
};
const row = (retailer, id, name, price, extra = {}) => ({ retailer, retailerProductId: id, name, price, loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: "2026-11-17T08:10:36Z", ...extra });
function fullRows() {
  const rows = [];
  for (const it of LIST.items) for (const [shop, c] of Object.entries(it.cells)) rows.push(row(shop, c.id, c.name, 2 + it.n + { aldi: -1, asda: 0, sainsburys: 0.1, tesco: 0.2 }[shop]));
  return rows;
}
function site(list = LIST, prices = null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bk-"));
  fs.mkdirSync(path.join(root, "data")); fs.mkdirSync(path.join(root, "notices/w41-skipped"), { recursive: true });
  fs.writeFileSync(path.join(root, "notices/w41-skipped/index.html"), TPL);
  fs.writeFileSync(path.join(root, pilot.LIST), JSON.stringify(list));
  if (prices) fs.writeFileSync(path.join(root, pilot.OUT), pilot.dump(prices));
  return root;
}
const prices = (rows = fullRows(), previous = null) => pilot.build(site(), rows, previous);
const NOW = Date.parse("2026-11-17T09:00:00Z");

// ---- the daily builder -------------------------------------------------------------------------------------------------------------

test("a full read gives a price for every cell, in pence, with the read window", () => {
  const p = prices();
  assert.strictEqual(p.readFrom, "2026-11-17T08:10Z"); assert.strictEqual(p.readTo, "2026-11-17T08:10Z"); assert.strictEqual(p.listVersion, "t1");
  assert.deepStrictEqual(p.cells[0].aldi, { p: 100, o: 1 }); assert.deepStrictEqual(p.cells[0].tesco, { p: 220, o: 1 });
  assert.strictEqual(Object.values(p.cells).reduce((n, o) => n + Object.keys(o).length, 0), 14);
});

test("an unconfirmed cell is held, a missing row is 'not read', a changed product name is held, a null price is 'no price': never guessed", () => {
  const rows = fullRows().filter(r => !(r.retailer === "asda" && r.retailerProductId === "b2"));
  rows.find(r => r.retailerProductId === "a3").name = "Something else entirely";
  rows.find(r => r.retailerProductId === "a1").price = null;
  const p = prices(rows);
  assert.strictEqual(p.cells[3].tesco.s, "h");      // unconfirmed pin
  assert.strictEqual(p.cells[1].asda.s, "x");       // no row
  assert.strictEqual(p.cells[0].sainsburys.s, "h"); // name changed since the pin
  assert.strictEqual(p.cells[0].aldi.s, "n");       // the page showed no price
});

test("member prices are kept only at the two shops with a scheme and only when below the regular price", () => {
  const rows = fullRows();
  rows.find(r => r.retailerProductId === "a4").loyaltyPrice = 1.5;     // Tesco, below 2.00
  rows.find(r => r.retailerProductId === "a3").loyaltyPrice = 5;       // Sainsbury's, above: ignored
  rows.find(r => r.retailerProductId === "a2").loyaltyPrice = 0.5;     // Asda has no scheme: ignored
  const p = prices(rows);
  assert.strictEqual(p.cells[0].tesco.m, 150); assert.strictEqual(p.cells[0].sainsburys.m, undefined); assert.strictEqual(p.cells[0].asda.m, undefined);
});

test("the builder fails closed and writes nothing on a bad read", () => {
  const bad = (rows, re, prev) => assert.throws(() => prices(rows, prev), re);
  bad([], /empty/); bad("x", /not a list/);
  bad(Array.from({ length: 2201 }, () => fullRows()[0]), /over the cap of 2200/);
  bad([...fullRows(), row("tesco", "zzz", "x", 0)], /outside 0 to 1000/);
  bad([...fullRows(), row("tesco", "zzz", "x", 5000)], /outside 0 to 1000/);
  bad([...fullRows(), { retailer: "lidl", retailerProductId: "1", price: 1, scrapedAt: "2026-11-17T08:10:36Z" }], /no valid retailer/);
  bad(fullRows().map(r => ({ ...r, scrapedAt: "2026-11-17T23:50:00Z" })).concat(fullRows().slice(0, 1).map(r => ({ ...r, scrapedAt: "2026-11-18T00:10:00Z" }))), /runs across two UTC days/);
  bad([{ ...fullRows()[0], scrapedAt: "garbage" }], /no valid scrapedAt/);
  bad(fullRows().filter(r => r.retailer === "aldi" || r.retailer === "asda"), /only 2 shops have rows/);
  bad([...fullRows(), ...Array.from({ length: 4 }, (_, i) => row("tesco", "u" + i, "unknown", 1))], /not in the pinned list/);
  bad(fullRows(), /older than the current file/, { readTo: "2026-11-18T08:10Z" });
});

test("a capped read that also holds the tail of the day before uses only the newest run", () => {
  const older = fullRows().slice(0, 5).map(r => ({ ...r, price: 9.99, scrapedAt: "2026-11-16T08:10:36Z" }));
  const p = prices([...fullRows(), ...older]);
  assert.strictEqual(p.ignoredOlder, 5); assert.strictEqual(p.rowsRead, 14); assert.strictEqual(p.cells[0].aldi.p, 100);
});

test("re-running the same read is allowed (equal is not older)", () => {
  const first = prices();
  assert.deepStrictEqual(prices(fullRows(), first), first);
});

test("a repeated row for a product counts once: the latest read wins", () => {
  const rows = fullRows(); rows.push({ ...rows[0], price: 9, scrapedAt: "2026-11-17T08:30:00Z" });
  assert.strictEqual(prices(rows).cells[0].aldi.p, 900);
});

test("--check passes on a built file and finds a tampered or stale one", () => {
  const root = site(LIST, prices());
  assert.deepStrictEqual(pilot.check(root), []);
  const f = path.join(root, pilot.OUT), d = JSON.parse(fs.readFileSync(f, "utf8"));
  d.cells[0].tesco.m = 999; fs.writeFileSync(f, pilot.dump(d));
  assert.match(pilot.check(root).join("\n"), /member price is not below the regular price/);
  d.cells[0].tesco = {}; fs.writeFileSync(f, pilot.dump(d));
  assert.match(pilot.check(root).join("\n"), /neither a status nor a price/);
  d.listVersion = "old"; fs.writeFileSync(f, pilot.dump(d));
  assert.match(pilot.check(root).join("\n"), /was built for list old/);
});

test("the committed list and prices agree (when present)", () => {
  if (!fs.existsSync(path.join(ROOT, pilot.OUT))) return;
  assert.deepStrictEqual(pilot.check(ROOT), []);
});

test("the command line writes atomically, refuses an older read and leaves the file alone", () => {
  const root = site(), rows = path.join(root, "rows.json");
  fs.writeFileSync(rows, JSON.stringify(fullRows()));
  const script = path.join(__dirname, "build-basket-pilot.js");
  assert.match(cp.execFileSync("node", [script, "--run", rows, "--root", root], { encoding: "utf8" }), /wrote data\/basket-pilot\.json: 14 cells/);
  const before = fs.readFileSync(path.join(root, pilot.OUT), "utf8");
  fs.writeFileSync(rows, JSON.stringify(fullRows().map(r => ({ ...r, scrapedAt: "2026-11-16T08:10:36Z" }))));
  const r = cp.spawnSync("node", [script, "--run", rows, "--root", root], { encoding: "utf8" });
  assert.strictEqual(r.status, 1); assert.match(r.stderr, /NOTHING WRITTEN\. the read .* is older/);
  assert.strictEqual(fs.readFileSync(path.join(root, pilot.OUT), "utf8"), before);
});

// ---- the page builder ---------------------------------------------------------------------------------------------------------------

test("the page is built from the template, names the four shops alphabetically, holds no prices and has the approved fixed lines", () => {
  const p = pageBuilder.all(pageBuilder.build(site()));
  assert.ok(p.includes("<title>Compare supermarket prices for your shopping list — Yappman Data</title>")); assert.match(p, /<h1>Compare supermarket prices for your shopping list<\/h1>/);
  assert.match(p, /what your list comes to at Aldi, Asda, Sainsbury&rsquo;s and Tesco, with the date the prices were read\./);
  assert.match(p, /Morrisons is not in this comparison\./);
  assert.match(p, /Aldi, Asda, Sainsbury&rsquo;s and Tesco are named only to say where each price was read\. Morrisons is named only to say it is not included\. We are not affiliated with, endorsed by or supplied by any of them, and we do not have their permission\./);
  assert.match(p, /A person checked every match on 17 November 2026\./);
  assert.match(p, /write to <a href="mailto:info@yappman\.com">info@yappman\.com<\/a>; we normally reply within one working day\. If a shop asks us in writing to stop, we stop collecting and showing its prices the day we read the message\./);
  assert.match(p, /<link rel="stylesheet" href="\/assets\/basket\.css">/); assert.match(p, /<script src="\/assets\/basket\.js" defer><\/script>/);
  assert.doesNotMatch(p, /£\d|&pound;\d/); assert.equal((p.match(/nav-top active/g) || []).length, 2, "both pages, once each"); assert.match(p, /nav-top active" aria-current="true" aria-expanded="false" aria-controls="panel-free"/);
  assert.match(p, /like-for-like check of 4 everyday items/);
});

test("an offer shown by the shop is flagged (multibuy text or a was-price), never applied, and the note says so", () => {
  const rows = fullRows();
  rows.find(r => r.retailerProductId === "a4").promotionText = "Any 2 for £4";
  rows.find(r => r.retailerProductId === "a2").wasPrice = 3;
  rows.find(r => r.retailerProductId === "a3").promotionText = "   ";           // blank text is no offer
  const p = prices(rows);
  assert.strictEqual(p.cells[0].tesco.f, 1); assert.strictEqual(p.cells[0].asda.f, 1); assert.strictEqual(p.cells[0].sainsburys.f, undefined);
  assert.strictEqual(p.cells[0].tesco.p, 220);                                  // the price is still the one-item price
  const ci = B.cellInfo(LIST.items[0], "tesco", p, opts(), "17 Nov 2026");
  assert.match(ci.note.join(" "), /An offer is listed for this item\. The price is for one item; multibuy and card terms are not applied\./);
  assert.strictEqual(ci.price, 220);
  assert.strictEqual(B.cellInfo(LIST.items[0], "sainsburys", p, opts(), "x").note.length, 0);
});

test("the Prices text says what the price is, that a price cut is included, that card and multibuy are not used, and states the Aldi limit", () => {
  const p = pageBuilder.all(pageBuilder.build(site()));
  assert.match(p, /Each price is for one item without a loyalty card, as read without signing in\. A temporary price cut is already included\. Multi-buy offers, vouchers and personal offers are never applied\. Loyalty-card prices are left out unless you switch them on in the Basket check\. An Aldi price may be a cut that is not marked\./);
  assert.doesNotMatch(p, /product information|the shop shows|shop&rsquo;s own product/i);
  assert.doesNotMatch(p, /Tesco and Sainsbury&rsquo;s: prices are read|Prices are read once a day/);  // held back until confirmed (list.statements)
  assert.doesNotMatch(p.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<footer[\s\S]*<\/footer>/, ""), /product page|read this page|shows everyone|shown to everyone|the website set|from each shop's website/i);
});

test("the page text, script and styles contain none of the banned words", () => {
  const html = pageBuilder.withoutCredits(pageBuilder.all(pageBuilder.build(site()))).replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<footer[\s\S]*<\/footer>/, " ").replace(/<[^>]*>/g, " ");
  const jsSrc = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const js = [...jsSrc.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)].map(m => m[1] || m[2] || "").filter(t => /\s/.test(t.trim()) && t.length > 8).join("\n");   // the sentences a visitor can read
  const css = fs.readFileSync(path.join(ROOT, "assets/basket.css"), "utf8");
  for (const [what, text] of [["page", html], ["script strings", js.replace(/CC BY-SA 3\.0/g, "")]]) for (const re of pageBuilder.BANNED) assert.doesNotMatch(text, re, `${what} contains ${re}`);   // the photo credit names its licence (creditNode)
  assert.doesNotMatch(css, /@import|url\(/);
  // the 17 Nov phrasing must not return in the script strings either, and "cheaper" appears only in the named headline
  assert.doesNotMatch(js, /the shop shows|from each shop's website|each shop's website|shows everyone/i);
  assert.doesNotMatch(js.replace(/Cheaper elsewhere:|cheaper-elsewhere line|Cheaper than last week at /g, ""), /cheaper/i);
});

test("the builder refuses text with a banned word, and --check finds a stale page", () => {
  const root = site();
  pageBuilder.write(root, pageBuilder.build(root));
  assert.deepStrictEqual(pageBuilder.check(root), []);
  fs.appendFileSync(path.join(root, pageBuilder.OUT), "x");
  assert.match(pageBuilder.check(root)[0], /is not what the list gives/);
  const l2 = JSON.parse(JSON.stringify(LIST)); l2.checkedOn = "17 November";
  assert.throws(() => pageBuilder.build(site(l2)), /bad date/);
});

// ---- the page logic (assets/basket.js) -----------------------------------------------------------------------------------------------

const opts = (o = {}) => ({ schemes: {}, includeDiff: false, ...o });
const calc = (picks, o = opts(), p = prices(), now = NOW) => B.compute(LIST, p, picks, o, now);

test("the lowest-total mark goes to the lowest total among the shops that priced EVERY picked item, ties shown as ties", () => {
  const r = calc({ 0: 1, 1: 1 });                       // Aldi has no item B: not eligible
  assert.strictEqual(r.mark.kind, "lowest"); assert.deepStrictEqual(r.mark.shops, ["asda"]); assert.strictEqual(r.mark.count, 3);
  assert.strictEqual(r.per.aldi.complete, false); assert.strictEqual(r.per.aldi.priced, 1);
  const tie = prices(fullRows().map(r => (r.retailer === "sainsburys" ? { ...r, price: 3 } : r.retailer === "asda" ? { ...r, price: 3 } : r)));
  assert.deepStrictEqual(calc({ 1: 1 }, opts(), tie).mark.shops.slice().sort(), ["asda", "sainsburys"]);
});

test("only one shop pricing everything gives no 'lowest'; none gives the 'cannot be compared' line", () => {
  const r = calc({ 1: 1, 3: 1 });                                             // B: Asda, Sainsbury's, Tesco. D: Aldi and Asda only (Tesco held, Sainsbury's has no cell)
  assert.strictEqual(r.mark.kind, "only"); assert.deepStrictEqual(r.mark.shops, ["asda"]);
  assert.strictEqual(calc({ 3: 1 }).mark.kind, "lowest");                     // item D alone: Aldi and Asda both price it
  const noAsdaD = prices(fullRows().filter(x => x.retailerProductId !== "d2"));
  assert.strictEqual(calc({ 1: 1, 3: 1 }, opts(), noAsdaD).mark.kind, "nobody");
});

test("an item no shop prices at all leaves every shop incomplete", () => {
  const p = prices(fullRows().filter(r => r.retailerProductId !== "b2" && r.retailerProductId !== "b3" && r.retailerProductId !== "b4"));
  assert.strictEqual(calc({ 1: 1 }, opts(), p).mark.kind, "nobody");
});

test("the mark is not shown on prices older than two days; totals are still computed", () => {
  const r = calc({ 0: 1 }, opts(), prices(), Date.parse("2026-11-20T09:00:00Z"));
  assert.strictEqual(r.stale, true); assert.ok(r.per.aldi.total > 0);
  assert.strictEqual(calc({ 0: 1 }, opts(), prices(), Date.parse("2026-11-19T07:00:00Z")).stale, false);
});

test("a size-differs or value-range cell is shown with a note but left out of totals unless the visitor includes different sizes", () => {
  const off = calc({ 2: 1 }), on = calc({ 2: 1 }, opts({ includeDiff: true }));
  assert.strictEqual(off.per.aldi.priced, 0); assert.strictEqual(off.per.sainsburys.priced, 0); assert.strictEqual(off.per.asda.priced, 1);
  assert.strictEqual(on.per.aldi.priced, 1); assert.strictEqual(on.per.sainsburys.priced, 1);
  const ci = B.cellInfo(LIST.items[2], "aldi", prices(), opts(), "17 Nov 2026");
  assert.strictEqual(ci.state, "priced"); assert.strictEqual(ci.counts, false); assert.match(ci.note.join(" "), /Pack size differs \(1kg here; the item is Item C, 1 kg\); left out of totals unless you include different sizes\./);
  assert.match(B.cellInfo(LIST.items[2], "sainsburys", prices(), opts(), "d").note.join(" "), /Value-range product/);
});

test("a missing cell always says why, in the fixed words, never blank or zero", () => {
  const rows = fullRows().filter(r => r.retailerProductId !== "a2"); rows.find(r => r.retailerProductId === "a1").price = null;
  const p = prices(rows), rd = "17 Nov 2026";
  assert.strictEqual(B.cellInfo(LIST.items[1], "aldi", p, opts(), rd).text, "No matching product at this shop.");
  assert.strictEqual(B.cellInfo(LIST.items[0], "asda", p, opts(), rd).text, "No price read on 17 Nov 2026.");
  assert.strictEqual(B.cellInfo(LIST.items[0], "aldi", p, opts(), rd).text, "No price was shown for this product on 17 Nov 2026.");
  assert.strictEqual(B.cellInfo(LIST.items[3], "tesco", p, opts(), rd).text, "Held while we check the match.");
});

test("member prices count only when the scheme is ticked, are labelled in the cell, and fall back to the regular price with a marker", () => {
  const rows = fullRows(); rows.find(r => r.retailerProductId === "a4").loyaltyPrice = 1.5;
  const p = prices(rows), rd = "17 Nov 2026";
  const off = B.cellInfo(LIST.items[0], "tesco", p, opts(), rd), on = B.cellInfo(LIST.items[0], "tesco", p, opts({ schemes: { tesco: true } }), rd);
  assert.strictEqual(off.price, 220); assert.strictEqual(on.price, 150);
  assert.match(on.note.join(" "), /Clubcard Price £1\.50; regular £2\.20\./);
  assert.match(B.cellInfo(LIST.items[1], "tesco", p, opts({ schemes: { tesco: true } }), rd).note.join(" "), /regular price \(no member price shown\)/);
  assert.strictEqual(B.cellInfo(LIST.items[0], "asda", p, opts({ schemes: { asda: true } }), rd).note.length, 0);   // Asda has no scheme in the data
  assert.strictEqual(calc({ 0: 1 }, opts(), p).memberNotUsed.tesco, 1);                                           // "N of your items showed a lower Clubcard Price"
  assert.strictEqual(calc({ 0: 1 }, opts({ schemes: { tesco: true } }), p).memberNotUsed.tesco, 0);
});

test("the second line totals the items every shop priced; the split counts same product and comparable own-label", () => {
  const r = calc({ 0: 1, 1: 2, 3: 1 });
  assert.strictEqual(r.common.length, 1); assert.strictEqual(r.commonTotals.aldi, 100);
  assert.deepStrictEqual(r.split, { s: 1, o: 2 });
});

test("how many items are priced at four, three, two and one shops uses only cells that count", () => {
  const c = B.coverage(LIST, prices());
  assert.strictEqual(c[4], 1);            // item A
  assert.strictEqual(c[3], 1);            // item B
  assert.strictEqual(c[2], 2);            // item D (Aldi, Asda) and item C (Asda, Tesco: the size-differs and value-range cells do not count)
});

test("unit prices are worked out from price and pack size, per kg, per litre or each, and omitted when no size is known", () => {
  assert.strictEqual(B.unitText({ sz: 500, su: "g" }, 150), "£3.00 per kg");
  assert.strictEqual(B.unitText({ sz: 2000, su: "ml" }, 265), "£1.33 per litre");
  assert.strictEqual(B.unitText({ sz: 12, su: "ea" }, 300), "£0.25 each");
  assert.strictEqual(B.unitText({}, 300), "");
});

test("the share link round-trips, is 3 characters per item, ignores unknown ids, says retired ones are gone and rejects junk", () => {
  const picks = { 0: 1, 1: 20, 3: 7 }, o = opts({ schemes: { tesco: true, sainsburys: false }, includeDiff: true });
  const h = B.encodeShare(picks, o);
  assert.strictEqual(h.length, "#v1.".length + 9 + "~101".length);
  const d = B.decodeShare(h, LIST);
  assert.deepStrictEqual(d.picks, picks); assert.deepStrictEqual(d.opts, { shop: null, schemes: { tesco: true, sainsburys: false }, includeDiff: true });
  const withUnknown = B.decodeShare("#v1.0010zz1~000".slice(0, 0) + "#v1." + "001" + "0z1" + "091~000", LIST);
  assert.deepStrictEqual(withUnknown.picks, { 0: 1 }); assert.strictEqual(withUnknown.unknown, 1); assert.strictEqual(withUnknown.retired, 1);
  for (const bad of ["", "#", "#v2.001~000", "#v2.9001~000", "#v2.0001~00", "#v1.00~000", "#v1.001~00", "#v1.001~002", "#v1.0021~000".slice(0, 12) + "x"]) assert.strictEqual(B.decodeShare(bad, LIST), null, bad);
  assert.ok(B.encodeShare(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i, 3])), opts()).length < 320);   // 100 items
});

test("the CSV has the notice row, the column row, only the visitor's items, and neutralises formula-like cells", () => {
  const l2 = JSON.parse(JSON.stringify(LIST)); l2.items[0].cells.aldi.name = '=HYPERLINK("x")';
  const csv = B.toCsv(l2, prices(), { 0: 2 }, opts());
  const lines = csv.split("\r\n");
  assert.match(lines[0], /^"Prices read by our software, without signing in, Tuesday 17 November 2026 at 08:10 UTC\. Basis: regular prices\. Method: https:\/\/data\.yappman\.com\/basket\/prices\/#how-this-works \. Aldi, Asda, Sainsbury's and Tesco are named only/);
  assert.match(lines[0], /Morrisons is named only to say it is not included\..*info@yappman\.com/);
  assert.match(lines[1], /^Item,Group,Quantity,Shop,Product,Pack,Match,Price \(GBP\),Unit price,Counted in total,Note,Shop link$/);
  assert.ok(lines.some(l => l.includes("'=HYPERLINK(")));
  assert.ok(!csv.includes("Item B")); assert.match(csv, /Total at Aldi/);
  assert.strictEqual(B.csvCell("a,b"), '"a,b"'); assert.strictEqual(B.csvCell('say "x"'), '"say ""x"""');
});

test("the copied list has the date, the basis, the notice and the totals, grouped by our groups", () => {
  const t = B.toText(LIST, prices(), { 0: 1, 2: 3 }, opts({ schemes: { tesco: true } }));
  assert.match(t, /Basket check, Tuesday 17 November 2026/); assert.match(t, /GROUP ONE\n {2}1 x Item A, 1 kg/); assert.match(t, /GROUP TWO\n {2}3 x Item C, 1 kg/);
  assert.match(t, /Tesco Clubcard Prices where shown/); assert.match(t, /Aldi: £/);
});

test("the script sends nothing: no cookie, no beacon, no network beyond the same-site files, one storage key, no new scripts", () => {
  const src = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8");
  assert.doesNotMatch(src, /document\.cookie|sendBeacon|XMLHttpRequest|WebSocket|createElement\(['"]script|innerHTML|insertAdjacentHTML|eval\(|new Function|gtag|analytics/i);
  // Umami: the one deliberate exception (15 Dec 2026): a fixed list of page-level button events, sent only through Basket.track (name and page path, nothing else).
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.strictEqual((code.match(/umami/gi) || []).length, (code.match(/win\.umami/g) || []).length, "umami appears only as win.umami inside track");
  assert.strictEqual((code.match(/\.umami\.track\(/g) || []).length, 1);
  assert.match(code, /win\.umami\.track\(name, \{ path: path \}\)/);
  assert.deepStrictEqual([...src.matchAll(/get\('(\/[^']+)'\)/g)].map(m => m[1]).sort(), ["/data/basket-photos.json", "/data/basket-pilot-list.json", "/data/basket-pilot.json", "/data/basket-pilot/index.json"]);   // three same-site files; the photo manifest is optional (the page falls back to the aisle icons)
  assert.strictEqual((src.match(/fetch\(/g) || []).length, 1);
  assert.deepStrictEqual([...new Set([...src.matchAll(/localStorage\.\w+\(([A-Za-z']+)/g)].map(m => m[1]))], ["KEY", "LKEY"]);   // the one list and settings, and My lists (basket-lists.test.js)
  assert.match(src, /KEY = 'yd-basket-v1'/);
});

test("the Where sentence appears only when the list file says the store setting is confirmed", () => {
  const off = pageBuilder.all(pageBuilder.build(site()));
  assert.doesNotMatch(off, /Asda and Aldi: prices are read/);
  const on = pageBuilder.all(pageBuilder.build(site({ ...LIST, statements: { storeSetting: true, dailyRead: false } })));
  assert.match(on, /Sainsbury&rsquo;s and Tesco: prices are read with no store chosen\. Aldi and Asda: prices are read for one fixed store or service area, so they may differ from the price at your local store\./);
});

// ---- taking one shop off the page (removedShops in the list file; docs/release/basket-remove-shop.js) -------------------------------

const remover = require("./basket-remove-shop.js");
const LISTR = (removed = []) => ({ ...LIST, statements: { storeSetting: true, dailyRead: false }, removedShops: removed });
const textOf = html => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]*>/g, " ");
const siteR = (removed = []) => { const root = site(LISTR(removed), prices()); fs.mkdirSync(path.join(root, "basket"), { recursive: true }); fs.writeFileSync(path.join(root, pageBuilder.OUT), pageBuilder.build(root).get(pageBuilder.OUT)); return root; };
const PUBLIC = [pilot.LIST, pilot.OUT, pageBuilder.OUT];
// every product name, id and link of one shop in a list; a name that another shop's entry also carries is not that shop's alone
function productStrings(list, shop) {
  const others = new Set(); for (const it of list.items) for (const [s, c] of Object.entries(it.cells)) if (s !== shop) others.add(c.name);
  const out = []; for (const it of list.items) { const c = it.cells[shop]; if (c) { out.push(`"id":"${c.id}"`, c.url); if (!others.has(c.name)) out.push(c.name); } }
  return out;
}

test("with no shop removed the page and the script behave exactly as before", () => {
  assert.strictEqual(pageBuilder.all(pageBuilder.build(site(LISTR()))), pageBuilder.all(pageBuilder.build(site({ ...LIST, statements: { storeSetting: true, dailyRead: false } }))));
  assert.deepStrictEqual(B.setRemoved([]), ["aldi", "asda", "sainsburys", "tesco"]);
  assert.deepStrictEqual(B.setRemoved(undefined), ["aldi", "asda", "sainsburys", "tesco"]);
});

test("a removed shop is named nowhere on the page except as not included", () => {
  const p = pageBuilder.all(pageBuilder.build(site(LISTR(["asda"])))), t = textOf(p);
  assert.match(p, /<meta name="description" content="[^"]*see the total at Aldi, Sainsbury(&#39;|')s and Tesco and when/);
  assert.match(p, /comes to at Aldi, Sainsbury&rsquo;s and Tesco, with the date/);
  assert.match(t, /Aldi, Sainsbury&rsquo;s and Tesco are listed in alphabetical order/);
  assert.match(t, /Asda and Morrisons are not in this comparison\./);
  assert.match(t, /each matched to a product at (two|three) to three of Aldi, Sainsbury(&#39;|&rsquo;|')s and Tesco|at three shops\./);
  assert.match(t, /Sainsbury&rsquo;s and Tesco: prices are read with no store chosen\. Aldi: prices are read for one fixed store or service area/);
  assert.match(t, /Aldi, Sainsbury&rsquo;s and Tesco are named only to say where each price was read\. Asda and Morrisons are named only to say they are not included\./);
  assert.strictEqual((t.match(/Asda/g) || []).length, 2, "Asda appears only in the two not-included sentences");
  assert.doesNotMatch(p.match(/<meta name="description"[^>]*>/)[0], /Asda/);
  assert.match(p, /shows its products and sizes\. Asda and Morrisons are not in this comparison\.<\/p>/);   // the sentence gives no reason
});

test("removing a scheme shop drops its scheme name; removing Aldi drops the Aldi-only notes", () => {
  const noTesco = textOf(pageBuilder.all(pageBuilder.build(site(LISTR(["tesco"])))));
  assert.match(noTesco, /Nectar Prices is the shop&rsquo;s own scheme name\./); assert.doesNotMatch(noTesco, /Clubcard/);
  assert.match(noTesco, /Sainsbury&rsquo;s: prices are read with no store chosen\. Aldi and Asda: prices are read/);
  const noAldi = textOf(pageBuilder.all(pageBuilder.build(site(LISTR(["aldi"])))));
  assert.doesNotMatch(noAldi, /An Aldi price may be a cut|Aldi stock is not shown/);
  assert.match(noAldi, /Asda: prices are read for one fixed store or service area/);
});

test("the list file is refused if removedShops is not a list of its own shops, or fewer than two shops would stay", () => {
  assert.throws(() => pageBuilder.build(site(LISTR(["lidl"]))), /removedShops must name shops from the list/);
  assert.throws(() => pageBuilder.build(site(LISTR(["asda", "asda"]))), /once each/);
  assert.throws(() => pageBuilder.build(site(LISTR(["aldi", "asda", "tesco"]))), /at least two shops must stay/);
  assert.match(textOf(pageBuilder.all(pageBuilder.build(site(LISTR(["aldi", "asda"]))))), /at two shops\.|each matched to a product at (one|two) to two of Sainsbury(&#39;|&rsquo;|')s and Tesco/);
});

test("the page script leaves a removed shop out of totals, the lowest-total mark, the CSV and the copied text", () => {
  const p = prices(), picks = { 0: 1, 1: 2 }, o = () => ({ schemes: { tesco: false, sainsburys: false }, includeDiff: false });
  try {
    B.setRemoved(["aldi"]);
    assert.deepStrictEqual(B.SHOPS, ["asda", "sainsburys", "tesco"]);
    const r = B.compute(LIST, p, picks, o(), NOW);
    assert.deepStrictEqual(Object.keys(r.per), ["asda", "sainsburys", "tesco"]);
    assert.strictEqual(r.mark.kind, "lowest"); assert.strictEqual(r.mark.count, 3); assert.deepStrictEqual(r.mark.shops, ["asda"]);
    const csv = B.toCsv(LIST, p, picks, o()), txt = B.toText(LIST, p, picks, o());
    assert.doesNotMatch(csv.split("\r\n").slice(1).join("\n"), /Aldi/);                       // no Aldi row or total
    assert.match(csv.split("\r\n")[0], /Asda, Sainsbury's and Tesco are named only to say where each price was read\. Aldi and Morrisons are named only to say they are not included\./);
    assert.doesNotMatch(txt.split("\n").slice(2).join("\n"), /Aldi/);
    const cov = B.coverage(LIST, p);
    assert.strictEqual(cov[4], 0); assert.strictEqual(cov[3] + cov[2] + cov[1], 4);          // counted over the three shops shown
    B.setRemoved(["tesco"]);
    assert.strictEqual(B.compute(LIST, p, picks, o(), NOW).memberNotUsed.tesco, 0);
  } finally { B.setRemoved([]); }
  assert.deepStrictEqual(Object.keys(B.compute(LIST, p, picks, o(), NOW).per), ["aldi", "asda", "sainsburys", "tesco"]);
});

test("the removal script takes the shop's product entries and cells out, rebuilds the page, and the checks still pass", () => {
  const root = siteR();
  const asda = productStrings(LISTR(), "asda");
  assert.ok(asda.length >= 8);
  const r = remover.apply(root, "asda", false);
  assert.deepStrictEqual(r.after, ["asda"]); assert.strictEqual(r.entries, 4); assert.strictEqual(r.cells, 4); assert.strictEqual(r.changed, true);
  const list = JSON.parse(fs.readFileSync(path.join(root, pilot.LIST), "utf8"));
  const want = JSON.parse(JSON.stringify(LISTR(["asda"]))); for (const it of want.items) delete it.cells.asda;   // a copy: LIST is shared
  assert.deepStrictEqual(list, want);                               // the list less Asda, and nothing else
  const d = JSON.parse(fs.readFileSync(path.join(root, pilot.OUT), "utf8"));
  assert.ok(Object.values(d.cells).every(o => !("asda" in o)));
  assert.ok(d.cells[0].tesco.p > 0 && d.cells[0].aldi.p > 0);                                   // the other shops are untouched
  assert.deepStrictEqual(pilot.check(root), []); assert.deepStrictEqual(pageBuilder.check(root), []);
  assert.match(fs.readFileSync(path.join(root, pageBuilder.OUT), "utf8"), /everyday items at Aldi, Sainsbury&rsquo;s and Tesco\. Free/); assert.match(fs.readFileSync(path.join(root, pageBuilder.PRICES), "utf8"), /comes to at Aldi, Sainsbury&rsquo;s and Tesco, with the date/);
  const again = remover.apply(root, "asda", false);                                              // a second run changes nothing
  assert.strictEqual(again.changed, false); assert.strictEqual(again.entries, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, pilot.LIST), "utf8")), list);
});

test("after a removal no public file holds any product name, id or link of the removed shop", () => {
  for (const shop of ["aldi", "asda", "sainsburys", "tesco"]) {
    const root = siteR(), strings = productStrings(LISTR(), shop);
    const before = PUBLIC.map(f => fs.readFileSync(path.join(root, f), "utf8")).join("\n");
    assert.ok(strings.some(s => before.includes(s)), "the fixture holds the shop's entries before the removal");
    remover.apply(root, shop, false);
    for (const f of PUBLIC) {
      const text = fs.readFileSync(path.join(root, f), "utf8");
      for (const s of strings) assert.ok(!text.includes(s), `${f} still holds ${JSON.stringify(s)} of ${shop}`);
    }
    const listText = fs.readFileSync(path.join(root, pilot.LIST), "utf8");
    assert.strictEqual((listText.match(new RegExp(`"${shop}"`, "g")) || []).length, 2);         // only in "shops" and "removedShops"
    const dataText = fs.readFileSync(path.join(root, pilot.OUT), "utf8");
    assert.ok(!dataText.includes(`"${shop}"`), "the data file has no cell for the shop");
  }
});

test("the removal script refuses an unknown shop or a third removal and changes nothing; restore only reopens the column", () => {
  const root = siteR();
  const snap = () => PUBLIC.map(f => fs.readFileSync(path.join(root, f), "utf8")).join("|");
  const s0 = snap();
  assert.throws(() => remover.apply(root, "lidl", false), /is not one of the shops/); assert.strictEqual(snap(), s0);
  remover.apply(root, "asda", false); remover.apply(root, "aldi", false);
  const s2 = snap();
  assert.throws(() => remover.apply(root, "tesco", false), /at least two shops must stay/); assert.strictEqual(snap(), s2);
  const r = remover.apply(root, "asda", true);
  assert.deepStrictEqual(r.after, ["aldi"]);
  assert.match(fs.readFileSync(path.join(root, pageBuilder.PRICES), "utf8"), /comes to at Asda, Sainsbury&rsquo;s and Tesco, with the date/);
  const list = JSON.parse(fs.readFileSync(path.join(root, pilot.LIST), "utf8"));
  assert.ok(list.items.every(it => !it.cells.asda), "restore does not put the product entries back: the list is regenerated by a person");
  assert.deepStrictEqual(pilot.check(root), []);
  const noEntry = site(LIST, prices());
  assert.throws(() => remover.apply(noEntry, "asda", false), /expected exactly one "removedShops"/);
});

test("a product entry the script cannot take out cleanly stops it with nothing changed", () => {
  const odd = LISTR(); odd.items = JSON.parse(JSON.stringify(odd.items)); odd.items[0].cells.asda.name = "Asda {odd} name";
  const root = site(odd, prices()); fs.mkdirSync(path.join(root, "basket"), { recursive: true });
  const before = fs.readFileSync(path.join(root, pilot.LIST), "utf8");
  assert.throws(() => remover.apply(root, "asda", false), /nothing changed/);
  assert.strictEqual(fs.readFileSync(path.join(root, pilot.LIST), "utf8"), before);
});

test("the live list file is valid in either state: removedShops lists known shops once each and leaves at least two", () => {
  const s = fs.readFileSync(path.join(ROOT, pilot.LIST), "utf8"), list = JSON.parse(s);
  assert.strictEqual((s.match(/"removedShops":\[[^\]]*\]/g) || []).length, 1);                  // the entry the removal script edits
  const removed = list.removedShops;
  assert.ok(Array.isArray(removed) && removed.every(x => list.shops.includes(x)) && new Set(removed).size === removed.length);
  assert.ok(list.shops.length - removed.length >= 2);
  for (const it of list.items) for (const x of removed) assert.ok(!it.cells[x], `${it.id} still has an entry for removed shop ${x}`);
  if (fs.existsSync(path.join(ROOT, pilot.OUT))) {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, pilot.OUT), "utf8"));
    for (const o of Object.values(d.cells)) for (const x of removed) assert.ok(!(x in o), `the data file still has a cell for removed shop ${x}`);
  }
  assert.deepStrictEqual(pageBuilder.check(ROOT), []);                                           // the page agrees with the list in either state
});

test("regenerating the list keeps a removed shop out and keeps the switched-on statements", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bk-gen-")), pinned = path.join(dir, "pinned.json"), out = path.join(dir, "list.json");
  const c = (shop, id) => ({ shop, id, name: `${shop} milk`, pack: "2L", url: `https://example.com/${shop}/${id}`, quality: "comparable own-label", size_value: 2000, size_unit: "ml" });
  fs.writeFileSync(pinned, JSON.stringify([{ slot: "milk-semi-2l", category: "dairy-eggs", variant: "own-label", cells: [c("aldi", "1"), c("asda", "2"), c("sainsburys", "3"), c("tesco", "4")] }]));
  const gen = () => cp.spawnSync("python", ["-I", path.join(ROOT, "docs/release/make_basket_pilot_list.py"), pinned, "--out", out], { encoding: "utf8" });
  let r = gen(); assert.strictEqual(r.status, 0, r.stderr);
  let list = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.deepStrictEqual(list.removedShops, []); assert.deepStrictEqual(Object.keys(list.items[0].cells), ["aldi", "asda", "sainsburys", "tesco"]);
  list.removedShops = ["asda"]; list.statements.dailyRead = true; delete list.items[0].cells.asda;
  fs.writeFileSync(out, JSON.stringify(list));
  r = gen(); assert.strictEqual(r.status, 0, r.stderr); assert.match(r.stdout, /removed shops kept out: asda/);
  list = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.deepStrictEqual(list.removedShops, ["asda"]); assert.strictEqual(list.statements.dailyRead, true);
  assert.deepStrictEqual(Object.keys(list.items[0].cells), ["aldi", "sainsburys", "tesco"]);     // the entry does not come back
  assert.ok(!fs.readFileSync(out, "utf8").includes("example.com/asda"));
  for (const bad of ['{"removedShops":["lidl"]}', "not json"]) {
    fs.writeFileSync(out, bad);
    r = gen(); assert.strictEqual(r.status, 1); assert.match(r.stderr, /NOTHING WRITTEN/); assert.strictEqual(fs.readFileSync(out, "utf8"), bad);
  }
});

test("a product link is used only if it is https on that shop's own site; two shops read as 'both'", () => {
  assert.strictEqual(B.shopUrl("asda", "https://www.asda.com/groceries/product/x/1"), "https://www.asda.com/groceries/product/x/1");
  for (const u of ["http://www.asda.com/x", "https://www.asda.com.evil.example/x", "https://evil@www.asda.com/x", "https://www.asda.com:8443/x", "javascript:alert(1)", "//www.asda.com/x", "", null, "https://www.tesco.com/x"]) assert.strictEqual(B.shopUrl("asda", u), "");
  assert.strictEqual(B.shopUrl("lidl", "https://www.lidl.co.uk/x"), "");
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, pilot.LIST), "utf8"));
  for (const it of live.items) for (const [s, c] of Object.entries(it.cells)) assert.ok(B.shopUrl(s, c.url), `${it.id}/${s} link refused`);
  assert.strictEqual(B.allWord(2), "both"); assert.strictEqual(B.allWord(3), "all three"); assert.strictEqual(B.allWord(4), "all four");
});

// ---- the removal script on the real committed layout (aisle files and index), once for each shop; all or nothing -----------------------------------
const REAL = path.resolve(__dirname, "../..");
function realCopy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bkreal-"));
  for (const f of [pilot.LIST, pilot.OUT, pageBuilder.OUT, "notices/w41-skipped/index.html"]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.copyFileSync(path.join(REAL, f), path.join(root, f)); }
  fs.cpSync(path.join(REAL, pilot.OUT_DIR), path.join(root, pilot.OUT_DIR), { recursive: true });
  return root;
}
const readAll = root => JSON.stringify(remover.publicFiles(root));

for (const shop of ["aldi", "asda", "sainsburys", "tesco"]) {
  test(`removal on the real layout: ${shop} leaves no price, key, id or link in any public basket file, the builder check and page check pass`, () => {
    const root = realCopy(), list0 = JSON.parse(fs.readFileSync(path.join(root, pilot.LIST), "utf8")), strings = remover.shopStrings(list0, shop);
    assert.ok(remover.leftOf(root, shop, strings).length > 100, "before: the shop is all over the public files");
    const r = remover.apply(root, shop, false);
    assert.ok(r.cells > 100 && r.entries > 100);
    assert.deepStrictEqual(remover.leftOf(root, shop, strings), []);
    assert.deepStrictEqual(pilot.check(root), []); assert.deepStrictEqual(pageBuilder.check(root), []);
    const idx = JSON.parse(fs.readFileSync(path.join(root, pilot.INDEX), "utf8"));
    for (const k of ["asOf", "ids", "lastWeek"]) assert.ok(!(idx[k] && shop in idx[k]), `index.json ${k} holds ${shop}`);
    let n = 0; for (const [id, e] of Object.entries(idx.files)) { const f = JSON.parse(fs.readFileSync(path.join(root, pilot.OUT_DIR, e.file), "utf8")); n += Object.keys(f.cells).length; assert.strictEqual(e.cells, Object.values(f.cells).reduce((t, o) => t + Object.keys(o).length, 0), id + " cell count"); }
    const left = Object.values(remover.publicFiles(root));
    assert.ok(left.every(t => !new RegExp(`"${shop}":\\{`).test(t)), "no cell object of the shop anywhere");
    const again = remover.apply(root, shop, false); assert.strictEqual(again.changed, false);                      // a second run changes nothing
    assert.deepStrictEqual(pilot.check(root), []);
  });
}

test("removal is all or nothing: a step that fails puts every public basket file back as it was", () => {
  const root = realCopy(); fs.rmSync(path.join(root, "notices/w41-skipped/index.html"));                           // the page cannot be built
  const before = readAll(root);
  assert.throws(() => remover.apply(root, "asda", false));
  assert.strictEqual(readAll(root), before);
  const root2 = realCopy(), b2 = readAll(root2);                                                                  // a failing builder check after the writes also restores
  const realCheck = pilot.check; pilot.check = () => ["forced failure"];
  try { assert.throws(() => remover.apply(root2, "tesco", false), /the basket checks fail after the removal: forced failure/); } finally { pilot.check = realCheck; }
  assert.strictEqual(readAll(root2), b2);
});
