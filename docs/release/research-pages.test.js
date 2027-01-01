"use strict";
// The two research notes under /research/. Their figures come from the checked notes of 29 December 2026 (counted from the weekly price
// files, which are not in this repository), so the main ones are held here; product counts are also tied to the public index file.
//   node --test docs/release/research-pages.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { plainText } = require("./plain-text.js");
const root = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const CHANGES = "research/uk-supermarket-price-changes", CUTS = "research/uk-supermarket-price-reductions";
const mainOf = h => h.slice(h.indexOf("<main"), h.indexOf("</main>"));
const words = f => plainText("<body>" + mainOf(read(f + "/index.html")) + "</body>").replace(/\[[^\]\n]*\]/g, "");
const tables = f => [...mainOf(read(f + "/index.html")).matchAll(/<table>[\s\S]*?<\/table>/g)].map(t =>
  [...t[0].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1).map(r => [...r[1].matchAll(/<t[hd][^>]*>([^<]*)<\/t[hd]>/g)].map(c => c[1].replace(/&rsquo;/g, "'"))));
const num = s => Number(s.replace(/[,%]/g, ""));

test("week to week: the table holds the figures of the checked note", () => {
  const rows = tables(CHANGES)[0];
  assert.deepStrictEqual(rows.map(r => r[3]), ["2.7%", "11.2%", "2.8%", "23.0%", "8.5%", "15.0%", "4.4%", "2.0%", "3.9%", "3.9%", "4.4%", "5.1%", "4.0%", "7.9%"]);
  assert.deepStrictEqual(rows.map(r => r[2]), ["26,451", "26,451", "26,090", "26,090", "20,906", "20,954", "20,929", "20,832", "20,231", "3,883", "3,682", "3,691", "3,746", "3,757"]);
  assert.deepStrictEqual(rows.map(r => r[9]), ["2.1%", "2.1%", "1.7%", "1.7%", "3.7%", "2.4%", "0.8%", "0.6%", "1.2%", "1.1%", "1.8%", "1.1%", "1.2%", "2.0%"]);
  assert.deepStrictEqual(rows[13].slice(4, 9), ["1.8%", "6.1%", "20.2%", "45.7%", "53.7%"]);
});

test("week to week: the opening sentences follow from the table", () => {
  const rows = tables(CHANGES)[0];
  const shelf = rows.filter(r => !r[0].includes("Nectar"));
  assert.strictEqual(shelf.length, 12);
  assert.strictEqual(shelf.filter(r => num(r[3]) < 10).length, 11);
  assert.ok(shelf.filter(r => !r[0].startsWith("Sainsbury")).every(r => num(r[8]) >= 50));
  const bare = rows.map(r => num(r[9]));
  assert.deepStrictEqual([Math.min(...bare), Math.max(...bare)], [0.6, 3.7]);
  const t = words(CHANGES);
  assert.match(t, /In eleven of twelve week-to-week comparisons fewer than one product in ten/);
  assert.match(t, /0\.6% to 3\.7% of products a week/);
});

test("the chart of each note shows the figures of its table", () => {
  const changes = read(CHANGES + "/index.html");
  const bars = [...changes.matchAll(/data-changed="([\d.]+)" data-bare="([\d.]+)"/g)].map(m => `${m[1]}% ${m[2]}%`);
  assert.deepStrictEqual(bars, tables(CHANGES)[0].filter(r => !(r[0] === "Sainsbury's, shelf")).map(r => `${r[3]} ${r[9]}`));
  const points = [...read(CUTS + "/index.html").matchAll(/data-col="(\d)" data-week="(\d+)" data-value="([\d.]+)"/g)];
  const rows = tables(CUTS)[0];
  assert.strictEqual(points.length, 4 + 4 + 6 + 6 + 6);
  for (const [, col, week, value] of points) assert.strictEqual(rows[Number(week) - 47][Number(col) - 1], value + "%", `${col} ${week}`);
});

test("reductions: the two tables hold the figures of the checked note", () => {
  const [reading, groups] = tables(CUTS);
  assert.deepStrictEqual(reading.map(r => r.slice(1).join(" ")), [
    "23.7% 40.8% 20.4% 41.2% 6.3%", "not in series not in series 20.4% 41.4% 7.2%", "25.3% 41.8% 20.9% 43.1% 7.2%",
    "25.9% 42.4% 20.1% 42.6% 10.0%", "24.9% 40.9% 19.6% 42.4% 9.7%", "not in series not in series 17.3% 40.2% 10.3%"]);
  const by = new Map(groups.map(r => [r[0], r.slice(1)]));
  assert.deepStrictEqual(by.get("All products"), ["25.0%", "19.8%", "8.4%"]);
  assert.deepStrictEqual(by.get("Median reduction"), ["25.0%", "18.9%", "8.4%"]);
  assert.deepStrictEqual(by.get("Alcohol"), ["44.2%", "31.4%", "15.7%"]);
  assert.deepStrictEqual(by.get("Product-weeks counted"), ["107,290", "124,190", "23,292"]);
});

