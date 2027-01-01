#!/usr/bin/env node
"use strict";
// The page of 25 ready inputs for the UK grocery Actor (guides/uk-supermarket-price-inputs/).
//
//   node docs/release/build-example-inputs.js --write    rewrite the part of the page between the two "examples" markers
//   node docs/release/build-example-inputs.js --check    exit 1 when the page is not what this file builds
//   node docs/release/build-example-inputs.js --json     the inputs, prices and costs, for docs/release/test_example_inputs.py
//
// The inputs and the prices are here and nowhere else. Every cost on the page comes out of cost(). The prices are the
// price table of the Actor's README (commit dc92bfa1, UK 0.2.73, live on 2 January 2027); test_example_inputs.py compares them
// with that README. The product links and ids are entries of data/basket-pilot-list.json, which this site publishes.
// No input for infant formula, by our own choice; example-inputs.test.js holds the page to that.
// No network, no clock.
const fs = require("fs");
const path = require("path");

const PAGE = "guides/uk-supermarket-price-inputs/index.html";
const START = "<!-- examples -->\n", END = "<!-- /examples -->\n";

// Millionths of a dollar, so that no sum is a rounded fraction.
const PRICES = {
  start: 5000,                              // one run, at the default 512 MB of memory
  row: { free: 2500, starter: 2250 },       // each product row
  history: 4000,                            // a row with two or more weeks of price history
};

// The most one run of an input can charge: the start fee and every row the limit allows, each with history if it is on.
function cost(input, plan) {
  const rows = input.maxItems, price = PRICES.row[plan];
  if (!Number.isInteger(rows) || rows < 1) throw new Error("an input needs a row limit: maxItems of 1 or more");
  if (price === undefined) throw new Error("no price for the plan " + plan);
  return (PRICES.start + rows * (price + (input.includePriceHistory ? PRICES.history : 0))) / 1e6;
}
function money(dollars) {
  const [whole, part] = dollars.toFixed(6).split(".");
  return "$" + whole + "." + part.replace(/0+$/, "").padEnd(2, "0");
}

const FOUR = ["tesco", "sainsburys", "asda", "aldi"];
const search = (queries, maxItems, more) => Object.assign({ mode: "search", retailers: FOUR, queries, maxItems }, more);
const aisles = (categoryUrls, maxItems, more) => Object.assign({ mode: "category", categoryUrls, maxItems }, more);

// Five own-label products at four shops, in the order tesco, sainsburys, asda, aldi.
const T = "https://www.tesco.com/shop/en-GB/products/", S = "https://www.sainsburys.co.uk/groceries/product/";
const A = "https://www.asda.com/groceries/product/", L = "https://www.aldi.co.uk/product/";
const PRODUCTS = {
  cheddar: {
    links: [T + "305977270", S + "sainsburys-british-mature-cheddar-cheese-400g", A + "mature-cheese/asda-british-mature-cheddar-400g/6793868", L + "emporium-british-mature-cheddar-cheese-000000000000522537"],
    ids: ["305977270", "7178868", "6793868", "000000000000522537"],
  },
  onions: {
    links: [T + "255736044", S + "sainsburys-onions-1kg", A + "onions-leeks/asda-brown-onions-1kg/2110666", L + "nature-s-pick-brown-onions-000000000000339777"],
    ids: ["255736044", "2448", "2110666", "000000000000339777"],
  },
  oil: {
    links: [T + "254918424", S + "sainsburys-olive-oil-1l", A + "olive-oil/asda-olive-oil-1-litre/6722819", L + "solesta-olive-oil-000000000000511100"],
    ids: ["254918424", "115292", "6722819", "000000000000511100"],
  },
  orange: {
    links: [T + "254859516", S + "sainsburys-pure-orange-juice-1l", A + "orange-citrus-juice/asda-smooth-orange-juice-1litre/1644699", L + "the-juice-company-smooth-orange-juice-000000000000335749"],
    ids: ["254859516", "332965", "1644699", "000000000000335749"],
  },
  apple: {
    links: [T + "254859580", S + "sainsburys-pure-apple-juice-1l", A + "apple-juice/asda-apple-juice-1-litre/1517552", L + "the-juice-company-apple-juice-000000000000335750"],
    ids: ["254859580", "100861", "1517552", "000000000000335750"],
  },
};
const links = names => names.flatMap(n => PRODUCTS[n].links);
const ids = names => names.flatMap(n => PRODUCTS[n].ids.map((retailerProductId, i) => ({ retailer: FOUR[i], retailerProductId })));
const FIVE = ["cheddar", "onions", "oil", "orange", "apple"];

