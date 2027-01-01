"use strict";
// node --test docs/release/internal-links.test.js
// Links between our own pages: none is broken (page, file or #anchor), no indexable page is an orphan, and each pair of pages that
// belong together stays linked. A small invented site shows that each fault is caught. No network: links to other sites are not followed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pages } = require("./site-template.js");

const TOP = path.resolve(__dirname, "..", "..");
const SITE = "https://data.yappman.com";

function check(root) {
  const list = pages(root), text = new Map(), bad = [], linked = new Set();
  for (const p of list) text.set(p, fs.readFileSync(path.join(root, p), "utf8").replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>/g, ""));
  const ids = new Map(list.map(p => [p, new Set([...text.get(p).matchAll(/\s(?:id|name)="([^"]+)"/g)].map(m => m[1]))]));
  for (const p of list) {
    for (const [, tag, href] of text.get(p).matchAll(/<(a|area|img|link)\b[^>]*?\s(?:href|src)="([^"]*)"/g)) {
      const url = new URL(href.replace(/&amp;/g, "&"), `${SITE}/${p.replace(/(^|\/)index\.html$/, "$1")}`);
      if (url.origin !== SITE) continue;
      let rel = decodeURIComponent(url.pathname).slice(1);
      if (rel === "" || rel.endsWith("/")) rel += "index.html";
      else if (fs.existsSync(path.join(root, rel, "index.html"))) rel += "/index.html";
      if (!fs.existsSync(path.join(root, rel))) { bad.push(`${p}: broken link ${href}`); continue; }
      const anchor = decodeURIComponent(url.hash.slice(1));
      if (anchor && anchor !== "top" && ids.has(rel) && !ids.get(rel).has(anchor)) bad.push(`${p}: no anchor for ${href}`);
      if ((tag === "a" || tag === "area") && rel !== p) linked.add(rel);
    }
  }
  for (const p of list) if (!linked.has(p) && !/<meta name="robots" content="[^"]*noindex/.test(text.get(p))) bad.push(`${p}: orphan, no page links to it`);
  return bad;
}

test("the real site: no broken internal link or anchor, no orphan page", () => assert.deepStrictEqual(check(TOP), []));

test("the real site: pages that belong together are linked", () => {
  const actor = "https://apify.com/yappman/uk-supermarket-price-scraper";
  const want = {
    "actors/index.html": ["/bg/", "/bot/", "/job-feed-privacy/"],
    "actors/croatia-grocery-prices/index.html": ["/hr/"],
    "actors/lidl-romania-prices/index.html": ["/ro/"],
    "actors/serbia-grocery-prices/index.html": ["/sr/"],
    "guides/uk-supermarket-price-data/index.html": ["/guides/"],
    "guides/index.html": ["/guides/uk-supermarket-price-data/", "/guides/uk-shop-prices-python-notebook/", "/guides/uk-supermarket-price-inputs/"],
    "guides/uk-shop-prices-python-notebook/index.html": ["/uk-supermarket-prices-api/", "/notices/", "/guides/uk-supermarket-price-data/", "/guides/uk-supermarket-price-inputs/"],
    "guides/uk-supermarket-price-inputs/index.html": ["/uk-supermarket-prices-api/", "/notices/", "/guides/uk-supermarket-price-data/", "/guides/uk-shop-prices-python-notebook/"],
    "uk-supermarket-prices-api/index.html": ["/guides/uk-shop-prices-python-notebook/", "/guides/uk-supermarket-price-inputs/"],
    "privacy/index.html": ["/job-feed-privacy/"],
    "notices/matchkey/index.html": [actor],
    "notices/default-retailers/index.html": [actor],
    "notices/ean-cleanup/index.html": [actor],
    "notices/uk-january-2027/index.html": [actor],
    "shelf-price-index/index.html": ["https://huggingface.co/datasets/yappman/uk-online-shelf-price-index", "https://www.kaggle.com/datasets/russellyapp/uk-online-shelf-price-index"],
    "au-shelf-price-index/index.html": ["https://huggingface.co/datasets/yappman/au-online-shelf-price-index"],
    "uk-importers-exporters/index.html": ["https://www.kaggle.com/datasets/russellyapp/uk-importers-and-exporters-hs-8419-aug-2026"],
  };
  for (const [file, links] of Object.entries(want)) {
    const page = fs.readFileSync(path.join(TOP, file), "utf8");
    const main = page.slice(page.indexOf("<main"), page.indexOf("</main>"));
    for (const href of links) assert.ok(main.includes(`href="${href}"`), `${file} does not link ${href}`);
  }
});

test("an invented site: a broken page, file and anchor and an orphan are each reported", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "links-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (rel, body) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
  put("index.html", '<a href="/a/#here">a</a> <a href="/gone/">g</a> <img src="/no.png"> <a href="a/#there">t</a> <a href="https://elsewhere.invalid/x">x</a> <!-- <a href="/c/">c</a> -->');
  put("a/index.html", '<h2 id="here">h</h2> <a href="https://data.yappman.com/">home</a>');
  put("c/index.html", '<a href="/">home</a>');
  put("d/index.html", '<meta name="robots" content="noindex">');
  assert.deepStrictEqual(check(root), [
    "index.html: broken link /gone/",
    "index.html: broken link /no.png",
    "index.html: no anchor for a/#there",
    "c/index.html: orphan, no page links to it",
  ]);
});
