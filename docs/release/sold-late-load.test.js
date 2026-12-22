"use strict";
// A slow answer must not draw under another choice (review of 22 Dec, M2): the real assets/sold-areas.js and assets/sold-history.js run in a
// small fake page whose files arrive when the test says.   node --test docs/release/sold-late-load.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");

class El {
  constructor(tag) { this.tag = tag; this.children = []; this.value = ""; this.textContent = ""; this.hidden = false; this.disabled = false; this.className = ""; this.listeners = {}; this.href = ""; }
  get firstChild() { return this.children[0] || null; }
  appendChild(c) { this.children.push(c); if (this.tag === "select" && this.children.length === 1 && !this.value) this.value = c.value; return c; }
  removeChild(c) { this.children = this.children.filter(x => x !== c); if (this.tag === "select" && !this.children.some(o => o.value === this.value)) this.value = ""; return c; }
  addEventListener(t, f) { this.listeners[t] = f; }
  get options() { return this.children; }
  get selectedIndex() { return this.children.findIndex(o => o.value === this.value); }
  text() { return this.textContent + this.children.map(c => (c.text ? c.text() : c.nodeValue || "")).join(""); }
}
function page(ids, file, setup) {
  const els = Object.fromEntries(ids.map(i => [i, new El(/region|area|period$|split|district/.test(i) && !/head|status|files|caption|body|table|app/.test(i) ? "select" : "div")]));
  const pending = [];
  if (setup) setup(els);
  const document = { getElementById: id => els[id] || null, createElement: t => new El(t), createTextNode: t => ({ nodeValue: t, text: () => t }) };
  const fetch = url => new Promise(res => pending.push({ url, res }));
  const win = { document, fetch, setTimeout, console };
  const ctx = vm.createContext(Object.assign(win, { window: win }));
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: file });
  const answer = async (sub, body, csv) => {
    const i = pending.findIndex(p => p.url.includes(sub)); assert.ok(i >= 0, "no request for " + sub + " in " + pending.map(p => p.url).join(", "));
    const [p] = pending.splice(i, 1); p.res({ ok: true, json: () => Promise.resolve(body), text: () => Promise.resolve(csv) });
    for (let k = 0; k < 5; k++) await new Promise(r => setImmediate(r));
  };
  const flush = async () => { for (let k = 0; k < 5; k++) await new Promise(r => setImmediate(r)); };
  return { els, pending, answer, flush, change: async (id, value) => { els[id].value = value; await els[id].listeners.change(); await flush(); } };
}

// ---- sold-areas.js ----
const row = (type, period, code, name, median) => ({ periodType: type, period, geography: "authority", code, name, split: "all", sales: 100, median, lowerQuartile: median - 1, upperQuartile: median + 1, lowSample: false });
const AIDX = { month: "2026-10", files: [
  { key: "ah_E12000001_year", region: "E12000001", regionName: "Xland", kind: "authority-year", block: null, rows: 2, authorities: 2 },
  { key: "ah_E12000001_qtr_2010-onwards", region: "E12000001", regionName: "Xland", kind: "authority-quarter", block: "2010-onwards", rows: 2, authorities: 2 },
  { key: "ah_E12000002_year", region: "E12000002", regionName: "Yland", kind: "authority-year", block: null, rows: 1, authorities: 1 },
  { key: "ah_regions", region: null, regionName: null, kind: "region", block: null, rows: 2, authorities: 3 }] };
const E1 = { area: "E12000001", rows: [row("year", "2024", "a1", "Xtown", 111111), row("year", "2024", "a2", "Ytown", 222222)] };
const E2 = { area: "E12000002", rows: [row("year", "2024", "b1", "Ztown", 333333)] };
const QCSV = ["periodType,period,geography,code,name,split,sales,median,lowerQuartile,upperQuartile,lowSample",
  "quarter,2024-Q1,authority,a1,Xtown,all,100,111111,1,2,false", "quarter,2024-Q1,authority,a2,Ytown,all,100,222222,1,2,false"].join("\n");
const AIDS = ["sa-app", "sa-region", "sa-area", "sa-period", "sa-split", "sa-status", "sa-table", "sa-period-head", "sa-caption", "sa-body", "sa-files"];

async function start() {
  const opt = v => { const o = new El("option"); o.value = v; o.textContent = v; return o; };
  const p = page(AIDS, "assets/sold-areas.js", els => { els["sa-period"].appendChild(opt("year")); els["sa-period"].appendChild(opt("quarter")); });
  await p.answer("index.json", AIDX); await p.answer("ah_E12000001_year.json", E1); await p.answer("ah_regions.json", { rows: [] });
  return p;
}

