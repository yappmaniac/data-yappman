"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { parsePage, amounts, audit, table } = require("./audit-actors-page.js");

const item = (name, title, description, prices) => ({ name, title, description,
  currentPricingInfo: { pricingModel: "PAY_PER_EVENT", pricingPerEvent: { actorChargeEvents: Object.fromEntries(Object.entries(prices || {}).map(([k, v]) => [k, { eventPriceUsd: v }])) } } });
const li = (slug, title, text) => `<li><a href="https://apify.com/yappman/${slug}?utm_source=data.yappman.com&amp;fpr=x" rel="sponsored">${title}</a>: ${text}</li>`;
const page = lis => `<html><body><main>\n<ul>\n${lis.join("\n")}\n</ul>\n</main></body></html>`;

test("parsePage reads slug, title and text and decodes entities", () => {
  const e = parsePage(page([li("a-b", "A &amp; B", "Care&rsquo;s data. $0.005 a run.")]));
  assert.deepStrictEqual(e, [{ slug: "a-b", title: "A & B", text: "Care's data. $0.005 a run." }]);
});

test("amounts: per-1,000 is flagged, 'about' totals are skipped", () => {
  const a = amounts("$0.005 a notice ($5.00 per 1,000) plus about $0.105 for the run");
  assert.deepStrictEqual(a.map(x => [x.v, x.per1000]), [[0.005, false], [5, true]]);
});

test("a matching page and Store give no rows", () => {
  const items = [item("x", "X", "Prices from Aldi in Germany.", { run: 0.005, row: 0.002 })];
  const rows = audit(parsePage(page([li("x", "X", "Prices in Germany. $0.005 a run and $0.002 a row ($2.00 per 1,000).")])), items);
  assert.deepStrictEqual(rows, []);
});

test("count mismatch names the missing and the extra Actor", () => {
  const items = [item("x", "X", "d"), item("y", "Y Title", "d")];
  const rows = audit(parsePage(page([li("x", "X", "d"), li("gone", "Gone", "d")])), items);
  assert.strictEqual(rows.length, 1);
  assert.match(rows[0].fact, /missing: Y Title/);
  assert.match(rows[0].fact, /not public: Gone/);
  assert.strictEqual(rows[0].match, "NO");
});

test("a price that is not a Store event price is flagged", () => {
  const items = [item("x", "X", "d", { run: 0.005 })];
  const rows = audit(parsePage(page([li("x", "X", "$0.004 a run.")])), items);
  assert.strictEqual(rows.length, 1);
  assert.match(rows[0].claim, /\$0\.004/);
});

test("the free tier price counts, higher tiers do not", () => {
  const it = item("x", "X", "d");
  it.currentPricingInfo.pricingPerEvent.actorChargeEvents = { row: { eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.004 }, GOLD: { tieredEventPriceUsd: 0.0028 } } } };
  assert.deepStrictEqual(audit(parsePage(page([li("x", "X", "$0.004 a row.")])), [it]), []);
  assert.strictEqual(audit(parsePage(page([li("x", "X", "$0.0028 a row.")])), [it]).length, 1);
});

test("a country the Store names and the entry omits is Partly; adjectives count", () => {
  const items = [item("x", "X", "Prices in Belgium, France and Australia.")];
  const rows = audit(parsePage(page([li("x", "X", "Prices in France and Australian shops.")])), items);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].match, "Partly");
  assert.match(rows[0].fix, /Belgium/);
  assert.doesNotMatch(rows[0].fix, /France|Australia/);
});

test("'five more countries' is flagged as stale framing", () => {
  const items = [item("x", "X", "Aldi in the Netherlands, Germany, Belgium.")];
  const rows = audit(parsePage(page([li("x", "X", "Aldi in the Netherlands, Germany, Belgium and five more countries.")])), items);
  assert.ok(rows.some(r => /five more countries/.test(r.claim)));
});

test("'no ratings' is flagged when the Store description mentions ratings", () => {
  const items = [item("x", "X", "Look up locations with CQC ratings where the file has them.")];
  const rows = audit(parsePage(page([li("x", "X", "One row per location, with no ratings in this version.")])), items);
  assert.ok(rows.some(r => /no ratings/.test(r.claim) && r.match === "NO"));
});

test("'no start fee' and a description that says 'without ratings' are not flagged", () => {
  const items = [item("x", "X", "Listings without ratings.")];
  assert.deepStrictEqual(audit(parsePage(page([li("x", "X", "No start fee. No ratings here.")])), items), []);
});

test("--titles reports a differing title as Info only", () => {
  const rows = audit(parsePage(page([li("x", "Short", "d")])), [item("x", "Long Store Title", "d")], { titles: true });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].match, "Info");
});

test("table prints the report columns", () => {
  const t = table([{ listing: "L", claim: "C|x", fact: "F", match: "NO", fix: "Fix" }]);
  assert.match(t, /^\| Platform \| Listing \| Claim \| Live fact \| Match\? \| Proposed fix \|/);
  assert.match(t, /\| Website \/actors\/ \| L \| C\/x \| F \| NO \| Fix \(public\) \|/);
});

test("the real Actors page parses: unique slugs, every link carries utm and fpr", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "actors", "index.html"), "utf8");
  const e = parsePage(html);
  assert.ok(e.length >= 20);
  assert.strictEqual(new Set(e.map(x => x.slug)).size, e.length);
  const links = html.match(/<li><a href="https:\/\/apify\.com\/yappman\/[^"]*"/g);
  assert.ok(links.every(l => /utm_source=data\.yappman\.com/.test(l) && /fpr=wy5pu7/.test(l)));
});

test("the script makes no authenticated request: it names no token or Authorization header", () => {
  const src = fs.readFileSync(path.join(__dirname, "audit-actors-page.js"), "utf8");
  assert.doesNotMatch(src, /Authorization|APIFY_TOKEN|Bearer|[?&]token=/i);
});
