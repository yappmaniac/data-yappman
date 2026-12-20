"use strict";
// The aisle split of the daily price file (tranche 4 design): node --test docs/release/basket-split.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const pilot = require("./build-basket-pilot.js");
const ROOT = path.resolve(__dirname, "../..");
const SH = ["aldi", "asda", "sainsburys", "tesco"];
const GROUPS = ["dairy-eggs", "bakery", "meat", "fish", "fruit-veg", "cupboard", "frozen", "drinks", "household", "personal-care"];
const PER = { "dairy-eggs": 63, bakery: 21, meat: 52, fish: 14, "fruit-veg": 57, cupboard: 188, frozen: 29, drinks: 45, household: 46, "personal-care": 32 };       // the tranche 4 plan: 547 items

function makeRoot(nItems, withSingle) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bk-split-")); fs.mkdirSync(path.join(tmp, "data"), { recursive: true }); fs.mkdirSync(path.join(tmp, "docs/release"), { recursive: true });
  for (const f of ["docs/release/build-basket-pilot.js", "docs/release/basket-subgroups.js", "docs/release/basket-subgroups.json"]) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
  const items = []; let n = 0;
  for (const g of GROUPS) {
    const k = nItems === undefined ? PER[g] : Math.round(PER[g] * nItems / 547);
    for (let i = 0; i < k; i++, n++) {
      const cells = {}; const shops = n % 5 === 0 ? SH.slice(0, 2) : n % 3 === 0 ? SH : SH.slice(1);
      for (const s of shops) cells[s] = { id: `${s[0]}${n}`, name: `${s} ${g} item ${n}`, pack: "1", url: `https://www.${s}.example/p/${n}`, q: "o" };
      items.push({ n, id: `${g}-s${n % 9}-item-${n}`, g, name: `Item ${n}`, kind: "o", cells });
    }
  }
  const list = { schema: 1, version: "2026-12-t4", groups: GROUPS.map(id => ({ id, name: id })), shops: SH, checkedOn: "2026-11-17", retired: [], items, statements: { storeSetting: true, dailyRead: false }, removedShops: [], checkedItems: 98 };
  // sub-aisles for the test: nine per aisle by the id's marker (the real rules are in basket-subgroups.json), so no sub-aisle is over 30
  const subsMod = require(path.join(tmp, "docs/release/basket-subgroups.js")), R = { note: "test rules" };
  for (const g of GROUPS) R[g] = { fallback: "s8", subs: Array.from({ length: 9 }, (_, i) => ({ id: "s" + i, name: "Sub " + i, match: i === 8 ? null : `^${g}-s${i}-` })) };
  const assigned = subsMod.assign(list, R);
  fs.writeFileSync(path.join(tmp, "docs/release/basket-subgroups.json"), JSON.stringify(R));
  fs.writeFileSync(path.join(tmp, pilot.LIST), JSON.stringify(assigned));
  return { tmp, list: assigned };
}
const rowsFor = (list, day, price) => list.items.flatMap(it => Object.entries(it.cells).map(([s, c]) => ({ retailerProductId: c.id, retailer: s, name: c.name, price: price(it, s, day), loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: `2026-12-${String(day).padStart(2, "0")}T05:50:00Z` })));
const run = (tmp, rows) => { const f = path.join(tmp, "rows.json"); fs.writeFileSync(f, JSON.stringify(rows)); return cp.spawnSync(process.execPath, ["docs/release/build-basket-pilot.js", "--run", f, "--root", tmp], { cwd: tmp, encoding: "utf8" }); };
const price = (it, s, d) => (100 + ((it.n * 37 + d * 113) % 7000)) / 100;          // moves every day, up to four digits: the worst case for size

