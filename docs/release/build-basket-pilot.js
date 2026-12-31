#!/usr/bin/env node
"use strict";
// Builds data/basket-pilot.json (the daily prices for the basket page) from one capped read of the pilot dataset.
//
//   node docs/release/build-basket-pilot.js --run ROWS.json [--root DIR]    write data/basket-pilot.json (never replaces newer data with older)
//   node docs/release/build-basket-pilot.js --check [--root DIR]            fail unless the committed file is well formed and matches the list
//   node docs/release/build-basket-pilot.js --migrate [--root DIR]          cut the aisle files (data/basket-pilot/) from the single file already published
//
// ROWS.json: the array the daily read returns (limit CAP, now 2200; fields retailerProductId, retailer, name, price, loyaltyPrice, wasPrice,
// promotionText, inStock, scrapedAt). The pinned items and products are in data/basket-pilot-list.json (changed only by a person).
// Fails closed (writes nothing) if: the read is over the cap, a row is malformed, a price is outside 0 to 1000, the rows span more than
// one UTC day or 3 hours, more than 5% of rows are not in the list, or fewer than 3 of the 4 main shops have any row.
// All of that is judged on the four MAIN shops alone. An OPTIONAL shop (Morrisons) can only be left out: a bad, late or missing read of it never refuses the
// file, its cells then say "x" (not read) and it has no read time. See optionalRows.
// A cell with no row, or a row for a product whose name no longer matches the pinned one, is NOT guessed: it gets a status
// (x: not read, h: held while the match is checked, n: no price shown). No network, no clock.
const fs = require("fs");
const path = require("path");

