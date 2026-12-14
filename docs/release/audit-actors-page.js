#!/usr/bin/env node
"use strict";
// Weekly Actors-page audit: compare the entries on data.yappman.com/actors/ with the live Apify Store listings of the yappman account.
//
//   node docs/release/audit-actors-page.js [--page FILE] [--store-json FILE] [--live-page] [--titles]
//
// READ ONLY. The Store side is the public endpoint https://api.apify.com/v2/store?username=yappman&limit=100 (anonymous: no token is read, sent or
// printed). The page side is actors/index.html in this checkout, or the live page with --live-page; --store-json reads a saved copy of the
// Store response (used by the tests). It prints the mismatches as a table in the same columns as drafts/listing-accuracy/2026-12-14-early.md:
//   | Platform | Listing | Claim | Live fact | Match? | Proposed fix |
// Checks: (1) the count of public Actors against the entries on the page, with the missing and extra ones named; (2) the dollar amounts an entry
// states against the Store event prices (free-tier or flat price; "$X per 1,000" is accepted as 1,000 times an event price); (3) countries the Store
// description names that the entry does not, and the reverse; (4) count phrases such as "five more countries"; (5) "no <word>" claims that the Store
// description contradicts; (6) with --titles, link text that differs from the Store title (most entries use a short name on purpose, so this is
// off by default). Exit 0 when every row is "Yes" or there are no rows, 1 when any row is NO or Partly, 2 when a source cannot be read.
const fs = require("fs");
const path = require("path");
const https = require("https");

const STORE_URL = "https://api.apify.com/v2/store?username=yappman&limit=100";
const PAGE_URL = "https://data.yappman.com/actors/";
// Country name -> pattern that also catches its adjective, so "Australian" counts as Australia. England, Wales and Scotland are left out on purpose: the UK entries name them loosely.
const COUNTRIES = { Argentina: /\bArgentin(a|e|ian)\b/, Australia: /\bAustralia(n)?\b/, Austria: /\bAustria(n)?\b/, Belgium: /\bBelgi(um|an)\b/, Bulgaria: /\bBulgaria(n)?\b/,
  Croatia: /\bCroatia(n)?\b/, France: /\b(France|French)\b/, Germany: /\bGerman(y)?\b/, Hungary: /\bHungar(y|ian)\b/, Ireland: /\b(Ireland|Irish)\b/, Italy: /\bIta(ly|lian)\b/,
  Malaysia: /\bMalaysia(n)?\b/, Netherlands: /\b(Netherlands|Dutch)\b/, Poland: /\b(Poland|Polish)\b/, Portugal: /\bPortug(al|uese)\b/, Romania: /\bRomania(n)?\b/, Serbia: /\bSerbia(n)?\b/ };
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const decode = s => s.replace(/&amp;/g, "&").replace(/&rsquo;|&lsquo;/g, "'").replace(/&ndash;|&mdash;/g, "-").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/<[^>]+>/g, "");

// Entries of the Actors list: <li><a href="https://apify.com/yappman/SLUG?...">TITLE</a>: TEXT</li>
function parsePage(html) {
  const out = [];
  const re = /<li><a href="https:\/\/apify\.com\/yappman\/([a-z0-9-]+)[^"]*"[^>]*>([\s\S]*?)<\/a>:?([\s\S]*?)<\/li>/g;
  const main = (html.match(/<main[\s\S]*?<\/main>/) || [html])[0];
  let m;
  while ((m = re.exec(main))) out.push({ slug: m[1], title: decode(m[2]).trim(), text: decode(m[3]).replace(/\s+/g, " ").trim() });
  return out;
}

// Every event price a Store item offers: flat prices and the FREE tier, plus the other tiers, as numbers.
function storePrices(item) {
  const p = item.currentPricingInfo || {};
  const ev = (p.pricingPerEvent || {}).actorChargeEvents || {};
  const set = new Set();
  for (const e of Object.values(ev)) {
    if (typeof e.eventPriceUsd === "number") set.add(e.eventPriceUsd);
    const t = e.eventTieredPricingUsd || {};
    if (t.FREE && typeof t.FREE.tieredEventPriceUsd === "number") set.add(t.FREE.tieredEventPriceUsd);
  }
  return set;
}
const close = (a, b) => Math.abs(a - b) < 1e-9;

// Dollar amounts in text, skipping those that are not event prices (a total, an example run) when written "about $x" or "would be $x".
function amounts(text) {
  const out = [];
  const re = /\$(\d+(?:,\d{3})*(?:\.\d+)?)(\s+per 1,000)?/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 14), m.index).toLowerCase();
    if (/(about|would be|example|total|=|costs?|for the run|plus)\s*$/.test(before) && !m[2]) continue;
    out.push({ v: parseFloat(m[1].replace(/,/g, "")), per1000: !!m[2], raw: m[0].trim() });
  }
  return out;
}

const row = (listing, claim, fact, match, fix) => ({ listing, claim, fact, match, fix });

