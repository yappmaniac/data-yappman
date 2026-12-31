"use strict";
// The short landing page of the basket check (31 December 2026): what moved to /basket/prices/ and /basket/week-by-week/, old links, and the number of items shown.
//   node --test docs/release/basket-short.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const page = require("./build-basket-page.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const SHOP = read(page.OUT), PRICES = read(page.PRICES), WEEKS = read(page.WEEKS), JS = read("assets/basket.js"), LIST = JSON.parse(read("data/basket-pilot-list.json"));
const main = h => /<main[^>]*>([\s\S]*)<\/main>/.exec(h)[1], text = h => main(h).replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("the landing page ends with one closed box, one line of links and one sentence; the long texts stand once, on their own pages", () => {
  const after = main(SHOP).split('<pre id="bk-printsheet"></pre>\n</div>')[1]; assert.match(after.trim(), /^<section id="bk-more"[\s\S]*<\/section>$/);
  assert.strictEqual((after.match(/<p[ >]/g) || []).length, 2); assert.match(after, /<details id="bk-all"><summary>All \d+ items, by aisle<\/summary>/); assert.doesNotMatch(after, /<h2|<table|<details[^>]* open/);
  for (const [s, home] of [["About these prices", PRICES], ["How items were chosen.", PRICES], ["Who we are and how this is paid for.", PRICES], ["Want prices as data", PRICES], ["Product photos: Open Food Facts contributors", PRICES], ["These are not today&rsquo;s prices.", WEEKS]]) { assert.ok(home.includes(s), s); assert.ok(!SHOP.includes(s), s); }
});
test("without JavaScript the landing page still has its heading, its first words, every item by aisle and the links", () => {
  assert.match(SHOP, /<h1>Compare supermarket prices for your shopping list<\/h1>/); const t = text(SHOP); for (const g of LIST.groups) assert.ok(t.includes(g.name)); assert.ok(t.length > 12000);
});
test("old addresses go on to where the text stands now, by script and by the ids that are left; every target exists", () => {
  const map = Object.fromEntries([...JS.match(/var MOVED = \{([^}]*)\}/)[1].matchAll(/'(#[a-z-]+)': '([^']+)'/g)].map(m => [m[1], m[2]]));
  assert.deepStrictEqual(Object.keys(map).sort(), ["#about-these-prices", "#bk-data", "#bk-example", "#bk-photo-credits", "#how-this-works", "#matching"]);
  for (const [h, to] of Object.entries(map)) { const [p, id] = to.split("#"), html = read(p.slice(1) + "index.html"); if (id) assert.ok(html.includes(`id="${id}"`), to); if (["#about-these-prices", "#how-this-works", "#bk-example"].includes(h)) assert.ok(SHOP.includes(`id="${h.slice(1)}"`), h); }
  assert.match(JS, /location\.replace\(MOVED\[location\.hash\]\)/); assert.doesNotMatch(JS, /#v[12]\.[^']*': '/, "a shared list is never sent on");
});
test("no page of the site still links to a text that has moved; the example list and its page are linked", () => {
  const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap(e => e.name === ".git" || e.name === "node_modules" || (!d && e.name === "docs") ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.(html|txt)$/.test(e.name) ? [path.join(d, e.name)] : []);
  for (const f of walk("")) assert.doesNotMatch(read(f), /\/basket\/#(about-these-prices|how-this-works|matching|bk-example)/, f);
  assert.match(read("shelf-price-index/index.html"), /href="\/basket\/week-by-week\/"/); for (const p of ["prices", "week-by-week"]) { assert.ok(read("sitemap.xml").includes(`/basket/${p}/`)); assert.ok(read("llms.txt").includes(`/basket/${p}/`)); }
});
test("titles and descriptions of the three pages differ, and the two text pages do not ask for the shop's own search words", () => {
  const T = [SHOP, PRICES, WEEKS].map(h => [/<title>([^<]*)/.exec(h)[1], /name="description" content="([^"]*)/.exec(h)[1]]); assert.strictEqual(new Set(T.flat()).size, 6);
  for (const [t, d] of T.slice(1)) { assert.doesNotMatch(t + d, /compare (UK )?supermarket prices|shopping list/i); assert.ok(t.length <= 70, t); assert.ok(d.length <= 200, d); }
});
test("beside a total stay the basis, the kinds of match, the date and the link to how items are matched; links that leave the shop open beside it", () => {
  assert.strictEqual((JS.match(/a\.href = '\/basket\/prices\/#matching'; newTab\(a\)/g) || []).length, 2); assert.match(JS, /a\.target = '_blank'; a\.rel = 'noopener'; [^\n]*opens in a new tab/);
  assert.match(SHOP, /We are not affiliated with any of them, and we do not have their permission\./);
});
test("how many items are shown: five steps for lists and for shelves, the first is the default, labelled, kept like the other display settings, 'Show more' stays", () => {
  assert.match(JS, /var PAGE = 48, SHELF = 6;/); assert.match(JS, /n: \[String\(PAGE\), '12', '24', '96', 'all'\], m: \[String\(SHELF\), '3', '12', '24', '48'\]/);
  const f = JS.match(/  function howMany\([\s\S]*?\n  \}\n/)[0]; assert.match(f, /el\('label'/); assert.match(f, /el\('select'\)/); assert.match(f, /setLook\(key, sel\.value\); done\(\); refocus/);
  assert.match(JS, /'Showing ' \+ Math\.min\(ui\.shown, items\.length\) \+ ' of '/); assert.match(JS, /more \(' \+ \(items\.length - ui\.shown\) \+ ' left\)'/);
});
test("each shop taken off in turn: it leaves all three pages, the example list with it; every page still names the shops left, the missing affiliation and permission, and a way to correct", () => {
  const os = require("os"), example = require("./build-basket-example.js"), B = require("../../assets/basket.js"), ex = example.load(ROOT);
  for (const gone of LIST.shops) {
    const name = B.NAME[gone], esc = x => x.replace(/'/g, "&rsquo;"), root = fs.mkdtempSync(path.join(os.tmpdir(), "bks-")), l = JSON.parse(JSON.stringify(LIST)); l.removedShops = [gone];
    for (const f of [page.LIST, "notices/w41-skipped/index.html", example.FILE]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(root, f)); }
    fs.writeFileSync(path.join(root, page.LIST), JSON.stringify(l)); fs.writeFileSync(path.join(root, example.FILE), example.dump(example.withoutShop(ex, gone)));
    const out = page.build(root); assert.deepStrictEqual([...out.keys()], page.FILES);
    const n = [...out.values()].map(h => text(h).split(esc(name)).length - 1); assert.strictEqual(n[0], 0, `${name}: the shop page`); assert.strictEqual(n[2], 0, `${name}: the week page`); assert.strictEqual(n[1], 2, `${name}: named on the prices page only as not compared`);
    const left = (list => esc(B.joinNames(list.filter(s => s !== gone).map(s => B.NAME[s]))));
    for (const [h, of] of [[out.get(page.PRICES), LIST.shops], [out.get(page.WEEKS), example.shopsIn(ex, LIST)]]) { const t = text(h); assert.ok(t.includes(`${left(of)} are named only to say where each price was read.`), name); assert.match(t, /We are not affiliated with, endorsed by or supplied by any of them, and we do not have their permission\./); assert.match(h, /mailto:info@yappman\.com/); }
  }
});
test("the sentence on the fixed store names only shops still shown, in the trolley, on Compare shops and on the prices page", () => {
  const B = require("../../assets/basket.js"), S = require("./basket-shops.js"), said = {};
  for (const gone of [null, ...B.SHOPS, ["asda", "aldi"]]) { B.setRemoved([].concat(gone || [])); said[String(gone)] = B.fixedNote(); } B.setRemoved([]);
  const both = "Asda and Aldi prices are read for one fixed store or service area. ";
  assert.deepStrictEqual(said, { null: both, tesco: both, sainsburys: both, asda: "Aldi prices are read for one fixed store or service area. ", aldi: "Asda prices are read for one fixed store or service area. ", "asda,aldi": "" });
  assert.match(JS, /'\. ' \+ B\.fixedNote\(\) \+ 'Prices may differ in store/); assert.doesNotMatch(JS, /'[^'\n]*Asda and Aldi[^'\n]*'/); assert.deepStrictEqual(Object.keys(S.READ).filter(s => S.READ[s] === "fixed"), B.FIXED_STORE); assert.deepStrictEqual(Object.keys(S.READ).sort(), [...B.ALL_SHOPS].sort());
});
test("an old address typed while the page is open goes on as well", () => { assert.match(JS, /addEventListener\('hashchange', function \(\) \{ if \(Object\.prototype\.hasOwnProperty\.call\(MOVED, location\.hash\)\) location\.replace/); });
