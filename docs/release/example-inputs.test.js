"use strict";
// node --test docs/release/example-inputs.test.js
// The page of 24 ready inputs: it is what build-example-inputs.js builds, every cost comes out of cost(), every input has a
// row limit, and every product link and id is one this site already publishes. test_example_inputs.py checks the inputs
// against the Actor's input schema and input reader.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { PAGE, PRICES, EXAMPLES, GROUPS, cost, money, show, build } = require("./build-example-inputs.js");
const AFF = require("./affiliate.js");

const ROOT = path.resolve(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const html = read(PAGE);
const plain = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

test("cost(): the start fee and every row of the limit, with history on each row when it is on", () => {
  // Worked by hand: 0.005 + 40 x 0.0025; 0.005 + 40 x 0.00225; 0.005 + 4 x (0.0025 + 0.004); 0.005 + 4 x (0.00225 + 0.004).
  assert.strictEqual(cost({ maxItems: 40 }, "free"), 0.105);
  assert.strictEqual(cost({ maxItems: 40 }, "starter"), 0.095);
  assert.strictEqual(cost({ maxItems: 4, includePriceHistory: true }, "free"), 0.031);
  assert.strictEqual(cost({ maxItems: 4, includePriceHistory: true }, "starter"), 0.03);
  assert.strictEqual(cost({ maxItems: 600 }, "starter"), 1.355);
  assert.deepStrictEqual([money(0.105), money(0.03), money(1.505), money(0.3425), money(5), money(0.00225)], ["$0.105", "$0.03", "$1.505", "$0.3425", "$5.00", "$0.00225"]);
  for (const bad of [{}, { maxItems: 0 }, { maxItems: 2.5 }]) assert.throws(() => cost(bad, "free"), /row limit/);
  assert.throws(() => cost({ maxItems: 1 }, "gold"), /no price/);
});

test("the page is what the builder writes", () => {
  const { text, out } = build(ROOT);
  assert.strictEqual(text, out);
});

test("24 inputs, all different, each in one group, each with a row limit of its own", () => {
  assert.strictEqual(EXAMPLES.length, 24);
  for (const key of ["slug", "job"]) assert.strictEqual(new Set(EXAMPLES.map(e => e[key])).size, 24, key);
  assert.strictEqual(new Set(EXAMPLES.map(e => JSON.stringify(e.input))).size, 24);
  for (const e of EXAMPLES) {
    assert.ok(GROUPS.some(([g]) => g === e.group), e.slug);
    assert.ok(Number.isInteger(e.input.maxItems) && e.input.maxItems > 0, e.slug);
  }
});

test("each block on the page holds its input, a copy button and the two costs", () => {
  const blocks = html.split('<h3 id="').slice(1);
  assert.strictEqual(blocks.length, 24);
  for (const block of blocks) {
    const e = EXAMPLES.find(x => x.slug === block.slice(0, block.indexOf('"')));
    const code = new RegExp(`<code id="input-${e.slug}">([\\s\\S]*?)</code>`).exec(block)[1];
    assert.deepStrictEqual(JSON.parse(plain(code)), e.input, e.slug);
    assert.strictEqual(plain(code), show(e.input), e.slug);
    assert.ok(block.includes(`data-copy="input-${e.slug}"`), e.slug);
    assert.ok(block.includes(`<strong>Most one run can cost:</strong> ${money(cost(e.input, "free"))} on Free, ${money(cost(e.input, "starter"))} on Starter. Row limit: ${e.input.maxItems}`), e.slug);
  }
});

test("no dollar figure on the page is anything but a price, a cost or Apify's free monthly credit", () => {
  const allowed = new Set(["$5", money(PRICES.start / 1e6), money(PRICES.history / 1e6), money(PRICES.row.free / 1e6), money(PRICES.row.starter / 1e6)]);
  for (const e of EXAMPLES) for (const plan of ["free", "starter"]) allowed.add(money(cost(e.input, plan)));
  const body = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  assert.deepStrictEqual([...body.matchAll(/\$\d+(?:\.\d+)?/g)].map(m => m[0]).filter(f => !allowed.has(f)), []);
});

test("every product link and product id is an entry of the basket page's published list, under its own shop", () => {
  const list = JSON.parse(read("data/basket-pilot-list.json"));
  const cells = list.items.filter(i => !(list.retired || []).includes(i.n)).flatMap(i => Object.entries(i.cells));
  const urls = new Set(cells.map(([, c]) => c.url)), pairs = new Set(cells.map(([shop, c]) => `${shop} ${c.id}`));
  let seen = 0;
  for (const { input, slug } of EXAMPLES) {
    for (const u of input.productUrls || []) { assert.ok(urls.has(u), `${slug}: ${u}`); seen++; }
    for (const p of (input.asOfProducts || []).concat(input.watchlist || [])) { assert.ok(pairs.has(`${p.retailer} ${p.retailerProductId}`), `${slug}: ${p.retailer} ${p.retailerProductId}`); seen++; }
  }
  assert.strictEqual(seen, 20 + 4 + 12 + 20 + 20);
  // Watchlist mode has no second way to read Sainsbury's when its product service refuses (our run of 1 January 2027).
  for (const { input, slug } of EXAMPLES) if (input.mode === "watchlist") assert.doesNotMatch(JSON.stringify(input), /sainsburys/, slug);
});

test("the copy buttons work without an outside script and are hidden without JavaScript", () => {
  assert.deepStrictEqual([...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]), ["https://cloud.umami.is/script.js", "/assets/site.js"]);   // the counter and the menu, as on the other guides
  assert.match(html, /navigator\.clipboard\.writeText\(code\.textContent\)/);
  assert.match(html, /html:not\(\.js\) p\.copy\{display:none\}/);
  assert.strictEqual((html.match(/<span role="status"><\/span>/g) || []).length, 24);
});

