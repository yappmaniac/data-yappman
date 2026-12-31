"use strict";
// The weekly example list on /basket/ (build-basket-example.js) and the one place for shop names (basket-shops.js).   node --test docs/release/basket-example.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const example = require("./build-basket-example.js");
const shops = require("./basket-shops.js");
const pageBuilder = require("./build-basket-page.js");
const remover = require("./basket-remove-shop.js");
const B = require("../../assets/basket.js");

const ROOT = path.join(__dirname, "../.."), read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const LIST = JSON.parse(read("data/basket-pilot-list.json")), EX = example.load(ROOT), clone = o => JSON.parse(JSON.stringify(o));
const text = h => h.replace(/<[^>]*>/g, " ").replace(/&rsquo;/g, "'").replace(/&pound;/g, "£").replace(/\s+/g, " ");
const section = h => /<section id="bk-example"[\s\S]*?<\/section>/.exec(h)[0];

// an invented day: two items on the list, one apart, four shops
const FOUR = ["aldi", "asda", "sainsburys", "tesco"];
const cell = (id, q = "o") => ({ id, name: id, q, sz: 1, su: "g" });
const day = (over = {}) => ({ date: "2026-12-30", asOf: { aldi: "2026-12-30T06:15Z", asda: "2026-12-30T06:15Z", sainsburys: "2026-12-30T06:15Z", tesco: "2026-12-30T06:15Z" },
  list: { items: [1, 2, 3].map(n => ({ n, cells: Object.fromEntries(FOUR.map(s => [s, cell(s + n)])) })) },
  cells: Object.fromEntries([1, 2, 3].map(n => [n, Object.fromEntries(FOUR.map((s, i) => [s, { p: 100 * n + i }]))])), ...over });
const small = { items: [1, 2], apart: [3], products: Object.fromEntries([1, 2, 3].map(n => [n, Object.fromEntries(FOUR.map(s => [s, s + n]))])) };

test("a week adds up only items priced at every shop that day; a gap names the shop and the reason", () => {
  assert.deepStrictEqual(example.week(small, day(), FOUR).week.totals, { aldi: 300, asda: 302, sainsburys: 304, tesco: 306 });
  const d = day(); d.cells[2].asda = { s: "h" }; delete d.cells[3].aldi;
  const r = example.week(small, d, FOUR);
  assert.strictEqual(r.week.items, 1); assert.deepStrictEqual(r.week.totals, { aldi: 100, asda: 101, sainsburys: 102, tesco: 103 });
  assert.deepStrictEqual(r.notCounted, [{ n: 2, at: { asda: "h" } }, { n: 3, at: { aldi: "x" } }]);
});

test("another product, a match that is not counted, or a shop not read that day is never added up", () => {
  const a = day(); a.list.items[0].cells.tesco.id = "other"; assert.strictEqual(example.week(small, a, FOUR).week.items, 1);
  const b = day(); b.list.items[0].cells.tesco.q = "d"; assert.strictEqual(example.week(small, b, FOUR).week.items, 1);
  const c = day(); c.asOf.aldi = "2026-12-29T06:15Z"; assert.strictEqual(example.week(small, c, FOUR).week.items, 0);
});

test("the stored file is well formed and refuses a wrong day, order, item or total", () => {
  assert.deepStrictEqual(example.problems(EX, LIST), []);
  const t = (f, re) => { const e = clone(EX); f(e); assert.match(example.problems(e, LIST).join("; "), re); };
  t(e => { e.weeks[0].date = "2026-12-29"; }, /not a Wednesday, Thursday or Friday/);
  t(e => { e.weeks.reverse(); }, /newest first/); t(e => { e.weeks[1].date = "2026-12-31"; }, /newest first/);
  t(e => { e.items.push(9999); }, /not on the list/); t(e => { e.items.push(e.apart[0]); }, /named twice/); t(e => { e.weeks[0].totals.aldi = 0; }, /bad totals/);
});

test("every stored week is what the prices published in this repository give (needs the git history)", t => {
  const shallow = cp.spawnSync("git", ["-C", ROOT, "rev-parse", "--is-shallow-repository"], { encoding: "utf8" });
  if (shallow.status !== 0 || shallow.stdout.trim() !== "false") return t.skip("no full git history here");
  assert.deepStrictEqual(example.verify(ROOT), []);
});

