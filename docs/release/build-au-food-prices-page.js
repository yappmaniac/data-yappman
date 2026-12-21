#!/usr/bin/env node
"use strict";
// Builds /au-food-prices/ ("Australia food prices (ABS data)") from the site's static copy of the ABS monthly CPI.
//
//   node docs/release/build-au-food-prices-page.js [--root DIR]         write the page
//   node docs/release/build-au-food-prices-page.js --check [--root DIR]   fail unless the page equals a rebuild
//
// Inputs (read only, both already in this repo): data/au-abs-food-cpi.json (written by docs/release/fetch_abs_food_cpi.py, which is
// the only thing that talks to the ABS) and data/au-shelf-price-index.json (for the separate, paused shelf-price panel). The page
// is static: tiles, tables and SVG charts are written here, so it works without a script and the page never calls the ABS.
// No network, no clock. The two series are never combined: no common axis, no ratio, no overlay.
//
// FOR REVIEW (Orchestrator / Russell): the attribution sentence ATTRIBUTION below is our wording, not an ABS-mandated string, and the
// two reasons in the paused panel (Woolworths' website down after a cyber attack; Coles refusing access from outside Australia) are
// the Orchestrator's wording of 21 Dec 2026: confirm both are true on the day of the push.
const fs = require("fs");
const path = require("path");
const { setActive } = require("./site-template.js");

const OUT = "au-food-prices/index.html";
const TEMPLATE = "data-status/index.html";
const DATA = "data/au-abs-food-cpi.json";
const AU_INDEX = "data/au-shelf-price-index.json";
const SITE = "https://data.yappman.com";
const PAGE_URL = `${SITE}/au-food-prices/`;
const ABS_RELEASE = "https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/consumer-price-index-australia/latest-release";
const ATTRIBUTION = "Source: Australian Bureau of Statistics, Consumer Price Index, Australia (CC BY 4.0). Yappman Data is not affiliated with the ABS.";
const PAUSED_AFTER_WEEK = "2026-W49";      // the panel says the AU shelf-price index is paused; the build stops if a newer week is published, so the text is reviewed
// ABS release days (from the ABS release page, 21 Dec 2026): reference month -> day published. Hand-kept; a month not listed gets no date line.
const RELEASES = { "2026-10": "2026-11-25", "2026-11": "2027-01-06", "2026-12": "2027-01-27", "2027-01": "2027-02-24" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const monthName = m => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const monthShort = m => `${MONTHS[Number(m.slice(5)) - 1].slice(0, 3)} ${m.slice(0, 4)}`;
const longDate = d => { const [y, m, dd] = d.split("-").map(Number); return `${dd} ${MONTHS[m - 1]} ${y}`; };
const nextMonth = m => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5)); return `${y + (mo === 12 ? 1 : 0)}-${String(mo % 12 + 1).padStart(2, "0")}`; };
const idx = v => Number(v).toFixed(2);
const pct = v => v === null || v === undefined ? "n/a" : `${v > 0 ? "+" : ""}${Number(v).toFixed(1)}%`;
const num = v => Number(v).toLocaleString("en-GB");

const readJson = (root, f) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), "utf8")); } catch (e) { throw new Error(`${f}: cannot be read as JSON (${e.code || e.message})`); } };

