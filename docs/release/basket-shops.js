#!/usr/bin/env node
"use strict";
// The one place that says which shops /basket/ compares and what they are called. The names, the order, the card schemes and the shops named as NOT compared stand in
// assets/basket.js (the browser needs them there); everything that builds text for the page reads them from here, so no script has its own list of names.
//
//   node docs/release/basket-shops.js --places [--root DIR]   every line of the site outside /basket/ that links to /basket/ or says Basket check, and names shops (the lines to look at when a
//                                                            shop joins or leaves), and which of them do not name the shops compared today
//
// A shop that joins: 1. assets/basket.js (ALL_SHOPS and NAME in the order of the alphabet, SHARE_ORDER at the END, HOST, SCHEME if we show its card price) and the
// page's words for the shops that are not compared; 2. READ below; 3. the daily builder (SHOPS) and the installed daily job, which pins it (their own reviewed change), BEFORE the shop is on the list;
// 4. basket-shop-sentences.json: the sentences on other pages, found with the command below; 5. basket-add-shop.js SHOP CELLS.json puts the products on the list,
// turns those sentences and rebuilds the page; 6. data/basket-example.json: its totals stay at the shops it was read at, until a person decides on the example list.
const fs = require("fs");
const path = require("path");
const B = require("../../assets/basket.js");

// How each shop is read: "none" = no store chosen, "fixed" = one fixed store or service area.
// A shop may stand here before it is shown: only the shops of the list file are named on the pages.
const READ = { tesco: "none", sainsburys: "none", morrisons: "none", ...Object.fromEntries(B.FIXED_STORE.map(s => [s, "fixed"])) };   // the fixed ones stand in assets/basket.js, which says so on the page too
const ALL = B.ALL_SHOPS, NAME = B.NAME, SCHEME = B.SCHEME, NOT_COMPARED = B.NOT_COMPARED;
const WORD = ["no", "one", "two", "three", "four", "five", "six"];
const join = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
// the shops of the list file, less those taken off: a shop the script knows is not shown before the list names it
const shown = list => ALL.filter(s => (!list.shops || list.shops.includes(s)) && !(list.removedShops || []).includes(s));

// Text pages that are not built from this module and name shops in a sentence about the basket page.
const SKIP = new Set([".git", "docs", "node_modules", "assets", "data", "basket", "_held", "_template"]);
function pages(root, dir = "") {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (e.isDirectory()) { if (!dir && SKIP.has(e.name)) continue; out.push(...pages(root, dir ? `${dir}/${e.name}` : e.name)); }
    else if (e.name === "index.html" || (!dir && e.name === "llms.txt")) out.push(dir ? `${dir}/${e.name}` : e.name);
  }
  return out;
}
function places(root, list) {
  const want = shown(list).map(s => NAME[s]), known = [...new Set([...Object.values(NAME), ...NOT_COMPARED])], out = [];
  for (const f of pages(root)) fs.readFileSync(path.join(root, f), "utf8").split("\n").forEach((l, i) => {
    if (!/(href="\/basket\/"|data\.yappman\.com\/basket\/|Basket check)/.test(l) || /class="mi"/.test(l)) return;                         // the menu entry names no shop
    const t = l.replace(/&rsquo;|\u2019/g, "'").replace(/<a [^>]*apify\.com[\s\S]*?<\/a>/g, " ").replace(/<[^>]*>/g, " "), named = known.filter(n => t.includes(n));
    if (named.length) out.push({ where: `${f}:${i + 1}`, named, missing: want.filter(n => !named.includes(n)), extra: named.filter(n => !want.includes(n)), text: t.trim() });
  });
  return out;
}

module.exports = { ALL, NAME, SCHEME, NOT_COMPARED, READ, WORD, join, shown, places };

if (require.main === module) {
  const args = process.argv.slice(2), i = args.indexOf("--root"), root = i >= 0 ? args.splice(i, 2)[1] : ".";
  if (args.length !== 1 || args[0] !== "--places") { console.error("usage: basket-shops.js --places [--root DIR]"); process.exit(2); }
  const list = JSON.parse(fs.readFileSync(path.join(root, "data/basket-pilot-list.json"), "utf8"));
  for (const p of places(root, list)) console.log(`${p.where}: names ${p.named.join(", ")}${p.missing.length ? `; does not name ${p.missing.join(", ")}` : ""}`);
}
