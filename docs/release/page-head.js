#!/usr/bin/env node
"use strict";
// Search and preview tags of every page: title, description, canonical link, Open Graph and Twitter tags, preview picture, structured data.
//
//   node docs/release/page-head.js --check [--root DIR]    exit 1 and list every page with a missing, wrong or untrue tag
//   node docs/release/page-head.js --write [--root DIR]    rewrite the derived lines (below) of the pages that differ; nothing else is touched
//
// A NEW PAGE: write its own title, description, og:title, og:description, og:url, canonical, og:type, og:site_name, twitter:card and one
// og:image line, then run --write. The derived lines are then:
//   - og:image and its width, height, alt text, and og:locale (from <html lang>). The picture is chosen by PICTURES below.
//   - on an indexable page with no structured data of its own: one block between <!-- site:ld --> markers, with a WebPage and its
//     BreadcrumbList. Name = the page's own <h1>; parents = the folders above it that are pages, by their own <h1>. A page that has a
//     block of its own (Dataset, FAQPage ...) gets none: stamp-latest.js needs exactly one block on the index pages.
// The page builders call apply() on what they write, so a rebuild keeps the lines. Dataset blocks are checked further by check-dataset-ld.js.
// Pages with robots noindex (404, archived copies) need a title and a description, and true share tags if they have any. No network, no clock.
const fs = require("fs");
const path = require("path");
const { pages } = require("./site-template.js");

const SITE = "https://data.yappman.com";
const WIDTH = 1200, HEIGHT = 630, MAX_BYTES = 300 * 1024;
// The first picture says "Once published, revised only to correct errors". That is the rule of our own price series; the monthly and yearly
// tables from public sources are rebuilt with later figures, so they and the Actor pages carry pictures without that line.
const PICTURES = {
  main: { file: "assets/og.png", alt: "Yappman Data. Supermarket shelf prices and public-register data. Once published, revised only to correct errors." },
  tables: { file: "assets/og-tables.png", alt: "Yappman Data. Free tables and samples. Each page names its source and its dates." },
  actors: { file: "assets/og-actors.png", alt: "Yappman Data. Pay-per-use data Actors on the Apify Store." },
};
const TABLES = /^(?:au-food-prices|council-tax|driving-test-wait-index|free-data|gender-pay-gap|rental-yield|sold-prices|uk-chargepoint-counts-2024|[a-z0-9-]+-sample)\//;
const ACTORS = /^(?:actors|bg|demos|hr|ro|sr|uk-cbam-importers|uk-importers-exporters|whats-new)\//;
const LOCALES = { "en-GB": "en_GB", "bg-BG": "bg_BG", "hr-HR": "hr_HR", "ro-RO": "ro_RO", "sr-Latn-RS": "sr_RS" };
const LD_START = "<!-- site:ld -->\n", LD_END = "<!-- /site:ld -->\n";
const LD_BLOCK = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
const DERIVED = /^<meta property="og:(?:image:(?:width|height|alt)|locale)"/;

const lf = s => s.replace(/\r\n/g, "\n");
const NAMED = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", pound: "£", hellip: "…" };
const decode = s => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, h, n) => d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : NAMED[n] !== undefined ? NAMED[n] : m);
const esc = s => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const urlOf = rel => `${SITE}/${rel.replace(/(^|\/)index\.html$/, "$1")}`;
const pictureFor = rel => TABLES.test(rel) ? PICTURES.tables : ACTORS.test(rel) ? PICTURES.actors : PICTURES.main;

