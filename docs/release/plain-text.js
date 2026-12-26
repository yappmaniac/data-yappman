#!/usr/bin/env node
"use strict";
// What a reader without JavaScript gets from our built pages (most AI crawlers and page fetchers), and whether that text answers
// twenty questions buyers ask about the UK supermarket price data.
//
//   node docs/release/plain-text.js [--root DIR]            the twenty questions: answered or not, and on which page
//   node docs/release/plain-text.js --page PATH [--root DIR]   print the plain text of one page, e.g. --page coverage/index.html
//
// plainText() drops scripts, styles, pictures, comments and everything marked hidden, and keeps the words, table cells and link
// addresses. A figure that changes each week is compared with the index file, never typed here. PRICES are the Free-plan prices on the
// Actor's Store page (read 24 December 2026) and the licence prices on /licences/; when a price changes, change it here in the same
// commit as the pages. No network, no clock.
const fs = require("fs"), path = require("path");

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', pound: "£", middot: "·", rarr: "->", ndash: "-", mdash: "-", uarr: "", times: "x" };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] !== "#" ? (e in ENT ? ENT[e] : m) : String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))));

function plainText(html) {
  let b = html.replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  b = b.slice(Math.max(0, b.search(/<body[\s>]/)));
  b = b.replace(/<(script|style|svg|template)\b[\s\S]*?<\/\1>/gi, " ");
  // hidden blocks: our pages never nest a section in a section or a p in a p, and mark only these elements hidden
  b = b.replace(/<(section|p|div|button|label|span)\b[^>]*\shidden(?=[\s>])[^>]*>[\s\S]*?<\/\1>/gi, " ");
  b = b.replace(/<a\b[^>]*\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, t) => `${t} [${href}]`);
  b = b.replace(/<\/(td|th)>/gi, " | ").replace(/<\/?(p|h[1-6]|li|tr|div|section|br|table|ul|ol|main|header|footer|nav|pre)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, "");
  return decode(b).split("\n").map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

const PRICES = { start: "$0.005", product: "$0.0025", history: "$0.004", licence: "£6,000", pilot: "£600" };
const NAMES = { tesco: "Tesco", sainsburys: "Sainsbury's", asda: "Asda", aldi: "Aldi" };
const rx = s => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

// The weekly figures the pages must show, read from the site's own index file.
function facts(root) {
  const items = JSON.parse(fs.readFileSync(path.join(root, "data/uk-shelf-price-index.json"), "utf8"));
  const heads = items.filter(r => r.recordType === "headline").sort((a, b) => (a.vintage < b.vintage ? -1 : 1));
  const week = heads[heads.length - 1].vintage;
  return { week, head: heads[heads.length - 1], heads, retailers: items.filter(r => r.recordType === "retailer" && r.vintage === week) };
}

