#!/usr/bin/env node
"use strict";
// Builds /basket/: the basket check page (static HTML; assets/basket.js fills in the list and totals from two same-site JSON files).
//
//   node docs/release/build-basket-page.js [--root DIR]         write the page
//   node docs/release/build-basket-page.js --check [--root DIR]   fail unless the page equals a rebuild
//
// Inputs (read only): data/basket-pilot-list.json (for the item count and the date a person checked the matches), data/basket-example.json
// (the weekly totals of one fixed example list; without that file the page has no such section) and the site template page. The page text is the wording set in drafts/fable-basket-terms-exposure-16-nov.md section 2.3; the banned words of that
// document are checked here and in the tests. The daily prices are not in the page: they come from data/basket-pilot/ at view
// time, so the daily refresh changes no HTML. The only figures in it are the dated weekly totals of build-basket-example.js. No network, no clock.
const fs = require("fs");
const { setActive } = require("./site-template.js");
const path = require("path");
const pageHead = require("./page-head.js");
const shops = require("./basket-shops.js");
const example = require("./build-basket-example.js");

const OUT = "basket/index.html";
const LIST = "data/basket-pilot-list.json";
const TEMPLATE = "notices/w41-skipped/index.html";
const SITE = "https://data.yappman.com";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// The words of the page's title and heading: what people type, and what the tool does.
const LOOKS = require("../../assets/basket.js").SITE;                       // colours, light or dark, and own-label photos: one line each in assets/basket.js
const HEADING = "Compare supermarket prices for your shopping list";
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const longDate = d => { if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`bad date "${d}"`); const [y, m, dd] = d.split("-").map(Number); return `${dd} ${MONTHS[m - 1]} ${y}`; };
// Words the page, its script and its styles must never contain (the terms review, section 2.3).
const BANNED = [/cheapest/i, /\bbest\b/i, /\bsav(e|es|ing|ings)\b/i, /\blive\b/i, /real-time/i, /\bofficial\b/i, /\baccurate\b/i, /guarantee/i, /public data/i, /publicly available/i,
  /\bpermitted\b/i, /\ballowed\b/i, /\bcompliant\b/i, /\blicensed\b/i, /with permission/i, /robots/i, /\bpartner/i, /coming soon/i, /\bcoming\b/i, /CC BY/i, /creative commons/i,
  /\bbeats?\b/i, /price match/i, /\bbargain/i, /lowest prices?\s+(overall|guaranteed|anywhere)/i];

