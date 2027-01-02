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
function harness(photos, shop) {
  const src = read("assets/basket.js");
  const grab = name => src.match(new RegExp(`  function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\r?\\n`))[0];
  const make = tag => ({ tag, children: [], attrs: {}, className: "", setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); return c; } });
  const code = `var PHOTO_BOX = 112; var data = { photos: photos }; var opts = { shop: shop }; var document = { createElement: make };
    var el = function (tag, text, cls) { var e = make(tag); e.textContent = text; e.className = cls || ''; return e; };
    var icon = function (id) { var i = make('img'); i.src = '/assets/icons/basket/' + id + '.svg'; i.alt = ''; return i; };
    ${grab("photoOf")} ${grab("thumbNode")} ${grab("creditNode")} return { thumbNode, creditNode };`;
  return new Function("photos", "shop", "make", code)(photos, shop, make);
}
const ITEM = { id: "milk-semi-2l", n: 0, g: "dairy-eggs", s: "milk-cream", name: "Semi-skimmed milk, 2 litres" };
const GOOD = { items: { "milk-semi-2l": [{ b: "5000181024043", s: ["tesco", "asda"] }] } };
const MULTI = { items: { "milk-semi-2l": [{ b: "5000181024050", s: ["sainsburys"] }, { b: "5000181024043", s: ["tesco"] }, { b: "5000181024692", s: ["asda"] }] } };

test("an item with a thumbnail shows it (fixed 112 px box, lazy, alt = the item name) and nothing else on the row; its credit is in the product details and links to its Open Food Facts page; any other item shows its aisle icon", () => {
  const box = harness(GOOD, "tesco").thumbNode(ITEM), cr = harness(GOOD, "tesco").creditNode(ITEM);
  const img = box.children[0];
  assert.strictEqual(box.children.length, 1, "no credit text on the row");
  assert.strictEqual(img.src, "/assets/basket-photos/5000181024043.webp"); assert.strictEqual(img.width, 112); assert.strictEqual(img.height, 112);
  assert.strictEqual(img.alt, ITEM.name); assert.strictEqual(img.loading, "lazy"); assert.strictEqual(img.decoding, "async");
  const [lead, a, tail] = cr.children;
  assert.deepStrictEqual([lead.textContent, a.textContent, tail.textContent], ["Product photo: ", "Open Food Facts contributors", " (CC BY-SA 3.0)"]);
  assert.strictEqual(a.href, "https://world.openfoodfacts.org/product/5000181024043"); assert.match(a.rel, /noopener/); assert.strictEqual(a.target, "_blank");
  assert.strictEqual(harness(GOOD, "tesco").creditNode({ ...ITEM, id: "butter-salted-250g" }), null, "no photo, no credit");
  const other = harness(GOOD, "tesco").thumbNode({ ...ITEM, id: "butter-salted-250g", s: "eggs-butter-yogurt" });        // no entry: the sub-aisle icon, decorative
  assert.strictEqual(other.children.length, 1); assert.strictEqual(other.children[0].src, "/assets/icons/basket/eggs-butter-yogurt.svg"); assert.strictEqual(other.children[0].alt, "");
  const none = harness(null, "tesco").thumbNode(ITEM); assert.strictEqual(none.children[0].src, "/assets/icons/basket/milk-cream.svg");   // no manifest at all: icons everywhere
  const noSub = harness(null, "tesco").thumbNode({ ...ITEM, s: undefined, g: "bakery" }); assert.strictEqual(noSub.children[0].src, "/assets/icons/basket/bakery.svg");
});

test("several photos for one item: the photo of the shop the visitor chose, else the first; each keeps its own product link", () => {
  const pick = shop => { const h = harness(MULTI, shop), b = h.thumbNode(ITEM), c = h.creditNode(ITEM); return [b.children[0].src.split("/").pop(), c.children[1].href.split("/").pop()]; };
  assert.deepStrictEqual(pick("tesco"), ["5000181024043.webp", "5000181024043"]);
  assert.deepStrictEqual(pick("asda"), ["5000181024692.webp", "5000181024692"]);
  assert.deepStrictEqual(pick("sainsburys"), ["5000181024050.webp", "5000181024050"]);
  assert.deepStrictEqual(pick("aldi"), ["5000181024050.webp", "5000181024050"]);        // no photo for Aldi (no barcodes): the first available
  assert.deepStrictEqual(pick("all"), ["5000181024050.webp", "5000181024050"]);         // Compare all four, or no shop yet: the first
  assert.deepStrictEqual(pick(null), ["5000181024050.webp", "5000181024050"]);
});