test("the page shows the newest week in words with its date, every week in the table, and never calls it today's", () => {
  const s = section(read("basket/week-by-week/index.html")), plain = text(s), w = EX.weeks[0], fmt = p => "£" + (p / 100).toFixed(2);
  assert.strictEqual(s + "\n", example.html(EX, LIST)); assert.deepStrictEqual(pageBuilder.check(ROOT), []);
  assert.ok(plain.includes(`Prices read on ${example.longDay(w.date)}:`)); assert.match(plain, /These are not today's prices\./);
  assert.strictEqual((s.match(/<tr><th scope="row">/g) || []).length, Math.min(12, EX.weeks.length));
  for (const x of EX.weeks.slice(0, 12)) { assert.ok(plain.includes(example.longDay(x.date))); for (const p of Object.values(x.totals)) assert.ok(plain.includes(fmt(p))); }
  for (const x of EX.notCounted) assert.ok(plain.includes(LIST.items.find(i => i.n === x.n).name));
  assert.doesNotMatch(plain, /cheap|this week's prices|\bcurrent\b|\bnow\b/i); assert.match(plain, /do not show which shop is lowest overall/);
  assert.strictEqual((plain.match(/today/gi) || []).length, 1);
  assert.doesNotMatch(s, /<script|hidden/);                                       // plain HTML outside <noscript> and outside the part the script fills
  assert.doesNotMatch(read("basket/index.html"), /<table|£\d/, "the shop page carries no totals of the example list"); assert.match(read("basket/index.html"), /<a id="bk-example" href="\/basket\/week-by-week\/"/);
});

test("the price basis, the own-label share, the way to the products and the true update rhythm stand where a reader meets the totals", () => {
  const s = section(read("basket/week-by-week/index.html")), lead = text(/<p>[\s\S]*?<\/p>/.exec(s)[0]), caption = text(/<caption[\s\S]*?<\/caption>/.exec(s)[0]);
  const same = EX.items.filter(n => LIST.items.find(i => i.n === n).kind === "s").length;
  assert.ok(lead.includes(`${same} are the same branded product at each shop and ${EX.items.length - same} are each shop's own comparable own-label. Regular prices, without a loyalty card.`), lead);
  assert.match(caption, /regular prices without a loyalty card, by the date the prices were read/);
  assert.match(s, /is under <a href="\/basket\/prices\/#how-this-works">How this works<\/a>/); assert.match(read("basket/prices/index.html"), /<h2 id="how-this-works">/);
  assert.match(text(s), /We add a row when we update this page, at most one a week,/); assert.doesNotMatch(text(s), /We add one row a week/);
});

test("a week with fewer items says so; without the file the page has no section and no figure", () => {
  const e = clone(EX); e.weeks[0].items = e.items.length - 1;
  assert.ok(text(example.html(e, LIST)).includes(`for the ${e.items.length - 1} of these ${e.items.length} items priced at every shop on that date, the total was`)); assert.doesNotMatch(text(example.html(e, LIST)), /for this list, on that date/);
  assert.match(text(example.html(e, LIST)), /A week in which fewer items were counted cannot be compared with the others\./);
  assert.strictEqual(EX.weeks.slice(0, 12).some(w => w.items < EX.items.length), /fewer items were counted/.test(text(example.html(EX, LIST))));
  const long = clone(EX); while (long.weeks.length < 15) { const l = clone(long.weeks[long.weeks.length - 1]); l.date = new Date(Date.parse(l.date) - 7 * 86400000).toISOString().slice(0, 10); long.weeks.push(l); }
  const h = example.html(long, LIST); assert.strictEqual((h.match(/<tr><th scope="row">/g) || []).length, 12); assert.match(h, /\(the newest 12 weeks\)/);
});

test("--age fails when the newest week is more than nine days old", () => {
  const run = d => cp.spawnSync("node", [path.join(__dirname, "build-basket-example.js"), "--age", d, "--root", ROOT], { encoding: "utf8" });
  const plus = k => new Date(Date.parse(EX.weeks[0].date) + k * 86400000).toISOString().slice(0, 10);
  assert.strictEqual(run(plus(9)).status, 0); const r = run(plus(10)); assert.strictEqual(r.status, 1); assert.match(r.stderr, /run --update and rebuild the page/);
});

test("taking a shop off the page takes it out of the example file and the section too", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bke-"));
  for (const f of ["data/basket-pilot-list.json", "data/basket-pilot.json", "data/basket-example.json", "basket/index.html", "notices/w41-skipped/index.html"]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(root, f)); }
  fs.cpSync(path.join(ROOT, "data/basket-pilot"), path.join(root, "data/basket-pilot"), { recursive: true });
  remover.apply(root, "asda", false);
  const ex = JSON.stringify(example.load(root)); assert.doesNotMatch(ex, /asda/);
  for (const p of Object.values(EX.products)) assert.ok(!ex.includes(`"${p.asda}"`));
  const s = section(fs.readFileSync(path.join(root, "basket/week-by-week/index.html"), "utf8"));
  assert.doesNotMatch(s, /Asda/); assert.ok(text(s).includes(`£${(EX.weeks[0].totals.tesco / 100).toFixed(2)} at Tesco`));
});