function load(root) {
  const d = readJson(root, DATA);
  const m = d.meta || {};
  if (!Array.isArray(d.months) || d.months.length < 24 || !Array.isArray(d.series)) throw new Error(`${DATA}: no months or series`);
  if (m.lastMonth !== d.months[d.months.length - 1] || m.firstMonth !== d.months[0]) throw new Error(`${DATA}: meta months disagree with the months`);
  if (m.licence !== "CC BY 4.0" || m.basePeriod !== "Sep 2025 = 100.0" || m.attribution !== ATTRIBUTION) throw new Error(`${DATA}: licence, base period or attribution is not the one this page states`);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(m.retrievedAt || "")) throw new Error(`${DATA}: no retrieval time`);
  const by = {};
  for (const s of d.series) {
    for (const k of ["index", "pctMonth", "pctYear"]) if (!Array.isArray(s[k]) || s[k].length !== d.months.length) throw new Error(`${DATA}: ${s.code} ${k} has the wrong length`);
    by[s.role === "sub" ? "sub" : s.role] = s.role === "sub" ? (by.sub || []).concat(s) : s;
  }
  if (!by.headline || !by.all || !by.sub || by.sub.length !== 7) throw new Error(`${DATA}: expected the food group, seven sub-groups and All groups CPI`);
  // the paused shelf-price panel
  const items = readJson(root, AU_INDEX);
  const metas = items.filter(r => r && r.recordType === "meta").sort((a, b) => (a.vintage < b.vintage ? -1 : 1));
  const last = metas[metas.length - 1];
  if (!last || last.vintage !== PAUSED_AFTER_WEEK) throw new Error(`${AU_INDEX}: the latest week is ${last && last.vintage}, not ${PAUSED_AFTER_WEEK}: the paused panel text on the page must be reviewed first`);
  const head = new Map(items.filter(r => r && r.recordType === "headline").map(r => [r.vintage, r]));
  const weeks = metas.filter(x => x.base === last.base).map(x => {
    const h = head.get(x.vintage);
    if (!h || typeof h.level !== "number") throw new Error(`${AU_INDEX}: no headline level for ${x.vintage}`);
    return { week: x.vintage, level: h.level, published: String(x.publishedAt).slice(0, 10) };
  });
  return { d, m, by, au: { base: last.base, weeks } };
}

// ---------------------------------------------------------------------------------------------- charts
function niceRange(vals) {
  const lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5);
  return [lo, hi];
}
function line(points) { return points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" "); }

function chartAnnual(d, by) {
  const first = by.headline.pctYear.findIndex(v => v !== null);
  const months = d.months.slice(first);
  const food = by.headline.pctYear.slice(first), all = by.all.pctYear.slice(first);
  const W = 880, H = 300, pl = 52, pr = 24, pt = 20, pb = 58;
  const [lo, hi] = niceRange(food.concat(all));
  const x = i => pl + i * (W - pl - pr) / (months.length - 1);
  const y = v => pt + (hi - v) * (H - pt - pb) / (hi - lo);
  const step = hi - lo > 8 ? 2 : 1;
  const ticks = []; for (let t = lo; t <= hi; t += step) ticks.push(t);
  const grid = ticks.map(t => `<text class="axis" x="${pl - 8}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${t}%</text><line class="gridline" x1="${pl}" x2="${W - pr}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>`).join("");
  const labels = months.map((m, i) => (i % 3 === 0 || i === months.length - 1) && !(i % 3 !== 0 && months.length - 1 - i < 2)
    ? `<text class="axis" x="${x(i).toFixed(1)}" y="${H - pb + 18}" text-anchor="${i === 0 ? "start" : i === months.length - 1 ? "end" : "middle"}">${monthShort(m)}</text>` : "").join("");
  const dots = (arr, cls, name) => arr.map((v, i) => `<g class="pt ${cls}"><circle r="12" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" fill="transparent"/><circle class="dot" r="3.5" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}"/><title>${esc(name)}, ${monthName(months[i])}: ${pct(v)} on a year earlier</title></g>`).join("");
  const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Annual change in the ABS food price index and the All groups CPI, ${monthName(months[0])} to ${monthName(months[months.length - 1])}">${grid}`
    + `<path class="series-line closed" d="${line(all.map((v, i) => [x(i), y(v)]))}"/>${dots(all, "closed", "All groups CPI")}`
    + `<path class="series-line fresh" d="${line(food.map((v, i) => [x(i), y(v)]))}"/>${dots(food, "fresh", "Food and non-alcoholic beverages")}`
    + `${labels}<text class="axis" x="${pl}" y="${H - 4}">Change on the same month a year earlier, per cent. Original series, Australia.</text></svg>`;
  const legend = `<p class="meta legend"><span><i class="sw fresh"></i>Food and non-alcoholic beverages (${pct(food[food.length - 1])} in ${monthName(months[months.length - 1])})</span><span><i class="sw closed"></i>All groups CPI (${pct(all[all.length - 1])})</span></p>`;
  return svg + legend;
}

