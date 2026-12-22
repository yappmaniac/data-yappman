"use strict";
// The last-week memory in data/basket-pilot.json (hd, h, lastWeek, l): carried by build-basket-pilot.js from the previous published file.
// Invented prices only, built from the committed list's own product ids. No network.   node --test docs/release/basket-history.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const cp = require("child_process");
const pilot = require("./build-basket-pilot.js");
const B = require("../../assets/basket.js");
const ROOT = path.resolve(__dirname, "../..");
// the single file is frozen to the items numbered up to 297 once the aisle files exist (the aisle split): these tests are about that file
const FULL = pilot.loadList(ROOT), list = pilot.legacyList(FULL), LISTJSON = JSON.stringify(list) + "\n";
const cells = [];
for (const it of list.items) for (const [shop, c] of Object.entries(it.cells)) cells.push({ it, shop, c });
const SHOPS = pilot.SHOPS;

const day = n => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);          // day(0) = 1 Dec 2026
// rows for one run on day n; price(x, n) gives pence (or null for no price); skip(x) leaves a product out; nameOf(x) overrides the product name
function rowsFor(n, price, o = {}) {
  const at = `${day(n)}T05:50:00.000Z`;
  return cells.filter(x => !(o.skipShop && o.skipShop === x.shop)).map(x => {
    const p = price(x, n);
    return { retailerProductId: x.c.id, retailer: x.shop, name: o.nameOf ? o.nameOf(x) : x.c.name, price: p === null ? null : p / 100,
      loyaltyPrice: o.member && (x.shop === "tesco" || x.shop === "sainsburys") && p ? (p - 10) / 100 : null, wasPrice: null, promotionText: o.offer && x.it.n % 9 === 0 ? "Offer" : null, inStock: true, scrapedAt: at };
  });
}
const flat = (x, n) => 100 + (x.it.n % 50) * 10;                                         // a steady price
const run = (n, price, previous, o) => pilot.build(ROOT, rowsFor(n, price, o), previous, list);
const cellOf = (out, item, shop) => out.cells[item.n][shop];
const some = cells.find(x => x.shop === "tesco");                                         // one product to look at

test("first run: no previous file, a file for another list version, or a bridge file with no history: no hd, h, l or lastWeek, nothing else changes", () => {
  const a = run(0, flat, null);
  assert.ok(!("hd" in a) && !("lastWeek" in a) && !Object.values(a.cells).some(o => Object.values(o).some(c => "h" in c || "l" in c)));
  const other = Object.assign({}, a, { listVersion: "old" });
  assert.ok(!("hd" in run(1, flat, other)), "another list version carries nothing");
  const b = run(1, flat, a);                                                              // the next day starts the memory: one earlier day
  assert.deepStrictEqual(b.hd, [day(0)]);
  assert.deepStrictEqual(cellOf(b, some.it, "tesco").h, [flat(some, 0)]);
  assert.ok(!("lastWeek" in b), "one day of memory is not a week");
});

test("eight daily runs fill h (newest first, eight long, today's price never inside it); a ninth run keeps eight and drops the oldest; lastWeek and l appear when the price a week ago is higher", () => {
  const price = (x, n) => (x.it.n === some.it.n && x.shop === "tesco" ? 1000 - n * 10 : flat(x, n));        // this one falls 10p a day
  let prev = null, out;
  for (let n = 0; n <= 8; n++) { out = run(n, price, prev); prev = out; }
  assert.strictEqual(out.hd.length, 8);
  assert.deepStrictEqual(out.hd, [7, 6, 5, 4, 3, 2, 1, 0].map(day));
  const c = cellOf(out, some.it, "tesco");
  assert.strictEqual(c.p, 1000 - 80);
  assert.deepStrictEqual(c.h, [7, 6, 5, 4, 3, 2, 1, 0].map(n => 1000 - n * 10));
  assert.ok(!c.h.includes(c.p), "p is not repeated in h");
  assert.strictEqual(out.lastWeek.tesco, `${day(1)}T05:50Z`.replace("05:50", out.asOf.tesco.slice(11, 16)));
  assert.strictEqual(c.l, 1000 - 10, "a week back is day 1: higher than today");
  const steady = cellOf(out, cells.find(x => x.shop === "tesco" && x.it.n !== some.it.n).it, "tesco");
  assert.ok(!("l" in steady), "an unchanged price has no l");
  out = run(9, price, prev);                                                              // pruning: still eight, day 0 is gone
  assert.deepStrictEqual(out.hd, [8, 7, 6, 5, 4, 3, 2, 1].map(day));
  assert.strictEqual(cellOf(out, some.it, "tesco").h.length, 8);
  assert.deepStrictEqual(pilot.check ? [] : [], []);
});

