#!/usr/bin/env node
"use strict";
// Builds /data-status/ ("Data status"): one row per dataset with its latest week or month, the sources it covers, how often it is
// updated, its licence and where to get it.
//
//   node docs/release/build-data-status-page.js [--root DIR]         write the page
//   node docs/release/build-data-status-page.js --check [--root DIR]   fail unless the page equals a rebuild
//
// Inputs (read only, all files already in this repo and read by the other build scripts):
//   data/uk-shelf-price-index.json, data/au-shelf-price-index.json   latest week, publish date, retailers, licence (meta item)
//   data/christmas-basket.json                                       latest week, "as of" date, retailers
//   data/driving-test-waits/driving-test-waits-latest.json, data/sold-prices/district-medians-latest.json,
//   data/rental-yield/rental-yield-latest.json                       month, release, licence, attribution
// and the dataset pages themselves, which are only checked (a linked page must exist; a stated rhythm, licence or DOI must appear on
// the page that is its source, or the build stops). No network, no clock, no prices, no product names, no counts of products.
// Weekly or monthly resolution, not real time. A date is the day the figures were published or read, never a statement of health.
const fs = require("fs");
const path = require("path");
const pageHead = require("./page-head.js");
const { setActive } = require("./site-template.js");

const OUT = "data-status/index.html";
const TEMPLATE = "notices/w41-skipped/index.html";
const SITE = "https://data.yappman.com";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const AU_CONCEPT_DOI = "10.5281/zenodo.24832805";
const NAMES = { tesco: "Tesco", sainsburys: "Sainsbury's", asda: "Asda", aldi: "Aldi", woolworths: "Woolworths", aldi_au: "Aldi Australia" };
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const longDate = d => { const [y, m, dd] = d.split("-").map(Number); return `${dd} ${MONTHS[m - 1]} ${y}`; };
const monthName = m => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const list = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];

const readJson = (root, f) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), "utf8")); } catch (e) { throw new Error(`${f}: cannot be read as JSON (${e.code || e.message})`); } };
const readPage = (root, rel) => { const p = path.join(root, rel, "index.html"); if (!fs.existsSync(p)) throw new Error(`a linked page does not exist: /${rel}/`); return fs.readFileSync(p, "utf8"); };
const needsOn = (root, rel, re, what) => { if (!re.test(readPage(root, rel))) throw new Error(`/${rel}/ does not state ${what}, so this page may not either`); };
const day = (v, where) => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || "")); if (!m || isNaN(new Date(m[1] + "T00:00:00Z")) || new Date(m[1] + "T00:00:00Z").toISOString().slice(0, 10) !== m[1]) throw new Error(`${where}: no valid date`); return m[1]; };