test("sold-areas: an answer for an earlier choice is dropped, so the table never shows one area's figures under another area's name (the review's case)", async () => {
  const p = await start();
  await p.change("sa-area", "a1");                                   // Xtown by year: cached, shown at once
  assert.match(p.els["sa-caption"].text(), /^Xtown, .* by year/);
  await p.change("sa-period", "quarter");                            // quarters: the CSV is slow, so it is still pending
  assert.ok(p.pending.length >= 1 && p.pending.every(x => /qtr/.test(x.url)), "only the quarterly file is pending: " + p.pending.map(x => x.url).join(","));
  await p.change("sa-period", "year");                               // back to years ...
  await p.change("sa-area", "a2");                                   // ... and Ytown
  assert.match(p.els["sa-caption"].text(), /^Ytown, .* by year/);
  assert.strictEqual(p.els["sa-body"].children[0].children[3].textContent, "£222,222");
  while (p.pending.length) { const u = p.pending[0].url; await p.answer(u, null, QCSV); }          // the old quarterly answers arrive late
  assert.match(p.els["sa-caption"].text(), /^Ytown, .* by year/, "the caption is still Ytown by year");
  assert.strictEqual(p.els["sa-body"].children[0].children[3].textContent, "£222,222", "the table still holds Ytown's median, not Xtown's £111,111");
  assert.strictEqual(p.els["sa-period-head"].textContent, "Year");
  assert.strictEqual(p.els["sa-status"].textContent, "", "no stale status or failure text");
});

test("sold-areas: the latest choice still renders when its own answer is the slow one", async () => {
  const p = await start();
  await p.change("sa-area", "a1");
  await p.change("sa-period", "quarter");                            // pending
  while (p.pending.length) { const u = p.pending[0].url; await p.answer(u, null, QCSV); }
  assert.match(p.els["sa-caption"].text(), /^Xtown, .* by quarter/);
  assert.strictEqual(p.els["sa-body"].children[0].children[3].textContent, "£111,111");
});

test("sold-areas: a slow answer for an earlier region does not replace the areas of the region now chosen", async () => {
  const p = await start();
  await p.change("sa-region", "E12000002");                                 // Yland: its yearly file is slow
  assert.strictEqual(p.els["sa-area"].disabled, true, "the area and period choices wait for the region's areas");
  await p.change("sa-region", "E12000001");                                 // back to Xland (cached): its areas fill at once
  const names = () => p.els["sa-area"].children.map(o => o.textContent);
  assert.ok(names().includes("Xtown") && !names().includes("Ztown"));
  await p.answer("ah_E12000002_year.json", E2);                             // the Yland answer arrives late
  assert.ok(names().includes("Xtown") && !names().includes("Ztown"), "still Xland's areas: " + names().join(","));
  assert.strictEqual(p.els["sa-area"].disabled, false);
});

// ---- sold-history.js ----
const HIDS = ["sh-app", "sh-area", "sh-district", "sh-split", "sh-status", "sh-table", "sh-caption", "sh-body", "sh-files"];
const harea = (code, d) => ({ area: code, rows: [{ district: d, year: 2024, split: "all", sales: 50, median: 100000, lowerQuartile: 90000, upperQuartile: 110000, lowSample: false }] });
test("sold-history: a slow answer for an earlier area does not fill the page under the area now chosen", async () => {
  const H = fs.readFileSync(path.join(ROOT, "assets/sold-history.js"), "utf8");
  assert.match(H, /\$\('sh-area'\)\.value !== area/, "the guard is in the script");
  const m = /var (\w+) = document\.getElementById\('sh-app'\)/.exec(H);                // the page needs an app element, an index file and area files: run it as the page does
  const p = page(HIDS, "assets/sold-history.js");
  const idx = { month: "2026-10", areas: [{ area: "AB", districts: 1 }, { area: "CD", districts: 1 }], files: [] };
  assert.ok(p.pending.some(x => x.url.includes("index.json")), "it asks for the index first" + (m ? "" : ""));
  await p.answer("index.json", idx);
  assert.ok(p.pending.some(x => /AB/.test(x.url)), "the first area is asked for");
  await p.change("sh-area", "CD");                                    // the visitor moves on before AB arrives
  await p.answer("AB", harea("AB", "AB1"));
  assert.strictEqual(p.els["sh-district"].children.length, 0, "AB's districts are not drawn under CD");
  await p.answer("CD", harea("CD", "CD1"));
  assert.deepStrictEqual(p.els["sh-district"].children.map(o => o.textContent), ["CD1"]);
});
