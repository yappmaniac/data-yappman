"use strict";
// The bridge for a new list version (docs/release/basket-bridge.js): node --test docs/release/basket-bridge.test.js. No network.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const pilot = require("./build-basket-pilot.js");
const { bridge, cellIds } = require("./basket-bridge.js");
const ROOT = path.resolve(__dirname, "../..");
const FULL = pilot.loadList(ROOT);

// a root holding the list and a published single file for the OLD list version (297 items, with history), as the live site has before a tranche goes live
function oldRoot(mutate) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bk-bridge-"));
  fs.mkdirSync(path.join(tmp, "data"), { recursive: true });
  const old = pilot.legacyList(FULL), l = JSON.parse(JSON.stringify(FULL));
  if (mutate) mutate(l, old);
  fs.writeFileSync(path.join(tmp, pilot.LIST), JSON.stringify(l) + "\n");
  const cells = old.items.flatMap(it => Object.entries(it.cells).map(([shop, c]) => ({ it, shop, c })));
  let prev = null, out;
  for (let d = 0; d < 3; d++) {
    const at = `2026-12-${String(10 + d).padStart(2, "0")}T05:50:00.000Z`;
    const rows = cells.map(x => ({ retailerProductId: x.c.id, retailer: x.shop, name: x.c.name, price: 1 + (x.it.n % 7) / 10, loyaltyPrice: null, wasPrice: null, promotionText: null, inStock: true, scrapedAt: at }));
    out = pilot.build(tmp, rows, prev, Object.assign({}, old, { version: "2026-12-t3" })); prev = out;
  }
  fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(out));
  return { tmp, out };
}

test("the bridge cuts the aisle files for the new list version, keeps the old items' history and gives each new item an unread cell", () => {
  const { tmp, out } = oldRoot();
  assert.strictEqual(out.listVersion, "2026-12-t3");
  assert.ok(Array.isArray(out.hd) && out.hd.length === 2);
  const r = bridge(tmp);
  assert.strictEqual(r.version, FULL.version);
  assert.deepStrictEqual(pilot.check(tmp), []);
  const d = pilot.readSplit(tmp);
  assert.strictEqual(d.listVersion, FULL.version);
  assert.deepStrictEqual(d.hd, out.hd, "the old items keep their history");
  assert.deepStrictEqual(d.cells[0].tesco, out.cells[0].tesco);
  const fresh = FULL.items.find(i => i.n >= 298);
  for (const shop of Object.keys(fresh.cells)) assert.deepStrictEqual(d.cells[fresh.n][shop], { s: "x" });
  const single = JSON.parse(fs.readFileSync(path.join(tmp, pilot.OUT), "utf8"));
  assert.strictEqual(single.listVersion, FULL.version);
  assert.ok(!Object.keys(single.cells).some(n => Number(n) > 297), "the single file stays frozen to the old items");
  assert.throws(() => bridge(tmp), /already exist/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("the bridge refuses when an old item is now pinned to another product (no history is carried across a changed pin), or the version is unchanged", () => {
  const a = oldRoot();
  const b = oldRoot();
  // change one old cell's product id in the NEW list only
  const lp = path.join(b.tmp, pilot.LIST), l = JSON.parse(fs.readFileSync(lp, "utf8"));
  l.items.find(i => i.n === 5).cells.tesco.id = "999999999"; fs.writeFileSync(lp, JSON.stringify(l) + "\n");
  assert.throws(() => bridge(b.tmp), /pinned products differ/);
  assert.ok(!fs.existsSync(path.join(b.tmp, pilot.INDEX)), "nothing is written");
  const sameVersion = JSON.parse(fs.readFileSync(path.join(a.tmp, pilot.OUT), "utf8")); sameVersion.listVersion = FULL.version;
  fs.writeFileSync(path.join(a.tmp, pilot.OUT), pilot.dump(sameVersion));
  assert.throws(() => bridge(a.tmp), /already for list version/);
  for (const x of [a, b]) fs.rmSync(x.tmp, { recursive: true, force: true });
});

test("a single file with no ids, or with no history, is refused: the bridge never guesses (the live file always has both)", () => {
  const { tmp, out } = oldRoot();
  const noIds = Object.assign({}, out); delete noIds.ids;
  fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(noIds));
  assert.throws(() => bridge(tmp), /no ids/);
  const noHd = Object.assign({}, out); delete noHd.hd; delete noHd.lastWeek;
  for (const o of Object.values(noHd.cells)) for (const c of Object.values(o)) { delete c.h; delete c.l; }
  fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(noHd));
  assert.throws(() => bridge(tmp), /no history/);
  assert.ok(!fs.existsSync(path.join(tmp, pilot.INDEX)), "nothing is written");
  assert.deepStrictEqual(Object.keys(cellIds(FULL)).filter(s => pilot.MAIN.includes(s)).sort(), ["aldi", "asda", "sainsburys", "tesco"]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("the builder's check runs straight after the write; if it fails the bridge is undone", () => {
  const { tmp, out } = oldRoot();
  const orig = pilot.check; pilot.check = () => ["forced failure"];
  try { assert.throws(() => bridge(tmp), /failed the builder's check/); } finally { pilot.check = orig; }
  assert.ok(!fs.existsSync(path.join(tmp, pilot.OUT_DIR)), "the aisle files are removed");
  assert.strictEqual(fs.readFileSync(path.join(tmp, pilot.OUT), "utf8"), pilot.dump(out), "the single file is as it was");
  fs.rmSync(tmp, { recursive: true, force: true });
});