// Weekly index: newest meta item.
function weeklyIndex(root, file, pageRel, label, pausedRhythm) {
  const items = readJson(root, file);
  if (!Array.isArray(items)) throw new Error(`${file}: not an array`);
  const metas = items.filter(r => r && r.recordType === "meta");
  if (!metas.length) throw new Error(`${file}: no meta item`);
  for (const m of metas) if (typeof m.vintage !== "string" || !WEEK_RE.test(m.vintage)) throw new Error(`${file}: a meta item has no valid week`);
  metas.sort((a, b) => (a.vintage < b.vintage ? -1 : a.vintage > b.vintage ? 1 : 0));
  const m = metas[metas.length - 1];
  if (!Array.isArray(m.retailers) || !m.retailers.length || !m.retailers.every(r => NAMES[r])) throw new Error(`${file}: retailers missing or not named in this script`);
  if (typeof m.license !== "string" || !m.license) throw new Error(`${file}: no licence`);
  if (!WEEK_RE.test(m.base || "")) throw new Error(`${file}: no valid base week`);
  const when = day(m.publishedAt, file);
  needsOn(root, pageRel, /Weekly index/, "that it is a weekly index");
  if (pausedRhythm) needsOn(root, pageRel, /paused/i, "that the index is paused");           // the rhythm below says so, so the page must still say it
  needsOn(root, pageRel, new RegExp(m.license.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `the licence ${m.license}`);
  return { label, page: pageRel, latest: `Week ${m.vintage}, published ${longDate(when)}`, extra: `Base 100 at ${m.base}.`, sources: list(m.retailers.map(r => NAMES[r])), rhythm: pausedRhythm || "Weekly", licence: m.license, extraLicence: "" };
}

function christmas(root) {
  const f = readJson(root, "data/christmas-basket.json");
  if (!f || !Array.isArray(f.weeks) || !f.weeks.length) throw new Error("data/christmas-basket.json: no weeks");
  const w = f.weeks[f.weeks.length - 1];
  if (!WEEK_RE.test(w.week || "") || !w.byRetailer || typeof w.byRetailer !== "object") throw new Error("data/christmas-basket.json: the last week is malformed");
  const asOf = day(w.asOf, "data/christmas-basket.json");
  const ids = Object.keys(w.byRetailer);
  if (!ids.length || !ids.every(r => NAMES[r])) throw new Error("data/christmas-basket.json: a retailer is not named in this script");
  needsOn(root, "christmas-basket", /weekly totals/, "weekly totals");
  needsOn(root, "christmas-basket", /CC BY 4\.0/, "the licence CC BY 4.0");
  return { label: "UK Christmas dinner basket", page: "christmas-basket", latest: `Week ${w.week}, read on ${longDate(asOf)}`, extra: "", sources: list(ids.map(r => NAMES[r])), rhythm: "Ended 24 December 2026", licence: "CC BY 4.0", extraLicence: "" };
}

function monthly(root, file, pageRel, label, sources, sourceNeedles, release) {
  const f = readJson(root, file);
  if (!MONTH_RE.test(f.month || "")) throw new Error(`${file}: no valid month`);
  if (typeof f.licence !== "string" || !f.licence) throw new Error(`${file}: no licence`);
  const att = JSON.stringify(f.attribution || "");
  for (const n of sourceNeedles) if (!att.includes(n)) throw new Error(`${file}: the attribution does not name ${n}`);
  needsOn(root, pageRel, /monthly|each month/i, "that it is monthly");
  needsOn(root, pageRel, /Open Government Licence/, "the Open Government Licence");
  return { label, page: pageRel, latest: `${monthName(f.month)}${release(f)}`, extra: "", sources, rhythm: "Monthly", licence: f.licence, extraLicence: "The attribution line is in the file and on the page." };
}

function absFood(root) {
  const f = readJson(root, "data/au-abs-food-cpi.json"), m = f.meta || {};
  if (!MONTH_RE.test(m.lastMonth || "")) throw new Error("data/au-abs-food-cpi.json: no valid month");
  if (typeof m.licence !== "string" || !m.licence) throw new Error("data/au-abs-food-cpi.json: no licence");
  if (!String(m.attribution || "").includes("Australian Bureau of Statistics")) throw new Error("data/au-abs-food-cpi.json: the attribution does not name the Australian Bureau of Statistics");
  const read = day(m.retrievedAt, "data/au-abs-food-cpi.json");
  needsOn(root, "au-food-prices", /updated after each release/, "that it is updated after each ABS release");
  needsOn(root, "au-food-prices", /CC BY 4\.0/, "the licence CC BY 4.0");
  return { label: "Australia food prices (ABS CPI)", page: "au-food-prices", latest: `${monthName(m.lastMonth)}, read from the ABS on ${longDate(read)}`, extra: "", sources: "Australian Bureau of Statistics (ABS), Consumer Price Index, Australia", rhythm: "Monthly, after each ABS release", licence: m.licence, extraLicence: "The attribution line is in the file and on the page. Yappman Data is not affiliated with the ABS." };
}

function load(root) {
  const rows = [
    weeklyIndex(root, "data/uk-shelf-price-index.json", "shelf-price-index", "UK Online Shelf-Price Index"),
    weeklyIndex(root, "data/au-shelf-price-index.json", "au-shelf-price-index", "AU Online Shelf-Price Index", "Paused since 9 December 2026 (Woolworths unavailable)"),
    christmas(root),
    absFood(root),
    monthly(root, "data/driving-test-waits/driving-test-waits-latest.json", "driving-test-wait-index", "Driving test waits by test centre", "Driver and Vehicle Standards Agency (DVSA) figures, Great Britain", ["Driver and Vehicle Standards Agency"], f => {
      if (!DATE_RE.test(f.vintage || "")) throw new Error("driving-test-waits-latest.json: no valid release date"); return `, from the DVSA release of ${longDate(f.vintage)}`; }),
    monthly(root, "data/sold-prices/district-medians-latest.json", "sold-prices", "Median sold prices by postcode district", "HM Land Registry price paid data, England and Wales", ["HM Land Registry"], f => {
      if (!MONTH_RE.test(f.periodFrom || "") || !MONTH_RE.test(f.periodTo || "")) throw new Error("district-medians-latest.json: no valid period"); return `, sales from ${monthName(f.periodFrom)} to ${monthName(f.periodTo)}`; }),
    monthly(root, "data/rental-yield/rental-yield-latest.json", "rental-yield", "Gross rental yield by local authority", "HM Land Registry sales and the ONS Price Index of Private Rents, England and Wales", ["HM Land Registry", "Office for National Statistics"], f => {
      if (!MONTH_RE.test(f.periodFrom || "") || !MONTH_RE.test(f.periodTo || "")) throw new Error("rental-yield-latest.json: no valid period"); return `, sales from ${monthName(f.periodFrom)} to ${monthName(f.periodTo)}`; }),
  ];
  // where-to-get lists are fixed text that points only at pages of this site, plus the AU concept DOI which its page must carry
  needsOn(root, "au-shelf-price-index", new RegExp(AU_CONCEPT_DOI.replace(/\./g, "\\.")), `the concept DOI ${AU_CONCEPT_DOI}`);
  for (const rel of ["data/v1", "licences", "actors", "coverage", "data-quality", "notices", "free-data"]) readPage(root, rel);
  return rows;
}

// On-time record for the UK index: one row per published week, from the meta items. The planned day is the rule the method page
// states: the Monday after the week ends (the week's Monday plus 7 days). A base week is published with the week after it.
function isoMondayUTC(week) {
  const [y, w] = week.split("-W").map(Number);
  const jan4 = Date.UTC(y, 0, 4);
  return new Date(jan4 - ((new Date(jan4).getUTCDay() || 7) - 1) * 86400000 + (w - 1) * 7 * 86400000);
}
function onTimeRecord(root) {
  const file = "data/uk-shelf-price-index.json";
  const metas = readJson(root, file).filter(r => r && r.recordType === "meta");
  metas.sort((a, b) => (a.vintage < b.vintage ? -1 : a.vintage > b.vintage ? 1 : 0));
  const seen = new Set();
  return metas.map(m => {
    if (!WEEK_RE.test(m.vintage || "")) throw new Error(`${file}: a meta item has no valid week`);
    if (seen.has(m.vintage)) throw new Error(`${file}: two meta items for ${m.vintage}`);
    seen.add(m.vintage);
    const d = day(m.publishedAt, file);
    const t = /T(\d{2}:\d{2})/.exec(String(m.publishedAt));
    const planned = new Date(isoMondayUTC(m.vintage).getTime() + 7 * 86400000).toISOString().slice(0, 10);
    const base = m.vintage === m.base;
    const late = Math.round((new Date(d + "T00:00:00Z") - new Date(planned + "T00:00:00Z")) / 86400000);
    return { week: m.vintage, planned, published: d, time: t ? t[1] : "", base, late };
  });
}

function where(r) {
  const a = [`<a href="/${r.page}/">Free page and download</a>`];
  if (r.page === "shelf-price-index") a.push(`<a href="/data/v1/">Free index files</a>`, `<a href="/licences/">Licensed files</a>`);
  if (r.page === "au-shelf-price-index") a.push(`<a href="/data/v1/">Free index files</a>`, `<a href="https://doi.org/${AU_CONCEPT_DOI}">Zenodo concept DOI ${AU_CONCEPT_DOI}</a>`);
  if (r.page === "au-food-prices") a.push(`<a href="/data/au-abs-food-cpi.csv">CSV</a>, <a href="/data/au-abs-food-cpi.json">JSON</a>`);
  return a.join("<br>");
}

function body(rows, record) {
  const tr = r => `<tr><th scope="row"><a href="/${r.page}/">${esc(r.label)}</a></th><td>${esc(r.latest)}.${r.extra ? " " + esc(r.extra) : ""}</td><td>${esc(r.sources)}</td><td>${esc(r.rhythm)}</td><td>${esc(r.licence)}${r.extraLicence ? ". " + esc(r.extraLicence) : ""}</td><td>${where(r)}</td></tr>`;
  return `<header>
  <h1>Data status</h1>
  <p class="sub">For each dataset on this site: the latest week or month, who it covers, how often it is updated, its licence and where to get it. Weekly and monthly, not real time.</p>
</header>

<h2 id="datasets">Datasets</h2>
<p>Each row is built from the data files on this site, so it moves when the data does. The date is the day the figures were published or read, not a statement that nothing is late. A published week can rest on incomplete retailer data; <a href="/notices/">notices</a> say when it does.</p>
<div class="table-wrap"><table><thead><tr><th scope="col">Dataset</th><th scope="col">Latest</th><th scope="col">Covers</th><th scope="col">Updated</th><th scope="col">Licence</th><th scope="col">Where to get it</th></tr></thead><tbody>
${rows.map(tr).join("\n")}
</tbody></table></div>

<h2 id="on-time">UK index: planned and published dates</h2>
<p>Each row is a week of the UK Online Shelf-Price Index. The planned day is the Monday after the week ends, as the <a href="/shelf-price-index/method/#release">method page</a> describes; no hour of the day is promised. The published date and time (UTC) are the publishedAt value in the data file. A base week is published together with the week after it. When a week is published late, <a href="/notices/">notices</a> may say why.</p>
<div class="table-wrap"><table><thead><tr><th scope="col">Week</th><th scope="col">Planned Monday</th><th scope="col">Published (UTC)</th><th scope="col">On time or late</th></tr></thead><tbody>
${record.map(r => `<tr><th scope="row">${esc(r.week)}</th><td>${r.base ? "Base week" : esc(longDate(r.planned))}</td><td>${esc(longDate(r.published))}${r.time ? ", " + esc(r.time) : ""}</td><td>${r.base ? "With the next week" : r.late <= 0 ? "On time" : `Late, ${r.late} day${r.late === 1 ? "" : "s"}`}</td></tr>`).join("\n")}
</tbody></table></div>

<h2 id="notes">Reading the table</h2>
<ul>
  <li>The two shelf-price indices are posted online shelf prices, not prices paid, and not CPI. The AU index has a new series from 2026-W47; the earlier series is closed and the two are not comparable.</li>
  <li>The free index files have stable addresses on the <a href="/data/v1/">index files page</a>. How much history we hold, by retailer, is on the <a href="/coverage/">coverage page</a>; how the data is checked is on the <a href="/data-quality/">data quality page</a>.</li>
  <li>The <a href="/basket/">Basket check</a> is a free pilot tool, not a dataset, so it has no row above: it lets you pick everyday items and see each shop&rsquo;s total at Aldi, Asda, Sainsbury&rsquo;s and Tesco, with the date the prices were read.</li>
  <li>Other free files and samples are in the <a href="/free-data/">free data catalogue</a>; our Actors on the Apify Store are on the <a href="/actors/">Actors page</a>.</li>
  <li>Product-level data: <a href="/actors/">Actors at /actors/</a>.</li>
</ul>
<p>Retailer names are used only to describe the source of public product information; no affiliation, endorsement or partnership is claimed.</p>
`;
}

function build(root) {
  const rows = load(root);
  const raw = fs.readFileSync(path.join(root, TEMPLATE), "utf8").replace(/\r\n/g, "\n");
  const [head0, rest] = raw.split("<main id=\"main\" tabindex=\"-1\">\n");
  if (!rest || !rest.includes("</main>\n")) throw new Error(`${TEMPLATE}: not the expected page shape`);
  const foot = rest.split("</main>\n").slice(1).join("</main>\n");
  const title = "Data status", desc = "The latest week or month of each free dataset on Yappman Data, who it covers, how often it is updated, its licence and where to get it. Weekly and monthly, not real time.";
  const lines = head0.split("\n");
  const set = (start, v) => { const i = lines.findIndex(l => l.startsWith(start)); if (i < 0) throw new Error("template line missing: " + start); lines[i] = v; };
  set("<title>", `<title>${esc(title)} — Yappman Data</title>`);
  set("<meta name=\"description\"", `<meta name="description" content="${esc(desc)}">`);
  set("<meta property=\"og:title\"", `<meta property="og:title" content="${esc(title)} — Yappman Data">`);
  set("<meta property=\"og:description\"", `<meta property="og:description" content="${esc(desc)}">`);
  set("<meta property=\"og:url\"", `<meta property="og:url" content="${SITE}/data-status/">`);
  set("<link rel=\"canonical\"", `<link rel="canonical" href="${SITE}/data-status/">`);
  const head = setActive(lines.join("\n"), "free");
  return new Map([[OUT, pageHead.apply(root, OUT, head + "<main id=\"main\" tabindex=\"-1\">\n" + body(rows, onTimeRecord(root)) + "</main>\n" + foot)]]);
}

function check(root) {
  const bad = [];
  for (const [f, s] of build(root)) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) bad.push(`${f} does not exist; run the build`);
    else if (fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n") !== s) bad.push(`${f} is not what the data files give; run the build`);
  }
  return bad;
}

function write(root, files) {
  const tmp = [];
  try {
    for (const [f, s] of files) { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); const t = p + ".stamp-tmp"; tmp.push([p, t]); fs.writeFileSync(t, s); }
    for (const [p, t] of tmp) fs.renameSync(t, p);
  } finally { for (const [, t] of tmp) { try { if (fs.existsSync(t)) fs.unlinkSync(t); } catch { /* shows in git status */ } } }
}

module.exports = { build, check, write, load, OUT };

if (require.main === module) {
  const args = process.argv.slice(2);
  let root = ".", doCheck = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--check") doCheck = true;
    else if (args[i] === "--root" && args[i + 1] && !args[i + 1].startsWith("--")) root = args[++i];
    else { console.error("usage error: unknown or incomplete argument " + args[i]); process.exit(2); }
  }
  try {
    if (doCheck) { const bad = check(root); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("the data status page agrees with the data files"); }
    else { write(root, build(root)); console.log("wrote " + OUT); }
  } catch (e) { console.error("NOTHING WRITTEN. " + e.message); process.exit(1); }
}
