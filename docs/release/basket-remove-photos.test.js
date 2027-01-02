"use strict";
// Taking a shop off the page also takes the photos of its products (basket-remove-shop.js): node --test docs/release/basket-remove-photos.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const remover = require("./basket-remove-shop.js");
const pilot = require("./build-basket-pilot.js");
const page = require("./build-basket-page.js");
const example = require("./build-basket-example.js");
const ROOT = path.resolve(__dirname, "../.."), SLIM = "data/basket-photos.json", FULL = "tools/basket-photos/photos-full.json", DIR = "assets/basket-photos";
const LIVE = JSON.parse(fs.readFileSync(path.join(ROOT, pilot.LIST), "utf8"));
function site() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "bk-photo-")), copy = f => { fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(t, f)); };
  for (const f of [pilot.LIST, pilot.OUT, example.FILE, SLIM, FULL, "notices/w41-skipped/index.html", ...page.FILES]) copy(f);
  for (const d of [pilot.OUT_DIR, DIR, DIR + "-400"]) if (fs.existsSync(path.join(ROOT, d))) for (const f of fs.readdirSync(path.join(ROOT, d))) copy(`${d}/${f}`);
  // a large version of every photo, as --large leaves them (stand-in bytes)
  fs.mkdirSync(path.join(t, DIR + "-400"), { recursive: true }); for (const f of fs.readdirSync(path.join(t, DIR))) fs.writeFileSync(path.join(t, DIR + "-400", f), "x");
  return t;
}
const json = (t, f) => JSON.parse(fs.readFileSync(path.join(t, f), "utf8")), files = t => fs.readdirSync(path.join(t, DIR)).sort();
const all = t => { const o = {}, walk = d => { for (const e of fs.readdirSync(path.join(t, d), { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : (o[path.join(d, e.name)] = fs.readFileSync(path.join(t, d, e.name)).toString("latin1").replace(/\r\n/g, "\n")); }; walk("."); return o; };

for (const shop of LIVE.shops.filter(s => !LIVE.removedShops.includes(s))) {
  test(`${shop}: no photo, photo record or barcode that is only its own is left; a barcode another shop shares stays with that shop's name`, () => {
    const t = site(), was = json(t, SLIM), eans = s => new Set(LIVE.items.flatMap(i => (i.cells[s] && i.cells[s].ean) || [])), mine = eans(shop), theirs = new Set(LIVE.shops.filter(s => s !== shop).flatMap(s => [...eans(s)]));
    const own = [...new Set(Object.values(was.items).flat().filter(e => e.s.every(s => s === shop)).map(e => e.b))], shared = new Set(Object.values(was.items).flat().filter(e => e.s.some(s => s !== shop)).map(e => e.b));
    if (["asda", "sainsburys", "tesco"].includes(shop)) assert.ok(own.length > 20 && shared.size > 20, "the test has something to find");
    remover.apply(t, shop, false);
    const slim = json(t, SLIM), full = json(t, FULL), left = files(t).filter(f => f !== ".gitkeep");
    for (const l of Object.values(slim.items)) { assert.ok(l.length); for (const e of l) assert.ok(e.s.length && !e.s.includes(shop)); }
    const kept = own.filter(b => shared.has(b)); assert.deepStrictEqual(own.filter(b => left.includes(b + ".webp") && !kept.includes(b)), []);
    assert.deepStrictEqual(left, [...shared].map(b => b + ".webp").sort()); assert.deepStrictEqual(Object.keys(full.photos).sort(), [...shared].sort());
    assert.deepStrictEqual(fs.readdirSync(path.join(t, DIR + "-400")).sort(), left, "the large versions go with the small ones");
    for (const [id, l] of Object.entries(slim.items)) assert.deepStrictEqual(l.map(e => e.b), full.items[id]); assert.deepStrictEqual(Object.keys(full.items).sort(), Object.keys(slim.items).sort());
    assert.deepStrictEqual(Object.keys(full.lookups).filter(b => (mine.has(b) && !theirs.has(b)) || (own.includes(b) && !shared.has(b))), []);
    assert.deepStrictEqual(page.check(t), []); const once = all(t); remover.apply(t, shop, false); assert.deepStrictEqual(all(t), once, "a second run changes nothing");
  });
}
test("all or nothing: when a check fails after the photos were taken out, every photo and record is back", () => {
  const t = site(), before = all(t), real = page.check;
  page.check = () => ["made to fail"]; try { assert.throws(() => remover.apply(t, "tesco", false), /made to fail/); } finally { page.check = real; }
  assert.deepStrictEqual(all(t), before);
});
test("a site without photo files, or a record in another layout: the first is fine, the second is refused and nothing changes", () => {
  const t = site(); for (const f of [SLIM, FULL]) fs.unlinkSync(path.join(t, f)); for (const f of files(t)) fs.unlinkSync(path.join(t, DIR, f)); page.write(t, page.build(t)); remover.apply(t, "asda", false);
  const u = site(); fs.writeFileSync(path.join(u, FULL), JSON.stringify(json(u, FULL))); const b = all(u); assert.throws(() => remover.apply(u, "asda", false), /layout/); assert.deepStrictEqual(all(u), b);
});
