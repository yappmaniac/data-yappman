"use strict";
// /basket/prices/ as a visitor gets it: assets/basket.js is run against that page with the files it asks for. node --test docs/release/basket-about-page.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { webcrypto } = require("crypto");
const pilot = require("./build-basket-pilot.js");
const page = require("./build-basket-page.js");
const example = require("./build-basket-example.js");
const ROOT = path.resolve(__dirname, "../.."), read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const LIVE = JSON.parse(read(pilot.LIST)), NAME = { aldi: "Aldi", asda: "Asda", morrisons: "Morrisons", sainsburys: "Sainsbury's", tesco: "Tesco" };
const withShops = (five, removed = []) => {
  const l = JSON.parse(JSON.stringify(LIVE)); l.shops = five ? pilot.SHOPS : pilot.MAIN; l.removedShops = removed;
  for (const it of l.items) { delete it.cells.morrisons; if (five && it.n % 3) it.cells.morrisons = { id: String(700000 + it.n), name: `Thing ${it.n}`, pack: "1", url: `https://groceries.morrisons.com/products/thing/${700000 + it.n}`, q: "o" }; for (const s of removed) delete it.cells[s]; }
  return l;
};
async function visit(list, skip = []) {
  const rows = list.items.flatMap(it => Object.entries(it.cells).filter(([s]) => !skip.includes(s)).map(([s, c]) => ({ retailer: s, retailerProductId: c.id, name: c.name, price: 1.5, scrapedAt: `2027-01-08T0${s === "morrisons" ? 4 : 6}:40:00Z` })));
  const { index, files } = pilot.splitOut(pilot.build(ROOT, rows, null, list), list), served = { "/data/basket-pilot-list.json": JSON.stringify(list), "/data/basket-pilot/index.json": pilot.dump(index) };
  for (const [id, f] of Object.entries(files)) served[`/data/basket-pilot/${id}.json`] = pilot.dump(f);
  const el = {}; for (const id of ["bk-about-head", "bk-fresh", "bk-about-disclaimer"]) el[id] = { textContent: "", hidden: false };
  const win = { console, history: { state: null, pushState() {}, replaceState() {} }, setTimeout, clearTimeout, URL, TextEncoder, crypto: webcrypto, location: { hash: "", pathname: "/basket/prices/" }, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: id => el[id] || null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { classList: { add() {} } } },
    fetch: async u => { const t = served[String(u).split("?")[0]]; return { ok: t !== undefined, status: t === undefined ? 404 : 200, text: async () => t, json: async () => JSON.parse(t), arrayBuffer: async () => new TextEncoder().encode(t).buffer }; } };
  win.window = win; win.self = win; vm.runInNewContext(read("assets/basket.js"), win);
  for (let i = 0; i < 200 && !el["bk-about-disclaimer"].textContent; i++) await new Promise(r => setTimeout(r, 10));
  return { head: el["bk-about-head"].textContent, fresh: el["bk-fresh"].textContent };
}

for (const [what, five, removed, skip, word, names] of [
  ["four shops", false, [], [], "four", ["aldi", "asda", "sainsburys", "tesco"]], ["five shops", true, [], [], "five", ["aldi", "asda", "morrisons", "sainsburys", "tesco"]],
  ["five shops, Morrisons not read that day", true, [], ["morrisons"], "five", ["aldi", "asda", "morrisons", "sainsburys", "tesco"]], ["Morrisons taken off again", true, ["morrisons"], [], "four", ["aldi", "asda", "sainsburys", "tesco"]]]) {
  test(`the prices page, filled in by the script, speaks of the shops of the list file: ${what}`, async () => {
    const v = await visit(withShops(five, removed), skip);
    assert.match(v.head, new RegExp(`items are priced at all ${word} shops`)); assert.match(v.head, new RegExp(`This is ${word} shops and 542 items`));
    assert.deepStrictEqual(Object.keys(NAME).filter(s => v.fresh.includes(NAME[s] + ": ")), names, v.fresh);
    if (skip.length) assert.match(v.fresh, /Morrisons: no prices read on Friday 8 January 2027\./);
  });
}

test("the week page's title lines and text name the shops of the example list, not a shop that joined later", () => {
  const os = require("os"), t = fs.mkdtempSync(path.join(os.tmpdir(), "bk-week-")), l = withShops(true);
  for (const f of [page.LIST, "notices/w41-skipped/index.html", example.FILE]) { fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true }); fs.writeFileSync(path.join(t, f), read(f)); }
  fs.writeFileSync(path.join(t, page.LIST), JSON.stringify(l));
  const h = page.build(t).get(page.WEEKS), head = h.slice(0, h.indexOf("</head>"));
  assert.ok(!head.includes("Morrisons"), "the description would promise weekly totals at Morrisons"); assert.match(head, /everyday items at Aldi, Asda, Sainsbury's and Tesco, one row/);
  assert.match(page.build(t).get(page.OUT).split("</head>")[0], /Aldi, Asda, Morrisons, Sainsbury's and Tesco/);
});
