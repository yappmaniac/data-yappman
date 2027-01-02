#!/usr/bin/env node
"use strict";
// Takes one shop off the basket check page (/basket/). For the day a shop asks us in writing to stop.
//
//   node docs/release/basket-remove-shop.js SHOP [--root DIR]             take the shop off the page
//   node docs/release/basket-remove-shop.js --restore SHOP [--root DIR]   allow the shop back (see below)
//
// SHOP is one of aldi, asda, sainsburys, tesco. Removing a shop changes these public files, and nothing else:
//   1. data/basket-pilot-list.json: "removedShops":["SHOP"], and every product entry of that shop (its product name, id, link and
//      pack size) is taken out. assets/basket.js reads removedShops when the page loads and leaves the shop out of every column,
//      total, note and download.
//   2. data/basket-pilot.json (the old single file, while it exists): every cell of that shop is taken out, so the file holds none of its prices.
//   3. data/basket-pilot/index.json and every aisle file data/basket-pilot/*.json (the files the page reads): the shop's cells, read time,
//      product ids and last-week read time are taken out, and the cell counts and sha256 of the aisle files are rewritten, as the builder writes them.
//   4. data/basket-example.json (the weekly totals of the example list): the shop's totals, product ids and gaps are taken out.
//   5. data/basket-photos.json, tools/basket-photos/photos-full.json and assets/basket-photos/: the photos of products that only this shop sells under that barcode are
//      deleted, with their records and lookups; a photo whose barcode another shop shares stays, under that shop's name.
//   6. basket/index.html, basket/prices/index.html and basket/week-by-week/index.html: rebuilt, so the title, headings and notes name only the shops still shown.
// It is all or nothing: every file touched is remembered first, the builder's own check (build-basket-pilot.js --check) and the page check
// run on the result, and then every public basket file is scanned for anything left of the shop (a key, a product id, link or name). If any
// step fails, every file is put back as it was and the script says NOTHING CHANGED.
// After it, the shop's key appears only in removedShops, and its name only in the sentences that say it is not in the comparison.
// It prints what to do next (review the diff, run the gates, commit, push by commit id once approved). It never commits or pushes,
// uses no network and no clock.
//
// --restore only takes the shop out of removedShops and rebuilds the page. The product entries were removed and are NOT put back by
// this script: a person regenerates the list from the pinned list (docs/release/make_basket_pilot_list.py), and the prices return
// with the next daily read. Until then the shop's column shows "No matching product at this shop."
//
// The daily data builder (build-basket-pilot.js) is not changed by this. Stop the daily collection for the shop the same day.
const fs = require("fs");
const path = require("path");
const pilot = require("./build-basket-pilot.js");
const page = require("./build-basket-page.js");
const example = require("./build-basket-example.js");