function chartSub(d, by) {
  const all = by.sub.flatMap(s => s.index);
  const [lo, hi] = niceRange(all.concat([100]));
  const W = 300, H = 150, pl = 34, pr = 8, pt = 8, pb = 24;
  const x = i => pl + i * (W - pl - pr) / (d.months.length - 1);
  const y = v => pt + (hi - v) * (H - pt - pb) / (hi - lo);
  const last = d.months.length - 1;
  const figs = by.sub.map(s => {
    const grid = [lo, 100, hi].map(t => `<text class="axis" x="${pl - 5}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${t}</text><line class="gridline" x1="${pl}" x2="${W - pr}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>`).join("");
    const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.name)}, index (Sep 2025 = 100), ${monthName(d.months[0])} to ${monthName(d.months[last])}: from ${idx(s.index[0])} to ${idx(s.index[last])}">${grid}`
      + `<path class="series-line fresh" d="${line(s.index.map((v, i) => [x(i), y(v)]))}"/>`
      + `<circle class="dot" r="3.5" cx="${x(last).toFixed(1)}" cy="${y(s.index[last]).toFixed(1)}"><title>${esc(s.name)}, ${monthName(d.months[last])}: ${idx(s.index[last])}</title></circle>`
      + `<text class="axis" x="${pl}" y="${H - 6}" text-anchor="start">${monthShort(d.months[0])}</text><text class="axis" x="${W - pr}" y="${H - 6}" text-anchor="end">${monthShort(d.months[last])}</text></svg>`;
    return `<figure><figcaption><strong>${esc(s.name)}</strong><br><span class="meta">${idx(s.index[last])} in ${monthShort(d.months[last])}; ${pct(s.pctMonth[last])} on the month, ${pct(s.pctYear[last])} on the year</span></figcaption>${svg}</figure>`;
  });
  return `<div class="sg">${figs.join("\n")}</div>`;
}