// The one place the page may say "CC BY-SA 3.0" and "licensed": the product-photo credits block (Open Food Facts photos are shared under that licence, which asks for the credit and for
// the same terms on our resized copies). It is checked against every banned word except those three, and nothing else on the page may use them.
const CREDITS_RE = /<section id="bk-photo-credits"[\s\S]*?<\/section>\s*/;
const CREDITS_ALLOWED = [/\blicensed\b/i, /CC BY/i, /creative commons/i];
const withoutCredits = s => String(s).replace(CREDITS_RE, " ");
// The shops shown: the list's shops less any named in removedShops (one line in the list file takes a shop off the page).
const { NAME: SHOP_NAMES, WORD, join } = shops;                        // the names stand in one place, see basket-shops.js
const H = s => esc(s).replace(/'/g, "&rsquo;");
function shopsOf(list) {
  const all = Object.keys(SHOP_NAMES), removed = list.removedShops === undefined ? [] : list.removedShops;
  if (!Array.isArray(list.shops) || list.shops.join() !== all.join()) throw new Error(`${LIST}: shops must be ${all.join(", ")}`);
  if (!Array.isArray(removed) || removed.some(s => !all.includes(s)) || new Set(removed).size !== removed.length) throw new Error(`${LIST}: removedShops must name shops from the list, once each`);
  const shown = all.filter(s => !removed.includes(s));
  if (shown.length < 2) throw new Error(`${LIST}: at least two shops must stay on the page`);
  return { shown, removed: all.filter(s => removed.includes(s)), names: shown.map(s => SHOP_NAMES[s]), out: [...shops.NOT_COMPARED, ...removed.map(s => SHOP_NAMES[s])].sort() };
}

// The items by group, names only: what a visitor with JavaScript switched off can read. No prices (they change daily and are not in the HTML).
function noscriptList(list) {
  return list.groups.map(g => {
    const items = list.items.filter(it => it.g === g.id);
    return items.length ? `<h3>${H(g.name)}</h3>\n<ul>${items.map(it => `<li>${H(it.name)}</li>`).join("")}</ul>` : "";
  }).filter(Boolean).join("\n");
}

// How many shops price each item: the page must not say "four shops" when some items have only two or three.
function coverage(list) {
  const stats = sh => {
    const per = {}, counts = list.items.map(it => Object.keys(it.cells).filter(s => sh.shown.includes(s)).length);
    for (const it of list.items) for (const s of Object.keys(it.cells)) if (sh.shown.includes(s)) per[s] = (per[s] || 0) + 1;
    return { per, lo: Math.min(...counts), hi: Math.max(...counts) };
  };
  return {
    where: sh => { const { per, lo, hi } = stats(sh); return lo === hi ? `at ${WORD[hi]} shops` : `each matched to a product at ${WORD[lo]} to ${WORD[hi]} of ${join(sh.names)} (${sh.shown.map(s => `${SHOP_NAMES[s]} ${per[s] || 0}`).join(", ")})`; },
    short: sh => { const { lo, hi } = stats(sh); return lo === hi ? "" : `, each matched to a product at ${WORD[lo]} to ${WORD[hi]} of the shops`; },
  };
}

function body(list, ex) {
  const n = list.items.length, checked = longDate(list.checkedOn);
  const nChecked = Number.isInteger(list.checkedItems) && list.checkedItems < n ? list.checkedItems : n;      // items a person checked line by line
  const cov = coverage(list);
  const sh = shopsOf(list), has = s => sh.shown.includes(s), names = H(join(sh.names)), out = H(join(sh.out)), many = sh.out.length > 1;
  const readAs = how => Object.keys(shops.READ).filter(s => shops.READ[s] === how && has(s)).map(s => SHOP_NAMES[s]), noStore = readAs("none"), fixed = readAs("fixed");
  const where = [noStore.length ? `${H(join(noStore))}: prices are read with no store chosen.` : "",
    fixed.length ? `${H(join(fixed))}: prices are read for one fixed store or service area, so they may differ from the price at your local store.` : "",
    "Prices in smaller-format stores or for your address can differ.", has("aldi") ? "Aldi stock is not shown in our data." : ""].filter(Boolean).join(" ");
  const schemes = [has("tesco") ? "Clubcard Prices" : "", has("sainsburys") ? "Nectar Prices" : ""].filter(Boolean);
  return `<header>
  <h1>${H(HEADING)}</h1>
  <p class="sub">Basket check: ${n} everyday items. See what your own list comes to at ${names}. Free, no account.</p>
</header>

<div id="bk-root">
<p id="bk-status" role="status"></p>
<noscript><div class="box notice"><p><strong>This checker needs JavaScript</strong> to show prices and totals. Nothing is sent anywhere and no cookies are set. The daily prices are not part of this page${ex ? `, but <a href="#bk-example">one example list with its weekly totals</a> is further down` : ""}. The items we compare are listed here, and ${H(join(sh.names))} show their own prices on their own websites.</p>
${noscriptList(list)}</div></noscript>
<p id="bk-head"></p>
<div class="box notice" id="bk-stale" hidden></div>
<p class="meta" id="bk-share-note" hidden></p>

<div id="bk-app" data-view="shop" hidden>
<div class="bk-tools">
<form id="bk-searchform" role="search">
<label for="bk-search" class="bk-sr">Search the list by item, aisle or brand</label>
<div class="bk-searchrow"><input id="bk-search" type="search" autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="bk-suggest"><button type="submit" class="btn btn-primary">Search</button></div>
<ul id="bk-suggest" role="listbox" aria-label="Suggestions" hidden></ul>
</form>
<details id="bk-display"><summary><span class="bk-aa" aria-hidden="true">Aa</span><span class="bk-dl">Display</span></summary><div id="bk-display-set"></div></details>
</div>
<div class="bk-shopsrow"><span id="bk-shops-l">Prices from</span><div id="bk-shops" role="group" aria-labelledby="bk-shops-l"></div></div>
<nav aria-label="Shopping steps" id="bk-steps"><ol></ol></nav>
<p id="bk-results-status" class="bk-sr" role="status"></p>
<div id="bk-shopping" class="bk-shopping">
<nav aria-label="Aisles" id="bk-aisles"></nav>
<section id="bk-v-shop" aria-labelledby="bk-h-shop">
<h2 id="bk-h-shop" tabindex="-1" class="bk-sr">Find items</h2>
<div id="bk-results-top"></div>
<div id="bk-front"></div>
<div id="bk-results" hidden>
<h3 id="bk-results-h" tabindex="-1">Items</h3>
<div id="bk-subs"></div>
<div id="bk-filters"></div>
<div id="bk-list"></div>
</div>
</section>
<aside id="bk-v-trolley" aria-labelledby="bk-h-trolley">
<h2 id="bk-h-trolley" tabindex="-1">Your trolley<span id="bk-tcount"></span></h2>
<p class="meta">Your trolley is a list: nothing is ordered here.</p>
<div id="bk-trolley"></div>
<p id="bk-remember-wrap"><label><input type="checkbox" id="bk-remember"> Remember my list and settings on this device (kept in your browser only; your list is not sent anywhere)</label></p>
</aside>
</div>
<section id="bk-v-compare" aria-labelledby="bk-h-compare" hidden>
<h2 id="bk-h-compare" tabindex="-1">Compare shops</h2>
<div id="bk-compare"></div>
</section>
<section id="bk-v-list" aria-labelledby="bk-h-list" hidden>
<h2 id="bk-h-list" tabindex="-1">Take your list to a shop</h2>
<div id="bk-handoff"></div>
</section>
<div id="bk-dock"><div id="bk-undo" hidden></div><div id="bk-bar" hidden></div></div>
<dialog id="bk-sheet" aria-labelledby="bk-sheet-h"></dialog>
<p id="bk-announce" class="bk-sr" role="status"></p>
</div>
<pre id="bk-printsheet"></pre>
</div>

<p class="meta" id="affiliate-disclosure">Some links to Apify are affiliate links: if you sign up through them we may earn a commission.</p>
${ex ? example.html(ex, list) + "\n" : ""}<h2 id="about-these-prices" tabindex="-1">About these prices</h2>
<p>Pick from ${n} everyday items and see what your list comes to at ${names}, with the date the prices were read. This is our Basket check, a pilot. ${cov.short(sh) ? "Not every item is at every shop; the page shows what is missing. " : ""}</p>
<p id="bk-about-head"></p>
<p class="meta" id="bk-fresh"></p>
<p>${names} are listed in alphabetical order; the order is not a ranking. <a href="#how-this-works">How this works</a> explains how we compare and shows every product and size. ${out} ${many ? "are" : "is"} not in this comparison.</p>
<p>Your trolley is a list: nothing is ordered here. Where a shop lists an offer for an item we say &ldquo;On offer&rdquo;. The price shown is for one item; multibuy and card terms are not applied.${schemes.length ? ` Where a shop shows both an offer and a member price, we can&rsquo;t tell whether the offer needs a loyalty card, so the item says ${[has("tesco") ? "&lsquo;may need Clubcard&rsquo;" : "", has("sainsburys") ? "&lsquo;may need Nectar&rsquo;" : ""].filter(Boolean).join(" or ")}.` : ""}${schemes.length ? ` A member price (${schemes.join(" or ")}) is labelled as a member price.` : ""}</p>
<p>Where we have read an item&rsquo;s regular price on earlier days at a shop, the panel that opens from its name has a price history for that shop: the regular prices on those days, newest first, with &ldquo;no read&rdquo; for a day we did not read. Member prices are not in it, and a shop&rsquo;s earlier prices say nothing about what it will charge.</p>
<p id="bk-about-disclaimer" class="meta"></p>
<section id="bk-photo-credits" hidden>
<h3>Product photos</h3>
<p class="meta">Product photos: Open Food Facts contributors, shared under <a href="https://creativecommons.org/licenses/by-sa/3.0/" rel="noopener">CC BY-SA 3.0</a>. Each photo&rsquo;s credit, in the item&rsquo;s product details, links to its page on <a href="https://world.openfoodfacts.org/" rel="noopener">Open Food Facts</a>. We resize the photos and host the small copies ourselves; our resized copies are shared under the same licence, CC BY-SA 3.0. A photo shows one product of the kind listed and is only there to help you recognise the item; ${LOOKS.ownPhoto === "pack" ? "for own-label items the card says whose pack it is" : "for an own-label item we show one only when you have chosen a shop, and then it is that shop&rsquo;s pack"}. Prices and matches are our own. Pack designs and brand names belong to their owners.</p>
</section>

<section id="bk-data" aria-labelledby="bk-data-h">
<h3 id="bk-data-h">Prices as data</h3>
<p>Want prices as data rather than on a page? Our <a href="https://apify.com/yappman/uk-supermarket-price-scraper" rel="noopener">UK Supermarket &amp; Grocery Prices</a> Actor on the Apify Store reads shelf prices for individual products at ${names} on demand.${has("tesco") && has("sainsburys") && has("asda") ? ` An example Task, <a href="https://apify.com/yappman/uk-supermarket-price-scraper/examples/uk-basket-10-items-three-shops" rel="noopener">A 10-item basket at Tesco, Sainsbury&rsquo;s and Asda</a>, prices the same ten branded staples at those three shops.` : ""} It is charged per event on Apify.</p>
</section>

<h2 id="how-this-works">How this works</h2>
<p><strong>What this is.</strong> A like-for-like check of ${n} everyday items that we chose, ${H(cov.where(sh))}. It is not a survey of every product and it does not show which shop is lowest overall.</p>
<p id="matching"><strong>How items were chosen.</strong> ${nChecked < n ? `We chose the original ${nChecked} items by hand; the other ${n - nChecked} were picked by a script from product types we named by hand. All are common staples at common sizes. Premium, organic and free-from lines are left out where we could tell.` : `We wrote the list by hand: common staples at common sizes. Premium, organic, free-from and flavoured lines are left out.`} Products were never chosen by price. Each item is either the same branded product at each shop (&ldquo;same product&rdquo;) or each shop&rsquo;s own standard product of the same kind and size (&ldquo;comparable own-label&rdquo;). Comparable own-label is our judgement about the kind of product, not its quality or recipe. ${nChecked < n ? `A person checked the original ${nChecked} matches on ${esc(checked)}. The other ${n - nChecked} were matched by a script; ${list.sampleCheckedOn ? `a person checked a sample of them on ${esc(longDate(list.sampleCheckedOn))}.` : `a person has not yet checked them line by line.`}` : `A person checked every match on ${esc(checked)}.`} Each product&rsquo;s name and pack size at each shop is shown when you open an item.</p>
<p><strong>Prices.</strong> Each price is for one item without a loyalty card, as read without signing in. A temporary price cut is already included. Multi-buy offers, vouchers and personal offers are never applied. Loyalty-card prices are left out unless you switch them on on this page.${has("aldi") ? " An Aldi price may be a cut that is not marked." : ""} Where an offer is listed for an item, the cell says so. Totals are for goods only: no delivery, collection or bag charges and no minimum spend. Unit prices are worked out by us from the price and the pack size shown.</p>
${list.statements && list.statements.storeSetting ? `<p><strong>Where.</strong> ${where}</p>
` : ""}
<p><strong>When.</strong> ${list.statements && list.statements.dailyRead ? "Prices are read once a day, early morning UK time. Every price shows the date it was read. " : ""}Shops change prices during the day. The shop&rsquo;s own price at the till or checkout is the one that counts.</p>
<p><strong>Comparing with your usual shop.</strong> Your total covers the items your shop prices. Another shop is compared only on the items both shops price, and the number left out is shown. A shop is named as cheaper only if it prices every item your shop prices, for your list on the date shown. Items may be the same product or each shop&rsquo;s comparable own-label.</p>
<p><strong>Sizes.</strong> Same-product packs are within 3% in size. Comparable own-label pack sizes can differ a little between shops; each item&rsquo;s panel shows the pack size. Where we mark a size as differing, the cell says so and is left out of totals unless you choose to include it.</p>
<p><strong>Changes.</strong> If a product disappears we show &ldquo;no matching product&rdquo; until a person picks a replacement; replacements and corrections are listed here with dates. 22 December 2026: item names and sizes corrected, one Tesco product replaced, and a number of matches corrected or held.</p>
<p><strong>Who we are and how this is paid for.</strong> We are Yappman Data; the company name, number and registered office are in the footer of every page, and our email address is info@yappman.com. The page is free. No shop pays us or supplies us, and there are no shop affiliate links here. We sell data tools and data licences, described on the <a href="/licences/">licences page</a>; one of them, <a href="https://apify.com/yappman/uk-supermarket-price-scraper?utm_source=data.yappman.com&amp;utm_medium=referral&amp;utm_campaign=basket&amp;fpr=wy5pu7" target="_blank" rel="noopener sponsored">UK Supermarket &amp; Grocery Prices</a> on the Apify Store, prices a shopping list at these shops too.</p>
<p>Not advice, not a government statistic, not a measure of what people paid.</p>

<p class="meta">${names} are named only to say where each price was read. ${out} ${many ? "are named only to say they are" : "is named only to say it is"} not included. We are not affiliated with, endorsed by or supplied by any of them, and we do not have their permission.${schemes.length ? ` ${schemes.join(" and ")} ${schemes.length > 1 ? "are the shops&rsquo; own scheme names" : "is the shop&rsquo;s own scheme name"}.` : ""} Product and brand names belong to their owners.</p>
<p class="meta">To correct a price or match, write to <a href="mailto:info@yappman.com">info@yappman.com</a>; we normally reply within one working day. If a shop asks us in writing to stop, we stop collecting and showing its prices the day we read the message.</p>
`;
}

function build(root) {
  const list = JSON.parse(fs.readFileSync(path.join(root, LIST), "utf8"));
  if (list.schema !== 1 || !Array.isArray(list.items) || !list.items.length) throw new Error(`${LIST}: not the expected shape`);
  const html = body(list, example.load(root));
  const credits = (CREDITS_RE.exec(html) || [""])[0], text = withoutCredits(html).replace(/<[^>]*>/g, " ");                     // what a visitor reads, not attribute names such as aria-live
  if (!credits) throw new Error("the product-photo credits block is missing");
  for (const re of BANNED) if (!CREDITS_ALLOWED.some(a => a.source === re.source)) { const m = re.exec(credits.replace(/<[^>]*>/g, " ")); if (m) throw new Error(`the photo credits contain a banned word ${re}`); }
  for (const re of BANNED) { const m = re.exec(text); if (m) throw new Error(`the page text contains a banned word ${re}, near: ${text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\n/g, " ")}`); }
  const raw = fs.readFileSync(path.join(root, TEMPLATE), "utf8").replace(/\r\n/g, "\n");
  const [head0, rest] = raw.split("<main id=\"main\" tabindex=\"-1\">\n");
  if (!rest || !rest.includes("</main>\n")) throw new Error(`${TEMPLATE}: not the expected page shape`);
  const foot = rest.split("</main>\n").slice(1).join("</main>\n");
  const shopNames = join(shopsOf(list).names);
  const title = HEADING;
  const desc = `Compare UK supermarket prices for your own list: pick everyday items, see the total at ${shopNames} and when the prices were read. Free.`;
  const lines = head0.split("\n");
  const set = (start, v) => { const i = lines.findIndex(l => l.startsWith(start)); if (i < 0) throw new Error("template line missing: " + start); lines[i] = v; };
  set("<title>", `<title>${esc(title)} — Yappman Data</title>`);
  set("<meta name=\"description\"", `<meta name="description" content="${esc(desc)}">`);
  set("<meta property=\"og:title\"", `<meta property="og:title" content="${esc(title)} — Yappman Data">`);
  set("<meta property=\"og:description\"", `<meta property="og:description" content="${esc(desc)}">`);
  set("<meta property=\"og:url\"", `<meta property="og:url" content="${SITE}/basket/">`);
  set("<link rel=\"canonical\"", `<link rel="canonical" href="${SITE}/basket/">`);
  const hi = lines.findIndex(l => l.startsWith("</head>"));
  if (hi < 0) throw new Error("template has no </head>");
  const ld = { "@context": "https://schema.org", "@type": "WebApplication", name: title, url: SITE + "/basket/", description: desc, applicationCategory: "UtilitiesApplication", operatingSystem: "Any (web browser)", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "GBP" }, inLanguage: "en-GB", creator: { "@type": "Organization", name: "Yappman Data", url: SITE + "/" } };
  lines.splice(hi, 0, `<script type="application/ld+json">
${JSON.stringify(ld, null, 2)}
</script>`);
  const ci = lines.findIndex(l => l.startsWith("<link rel=\"stylesheet\""));
  if (ci < 0) throw new Error("template stylesheet line missing");
  lines.splice(ci + 1, 0, "<link rel=\"stylesheet\" href=\"/assets/basket.css\">");
  // the menu is the template page's (one source: _template/); this page's own group is marked active
  const hl = lines.findIndex(l => l.startsWith("<html"));
  if (hl < 0) throw new Error("template has no <html> line");
  lines[hl] = lines[hl].replace(/>$/, ` data-bk-scheme="${LOOKS.scheme}"${LOOKS.theme === "auto" ? "" : ` data-bk-theme="${LOOKS.theme}"`}>`);
  const head = setActive(lines.join("\n"), "free");
  const tail = foot.replace("</body>", "<script src=\"/assets/basket.js\" defer></script>\n</body>");
  if (tail === foot) throw new Error("template has no </body>");
  return new Map([[OUT, pageHead.apply(root, OUT, head + "<main id=\"main\" tabindex=\"-1\">\n" + html + "</main>\n" + tail)]]);
}

