#!/usr/bin/env node
"use strict";
// The one fixed example list on /basket/: its total at each shop, one Wednesday a week, as plain text in the page (readable without JavaScript).
//
//   node docs/release/build-basket-example.js --update [--root DIR]        add every finished week that is not in the file yet, then run build-basket-page.js
//   node docs/release/build-basket-example.js --verify [--root DIR]        work every stored week out again from git and compare
//   node docs/release/build-basket-example.js --age YYYY-MM-DD [--root DIR]  fail if the newest week is more than 9 days before that date
//
// Why weekly and not daily: the daily job pushes data files only and never the page, so a daily figure in the page would be wrong the next morning. The figures are
// therefore a snapshot with its own date, kept in data/basket-example.json, and the page never calls them today's. If nobody runs --update, the page goes on showing the
// last Wednesday with its date; if the daily job did not run on a Wednesday, the Thursday or Friday read of that week is taken, with its own date; if there is none, the
// week has no row. A figure is never carried over to another date.
//
// Source: the daily price files already published in this repository (data/basket-pilot.json and data/basket-pilot/), read from its git history. No network, no clock.
// A week's total covers only the items priced and counted at EVERY shop that day, for the very products named in the file ("products"); a replaced product stops counting
// until a person changes the file. The daily job, its builder and its files are not touched.
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const shops = require("./basket-shops.js");

