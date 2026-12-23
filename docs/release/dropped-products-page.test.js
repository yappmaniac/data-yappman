"use strict";
// /dropped-products/: the enquiry page must keep its limits (no price, no names we must not use, the example labelled invented).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const page = read("dropped-products/index.html");
const main = page.slice(page.indexOf("<main"), page.indexOf("</main>"));

test("one enquiry address and a sitemap entry", () => {
  assert.deepStrictEqual([...main.matchAll(/mailto:([^"?]+)/g)].map(m => m[1]), ["info@yappman.com"]);
  assert.match(read("sitemap.xml"), /<loc>https:\/\/data\.yappman\.com\/dropped-products\/<\/loc>/);
  assert.match(page, /<link rel="canonical" href="https:\/\/data\.yappman\.com\/dropped-products\/">/);
});
test("no price, no named buyer, no owner name, no images", () => {
  assert.doesNotMatch(main, /£|&pound;|GBP|Vypr|Russell|<img/i);
});
test("the limits are stated and the example is labelled invented", () => {
  assert.match(main, /not proof that it left the shelves/);
  assert.match(main, /no permission from any retailer and claim none/);
  assert.match(main, /<caption>Invented example, not real data<\/caption>/);
});