// ---------------------------------------------------------------------------------------------- the page
function body(L) {
  const { d, m, by, au } = L;
  const n = d.months.length - 1, lastM = d.months[n];
  const f = by.headline, a = by.all;
  const released = RELEASES[lastM] ? `, published by the ABS on ${longDate(RELEASES[lastM])}` : "";
  const nextRef = nextMonth(lastM);
  const next = RELEASES[nextRef] ? ` The ABS publishes ${monthName(nextRef)} on ${longDate(RELEASES[nextRef])}; this page is updated after each release.` : ` Later releases are on the <a href="${ABS_RELEASE}">ABS release page</a>; this page is updated after each release.`;
  const retrieved = longDate(m.retrievedAt.slice(0, 10));
  const subRows = by.sub.concat([a]).map(s => `<tr><th scope="row">${esc(s.name)}</th><td class="num">${idx(s.index[n])}</td><td class="num">${pct(s.pctMonth[n])}</td><td class="num">${pct(s.pctYear[n])}</td></tr>`);
  const foodRow = `<tr><th scope="row">${esc(f.name)}</th><td class="num">${idx(f.index[n])}</td><td class="num">${pct(f.pctMonth[n])}</td><td class="num">${pct(f.pctYear[n])}</td></tr>`;
  const hist = []; for (let i = n; i >= Math.max(0, n - 11); i--) hist.push(`<tr><th scope="row">${monthName(d.months[i])}</th><td class="num">${idx(f.index[i])}</td><td class="num">${pct(f.pctMonth[i])}</td><td class="num">${pct(f.pctYear[i])}</td><td class="num">${pct(a.pctYear[i])}</td></tr>`);
  const auRows = au.weeks.map(w => `<tr><th scope="row">${esc(w.week)}</th><td class="num">${Number(w.level).toFixed(1)}</td><td>${esc(longDate(w.published))}</td></tr>`).join("\n");
  const auLast = au.weeks[au.weeks.length - 1];
  return `<header>
  <h1>Australia food prices (ABS data)</h1>
  <p class="sub">Monthly food price indices for Australia from the Australian Bureau of Statistics (ABS) Consumer Price Index: the food group and its sub-groups, ${monthName(d.months[0])} to ${monthName(lastM)}, with a CSV and JSON download. These are the ABS&rsquo;s figures, reformatted here. CC BY 4.0.</p>
</header>

<h2 id="latest">${monthName(lastM)}: food and non-alcoholic beverages</h2>
<div class="headline">
  <div><div class="meta">Index (Sep 2025 = 100)</div><div class="big">${idx(f.index[n])}</div></div>
  <div><div class="meta">On the month before</div><div class="big">${pct(f.pctMonth[n])}</div></div>
  <div><div class="meta">On the same month a year earlier</div><div class="big">${pct(f.pctYear[n])}</div></div>
</div>
<p class="meta">Australia, original series (not seasonally adjusted). All groups CPI, on the year: ${pct(a.pctYear[n])}. ${monthName(lastM)} figures${released}.${next}</p>

<h2 id="annual">Annual change, food against all items</h2>
<p>Food and non-alcoholic beverages and the All groups CPI, each as the change on the same month a year earlier. The ABS publishes the food group&rsquo;s annual change from ${monthName(d.months[f.pctYear.findIndex(v => v !== null)])}.</p>
${chartAnnual(d, by)}

<h2 id="groups">Food sub-groups</h2>
<p>One panel for each of the seven food sub-groups the ABS publishes monthly, as an index with Sep 2025 = 100, from ${monthName(d.months[0])}. All panels share one vertical scale, so slopes can be compared across panels. Meals out and take away foods is a food group in the CPI, but it is not supermarket shopping.</p>
${chartSub(d, by)}

<h2 id="table">${monthName(lastM)}, every series</h2>
<div class="table-wrap"><table><thead><tr><th scope="col">Series</th><th scope="col" class="num">Index (Sep 2025 = 100)</th><th scope="col" class="num">On the month</th><th scope="col" class="num">On the year</th></tr></thead><tbody>
${foodRow}
${subRows.join("\n")}
</tbody></table></div>

<h2 id="history">Food and non-alcoholic beverages, the last twelve months</h2>
<div class="table-wrap"><table><thead><tr><th scope="col">Month</th><th scope="col" class="num">Index (Sep 2025 = 100)</th><th scope="col" class="num">On the month</th><th scope="col" class="num">On the year</th><th scope="col" class="num">All groups, on the year</th></tr></thead><tbody>
${hist.join("\n")}
</tbody></table></div>

<h2 id="download">Download</h2>
<p>Every month and series on this page, as published by the ABS and retrieved on ${retrieved}. One row for each month and series.</p>
<div class="dl-row"><a class="btn btn-solid" href="/data/au-abs-food-cpi.csv">Download CSV</a> <a class="btn btn-outline" href="/data/au-abs-food-cpi.json">Download JSON</a></div>
<p class="meta">Columns of the CSV: month, series_code (the ABS index code), series, index_sep_2025_100, pct_change_on_month, pct_change_on_year. An empty cell means the ABS publishes no figure for that month.</p>

<h2 id="shelf">Our own AU shelf-price series (a different measure, paused)</h2>
<div class="box notice">
  <p>The ABS figures above are the national Consumer Price Index. Our AU Online Shelf-Price Index is something else: posted online shelf prices at Woolworths and Aldi Australia, matched product by product. It is paused. No new week has been published since ${esc(longDate(auLast.published))} (week ${esc(auLast.week)}), because Woolworths&rsquo; website is down after a cyber attack and Coles refuses access from outside Australia.</p>
  <div class="table-wrap"><table><thead><tr><th scope="col">Week</th><th scope="col" class="num">Level (base 100 at ${esc(au.base)})</th><th scope="col">Published</th></tr></thead><tbody>
${auRows}
</tbody></table></div>
  <p>The two are not combined and share no axis: one is a consumer price index built by the ABS, the other an index of shelf prices at two shops. No conclusion is drawn from putting them on one page. See the <a href="/au-shelf-price-index/">AU Online Shelf-Price Index</a> and <a href="/shelf-price-index/vs-cpi/">our indices and the ONS and ABS price indices</a>.</p>
</div>

<h2 id="read">How to read it</h2>
<ul>
  <li>These are original, not seasonally adjusted, figures for Australia (the ABS aggregate of its eight capital cities). A change on the month includes the usual seasonal movement for that month; the change on the year does not.</li>
  <li>The index is the ABS&rsquo;s measure of how the prices households pay change, with the ABS&rsquo;s own weights. It is not a shelf-price index and not the cost of a basket.</li>
  <li>The ABS monthly series starts in ${monthName(d.months[0])}. The index numbers have Sep 2025 = 100.0, so earlier months sit below 100 when prices have risen since. Short series are not a trend: read ${d.months.length} months as ${d.months.length} months.</li>
  <li>The ABS can revise a figure. Each time this page is updated the whole history is read again and replaces what we held.</li>
</ul>

<h2 id="source">Source, licence and method</h2>
<div class="box notice">
  <p>${esc(ATTRIBUTION)}</p>
  <p>Data: ABS Consumer Price Index, Australia, monthly, dataflow ${esc(m.dataflow)} from the ABS Data API, retrieved on ${retrieved}. The ABS release page is <a href="${ABS_RELEASE}">here</a>. ABS website material is licensed under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>; this page and the CSV and JSON files are our reformatting of it, under the same licence, and are not an ABS publication.</p>
  <p>Method: once after each ABS monthly release, a script on our side reads the monthly CPI for the food groups and All groups from the ABS Data API (a single public request, no login, a User-Agent that names us), checks the base period, the series and the months, and writes the files on this page. Nothing on this page calls the ABS from your browser. Updates follow the ABS release dates; the date above is when we last read the data, not a promise of a fixed time.</p>
</div>
`;
}

