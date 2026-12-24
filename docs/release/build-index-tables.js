#!/usr/bin/env node
"use strict";
// Writes the latest week's figures and the weekly table into the static HTML of the UK index page and the home page, so that a reader
// without JavaScript (most AI crawlers and page fetchers) gets the numbers and not dashes. The page scripts write the same cells again
// when they run.
//
//   node docs/release/build-index-tables.js [--root DIR]           write the cells
//   node docs/release/build-index-tables.js --check [--root DIR]   fail unless they equal a rebuild
//
// Input (read only): data/uk-shelf-price-index.json, the file the page itself reads. Run it after build-index-files.js, in the same commit.
// Only aggregate rows are used (headline, retailer, class). The cells are found by id; an id that is missing or found twice stops the build.
// The markup is that of the page script (row, catRow and the archive groups). No network, no clock.
const fs = require("fs"), path = require("path");

const SRC = "data/uk-shelf-price-index.json", INDEX = "shelf-price-index/index.html", HOME = "index.html";
const NAMES = { tesco: "Tesco", sainsburys: "Sainsbury's", asda: "Asda", aldi: "Aldi" };
const SKIPPED = "2026-W41", NEW_BASE = "2026-W42", WEEK = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
const isNum = v => typeof v === "number" && isFinite(v);
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const level = v => (isNum(v) ? v.toFixed(1) : "—");
const delta = v => (isNum(v) ? { text: (v > 0 ? "+" : "") + v.toFixed(2) + "%", cls: v > 0.05 ? "up" : v < -0.05 ? "down" : "flat" } : { text: "—", cls: "flat" });
const count = v => (isNum(v) ? String(v) : "—");
const cell = (v, cls) => { const d = delta(v); return `<td class="num${cls ? " " + cls : ""}"><span class="chip-delta ${d.cls}">${d.text}</span></td>`; };
const row = (label, r, bar) => `<tr><td>${esc(label)}</td><td class="num">${level(r.level)}</td>${cell(r.weekOnWeekPct)}${bar ? "<td></td>" : ""}${cell(r.fourWeekPct, "col-w4")}<td class="num">${count(r.matched)}</td></tr>`;

function load(root) {
  const items = JSON.parse(fs.readFileSync(path.join(root, SRC), "utf8"));
  if (!Array.isArray(items)) throw new Error(`${SRC}: not an array`);
  const base = {};
  for (const m of items.filter(r => r.recordType === "meta")) { if (!WEEK.test(m.vintage) || !WEEK.test(m.base)) throw new Error(`${SRC}: a meta item has a bad week or base`); base[m.vintage] = m.base; }
  const heads = items.filter(r => r.recordType === "headline").sort((a, b) => (a.vintage < b.vintage ? -1 : 1));
  if (!heads.length || new Set(heads.map(h => h.vintage)).size !== heads.length) throw new Error(`${SRC}: expected one headline row per week`);
  for (const h of heads) if (!base[h.vintage] || !isNum(h.level)) throw new Error(`${SRC}: ${h.vintage} has no base or no level`);
  const last = heads[heads.length - 1], of = t => items.filter(r => r.recordType === t && r.vintage === last.vintage);
  const retailers = of("retailer").sort((a, b) => (a.retailer < b.retailer ? -1 : 1));
  if (retailers.length !== 4 || retailers.some(r => !NAMES[r.retailer])) throw new Error(`${SRC}: ${last.vintage} does not have the four retailer rows`);
  return { base, heads, last, retailers, classes: of("class").sort((a, b) => (a.class < b.class ? -1 : 1)) };
}

function archiveRows({ base, heads }) {
  const out = [], group = t => out.push(`<tr class="grp"><td colspan="5">${t}</td></tr>`);
  const bases = [...new Set(heads.map(h => base[h.vintage]))].sort().reverse();
  let skipped = false;
  const skip = () => { if (!skipped) out.push(`<tr class="skipped"><td>${SKIPPED}</td><td colspan="4">Skipped: no complete data. <a href="/notices/w41-skipped/">See the notice</a>.</td></tr>`); skipped = true; };
  for (const b of bases) {
    const weeks = heads.filter(h => base[h.vintage] === b), first = weeks[0].vintage, end = weeks[weeks.length - 1].vintage;
    if (end < SKIPPED) skip();
    group(b < NEW_BASE || b !== bases[0] ? `Closed series (${first === end ? first : `${first} to ${end}`}): base 100 at ${b}` : `New series (from ${first}): base 100 at ${b}`);
    for (const h of weeks.slice().reverse()) out.push(row(h.vintage, h));
  }
  skip();
  return out.join("");
}

// Replaces the content of the one element with this id; cls, when given, replaces its class.
function fill(html, tag, id, inner, cls) {
  const re = new RegExp(`(<${tag}\\b[^>]*\\bid="${id}"[^>]*>)([\\s\\S]*?)(</${tag}>)`, "g"), n = (html.match(new RegExp(`\\bid="${id}"`, "g")) || []).length;
  if (n !== 1 || (html.match(re) || []).length !== 1) throw new Error(`expected exactly one <${tag} id="${id}">`);
  return html.replace(re, (m, a, b, c) => (cls === undefined ? a : a.replace(/class="[^"]*"/, `class="${cls}"`)) + inner + c);
}

function build(root) {
  const d = load(root), h = d.last, w = delta(h.weekOnWeekPct), f = delta(h.fourWeekPct), out = new Map();
  const read = rel => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
  let p = read(INDEX);
  p = fill(p, "div", "level", level(h.level));
  p = fill(p, "div", "wow", w.text, "delta " + w.cls);
  p = fill(p, "div", "w4", f.text, "delta " + f.cls);
  p = fill(p, "tbody", "retailer-rows", d.retailers.map(r => row(NAMES[r.retailer], r)).join(""));
  p = fill(p, "tbody", "category-rows", d.classes.map(r => row(r.class.replace(/-/g, " ").replace(/^./, c => c.toUpperCase()), r, true)).join(""));
  p = fill(p, "tbody", "archive-rows", archiveRows(d));
  out.set(INDEX, p);
  let q = read(HOME);
  q = fill(q, "span", "live-week", h.vintage);
  q = fill(q, "div", "live-level", level(h.level));
  q = fill(q, "span", "live-wow", w.text, "chip-delta " + w.cls);
  q = fill(q, "span", "live-matched", isNum(h.matched) ? h.matched.toLocaleString("en-GB") : "—");
  out.set(HOME, q);
  return out;
}

const stale = root => [...build(root)].filter(([rel, text]) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n") !== text).map(([rel]) => rel);

module.exports = { build, stale, archiveRows, row };

if (require.main === module) {
  const a = process.argv.slice(2), i = a.indexOf("--root"), root = i >= 0 ? a[i + 1] : path.join(__dirname, "../..");
  if (a.includes("--check")) {
    const bad = stale(root);
    if (bad.length) { console.error(`not the figures of ${SRC}: ${bad.join(", ")}; run node docs/release/build-index-tables.js`); process.exit(1); }
    console.log("the static index figures match the index file");
  } else for (const [rel, text] of build(root)) {
    const p = path.join(root, rel), crlf = fs.readFileSync(p, "utf8").includes("\r\n");
    fs.writeFileSync(p, crlf ? text.replace(/\n/g, "\r\n") : text);
    console.log("wrote", rel);
  }
}