const FILE = "data/basket-example.json", LIST = "data/basket-pilot-list.json";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHOW = 12;                                                   // weeks in the page's table; the file keeps them all
const WHY = { x: "no price read", h: "match being checked", n: "no price shown" };
const day = d => { const t = new Date(d + "T00:00:00Z"); if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(t) || t.toISOString().slice(0, 10) !== d) throw new Error(`bad date "${d}"`); return t; };
const longDay = d => { const t = day(d); return `${DAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
const monday = d => { const t = day(d); t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7); return t.toISOString().slice(0, 10); };
const pounds = p => `&pound;${(p / 100).toFixed(2)}`;
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&rsquo;");

function load(root) {
  const p = path.join(root, FILE);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
}

// What is wrong with the file, as sentences. An empty list means it can be shown.
function problems(ex, list) {
  const bad = [], byN = new Map(list.items.map(i => [i.n, i])), all = [...ex.items, ...ex.apart];
  if (ex.schema !== 1 || !ex.items.length || !Array.isArray(ex.weeks) || !ex.weeks.length) return ["not the expected shape"];
  if (new Set(all).size !== all.length) bad.push("an item is named twice");
  for (const n of all) if (!byN.has(n)) bad.push(`item ${n} is not on the list of the page`);
  let last = "9999-99-99", lastMonday = "";
  for (const w of ex.weeks) {
    const wd = day(w.date).getUTCDay();
    if (wd < 3 || wd > 5) bad.push(`${w.date} is not a Wednesday, Thursday or Friday`);
    if (w.date >= last || monday(w.date) === lastMonday) bad.push(`${w.date}: weeks must be newest first, one a week`);
    last = w.date; lastMonday = monday(w.date);
    if (!Number.isInteger(w.items) || w.items < 1 || w.items > ex.items.length) bad.push(`${w.date}: bad item count`);
    if (Object.keys(w.totals).length < 2 || Object.values(w.totals).some(t => !Number.isInteger(t) || t <= 0)) bad.push(`${w.date}: bad totals`);
  }
  return bad;
}

// ---- one day of the published price files, from git -----------------------------------------------------------------------------------
function git(root, args) { const r = cp.spawnSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 ? r.stdout : null; }
function dayAt(root, commit) {
  const read = f => { const t = git(root, ["show", `${commit}:${f}`]); return t === null ? null : JSON.parse(t); };
  const one = read("data/basket-pilot.json"), index = read("data/basket-pilot/index.json"), list = read(LIST);
  if (!list || !(index || one)) return null;
  const cells = { ...(one ? one.cells : {}) };
  if (index) for (const g of list.groups) { const a = read(`data/basket-pilot/${g.id}.json`); if (a) Object.assign(cells, a.cells); }
  const head = index || one;
  return { date: head.readTo.slice(0, 10), asOf: head.asOf || null, cells, list };
}
// the first finished read of every week, Wednesday to Friday: { Monday of the week: day }
function weeksInGit(root, skip) {
  const log = git(root, ["log", "--reverse", "--format=%H", "--", "data/basket-pilot.json", "data/basket-pilot/index.json"]);
  if (!log) throw new Error("no git history of the price files here");
  const out = new Map();
  for (const c of log.split("\n").filter(Boolean)) {
    const t = git(root, ["show", `${c}:data/basket-pilot/index.json`]) || git(root, ["show", `${c}:data/basket-pilot.json`]);
    if (!t) continue;
    const d = JSON.parse(t).readTo.slice(0, 10), m = monday(d), wd = day(d).getUTCDay();
    if (wd < 3 || wd > 5 || skip.has(m) || (out.has(m) && out.get(m).date !== d)) continue;
    const got = dayAt(root, c); if (got) out.set(m, got);                        // a later commit of the same day (a correction) replaces the earlier one
  }
  return out;
}

// One week: the total of the items counted at every shop, and what was not. d is a day of dayAt.
function week(ex, d, shown) {
  const byN = new Map(d.list.items.map(i => [i.n, i]));
  const why = (n, s) => {
    const pin = byN.get(n) && byN.get(n).cells[s], c = (d.cells[n] || {})[s];
    if (d.asOf && String(d.asOf[s] || "").slice(0, 10) !== d.date) return "x";                                          // that shop was not read on this date
    if (!pin || pin.id !== ex.products[n][s] || !"so".includes(pin.q)) return "h";                                       // not the product named in the file, or not a counted match
    return c && c.p ? "" : (c && WHY[c.s] ? c.s : "x");
  };
  const gaps = n => Object.fromEntries(shown.map(s => [s, why(n, s)]).filter(x => x[1]));
  const counted = ex.items.filter(n => !Object.keys(gaps(n)).length), cell = (n, s) => d.cells[n][s];
  const count = f => Object.fromEntries(shown.map(s => [s, counted.filter(n => f(cell(n, s))).length]).filter(x => x[1]));
  const w = { date: d.date, items: counted.length, totals: Object.fromEntries(shown.map(s => [s, counted.reduce((t, n) => t + cell(n, s).p, 0)])), member: count(c => c.m), outOfStock: count(c => c.o === 2) };
  const notCounted = [...ex.items.filter(n => !counted.includes(n)), ...ex.apart].map(n => ({ n, at: gaps(n) }));
  return { week: w, notCounted };
}

// The shops of the example list: those shown today that the file names a product at. A shop that joined the page after the list was fixed is not one of them: counting it
// would leave no item priced at every shop, and no week would ever be added again.
const shopsIn = (ex, list) => shops.shown(list).filter(s => Object.values(ex.products).some(p => p[s]));

function update(root) {
  const ex = load(root); if (!ex) throw new Error(`${FILE} is missing`);
  const list = JSON.parse(fs.readFileSync(path.join(root, LIST), "utf8")), shown = shopsIn(ex, list);
  const found = [...weeksInGit(root, new Set(ex.weeks.map(w => monday(w.date)))).values()].sort((a, b) => a.date < b.date ? 1 : -1);
  const made = found.map(d => week(ex, d, shown)).filter(m => m.week.items > 0);
  if (made.length) {
    ex.weeks = [...made.map(m => m.week), ...ex.weeks].sort((a, b) => a.date < b.date ? 1 : -1);
    if (ex.weeks[0].date === made[0].week.date) ex.notCounted = made[0].notCounted;
  }
  const bad = problems(ex, list); if (bad.length) throw new Error(`${FILE}: ${bad.join("; ")}`);
  return { ex, added: made.map(m => m.week.date) };
}
// "commit", "weeks and items a line each": small diffs
function dump(ex) {
  const { weeks, products, notCounted, ...rest } = ex, lines = a => a.map(x => "    " + JSON.stringify(x)).join(",\n");
  return `${JSON.stringify(rest, null, 2).slice(0, -2)},\n  "products": {\n${Object.entries(products).map(([n, p]) => `    "${n}": ${JSON.stringify(p)}`).join(",\n")}\n  },\n  "notCounted": [\n${lines(notCounted)}\n  ],\n  "weeks": [\n${lines(weeks)}\n  ]\n}\n`;
}
function verify(root) {
  const ex = load(root), list = JSON.parse(fs.readFileSync(path.join(root, LIST), "utf8")), bad = problems(ex, list), found = weeksInGit(root, new Set());
  ex.weeks.forEach((w, i) => {
    const d = found.get(monday(w.date));
    if (!d) { bad.push(`${w.date}: that read is not in the git history here`); return; }
    const m = week(ex, d, Object.keys(w.totals));
    if (JSON.stringify(m.week) !== JSON.stringify(w)) bad.push(`${w.date}: the stored figures are not what the published prices give`);
    if (i === 0 && JSON.stringify(m.notCounted) !== JSON.stringify(ex.notCounted)) bad.push(`${w.date}: the items not counted differ`);
  });
  return bad;
}

// Taking a shop off the page (basket-remove-shop.js): nothing of it stays in the file.
function withoutShop(ex, shop) {
  const cut = o => { const c = { ...o }; delete c[shop]; return c; };
  return { ...ex, products: Object.fromEntries(Object.entries(ex.products).map(([n, p]) => [n, cut(p)])), notCounted: ex.notCounted.map(x => ({ n: x.n, at: cut(x.at) })), weeks: ex.weeks.map(w => ({ ...w, totals: cut(w.totals), member: cut(w.member), outOfStock: cut(w.outOfStock) })) };
}

// ---- the section of the page ----------------------------------------------------------------------------------------------------------
function html(ex, list) {
  const bad = problems(ex, list); if (bad.length) throw new Error(`${FILE}: ${bad.join("; ")}`);
  const shown = shopsIn(ex, list), later = shops.shown(list).filter(s => !shown.includes(s)), N = s => esc(shops.NAME[s]), byN = new Map(list.items.map(i => [i.n, i])), name = n => esc(byN.get(n).name.replace(/^./, c => c.toLowerCase()));
  const rows = ex.weeks.slice(0, SHOW), w = rows[0], total = ex.items.length, same = ex.items.filter(n => byN.get(n).kind === "s").length, date = longDay(w.date);
  const cell = (x, s) => x.totals[s] ? pounds(x.totals[s]) : "no total";
  const per = (o, f) => shops.join(shown.filter(s => o[s]).map(s => f(s, o[s])));
  const n1 = (k, one, many) => k === 1 ? `1 ${one}` : `${k} ${many}`;
  const member = per(w.member, (s, k) => `${N(s)} also showed a lower ${esc(shops.SCHEME[s])} on ${n1(k, "item", "items")}`), oos = per(w.outOfStock, (s, k) => `${N(s)} ${k}`);
  const partial = rows.filter(x => x.items < total);
  const left = ex.notCounted.map(x => { const at = shown.filter(s => x.at[s]); return `<li>${esc(byN.get(x.n).name)}: ${at.length ? at.map(s => `${N(s)}, ${WHY[x.at[s]]}`).join("; ") : "priced at every shop on that date, but not in every earlier week"}</li>`; });
  return `<section id="bk-example" aria-labelledby="bk-example-h">