test("product counts agree with the revision 1 rows of the public index", () => {
  const csv = read("data/uk-shelf-price-index.csv").trim().split("\n").map(l => l.split(","));
  const at = n => csv[0].indexOf(n);
  const index = new Map(csv.slice(1).filter(r => r[at("recordType")] === "retailer" && r[at("revision")] === "1").map(r => [`${r[at("vintage")]}|${r[at("retailer")]}`, r]));
  const n = (week, shop, col) => Number(index.get(`2026-W${week}|${shop}`)[at(col)]);
  // the table counts are after two small exclusions, so they are at or just under `matched`
  const rows = tables(CHANGES)[0];
  const order = [["sainsburys", 50], ["sainsburys", 50], ["sainsburys", 51], ["sainsburys", 51], ...[48, 49, 50, 51, 52].map(w => ["asda", w]), ...[48, 49, 50, 51, 52].map(w => ["aldi", w])];
  order.forEach(([shop, week], i) => {
    const gap = n(week, shop, "matched") - num(rows[i][2]);
    assert.ok(gap >= 0 && gap <= 30, `${shop} ${week}: ${gap}`);
  });
  assert.deepStrictEqual([n(51, "asda", "matched"), n(51, "asda", "entered"), n(51, "asda", "left")], [20840, 49, 125]);
  assert.deepStrictEqual([n(52, "asda", "left"), n(52, "asda", "entered")], [655, 55]);
  for (const [shop, sum] of [["sainsburys", 26531], ["asda", 20889], ["aldi", 3800]]) assert.strictEqual(n(51, shop, "matched") + n(51, shop, "entered"), sum, shop);
});

test("each note says what was counted and left out, who we are, how to correct and cite it, and links the paid data once", () => {
  for (const f of [CHANGES, CUTS]) {
    const page = read(f + "/index.html"), main = mainOf(page), t = words(f);
    for (const id of ["counted", "left-out", "who", "correct", "cite"]) assert.ok(main.includes(`id="${id}"`), `${f} ${id}`);
    assert.match(t, /We have no permission from, and no link with, Sainsbury's, Asda or Aldi/);
    assert.match(t, /Abley-Yapp Consulting Limited/);
    assert.ok(main.includes("mailto:info@yappman.com"));
    assert.ok(main.includes(`https://data.yappman.com/${f}/</p>`), "the citation gives the page's address");
    assert.strictEqual(main.split('href="/institutions/"').length, 2);
    assert.ok(main.includes('href="/notices/#uk-index-correction"'));
    assert.match(page, /"@type": "Article"[\s\S]*"datePublished": "2027-01-01"/);
    assert.ok(read("sitemap.xml").includes(`<loc>https://data.yappman.com/${f}/</loc>`));
    assert.ok(read("llms.txt").includes(`](https://data.yappman.com/${f}/)`));
    for (const from of ["institutions/index.html", "shelf-price-index/index.html"]) assert.ok(mainOf(read(from)).includes(`href="/${f}/"`), `${from} ${f}`);
  }
});

test("no advice on where to shop, no ranking claim, no picture, and no dash of the long kind", () => {
  for (const f of [CHANGES, CUTS]) {
    const page = read(f + "/index.html"), head = page.slice(0, page.indexOf("</head>")), main = mainOf(page);
    assert.doesNotMatch(words(f), /cheap|best value|save money|you should (?:shop|buy)|Russell/i);
    assert.doesNotMatch(main, /<img|\.webp|\.jpg|\.png|apify\.com|<script/i);
    assert.doesNotMatch(head + main, /—|&mdash;|\\u2014/);
  }
});

test("no index figure that the announced correction changes is on either note", () => {
  // the published weekly changes of Aldi in weeks 50 and 51, and our own counts set against them in the draft note
  for (const f of [CHANGES, CUTS]) assert.doesNotMatch(mainOf(read(f + "/index.html")), /0\.226%|0\.2256|0\.4195|0\.365%|0\.457%/);
});

test("the description in the page's head is whole: no backslash, no cut at a quotation mark", () => {
  for (const f of [CHANGES, CUTS]) {
    const page = read(f + "/index.html"), json = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const whole = json["@graph"].find((x) => x["@type"] === "Article").description;
    for (const tag of [/<meta name="description" content="([^"]*)">/, /<meta property="og:description" content="([^"]*)">/]) {
      assert.strictEqual((page.match(tag) || [, ""])[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"), whole, `${f} ${tag}`);
    }
  }
});