test("a rise is not a drop: l is only set where last week's price is above today's", () => {
  const price = (x, n) => (x.it.n === some.it.n && x.shop === "tesco" ? 500 + n * 10 : flat(x, n));       // rising
  let prev = null, out; for (let n = 0; n <= 8; n++) { out = run(n, price, prev); prev = out; }
  assert.ok(!("l" in cellOf(out, some.it, "tesco")));
  assert.ok("lastWeek" in out, "the slot exists even when nothing fell");
});

test("same-day re-run on the same readTo: replaces today and never appends; the history is untouched and the result is identical", () => {
  let prev = null; for (let n = 0; n <= 4; n++) prev = run(n, flat, prev);
  const again = run(4, flat, prev);
  assert.deepStrictEqual(again, prev);
  assert.strictEqual(pilot.dump(again), pilot.dump(prev));
  const changed = run(4, (x, n) => flat(x, n) + 5, prev);                                 // a corrected read the same day: p changes, h does not
  assert.deepStrictEqual(changed.hd, prev.hd);
  assert.deepStrictEqual(cellOf(changed, some.it, "tesco").h, cellOf(prev, some.it, "tesco").h);
  assert.strictEqual(cellOf(changed, some.it, "tesco").p, flat(some, 4) + 5);
  assert.throws(() => run(3, flat, prev), /older than the current file/, "an older read never replaces a newer file");
});

test("a missed day is an all-gap slot (0); a week back that falls on the gap uses 6 or 8 days back, never older", () => {
  let prev = null; for (const n of [0, 1, 2, 3, 5, 6, 7, 8]) prev = run(n, (x, d) => flat(x, d) + d, prev);   // day 4 has no read; the price moves with the day
  assert.deepStrictEqual(prev.hd, [7, 6, 5, 4, 3, 2, 1, 0].map(day));
  assert.strictEqual(cellOf(prev, some.it, "tesco").h[3], 0, "day 4 is a gap");
  assert.strictEqual(cellOf(prev, some.it, "tesco").h[0], flat(some, 7) + 7);
  // today is day 11, no reads on 9 or 10 either: week back = day 4 (gap everywhere), so 6 days back (day 5) is used
  const out = run(11, (x, d) => flat(x, d) - 50, prev);
  assert.deepStrictEqual(out.hd, [10, 9, 8, 7, 6, 5, 4, 3].map(day));
  assert.strictEqual(out.lastWeek.tesco.slice(0, 10), day(5));
  assert.strictEqual(cellOf(out, some.it, "tesco").l, flat(some, 5) + 5);
  // no slot with a price at 6, 7 or 8 days back: no lastWeek and no l at all
  const far = run(30, (x, d) => flat(x, d) - 50, prev);
  assert.ok(!("lastWeek" in far) && !Object.values(far.cells).some(o => Object.values(o).some(c => "l" in c)));
  assert.ok(far.hd.length === 8 && far.hd.every(d => d >= day(22)), "gap days fill the memory, nothing is invented");
});

test("a shop with no read today: its cells are not read; the day is a 0 in the next run; it has no lastWeek that day", () => {
  let prev = null; for (let n = 0; n <= 8; n++) prev = run(n, flat, prev);
  const gone = run(9, (x, n) => flat(x, n) - 30, prev, { skipShop: "aldi" });
  assert.ok(Object.values(gone.cells).every(o => !o.aldi || o.aldi.s === "x"));
  assert.ok(!("aldi" in gone.lastWeek) && "tesco" in gone.lastWeek);
  const back = run(10, (x, n) => flat(x, n) - 30, gone);
  const a = cells.find(x => x.shop === "aldi");
  assert.strictEqual(cellOf(back, a.it, "aldi").h[0], 0, "the day Aldi was not read is a gap");
  assert.strictEqual(cellOf(back, a.it, "aldi").h[1], flat(a, 8), "the day before it is still there");
});