function parts(text) {
  const at = text.indexOf("</head>");
  const head = text.slice(0, at < 0 ? 0 : at).replace(/<!--[\s\S]*?-->/g, "");
  const metas = {};
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/g)) {
    const key = (/\b(?:name|property)="([^"]*)"/.exec(tag) || [])[1], value = (/\bcontent="([^"]*)"/.exec(tag) || [])[1];
    if (key) (metas[key] = metas[key] || []).push(decode(value || ""));
  }
  return {
    metas,
    titles: [...head.matchAll(/<title>([\s\S]*?)<\/title>/g)].map(m => decode(m[1]).trim()),
    canonicals: [...head.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map(m => m[1]),
    h1: [...text.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map(m => decode(m[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim()),
    lang: (/<html[^>]*\blang="([^"]*)"/.exec(text) || [])[1],
    noindex: (metas.robots || []).some(v => /noindex/.test(v)),
  };
}

const strip = text => { const a = text.indexOf(LD_START), b = text.indexOf(LD_END); return a < 0 || b < a ? text : text.slice(0, a) + text.slice(b + LD_END.length); };

function trail(root, rel, name) {
  const items = [["Yappman Data", SITE + "/"]], dirs = rel.split("/").slice(0, -2);
  for (let i = 1; i <= dirs.length; i++) {
    const up = dirs.slice(0, i).join("/") + "/index.html", p = path.join(root, up);
    if (!fs.existsSync(p)) continue;
    const h1 = parts(lf(fs.readFileSync(p, "utf8"))).h1[0];
    if (h1) items.push([h1, urlOf(up)]);
  }
  items.push([name, urlOf(rel)]);
  return items.map(([n, item], i) => ({ "@type": "ListItem", position: i + 1, name: n, item }));
}

// The page text with its derived lines as they should be. Text with LF line ends in, LF out.
function apply(root, rel, text) {
  let out = strip(text);
  const p = parts(out), pic = pictureFor(rel), end = out.indexOf("</head>\n");
  if (end < 0) return out;
  const lines = out.slice(0, end).split("\n").filter(l => !DERIVED.test(l));
  const at = lines.findIndex(l => l.startsWith("<meta property=\"og:image\""));
  if (at >= 0) {
    const tags = [["og:image", `${SITE}/${pic.file}`], ["og:image:width", WIDTH], ["og:image:height", HEIGHT], ["og:image:alt", pic.alt]];
    if (LOCALES[p.lang]) tags.push(["og:locale", LOCALES[p.lang]]);
    lines.splice(at, 1, ...tags.map(([k, v]) => `<meta property="${k}" content="${esc(String(v))}">`));
  }
  out = lines.join("\n") + out.slice(end);
  if (p.noindex || !p.h1.length || out.includes("<script type=\"application/ld+json\">")) return out;
  const url = urlOf(rel), name = p.h1[0];
  const doc = { "@context": "https://schema.org", "@graph": [
    { "@type": "WebPage", "@id": url, url, name, description: (p.metas.description || [""])[0], inLanguage: p.lang,
      isPartOf: { "@type": "WebSite", name: "Yappman Data", url: SITE + "/" }, publisher: { "@type": "Organization", name: "Yappman Data", url: SITE + "/" },
      breadcrumb: { "@id": url + "#breadcrumb" } },
    { "@type": "BreadcrumbList", "@id": url + "#breadcrumb", itemListElement: trail(root, rel, name) }] };
  const block = `${LD_START}<script type="application/ld+json">\n${JSON.stringify(doc).replace(/</g, "\\u003c")}\n</script>\n${LD_END}`;
  return out.replace("</head>\n", () => block + "</head>\n");
}

// Real pixel size of a PNG, from its header.
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.toString("latin1", 1, 4) !== "PNG") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
}

function strings(v, out = []) {
  if (typeof v === "string") out.push(v); else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
  return out;
}