const GROUPS = [
  ["products", "A product or a shopping list"],
  ["aisles", "An aisle"],
  ["list", "Your own list, again and again"],
  ["past", "Past weeks, and assistants"],
];

// text: what comes back and what to watch for. HTML is allowed in it.
const EXAMPLES = [
  { slug: "own-label-or-brand-ketchup", group: "products", runs: "Weekly",
    job: "Compare the own-label version of one product with the brand",
    input: search(["heinz tomato ketchup", "tomato ketchup"], 40),
    text: "One search names the brand, the other does not. Compare the <code>brand</code> and <code>unitPrice</code> fields. A product that answers both searches is returned once." },
  { slug: "sunday-roast-shopping", group: "products", runs: "Weekly",
    job: "Price the shopping for a Sunday roast",
    input: search(["whole chicken", "maris piper potatoes", "carrots", "gravy granules", "stuffing mix", "yorkshire puddings"], 48),
    text: "About two rows for each item at each shop, 12 a shop at most: an item that finds fewer leaves its share to the others. Check the names and pack sizes before you add up a total." },
  { slug: "gluten-free-basics", group: "products", runs: "Weekly",
    job: "Check what gluten-free basics cost at four shops",
    input: search(["gluten free bread", "gluten free flour", "gluten free crackers"], 60),
    text: "About five rows for each search at each shop, 15 a shop at most. A search can return a product that is not gluten free. This is a price list, not dietary advice: read the pack." },
  { slug: "alcohol-free-beer", group: "products", runs: "Monthly",
    job: "See the alcohol-free beer range and its prices before you list your own",
    input: search(["alcohol free beer"], 40),
    text: "Up to ten products from each shop. It is what the search returns, not a shop&rsquo;s whole range." },
  { slug: "olive-oil-price-per-litre", group: "products", runs: "Weekly",
    job: "Compare olive oil by the litre, not by the bottle",
    input: search(["olive oil"], 60),
    text: "Sort by <code>unitPriceGbpPerLitre</code>. The field is empty where the unit price is not by volume or could not be worked out. Other oils and spreads with olive oil in the name can appear." },
  { slug: "home-baking-costs", group: "products", runs: "Monthly",
    job: "Cost the ingredients of cakes you sell",
    input: search(["plain flour", "caster sugar", "unsalted butter", "cocoa powder", "baking powder"], 60),
    text: "About three rows for each ingredient at each shop, 15 a shop at most. Take the unit price of the pack you would buy." },
  { slug: "fruit-and-vegetable-price-sheet", group: "products", runs: "Weekly",
    job: "Fill a kitchen&rsquo;s weekly fruit and vegetable price sheet",
    input: search(["potatoes", "carrots", "onions", "broccoli", "cabbage", "cucumber", "bananas", "apples"], 96),
    text: "About three rows for each word at each shop, 24 a shop at most. A word can return ready-made food that holds it, so read the names before you fill your sheet." },
  { slug: "washing-capsules", group: "products", runs: "Monthly",
    job: "Compare washing capsules across pack sizes",
    input: search(["washing capsules"], 60),
    text: "Up to 15 rows from each shop. Compare <code>unitPrice</code> where the shop gives it, and check <code>packSize</code>: shops do not all count a pack the same way." },
  { slug: "nappy-sizes-weekly-record", group: "products", runs: "Weekly",
    job: "Keep a weekly record of nappy prices in two sizes",
    input: search(["nappies size 4", "nappies size 5"], 80, { datasetName: "nappies-{isoWeek}" }),
    text: "About ten rows for each size at each shop, 20 a shop at most. A search can return another size, so read the names. <code>datasetName</code> names each week&rsquo;s dataset, so that it is kept until you delete it." },
  { slug: "aldi-store-cupboard-list", group: "products", runs: "Monthly",
    job: "Load one shop&rsquo;s store cupboard prices into a spreadsheet or database",
    input: { mode: "search", retailers: ["aldi"], queries: ["rice", "flour", "sugar", "oil", "beans", "soup", "tuna", "chopped tomatoes", "honey", "sauce"], maxItems: 100 },
    text: "About ten rows for each word, 100 in all at most, at Aldi, as a live search. Short words bring in other foods that hold them, so filter by name before you load the rows. Aldi rows carry no barcode." },
  { slug: "my-brand-at-four-shops", group: "products", runs: "Weekly",
    job: "Check at what price each shop lists one brand&rsquo;s product",
    input: search(["mcvities digestives"], 40),
    text: "Up to ten rows from each shop, with price, card price where shown, and promotion text. Change the words to your own product." },

  { slug: "nappy-prices-four-shops", group: "aisles", runs: "Weekly",
    job: "Follow nappy prices at four shops",
    input: aisles(["https://www.tesco.com/shop/en-GB/browse/baby-and-toddler/nappies-and-pants/all",
      "https://www.sainsburys.co.uk/groceries/browse/baby-and-toddler/nappies-and-pants/c:1018737",
      "https://www.asda.com/groceries/baby-toddler-kids/baby-nappies",
      "https://www.aldi.co.uk/products/baby-toddler/nappies/k/1588161416978057004"], 120),
    text: "Up to 30 rows from each shop&rsquo;s aisle, in the order the shop lists them. An aisle can hold more than the limit, or less." },
  { slug: "aldi-snack-aisle", group: "aisles", runs: "Monthly",
    job: "Review one aisle at one shop before a range meeting",
    input: aisles(["https://www.aldi.co.uk/products/food-cupboard/crisps-snacks/k/1588161416978053004"], 150),
    text: "Up to 150 rows of Aldi&rsquo;s crisps and snacks aisle. Swap the link for another aisle copied from the shop&rsquo;s own website." },
  { slug: "cat-food-aisles", group: "aisles", runs: "Monthly",
    job: "Check supermarket cat food prices against your pet shop&rsquo;s",
    input: aisles(["https://www.tesco.com/shop/en-GB/browse/pets/cat-food-and-accessories/all",
      "https://www.sainsburys.co.uk/groceries/browse/pet/cat-and-kitten/c:1020414",
      "https://www.asda.com/groceries/pet-food-accessories/cat-food-accessories",
      "https://www.aldi.co.uk/products/pet-care/cat-food/k/1588161416978060001"], 200),
    text: "Up to 50 rows from each shop. The aisles can hold litter and accessories as well as food." },
  { slug: "toilet-roll-three-shops", group: "aisles", runs: "Weekly",
    job: "Compare toilet roll packs at three shops",
    input: aisles(["https://www.tesco.com/shop/en-GB/browse/groceries-and-essentials/household/toilet-roll/all",
      "https://www.sainsburys.co.uk/groceries/browse/household/toilet-roll-kitchen-roll-and-tissues/c:1020322",
      "https://www.aldi.co.uk/products/home-essentials/toilet-roll-kitchen-roll-tissues/k/1588161416978059007"], 90),
    text: "Up to 30 rows from each of three shops. Two of the aisles hold kitchen roll and tissues too: filter by name." },
  { slug: "halal-and-world-foods", group: "aisles", runs: "Monthly",
    job: "Look at the halal and world food aisles of two large shops",
    input: aisles(["https://www.asda.com/groceries/world-food/halal-food",
      "https://www.tesco.com/shop/en-GB/browse/groceries-and-essentials/frozen-food/world-foods-and-halal/all"], 100),
    text: "Up to 50 rows from Asda&rsquo;s halal food aisle and 50 from Tesco&rsquo;s frozen world foods and halal aisle. Not every product in them is halal: check the pack." },
  { slug: "ready-meal-range-review", group: "aisles", runs: "Monthly",
    job: "Build a price ladder of chilled ready meals for product development",
    input: aisles(["https://www.tesco.com/shop/en-GB/browse/groceries-and-essentials/fresh-food/ready-meals/all",
      "https://www.sainsburys.co.uk/groceries/browse/chilled-food/ready-meals/c:1019143",
      "https://www.asda.com/groceries/chilled-food/ready-meals",
      "https://www.aldi.co.uk/products/chilled-food/ready-meals/k/1588161416978051007"], 600),
    text: "Up to 150 rows from each shop: name, brand, pack size, price and unit price where the shop gives them. This is the largest input here." },

  { slug: "twenty-links-every-day", group: "list", runs: "Every day",
    job: "Read the same twenty product pages every day",
    input: { mode: "product", productUrls: links(FIVE), maxItems: 20 },
    text: "Five own-label products at four shops: mature cheddar, brown onions, olive oil, orange juice and apple juice. One row for each link that is read. Put your own links in, the same number for each shop: the limit is split equally between the shops." },
  { slug: "one-product-four-links-with-history", group: "list", runs: "When you need it",
    job: "Follow one product at four shops, with its past weeks",
    input: { mode: "product", productUrls: links(["oil"]), includePriceHistory: true, maxItems: 4 },
    text: "Four own-label litre bottles of olive oil, each with <code>priceHistory</code>: its price in our earlier weekly reads, from week 42 of 2026, where we hold it. A row with fewer than two weeks costs nothing extra." },
  { slug: "promotion-start-alert", group: "list", runs: "Weekly",
    job: "Catch a price move, or a promotion starting or ending, on eight branded products",
    input: { mode: "watchlist", watchlistId: "branded-promotions", retailers: FOUR,
      watchlist: [{ name: "Kellogg's Corn Flakes", packSize: "450g" }, { name: "Weetabix", packSize: "24 pack" }, { name: "Yorkshire Tea Bags", packSize: "80 pack" },
        { name: "Nescafe Azera Americano Instant Coffee", packSize: "90g" }, { name: "Hovis Soft White Medium Bread", packSize: "800g" },
        { name: "Cathedral City Mature Cheddar", packSize: "350g" }, { name: "Kerrygold Salted Butter", packSize: "200g" }, { name: "Heinz Baked Beans", packSize: "4x415g" }],
      alertOn: ["price", "promotion"], moveThresholdPct: 5, maxItems: 32 },
    text: "The first run only records starting prices and returns nothing, so it costs at most the start fee. Later runs return a row only for a price that moved by 5% or more, or a promotion or card price that started or ended. A name that cannot be matched at a shop is not watched there: read the run summary." },
  { slug: "any-change-on-my-products", group: "list", runs: "Every day",
    job: "Get only the products on your own list whose price changed since the last run",
    input: { mode: "watchlist", watchlistId: "my-twelve-products", watchlist: ids(["cheddar", "onions", "oil"]), moveThresholdPct: 0, baseline: "last-run", maxItems: 12 },
    text: "Twelve products by the shop&rsquo;s own product id (the <code>retailerProductId</code> of an ordinary row). The first run returns nothing. Later runs return only the products whose price differs from the run before." },
  { slug: "four-week-move-on-my-list", group: "list", runs: "Every four weeks",
    job: "See which of twenty products changed over the last four weeks",
    input: { mode: "changesSince", sinceWeek: "latest-4", asOfProducts: ids(FIVE), maxItems: 20 },
    text: "One row for each product whose stored price, was-price, card price or promotion text differs between our latest weekly read and the one four weeks before it, with both values. Unchanged products give no row and are not charged." },

  { slug: "chocolate-bar-price-history", group: "past", runs: "When you need it",
    job: "See how chocolate bar prices moved since October 2026",
    input: search(["milk chocolate bar"], 40, { includePriceHistory: true }),
    text: "Up to ten products from each shop, each with <code>priceHistory</code> where we hold earlier weeks, from week 42 of 2026. We hold nothing earlier." },
  { slug: "black-friday-week-prices", group: "past", runs: "When you need it",
    job: "Look up what twenty products cost in Black Friday week",
    input: { mode: "pointInTime", asOfWeek: "2026-W48", asOfProducts: ids(FIVE), maxItems: 20 },
    text: "The price, was-price, card price and promotion text our weekly read stored in week 48 of 2026: read on Sunday 29 November, two days after Black Friday, so an offer that ended before that day is not in it. These rows carry the shop and product id, no product name. A product we did not hold that week gives no row and is not charged." },
  { slug: "one-answer-for-a-chatbot", group: "past", runs: "When you need it",
    job: "Give an assistant a short answer to one price question",
    input: search(["greek yogurt"], 8, { source: "snapshot" }),
    text: "Up to two rows from each shop, from our latest weekly read, not live. It matches the words in the name, so have the assistant read the names. <code>scrapedAt</code> shows when each price was read." },
];

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const flat = v => Array.isArray(v) ? "[" + v.map(flat).join(", ") + "]"
  : v && typeof v === "object" ? "{" + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ": " + flat(x)).join(", ") + "}" : JSON.stringify(v);