test("held, unpriced and re-matched cells carry no false history: held drops h and l; no price keeps the earlier days with a 0 for today", () => {
  let prev = null; for (let n = 0; n <= 8; n++) prev = run(n, flat, prev);
  const renamed = run(9, (x, n) => flat(x, n) - 50, prev, { nameOf: x => (x === some ? "A completely different product" : x.c.name) });
  const h = cellOf(renamed, some.it, "tesco");
  assert.strictEqual(h.s, "h"); assert.ok(!("h" in h) && !("l" in h));
  const next = run(10, flat, renamed);
  assert.ok(!("h" in cellOf(next, some.it, "tesco")) || cellOf(next, some.it, "tesco").h[0] === 0, "a held day is a gap");
  const unpriced = run(9, (x, n) => (x === some ? null : flat(x, n)), prev);
  const u = cellOf(unpriced, some.it, "tesco");
  assert.strictEqual(u.s, "n"); assert.ok(!("l" in u)); assert.strictEqual(u.h.length, 8);
  assert.strictEqual(cellOf(run(10, flat, unpriced), some.it, "tesco").h[0], 0);
  const v2 = run(9, flat, Object.assign({}, prev, { listVersion: "an older list" }));       // a new list version: every cell starts again
  assert.ok(!("hd" in v2) && !("lastWeek" in v2) && !Object.values(v2.cells).some(o => Object.values(o).some(c => "h" in c || "l" in c)));
});

test("new cells (the 188 Task B URLs) start with no history and the rest keep theirs", () => {
  let prev = null; for (let n = 0; n <= 8; n++) prev = run(n, flat, prev);
  const bridge = JSON.parse(JSON.stringify(prev));
  const fresh = cells.filter(x => x.it.n >= 155);                                          // pretend tranche 2's cells were not in the previous file
  for (const x of fresh) { bridge.cells[x.it.n][x.shop] = { s: "x" }; }
  const out = run(9, flat, bridge);
  const newCell = cellOf(out, fresh[0].it, fresh[0].shop);
  assert.ok(!newCell.h || newCell.h.slice(1).every(v => v === 0), "no history for a cell that was not read yesterday");
  assert.ok(cellOf(out, cells[0].it, cells[0].shop).h.length === 8);
});

test("determinism: the same rows and previous file give the same bytes", () => {
  let prev = null; for (let n = 0; n <= 5; n++) prev = run(n, (x, d) => flat(x, d) + (d % 3), prev);
  assert.strictEqual(pilot.dump(run(6, flat, prev)), pilot.dump(run(6, flat, JSON.parse(JSON.stringify(prev)))));
});

const sizeOf = (price, o) => {
  let prev = null, out; for (let n = 0; n <= 9; n++) { out = run(n, price, prev, o); prev = out; }
  const text = pilot.dump(out);
  return { out, bytes: Buffer.byteLength(text), gz: zlib.gzipSync(text).length, n: Object.values(out.cells).reduce((k, c) => k + Object.keys(c).length, 0),
    l: Object.values(out.cells).reduce((k, c) => k + Object.values(c).filter(x => "l" in x).length, 0) };
};