const LIST = "data/basket-pilot-list.json";
const OUT = "data/basket-pilot.json";
// The aisle split (tranche 4 design): data/basket-pilot/index.json (read times, asOf, ids, history dates, last-week times and, per aisle, its file, cell count and
// sha256) and data/basket-pilot/<aisle>.json (that aisle's cells). The old single file is still written alongside, frozen to the items numbered up to LEGACY_MAX_N
// (the 297 live items), until every reader of it has moved; it is then dropped in its own commit.
const OUT_DIR = "data/basket-pilot", INDEX = OUT_DIR + "/index.json";
const LEGACY_MAX_N = 297;
const MAX_FILE = 56000, MAX_INDEX = 16000, MAX_SET = 160000;
// The cap on one read. It must equal the collector's own read cap (reviewed with it): the tranche 4 list is 543 items and 1,610 cells, and a read also holds the tail of the day before, so 2,200.
const CAP = 2200;
const SHOPS = ["aldi", "asda", "morrisons", "sainsburys", "tesco"];
const OPTIONAL = new Set(["morrisons"]), MAIN = SHOPS.filter(s => !OPTIONAL.has(s));
const NO_EAN = new Set(["aldi", "morrisons"]);                       // these shops show no barcode, so a cell of theirs can never carry one
const MEMBER_SHOPS = new Set(["sainsburys", "tesco"]);
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const readJson = (root, f) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), "utf8")); } catch (e) { throw new Error(`${f}: cannot be read as JSON (${e.code || e.message})`); } };
const pence = v => Math.round(v * 100);
// A barcode kept on a pinned product is an audit field for the person matching: 13 digits with a valid GS1 check digit. Never at Aldi or Morrisons.
const gtin13 = v => {
  if (typeof v !== "string" || !/^\d{13}$/.test(v)) return false;
  let t = 0; for (let i = 0; i < 12; i++) t += Number(v[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (t % 10)) % 10 === Number(v[12]);
};

function loadList(root) {
  const l = readJson(root, LIST);
  if (l.schema !== 1 || !Array.isArray(l.items) || !l.items.length) throw new Error(`${LIST}: not the expected shape`);
  const ns = new Set();
  for (const it of l.items) {
    if (!Number.isInteger(it.n) || ns.has(it.n)) throw new Error(`${LIST}: item numbers must be unique integers (${it.id})`);
    ns.add(it.n);
    for (const [shop, c] of Object.entries(it.cells)) if (!SHOPS.includes(shop) || !c.id || !c.name || !/^[soduv]$/.test(c.q)) throw new Error(`${LIST}: bad cell ${it.id}/${shop}`);
    for (const [shop, c] of Object.entries(it.cells)) if (c.ean !== undefined && (NO_EAN.has(shop) || !Array.isArray(c.ean) || !c.ean.length || new Set(c.ean).size !== c.ean.length || !c.ean.every(gtin13))) throw new Error(`${LIST}: bad ean ${it.id}/${shop}`);
  }
  // an aisle id becomes a file name under data/basket-pilot/: plain lower-case words only (never a path), and every item names a known aisle
  if (!Array.isArray(l.groups) || !l.groups.length) throw new Error(`${LIST}: no aisles`);
  for (const g of l.groups) if (!g || typeof g.id !== "string" || !AISLE_ID.test(g.id) || g.id === RESERVED_AISLE) throw new Error(`${LIST}: bad aisle id ${JSON.stringify(g && g.id)}`);
  if (new Set(l.groups.map(g => g.id)).size !== l.groups.length) throw new Error(`${LIST}: an aisle id repeats`);
  for (const it of l.items) if (!l.groups.some(g => g.id === it.g)) throw new Error(`${LIST}: ${it.id} is in an unknown aisle`);
  const subBad = require("./basket-subgroups.js").validate(l);          // sub-aisles are display only: one known sub-aisle per item in a split group, none elsewhere, none over 30
  if (subBad.length) throw new Error(`${LIST}: ${subBad.join("; ")}`);
  return l;
}

// ---- last-week memory (design basket-stage31-last-week, 16 Dec 2026) -----------------------------------------------------------------------
// The dataset read holds only the newest run, so a rolling memory of the earlier days' REGULAR prices is carried in this one file (schema stays 1; the
// page ignores the fields until its flag is on). Top level  hd: UTC dates of the earlier days kept, newest first, one entry per calendar day (a day with
// no read is still listed and is all gaps), at most HIST_DAYS. Per cell  h: that day's regular price in pence aligned to hd (0 = no price that day),
// left out when every entry is 0. Today's price is never in h (it is p). Derived each run for the page: top level lastWeek {shop: read time} and per
// cell l (pence), only where the price a week ago is higher than today's p. Member prices never enter h or l.
const HIST_DAYS = 8, MAX_BYTES = 78000, DAY = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
const dayMs = d => Date.parse(d + "T00:00:00Z");
const dayStr = ms => new Date(ms).toISOString().slice(0, 10);
const validHd = hd => Array.isArray(hd) && hd.length >= 1 && hd.length <= HIST_DAYS && hd.every(d => DATE_RE.test(d) && dayStr(dayMs(d)) === d) && hd.every((d, i) => i === 0 || dayMs(hd[i - 1]) - dayMs(d) === DAY);
const WEEK_SLOTS = [7, 6, 8];                                    // days back, in the order tried: exactly a week, else a day nearer, else a day further; never older

// Product identity for the memory: top-level ids {shop: string}, three base-36 characters per item number (position 3n), "---" where the item has no cell at that
// shop. Each is a short hash of shop and the list cell's product id, so a published file records which product every cell was, and the next run can tell that an
// item number now points at another product (same list version) and drop that cell's history. Always written; check() recomputes it from the list.
const crypto = require("crypto");
function idHash(shop, id) { return (parseInt(crypto.createHash("sha1").update(`${shop}|${id}`).digest("hex").slice(0, 8), 16) % 46656).toString(36).padStart(3, "0"); }
function cellIds(list) {
  const top = Math.max(...list.items.map(i => i.n)), ids = {};
  for (const s of SHOPS) {
    const a = new Array(top + 1).fill("---");
    for (const it of list.items) if (it.cells[s]) a[it.n] = idHash(s, it.cells[s].id);
    if (a.some(x => x !== "---")) ids[s] = a.join("");
  }
  return ids;
}

// history for today's cells from the previous published file: returns { hd, hOf(item n, shop) -> array } or null when there is none to carry
function carryHistory(list, previous, toDay) {
  if (!previous || previous.listVersion !== list.version || !/^\d{4}-\d{2}-\d{2}T/.test(previous.readTo || "")) return null;   // another list: no history (a new pin has no last week)
  const prevDay = previous.readTo.slice(0, 10), pHd = validHd(previous.hd) ? previous.hd : [];
  const now = cellIds(list), pIds = previous.ids && typeof previous.ids === "object" ? previous.ids : null;
  // the previous cell is the same product as today's pin: its recorded id equals today's. No ids in the previous file: only a file with no history (a bridge or
  // an older build) is carried, for its one earlier price; a file that has history but cannot say which products it was for is not trusted (fails closed).
  const same = (n, s) => { const w = now[s] && now[s].slice(3 * n, 3 * n + 3); if (!pIds) return !pHd.length; return !!w && w !== "---" && typeof pIds[s] === "string" && pIds[s].slice(3 * n, 3 * n + 3) === w; };
  const pcell = (n, s) => (same(n, s) && previous.cells && previous.cells[n] && previous.cells[n][s]) || null;
  const padded = c => { const h = c && Array.isArray(c.h) && c.h.length === pHd.length ? c.h : new Array(pHd.length).fill(0); return h; };
  if (prevDay === toDay) return pHd.length ? { hd: pHd, hOf: (n, s) => padded(pcell(n, s)) } : null;   // a re-run on the same day replaces today, never appends
  const gaps = [];                                                // calendar days between the previous read and today have no read: all-gap slots
  for (let d = dayMs(toDay) - DAY; d > dayMs(prevDay); d -= DAY) gaps.push(dayStr(d));
  const hd = gaps.concat([prevDay], pHd).slice(0, HIST_DAYS);
  return { hd, hOf: (n, s) => { const c = pcell(n, s), prevP = c && c.s === undefined && Number.isInteger(c.p) ? c.p : 0; return new Array(gaps.length).fill(0).concat([prevP], padded(c)).slice(0, HIST_DAYS); } };
}

// The rows of the optional shops that may be used beside this run of the main shops. A shop is left out whole (no row of it is used) when any of its rows of that
// UTC day is malformed; rows of another day, or more than 3 hours from the main shops' newest row, are never used, and a product that is not on the list is passed over.
// Returns { rows, unused }: unused is the number of rows set aside.
const OK_NUM = v => v === null || v === undefined || (typeof v === "number" && v > 0 && v < 1000);
function optionalRows(list, rows, newest) {
  const out = [], day = new Date(newest).toISOString().slice(0, 10);
  for (const s of OPTIONAL) {
    const ids = new Set(list.items.filter(it => it.cells[s]).map(it => String(it.cells[s].id)));
    if (!ids.size) continue;                                           // not on the list (yet, or any more): its rows mean nothing here
    const today = rows.filter(r => r.retailer === s && !(isFinite(Date.parse(r.scrapedAt)) && dayStr(Date.parse(r.scrapedAt)) !== day));
    if (today.some(r => !r.retailerProductId || !/^\d{4}-\d{2}-\d{2}T/.test(String(r.scrapedAt)) || !isFinite(Date.parse(r.scrapedAt)) || ![r.price, r.loyaltyPrice, r.wasPrice].every(OK_NUM))) continue;
    out.push(...today.filter(r => ids.has(String(r.retailerProductId)) && Math.abs(Date.parse(r.scrapedAt) - newest) <= 3 * 3600 * 1000));
  }
  return { rows: out, unused: rows.length - out.length };
}

function build(root, rows, previous, listOverride) {
  const list = listOverride || loadList(root);
  if (!Array.isArray(rows)) throw new Error("the read is not a list");
  if (rows.length === 0) throw new Error("the read is empty");
  if (rows.length > CAP) throw new Error(`the read has ${rows.length} rows, over the cap of ${CAP}`);
  // A capped read of the newest rows can also hold the tail of the day before (the run writes fewer rows than the cap): keep only the
  // newest run, meaning rows read within 3 hours of the newest row. Every row must still have a valid time.
  // The run is that of the main shops: an optional shop's row never moves it.
  const isOptional = r => !!r && typeof r === "object" && OPTIONAL.has(r.retailer), set = rows.filter(isOptional);
  rows = rows.filter(r => !isOptional(r));
  if (!rows.length) throw new Error("the read has no row of the main shops");
  const times = rows.map(r => (r && typeof r === "object" ? Date.parse(r.scrapedAt) : NaN));
  if (times.some(t => !isFinite(t))) throw new Error("a row has no valid scrapedAt");
  const newest = Math.max(...times);
  // An optional shop read on a later day than the main shops: their own read of that day has not landed, and the window may have cut the day before. Nothing is built.
  if (set.some(r => isFinite(Date.parse(r.scrapedAt)) && dayStr(Date.parse(r.scrapedAt)) > dayStr(newest))) throw new Error("the main shops have no read yet for the newest day in the dataset");
  let ignoredOlder = rows.filter((r, i) => newest - times[i] > 3 * 3600 * 1000).length;
  rows = rows.filter((r, i) => newest - times[i] <= 3 * 3600 * 1000);
  const want = new Map();                                        // shop|id -> {item, shop, cell}
  for (const it of list.items) for (const [shop, c] of Object.entries(it.cells)) want.set(`${shop}|${c.id}`, { item: it, shop, cell: c });
  const got = new Map();
  let unknown = 0, from = null, to = null;
  const shopNewest = {};                                         // newest read time per shop, for the page's per-shop "prices read" label
  for (const r of rows) {
    if (!r || typeof r !== "object" || !MAIN.includes(r.retailer) || !r.retailerProductId) throw new Error("a row has no valid retailer or product id");
    const t = Date.parse(r.scrapedAt);
    if (!isFinite(t) || !/^\d{4}-\d{2}-\d{2}T/.test(String(r.scrapedAt))) throw new Error("a row has no valid scrapedAt");
    if (r.price !== null && r.price !== undefined && !(typeof r.price === "number" && r.price > 0 && r.price < 1000)) throw new Error(`a price is outside 0 to 1000 (${r.retailerProductId})`);
    for (const k of ["loyaltyPrice", "wasPrice"]) if (r[k] !== null && r[k] !== undefined && !(typeof r[k] === "number" && r[k] > 0 && r[k] < 1000)) throw new Error(`${k} is outside 0 to 1000 (${r.retailerProductId})`);
    from = from === null ? t : Math.min(from, t); to = to === null ? t : Math.max(to, t);
    shopNewest[r.retailer] = Math.max(shopNewest[r.retailer] || 0, t);
    const key = `${r.retailer}|${String(r.retailerProductId)}`;
    if (!want.has(key)) { unknown++; continue; }
    const prev = got.get(key);
    if (!prev || Date.parse(prev.scrapedAt) < t) got.set(key, r);   // the latest read of a product counts
  }
  if (new Date(from).toISOString().slice(0, 10) !== new Date(to).toISOString().slice(0, 10)) throw new Error("the newest run runs across two UTC days");
  if (unknown / rows.length > 0.05) throw new Error(`${unknown} of ${rows.length} rows are not in the pinned list`);
  const shopsWithRows = new Set([...got.values()].map(r => r.retailer));
  if (shopsWithRows.size < 3) throw new Error(`only ${shopsWithRows.size} shops have rows`);
  const extra = optionalRows(list, set, newest);                      // after every check on the main shops, so none of them can see these rows
  ignoredOlder += extra.unused;
  for (const r of extra.rows) {
    const t = Date.parse(r.scrapedAt), key = `${r.retailer}|${String(r.retailerProductId)}`, prev = got.get(key);
    from = Math.min(from, t); to = Math.max(to, t);
    shopNewest[r.retailer] = Math.max(shopNewest[r.retailer] || 0, t);
    if (!prev || Date.parse(prev.scrapedAt) < t) got.set(key, r);
  }
  const toMin = new Date(to).toISOString().slice(0, 16) + "Z";
  if (previous && previous.readTo && toMin < previous.readTo) throw new Error(`the read (${toMin}) is older than the current file (${previous.readTo})`);

  const cells = {};
  for (const [key, w] of want) {
    const r = got.get(key);
    const c = {};
    if (!r) c.s = "x";
    else if (norm(r.name) !== norm(w.cell.name)) c.s = "h";
    else if (r.price === null || r.price === undefined) c.s = "n";
    else {
      c.p = pence(r.price);
      if (MEMBER_SHOPS.has(w.shop) && typeof r.loyaltyPrice === "number" && pence(r.loyaltyPrice) < c.p) c.m = pence(r.loyaltyPrice);
      if (r.inStock === true) c.o = 1; else if (r.inStock === false) c.o = 2;
      // the shop showed an offer on this item (a multibuy or a was-price): flagged, never applied. Aldi's data carries no offer text.
      if ((typeof r.promotionText === "string" && r.promotionText.trim()) || (typeof r.wasPrice === "number" && r.wasPrice > 0)) c.f = 1;
    }
    if (w.cell.q === "u" && !c.s) c.s = "h";                      // product line unconfirmed: held until a person confirms it
    (cells[w.item.n] = cells[w.item.n] || {})[w.shop] = c;
  }
  const asOf = {};
  for (const s of SHOPS) if (shopNewest[s]) asOf[s] = new Date(shopNewest[s]).toISOString().slice(0, 16) + "Z";
  const out = { schema: 1, listVersion: list.version, readFrom: new Date(from).toISOString().slice(0, 16) + "Z", readTo: toMin, rowsRead: rows.length + extra.rows.length, ignoredOlder, asOf, ids: cellIds(list) };
  const hist = carryHistory(list, previous, toMin.slice(0, 10));
  if (hist) {
    out.hd = hist.hd;
    const lastWeek = {};
    for (const s of SHOPS) {                                      // one slot per shop: a week back if that shop has any price there, else 6, else 8 days back
      if (!asOf[s]) continue;
      const slot = WEEK_SLOTS.map(k => hist.hd.indexOf(dayStr(dayMs(toMin.slice(0, 10)) - k * DAY))).find(i => i >= 0 && list.items.some(it => it.cells[s] && (hist.hOf(it.n, s)[i] || 0) > 0));
      if (slot === undefined) continue;
      lastWeek[s] = hist.hd[slot] + asOf[s].slice(10);            // that day, at the time of day of today's read at this shop (the file keeps dates, not times)
      for (const it of list.items) {
        const c = cells[it.n] && cells[it.n][s]; if (!c) continue;
        const was = hist.hOf(it.n, s)[slot] || 0;
        if (c.s === undefined && was > c.p) c.l = was;
      }
    }
    if (Object.keys(lastWeek).length) out.lastWeek = lastWeek;
    for (const it of list.items) for (const s of Object.keys(it.cells)) {
      const c = cells[it.n][s], h = hist.hOf(it.n, s);
      if (c.s !== "h" && h.some(v => v > 0)) c.h = h;             // a held cell (the match is being checked) carries no history
    }
  }
  out.cells = cells;
  return out;
}

const dump = o => JSON.stringify(o) + "\n";

// The list restricted to what the old single file still carries: the items up to LEGACY_MAX_N, at the main shops. An optional shop is never in that file (its
// readers know four shops, and its size limit leaves no room for a fifth).
const mainOnly = o => { const v = {}; for (const [s, c] of Object.entries(o)) if (!OPTIONAL.has(s)) v[s] = c; return v; };
const legacyList = list => Object.assign({}, list, { items: list.items.filter(it => it.n <= LEGACY_MAX_N).map(it => Object.assign({}, it, { cells: mainOnly(it.cells) })) });
const AISLE_ID = /^[a-z][a-z-]*$/, RESERVED_AISLE = "index";      // "index" is the name of the index file: no aisle may take it
const sha = t => crypto.createHash("sha256").update(t).digest("hex");

// ---- the aisle split ----
// splitOut(out, list): the index object and { aisleId: fileObject } for a combined data object built from the whole list.
function splitOut(out, list) {
  const files = {}, byAisle = {};
  for (const g of list.groups) byAisle[g.id] = {};
  for (const it of list.items) if (out.cells[it.n]) (byAisle[it.g] = byAisle[it.g] || {})[it.n] = out.cells[it.n];
  const idx = {}; for (const k of Object.keys(out)) if (k !== "cells") idx[k] = out[k];
  idx.schema = 2;
  idx.files = {};
  for (const g of list.groups) {
    const cells = byAisle[g.id]; if (!cells || !Object.keys(cells).length) continue;
    const f = { schema: 2, aisle: g.id, cells }, text = dump(f);
    files[g.id] = f;
    idx.files[g.id] = { file: `${g.id}.json`, cells: Object.values(cells).reduce((n, o) => n + Object.keys(o).length, 0), sha256: sha(text) };
  }
  const order = ["schema", "listVersion", "readFrom", "readTo", "rowsRead", "ignoredOlder", "asOf", "ids", "hd", "lastWeek", "files"];
  const o = {}; for (const k of order) if (idx[k] !== undefined) o[k] = idx[k];
  return { index: o, files };
}
// readSplit(root): the combined object put back together from the index and the aisle files, or null if there is no index; throws on a missing or altered file.
function readSplit(root) {
  if (!fs.existsSync(path.join(root, INDEX))) return null;
  const idx = readJson(root, INDEX); if (idx.schema !== 2 || !idx.files || typeof idx.files !== "object") throw new Error(`${INDEX}: not the expected shape`);
  const out = {}; for (const k of Object.keys(idx)) if (k !== "files" && k !== "schema") out[k] = idx[k];
  out.schema = 1; out.cells = {};
  for (const [id, e] of Object.entries(idx.files)) {
    if (!/^[a-z][a-z-]*$/.test(id) || id === RESERVED_AISLE || e.file !== `${id}.json`) throw new Error(`${INDEX}: bad entry for ${id}`);
    const text = fs.readFileSync(path.join(root, OUT_DIR, e.file), "utf8").replace(/\r\n/g, "\n");
    if (sha(text) !== e.sha256) throw new Error(`${OUT_DIR}/${e.file} does not match its sha256 in the index`);
    const f = JSON.parse(text); if (f.schema !== 2 || f.aisle !== id || !f.cells) throw new Error(`${OUT_DIR}/${e.file}: not the expected shape`);
    for (const [n, c] of Object.entries(f.cells)) { if (out.cells[n]) throw new Error(`${OUT_DIR}/${e.file}: item ${n} is in two aisle files`); out.cells[n] = c; }
  }
  return out;
}
// The old single file as a view of the combined object: the cells of the items up to LEGACY_MAX_N, ids recomputed for that part of the list.
function legacyView(out, list) {
  const sub = legacyList(list), keep = new Set(sub.items.map(i => i.n)), v = {};
  for (const k of Object.keys(out)) if (k !== "cells" && k !== "ids") v[k] = out[k];
  v.ids = cellIds(sub); v.cells = {};
  for (const [n, c] of Object.entries(out.cells)) if (keep.has(Number(n))) v.cells[n] = mainOnly(c);
  for (const k of ["asOf", "lastWeek"]) if (v[k]) { v[k] = mainOnly(v[k]); if (k === "lastWeek" && !Object.keys(v[k]).length) delete v[k]; }
  const order = ["schema", "listVersion", "readFrom", "readTo", "rowsRead", "ignoredOlder", "asOf", "ids", "hd", "lastWeek", "cells"];
  const o = {}; for (const k of order) if (v[k] !== undefined) o[k] = v[k]; return o;
}
// rename with a bounded retry: on Windows a just-written file can be held for a few milliseconds by the indexer or a virus scanner, and the rename then fails
// with EPERM, EBUSY or EACCES (seen about once in six runs of the split test). Local filesystem only; the bytes, names and order are unchanged. After
// RENAME_TRIES attempts the last error is thrown as it was.
const RENAME_TRIES = 5, RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
function renameRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try { return fs.renameSync(from, to); }
    catch (e) {
      if (attempt >= RENAME_TRIES || !RENAME_CODES.has(e && e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * attempt);       // 50, 100, 150, 200 ms
    }
  }
}
function writeSplit(root, out, list) {
  const { index, files } = splitOut(out, list), dir = path.join(root, OUT_DIR);
  const base = path.resolve(dir) + path.sep;
  for (const id of Object.keys(files)) {                    // belt and braces after loadList: each aisle file stays inside data/basket-pilot/
    if (!AISLE_ID.test(id) || id === RESERVED_AISLE || !path.resolve(dir, `${id}.json`).startsWith(base)) throw new Error(`bad aisle id ${JSON.stringify(id)}: nothing written`);
  }
  fs.mkdirSync(dir, { recursive: true });
  const put = (f, o) => { const t = path.join(root, f); fs.writeFileSync(t + ".tmp", dump(o)); renameRetry(t + ".tmp", t); };
  for (const [id, f] of Object.entries(files)) put(`${OUT_DIR}/${id}.json`, f);
  put(INDEX, index);
  for (const e of fs.readdirSync(dir)) if (e.endsWith(".json") && e !== "index.json" && !files[e.slice(0, -5)]) fs.unlinkSync(path.join(dir, e));   // an aisle that no longer has cells
  if (fs.existsSync(path.join(root, OUT))) put(OUT, legacyView(out, list));
}
// checkSplit(root, list): problems with the aisle files (empty = fine). The combined object is put back together and given every check the single file has.
function checkSplit(root, list) {
  const bad = []; let d;
  try { d = readSplit(root); } catch (e) { return [e.message]; }
  if (!d) return [];
  const idx = readJson(root, INDEX), dir = path.join(root, OUT_DIR);
  if (fs.readFileSync(path.join(root, INDEX), "utf8").replace(/\r\n/g, "\n") !== dump(idx)) bad.push(`${INDEX} is not in the canonical layout`);
  if (Buffer.byteLength(dump(idx)) > MAX_INDEX) bad.push(`${INDEX} is over ${MAX_INDEX} bytes`);
  let total = Buffer.byteLength(dump(idx));
  for (const e of fs.readdirSync(dir)) {
    if (e === "index.json") continue;
    if (!e.endsWith(".json") || !idx.files[e.slice(0, -5)]) { bad.push(`${OUT_DIR}/${e} is not listed in the index`); continue; }
    const t = fs.readFileSync(path.join(dir, e), "utf8").replace(/\r\n/g, "\n"), n = Buffer.byteLength(t); total += n;
    if (t !== dump(JSON.parse(t))) bad.push(`${OUT_DIR}/${e} is not in the canonical layout`);
    if (n > MAX_FILE) bad.push(`${OUT_DIR}/${e} is ${n} bytes, over ${MAX_FILE}`);
  }
  if (total > MAX_SET) bad.push(`${OUT_DIR} is ${total} bytes in all, over ${MAX_SET}`);
  const want = {}; for (const it of list.items) (want[it.g] = want[it.g] || []).push(it);
  for (const [g, its] of Object.entries(want)) {
    const e = idx.files[g], have = e ? Object.values(d.cells).length : 0;
    if (!e) { bad.push(`${INDEX}: no file for the aisle ${g}`); continue; }
    const cells = its.reduce((n, it) => n + Object.keys(it.cells).length, 0);
    if (e.cells !== cells) bad.push(`${INDEX}: ${g} says ${e.cells} cells, the list has ${cells}`);
    for (const it of its) if (!d.cells[it.n]) bad.push(`${OUT_DIR}/${g}.json: no cells for item ${it.id}`);
  }
  for (const g of Object.keys(idx.files)) if (!want[g]) bad.push(`${INDEX}: a file for the aisle ${g}, which has no items`);
  bad.push(...checkData(d, list, OUT_DIR));
  return bad;
}