function jsonLd(L) {
  const { d, m } = L;
  const doc = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "name": "Australia food prices: ABS monthly CPI, food groups",
    "description": `The Australian Bureau of Statistics monthly Consumer Price Index for the food and non-alcoholic beverages group, its seven food sub-groups and All groups CPI: index numbers (September 2025 = 100), the change on the month before and the change on the same month a year earlier, for Australia, original series, ${monthName(d.months[0])} to ${monthName(m.lastMonth)}. Reformatted by Yappman Data from the ABS Data API (dataflow ${m.dataflow}).`,
    "url": PAGE_URL,
    "license": "https://creativecommons.org/licenses/by/4.0/",
    "isAccessibleForFree": true,
    "creator": { "@type": "Organization", "name": "Yappman Data", "url": `${SITE}/` },
    "creditText": ATTRIBUTION,
    "isBasedOn": { "@type": "Dataset", "name": "Consumer Price Index, Australia", "url": ABS_RELEASE, "creator": { "@type": "GovernmentOrganization", "name": "Australian Bureau of Statistics" } },
    "keywords": ["Australia", "food prices", "consumer price index", "CPI", "ABS", "inflation", "groceries"],
    "spatialCoverage": "Australia",
    "temporalCoverage": `${d.months[0]}-01/${m.lastMonth}-${new Date(Date.UTC(Number(m.lastMonth.slice(0, 4)), Number(m.lastMonth.slice(5)), 0)).getUTCDate()}`,
    "distribution": [
      { "@type": "DataDownload", "name": "All months and series, CSV", "encodingFormat": "text/csv", "contentUrl": `${SITE}/data/au-abs-food-cpi.csv` },
      { "@type": "DataDownload", "name": "All months and series, JSON", "encodingFormat": "application/json", "contentUrl": `${SITE}/data/au-abs-food-cpi.json` },
    ],
    "variableMeasured": [
      { "@type": "PropertyValue", "name": "index_sep_2025_100", "description": "Index number, September 2025 = 100.0" },
      { "@type": "PropertyValue", "name": "pct_change_on_month", "description": "Change on the month before, per cent (ABS published figure)" },
      { "@type": "PropertyValue", "name": "pct_change_on_year", "description": "Change on the same month a year earlier, per cent (ABS published figure)" },
    ],
    "citation": `${ATTRIBUTION} Retrieved ${m.retrievedAt.slice(0, 10)} via ${PAGE_URL}`,
    "dateModified": m.retrievedAt.slice(0, 10),
  };
  return `<script type="application/ld+json">\n${JSON.stringify(doc, null, 2)}\n</script>\n`;
}