test("SIZE: a full eight-day file at every cell (895 cells) stays under the 78,000 check with real-shaped prices, and under the collector's 80,000 limit even if every price is four digits and moves every day", () => {
  // real-shaped: today's real shelf prices (the shipped file) with a small move most days; a cell the shipped file has not read gets a typical price
  const shipped = JSON.parse(fs.readFileSync(path.join(ROOT, "data/basket-pilot.json"), "utf8"));
  const real = x => { const c = shipped.cells[x.it.n] && shipped.cells[x.it.n][x.shop]; return c && c.p ? c.p : 100 + (x.it.n * 29) % 500; };
  const realistic = sizeOf((x, n) => real(x) + ((x.it.n * 7 + n * 3) % 5 === 0 ? 10 : 0), { member: true, offer: true });
  console.log(`# size (real-shaped prices): ${realistic.n} cells x ${realistic.out.hd.length} days: ${realistic.bytes} bytes, ${realistic.gz} gzip, ${realistic.l} cells with l`);
  assert.strictEqual(realistic.out.hd.length, 8);
  assert.strictEqual(realistic.n, 895);
  assert.ok(realistic.bytes < pilot.MAX_BYTES, `${realistic.bytes} bytes`);
  // worst case: four-digit prices that move every day, every cell offered, members at two shops
  const worst = sizeOf((x, n) => 1500 + ((x.it.n * 37 + n * 113) % 7000), { member: true, offer: true });
  console.log(`# size (worst case, all four-digit prices moving daily): ${worst.n} cells x ${worst.out.hd.length} days: ${worst.bytes} bytes, ${worst.gz} gzip, ${worst.l} cells with l; at 900 cells about ${Math.round(worst.bytes / worst.n * 900)}`);
  assert.ok(worst.bytes / worst.n * 900 < 80000, "even 900 cells at the worst case stay under the collector's 80,000");
  assert.ok(worst.bytes < pilot.MAX_BYTES, "the worst case is under the builder's own check, so a worst-case day is never refused"); assert.ok(worst.bytes < 79000, "the worst case keeps 1,000 bytes under the collector's 80,000");
  assert.ok(Buffer.byteLength(fs.readFileSync(path.join(ROOT, "data/basket-pilot.json"), "utf8")) < realistic.bytes, "today's file (no history) is much smaller");
});