const TOKEN = /"removedShops":\[[^\]]*\]/g;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function plan(root, shop, restore) {
  const listPath = path.join(root, pilot.LIST), dataPath = path.join(root, pilot.OUT);
  const listText = fs.readFileSync(listPath, "utf8");
  const list = JSON.parse(listText);
  if (!Array.isArray(list.shops) || !list.shops.includes(shop)) throw new Error(`"${shop}" is not one of the shops in ${pilot.LIST} (${(list.shops || []).join(", ")})`);
  const tokens = listText.match(TOKEN) || [];
  if (tokens.length !== 1) throw new Error(`${pilot.LIST}: expected exactly one "removedShops":[...] entry, found ${tokens.length}`);
  const before = Array.isArray(list.removedShops) ? list.removedShops : [];
  const after = list.shops.filter(s => restore ? (before.includes(s) && s !== shop) : (before.includes(s) || s === shop));
  if (list.shops.length - after.length < 2) throw new Error("at least two shops must stay on the page; nothing changed");

  // The list is edited as text, so that nothing else in the one-line file changes: the removedShops entry, and (on a removal) each
  // of that shop's product entries, which are flat objects. The result is then checked against the same edit made on the parsed list.
  let newListText = listText.replace(TOKEN, `"removedShops":${JSON.stringify(after)}`), entries = 0;
  const want = JSON.parse(listText); want.removedShops = after;
  if (!restore) {
    const cell = new RegExp(`,"${shop}":\\{[^{}]*\\}|"${shop}":\\{[^{}]*\\},?`, "g");
    newListText = newListText.replace(cell, () => { entries++; return ""; });
    for (const it of want.items) delete it.cells[shop];
  }
  let got;
  try { got = JSON.parse(newListText); } catch (e) { throw new Error(`${pilot.LIST}: the edited list is not valid JSON; nothing changed`); }
  if (!same(got, want)) throw new Error(`${pilot.LIST}: the edited list is not the list less ${shop}; nothing changed`);
  if (!restore && got.items.some(it => it.cells && it.cells[shop])) throw new Error(`${pilot.LIST}: a ${shop} entry is left; nothing changed`);

  const files = new Map([[pilot.LIST, newListText]]);
  let cells = 0, split = null;
  if (!restore && fs.existsSync(path.join(root, pilot.INDEX))) {
    const out = pilot.readSplit(root);                             // the aisle files, as one object (refuses a file that does not match its sha256)
    for (const [n, o] of Object.entries(out.cells)) {
      if (o[shop]) { delete o[shop]; cells++; }
      if (!Object.keys(o).length) delete out.cells[n];
    }
    for (const k of ["asOf", "ids", "lastWeek"]) if (out[k] && typeof out[k] === "object") { delete out[k][shop]; if (k === "lastWeek" && !Object.keys(out[k]).length) delete out[k]; }
    split = { out, list: got };                                    // written by pilot.writeSplit in apply, which also rewrites the old single file when it exists
  } else if (!restore && fs.existsSync(dataPath)) {
    const d = JSON.parse(fs.readFileSync(dataPath, "utf8"));
    for (const [n, o] of Object.entries(d.cells || {})) {
      if (o[shop]) { delete o[shop]; cells++; }
      if (!Object.keys(o).length) delete d.cells[n];               // as the builder writes it: an item with no cell has no entry
    }
    if (d.asOf) delete d.asOf[shop];                               // the shop's read time goes with its prices
    if (d.ids) delete d.ids[shop];                                 // the product ids, and the last-week read time, are the shop's too
    if (d.lastWeek) { delete d.lastWeek[shop]; if (!Object.keys(d.lastWeek).length) delete d.lastWeek; }
    files.set(pilot.OUT, pilot.dump(d));
  }
  return { files, before, after, entries, cells, split, changed: newListText !== listText || !!(split && cells) || (files.has(pilot.OUT) && files.get(pilot.OUT) !== fs.readFileSync(dataPath, "utf8").replace(/\r\n/g, "\n")) };
}

// ---- the product photos ----
const SLIM = "data/basket-photos.json", FULL = "tools/basket-photos/photos-full.json", PHOTO_DIR = "assets/basket-photos";
const photoText = o => JSON.stringify(o, null, 1) + "\n";
// What goes with a shop: { files: Map(path, new text), gone: [photo files] }. before is the list with the shop still in it.
function photoPlan(root, shop, before) {
  const files = new Map(), read = f => { const p = path.join(root, f); if (!fs.existsSync(p)) return null; const t = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"), o = JSON.parse(t); if (photoText(o) !== t) throw new Error(`${f}: not the layout the photo tool writes; nothing changed`); return o; };
  const slim = read(SLIM), full = read(FULL), keep = new Set(), cut = l => l.map(e => ({ ...e, s: e.s.filter(s => s !== shop) })).filter(e => e.s.length), dir = path.join(root, PHOTO_DIR);
  if (!slim) { if (full || (fs.existsSync(dir) && fs.readdirSync(dir).some(f => f.endsWith(".webp")))) throw new Error(`${SLIM} is missing, but there are photos; nothing changed`); return { files, gone: [] }; }
  const items = {}; for (const [id, l] of Object.entries(slim.items)) { const k = cut(l); if (k.length) items[id] = k; for (const e of k) keep.add(e.b); }
  const eans = f => new Set(before.items.flatMap(it => Object.entries(it.cells).filter(([s]) => f(s)).flatMap(([, c]) => c.ean || []))), theirs = eans(s => s !== shop), only = new Set([...eans(s => s === shop)].filter(b => !theirs.has(b)));
  for (const l of Object.values(slim.items)) for (const e of l) if (!keep.has(e.b)) only.add(e.b);
  files.set(SLIM, photoText({ ...slim, items }));
  if (full) {
    const pick = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => f(k, v)));
    files.set(FULL, photoText({ ...full, photos: pick(full.photos, b => keep.has(b)), items: Object.fromEntries(Object.entries(items).map(([id, l]) => [id, l.map(e => e.b)])), ...(full.lookups ? { lookups: pick(full.lookups, b => !only.has(b)) } : {}) }));
  }
  const gone = [PHOTO_DIR, PHOTO_DIR + "-400"].flatMap(d => fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d)).filter(f => f.endsWith(".webp") && !keep.has(f.slice(0, -5))).map(f => `${d}/${f}`) : []);
  return { files, gone, only };
}