<h2 id="bk-example-h">The list and its totals</h2>
<p>The same ${total} items every week, one of each: ${n1(same, "is", "are")} the same branded product at each shop and ${n1(total - same, "is", "are")} each shop&rsquo;s own comparable own-label. Regular prices, without a loyalty card. <strong>Prices read on ${date}:</strong> ${w.items < total ? `for the ${w.items} of these ${total} items priced at every shop on that date` : "for this list, on that date"}, the total was ${shops.join(shown.map(s => `${cell(w, s)} at ${N(s)}`))}.</p>
<div class="table-wrap" tabindex="0" role="region" aria-labelledby="bk-example-c">
<table>
<caption id="bk-example-c">Total of our fixed list of ${total} items at each shop, regular prices without a loyalty card, by the date the prices were read${ex.weeks.length > SHOW ? ` (the newest ${SHOW} weeks)` : ""}</caption>
<thead><tr><th scope="col">Prices read on</th>${shown.map(s => `<th scope="col">${N(s)}</th>`).join("")}<th scope="col">Items counted</th></tr></thead>
<tbody>
${rows.map(x => `<tr><th scope="row">${longDay(x.date)}</th>${shown.map(s => `<td>${cell(x, s)}</td>`).join("")}<td>${x.items} of ${total}</td></tr>`).join("\n")}
</tbody>
</table>
</div>
<p class="meta">The shops are in alphabetical order; the order is not a ranking. These totals are for this list on these dates only. Another list can come out differently, so they do not show which shop is lowest overall.${partial.length ? " A week in which fewer items were counted cannot be compared with the others." : ""}</p>
<p class="meta">Which product and size we count at each shop, and where each shop&rsquo;s prices were read, is under <a href="/basket/prices/#how-this-works">How this works</a>.</p>
<p><strong>These are not today&rsquo;s prices.</strong> We add a row when we update this page, at most one a week, from the Wednesday morning read (or the next read that week if there was none). If the newest date above is old, no newer week has been added. The <a href="/basket/">Basket check</a> uses our newest daily read.</p>
<p><strong>On the list:</strong> ${ex.items.map(name).join("; ")}.</p>
<p><strong>How the list was made.</strong> We took the items of our original 98 that we match at every shop in the same pack size: ${ex.items.length + ex.apart.length} items. The ${total} on the list had a price we could count at every shop at every weekly read from ${longDay(ex.from)} to ${longDay(ex.to)}; we fixed the list on ${longDay(ex.fixedOn)}. No item was put on or left off for its price.${later.length ? ` We added ${shops.join(later.map(N))} to the Basket check after this list was fixed, so ${later.length > 1 ? "they are" : "it is"} not on this list.` : ""} ${n1(same, "item is", "items are")} the same branded product at each shop; ${n1(total - same, "is", "are")} each shop&rsquo;s own comparable own-label. The list is not a typical week&rsquo;s shop.</p>
${left.length ? `<p><strong>Left out, and the shop where we had no price to count on ${date}</strong> (this does not mean that the shop does not sell it):</p>\n<ul>\n${left.join("\n")}\n</ul>\n` : ""}<p class="meta">Prices are for one item without a loyalty card, and a temporary price cut is included. Multi-buy offers are not applied.${member ? ` On ${date}, ${member}; those are not in the totals.` : ""}${oos ? ` Some products were shown as out of stock that day (${oos}); their prices are counted.` : ""}</p>
</section>
`;
}

module.exports = { HEADING: "Supermarket prices week by week: one example list", FILE, load, shopsIn, problems, update, verify, week, withoutShop, html, dump, longDay, monday, dayAt };

if (require.main === module) {
  const args = process.argv.slice(2), i = args.indexOf("--root"), root = i >= 0 ? args.splice(i, 2)[1] : ".";
  try {
    if (args.length === 1 && args[0] === "--update") {
      const { ex, added } = update(root), p = path.join(root, FILE), t = p + ".tmp";
      fs.writeFileSync(t, dump(ex)); fs.renameSync(t, p);
      console.log(added.length ? `added ${added.join(", ")}; now run node docs/release/build-basket-page.js` : "no new week in the git history here; nothing added");
    } else if (args.length === 1 && args[0] === "--verify") {
      const bad = verify(root); if (bad.length) throw new Error(bad.join("; ")); console.log("every stored week is what the published prices give");
    } else if (args.length === 2 && args[0] === "--age") {
      const newest = load(root).weeks[0].date, age = (day(args[1]) - day(newest)) / 86400000;
      if (age > 9) throw new Error(`the newest week is ${newest}, ${age} days before ${args[1]}: run --update and rebuild the page`); console.log(`newest week ${newest}, ${age} days old`);
    } else { console.error("usage: build-basket-example.js --update | --verify | --age YYYY-MM-DD [--root DIR]"); process.exit(2); }
  } catch (e) { console.error("STOPPED. " + e.message); process.exit(1); }
}
