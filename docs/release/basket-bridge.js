#!/usr/bin/env node
"use strict";
// The bridge for a new list version (a tranche): no read, no network. The published single file (data/basket-pilot.json, for the previous list version) is
// relabelled with the new list version and cut into the aisle files, so the history of the items already live carries over (the builder drops history when the
// list version changes). Only allowed when every cell the old file knew is still pinned to the SAME product: the ids fingerprint of the old file must equal the new
// list's for every item number the old file covers. Items added since have no cells (no read yet) and no history.
//
//   node docs/release/basket-bridge.js [--root DIR]      write data/basket-pilot/ (and the single file, frozen to the old items) for the new list version
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const B = require("./build-basket-pilot.js");

// the same fingerprint as the builder's cellIds (the builder's check recomputes it from the list, so a mismatch cannot get through)
function cellIds(list) {
  const top = Math.max(...list.items.map(i => i.n)), ids = {};
  for (const s of B.SHOPS) {
    const a = new Array(top + 1).fill("---");
    for (const it of list.items) if (it.cells[s]) a[it.n] = (parseInt(crypto.createHash("sha1").update(`${s}|${it.cells[s].id}`).digest("hex").slice(0, 8), 16) % 46656).toString(36).padStart(3, "0");
    if (a.some(x => x !== "---")) ids[s] = a.join("");
  }
  return ids;
}

function bridge(root) {
  const list = B.loadList(root), file = path.join(root, B.OUT);
  const prev = JSON.parse(fs.readFileSync(file, "utf8"));
  if (fs.existsSync(path.join(root, B.INDEX))) throw new Error("the aisle files already exist: nothing to bridge");
  if (prev.listVersion === list.version) throw new Error("the single file is already for list version " + list.version + ": use build-basket-pilot.js --migrate");
  const now = cellIds(list);
  // the old file must be able to prove its history belongs to the same products: it needs ids and a history (hd). A file without them is refused, never bridged blind.
  if (!prev.ids || typeof prev.ids !== "object" || !Object.keys(prev.ids).length) throw new Error("the single file has no ids: it cannot show the old items are the same products");
  if (!Array.isArray(prev.hd) || !prev.hd.length) throw new Error("the single file has no history (hd): refusing to bridge a file the builder did not write with history");
  const covered = Math.max(...Object.values(prev.ids).map(s => s.length / 3));
  for (const s of B.MAIN) {                               // an optional shop is never in the single file: its cells are new here, with no history
    const a = prev.ids[s] || "".padEnd(3 * covered, "-"), b = (now[s] || "").slice(0, 3 * covered);
    if (a !== b) throw new Error(`${s}: the old file's pinned products differ from the new list's for items 0 to ${covered - 1}; no history is carried`);
  }
  // an item with no read yet has a cell with no price: { s: "x" } (what the page shows as 'no price read'; the collector fills it in at its next read)
  const cells = {};
  for (const it of list.items) {
    const have = (prev.cells && prev.cells[it.n]) || {}, row = {};
    for (const s of B.SHOPS) if (it.cells[s]) row[s] = have[s] || { s: "x" };
    cells[it.n] = row;
  }
  const out = Object.assign({}, prev, { listVersion: list.version, ids: now, cells });
  const had = fs.readFileSync(file, "utf8");
  B.writeSplit(root, out, list);
  const bad = B.check(root);                              // the builder's own --check, straight after the write: anything wrong undoes the bridge
  if (bad.length) { fs.rmSync(path.join(root, B.OUT_DIR), { recursive: true, force: true }); fs.writeFileSync(file, had); throw new Error("the bridged files failed the builder's check (" + bad[0] + "); nothing kept"); }
  return { items: list.items.length, version: list.version };
}

module.exports = { bridge, cellIds };
if (require.main === module) {
  let root = ".";
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) { if (a[i] === "--root" && a[i + 1]) root = a[++i]; else { console.error("usage: basket-bridge.js [--root DIR]"); process.exit(2); } }
  try { const r = bridge(root); console.log(`bridged ${r.items} item numbers to list ${r.version}: wrote ${B.OUT_DIR}/`); }
  catch (e) { console.error("NOTHING WRITTEN. " + e.message); process.exit(1); }
}
