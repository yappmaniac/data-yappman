// Tests for the Christmas basket page chart: a fixed item set (not optional, no pack-changed cell, priced at all four retailers in every week plotted).
//   node --test docs/release/christmas-chart.test.js
// The daily christmas-basket-sync workflow replaces data/christmas-basket.json without running tests, so nothing here may depend on
// the newest week: exact values come from invented rows and from weeks W44-W48 as applied on 29 Nov 2026 (skipped if W48 is ever revised).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "christmas-basket", "index.html"), "utf8");
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "christmas-basket.json"), "utf8"));
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(x => x.includes("SUMMARY_URL")).replace('const SUMMARY_URL = "/data/christmas-basket.json";', 'const SUMMARY_URL = "[DATA]";');
assert.ok(script.includes('"[DATA]"'), "the page script must not fetch during tests");
const ctx = { window: {}, document: { getElementById: () => null, querySelectorAll: () => [] }, fetch: () => Promise.reject() };
vm.createContext(ctx);
vm.runInContext(script + "\nthis.fixedSeries = fixedSeries; this.chartSvg = chartSvg; this.MIN_FIXED = MIN_FIXED;", ctx);
const R = ["tesco", "sainsburys", "asda", "aldi"];
const row = (n, p, flags) => Object.assign({ n }, Object.fromEntries(R.map(r => [r, p])), flags ? { flags } : {});
const week = (wk, ns, extra) => ({ week: wk, items: ns.map(n => row(n, 1)).concat(extra || []) });
const base = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const weeksOf = fx => Array.from(fx.pts, p => p.week);

test("invented rows: optional, pack-changed, missing, zero and non-number prices are left out", () => {
  const w = week("2026-W01", base, [row(3, 9, { tesco: ["optional"] }), row(28, 9), row(15, 2, { asda: ["pack-changed"] }),
    Object.assign(row(16, 2), { aldi: null }), Object.assign(row(17, 2), { asda: 0 }), Object.assign(row(18, 2), { tesco: "2" }), Object.assign(row(19, 2), { tesco: NaN })]);
  const fx = ctx.fixedSeries([w]);
  assert.equal(fx.count, 10);
  assert.deepEqual({ ...fx.pts[0].fixedTotal }, { tesco: 10, sainsburys: 10, asda: 10, aldi: 10 });
});
test("invented rows: an item missing in a later week leaves every week; weeks are put in order", () => {
  const w2 = week("2026-W02", base); w2.items.find(i => i.n === 14).asda = null; w2.items.forEach(i => { i.tesco = 2; });
  const fx = ctx.fixedSeries([w2, week("2026-W01", base)]);
  assert.equal(fx.count, 9);
  assert.deepEqual(weeksOf(fx), ["2026-W01", "2026-W02"]);
  assert.equal(fx.pts[0].fixedTotal.asda, 9); assert.equal(fx.pts[1].fixedTotal.tesco, 18);
});
test("invented rows: a week that would cut the set below the minimum is left out and named", () => {
  const bad = week("2026-W02", base); bad.items.forEach(i => { i.asda = null; });
  const fx = ctx.fixedSeries([week("2026-W01", base), bad, week("2026-W03", base), { week: "2026-W04" }, null]);
  assert.equal(fx.count, 10);
  assert.deepEqual(weeksOf(fx), ["2026-W01", "2026-W03"]);
  assert.deepEqual(Array.from(fx.skipped), ["2026-W02"]);
  assert.match(ctx.chartSvg([week("2026-W01", base), bad]), /Left out of the chart, because too few items were priced at all four retailers: 2026-W02\./);
  assert.equal(ctx.fixedSeries([bad]).pts.length, 0);
  assert.doesNotMatch(ctx.chartSvg([bad]), /<svg/);
  assert.equal(ctx.chartSvg([]), "");
});
const upTo48 = data.weeks.filter(w => w.week >= "2026-W44" && w.week <= "2026-W48");
const w48 = upTo48.find(w => w.week === "2026-W48");
const asApplied = upTo48.length === 5 && !!w48 && w48.appliedAt === "2026-11-29T06:15:42Z";
test("weeks W44-W48 as applied on 29 Nov 2026 give the 15-item totals used in the 1 Dec post", { skip: asApplied ? false : "W44-W48 have been revised since 29 Nov 2026" }, () => {
  const fx = ctx.fixedSeries(upTo48);
  assert.equal(fx.count, 15);
  const t = (wk, r) => fx.pts.find(p => p.week === wk).fixedTotal[r];
  assert.equal(t("2026-W44", "tesco"), 46.19); assert.equal(t("2026-W48", "tesco"), 46.22);
  assert.equal(t("2026-W44", "sainsburys"), 40.24); assert.equal(t("2026-W48", "sainsburys"), 39.95);
  assert.equal(t("2026-W44", "asda"), 42.77); assert.equal(t("2026-W48", "asda"), 35.73);
  assert.equal(t("2026-W44", "aldi"), 33.78); assert.equal(t("2026-W48", "aldi"), 32.18);
  assert.equal(t("2026-W47", "asda"), 42.87); // the page note: 42.87 - 35.73 = 7.14 = 20.00 - 12.86 (item 1 at Asda)
});
test("the current data file, whatever weeks it holds: the caption and the label state the plotted count", () => {
  const fx = ctx.fixedSeries(data.weeks), svg = ctx.chartSvg(data.weeks);
  assert.ok(fx.count === 0 || fx.count >= ctx.MIN_FIXED);
  if (fx.pts.length) {
    assert.ok(svg.includes(`Total of the ${fx.count} items priced at all four retailers in every week shown; the same items each week.`));
    assert.ok(svg.includes(`role="img" aria-label="Line chart: weekly total of the same ${fx.count} items at each retailer, `));
    assert.match(svg, /style="width:26px;height:8px;display:inline-block;vertical-align:middle"/);
  }
  assert.doesNotMatch(html, /id="cb-chart" role="img"/);
});

test("the series has ended: the page says so and never shows an out of date warning", () => {
  assert.match(html, /The series ended on 24 December 2026; gaps are listed in the notes\./);
  assert.doesNotMatch(html, /Intended daily|is intended to be read|may be out of date|cb-stale/);
});
