"use strict";
// Aisle and sub-aisle icons (Russell's chosen filled set, 28 files): node --test docs/release/basket-icons.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.resolve(__dirname, "../..");
const DIR = path.join(ROOT, "assets/icons/basket");
const LIST = JSON.parse(fs.readFileSync(path.join(ROOT, "data/basket-pilot-list.json"), "utf8"));
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
// sha256 of each file as delivered in basket-aisle-icons-filled-28.zip (zip sha256 29b7c7ee...), checked against filled-set-sha256.txt on 16 Dec 2026
const SHA = {
  "soup": "1c24082a2f9c29809b7ae8dfa11a75ed0c2e1365bedaa581f278d10634457bb8",
  "stock-gravy": "f59dcee3a3183dfab388fb13c49005d7facb2e7a937ab1ca05b8666fcec2db15",
  "puddings": "edecd360ab4c39ee86882a480779277dc1672486f190eaebb18f5691ba385d96",
  "snacks": "e124d478cd8bd26f6e5190857a37075687ce78ecba7f88cf7c1093065941aa38",
  "cooking-sauces": "26929b7b224943eae1bbf54484a25a5eae7df6b5f1537ca9e80d8e8d2f4d35e0",
  "yogurt": "33f32221dd0b3cfae5e77810b8f27513510daa1e82560ac1b9cf8c9f192874ca",
  "laundry": "b78679c51a366752cb853f7ddf54033bb2c2a8dafdf400a7143443cc92b064a1",
  "dishes": "4a8d17b4cad6db0042d6755455848416c41508c9738e1cb8dea59d856d6f89e5",
  "paper-bags": "1eb0e662a27b674df36892031a34b929e3a8952160e935e3ad2170cf3201a238",
  "cleaning": "6cc72e617fbcbee95c7e632eea924263f2afdeb74642db0c19d7ba5ffd658e22",
  "soft-drinks": "d2728428e68da59e802004912bf96f6241a9bef27839b72d0914d59be797bb1b",
  "juice-water": "a11c0f32f2fc5d6a47cc24ebee8a7685875cc5a81acad1c65ebce7c172194b90",
  "hot-drinks": "165e13ee6d19d4d86d544ee5589dac5eeeb3bbf3214f2c0d8b42fc45a9edb873",
  "hair": "7de9e63f820db5cb2f8c2a9f1bd0a03d866bc53cc32470dfd2c44c99599ce43b",
  "deodorant-shaving": "837d8b0ed77b76b3413a112d89e34456d98c2ab8916afee55a4d080c858a059f",
  "period-baby": "48794e7d8112cbebebe1a43c128978ba5eba3a693c8032ccc4046bd49bcf7b33",
  "skin-bath": "7b6d509a947e7b029c95165412cf1e1aeb6500da1469c8547fd51490675213c8",
  "bacon-ham-sausages": "c9ddcdf942acf78fceb01aea225e3d39c353e55388d6dbe0a934a457f45ee185",
  "bakery": "44104bee0193240fba29112ea0087d8007a8bd8160263f9874e7d5b02a798b13",
  "baking": "6f2f3bf78e4772eb5197eebb23ed81b16d8be3d3bd69f78b67e5251dc1519e30",
  "beef-pork-lamb": "2b21c3841890e7d560979780b396bc9230868523085016588562cfeae6026ae5",
  "biscuits-spreads": "66c87fd31f66893e2356028862289dcf4e6273963f283ee1bf14467e1343cb64",
  "breakfast": "4dbcd32e0b30bd93a7a1a115b243bf469b852a2fc8b53c8ed596e14979161b58",
  "cheese": "8b0883042bc42b9a152fe22186b31ebe5f81c2710ce7c2e8097b665f1acdfe18",
  "chicken-turkey": "8c5262ec623359e681d1c0213719954b285f02da7a7a1f4f5fda4253b88b8c8c",
  "cupboard": "adbe539bdf06daf4011abfad54728ea3396c7499bb1dc6ab6b8daa70c4731d31",
  "dairy-eggs": "31e247ac16b3ac758fca929aadb48541026720df02e93d80e5b79f659a14ddfe",
  "drinks": "e25c4ce9ce7b6013fb1a2c9ed4a580b9ff58c12d3a7771bbc6361799dfc602d3",
  "eggs-butter-yogurt": "28efcefaab6aa39d26206c3d0c24fcf73afb5f9abfd92ce39249a8710951436f",
  "fish": "6660da2a5147af778b759d373bfdd6b475422b4bc94b8ff414c3aedd8f9fc581",
  "frozen": "7f7dae96a03b75ebecb3a72418db8ec1fbccf2aeb77b8549c9c382b8e8a3aa41",
  "fruit": "d27816273623b7f2c193e365ffcc93de3d72ff8ea7fb76416f48eb5c28584d8d",
  "fruit-veg": "f4046677ebb95259fd010480c6d54f6bb99875f6e8394f5a5fde69d04e00ae47",
  "household": "79245835d8f96e663fc08566e68733de1603e1197cde6d00c309d0f8d62f46bd",
  "meat": "a0508639f3626bb019f32d0b5bb952c501b7e0a2ae928bce72d468303a8d49df",
  "milk-cream": "8883f615a5cf1e633d8126b4e8572cfe7b8f2e908cb61710c6dd9e9d46e712e0",
  "other": "eafc16e16e93867fc63f79564b924fb0b86b8d344d4d887f6a891892aa3b720e",
  "pasta-rice": "867afbaa262c81f97354a8f1d18f6b7e36c270b78a0d98625a1a6c6689d17b48",
  "personal-care": "9ba1ad60d88a6a483274926bbda3879786a2ff67b6e648ff8a052063c4299b9e",
  "ready": "488b0b48658ab7a9dfad8c4698d8c696020bf151ccca09ffc52541cc5444c06c",
  "roots": "7b5c17086b9edb9e3faf12fe85cc7e11fce576bfaeaa86e4e6b4fd05fa331c85",
  "salad": "fa5409c096b7e82e7f67a90afb7c2628482616a1c71667506f9daa63657b20b8",
  "sauces": "5121fa22b9d835ac4d1ae5b87239377b5f20d758d323f8b79075184c6adb350a",
  "tins-soup": "e27a0d56a0357984b74ada848f003cd4c35c6a32e189810edeb6d2118fb527b4",
  "veg": "17d12659599cf0718e1324f5a05bed0ae197ecedce7a7fe5598b7ae7c9d595d6"
};