test("the words: Aldi alone and four shops only, no permission claimed, one link to the Actor with its disclosure", () => {
  const body = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  assert.match(body, /We have no permission from any shop and claim none\./);
  assert.match(body, /what the shops showed online/);
  const morrisons = "The Actor reads Morrisons too when an input names it; none of these does.";
  assert.ok(body.includes(morrisons) && !JSON.stringify(EXAMPLES).toLowerCase().includes("morrisons"));
  assert.doesNotMatch(body.replace(morrisons, ""), /morrisons|heron|lidl|iceland|cheapest|guarantee|best price/i);
  assert.match(body, /Brand names in the inputs are examples only; we are not connected with their owners\./);
  assert.match(body, /replace what is there with the input/);
  assert.match(body, /more than the default 512 MB of memory pays a higher start fee/);
  assert.match(body, /price list shows the Starter price under Bronze/);
  assert.strictEqual((body.match(/apify\.com\/yappman\//g) || []).length, 1);
  assert.ok(body.includes(AFF.DISCLOSURE_HTML));
  const desc = /<meta name="description" content="([^"]*)">/.exec(html)[1].replace(/&rsquo;/g, "’");
  assert.ok(desc.length <= 160 && ["Tesco", "Sainsbury’s", "Asda", "Aldi"].every(shop => desc.includes(shop)), desc);
});

test("with several searches only the limit of a shop is firm: a search that finds less leaves its rows to the others", () => {
  let seen = 0;
  for (const { slug, input, text } of EXAMPLES) {
    if (input.mode !== "search" || input.queries.length < 2 || !/ for each /.test(text)) continue;
    const shops = input.retailers.length, each = input.maxItems / shops;
    assert.match(text, /^About \w+ rows for each /, slug);
    assert.ok(text.includes(shops > 1 ? `, ${each} a shop at most` : `, ${each} in all at most`), slug);
    assert.doesNotMatch(text, /up to \w+ rows for each/i, slug);
    seen++;
  }
  assert.strictEqual(seen, 6);
});

test("weeks: a stored week is dated by its Sunday, and a look four weeks back runs every four weeks", () => {
  const past = EXAMPLES.find(e => e.input.asOfWeek), [year, week] = past.input.asOfWeek.split("-W").map(Number);
  const fourth = new Date(Date.UTC(year, 0, 4));   // 4 January is always in ISO week 1
  const sunday = new Date(fourth.getTime() + ((week - 1) * 7 + 7 - (fourth.getUTCDay() || 7)) * 86400000);
  assert.ok(past.text.includes(`read on Sunday ${sunday.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}, two days after Black Friday`), sunday.toISOString());
  const moves = EXAMPLES.find(e => e.input.sinceWeek === "latest-4");
  assert.strictEqual(moves.runs, "Every four weeks");
  assert.match(moves.text, /the one four weeks before it/);
});

test("the notebook guide offers only the inputs its cell 4 can read, and names the modes it can not", () => {
  // Rows of a search, an aisle or a product link have the columns of cell 4 (ean among them); test_notebook_guide.py shows what other rows do to it.
  const other = [...new Set(EXAMPLES.map(e => e.input.mode))].filter(mode => !["search", "category", "product"].includes(mode)).sort();
  const page = read("guides/uk-shop-prices-python-notebook/index.html");
  const offer = page.split("\n").find(line => line.includes('href="/guides/uk-supermarket-price-inputs/"'));
  assert.match(offer, /^<p>Other searches, aisles and product links for cell 2: /);
  const warning = /The inputs there for price moves and past weeks \(modes (.*?)\) return other columns, which cells 4 to 6 do not read\./.exec(offer);
  assert.ok(warning, "no warning beside the link");
  assert.deepStrictEqual([...warning[1].matchAll(/<code>(\w+)<\/code>/g)].map(m => m[1]).sort(), other);
});

test("no infant formula on the two guides for users of the Actor", () => {
  for (const f of [PAGE, "docs/release/build-example-inputs.js", "guides/uk-shop-prices-python-notebook/index.html"]) {
    const text = read(f).split("\n").filter(line => !line.startsWith("//")).join("\n");
    assert.doesNotMatch(text, /formula|infant|(?:baby|toddler|follow-on|growing-up)[- ](?:and-toddler-)?milk/i, f);
  }
});
