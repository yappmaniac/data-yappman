"use strict";
// Wording that depends on how many items a person checked and how many shops price each item. Synthetic lists only.   node --test docs/release/basket-wording.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const pilot = require("./build-basket-pilot.js");
const pageBuilder = require("./build-basket-page.js");

const TPL = '<!DOCTYPE html>\n<html>\n<head>\n<title>x</title>\n<meta name="description" content="x">\n<meta property="og:title" content="x">\n<meta property="og:description" content="x">\n<meta property="og:url" content="x">\n<link rel="canonical" href="x">\n<link rel="stylesheet" href="/assets/site.css">\n</head>\n<body>\n<!-- site:nav active=institutions -->\n<nav aria-label="Main"><button class="nav-top" aria-expanded="false" aria-controls="panel-actors">actors</button><button class="nav-top" aria-expanded="false" aria-controls="panel-free">free</button><button class="nav-top active" aria-current="true" aria-expanded="false" aria-controls="panel-institutions">institutions</button></nav>\n<!-- /site:nav -->\n<main id="main" tabindex="-1">\nold\n</main>\n<footer>f</footer>\n</body>\n</html>\n';
const cell = (id, name) => ({ id, name, pack: "1kg", url: "https://example.com/" + id, q: "o", sz: 1000, su: "g" });
const item = (n, shops) => ({ n, id: "i" + n, g: "g1", name: "Item " + n + ", 1 kg", kind: "o", cells: Object.fromEntries(shops.map(s => [s, cell(`${s}${n}`, `${s} ${n}`)])) });
const ALL = ["aldi", "asda", "sainsburys", "tesco"];
const base = extra => ({ schema: 1, version: "t", checkedOn: "2026-11-17", retired: [], groups: [{ id: "g1", name: "Group one" }], shops: ALL, statements: { storeSetting: true, dailyRead: true }, removedShops: [],
  items: [item(0, ALL), item(1, ["asda", "tesco"]), item(2, ["asda", "sainsburys", "tesco"]), item(3, ALL)], ...extra });
function page(list) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bkw-"));
  fs.mkdirSync(path.join(root, "data")); fs.mkdirSync(path.join(root, "notices/w41-skipped"), { recursive: true });
  fs.writeFileSync(path.join(root, "notices/w41-skipped/index.html"), TPL);
  fs.writeFileSync(path.join(root, pilot.LIST), JSON.stringify(list));
  return pageBuilder.all(pageBuilder.build(root)).replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
}

test("a list where every item has the same shops keeps the old sentences", () => {
  const p = page(base({ items: [item(0, ALL), item(1, ALL)] }));
  assert.match(p, /check of 2 everyday items that we chose, at four shops\./);
  assert.match(p, /We wrote the list by hand/); assert.match(p, /A person checked every match on 17 November 2026\./);
});

test("items priced at two to four shops: the page says so and gives the per-shop counts, never 'at four shops'", () => {
  const p = page(base());
  assert.match(p, /each matched to a product at two to four of Aldi, Asda, Sainsbury&rsquo;s and Tesco \(Aldi 2, Asda 4, Sainsbury&rsquo;s 3, Tesco 4\)/);
  assert.doesNotMatch(p, /everyday items that we chose, at four shops/);
  const desc = p.match(/<meta name="description" content="([^"]*)">/)[1];
  assert.doesNotMatch(desc, /at four shops|list of \d/);                                // the meta description (shared with JSON-LD and og) makes no coverage or count claim
});

test("when a person checked only the first items the page says which, and that the rest were matched by a script", () => {
  const p = page(base({ checkedItems: 2 }));
  assert.match(p, /We chose the original 2 items by hand; the other 2 were picked by a script from product types we named by hand\./);
  assert.match(p, /A person checked the original 2 matches on 17 November 2026\. The other 2 were matched by a script; a person has not yet checked them line by line\./);
  assert.doesNotMatch(p, /A person checked every match/); assert.doesNotMatch(p, /We wrote the list by hand/); assert.doesNotMatch(p, /flavoured/);
  assert.doesNotMatch(p, /\[|\]|DD |placeholder/i);
});

test("a sample-check date, once the list carries one, replaces the 'not yet checked' sentence", () => {
  const p = page(base({ checkedItems: 2, sampleCheckedOn: "2026-12-20" }));
  assert.match(p, /a person checked a sample of them on 20 December 2026\./); assert.doesNotMatch(p, /has not yet checked them line by line/);
});

test("the generator refuses a display name with a dangling unit or ' x ml' and the committed names pass the same rule", () => {
  const cp = require("child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bkg-"));
  const mk = name => [{ slot: "x-1", category: "cupboard", variant: "comparable own-label", name, cells: [{ shop: "tesco", quality: "comparable own-label", id: "1", url: "https://www.tesco.com/shop/en-GB/products/1", name: "n", pack: "1kg", ean: [] }] }];
  for (const bad of ["Golden breadcrumbs g, 175 g", "Dark choc ices x ml, 560 ml", "Banana flavoured milk l, 1 litre", "Olive oil ltr, 1 litre"]) {
    fs.writeFileSync(path.join(dir, "p.json"), JSON.stringify(mk(bad)));
    const r = cp.spawnSync("python", ["-I", path.join(__dirname, "make_basket_pilot_list.py"), path.join(dir, "p.json"), "--out", path.join(dir, "out.json")], { encoding: "utf8" });
    assert.notStrictEqual(r.status, 0, bad); assert.match(r.stderr + r.stdout, /look generated/, bad);
  }
  fs.writeFileSync(path.join(dir, "p.json"), JSON.stringify(mk("Golden breadcrumbs, 175 g")));
  const ok = cp.spawnSync("python", ["-I", path.join(__dirname, "make_basket_pilot_list.py"), path.join(dir, "p.json"), "--out", path.join(dir, "out.json")], { encoding: "utf8" });
  assert.strictEqual(ok.status, 0, ok.stderr);
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/basket-pilot-list.json"), "utf8"));
  for (const it of list.items) {
    const b = it.name.split(",").slice(0, -1).join(",") || it.name;
    assert.doesNotMatch(b, /(^|\s)(g|kg|ml|l|cl|ltr|x|pk|pack|packs|litre|litres|pint|pints)(\s|$)/i, it.name);
    assert.doesNotMatch(it.name, /\bx\s*(g|ml)\b/i, it.name);
  }
});