test("a manifest entry that is not a plain barcode is ignored and the icon shows instead; the file name and link are built from the barcode alone", () => {
  for (const bad of [{ b: "../x" }, { b: "abc" }, { b: "123" }, { b: 5000181024043 }, { b: "5000181024043/../../x" }, null, "x"]) {
    const box = harness({ items: { "milk-semi-2l": [bad] } }, "tesco").thumbNode(ITEM);
    assert.strictEqual(box.children.length, 1, JSON.stringify(bad)); assert.match(box.children[0].src, /^\/assets\/icons\/basket\//);
  }
  assert.strictEqual(harness({ items: { "milk-semi-2l": "nope" } }, "tesco").thumbNode(ITEM).children[0].src, "/assets/icons/basket/milk-cream.svg");
  const mixed = harness({ items: { "milk-semi-2l": [{ b: "../x" }, { b: "5000181024043", s: [] }] } }, "tesco").thumbNode(ITEM);       // a bad entry is skipped, a good one still shows
  assert.strictEqual(mixed.children[0].src, "/assets/basket-photos/5000181024043.webp");
});

test("the page never requests anything from Open Food Facts: only self-hosted thumbnails and plain links", () => {
  const js = read("assets/basket.js");
  assert.doesNotMatch(js, /images\.openfoodfacts|static\.openfoodfacts/);
  assert.strictEqual((js.match(/fetch\(/g) || []).length, 1);
  assert.match(js, /i\.src = '\/assets\/basket-photos\/' \+ e\.file;/); assert.match(js, /product_url: 'https:\/\/world\.openfoodfacts\.org\/product\/' \+ mine\.b/);
});

test("the credits: on the page about the prices, linked from the shop, only while there is a photo, then name Open Food Facts contributors, CC BY-SA 3.0 with the licence link, the share-alike for our resized copies, and say nothing about shops' permission", () => {
  const html = read(pageBuilder.PRICES), m = /<section id="bk-photo-credits">[\s\S]*?<\/section>/.exec(html);
  assert.ok(m, "credits block present and hidden by default");
  const t = m[0].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/ \./g, ".");
  assert.match(t, /Product photos: Open Food Facts contributors, shared under CC BY-SA 3\.0\./);
  assert.match(m[0], /href="https:\/\/creativecommons\.org\/licenses\/by-sa\/3\.0\/"/); assert.match(m[0], /href="https:\/\/world\.openfoodfacts\.org\/"/);
  assert.match(t, /our resized copies are shared under the same licence, CC BY-SA 3\.0/);
  assert.match(t, /Each photo(?:&rsquo;|.)s credit, in the item(?:&rsquo;|.)s product details, links to its page on Open Food Facts/); assert.match(t, /Pack designs and brand names belong to their owners\./);
  assert.doesNotMatch(t, /permission|permitted|allowed|partner|official|retailer/i);
  assert.strictEqual(html.split("CC BY").length - 1, m[0].split("CC BY").length - 1, "CC BY appears nowhere outside the credits block");
  assert.match(read("docs/release/build-basket-page.js"), /\$\{photos \? `<section id="bk-photo-credits">/); assert.match(read(pageBuilder.OUT), /href="\/basket\/prices\/#bk-photo-credits"/);
  assert.ok(pageBuilder.build(ROOT).has(pageBuilder.OUT));
});

const FULL_PATH = path.join(ROOT, "tools/basket-photos/photos-full.json");
const FULL = fs.existsSync(FULL_PATH) ? JSON.parse(fs.readFileSync(FULL_PATH, "utf8")) : { schema: 2, license: MAN.license, photos: {}, items: {} };

test("the slim page file and the full record agree with the thumbnails: every barcode has its file with the recorded sha256 and size, nothing else is shipped, each is small, and the weight is stated", () => {
  assert.strictEqual(MAN.schema, 1); assert.strictEqual(MAN.license.name, "CC BY-SA 3.0"); assert.strictEqual(MAN.license.url, "https://creativecommons.org/licenses/by-sa/3.0/");
  assert.strictEqual(FULL.schema, 2); assert.deepStrictEqual(FULL.license, MAN.license);
  const ids = new Set(LIST.items.map(i => i.id)), files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => f !== ".gitkeep").sort() : [];
  assert.deepStrictEqual(files, Object.values(FULL.photos).map(e => e.file).sort());
  let total = 0, largest = 0;
  for (const [bc, e] of Object.entries(FULL.photos)) {
    assert.match(bc, /^\d{8,14}$/); assert.strictEqual(e.file, bc + ".webp"); assert.strictEqual(e.barcode, bc); assert.strictEqual(e.product_url, "https://world.openfoodfacts.org/product/" + bc);
    assert.match(e.source_url, /^https:\/\/images\.openfoodfacts\.org\//); assert.match(e.source_sha256, /^[0-9a-f]{64}$/);
    const b = fs.readFileSync(path.join(DIR, e.file)); total += b.length; largest = Math.max(largest, b.length);
    assert.strictEqual(crypto.createHash("sha256").update(b).digest("hex"), e.sha256, bc); assert.strictEqual(b.length, e.bytes);
    assert.ok(e.w <= 160 && e.h <= 160 && b.length < 15000, bc); assert.strictEqual(b.slice(0, 4).toString(), "RIFF"); assert.strictEqual(b.slice(8, 12).toString(), "WEBP");
    assert.ok(!b.includes("Exif") && !b.includes("EXIF"), bc + " carries no metadata");
    const chunks = []; for (let i = 12; i + 8 <= b.length; i += 8 + b.readUInt32LE(i + 4) + (b.readUInt32LE(i + 4) & 1)) chunks.push(b.slice(i, i + 4).toString("latin1"));
    assert.deepStrictEqual(chunks.filter(c => ["EXIF", "XMP ", "ICCP", "ANIM", "ANMF"].includes(c)), [], bc + " has a metadata or animation chunk"); assert.ok(chunks.includes("VP8 ") || chunks.includes("VP8L"), bc);
  }
  for (const [id, l] of Object.entries(MAN.items)) {                                         // the slim file: item, barcode, shops, nothing else
    assert.ok(ids.has(id), id);
    for (const e of l) { assert.ok(FULL.photos[e.b], e.b); assert.deepStrictEqual(Object.keys(e).sort(), FULL.photos[e.b].large ? ["b", "l", "s"] : ["b", "s"]); assert.ok(e.s.every(s => ["aldi", "asda", "sainsburys", "tesco"].includes(s))); }
    assert.deepStrictEqual(l.map(e => e.b), FULL.items[id].filter(b => FULL.photos[b]));
  }
  console.log(`# photos: ${Object.keys(FULL.photos).length} thumbnails, ${total} bytes, largest ${largest}, slim file ${Buffer.byteLength(fs.readFileSync(path.join(ROOT, "data/basket-photos.json")))} bytes`);
});

test("large versions (400 px, for the product view): each recorded one has its file, nothing else is there, no metadata", () => {
  const dir = DIR + "-400", files = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [], big = Object.values(FULL.photos).filter(e => e.large);
  assert.deepStrictEqual(files, big.map(e => e.large.file).sort());
  let total = 0;
  for (const e of big) {
    const l = e.large, b = fs.readFileSync(path.join(dir, l.file)); total += b.length;
    assert.strictEqual(l.file, e.file); assert.strictEqual(crypto.createHash("sha256").update(b).digest("hex"), l.sha256, l.file); assert.strictEqual(b.length, l.bytes);
    assert.ok(l.w <= 400 && l.h <= 400 && b.length < 100000, l.file); assert.ok(!b.includes("Exif") && !b.includes("EXIF"), l.file + " carries no metadata");
  }
  console.log(`# large photos: ${big.length}, ${total} bytes`);
});

test("the credit is in the product details: every item with a photo has one, linked to that photo's own Open Food Facts page; the row itself carries no credit text", () => {
  const js = read("assets/basket.js"), details = js.slice(js.indexOf("function productDetails"), js.indexOf("function priceList"));
  assert.match(details, /var cn = creditNode\(it\); if \(cn\) d\.appendChild\(cn\);/);
  const thumb = js.slice(js.indexOf("function thumbNode"), js.indexOf("// The credit for a photo"));
  assert.doesNotMatch(thumb, /Open Food Facts|bk-credit|'a'/, "no credit on the row");
  assert.doesNotMatch(read("assets/basket.css"), /bk-credit/);
  let n = 0;
  for (const [id, list] of Object.entries(MAN.items)) {
    const it = { ...ITEM, id }, h = harness(MAN, "tesco"), c = h.creditNode(it), t = h.thumbNode(it);
    assert.ok(c, id); n++;
    assert.strictEqual(c.children[1].href, "https://world.openfoodfacts.org/product/" + t.children[0].src.split("/").pop().replace(".webp", ""), id);
  }
  assert.ok(n > 200, "every item with a photo was checked: " + n);
});
