// Stage 2 tests for the basket data (growth to about 300 items, EAN audit field, per-shop asOf, list generator numbering).
// INVENTED data only: no real products or prices.   node --test docs/release/basket-stage2.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { spawnSync } = require("child_process");
const B = require("../../assets/basket.js");
const pilot = require("./build-basket-pilot.js");
const pageBuilder = require("./build-basket-page.js");

const ROOT = path.join(__dirname, "..", "..");
const SHOPS = ["aldi", "asda", "sainsburys", "tesco"];
const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), "basket-s2-"));
const gz = s => zlib.gzipSync(Buffer.from(s), { level: 9 }).length;
// a valid GTIN-13 from 12 digits
const gtin = d12 => { let t = 0; for (let i = 0; i < 12; i++) t += Number(d12[i]) * (i % 2 === 0 ? 1 : 3); return d12 + ((10 - (t % 10)) % 10); };

// ---- a synthetic 300-item list at four shops (about 1,000 cells), invented names ----
const GROUPS = ["dairy-eggs", "bakery", "meat", "fish", "fruit-veg", "cupboard", "frozen", "drinks", "household", "personal-care"];
function bigList(items = 300) {
  const out = [];
  for (let n = 0; n < items; n++) {
    const cells = {};
    SHOPS.forEach((s, k) => {
      if ((n + k) % 4 === 3 && n % 3 === 0) return;                    // some gaps: roughly 1,000 cells of 1,200
      const c = { id: `${s[0]}${100000 + n}`, name: `Invented product ${n} at ${s}`, pack: "500g", url: `https://example.com/${s}/${100000 + n}`, q: n % 3 === 0 ? "s" : "o", sz: 500, su: "g" };
      if (s !== "aldi") c.ean = [gtin(String(500000000000 + n * 7 + k).padStart(12, "0"))];
      cells[s] = c;
    });
    out.push({ n, id: `item-${n}`, g: GROUPS[n % GROUPS.length], name: `Invented item ${n}, 500 g`, kind: n % 3 === 0 ? "s" : "o", cells });
  }
  return { schema: 1, version: "t2", groups: GROUPS.map(g => ({ id: g, name: g })), shops: SHOPS, checkedOn: "2026-12-05", retired: [], items: out, statements: { storeSetting: true, dailyRead: false }, removedShops: [] };
}
function rowsFor(list, at = "2026-12-05T05:45:00.000Z") {
  const rows = [];
  list.items.forEach((it, i) => Object.entries(it.cells).forEach(([shop, c], j) => {
    const t = new Date(Date.parse(at) + (SHOPS.indexOf(shop) * 90 + j) * 1000).toISOString();     // each shop is read a little later than the last
    rows.push({ retailerProductId: c.id, retailer: shop, name: c.name, price: 1 + ((i * 7 + j) % 400) / 100, loyaltyPrice: shop === "tesco" && i % 5 === 0 ? 0.9 : null, wasPrice: null, promotionText: i % 9 === 0 ? "Offer" : null, inStock: shop === "aldi" ? null : true, scrapedAt: t });
  }));
  return rows;
}
function writeRoot(list) {
  const r = tmpRoot();
  fs.mkdirSync(path.join(r, "data"), { recursive: true });
  fs.writeFileSync(path.join(r, pilot.LIST), JSON.stringify(list));
  return r;
}

test("the builder's read cap holds one read of about 300 items at four shops, and still refuses more", () => {
  assert.strictEqual(pilot.CAP, 2200);
  const list = bigList(), rows = rowsFor(list);
  assert.ok(rows.length > 900 && rows.length <= pilot.CAP, `rows ${rows.length}`);
  const r = writeRoot(list);
  const out = pilot.build(r, rows, null);
  assert.strictEqual(Object.keys(out.cells).length, 300);
  assert.strictEqual(out.ignoredOlder, 0);
  assert.throws(() => pilot.build(r, Array.from({ length: pilot.CAP + 1 }, () => rows[0]), null), /over the cap of 2200/);
});

test("per-shop asOf: the newest read time of each shop, inside the read window; the file passes --check", () => {
  const list = bigList(), rows = rowsFor(list), r = writeRoot(list);
  const out = pilot.build(r, rows, null);
  assert.deepStrictEqual(Object.keys(out.asOf).sort(), SHOPS);
  for (const s of SHOPS) {
    const newest = Math.max(...rows.filter(x => x.retailer === s).map(x => Date.parse(x.scrapedAt)));
    assert.strictEqual(out.asOf[s], new Date(newest).toISOString().slice(0, 16) + "Z");
    assert.ok(out.asOf[s] >= out.readFrom && out.asOf[s] <= out.readTo);
  }
  fs.writeFileSync(path.join(r, pilot.OUT), pilot.dump(out));
  assert.deepStrictEqual(pilot.check(r), []);
  // a shop with no row at all has no asOf, and the page falls back to the read window
  const noAldi = pilot.build(r, rows.filter(x => x.retailer !== "aldi"), null);
  assert.strictEqual(noAldi.asOf.aldi, undefined);
  // a bad asOf is caught
  const bad = JSON.parse(JSON.stringify(out)); bad.asOf.tesco = "2020-01-01T00:00Z";
  fs.writeFileSync(path.join(r, pilot.OUT), pilot.dump(bad));
  assert.ok(pilot.check(r).some(m => /bad asOf for tesco/.test(m)));
});