test("every aisle and sub-aisle id in the list has an icon, and no other file is shipped", () => {
  const ids = new Set(); for (const g of LIST.groups) { ids.add(g.id); for (const s of g.subs || []) ids.add(s.id); }
  const files = fs.readdirSync(DIR).sort();
  assert.deepStrictEqual(files, [...ids].map(i => i + ".svg").sort());
  assert.strictEqual(files.length, 45);
  assert.deepStrictEqual(Object.keys(SHA).sort(), [...ids].sort());
});

test("each icon is byte-identical to the chosen set (sha256), small, 24 by 24, and made only of plain shapes: no script, style, link, image or external reference", () => {
  let total = 0;
  for (const [id, h] of Object.entries(SHA)) {
    const b = fs.readFileSync(path.join(DIR, id + ".svg")); total += b.length;
    assert.strictEqual(crypto.createHash("sha256").update(b).digest("hex"), h, id);
    const t = b.toString("utf8").replace('xmlns="http://www.w3.org/2000/svg"', "");
    assert.match(t, /^<svg [^>]*viewBox="0 0 24 24" width="24" height="24"/, id);
    assert.doesNotMatch(t, /<script|<style|href|xlink|https?:|\bon\w+=|<image|<foreignObject|javascript:|<use|<!ENTITY|<!DOCTYPE/i, id);
    for (const tag of t.match(/<[a-zA-Z]+/g)) assert.ok(["<svg", "<circle", "<ellipse", "<polygon", "<polyline", "<rect"].includes(tag), id + " " + tag);
  }
  assert.ok(total < 32000, "total icon weight " + total);
});

test("the page shows the icon beside each aisle and sub-aisle heading: decorative img from the site's own assets, alt empty and aria-hidden, width and height set, id checked against the list, no innerHTML", () => {
  const js = read("assets/basket.js"), css = read("assets/basket.css");
  assert.match(js, /i\.src = '\/assets\/icons\/basket\/' \+ id \+ '\.svg'; i\.width = 24; i\.height = 24; i\.alt = ''; i\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(js, /\/\^\[a-z\]\+\(-\[a-z\]\+\)\*\$\/\.test\(id\)/);
  assert.match(js, /withIcon\(b, a\.id\)/); assert.match(js, /withIcon\(b, id === '\*' \? g\.id : id\)/); assert.match(js, /withIcon\(el\(sec\.sub \? 'h4' : 'h3'/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.doesNotMatch(js, /https?:\/\/[^'" ]*\.svg/);
  assert.match(css, /\.bk-ico \{ width: 24px; height: 24px;/); assert.match(css, /\.bk-aisle\[aria-pressed=true\] \.bk-ico \{ background: #fff;/);
});