// The checks on the content of a combined data object (the same for the old single file and for the aisle files put back together).
function checkData(d, list, OUT) {
  const bad = [];
  if (d.schema !== 1) bad.push(`${OUT}: schema must be 1`);
  if (d.listVersion !== list.version) bad.push(`${OUT} was built for list ${d.listVersion}, the list is ${list.version}`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(d.readFrom || "") || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(d.readTo || "")) bad.push(`${OUT}: bad read times`);
  // asOf (per-shop read time) is optional: files built before it existed do not have it and the page falls back to readTo.
  if (d.asOf !== undefined) for (const [s, t] of Object.entries(d.asOf)) if (!SHOPS.includes(s) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(t) || t > d.readTo || t < d.readFrom) bad.push(`${OUT}: bad asOf for ${s}`);
  if (d.ids !== undefined && JSON.stringify(d.ids) !== JSON.stringify(cellIds(list))) bad.push(`${OUT}: ids do not match the list's products`);
  if (d.ids === undefined && (d.hd !== undefined || Object.values(d.cells || {}).some(o => Object.values(o).some(c => c.h !== undefined || c.l !== undefined)))) bad.push(`${OUT}: history without ids`);
  const hdOk = d.hd === undefined ? null : validHd(d.hd);
  if (d.hd !== undefined && !hdOk) bad.push(`${OUT}: hd must be 1 to ${HIST_DAYS} consecutive UTC dates, newest first`);
  if (hdOk && d.hd[0] >= (d.readTo || "").slice(0, 10)) bad.push(`${OUT}: hd must be days before the read`);
  if (d.lastWeek !== undefined) {
    if (!hdOk) bad.push(`${OUT}: lastWeek without hd`);
    else for (const [s, t] of Object.entries(d.lastWeek)) {
      const read = (d.asOf && d.asOf[s]) || d.readTo, days = (Date.parse(read) - Date.parse(t)) / DAY;
      if (!SHOPS.includes(s) || !TIME_RE.test(t) || !d.hd.includes(t.slice(0, 10)) || !(days >= 5 && days <= 9)) bad.push(`${OUT}: bad lastWeek for ${s}`);
    }
  }
  const ok = new Set(["x", "h", "n"]);
  for (const it of list.items) for (const shop of Object.keys(it.cells)) {
    const c = d.cells && d.cells[it.n] && d.cells[it.n][shop];
    if (!c) { bad.push(`${OUT}: no cell for ${it.id}/${shop}`); continue; }
    if (c.s !== undefined && !ok.has(c.s)) bad.push(`${OUT}: bad status for ${it.id}/${shop}`);
    if (c.s === undefined && !(Number.isInteger(c.p) && c.p > 0 && c.p < 100000)) bad.push(`${OUT}: ${it.id}/${shop} has neither a status nor a price`);
    if (c.m !== undefined && !(Number.isInteger(c.m) && c.m > 0 && c.m < c.p)) bad.push(`${OUT}: ${it.id}/${shop} member price is not below the regular price`);
    if (c.m !== undefined && !MEMBER_SHOPS.has(shop)) bad.push(`${OUT}: member price at a shop with no scheme (${shop})`);
    if (c.f !== undefined && c.f !== 1) bad.push(`${OUT}: bad offer flag for ${it.id}/${shop}`);
    if (c.h !== undefined) {
      if (!hdOk || !Array.isArray(c.h) || c.h.length !== d.hd.length || !c.h.every(v => Number.isInteger(v) && v >= 0 && v < 100000) || !c.h.some(v => v > 0)) bad.push(`${OUT}: ${it.id}/${shop} history is not aligned to hd`);
      if (c.s === "h") bad.push(`${OUT}: ${it.id}/${shop} is held but carries history`);
    }
    if (c.l !== undefined) {
      const lw = d.lastWeek && d.lastWeek[shop], i = lw && hdOk ? d.hd.indexOf(lw.slice(0, 10)) : -1;
      if (c.s !== undefined || !Number.isInteger(c.l) || !(c.l > c.p)) bad.push(`${OUT}: ${it.id}/${shop} last-week price is not above today's price`);
      else if (i < 0 || !Array.isArray(c.h) || c.h[i] !== c.l) bad.push(`${OUT}: ${it.id}/${shop} last-week price is not the one in its history`);
    }
  }
  const have = Object.values(d.cells || {}).reduce((n, o) => n + Object.keys(o).length, 0);
  const want = list.items.reduce((n, it) => n + Object.keys(it.cells).length, 0);
  if (have !== want) bad.push(`${OUT} has ${have} cells, the list has ${want}`);
  return bad;
}