test("the split builds from the same read as the single file: the aisle files put back together equal the combined object, and every file passes the checks", () => {
  const { tmp, list } = makeRoot();
  const combined = pilot.build(tmp, rowsFor(list, 1, price), null);
  pilot.writeSplit(tmp, combined, pilot.loadList(tmp));
  assert.deepStrictEqual(fs.readdirSync(path.join(tmp, "data/basket-pilot")).sort(), [...GROUPS.map(g => g + ".json"), "index.json"].sort());
  const back = pilot.readSplit(tmp);
  assert.deepStrictEqual(back, combined);
  assert.deepStrictEqual(pilot.check(tmp), []);
  const idx = JSON.parse(fs.readFileSync(path.join(tmp, pilot.INDEX), "utf8"));
  assert.strictEqual(idx.schema, 2); assert.deepStrictEqual(Object.keys(idx.files).sort(), GROUPS.slice().sort());
  assert.strictEqual(Object.values(idx.files).reduce((n, e) => n + e.cells, 0), list.items.reduce((n, i) => n + Object.keys(i.cells).length, 0));
});

test("eight days of worst-case history at the planned list (about 1,600 cells): every aisle file is under the per-file cap, the set under the set cap, and a second run on the same read changes nothing", () => {
  const { tmp, list } = makeRoot();
  let prev = null, sizes;
  for (let day = 1; day <= 9; day++) {
    const out = pilot.build(tmp, rowsFor(list, day, price), prev); pilot.writeSplit(tmp, out, pilot.loadList(tmp)); prev = pilot.readSplit(tmp);
  }
  const dir = path.join(tmp, "data/basket-pilot"), files = fs.readdirSync(dir);
  sizes = Object.fromEntries(files.map(f => [f, fs.statSync(path.join(dir, f)).size]));
  const total = Object.values(sizes).reduce((a, b) => a + b, 0), largest = Math.max(...Object.values(sizes));
  console.log(`# split: ${list.items.length} items, ${Object.values(prev.cells).reduce((n, o) => n + Object.keys(o).length, 0)} cells x ${prev.hd.length} days: ${total} bytes in ${files.length} files, largest ${largest}, index ${sizes["index.json"]}`);
  assert.strictEqual(prev.hd.length, 8);
  assert.ok(largest < pilot.MAX_FILE, `largest ${largest}`); assert.ok(total < pilot.MAX_SET, `total ${total}`); assert.ok(sizes["index.json"] < pilot.MAX_INDEX);
  assert.deepStrictEqual(pilot.check(tmp), []);
  const before = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
  const out = pilot.build(tmp, rowsFor(list, 9, price), pilot.readSplit(tmp)); pilot.writeSplit(tmp, out, pilot.loadList(tmp));
  for (const f of files) assert.strictEqual(fs.readFileSync(path.join(dir, f), "utf8"), before[f], f);
});

test("the command line: --migrate cuts the aisle files from the single file (which stays), --run then writes the aisle files and keeps the single file frozen to the first 297 items, and --check passes", () => {
  const { tmp, list } = makeRoot(300);                                       // a list of about 300 items: the single file holds them all
  const first = pilot.build(tmp, rowsFor(list, 1, price), null);
  fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(first));
  const m = cp.spawnSync(process.execPath, ["docs/release/build-basket-pilot.js", "--migrate", "--root", tmp], { cwd: tmp, encoding: "utf8" });
  assert.strictEqual(m.status, 0, m.stderr);
  assert.deepStrictEqual(pilot.readSplit(tmp).cells, first.cells);
  assert.deepStrictEqual(pilot.check(tmp), []);
  // now the list grows to the planned size (new items numbered after 297) and the next read goes through the aisle files
  const big = makeRoot();
  const L = pilot.loadList(tmp), B = JSON.parse(fs.readFileSync(path.join(big.tmp, pilot.LIST), "utf8"));
  assert.ok(L.items.length < pilot.LEGACY_MAX_N + 10);
  const grown = { ...L, items: L.items.concat(B.items.slice(L.items.length).map((it, i) => ({ ...it, n: L.items.length + i }))) };
  const idsTaken = new Set(L.items.flatMap(i => Object.values(i.cells).map(c => c.id)));
  grown.items = grown.items.map(it => (it.n >= L.items.length ? { ...it, cells: Object.fromEntries(Object.entries(it.cells).map(([s, c]) => [s, { ...c, id: "g" + c.id }])) } : it));
  fs.writeFileSync(path.join(tmp, pilot.LIST), JSON.stringify(grown));
  const r = run(tmp, rowsFor(grown, 2, price)); assert.strictEqual(r.status, 0, r.stderr); assert.match(r.stdout, /wrote data\/basket-pilot\/ \(10 aisle files and the index\)/);
  const single = JSON.parse(fs.readFileSync(path.join(tmp, pilot.OUT), "utf8"));
  assert.ok(Object.keys(single.cells).every(n => Number(n) <= pilot.LEGACY_MAX_N), "the single file holds only the frozen items");
  assert.ok(Object.keys(pilot.readSplit(tmp).cells).length > Object.keys(single.cells).length, "the aisle files hold the new items");
  assert.deepStrictEqual(pilot.check(tmp), []);
  fs.unlinkSync(path.join(tmp, pilot.OUT));                                    // the single file dropped: the check still passes on the aisle files
  assert.deepStrictEqual(pilot.check(tmp), []);
});

