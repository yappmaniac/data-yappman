#!/usr/bin/env node
"use strict";
// Puts one more shop on the basket check page (/basket/). The counterpart of basket-remove-shop.js.
//
//   node docs/release/basket-add-shop.js SHOP CELLS.json [--proof ROWS.json] [--root DIR]     put the shop on
//   node docs/release/basket-add-shop.js --report SHOP CELLS.json --proof ROWS.json [--root DIR]   only say what the proof read shows; nothing is written
//   node docs/release/basket-add-shop.js --sentences-back SHOP [--root DIR]                    turn those sentences back, and drop the shop's match exceptions (after basket-remove-shop.js)
//
// CELLS.json: { shop, cells: [{ n, item, id, name, pack, url, q, sz, su }], exceptions: [{ rule, n, reason }] }, one product for an item, chosen and checked by people. n and item (the item's id) must
// both fit the list. ROWS.json: the rows of one capped read of exactly these links (retailerProductId, retailer, name, price). With --proof a product goes on the
// list only when that read found it, with a price, under the name in CELLS.json (letters and digits compared, as the daily builder does). A product that is gone,
// has no price or has another name is left out and named, with its new name; a person puts the new name into CELLS.json if it is the same product.
//
// It changes, all or nothing: data/basket-pilot-list.json (the shop's entries, and its name under "shops"; the list version stays, so no shop loses its price
// history); data/basket-pilot/ (a cell "x", not read, for each new entry; no price); the pages under basket/ (rebuilt); the sentences on other pages that name the shops
// (docs/release/basket-shop-sentences.json); and the accepted match exceptions of the products added. The checks of the builder, the page and the matches run on the result; if one fails, every file is put back.
// It refuses when assets/basket.js does not know the shop yet (see the steps in basket-shops.js). No network, no clock. It never commits or pushes.
const fs = require("fs");
const path = require("path");
const B = require("../../assets/basket.js");
const pilot = require("./build-basket-pilot.js");
const page = require("./build-basket-page.js");
const matches = require("./check-basket-matches.js");
const shops = require("./basket-shops.js");

const SENTENCES = "docs/release/basket-shop-sentences.json";
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const lf = s => s.replace(/\r\n/g, "\n");
// a file saved by a Windows shell may be UTF-16 or start with a byte order mark
const readJson = p => { const b = fs.readFileSync(p); return JSON.parse((b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("utf8")).replace(/^\uFEFF/, "")); };

