"use strict";
// Product photos from Open Food Facts (self-hosted thumbnails, aisle icon fallback, credits): node --test docs/release/basket-photos.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const pageBuilder = require("./build-basket-page.js");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const MAN = JSON.parse(read("data/basket-photos.json")), LIST = JSON.parse(read("data/basket-pilot-list.json"));
const DIR = path.join(ROOT, "assets/basket-photos");

// A tiny stand-in for the document, enough to run photoOf and thumbNode from the real script text.
function harness(photos) {
  const src = read("assets/basket.js");
  const grab = name => src.match(new RegExp(`  function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\r?\\n`))[0];
  const make = tag => ({ tag, children: [], attrs: {}, className: "", setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); return c; } });
  const code = `var PHOTO_BOX = 56; var data = { photos: photos }; var document = { createElement: make };
    var el = function (tag, text, cls) { var e = make(tag); e.textContent = text; e.className = cls || ''; return e; };
    var icon = function (id) { var i = make('img'); i.src = '/assets/icons/basket/' + id + '.svg'; i.alt = ''; return i; };
    ${grab("photoOf")} ${grab("thumbNode")} return thumbNode;`;
  return new Function("photos", "make", code)(photos, make);
}
const ITEM = { id: "milk-semi-2l", n: 0, g: "dairy-eggs", s: "milk-cream", name: "Semi-skimmed milk, 2 litres" };
const GOOD = { items: { "milk-semi-2l": { file: "milk-semi-2l.webp", barcode: "5000181024043", product_url: "https://world.openfoodfacts.org/product/5000181024043", source_url: "x", sha256: "x", w: 120, h: 160, bytes: 3000 } } };

test("an item with a thumbnail shows it (fixed size, lazy, alt = the item name) with a credit link to its Open Food Facts page; any other item shows its aisle icon", () => {
  const box = harness(GOOD)(ITEM);
  const img = box.children[0], a = box.children[1];
  assert.strictEqual(img.src, "/assets/basket-photos/milk-semi-2l.webp"); assert.strictEqual(img.width, 56); assert.strictEqual(img.height, 56);
  assert.strictEqual(img.alt, ITEM.name); assert.strictEqual(img.loading, "lazy"); assert.strictEqual(img.decoding, "async");
  assert.strictEqual(a.href, "https://world.openfoodfacts.org/product/5000181024043"); assert.match(a.rel, /noopener/); assert.strictEqual(a.textContent, "Photo: Open Food Facts");
  const other = harness(GOOD)({ ...ITEM, id: "butter-salted-250g", s: "eggs-butter-yogurt" });        // no entry: the sub-aisle icon, decorative
  assert.strictEqual(other.children.length, 1); assert.strictEqual(other.children[0].src, "/assets/icons/basket/eggs-butter-yogurt.svg"); assert.strictEqual(other.children[0].alt, "");
  const none = harness(null)(ITEM); assert.strictEqual(none.children[0].src, "/assets/icons/basket/milk-cream.svg");   // no manifest at all: icons everywhere
  const noSub = harness(null)({ ...ITEM, s: undefined, g: "bakery" }); assert.strictEqual(noSub.children[0].src, "/assets/icons/basket/bakery.svg");
});

test("a manifest entry that is not exactly what the fetch script writes is ignored and the icon shows instead: odd file name, wrong product link, no barcode", () => {
  for (const bad of [{ file: "../x.webp" }, { file: "a.png" }, { file: "a/b.webp" }, { product_url: "https://evil.example/product/5000181024043" }, { product_url: "https://world.openfoodfacts.org/product/1" }, { barcode: "abc" }, { file: 5 }]) {
    const e = { ...GOOD.items["milk-semi-2l"], ...bad }, box = harness({ items: { "milk-semi-2l": e } })(ITEM);
    assert.strictEqual(box.children.length, 1, JSON.stringify(bad)); assert.match(box.children[0].src, /^\/assets\/icons\/basket\//);
  }
});

test("the page never requests anything from Open Food Facts: only self-hosted thumbnails and plain links", () => {
  const js = read("assets/basket.js");
  assert.doesNotMatch(js, /images\.openfoodfacts|static\.openfoodfacts/);
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1);
  assert.match(js, /i\.src = '\/assets\/basket-photos\/' \+ e\.file;/);
});

test("the credits: hidden until there is a photo, then name Open Food Facts contributors, CC BY-SA 3.0 with the licence link, the share-alike for our resized copies, and say nothing about shops' permission", () => {
  const html = read(pageBuilder.OUT), m = /<section id="bk-photo-credits" hidden>[\s\S]*?<\/section>/.exec(html);
  assert.ok(m, "credits block present and hidden by default");
  const t = m[0].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/ \./g, ".");
  assert.match(t, /Product photos: Open Food Facts contributors, shared under CC BY-SA 3\.0\./);
  assert.match(m[0], /href="https:\/\/creativecommons\.org\/licenses\/by-sa\/3\.0\/"/); assert.match(m[0], /href="https:\/\/world\.openfoodfacts\.org\/"/);
  assert.match(t, /our resized copies are shared under the same licence, CC BY-SA 3\.0/);
  assert.match(t, /Each photo links to its page on Open Food Facts/);
  assert.doesNotMatch(t, /permission|permitted|allowed|partner|official|retailer/i);
  assert.strictEqual(html.split("CC BY").length - 1, m[0].split("CC BY").length - 1, "CC BY appears nowhere outside the credits block");
  assert.match(read("assets/basket.js"), /\$\('bk-photo-credits'\)\.hidden = !\(data\.photos && Object\.keys\(data\.photos\.items\)\.length\)/);
  assert.ok(pageBuilder.build(ROOT).has(pageBuilder.OUT));
});

test("the manifest and the thumbnails agree: every entry has its file with the recorded sha256 and size, nothing else is shipped, each thumbnail is small, and the weight is stated", () => {
  assert.strictEqual(MAN.schema, 1); assert.strictEqual(MAN.license.name, "CC BY-SA 3.0"); assert.strictEqual(MAN.license.url, "https://creativecommons.org/licenses/by-sa/3.0/");
  const ids = new Set(LIST.items.map(i => i.id)), files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => f !== ".gitkeep").sort() : [];
  assert.deepStrictEqual(files, Object.values(MAN.items).map(e => e.file).sort());
  let total = 0;
  for (const [id, e] of Object.entries(MAN.items)) {
    assert.ok(ids.has(id), id); assert.strictEqual(e.file, id + ".webp"); assert.strictEqual(e.product_url, "https://world.openfoodfacts.org/product/" + e.barcode);
    assert.match(e.source_url, /^https:\/\/images\.openfoodfacts\.org\//); assert.match(e.source_sha256, /^[0-9a-f]{64}$/);
    const b = fs.readFileSync(path.join(DIR, e.file)); total += b.length;
    assert.strictEqual(crypto.createHash("sha256").update(b).digest("hex"), e.sha256, id); assert.strictEqual(b.length, e.bytes);
    assert.ok(e.w <= 160 && e.h <= 160 && b.length < 15000, id); assert.strictEqual(b.slice(0, 4).toString(), "RIFF"); assert.strictEqual(b.slice(8, 12).toString(), "WEBP");
    assert.ok(!b.includes("Exif") && !b.includes("EXIF"), id + " carries no metadata");
  }
  console.log(`# photos: ${Object.keys(MAN.items).length} thumbnails, ${total} bytes`);
});