test("check(): accepts a built file and rejects every malformed memory field", () => {
  let prev = null, out; for (let n = 0; n <= 8; n++) { out = run(n, (x, d) => (x === some ? 900 - d * 10 : flat(x, d)), prev); prev = out; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bk-hist-"));
  fs.mkdirSync(path.join(tmp, "data"));
  fs.writeFileSync(path.join(tmp, pilot.LIST), LISTJSON);
  const bad = f => { const d = JSON.parse(JSON.stringify(out)); f(d); fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(d)); return pilot.check(tmp).join("\n"); };
  assert.strictEqual(bad(() => {}), "");
  const c = d => d.cells[some.it.n].tesco;
  assert.match(bad(d => { c(d).h = c(d).h.slice(1); }), /not aligned to hd/);
  assert.match(bad(d => { c(d).h[0] = 1.5; }), /not aligned to hd/);
  assert.match(bad(d => { c(d).h = [0, 0, 0, 0, 0, 0, 0, 0]; }), /not aligned to hd/);
  assert.match(bad(d => { c(d).l = c(d).p; }), /not above today's price/);
  assert.match(bad(d => { c(d).l = c(d).l + 1; }), /not the one in its history/);
  assert.match(bad(d => { c(d).s = "h"; delete c(d).p; delete c(d).l; }), /held but carries history/);
  assert.match(bad(d => { const k = cells.find(x => x.it.n !== some.it.n && x.shop === "tesco"); d.cells[k.it.n].tesco.l = 99999; }), /last-week price/);
  assert.match(bad(d => { delete d.hd; }), /not aligned to hd|lastWeek without hd/);
  assert.match(bad(d => { d.hd = d.hd.slice().reverse(); }), /hd must be/);
  assert.match(bad(d => { d.hd[0] = d.readTo.slice(0, 10); }), /hd must be/);
  assert.match(bad(d => { d.lastWeek.tesco = d.lastWeek.tesco.replace(/^\d{4}-\d{2}-\d{2}/, day(7)); }), /bad lastWeek/);
  assert.match(bad(d => { d.lastWeek.nope = d.lastWeek.tesco; }), /bad lastWeek/);
  assert.match(bad(d => { d.hd = d.hd.concat([day(-1), day(-2)]); }), /hd must be/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("the collector's constraints: only the designed fields, schema 1, one file written, canonical layout, the page still reads it and ignores the history", () => {
  let prev = null, out; for (let n = 0; n <= 8; n++) { out = run(n, (x, d) => (x === some ? 900 - d * 10 : flat(x, d)), prev, { member: true, offer: true }); prev = out; }
  assert.strictEqual(out.schema, 1);
  const top = new Set(["schema", "listVersion", "readFrom", "readTo", "rowsRead", "ignoredOlder", "asOf", "ids", "hd", "lastWeek", "cells"]);
  assert.ok(Object.keys(out).every(k => top.has(k)), Object.keys(out).join());
  const cell = new Set(["s", "p", "m", "o", "f", "l", "h"]);
  assert.ok(Object.values(out.cells).every(o => Object.values(o).every(c => Object.keys(c).every(k => cell.has(k)))));
  assert.ok(Object.values(out.cells).every(o => Object.values(o).every(c => c.m === undefined || c.m < c.p)), "member prices never enter h or l");
  assert.ok(JSON.stringify(out).length < 80000);
  // the CLI: one file changes (data/basket-pilot.json), no temp file is left, the second run on the same rows changes nothing
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bk-cli-"));
  fs.mkdirSync(path.join(tmp, "data")); fs.mkdirSync(path.join(tmp, "docs/release"), { recursive: true });
  for (const f of ["docs/release/build-basket-pilot.js", "docs/release/basket-subgroups.js", "docs/release/basket-subgroups.json"]) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, pilot.LIST), LISTJSON);
  fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(prev));
  const rows = path.join(tmp, "rows.json"); fs.writeFileSync(rows, JSON.stringify(rowsFor(9, flat)));
  const before = fs.readdirSync(path.join(tmp, "data")).sort();
  const sh = () => cp.spawnSync(process.execPath, ["docs/release/build-basket-pilot.js", "--run", rows, "--root", tmp], { cwd: tmp, encoding: "utf8" });
  assert.strictEqual(sh().status, 0);
  const one = fs.readFileSync(path.join(tmp, pilot.OUT), "utf8");
  assert.deepStrictEqual(fs.readdirSync(path.join(tmp, "data")).sort(), before, "no new file in data/");
  assert.strictEqual(sh().status, 0);
  assert.strictEqual(fs.readFileSync(path.join(tmp, pilot.OUT), "utf8"), one, "a second run on the same read changes nothing");
  assert.deepStrictEqual(pilot.check(tmp), []);
  fs.rmSync(tmp, { recursive: true, force: true });
  // the page's own logic reads the file and gives the same totals with and without the memory
  const strip = JSON.parse(JSON.stringify(out)); delete strip.hd; delete strip.lastWeek;
  for (const o of Object.values(strip.cells)) for (const c of Object.values(o)) { delete c.h; delete c.l; }
  const picks = { [some.it.n]: 1, [cells[0].it.n]: 2, [cells[5].it.n]: 1 };
  const now = Date.parse(out.readTo) + 3600e3, o = { schemes: {}, includeDiff: false };
  const a = B.compute(list, out, picks, o, now), b = B.compute(list, strip, picks, o, now);
  assert.deepStrictEqual(a, b);
});

// ---- the same item number pointing at another product (same listVersion): that cell's history is dropped, nothing else ---------------------------------------
// The builder reads the list from a root, so a second root with one cell's product id changed stands for "the list changed without a version bump".
function rootWithIdChanged(x, newId) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bk-id-"));
  for (const f of ["data", "docs/release"]) fs.mkdirSync(path.join(tmp, f), { recursive: true });
  for (const f of ["docs/release/build-basket-pilot.js", "docs/release/basket-subgroups.js", "docs/release/basket-subgroups.json"]) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
  const l = JSON.parse(LISTJSON);
  l.items.find(i => i.n === x.it.n).cells[x.shop].id = newId;
  fs.writeFileSync(path.join(tmp, pilot.LIST), JSON.stringify(l) + "\n");
  return tmp;
}

test("ids: written on every build; three characters per item number per shop; a first run records them and check() recomputes them from the list", () => {
  const a = run(0, flat, null);
  assert.ok(a.ids && Object.keys(a.ids).every(s => SHOPS.includes(s)));
  const top = Math.max(...list.items.map(i => i.n));
  for (const s of Object.keys(a.ids)) assert.strictEqual(a.ids[s].length, 3 * (top + 1));
  assert.strictEqual(run(0, flat, null).ids.tesco, a.ids.tesco, "deterministic");
  assert.ok(a.ids.tesco.slice(3 * some.it.n, 3 * some.it.n + 3) !== "---");
});