// What is wrong with the cells file, as sentences.
function problems(list, shop, given) {
  const bad = [], byN = new Map(list.items.map(i => [i.n, i])), seenN = new Set(), seenId = new Set();
  if (!given || given.shop !== shop || !Array.isArray(given.cells) || !given.cells.length) return [`the cells file is not one for ${shop}`];
  for (const c of given.cells) {
    const it = byN.get(c.n), w = `item ${c.n}`;
    if (!it || it.id !== c.item) { bad.push(`${w}: not the item "${c.item}" of the list`); continue; }
    if (it.cells[shop]) bad.push(`${w}: has a ${shop} product already`);
    if (seenN.has(c.n) || seenId.has(c.id)) bad.push(`${w}: the item or its product stands in the file twice`);
    seenN.add(c.n); seenId.add(c.id);
    if (!/^\d+$/.test(c.id || "") || !c.name || typeof c.pack !== "string" || !/^[sodv]$/.test(c.q || "")) bad.push(`${w}: a field is missing or malformed`);
    if (!B.shopUrl(shop, c.url) || !String(c.url).endsWith("/" + c.id) || /[?#]/.test(c.url)) bad.push(`${w}: the link is not the product's page at ${shop}`);
    if ((c.sz === undefined) !== (c.su === undefined) || (c.sz !== undefined && !(c.sz > 0 && ["g", "ml", "ea"].includes(c.su)))) bad.push(`${w}: bad size`);
    if (c.ean !== undefined && pilot.NO_EAN.has(shop)) bad.push(`${w}: ${shop} shows no barcode`);
  }
  return bad;
}

// What one read of the links shows for each product: { ok, gone, unpriced, renamed: [{ c, now }], foreign }.
function proof(shop, cells, rows) {
  if (!Array.isArray(rows)) throw new Error("the proof read is not a list");
  const got = new Map(), ids = new Set(cells.map(c => c.id)), out = { ok: [], gone: [], unpriced: [], renamed: [], foreign: 0 };
  for (const r of rows) { if (r && r.retailer === shop && ids.has(String(r.retailerProductId))) got.set(String(r.retailerProductId), r); else out.foreign++; }
  for (const c of cells) {
    const r = got.get(c.id);
    if (!r) out.gone.push(c);
    else if (!(typeof r.price === "number" && r.price > 0 && r.price < 1000)) out.unpriced.push(c);
    else if (norm(r.name) !== norm(c.name)) out.renamed.push({ c, now: String(r.name) });
    else out.ok.push(c);
  }
  return out;
}

// The sentences of the other pages as { file: new text }. back: from "to" to "from".
function sentences(root, shop, back) {
  const all = readJson(path.join(root, SENTENCES))[shop] || [], out = {};
  for (const s of all) {
    const a = back ? s.to : s.from, b = back ? s.from : s.to, raw = out[s.file] !== undefined ? out[s.file] : fs.readFileSync(path.join(root, s.file), "utf8");
    const parts = raw.split(a);
    if (parts.length - 1 !== (s.times || 1)) throw new Error(`${s.file}: expected ${s.times || 1} time(s), found ${parts.length - 1}: "${a.slice(0, 90)}"`);
    out[s.file] = parts.join(b);
  }
  return out;
}

// the accepted match exceptions, changed by f, in the layout of the file
const exceptionText = (root, f) => JSON.stringify(f(readJson(path.join(root, matches.EXC))), null, 1) + "\n";

function newList(list, shop, cells) {
  const l = JSON.parse(JSON.stringify(list)), byN = new Map(l.items.map(i => [i.n, i]));
  l.shops = pilot.SHOPS.filter(s => l.shops.includes(s) || s === shop);
  for (const c of cells) {
    const cell = { id: c.id, name: c.name, pack: c.pack, url: c.url, q: c.q };
    if (c.sz !== undefined) { cell.sz = c.sz; cell.su = c.su; }
    byN.get(c.n).cells[shop] = cell;
  }
  return l;
}

function apply(root, shop, given, rows) {
  const listPath = path.join(root, pilot.LIST), text = lf(fs.readFileSync(listPath, "utf8")), list = JSON.parse(text);
  if (JSON.stringify(list) + "\n" !== text) throw new Error(`${pilot.LIST}: not the one-line layout this script writes; nothing else in it may change`);
  if (!pilot.SHOPS.includes(shop)) throw new Error(`the daily builder does not know "${shop}"`);
  if (!B.ALL_SHOPS.includes(shop) || !shops.READ[shop] || B.SHARE_ORDER.indexOf(shop) !== B.SHARE_ORDER.length - 1) throw new Error(`assets/basket.js is not ready for "${shop}": ALL_SHOPS, SHARE_ORDER (at the end), NAME and HOST (steps in docs/release/basket-shops.js)`);
  if ((list.removedShops || []).includes(shop)) throw new Error(`"${shop}" is in removedShops: run basket-remove-shop.js --restore first`);
  const bad = problems(list, shop, given);
  if (bad.length) throw new Error(`${bad.length} problem(s) in the cells file: ${bad.slice(0, 5).join("; ")}`);
  const seen = rows ? proof(shop, given.cells, rows) : null, cells = seen ? seen.ok : given.cells;
  if (!cells.length) throw new Error("no product is left to add");
  const next = newList(list, shop, cells), out = pilot.readSplit(root);
  if (!out) throw new Error("no aisle files here");
  for (const c of cells) out.cells[c.n][shop] = { s: "x" };
  out.ids = pilot.cellIds(next);
  const texts = sentences(root, shop), more = (given.exceptions || []).filter(e => cells.some(c => c.n === e.n)).map(e => Object.assign({}, e, { shop }));
  if (more.length) texts[matches.EXC] = exceptionText(root, x => matches.validateExceptions(x.concat(more)));
  const dir = path.join(root, pilot.OUT_DIR), snap = {};
  for (const f of [pilot.LIST, pilot.OUT, ...page.FILES, ...fs.readdirSync(dir).map(e => `${pilot.OUT_DIR}/${e}`), ...Object.keys(texts)]) { const p = path.join(root, f); if (fs.existsSync(p)) snap[f] = fs.readFileSync(p); }
  const made = page.FILES.filter(f => !(f in snap)).map(f => path.join(root, f));
  try {
    fs.writeFileSync(listPath, JSON.stringify(next) + "\n");
    pilot.writeSplit(root, out, next);
    for (const [f, t] of Object.entries(texts)) fs.writeFileSync(path.join(root, f), t);
    page.write(root, page.build(root));
    const m = matches.run(root, false), left = pilot.check(root).concat(page.check(root), m.fails.map(f => `match check, ${f.rule}, item ${f.n}${f.shop ? " " + f.shop : ""}: ${f.detail}`), m.stale.map(e => `stale match exception ${e.rule} ${e.n}`));
    const words = page.FILES.map(f => path.join(root, f)).filter(p => fs.existsSync(p)).map(p => lf(fs.readFileSync(p, "utf8")).replace(/<[^>]*>/g, "")).join("\n"), name = B.NAME[shop].replace(/'/g, "&rsquo;");
    if (/[.!]\s+(is|are) (not in this comparison|named only to say)/.test(words)) left.push("the page has a sentence about shops that are not compared, without a name in it");
    if (new RegExp(`${name}[^.<]* (not in this comparison|named only to say (it is|they are) not included)`).test(words)) left.push(`the page still says that ${name} is not compared`);
    if (left.length) throw Object.assign(new Error(`${left.length} check(s) fail with ${shop}: ` + left.slice(0, 8).join("; ")), { left });
  } catch (e) { for (const [f, t] of Object.entries(snap)) fs.writeFileSync(path.join(root, f), t); for (const p of made) if (fs.existsSync(p)) fs.unlinkSync(p); throw e; }
  return { added: cells.length, seen, links: next.items.reduce((n, it) => n + Object.keys(it.cells).length, 0) };
}

const say = seen => {
  console.log(`proof read: ${seen.ok.length} as listed, ${seen.gone.length} gone, ${seen.unpriced.length} without a price, ${seen.renamed.length} under another name, ${seen.foreign} rows of something else`);
  for (const c of seen.gone) console.log(`  gone      item ${c.n} ${c.id} ${c.name}`);
  for (const c of seen.unpriced) console.log(`  no price  item ${c.n} ${c.id} ${c.name}`);
  for (const r of seen.renamed) console.log(`  renamed   item ${r.c.n} ${r.c.id} ${JSON.stringify(r.c.name)} is now ${JSON.stringify(r.now)}`);
};

module.exports = { problems, proof, sentences, newList, apply, SENTENCES };

if (require.main === module) {
  const a = process.argv.slice(2), take = k => { const i = a.indexOf(k); return i < 0 ? undefined : a.splice(i, 2)[1]; }, flag = k => { const i = a.indexOf(k); if (i >= 0) a.splice(i, 1); return i >= 0; };
  const root = take("--root") || ".", rowsFile = take("--proof"), report = flag("--report"), back = flag("--sentences-back"), [shop, file] = a;
  if (!shop || a.length !== (back ? 1 : 2) || a.some(x => x.startsWith("--")) || (report && !rowsFile)) { console.error("usage: basket-add-shop.js [--report] SHOP CELLS.json [--proof ROWS.json] [--root DIR] | --sentences-back SHOP [--root DIR]"); process.exit(2); }
  try {
    if (back) { const t = sentences(root, shop, true); t[matches.EXC] = exceptionText(root, x => x.filter(e => e.shop !== shop)); for (const [f, x] of Object.entries(t)) fs.writeFileSync(path.join(root, f), x); console.log(`sentences turned back in: ${Object.keys(t).join(", ")}`); process.exit(0); }
    const given = readJson(file), rows = rowsFile ? readJson(rowsFile) : null;
    if (report) { const bad = problems(readJson(path.join(root, pilot.LIST)), shop, given); if (bad.length) throw new Error(bad.slice(0, 5).join("; ")); say(proof(shop, given.cells, rows)); process.exit(0); }
    const r = apply(root, shop, given, rows);
    if (r.seen) say(r.seen);
    console.log(`added ${shop}: ${r.added} products; the list now has ${r.links} links at ${pilot.SHOPS.length} shops. Next: git diff --stat, all tests, commit, and a push only on Russell's go.`);
  } catch (e) { console.error("NOTHING CHANGED. " + e.message); process.exit(1); }
}