test("shop names stand in one place: assets/basket.js; the page's scripts hold no list of names of their own", () => {
  assert.strictEqual(shops.NAME, B.NAME); for (const s of B.ALL_SHOPS) assert.ok(["none", "fixed"].includes(shops.READ[s]), s);
  assert.deepStrictEqual([...B.SHARE_ORDER].sort(), [...B.ALL_SHOPS]); assert.deepStrictEqual(B.SHARE_ORDER.slice(0, 4), ["aldi", "asda", "sainsburys", "tesco"]);      // old shared links
  assert.ok(shops.WORD.length > B.ALL_SHOPS.length); for (const n of B.NOT_COMPARED) assert.ok(!Object.values(B.NAME).includes(n));
  for (const f of ["build-basket-example.js", "build-basket-page.js"]) assert.doesNotMatch(read("docs/release/" + f), /"Aldi"|"Tesco"|"Morrisons"/, f);
});

test("a sentence on another page that links to /basket/ and lists its shops names every shop compared, and none that was taken off (basket-shops.js --places shows them)", () => {
  const all = shops.places(ROOT, LIST);
  assert.ok(all.length <= 6, all.map(p => p.where).join(", "));
  const never = [...shops.NOT_COMPARED, ...["morrisons"].filter(s => !shops.shown(LIST).includes(s)).map(s => shops.NAME[s])], stray = p => p.extra.filter(n => !never.includes(n));          // the guide says that Morrisons is not in it
  for (const p of all) { assert.deepStrictEqual(p.missing, [], p.where); assert.deepStrictEqual(stray(p), [], `${p.where} still names a shop that is not compared`); }
  const off = shops.places(ROOT, { ...LIST, removedShops: ["asda"] });               // so the gates fail on the day a shop is taken off, until these sentences are changed
  assert.ok(off.length && off.every(p => stray(p).includes("Asda")));
  // the sentences that change with Morrisons stand as they should: its own when it is shown, the old ones when it is not on the list yet or was taken off
  const on = shops.shown(LIST).includes("morrisons");
  for (const s of JSON.parse(read("docs/release/basket-shop-sentences.json")).morrisons) { const h = read(s.file); assert.ok(h.includes(on ? s.to : s.from) && !h.includes(on ? s.from : s.to), `${s.file}: ${on ? "Morrisons is shown" : "Morrisons is not shown"}, and a sentence says otherwise`); }
});

test("the pages people do visit link to the basket page with words that say what it does", () => {
  for (const f of ["index.html", "shelf-price-index/index.html", "christmas-basket/index.html"]) assert.match(read(f), /<a href="\/basket\/">[Cc]ompare supermarket prices for your shopping list<\/a>/, f);
  assert.match(read("guides/uk-supermarket-price-data/index.html"), /<a class="btn btn-primary" href="\/basket\/">Compare prices for your shopping list<\/a>/);
});
