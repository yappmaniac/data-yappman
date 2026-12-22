#!/usr/bin/env node
"use strict";
// Offline match check for the basket list (data/basket-pilot-list.json): fails when a list change brings in a size, brand, barcode or
// product-type error of the kinds found on 22 December 2026 (a 320 ml product in a "500 ml" item, a fresh pasta pinned as dried penne, a
// Kleenex size of 2 against 90, a brand the title omits). No network, no clock, reads only files in this repo.
//
//   node docs/release/check-basket-matches.js [--root DIR] [--prices]     check the committed list (and, with --prices, the price outliers)
//
// Rules (a failure names the rule, the item number n and the shop):
//   size-name     the size in the item name lies outside the sizes of the matched cells (1% allowed; "about" 20%); a range in the name is not judged
//   size-cell     a counted cell (mark s or o) whose size is further from the item NAME than 5% (one tolerance, "about" or not), or a cell marked d (size differs)
//                 that is within that tolerance: the name is the reference, not the other shops' cells (a range in the name is not judged)
//   grade         a grade word in one counted cell's title or page address that another counted cell lacks and the item name does not carry: fillets, mini, extra lean,
//                 extra mature, frozen, bavarian, sliced (title only); and a colour group, a fat percentage or a kind of oil that differs from another counted cell's
//   size-ratio    one cell's size is more than 10 times another's (same unit family): a size field gone wrong (Kleenex 2 against 90)
//   ean-conflict  kind "s" (same product): the barcodes of the cells that carry one do not all connect through a shared barcode
//   brand         kind "s": a cell outside the shared-barcode group whose title and page address both omit the brand the item is named for
//   value-tier    a cell title carries a value-range word but the cell is not marked as value range (q "v")
//   fresh-dried   one cell title says fresh and another says dried
//   price-outlier (only with --prices; a note, not a failure, unless --prices-strict, because prices move daily) a price over 2.5 times, or under 0.4 times, the median of the other shops
// Accepted exceptions live in docs/release/basket-match-exceptions.json, each with a reason. An exception that no longer matches a failure fails too,
// so the list cannot grow stale or hide anything silently. Cells the rules could not judge are counted and printed, never skipped quietly.
const fs = require("fs");
const path = require("path");

const LIST = "data/basket-pilot-list.json", EXC = "docs/release/basket-match-exceptions.json", PRICES_DIR = "data/basket-pilot";
const FAMILY = { g: "g", kg: "g", ml: "ml", l: "ml", cl: "ml", ea: "ea" };
const FACTOR = { g: 1, kg: 1000, ml: 1, l: 1000, cl: 10, ea: 1 };
const STOP = new Set("the and in a an of with for original pack tin tins can cans bag bags litre litres g kg ml l cl x about to per".split());