// every public basket file, as { relative path: text }
function publicFiles(root) {
  const out = {}, put = f => { const p = path.join(root, f); if (fs.existsSync(p)) out[f] = fs.readFileSync(p, "utf8"); };
  put(pilot.LIST); put(pilot.OUT); page.FILES.forEach(put); put(example.FILE); put(SLIM); put(FULL);
  const dir = path.join(root, pilot.OUT_DIR);
  if (fs.existsSync(dir)) for (const e of fs.readdirSync(dir)) if (e.endsWith(".json")) put(`${pilot.OUT_DIR}/${e}`);
  return out;
}
// what is left of a shop in the public files: a key of that name in a data file (outside the shops and removedShops lists), or any product id, link or name of it
function leftOf(root, shop, strings) {
  const left = [], names = new Set(strings.names || []);
  const walk = (o, where) => {
    if (Array.isArray(o)) o.forEach(v => walk(v, where));
    else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if (k === shop) left.push(`${where}: a "${shop}" entry`); walk(v, where); }
    else if (typeof o === "string" && names.has(o)) left.push(`${where}: still holds the product name ${JSON.stringify(o)}`);      // a whole value only: a name inside another shop's title is not this shop's
  };
  for (const [f, text] of Object.entries(publicFiles(root))) {
    if (f.endsWith(".json")) { try { walk(JSON.parse(text), f); } catch (e) { left.push(`${f}: not valid JSON`); } }
    for (const s of strings) if (text.includes(s)) left.push(`${f}: still holds ${JSON.stringify(s)}`);
  }
  return left;
}
function shopStrings(list, shop) {
  const others = new Set(); for (const it of list.items) for (const [s, c] of Object.entries(it.cells)) if (s !== shop) others.add(c.name);
  const out = [], names = []; for (const it of list.items) { const c = it.cells[shop]; if (c) { out.push(`"id":"${c.id}"`, c.url); if (!others.has(c.name)) names.push(c.name); } }
  out.names = names; return out;                                   // ids and links are looked for anywhere in the text; names only as a whole value
}

