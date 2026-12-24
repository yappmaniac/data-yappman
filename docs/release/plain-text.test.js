"use strict";
// The pages as a reader without JavaScript gets them (docs/release/plain-text.js), the static index figures (build-index-tables.js),
// llms.txt and robots.txt.   node --test docs/release/plain-text.test.js
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), os = require("os"), path = require("path");
const { plainText, ask, facts, QUESTIONS, PRICES } = require("./plain-text.js");
const tables = require("./build-index-tables.js");
const ROOT = path.join(__dirname, "../.."), read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const SITE = "https://data.yappman.com/", llms = read("llms.txt");

test("the plain text of the pages answers the twenty buyer questions, and llms.txt lists each page that answers one", () => {
  assert.strictEqual(QUESTIONS.length, 20);
  for (const r of ask(ROOT)) { assert.deepStrictEqual([...r.missing, ...r.wrong], [], `${r.n}. ${r.q} (${r.page})`); assert.ok(r.listed, `${r.page} is not in llms.txt`); }
});

test("plainText keeps words, cells and link addresses, and drops scripts, comments and hidden blocks", () => {
  const t = plainText('<head><title>x</title></head><body class="a"><script>var a = "no";</script><!-- no --><section id="s" hidden><p>no</p></section><p hidden>no</p><p>Sainsbury&rsquo;s &pound;1 <a class="b" href="/f.csv">CSV</a></p><table><tr><td>Tesco</td><td>100.5</td></tr></table></body>');
  assert.strictEqual(t, "Sainsbury's £1 CSV [/f.csv]\nTesco | 100.5 |");
});

test("the static figures on the index page and the home page are those of the index file", () => {
  assert.deepStrictEqual(tables.stale(ROOT), []);
  const f = facts(ROOT), home = plainText(read("index.html"));
  assert.ok(home.includes(`UK Online Shelf-Price Index, ${f.week}\n${f.head.level.toFixed(1)}\n`), "home page figures");
});

test("a new week makes the static figures stale; a missing element or retailer row stops the build", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tables-"));
  for (const f of ["index.html", "shelf-price-index/index.html", "data/uk-shelf-price-index.json"]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(root, f)); }
  const file = path.join(root, "data/uk-shelf-price-index.json"), items = JSON.parse(fs.readFileSync(file, "utf8")), week = facts(ROOT).week;
  const next = items.filter(r => r.vintage === week).map(r => ({ ...r, vintage: "2099-W01", level: r.recordType === "headline" ? 123.4 : r.level }));
  fs.writeFileSync(file, JSON.stringify(items.concat(next)));
  assert.deepStrictEqual(tables.stale(root).sort(), ["index.html", "shelf-price-index/index.html"]);
  const page = tables.build(root).get("shelf-price-index/index.html");
  assert.match(page, /<tr><td>2099-W01<\/td><td class="num">123\.4<\/td>/); assert.match(page, /id="level">123\.4</);
  fs.writeFileSync(file, JSON.stringify(items.concat(next.filter(r => r.retailer !== "aldi")))); assert.throws(() => tables.build(root), /four retailer rows/);
  fs.writeFileSync(file, JSON.stringify(items)); fs.writeFileSync(path.join(root, "index.html"), "<p>no figures here</p>"); assert.throws(() => tables.build(root), /live-week/);
});

test("the download links on the two index pages work without JavaScript", () => {
  for (const m of ["uk", "au"]) {
    const html = read(m === "uk" ? "shelf-price-index/index.html" : "au-shelf-price-index/index.html");
    for (const k of ["csv", "json"]) for (const w of ["link", "btn"]) assert.ok(new RegExp(`id="${k}-${w}" href="/data/v1/${m}-shelf-price-index\\.${k}"`).test(html), `${m} ${k}-${w}`);
    for (const k of ["csv", "json"]) assert.ok(fs.existsSync(path.join(ROOT, `data/v1/${m}-shelf-price-index.${k}`)));
  }
});

// Pages that llms.txt leaves out on purpose: the start page itself, single category pages and older notices (their parent page is listed), and the pages of ideas that are not built (/ideas/ is listed).
const LEFT_OUT = p => p === "" || /^shelf-price-index\/categories\/.+/.test(p) || (/^notices\/.+/.test(p) && p !== "notices/uk-january-2027/") || ["guides/", "brand-price-tracker/", "fhrs-rating-alerts/", "price-alerts/", "shrinkflation-tracker/", "split-basket/"].includes(p);

test("llms.txt lists every page of the sitemap once, except those left out by name, and nothing that is not there", () => {
  const listed = [...llms.matchAll(/^- \[[^\]]+\]\(https:\/\/data\.yappman\.com\/([^)]*)\)/gm)].map(m => m[1]);
  assert.strictEqual(new Set(listed).size, listed.length, "a page is listed twice");
  const pages = [...read("sitemap.xml").matchAll(/<loc>https:\/\/data\.yappman\.com\/([^<]*)<\/loc>/g)].map(m => m[1]);
  assert.deepStrictEqual(pages.filter(p => !listed.includes(p) && !LEFT_OUT(p)), [], "missing from llms.txt");
  assert.deepStrictEqual(listed.filter(p => !pages.includes(p)), [], "not in the sitemap");
});

test("llms.txt lists the Actors of the Actors page, under a heading that says they are not free data", () => {
  const slugs = s => [...new Set([...s.matchAll(/https:\/\/apify\.com\/yappman\/([a-z0-9-]+)/g)].map(m => m[1]))].sort();
  const section = llms.slice(llms.indexOf("## Actors on the Apify Store (pay per use, not free data)"), llms.indexOf("## Method, quality and notices"));
  const onPage = [...read("actors/index.html").matchAll(/<li><a href="https:\/\/apify\.com\/yappman\/([a-z0-9-]+)/g)].map(m => m[1]).sort();
  assert.deepStrictEqual(slugs(section), onPage);
  const free = llms.slice(llms.indexOf("## Free data"), llms.indexOf("## Actors on the Apify Store"));
  assert.doesNotMatch(free, /data\.yappman\.com\/actors\/|apify\.com|dropped-products/);
});

test("the prices in the short facts and in the guide are the known prices, and no other", () => {
  const known = new Set(Object.values(PRICES)), money = s => s.match(/[$£]\d[\d,]*(?:\.\d+)?/g) || [];
  const short = llms.slice(0, llms.indexOf("\n## ")), guide = read("guides/uk-supermarket-price-data/index.html"), buyer = guide.slice(guide.indexOf('id="buyer-answers"'), guide.indexOf("</main>"));
  for (const [name, s] of [["llms.txt", short], ["guide", buyer]]) { assert.ok(money(s).length >= 3, name); for (const m of money(s)) assert.ok(known.has(m), `${name}: ${m}`); }
  assert.match(short, /no permission from any retailer and claim none/); assert.match(short, /not CPI, not prices paid/);
});

test("robots.txt lets every crawler in, AI crawlers included (publisher's decision, 21 October 2026)", () => {
  const rules = read("robots.txt").split("\n").filter(l => l && !l.startsWith("#"));
  assert.deepStrictEqual(rules, ["User-agent: *", "Content-Signal: search=yes, ai-input=yes, ai-train=yes", "Allow: /", `Sitemap: ${SITE}sitemap.xml`]);
});