// The input as a visitor copies it: one field to a line, and a long list one entry to a line.
function show(input) {
  const lines = Object.entries(input).map(([k, v]) => {
    const one = flat(v);
    return "  " + JSON.stringify(k) + ": " + (Array.isArray(v) && one.length > 80 ? "[\n" + v.map(x => "    " + flat(x)).join(",\n") + "\n  ]" : one);
  });
  return "{\n" + lines.join(",\n") + "\n}";
}

function render() {
  const out = [];
  out.push('<div class="table-wrap"><table id="all">', "<caption>The 25 jobs, with the most one run can cost</caption>",
    '<thead><tr><th scope="col">Job</th><th scope="col">Run it</th><th scope="col" class="num">Most rows</th><th scope="col" class="num">Most on Free</th><th scope="col" class="num">Most on Starter</th></tr></thead>', "<tbody>");
  for (const [group] of GROUPS) for (const e of EXAMPLES.filter(x => x.group === group)) {
    out.push(`  <tr><th scope="row"><a href="#${e.slug}">${e.job}</a></th><td>${e.runs}</td><td class="num">${e.input.maxItems}</td><td class="num">${money(cost(e.input, "free"))}</td><td class="num">${money(cost(e.input, "starter"))}</td></tr>`);
  }
  out.push("</tbody>", "</table></div>");
  for (const [group, title] of GROUPS) {
    out.push("", `<h2 id="${group}">${title}</h2>`);
    for (const e of EXAMPLES.filter(x => x.group === group)) {
      out.push("", `<h3 id="${e.slug}">${e.job}</h3>`, `<pre class="input"><code id="input-${e.slug}">${esc(show(e.input))}</code></pre>`,
        `<p class="copy"><button type="button" class="btn btn-outline" data-copy="input-${e.slug}" aria-label="Copy the input: ${e.job}">Copy the input</button> <span role="status"></span></p>`,
        `<p>${e.text}</p>`,
        `<p><strong>Most one run can cost:</strong> ${money(cost(e.input, "free"))} on Free, ${money(cost(e.input, "starter"))} on Starter. Row limit: ${e.input.maxItems}${e.input.includePriceHistory ? ", with price history" : ""}.</p>`);
    }
  }
  return out.join("\n") + "\n";
}