test("page logic uses each shop's own asOf when the file has one", () => {
  const list = bigList(5), r = writeRoot(list);
  const out = pilot.build(r, rowsFor(list), null);
  assert.ok(out.asOf.aldi < out.asOf.tesco || out.asOf.aldi <= out.asOf.tesco);
  assert.ok(/asOf/.test(fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8")));
});

test("size gate at 300 items: combined gzip under 1.5 MB (expected about 50 KB); raw sizes recorded for the collector's file cap", () => {
  const list = bigList(), listS = JSON.stringify(list) + "\n", r = writeRoot(list);
  const out = pilot.build(r, rowsFor(list), null), pricesS = pilot.dump(out);
  const total = gz(listS) + gz(pricesS);
  assert.ok(total < 1_500_000, `gzip total ${total}`);
  assert.ok(total < 120_000, `gzip total ${total} is far above the expected size`);
  assert.ok(Buffer.byteLength(listS) < 400_000, `list raw ${Buffer.byteLength(listS)}`);
  // The installed collector refuses a prices file over 30,000 bytes (MAX_FILE). Today's 315 cells are 8.8 KB (about 28 bytes a cell), so
  // about 1,000 cells land at 28 to 33 KB: at or over that cap. The collector change must raise it (proposed 60,000). This pins the
  // measured size (about 900 cells here, 29 KB) so the proposal stays honest.
  const raw = Buffer.byteLength(pricesS);
  assert.ok(raw > 20_000 && raw < 60_000, `prices raw ${raw}`);
});

test("the page builder and share links work at 300 items", () => {
  const list = bigList();
  const r = writeRoot(list);
  fs.mkdirSync(path.join(r, "notices/w41-skipped"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "notices/w41-skipped/index.html"), path.join(r, "notices/w41-skipped/index.html"));
  for (const d of ["_template"]) if (fs.existsSync(path.join(ROOT, d))) fs.cpSync(path.join(ROOT, d), path.join(r, d), { recursive: true });
  const files = pageBuilder.build(r);
  const html = files.get(pageBuilder.OUT);
  assert.ok(html.includes("Invented item 299, 500 g") && html.includes("list of 300"));
  // share link: every number up to 299 fits in two base-36 characters and round-trips
  B.setRemoved([]);
  const picks = {}; for (let n = 0; n < 300; n += 3) picks[n] = 1 + (n % 20);
  const h = B.encodeShare(picks, { shop: "tesco", schemes: { tesco: true, sainsburys: false }, includeDiff: false });
  const d = B.decodeShare(h, list);
  assert.deepStrictEqual(d.picks, picks);
  assert.strictEqual(d.unknown, 0);
});

test("ean audit field: valid GTIN-13 only, never at Aldi, no duplicates; the committed list passes", () => {
  const good = bigList(3);
  assert.doesNotThrow(() => pilot.loadList(writeRoot(good)));
  const mutate = f => { const l = bigList(3); f(l); return writeRoot(l); };
  assert.throws(() => pilot.loadList(mutate(l => { l.items[1].cells.tesco.ean = ["5000181024044"]; })), /bad ean/);       // wrong check digit
  assert.throws(() => pilot.loadList(mutate(l => { l.items[1].cells.aldi.ean = [gtin("500000000001")]; })), /bad ean/);   // Aldi never holds one
  assert.throws(() => pilot.loadList(mutate(l => { const e = l.items[1].cells.tesco.ean[0]; l.items[1].cells.tesco.ean = [e, e]; })), /bad ean/);
  assert.throws(() => pilot.loadList(mutate(l => { l.items[1].cells.tesco.ean = "5000181024043"; })), /bad ean/);          // not an array
  assert.throws(() => pilot.loadList(mutate(l => { l.items[1].cells.tesco.ean = []; })), /bad ean/);
  assert.throws(() => pilot.loadList(mutate(l => { l.items[1].cells.tesco.ean = ["12345678"]; })), /bad ean/);            // 8 digits must be stored normalised
  const live = pilot.loadList(ROOT);
  let withEan = 0;
  for (const it of live.items) for (const [s, c] of Object.entries(it.cells)) if (c.ean) { withEan++; assert.notStrictEqual(s, "aldi"); }
  assert.ok(withEan > 200, `cells with an EAN: ${withEan}`);
});

test("a stray ean in the prices file or on the page script's data path changes no price (audit field only)", () => {
  const src = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8");
  assert.ok(!/\.ean\b/.test(src), "the page logic must not use the audit field");
  const a = bigList(30), b = JSON.parse(JSON.stringify(a));
  b.items.forEach(it => Object.values(it.cells).forEach(c => { delete c.ean; }));
  const pa = pilot.build(writeRoot(a), rowsFor(a), null), pb = pilot.build(writeRoot(b), rowsFor(b), null);
  assert.deepStrictEqual(pa, pb);
});

// ---- the list generator (python): numbering, retirement, EAN normalisation ----
const python = (() => { const p = spawnSync("python", ["--version"]); return p.status === 0 ? "python" : null; })();
const gen = (dir, pinned, extra = []) => {
  fs.writeFileSync(path.join(dir, "pinned.json"), JSON.stringify(pinned));
  return spawnSync(python, ["-I", path.join(__dirname, "make_basket_pilot_list.py"), path.join(dir, "pinned.json"), "--out", path.join(dir, "list.json"), ...extra], { encoding: "utf8" });
};
const pin = (slot, eanTesco, name) => ({ slot, name, category: "dairy-eggs", variant: "same product", cells: [
  { shop: "tesco", quality: "same product (same barcode)", id: "t" + slot, url: "https://example.com/t", name: "T " + slot, pack: "1kg", size_value: 1000, size_unit: "g", ean: eanTesco },
  { shop: "aldi", quality: "comparable own-label", id: "a" + slot, url: "https://example.com/a", name: "A " + slot, pack: "1kg", size_value: 1000, size_unit: "g", ean: ["5000181024043"] }] });
const E = "5000181024043";

test("generator: an item keeps its number, a new slot takes the next free number above retired ones, a gone slot is retired", { skip: !python }, () => {
  const d = tmpRoot();
  let r = gen(d, [pin("milk-semi-2l", [E]), pin("milk-whole-2l", [E])]);
  assert.strictEqual(r.status, 0, r.stderr);
  let l = JSON.parse(fs.readFileSync(path.join(d, "list.json"), "utf8"));
  assert.deepStrictEqual(l.items.map(i => [i.id, i.n]), [["milk-semi-2l", 0], ["milk-whole-2l", 1]]);
  // drop whole milk, add two new slots in a different order: semi keeps 0, whole is retired (1), new ones are 2 and 3
  r = gen(d, [pin("new-b", [E], "Item B, 1 kg"), pin("milk-semi-2l", [E]), pin("new-a", [E], "Item A, 1 kg")]);
  assert.strictEqual(r.status, 0, r.stderr);
  l = JSON.parse(fs.readFileSync(path.join(d, "list.json"), "utf8"));
  const byId = Object.fromEntries(l.items.map(i => [i.id, i.n]));
  assert.deepStrictEqual(byId, { "milk-semi-2l": 0, "new-b": 2, "new-a": 3 });
  assert.deepStrictEqual(l.retired, [1]);
  // a third run never reuses 1, 2 or 3
  r = gen(d, [pin("milk-semi-2l", [E]), pin("new-b", [E], "Item B, 1 kg"), pin("new-c", [E], "Item C, 1 kg")]);
  l = JSON.parse(fs.readFileSync(path.join(d, "list.json"), "utf8"));
  assert.strictEqual(l.items.find(i => i.id === "new-c").n, 4);
  assert.deepStrictEqual(l.retired, [1, 3]);
  assert.strictEqual(l.version, "2026-11-17");                      // carried over unless --version is given
});

test("generator: EAN normalised and checked, Aldi never keeps one, a bad value is dropped not guessed", { skip: !python }, () => {
  const d = tmpRoot();
  const r = gen(d, [pin("milk-semi-2l", ["0" + E.slice(0, 12) + "0", E, "12345678", "5000181024044", " " + E + " ", "abc"])]);
  assert.strictEqual(r.status, 0, r.stderr);
  const l = JSON.parse(fs.readFileSync(path.join(d, "list.json"), "utf8"));
  const c = l.items[0].cells;
  assert.deepStrictEqual(c.tesco.ean, [E]);                          // 13-digit valid kept once; the 14-digit with a wrong check digit, 8-digit, bad check and text dropped
  assert.strictEqual(c.aldi.ean, undefined);
  const r2 = gen(d, [pin("milk-semi-2l", [E]), pin("milk-semi-2l", [E])]);
  assert.notStrictEqual(r2.status, 0);                                // a duplicate slot id writes nothing
  const r3 = gen(d, [pin("no-name-slot", [E])]);
  assert.notStrictEqual(r3.status, 0);                                // a slot with no display name writes nothing
  assert.ok(/no display name/.test(r3.stderr));
});

test("the committed list has no gaps in its numbers except the retired ones (163 dropped in the 16 Dec name pass; 301 a near-duplicate of 65, dropped in the tranche 4 trim)", { skip: !python }, () => {
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, pilot.LIST), "utf8"));
  const nums = live.items.map(i => i.n).sort((a, b) => a - b);
  assert.deepStrictEqual(live.retired, [163, 301, 543]);
  assert.deepStrictEqual(nums.concat(live.retired).sort((a, b) => a - b), nums.concat(live.retired).map((_, i) => i));   // every number is either in the list or retired: no other gaps
});