function check(root) {
  const bad = [];
  for (const [f, s] of build(root)) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) bad.push(`${f} does not exist; run the build`);
    else if (fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n") !== s) bad.push(`${f} is not what the list gives; run the build`);
  }
  return bad;
}

function write(root, files) {
  const tmp = [];
  try {
    for (const [f, s] of files) { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); const t = p + ".tmp"; tmp.push([p, t]); fs.writeFileSync(t, s); }
    for (const [p, t] of tmp) fs.renameSync(t, p);
  } finally { for (const [, t] of tmp) { try { if (fs.existsSync(t)) fs.unlinkSync(t); } catch { /* shows in git status */ } } }
}

module.exports = { HEADING, build, check, write, shopsOf, BANNED, withoutCredits, CREDITS_ALLOWED, OUT, LIST };

if (require.main === module) {
  const args = process.argv.slice(2);
  let root = ".", doCheck = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--check") doCheck = true;
    else if (args[i] === "--root" && args[i + 1] && !args[i + 1].startsWith("--")) root = args[++i];
    else { console.error("usage error: unknown or incomplete argument " + args[i]); process.exit(2); }
  }
  try {
    if (doCheck) { const bad = check(root); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("the basket page agrees with the list"); }
    else { write(root, build(root)); console.log("wrote " + OUT); }
  } catch (e) { console.error("NOTHING WRITTEN. " + e.message); process.exit(1); }
}