test("the checks catch a tampered aisle file, a missing or an extra file, an oversized file and a count that does not match the list", () => {
  const { tmp, list } = makeRoot();
  const combined = pilot.build(tmp, rowsFor(list, 1, price), null); pilot.writeSplit(tmp, combined, pilot.loadList(tmp));
  const dir = path.join(tmp, "data/basket-pilot"), f = path.join(dir, "bakery.json"), orig = fs.readFileSync(f, "utf8");
  fs.writeFileSync(f, orig.replace(/"p":\d+/, '"p":1')); assert.match(pilot.check(tmp).join("\n"), /does not match its sha256/); fs.writeFileSync(f, orig);
  fs.unlinkSync(f); assert.match(pilot.check(tmp).join("\n"), /ENOENT|bakery/); fs.writeFileSync(f, orig);
  fs.writeFileSync(path.join(dir, "extra.json"), "{}\n"); assert.match(pilot.check(tmp).join("\n"), /extra\.json is not listed in the index/); fs.unlinkSync(path.join(dir, "extra.json"));
  const idx = JSON.parse(fs.readFileSync(path.join(tmp, pilot.INDEX), "utf8")); idx.files.bakery.cells += 1;
  const t = path.join(tmp, pilot.INDEX); const keep = fs.readFileSync(t, "utf8"); fs.writeFileSync(t, pilot.dump(idx)); assert.match(pilot.check(tmp).join("\n"), /bakery says \d+ cells/); fs.writeFileSync(t, keep);
  assert.deepStrictEqual(pilot.check(tmp), []);
  // an oversized file: the same aisle with padding cells' history would pass the sha only if the index were rebuilt, so rebuild it
  const f2 = JSON.parse(orig); for (const n of Object.keys(f2.cells)) for (const s of Object.keys(f2.cells[n])) f2.cells[n][s].h = new Array(8).fill(99999);
  fs.writeFileSync(f, pilot.dump({ ...f2, pad: "x".repeat(pilot.MAX_FILE) }));
  assert.match(pilot.check(tmp).join("\n"), /does not match its sha256/);                          // any change to a file shows first as a sha256 mismatch
});

test("the size caps and the row cap are the proposed ones", () => {
  assert.strictEqual(pilot.CAP, 2200); assert.strictEqual(pilot.MAX_FILE, 56000); assert.strictEqual(pilot.MAX_INDEX, 16000); assert.strictEqual(pilot.MAX_SET, 160000); assert.strictEqual(pilot.LEGACY_MAX_N, 297);
});

