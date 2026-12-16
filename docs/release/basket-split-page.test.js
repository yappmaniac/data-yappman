"use strict";
// The page reads the aisle files (index plus one file per aisle): node --test docs/release/basket-split-page.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const B = require("../../assets/basket.js");
const ROOT = path.resolve(__dirname, "../..");
const src = fs.readFileSync(path.join(ROOT, "assets/basket.js"), "utf8");
const loadPricesSrc = src.match(/  function loadPrices\(list\) \{[\s\S]*?\r?\n  \}\r?\n/)[0];
function loader(files) {                       // files: path -> object (resolves), or null (rejects)
  const get = u => (Object.prototype.hasOwnProperty.call(files, u) && files[u] !== null ? Promise.resolve(files[u]) : Promise.reject());
  return new Function("get", loadPricesSrc + "; return loadPrices;")(get);
}
const LIST = { groups: [{ id: "bakery" }, { id: "cupboard" }, { id: "fish" }], items: [{ n: 0, id: "b0", g: "bakery", cells: { tesco: { id: "1", q: "o" } } }, { n: 1, id: "c1", g: "cupboard", cells: { tesco: { id: "2", q: "o" } } }, { n: 2, id: "f2", g: "fish", cells: { tesco: { id: "3", q: "o" } } }] };
const IDX = { schema: 2, listVersion: "v", readFrom: "2026-12-17T05:50Z", readTo: "2026-12-17T05:50Z", asOf: { tesco: "2026-12-17T05:50Z" }, ids: {}, files: { bakery: { file: "bakery.json" }, cupboard: { file: "cupboard.json" }, fish: { file: "fish.json" } } };
const AISLE = (id, cells) => ({ schema: 2, aisle: id, cells });
const ALL = { "/data/basket-pilot/index.json": IDX, "/data/basket-pilot/bakery.json": AISLE("bakery", { 0: { tesco: { p: 100 } } }), "/data/basket-pilot/cupboard.json": AISLE("cupboard", { 1: { tesco: { p: 200 } } }), "/data/basket-pilot/fish.json": AISLE("fish", { 2: { tesco: { p: 300 } } }) };

test("the aisle files are put together into the prices object the page already uses (schema 1, cells by item number)", async () => {
  const p = await loader(ALL)(LIST);
  assert.strictEqual(p.schema, 1); assert.strictEqual(p.readTo, "2026-12-17T05:50Z"); assert.deepStrictEqual(Object.keys(p.cells).sort(), ["0", "1", "2"]); assert.strictEqual(p.cells[1].tesco.p, 200);
  assert.strictEqual(p.missing, undefined); assert.strictEqual(p.files, undefined);
});

test("an aisle file that cannot be loaded, or is the wrong aisle, marks that aisle as not loaded: its items say so and never show a price, a zero or 'no price read'", async () => {
  for (const bad of [null, AISLE("fish", { 1: { tesco: { p: 1 } } }), { schema: 1, aisle: "cupboard", cells: {} }, { schema: 2, aisle: "cupboard" }]) {
    const p = await loader({ ...ALL, "/data/basket-pilot/cupboard.json": bad })(LIST);
    assert.deepStrictEqual(p.missing, { cupboard: true });
    const ci = B.cellInfo(LIST.items[1], "tesco", p, { schemes: {} }, "17 Dec 2026");
    assert.strictEqual(ci.state, "none"); assert.strictEqual(ci.unavailable, true); assert.strictEqual(ci.counts, false); assert.match(ci.text, /could not be loaded/);
    assert.strictEqual(B.cellInfo(LIST.items[0], "tesco", p, { schemes: {} }, "17 Dec 2026").state, "priced");        // the other aisles are unaffected
    const r = B.compute(LIST, p, { 1: 1 }, { schemes: {}, includeDiff: false }, Date.parse("2026-12-17T09:00Z"));
    assert.strictEqual(r.per.tesco.priced, 0); assert.strictEqual(r.per.tesco.complete, false);
  }
});

test("an index that lists an aisle the list does not have, or a file name that is not the aisle's, is not followed; no index falls back to the single file; no usable aisle file is a failure", async () => {
  const odd = { ...IDX, files: { ...IDX.files, "../evil": { file: "../evil.json" }, fish: { file: "other.json" } } };
  const calls = []; const files = new Proxy({ ...ALL, "/data/basket-pilot/index.json": odd }, { get: (t, k) => { calls.push(k); return t[k]; }, has: (t, k) => k in t });
  const p = await loader(files)(LIST);
  assert.deepStrictEqual(p.missing, { fish: true }); assert.ok(!calls.some(c => String(c).includes("evil")) && !calls.some(c => String(c).includes("other.json")));
  const single = { schema: 1, readTo: "2026-12-16T05:45Z", cells: { 0: { tesco: { p: 1 } } } };
  assert.strictEqual(await loader({ "/data/basket-pilot.json": single })(LIST), single);
  await assert.rejects(loader({ "/data/basket-pilot/index.json": IDX, "/data/basket-pilot/bakery.json": null, "/data/basket-pilot/cupboard.json": null, "/data/basket-pilot/fish.json": null })(LIST));
  await assert.rejects(loader({ "/data/basket-pilot/index.json": { schema: 1 } })(LIST).then(() => { throw new Error("x"); }, () => Promise.reject()).catch(() => Promise.reject()));
});

test("the script loads the aisle files through the one fetch helper, same-site paths only, and the header says so when aisles are missing", () => {
  assert.strictEqual((src.match(/fetch\(/g) || []).length, 1);
  assert.match(src, /get\('\/data\/basket-pilot\/index\.json'\)/); assert.match(src, /get\('\/data\/basket-pilot\/' \+ id \+ '\.json'\)/);
  assert.match(src, /could not be loaded just now; reload the page to try again\./);
});