function apply(root, shop, restore) {
  const before = JSON.parse(fs.readFileSync(path.join(root, pilot.LIST), "utf8"));
  const strings = restore ? [] : shopStrings(before, shop);
  const p = plan(root, shop, restore), ph = restore ? { files: new Map(), gone: [] } : photoPlan(root, shop, before), pics = ph.gone.map(f => [path.join(root, f), fs.readFileSync(path.join(root, f))]);
  // all or nothing: every public basket file is remembered first and put back if any step fails
  const snap = publicFiles(root), pageNew = page.FILES.filter(f => !(f in snap)).map(f => path.join(root, f));
  const putBack = () => {
    for (const [f, t] of Object.entries(snap)) fs.writeFileSync(path.join(root, f), t);
    for (const [f, b] of pics) if (!fs.existsSync(f)) fs.writeFileSync(f, b);
    for (const p of pageNew) if (fs.existsSync(p)) fs.unlinkSync(p);
    const dir = path.join(root, pilot.OUT_DIR);
    if (fs.existsSync(dir)) for (const e of fs.readdirSync(dir)) if (e.endsWith(".json") && !(`${pilot.OUT_DIR}/${e}` in snap)) fs.unlinkSync(path.join(dir, e));
  };
  try {
    const listPath = path.join(root, pilot.LIST);
    fs.writeFileSync(listPath, p.files.get(pilot.LIST));
    const ex = example.load(root);
    if (ex && !restore) fs.writeFileSync(path.join(root, example.FILE), example.dump(example.withoutShop(ex, shop)));
    for (const [f, t] of ph.files) fs.writeFileSync(path.join(root, f), t);
    for (const [f] of pics) fs.unlinkSync(f);
    const pageFiles = page.build(root);                          // the page is built from the new list
    if (p.split) pilot.writeSplit(root, p.split.out, p.split.list);
    else if (p.files.has(pilot.OUT)) fs.writeFileSync(path.join(root, pilot.OUT), p.files.get(pilot.OUT));
    page.write(root, pageFiles);
    if (!restore) {
      const bad = pilot.check(root).concat(page.check(root));
      if (bad.length) throw new Error("the basket checks fail after the removal: " + bad.slice(0, 3).join("; "));
      const left = leftOf(root, shop, strings), again = photoPlan(root, shop, before);
      for (const [f, t] of again.files) { const now = fs.readFileSync(path.join(root, f), "utf8"); if (now !== t) left.push(`${f}: still holds a photo of the shop`); for (const b of again.only) if (now.includes(b)) left.push(`${f}: still holds the barcode ${b}`); }
      left.push(...again.gone);
      if (left.length) throw new Error(`${left.length} thing(s) of ${shop} are left in the public files: ` + left.slice(0, 3).join("; "));
    }
  } catch (e) { putBack(); throw e; }
  p.photos = pics.length; p.changed = p.changed || !!pics.length;
  return p;
}

module.exports = { plan, photoPlan, apply, leftOf, publicFiles, shopStrings };

if (require.main === module) {
  const args = process.argv.slice(2);
  let root = ".", restore = false, shop = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--restore") restore = true;
    else if (args[i] === "--root" && args[i + 1] && !args[i + 1].startsWith("--")) root = args[++i];
    else if (!args[i].startsWith("--") && shop === null) shop = args[i].toLowerCase();
    else { console.error("usage error: unknown or incomplete argument " + args[i]); process.exit(2); }
  }
  if (!shop) { console.error("usage: basket-remove-shop.js [--restore] SHOP [--root DIR]"); process.exit(2); }
  try {
    const p = apply(root, shop, restore);
    if (restore) console.log(`${shop} is no longer in removedShops (now [${p.after.join(", ")}]); ${page.OUT} rebuilt. Its product entries are NOT back: regenerate the list from the pinned list with docs/release/make_basket_pilot_list.py; the prices return with the next daily read.`);
    else console.log(`removed ${shop}: removedShops is now [${p.after.join(", ")}]; ${p.entries} product entries taken out of ${pilot.LIST}; ${p.cells} cells taken out of the price files (${pilot.OUT_DIR}/ and ${pilot.OUT}); ${p.photos} photos deleted; ${page.OUT} rebuilt.`);
    if (!p.changed) console.log("(the files already said so; nothing was different)");
    console.log("Next: git diff --stat (expect only data/basket-pilot-list.json, data/basket-pilot.json, the files in data/basket-pilot/, data/basket-example.json, data/basket-photos.json, tools/basket-photos/photos-full.json, deleted files in assets/basket-photos/ and the pages under basket/), commit, run the gates on a clean checkout of that commit, and push that commit id once approved.");
    if (!restore) console.log("Also stop the daily collection for this shop today.");
  } catch (e) { console.error("NOTHING CHANGED. " + e.message); process.exit(1); }
}
