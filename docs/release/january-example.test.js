"use strict";
// The Christmas basket page after Christmas: no link to the seasonal example Task, and a dated January example.
//   node --test docs/release/january-example.test.js
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n").replace(/&rsquo;/g, "'").replace(/&pound;/g, "£");
const main = f => { const h = read(f); return h.slice(h.indexOf("<main"), h.indexOf("</main>")); };
test("no page links to the Christmas example Task", () => {
  const files = [];
  (function walk(d) { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules" || (d === "" && e.name === "docs")) continue;
    const p = d ? `${d}/${e.name}` : e.name;
    if (e.isDirectory()) walk(p); else if (/\.(html|tpl|txt|xml)$/.test(e.name)) files.push(p);
  } })("");
  assert.ok(files.length > 90);
  for (const f of files) assert.ok(!read(f).includes("christmas-dinner-prices-four-supermarkets"), f);
});

test("the January example: dated, one barcode a row in the public basket list, no name, health or cheapest claim", () => {
  const m = main("christmas-basket/index.html"), s = m.slice(m.indexOf('<h2 id="january">'), m.indexOf('<h2 id="data">'));
  assert.ok(m.includes('<h2 id="january">') && s.length > 300);
  assert.match(s, /20 December 2026 \(ISO week 51\)/); assert.match(s, /href="\/basket\/"/);
  assert.doesNotMatch(s, /veganuary|vegan|health|cheap|partner/i);
  const items = JSON.parse(read("data/basket-pilot-list.json")).items;
  const rows = [...s.matchAll(/<tr><th scope="row">(.*?)<\/th>((?:<td class="num">£\d+\.\d\d<\/td>){3})<\/tr>/g)];
  assert.equal(rows.length, 2);
  for (const id of ["alpro-soya-chilled-drink-1000ml", "ramonas-original-heavenly-houmous-500g"]) {
    const it = items.find(i => i.id === id), shops = ["tesco", "sainsburys", "asda"];
    assert.equal(new Set(shops.map(x => it.cells[x].ean[0])).size, 1, id);
    assert.ok(rows.some(r => r[1].replace("'", "") === it.name), it.name);
  }
});