// The table of prices above the examples, from the same figures.
function priceTable() {
  const usd = m => money(m / 1e6);
  return ['<div class="table-wrap"><table id="prices">', "<caption>The Actor&rsquo;s prices used on this page</caption>",
    '<thead><tr><th scope="col">Charged for</th><th scope="col" class="num">Free</th><th scope="col" class="num">Starter</th></tr></thead>', "<tbody>",
    `  <tr><th scope="row">Each product row</th><td class="num">${usd(PRICES.row.free)}</td><td class="num">${usd(PRICES.row.starter)}</td></tr>`,
    `  <tr><th scope="row">Run start, at the default 512 MB of memory</th><td class="num">${usd(PRICES.start)}</td><td class="num">${usd(PRICES.start)}</td></tr>`,
    `  <tr><th scope="row">Price history, on top, for each row with two or more weeks</th><td class="num">${usd(PRICES.history)}</td><td class="num">${usd(PRICES.history)}</td></tr>`,
    "</tbody>", "</table></div>"].join("\n") + "\n";
}

function build(root) {
  const text = fs.readFileSync(path.join(root, PAGE), "utf8").replace(/\r\n/g, "\n");
  let out = text;
  for (const [start, end, body] of [["<!-- prices -->\n", "<!-- /prices -->\n", priceTable()], [START, END, render()]]) {
    const a = out.indexOf(start), b = out.indexOf(end);
    if (a < 0 || b < a) throw new Error(`${PAGE}: the markers ${start.trim()} and ${end.trim()} are missing`);
    out = out.slice(0, a + start.length) + body + out.slice(b);
  }
  return { text, out };
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..", ".."), mode = process.argv[2];
  if (mode === "--json") {
    process.stdout.write(JSON.stringify({ prices: PRICES, examples: EXAMPLES.map(e => ({ slug: e.slug, job: e.job, runs: e.runs, input: e.input, shown: show(e.input), free: cost(e.input, "free"), starter: cost(e.input, "starter") })) }));
  } else if (mode === "--write" || mode === "--check") {
    const { text, out } = build(root);
    if (text !== out && mode === "--check") { console.error(`${PAGE} is not what docs/release/build-example-inputs.js builds: run it with --write`); process.exit(1); }
    if (text !== out) fs.writeFileSync(path.join(root, PAGE), out);
  } else {
    console.error("usage: build-example-inputs.js --write | --check | --json");
    process.exit(2);
  }
}

module.exports = { PAGE, PRICES, EXAMPLES, GROUPS, cost, money, show, build };