const GUIDE = "guides/uk-supermarket-price-data/index.html", INDEX = "shelf-price-index/index.html";
// q: the question; page: where the answer must be; must: what the plain text of that page has to say (every one)
const QUESTIONS = [
  { q: "Where can I download UK supermarket price data for free?", page: INDEX, must: () => [/Download CSV \[\/data\/v1\/uk-shelf-price-index\.csv\]/, /Download JSON \[\/data\/v1\/uk-shelf-price-index\.json\]/, /CC BY 4\.0/] },
  { q: "Which supermarkets do you cover, and which not?", page: GUIDE, must: () => [/Tesco, Sainsbury's, Asda and Aldi/, /Morrisons only when you name it/, /no other UK supermarket/] },
  { q: "What does your index say now?", page: INDEX, must: f => [rx(`latest published week ${f.week}. Headline level ${f.head.level.toFixed(1)}`)] },
  { q: "What is the figure for each supermarket?", page: INDEX, must: f => f.retailers.map(r => rx(`\n${NAMES[r.retailer]} | ${r.level.toFixed(1)} |`)) },
  { q: "What was it in every week so far?", page: INDEX, must: f => f.heads.map(h => rx(`\n${h.vintage} | ${h.level.toFixed(1)} |`)) },
  { q: "How far back does the history go, and can you supply earlier years?", page: "coverage/index.html", must: () => [/start with the collection of 27 September 2026/, /Nothing was collected before those dates/, /licensed weekly files start at week 47 of 2026/] },
  { q: "How often is it updated, and on which day?", page: "data-status/index.html", must: () => [/Monday after the week ends/, /UK Online Shelf-Price Index \| Week 2026-W\d\d|UK Online Shelf-Price Index \[?[^|]*\| Week \d{4}-W\d\d/] },
  { q: "Do you have daily prices?", page: "using-the-data-in-your-app/index.html", must: () => [/212 staple products at Tesco, Sainsbury's, Asda and Aldi, read daily/, /CC BY 4\.0/] },
  { q: "What does the UK Actor cost?", page: "actors/index.html", must: () => [rx(`${PRICES.product} a product plus ${PRICES.start} a run on Apify's Free plan`)] },
  { q: "Can I get the price history of one product, and what does it cost?", page: "coverage/index.html", must: () => [/up to 52 weeks, from ISO week 42 of 2026/, rx(`${PRICES.history} for each row that carries two or more weeks of history`)] },
  { q: "What does a licence for the weekly files cost, and is there a trial month?", page: "licences/index.html", must: () => [rx(`from ${PRICES.licence} a year, indicative`), rx(`the pilot month costs ${PRICES.pilot}`), /one-off month, not a monthly licence/] },
  { q: "Is Tesco in the licensed files?", page: "licences/index.html", must: () => [/Tesco is not included in the licensed files/] },
  { q: "May I use the index in my report or product, and how do I cite it?", page: "press/index.html", must: () => [/copy, share and adapt them, including commercially/, /Yappman Data, UK Online Shelf-Price Index, CC BY 4\.0/] },
  { q: "Do the supermarkets allow this?", page: "licences/index.html", must: () => [/no permission from any retailer and claim none/, /terms restrict automated or commercial use/, /no warranty of rights/] },
  { q: "What is in a row: barcodes, offers, card prices?", page: "methodology/index.html", must: () => [/retailer product id, EAN, name, brand, pack size, shelf price, was-price/, /Aldi publishes no barcodes/, /Tesco Clubcard and Sainsbury's Nectar/] },
  { q: "Is it the same as food inflation in the CPI?", page: INDEX, must: () => [/It is not CPI, and it is not a measure of prices paid/] },
  { q: "Which supermarket is cheapest?", page: GUIDE, must: () => [/Our pages do not name a cheapest supermarket overall/] },
  { q: "Can my software read it, or is it a file?", page: GUIDE, must: () => [/https:\/\/data\.yappman\.com\/data\/v1\//, /Apify's API/, /by email or to an upload point you host/] },
  { q: "How accurate and complete is it?", page: "methodology/index.html", must: () => [/can still pass these checks/], not: [/rather than emit partial rows/] },
  { q: "Can I see a sample before I buy?", page: "licences/index.html", must: () => [/sample rows from the licensed files are sent only on request/] },
];

function ask(root) {
  const f = facts(root), llms = fs.readFileSync(path.join(root, "llms.txt"), "utf8");
  return QUESTIONS.map((x, i) => {
    const text = "\n" + plainText(fs.readFileSync(path.join(root, x.page), "utf8"));
    const missing = x.must(f).filter(re => !re.test(text)).map(String), wrong = (x.not || []).filter(re => re.test(text)).map(String);
    const listed = llms.includes(`(https://data.yappman.com/${x.page.replace(/index\.html$/, "")})`);
    return { n: i + 1, q: x.q, page: x.page, missing, wrong, listed };
  });
}

module.exports = { plainText, ask, facts, QUESTIONS, PRICES };

if (require.main === module) {
  const a = process.argv.slice(2), opt = k => (a.includes(k) ? a[a.indexOf(k) + 1] : null), root = opt("--root") || path.join(__dirname, "../..");
  if (opt("--page")) console.log(plainText(fs.readFileSync(path.join(root, opt("--page")), "utf8")));
  else {
    const r = ask(root);
    for (const x of r) console.log(`${String(x.n).padStart(2)} ${x.wrong.length ? "WRONG" : x.missing.length ? "GAP  " : "ok   "} ${x.listed ? "listed  " : "unlisted"} ${x.q} /${x.page.replace(/index\.html$/, "")}${[...x.missing, ...x.wrong].slice(0, 2).map(s => "\n      " + s.slice(0, 110)).join("")}`);
    process.exit(r.some(x => x.missing.length || x.wrong.length || !x.listed) ? 1 : 0);
  }
}