const STYLE = `<style>
.sg{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:20px;margin:12px 0}
.sg figure{margin:0}
.sg .dot{fill:var(--chart)}
.sg figcaption{margin-bottom:4px;line-height:1.35}
.dl-row{display:flex;gap:12px;flex-wrap:wrap;margin:8px 0}
</style>
`;

function build(root) {
  const L = load(root);
  const raw = fs.readFileSync(path.join(root, TEMPLATE), "utf8").replace(/\r\n/g, "\n");
  const [head0, rest] = raw.split("<main id=\"main\" tabindex=\"-1\">\n");
  if (!rest || !rest.includes("</main>\n")) throw new Error(`${TEMPLATE}: not the expected page shape`);
  const foot = rest.split("</main>\n").slice(1).join("</main>\n");
  const title = "Australia food prices (ABS data)";
  const desc = `Monthly food price indices for Australia from the ABS Consumer Price Index: the food group and seven sub-groups, ${monthName(L.d.months[0])} to ${monthName(L.m.lastMonth)}, with CSV and JSON downloads. Source: Australian Bureau of Statistics, CC BY 4.0.`;
  const lines = head0.split("\n");
  const set = (start, v) => { const i = lines.findIndex(l => l.startsWith(start)); if (i < 0) throw new Error("template line missing: " + start); lines[i] = v; };
  set("<title>", `<title>${esc(title)} — Yappman Data</title>`);
  set("<meta name=\"description\"", `<meta name="description" content="${esc(desc)}">`);
  set("<meta property=\"og:title\"", `<meta property="og:title" content="${esc(title)} — Yappman Data">`);
  set("<meta property=\"og:description\"", `<meta property="og:description" content="${esc(desc)}">`);
  set("<meta property=\"og:url\"", `<meta property="og:url" content="${PAGE_URL}">`);
  set("<link rel=\"canonical\"", `<link rel="canonical" href="${PAGE_URL}">`);
  const at = lines.findIndex(l => l.startsWith("<script defer src=\"https://cloud.umami.is"));
  if (at < 0) throw new Error("template line missing: the analytics script");
  lines.splice(at, 0, ...(jsonLd(L) + STYLE).trimEnd().split("\n"));
  const head = setActive(lines.join("\n"), "free");
  return new Map([[OUT, head + "<main id=\"main\" tabindex=\"-1\">\n" + body(L) + "</main>\n" + foot]]);
}

function check(root) {
  const bad = [];
  for (const [f, s] of build(root)) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) bad.push(`${f} does not exist; run the build`);
    else if (fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n") !== s) bad.push(`${f} is not what the data file gives; run the build`);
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

module.exports = { build, check, write, load, OUT, ATTRIBUTION };

if (require.main === module) {
  const args = process.argv.slice(2);
  let root = ".", doCheck = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--check") doCheck = true;
    else if (args[i] === "--root" && args[i + 1] && !args[i + 1].startsWith("--")) root = args[++i];
    else { console.error("usage error: unknown or incomplete argument " + args[i]); process.exit(2); }
  }
  try {
    if (doCheck) { const bad = check(root); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("the Australia food prices page agrees with its data file"); }
    else { write(root, build(root)); console.log("wrote " + OUT); }
  } catch (e) { console.error("NOTHING WRITTEN. " + e.message); process.exit(1); }
}