const stem = w => (w.endsWith("es") && w.length > 4 ? w.slice(0, -2) : w.length > 3 ? w.replace(/s$/, "") : w);
const words = s => (String(s || "").toLowerCase().replace(/['’]/g, "").match(/[a-z]+/g) || []).map(stem);

// the size an item name states, as { v, fam } in g, ml or ea; null when it states none or says "about" or gives a range
function nameSize(name) {
  const s = String(name || "").toLowerCase();
  if (/\d\s*(?:kg|g|ml|litres?|l|cl)?\s*(?:to|-)\s*\d/.test(s)) return { skip: "range" };
  const about = /\babout\b/.test(s);
  let m = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|litres?|l|cl)\b/.exec(s);
  if (m) { const u = m[3].startsWith("litre") ? "l" : m[3]; return { v: Number(m[1]) * Number(m[2]) * FACTOR[u], fam: FAMILY[u], about }; }
  m = /(\d+(?:\.\d+)?)\s*(kg|g|ml|litres?|l|cl)\b/.exec(s);
  if (m) { const u = m[2].startsWith("litre") ? "l" : m[2]; return { v: Number(m[1]) * FACTOR[u], fam: FAMILY[u], about }; }
  m = /\b(?:pack|tin|box|bag)s? of (\d+)/.exec(s);
  if (m) return { v: Number(m[1]), fam: "ea", about };
  return null;
}
function cellSize(c) {
  if (!(c && c.sz > 0 && FAMILY[c.su])) return null;
  return { v: c.sz * FACTOR[c.su], fam: FAMILY[c.su] };
}

function components(cells) {                    // cells that carry barcodes, joined when they share one
  const names = Object.keys(cells).filter(s => Array.isArray(cells[s].ean) && cells[s].ean.length);
  const parent = Object.fromEntries(names.map(s => [s, s]));
  const find = s => (parent[s] === s ? s : (parent[s] = find(parent[s])));
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    if (cells[names[i]].ean.some(e => cells[names[j]].ean.includes(e))) parent[find(names[i])] = find(names[j]);
  }
  const groups = {};
  for (const s of names) (groups[find(s)] = groups[find(s)] || []).push(s);
  return Object.values(groups).sort((a, b) => b.length - a.length);
}

// the brand an item is named for: the first word of a title that at least two cells' titles start with
function brandOf(cells, group) {
  const first = group.map(s => words(cells[s].name)[0]).filter(Boolean);
  const count = {}; for (const w of first) count[w] = (count[w] || 0) + 1;
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 && !STOP.has(best[0]) ? best[0] : null;
}

// grade words (a different cut, grade, state or colour of the same kind of food): found in a cell's title and page address
const COLOURS = new Set(["red", "white or green", "yellow", "black"]), OILS = new Set(["sunflower oil", "vegetable oil", "olive oil", "rapeseed oil"]);
function gradeTokens(text, address) {
  const t = " " + String(text || "").toLowerCase().replace(/['’]/g, "").replace(/[-_/]+/g, " ") + " ", out = new Set();
  const has = re => re.test(t);
  if (has(/ fillets? /)) out.add("fillets");
  if (has(/ mini /)) out.add("mini");
  if (has(/ extra lean /)) out.add("extra lean");
  if (has(/ extra mature /)) out.add("extra mature");
  if (has(/ frozen /)) out.add("frozen");
  if (has(/ sliced /) && !address) out.add("sliced");                 // a title word only: shop aisle names in an address (grated-sliced-cheese) are not a product grade
  if (has(/ red /)) out.add("red");
  if (has(/ (white|green) /)) out.add("white or green");
  if (has(/ yellow /)) out.add("yellow");
  if (has(/ black /)) out.add("black");
  if (has(/ bavarian /)) out.add("bavarian");
  for (const o of ["sunflower", "vegetable", "olive", "rapeseed"]) if (has(new RegExp(" " + o + " oil "))) out.add(o + " oil");
  const fat = /(?:under |less than )?(\d+)\s*%\s*(?:fat)?/.exec(t); if (fat && /fat/.test(t)) out.add("fat " + fat[1] + "%");
  return out;
}

const SIZE_TOLERANCE = 0.05;                // one tolerance, "about" or not: a counted cell is within 5% of the size the item name states, a size-differs cell is not

const VALUE_WORD = /\b(just essentials|everyday essentials|essentials|hearty food|stockwell|smart price|basics|value range)\b/i;

function check(list, prices) {
  const fails = [], unchecked = { sizeNoCells: 0, sizeNotInName: 0, sizeRange: 0, brandUndetermined: 0 };
  const fail = (rule, it, shop, detail) => fails.push({ rule, n: it.n, shop: shop || null, detail });
  for (const it of list.items) {
    const cells = it.cells, shops = Object.keys(cells), ns = nameSize(it.name);
    // sizes
    const sizes = shops.map(s => ({ s, z: cellSize(cells[s]) })).filter(x => x.z);
    for (const fam of ["g", "ml", "ea"]) {
      const f = sizes.filter(x => x.z.fam === fam);
      if (f.length >= 2) {
        const lo = f.reduce((a, b) => (b.z.v < a.z.v ? b : a)), hi = f.reduce((a, b) => (b.z.v > a.z.v ? b : a));
        if (hi.z.v / lo.z.v > 10) fail("size-ratio", it, lo.s, `${lo.s} ${lo.z.v}${fam} against ${hi.s} ${hi.z.v}${fam}`);
      }
    }
    if (!ns) unchecked.sizeNotInName++;
    else if (ns.skip) unchecked.sizeRange++;
    else {
      const f = sizes.filter(x => x.z.fam === ns.fam);
      if (!f.length) unchecked.sizeNoCells++;
      else {
        const lo = Math.min(...f.map(x => x.z.v)), hi = Math.max(...f.map(x => x.z.v));
        const slack = ns.about ? 0.2 : 0.01;                // "about" allows 20% either side of the matched sizes; an exact size allows 1%
        if (ns.v < lo * (1 - slack) || ns.v > hi * (1 + slack)) fail("size-name", it, null, `name says ${ns.v}${ns.fam}, cells ${lo}${lo === hi ? "" : " to " + hi}${ns.fam}`);
      }
    }
    // against the item name first: counted cells must be near the named size, d cells must not be
    if (ns && !ns.skip) {
      const tol = SIZE_TOLERANCE;
      for (const s of shops) {
        const z = cellSize(cells[s]), q = cells[s].q;
        if (!z || z.fam !== ns.fam) continue;
        const gap = Math.abs(z.v - ns.v) / ns.v;
        if ((q === "s" || q === "o") && gap > tol) fail("size-cell", it, s, `counted at ${z.v}${z.fam}, ${(gap * 100).toFixed(1)}% from the named ${ns.v}${z.fam} (limit ${tol * 100}%)`);
        if (q === "d" && gap <= tol) fail("size-cell", it, s, `marked size differs but ${z.v}${z.fam} is within ${tol * 100}% of the named ${ns.v}${z.fam}`);
      }
    }
    // grade words: what one counted cell carries and another lacks (a colour or a fat percentage: where another counted cell carries a different one)
    const counted = shops.filter(s => cells[s].q === "s" || cells[s].q === "o"), nameTok = gradeTokens(it.name);
    if (counted.length >= 2) {
      const toks = Object.fromEntries(counted.map(s => [s, new Set([...gradeTokens(cells[s].name), ...gradeTokens(String(cells[s].url || "").split("/").slice(-3).join(" "), true)])]));
      for (const s of counted) for (const t of toks[s]) {
        if (nameTok.has(t)) continue;
        if (t === "frozen" && (it.g === "frozen" || /\bfrozen\b/i.test(it.name))) continue;                       // a frozen-aisle item: every cell is frozen, the name need not say so
        const family = t.startsWith("fat ") ? "fat" : COLOURS.has(t) ? "colour" : OILS.has(t) ? "oil" : null;
        const inFamily = u => (family === "fat" ? u.startsWith("fat ") : family === "colour" ? COLOURS.has(u) : OILS.has(u));
        const differs = family ? counted.some(o => o !== s && [...toks[o]].some(u => u !== t && inFamily(u))) : counted.some(o => o !== s && !toks[o].has(t));
        if (differs) fail("grade", it, s, `'${t}' here, ${family ? "a different " + (family === "fat" ? "fat percentage" : family === "oil" ? "oil" : "colour") + " at another counted cell" : "not in every counted cell"}, and not in the item name`);
      }
    }
    // same-product items: barcodes and brand
    if (it.kind === "s") {
      const groups = components(cells);
      if (groups.length > 1) fail("ean-conflict", it, null, "barcode groups: " + groups.map(g => g.join("+")).join(" | "));
      const main = groups[0] || [], brand = brandOf(cells, main.length ? main : shops);
      if (!brand && shops.some(s => !main.includes(s))) unchecked.brandUndetermined++;
      for (const s of shops) {
        if (main.includes(s) || !brand) continue;
        const hay = words(cells[s].name + " " + String(cells[s].url || "").split("/").pop().replace(/[-_]/g, " "));
        if (!hay.includes(brand)) fail("brand", it, s, `title and address omit '${brand}'`);
      }
    }
    // product type
    for (const s of shops) if (VALUE_WORD.test(cells[s].name) && cells[s].q !== "v") fail("value-tier", it, s, `'${(VALUE_WORD.exec(cells[s].name) || [])[1]}' in a cell marked ${cells[s].q}`);
    const fresh = shops.filter(s => /\bfresh\b/i.test(cells[s].name)), dried = shops.filter(s => /\b(dried|dry)\b/i.test(cells[s].name));
    if (fresh.length && dried.length) fail("fresh-dried", it, dried[0], `fresh at ${fresh.join(",")}, dried at ${dried.join(",")}`);
    // prices (advisory)
    if (prices) {
      const p = shops.map(s => ({ s, p: ((prices.cells[it.n] || {})[s] || {}).p, st: ((prices.cells[it.n] || {})[s] || {}).s })).filter(x => x.p > 0 && x.st === undefined);
      if (p.length >= 3) for (const x of p) {
        const o = p.filter(y => y !== x).map(y => y.p).sort((a, b) => a - b), med = o.length % 2 ? o[(o.length - 1) / 2] : (o[o.length / 2 - 1] + o[o.length / 2]) / 2;
        if (x.p > med * 2.5 || x.p < med * 0.4) fail("price-outlier", it, x.s, `${x.s} ${x.p}p against a median of ${med}p at the others`);
      }
    }
  }
  return { fails, unchecked };
}

// exceptions: [{ rule, n, shop (optional), reason }]. Returns what still fails, what was accepted, and exceptions that matched nothing.
function apply(result, exceptions) {
  const used = new Set(), left = [], accepted = [];
  for (const f of result.fails) {
    const i = exceptions.findIndex(e => e.rule === f.rule && e.n === f.n && (e.shop === undefined || e.shop === f.shop));
    if (i >= 0) { used.add(i); accepted.push(Object.assign({}, f, { reason: exceptions[i].reason })); } else left.push(f);
  }
  const stale = exceptions.filter((e, i) => !used.has(i));
  return { fails: left, accepted, stale, unchecked: result.unchecked };
}
function validateExceptions(ex) {
  if (!Array.isArray(ex)) throw new Error(`${EXC}: must be a list`);
  ex.forEach((e, i) => {
    if (!e || typeof e.rule !== "string" || !Number.isInteger(e.n) || typeof e.reason !== "string" || e.reason.trim().length < 12 || (e.shop !== undefined && typeof e.shop !== "string"))
      throw new Error(`${EXC}[${i}]: needs rule, n (integer) and a reason of at least 12 characters`);
  });
  return ex;
}
function readPrices(root) {
  const dir = path.join(root, PRICES_DIR), idx = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")), cells = {};
  for (const f of Object.values(idx.files || {})) Object.assign(cells, JSON.parse(fs.readFileSync(path.join(dir, f.file), "utf8")).cells);
  return { cells };
}

function run(root, withPrices) {
  const list = JSON.parse(fs.readFileSync(path.join(root, LIST), "utf8"));
  const ex = validateExceptions(JSON.parse(fs.readFileSync(path.join(root, EXC), "utf8")));
  return apply(check(list, withPrices ? readPrices(root) : null), ex);
}

module.exports = { check, apply, gradeTokens, validateExceptions, nameSize, cellSize, components, brandOf, run, readPrices, LIST, EXC };

if (require.main === module) {
  const a = process.argv.slice(2), root = a.includes("--root") ? a[a.indexOf("--root") + 1] : path.resolve(__dirname, "../..");
  let r;
  try { r = run(root, a.includes("--prices") || a.includes("--prices-strict")); } catch (e) { console.error(e.message); process.exit(2); }
  const strict = a.includes("--prices-strict");
  const advisory = r.fails.filter(f => f.rule === "price-outlier" && !strict);          // prices move daily: listed, never a failure unless --prices-strict
  r.fails = r.fails.filter(f => !advisory.includes(f));
  for (const f of advisory) console.log(`NOTE ${f.rule} n${f.n} ${f.shop}: ${f.detail}`);
  for (const f of r.fails) console.log(`FAIL ${f.rule} n${f.n}${f.shop ? " " + f.shop : ""}: ${f.detail}`);
  for (const e of r.stale) console.log(`STALE exception ${e.rule} n${e.n}${e.shop ? " " + e.shop : ""}: it matches no failure now (remove it)`);
  console.log(`basket matches: ${r.fails.length} failing, ${r.accepted.length} accepted exceptions, ${r.stale.length} stale; not judged: ${JSON.stringify(r.unchecked)}`);
  process.exit(r.fails.length || r.stale.length ? 1 : 0);
}