function audit(entries, items, opts = {}) {
  const rows = [];
  const bySlug = new Map(items.map(i => [i.name, i]));
  const onPage = new Map(entries.map(e => [e.slug, e]));
  // (1) count and membership
  const missing = items.filter(i => !onPage.has(i.name)).map(i => i.title);
  const extra = entries.filter(e => !bySlug.has(e.slug)).map(e => e.title + " (" + e.slug + ")");
  if (entries.length !== items.length || missing.length || extra.length)
    rows.push(row("list of Actors", `${entries.length} entries`, `${items.length} public Actors` + (missing.length ? "; missing: " + missing.join(", ") : "") + (extra.length ? "; not public: " + extra.join(", ") : ""),
      "NO", (missing.length ? `Add ${missing.length} entr${missing.length === 1 ? "y" : "ies"} from the Store descriptions` : "") + (missing.length && extra.length ? "; " : "") + (extra.length ? "Remove or hold the non-public ones" : "")));
  const dup = entries.map(e => e.slug).filter((s, i, a) => a.indexOf(s) !== i);
  if (dup.length) rows.push(row("list of Actors", "each Actor listed once", "listed twice: " + [...new Set(dup)].join(", "), "NO", "Remove the duplicate"));

  for (const e of entries) {
    const it = bySlug.get(e.slug);
    if (!it) continue;
    const name = e.title;
    const desc = it.description || "";
    // (6) titles, optional
    if (opts.titles && decode(it.title).trim() !== e.title) rows.push(row(name, `link text "${e.title}"`, `Store title "${it.title}"`, "Info", "Only if the short name is not wanted"));
    // (2) prices
    const prices = storePrices(it);
    for (const a of amounts(e.text)) {
      const ok = [...prices].some(p => close(p, a.v) || (a.per1000 && close(p * 1000, a.v)));
      if (!ok) rows.push(row(name, `price ${a.raw}${a.per1000 ? " per 1,000" : ""}`, "Store event prices (free tier): " + ([...prices].sort((x, y) => x - y).map(p => "$" + p).join(", ") || "none listed"), "NO", "Correct the amount to the Store price"));
    }
    // (3) countries
    const named = s => Object.keys(COUNTRIES).filter(c => COUNTRIES[c].test(s));
    const inStore = named(desc + " " + it.title), inPage = named(e.text + " " + e.title);
    const miss = inStore.filter(c => !inPage.includes(c));
    if (miss.length) rows.push(row(name, "countries named: " + (inPage.join(", ") || "none"), "Store names: " + inStore.join(", "), "Partly", "Name " + miss.join(", ")));
    const surplus = inPage.filter(c => !inStore.includes(c));
    if (surplus.length) rows.push(row(name, "page names " + surplus.join(", "), "Store listing does not name " + (surplus.length === 1 ? "it" : "them"), "Check", "Confirm against the Actor page or drop"));
    // (4) count phrases
    const cp = e.text.match(/\b(\w+) more (countries|markets|retailers|chains|shops)\b/i);
    if (cp && (WORDS[cp[1].toLowerCase()] || /^\d+$/.test(cp[1])))
      rows.push(row(name, `"${cp[0]}"`, "Store lists them by name: " + (inStore.join(", ") || "see description"), "Partly (stale framing)", "Replace the count phrase with the Store wording"));
    // (5) "no <word>" claims
    for (const m of e.text.matchAll(/\bno ([a-z]+)\b/gi)) {
      const w = m[1].toLowerCase();
      if (["start", "other", "more", "longer", "personal", "fixed"].includes(w)) continue;
      const re = new RegExp("(?<!\\b(?:no|without|not|excluding)\\s)\\b" + w + "\\b", "i");
      if (re.test(desc)) rows.push(row(name, `"${m[0]}"`, `Store description mentions ${w}: "${(desc.match(new RegExp(".{0,40}\\b" + w + "\\b.{0,40}", "i")) || [""])[0].trim()}"`, "NO", "Reword from the Store description"));
    }
  }
  return rows;
}

function table(rows) {
  const esc = s => String(s).replace(/\|/g, "/");
  const head = "| Platform | Listing | Claim | Live fact | Match? | Proposed fix |\n|---|---|---|---|---|---|\n";
  return head + rows.map(r => `| Website /actors/ | ${esc(r.listing)} | ${esc(r.claim)} | ${esc(r.fact)} | ${esc(r.match)} | ${esc(r.fix)} (public) |`).join("\n") + (rows.length ? "\n" : "");
}

function get(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { "User-Agent": "yappman-actors-audit" } }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(url + " returned " + res.statusCode)); }
      let b = ""; res.setEncoding("utf8"); res.on("data", c => (b += c)); res.on("end", () => resolve(b));
    }).on("error", reject);
  });
}

async function main(argv) {
  const arg = n => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
  try {
    const storeRaw = arg("--store-json") ? fs.readFileSync(arg("--store-json"), "utf8") : await get(STORE_URL);
    const items = JSON.parse(storeRaw).data.items;
    const html = argv.includes("--live-page") ? await get(PAGE_URL) : fs.readFileSync(arg("--page") || path.join(__dirname, "..", "..", "actors", "index.html"), "utf8");
    const entries = parsePage(html);
    const rows = audit(entries, items, { titles: argv.includes("--titles") });
    console.log(`Actors-page audit: ${entries.length} entries on the page, ${items.length} public Actors in the Store.`);
    if (rows.length) console.log("\n" + table(rows)); else console.log("No mismatches.");
    return rows.some(r => r.match !== "Info" && r.match !== "Yes") ? 1 : 0;
  } catch (e) { console.error("audit could not run: " + e.message); return 2; }
}

module.exports = { parsePage, storePrices, amounts, audit, table };
if (require.main === module) main(process.argv.slice(2)).then(c => process.exit(c));