function check(root) {
  const bad = [];
  let d, list;
  try { const l = loadList(root); if (fs.existsSync(path.join(root, INDEX))) bad.push(...checkSplit(root, l)); } catch (e) { return [e.message]; }
  if (!fs.existsSync(path.join(root, OUT)) && fs.existsSync(path.join(root, INDEX))) return bad;      // the old single file has been dropped
  try { list = loadList(root); if (fs.existsSync(path.join(root, INDEX))) list = legacyList(list); } catch (e) { return [e.message]; }      // with aisle files, the single file is the frozen part
  try { d = readJson(root, OUT); } catch (e) { return [e.message]; }
  if (fs.readFileSync(path.join(root, OUT), "utf8").replace(/\r\n/g, "\n") !== dump(d)) bad.push(`${OUT} is not in the canonical layout`);
  bad.push(...checkData(d, list, OUT));
  const bytes = Buffer.byteLength(dump(d));
  if (bytes > MAX_BYTES) bad.push(`${OUT} is ${bytes} bytes, over ${MAX_BYTES} (the collector's limit is 80000)`);
  return bad;
}

module.exports = { build, optionalRows, cellIds, check, checkData, checkSplit, splitOut, readSplit, writeSplit, renameRetry, RENAME_TRIES, legacyView, legacyList, dump, loadList, LIST, OUT, OUT_DIR, INDEX, CAP, SHOPS, MAIN, OPTIONAL, NO_EAN, HIST_DAYS, MAX_BYTES, MAX_FILE, MAX_INDEX, MAX_SET, LEGACY_MAX_N };