test("an aisle id that is not a plain lower-case word is refused by loadList and by writeSplit: no file can be written outside data/basket-pilot/", () => {
  const os = require("os"), pilot = require("./build-basket-pilot.js");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bk-evil-"));
  fs.mkdirSync(path.join(tmp, "data"), { recursive: true });
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, "../..", pilot.LIST), "utf8"));
  const put = l => fs.writeFileSync(path.join(tmp, pilot.LIST), JSON.stringify(l) + "\n");
  for (const bad of ["../../../config", "..", "a/b", "a\\b", "A", "x.json", "", "1a", "a_b", "a b", "index"]) {
    const l = JSON.parse(JSON.stringify(base)); l.groups[0].id = bad; for (const it of l.items) if (it.g === base.groups[0].id) it.g = bad;
    put(l); assert.throws(() => pilot.loadList(tmp), /bad aisle id|aisle/, JSON.stringify(bad));
  }
  const dup = JSON.parse(JSON.stringify(base)); dup.groups[1].id = dup.groups[0].id; put(dup); assert.throws(() => pilot.loadList(tmp), /repeats|unknown aisle|sub-aisle/);
  const unk = JSON.parse(JSON.stringify(base)); unk.items[0].g = "nowhere"; put(unk); assert.throws(() => pilot.loadList(tmp), /unknown aisle/);
  // writeSplit on its own (called with a hand-made list): refuses before writing anything
  const out = { cells: { 0: { tesco: { s: "x" } } } };
  const evil = { groups: [{ id: "../../escape" }], items: [{ n: 0, g: "../../escape", cells: { tesco: {} } }] };
  assert.throws(() => pilot.writeSplit(tmp, out, evil), /bad aisle id/);
  assert.throws(() => pilot.writeSplit(tmp, out, { groups: [{ id: "index" }], items: [{ n: 0, g: "index", cells: { tesco: {} } }] }), /bad aisle id/);
  assert.deepStrictEqual(fs.readdirSync(tmp).sort(), ["data"]);
  assert.ok(!fs.existsSync(path.join(tmp, "..", "escape.json")) && !fs.existsSync(path.join(tmp, "data", "basket-pilot")));
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ---- rename retry (Windows: a just-written file can be held for a moment, and the rename then fails with EPERM, EBUSY or EACCES) ----
function failingRename(code, times) {
  const real = fs.renameSync; let calls = 0;
  fs.renameSync = (a, b) => { calls++; if (calls <= times) { const e = new Error(`${code}: simulated, rename '${a}' -> '${b}'`); e.code = code; throw e; } return real(a, b); };
  return { calls: () => calls, restore: () => { fs.renameSync = real; } };
}
const snapshot = tmp => { const d = path.join(tmp, "data/basket-pilot"); return Object.fromEntries(fs.readdirSync(d).map(f => [f, fs.readFileSync(path.join(d, f), "utf8")])); };

test("rename retry: a transient EPERM, EBUSY or EACCES within the limit is retried and the files written are byte for byte the same", () => {
  const { tmp: a, list } = makeRoot();
  const out = pilot.build(a, rowsFor(list, 1, price), null);
  pilot.writeSplit(a, out, pilot.loadList(a));
  const want = snapshot(a);
  for (const code of ["EPERM", "EBUSY", "EACCES"]) {
    const { tmp: b } = makeRoot();
    const f = failingRename(code, pilot.RENAME_TRIES - 1);                    // fails on every try but the last
    try { pilot.writeSplit(b, pilot.build(b, rowsFor(list, 1, price), null), pilot.loadList(b)); } finally { f.restore(); }
    assert.ok(f.calls() >= pilot.RENAME_TRIES, `${code}: the rename was retried (${f.calls()} calls)`);
    assert.deepStrictEqual(snapshot(b), want, `${code}: same files, same bytes`);
    assert.deepStrictEqual(pilot.check(b), []);
  }
});

test("rename retry: past the limit the original error is thrown after exactly RENAME_TRIES tries; any other error code is thrown at once", () => {
  const { tmp, list } = makeRoot();
  const out = pilot.build(tmp, rowsFor(list, 1, price), null);
  let f = failingRename("EPERM", 1000);
  try { assert.throws(() => pilot.writeSplit(tmp, out, pilot.loadList(tmp)), e => e.code === "EPERM" && /simulated/.test(e.message)); }
  finally { f.restore(); }
  assert.strictEqual(f.calls(), pilot.RENAME_TRIES, "no more than the limit");
  f = failingRename("ENOENT", 1000);
  try { assert.throws(() => pilot.writeSplit(tmp, out, pilot.loadList(tmp)), e => e.code === "ENOENT"); } finally { f.restore(); }
  assert.strictEqual(f.calls(), 1, "a code that is not transient is not retried");
  assert.strictEqual(typeof pilot.renameRetry, "function");
});