test("the same item number with another product id at one shop (same listVersion): that cell's history and l are dropped; other cells and shops keep theirs", () => {
  const price = (x, n) => (x.it.n === some.it.n && x.shop === "tesco" ? 1000 - n * 10 : flat(x, n));
  let prev = null; for (let n = 0; n <= 8; n++) prev = run(n, price, prev);
  assert.ok(cellOf(prev, some.it, "tesco").h.length === 8);
  const other = cells.find(x => x.it.n === some.it.n && x.shop !== "tesco");              // the same item at another shop
  const tmp = rootWithIdChanged(some, "999999999");
  const rows = rowsFor(9, price).map(r => (r.retailer === "tesco" && r.retailerProductId === some.c.id ? Object.assign({}, r, { retailerProductId: "999999999" }) : r));
  const out = pilot.build(tmp, rows, prev);
  const c = cellOf(out, some.it, "tesco");
  assert.ok(c.p && !("l" in c), "a new product has no last week");
  assert.ok(!c.h || c.h.every(v => v === 0), "nothing carried at all");
  assert.strictEqual(cellOf(out, other.it, other.shop).h.length, 8, "the same item at another shop keeps its history");
  const third = cells.find(x => x.shop === "tesco" && x.it.n !== some.it.n);
  assert.strictEqual(cellOf(out, third.it, "tesco").h.length, 8, "another item at the same shop keeps its history");
  assert.strictEqual(cellOf(out, third.it, "tesco").h[0], flat(third, 8));
  // same re-run on the same day also drops it
  const rerun = pilot.build(tmp, rowsFor(8, price).map(r => (r.retailer === "tesco" && r.retailerProductId === some.c.id ? Object.assign({}, r, { retailerProductId: "999999999" }) : r)), prev);
  assert.ok(!cellOf(rerun, some.it, "tesco").h);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("the same product id keeps its history; a listVersion change still starts everything again; a previous file with history but no ids is not trusted; one with no history and no ids is carried for its one price", () => {
  let prev = null; for (let n = 0; n <= 8; n++) prev = run(n, flat, prev);
  const same = run(9, flat, prev);
  assert.strictEqual(cellOf(same, some.it, "tesco").h.length, 8);
  assert.ok(!("hd" in run(9, flat, Object.assign({}, prev, { listVersion: "older" }))));
  const noIds = JSON.parse(JSON.stringify(prev)); delete noIds.ids;
  const dropped = run(9, flat, noIds);
  assert.ok(!Object.values(dropped.cells).some(o => Object.values(o).some(c => c.l !== undefined)) && !("lastWeek" in dropped), "history without ids is not trusted");
  assert.ok(!cellOf(dropped, some.it, "tesco").h || cellOf(dropped, some.it, "tesco").h.every(v => v === 0), "nothing carried for a cell whose previous file cannot say which product it was");
  const bridge = run(0, flat, null); delete bridge.ids;                                    // a bridge file: prices, no history, no ids
  const next = run(1, flat, bridge);
  assert.deepStrictEqual(cellOf(next, some.it, "tesco").h, [flat(some, 0)], "its one earlier price is carried");
});

test("check() validates ids: wrong, extra or missing ids are rejected, history without ids is rejected", () => {
  let prev = null, out; for (let n = 0; n <= 8; n++) { out = run(n, flat, prev); prev = out; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bk-ids-"));
  fs.mkdirSync(path.join(tmp, "data")); fs.writeFileSync(path.join(tmp, pilot.LIST), LISTJSON);
  const bad = f => { const d = JSON.parse(JSON.stringify(out)); f(d); fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(d)); return pilot.check(tmp).join("\n"); };
  assert.strictEqual(bad(() => {}), "");
  assert.match(bad(d => { d.ids.tesco = "abc" + d.ids.tesco.slice(3); }), /ids do not match/);
  assert.match(bad(d => { d.ids.nope = d.ids.tesco; }), /ids do not match/);
  assert.match(bad(d => { delete d.ids.aldi; }), /ids do not match/);
  assert.match(bad(d => { delete d.ids; }), /history without ids/);
  const first = run(0, flat, null);                                                       // no history: ids optional (the shipped bridge has none) but must be right if present
  fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(first)); assert.deepStrictEqual(pilot.check(tmp), []);
  delete first.ids; fs.writeFileSync(path.join(tmp, pilot.OUT), pilot.dump(first)); assert.deepStrictEqual(pilot.check(tmp), []);
  fs.rmSync(tmp, { recursive: true, force: true });
});