if (require.main === module) {
  const args = process.argv.slice(2);
  let root = ".", run = null, doCheck = false, migrate = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--check") doCheck = true;
    else if (args[i] === "--run" && args[i + 1] && !args[i + 1].startsWith("--")) run = args[++i];
    else if (args[i] === "--root" && args[i + 1] && !args[i + 1].startsWith("--")) root = args[++i];
    else if (args[i] === "--migrate") migrate = true;
    else { console.error("usage error: unknown or incomplete argument " + args[i]); process.exit(2); }
  }
  try {
    if (doCheck) { const bad = check(root); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("the basket pilot file agrees with the list"); }
    else if (run) {
      const rows = JSON.parse(fs.readFileSync(run, "utf8"));
      if (fs.existsSync(path.join(root, INDEX))) {          // the aisle files exist (after --migrate): write them, and the frozen single file if it is still there
        const previous = readSplit(root), list = loadList(root), out = build(root, rows, previous);
        writeSplit(root, out, list);
        console.log(`wrote ${OUT_DIR}/ (${Object.keys(splitOut(out, list).files).length} aisle files and the index): ${Object.values(out.cells).reduce((n, o) => n + Object.keys(o).length, 0)} cells, read ${out.readFrom} to ${out.readTo}`);
      } else {
        let previous = null; try { previous = readJson(root, OUT); } catch { /* first run */ }
        const out = build(root, rows, previous);
        const tmp = path.join(root, OUT + ".tmp"); fs.mkdirSync(path.dirname(tmp), { recursive: true });
        fs.writeFileSync(tmp, dump(out)); renameRetry(tmp, path.join(root, OUT));
        console.log(`wrote ${OUT}: ${Object.values(out.cells).reduce((n, o) => n + Object.keys(o).length, 0)} cells, read ${out.readFrom} to ${out.readTo}`);
      }
    } else if (migrate) {
      // no read, no new data: the aisle files are cut from the single file already published (the bridge for the switch); the single file stays
      const list = loadList(root), d = readJson(root, OUT);
      if (d.listVersion !== list.version) throw new Error("the single file is for another list version");
      if (fs.existsSync(path.join(root, INDEX))) throw new Error("the aisle files already exist");
      writeSplit(root, d, list);
      console.log(`wrote ${OUT_DIR}/ from ${OUT}`);
    } else { console.error("usage: --run ROWS.json | --check | --migrate"); process.exit(2); }
  } catch (e) { console.error("NOTHING WRITTEN. " + e.message); process.exit(1); }
}