function checkLd(rel, text, p, say) {
  const docs = [];
  for (const m of text.matchAll(LD_BLOCK)) { try { docs.push(JSON.parse(m[1])); } catch { say("a structured data block is not valid JSON"); } }
  if (!docs.length && !p.noindex) say("no structured data; run page-head.js --write");
  for (const d of docs) {
    if (!d || d["@context"] !== "https://schema.org") say("structured data without the schema.org context");
    const nodes = d && d["@graph"] || [d];
    for (const n of nodes) {
      if (!n || !n["@type"]) { say("structured data without a type"); continue; }
      if (n.url !== undefined && n.url !== urlOf(rel)) say(`structured data names another address: ${n.url}`);
      for (const v of n.variableMeasured || []) if (v && v.name === "Column" && v.description === "Description") say("structured data lists a table's heading row as a column");
      if (n["@type"] === "FAQPage") {
        const seen = decode(text.slice(text.indexOf("</head>")).replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
        for (const q of n.mainEntity || []) if (!seen.includes(q.name) || !seen.includes(q.acceptedAnswer.text)) say(`a question or answer in the structured data is not on the page: ${q.name}`);
      }
    }
    for (const s of strings(d)) {
      if (/&(?:[a-z]+|#\d+);/i.test(s)) say(`HTML code inside structured data text: ${/&(?:[a-z]+|#\d+);/i.exec(s)[0]}`);
      if (s.includes("\uFFFD")) say("a broken character in the structured data");
    }
  }
  return docs;
}

// The facts in these tags that move with the data: each is tied to the file or the page text it comes from.
function checkFacts(rel, text, p, docs, root, say) {
  const index = { "shelf-price-index/index.html": "data/v1/uk-shelf-price-index.json", "au-shelf-price-index/index.html": "data/v1/au-shelf-price-index.json" }[rel];
  if (index && fs.existsSync(path.join(root, index))) {
    const last = JSON.parse(fs.readFileSync(path.join(root, index), "utf8")).map(r => r.publishedAt).sort().pop().slice(0, 10);
    for (const d of docs) if (d["@type"] === "Dataset" && d.dateModified !== last) say(`dateModified is ${d.dateModified}, the data were last published on ${last}`);
  }
  if (rel === "au-shelf-price-index/index.html" && fs.existsSync(path.join(root, "data-status/index.html"))) {
    const row = lf(fs.readFileSync(path.join(root, "data-status/index.html"), "utf8")).split("\n").find(l => l.includes("<tr><th scope=\"row\"><a href=\"/au-shelf-price-index/\">")) || "";
    const since = (/Paused since (\d+ \w+ \d{4})/.exec(row) || [])[1];
    const texts = [p.metas.description, p.metas["og:description"], docs.map(d => d.description)].flat();
    for (const t of texts) if (since ? !(t || "").includes(`aused since ${since}`) : /aused since/.test(t || "")) say(`a description and /data-status/ disagree on whether the index is paused${since ? ` (since ${since})` : ""}`);
    for (const d of docs) if (since && /\.\.$/.test(d.temporalCoverage || "")) say("temporalCoverage is open-ended while the index is paused");
  }
  if (rel === "actors/index.html") {
    const shown = [...text.matchAll(/<li><a href="(https:\/\/apify\.com\/yappman\/[a-z0-9-]+)[^"]*" rel="sponsored">([\s\S]*?)<\/a>/g)].map(m => `${decode(m[2])} ${m[1]}`);
    for (const d of docs) if (d["@type"] === "ItemList" && JSON.stringify(d.itemListElement.map(i => `${i.item.name} ${i.item.url}`)) !== JSON.stringify(shown)) say("the ItemList is not the list of Actors on the page");
  }
}

function check(root) {
  const bad = [], titles = new Map(), descriptions = new Map();
  const mapFile = path.join(root, "sitemap.xml");
  const listed = fs.existsSync(mapFile) ? new Set([...fs.readFileSync(mapFile, "utf8").matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1])) : null;
  for (const rel of pages(root)) {
    const say = m => bad.push(`${rel}: ${m}`);
    const text = lf(fs.readFileSync(path.join(root, rel), "utf8")), p = parts(text), own = urlOf(rel);
    const one = key => { const v = p.metas[key] || []; if (v.length !== 1 || !v[0].trim()) say(`needs exactly one ${key} tag, has ${v.length}`); return v[0] || ""; };
    if (p.titles.length !== 1 || !p.titles[0]) say(`needs exactly one title, has ${p.titles.length}`);
    if (p.h1.length !== 1) say(`needs exactly one h1, has ${p.h1.length}`);
    const title = p.titles[0] || "", desc = one("description");
    if (desc.length < 50) say("the description is under 50 characters");
    if (/(…|\.\.\.)$/.test(desc)) say("the description is cut off");
    if (/\uFFFD/.test(title + desc)) say("a broken character in the title or description");
    const docs = checkLd(rel, text, p, say);
    if (!p.noindex || p.metas["og:title"]) {                     // a noindex page may do without share tags; if it has them they must be true
      if (one("og:title") !== title) say("og:title is not the title");
      if (one("og:description") !== desc) say("og:description is not the description");
      if (one("og:url") !== own) say(`og:url is not ${own}`);
      if (one("og:site_name") !== "Yappman Data") say("og:site_name is not Yappman Data");
      if (!["website", "article"].includes(one("og:type"))) say("og:type is not website or article");
      if (one("twitter:card") !== "summary_large_image") say("twitter:card is not summary_large_image");
      const image = one("og:image"), file = image.startsWith(SITE + "/") ? path.join(root, image.slice(SITE.length + 1)) : null;
      if (!file || !fs.existsSync(file)) say(`the preview picture does not exist on this site: ${image}`);
      else {
        const s = pngSize(file);
        if (!s) say("the preview picture is not a PNG");
        else {
          if (s.width !== WIDTH || s.height !== HEIGHT) say(`the preview picture is ${s.width} x ${s.height}, not ${WIDTH} x ${HEIGHT}`);
          if (s.bytes > MAX_BYTES) say(`the preview picture is ${s.bytes} bytes, over ${MAX_BYTES}`);
          if (one("og:image:width") !== String(s.width) || one("og:image:height") !== String(s.height)) say("the stated picture size is not its real size; run page-head.js --write");
        }
      }
      if (one("og:image:alt").length < 20) say("the preview picture has no text description");
      if (!LOCALES[p.lang]) say(`the page language ${p.lang} has no entry in LOCALES`);
    }
    if (!p.noindex) {
      if (p.canonicals.length !== 1 || p.canonicals[0] !== own) say(`needs one canonical link, to ${own}`);
      for (const [map, value, what] of [[titles, title, "title"], [descriptions, desc, "description"]]) { if (map.has(value)) say(`same ${what} as ${map.get(value)}`); else map.set(value, rel); }
      if (listed && !listed.has(own)) say("not in sitemap.xml");
    } else if (listed && listed.has(own)) say("is noindex but in sitemap.xml");
    checkFacts(rel, text, p, docs, root, say);
    if (apply(root, rel, text) !== text) say("its derived lines are out of date; run page-head.js --write");
  }
  return bad;
}

function write(root) {
  const done = [];
  for (const rel of pages(root)) {
    const file = path.join(root, rel), raw = fs.readFileSync(file, "utf8"), text = lf(raw), next = apply(root, rel, text);
    if (next !== text) { fs.writeFileSync(file, raw.includes("\r\n") ? next.replace(/\n/g, "\r\n") : next); done.push(rel); }
  }
  return done;
}

module.exports = { apply, check, write, parts, pictureFor, pngSize, urlOf, PICTURES };

if (require.main === module) {
  const args = process.argv.slice(2);
  let root = ".", mode = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--check" || args[i] === "--write") mode = args[i];
    else if (args[i] === "--root" && args[i + 1] && !args[i + 1].startsWith("--")) root = args[++i];
    else { console.error("usage error: unknown or incomplete argument " + args[i]); process.exit(2); }
  }
  if (!mode) { console.error("usage: page-head.js --check | --write [--root DIR]"); process.exit(2); }
  if (mode === "--write") { const d = write(root); console.log(d.length ? `rewrote the derived lines of ${d.length} page(s)` : "nothing to rewrite"); }
  else { const bad = check(root); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log(`the search and preview tags of ${pages(root).length} pages are complete and true to their pages`); }
}
