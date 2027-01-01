"use strict";
// What a visitor's feedback of 1 January 2027 changed on /basket/: larger pictures, fewer words, missing items said plainly.   node --test docs/release/basket-feedback.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const JS = read("assets/basket.js"), CSS = read("assets/basket.css").replace(/\/\*[\s\S]*?\*\//g, "");
const fn = name => JS.match(new RegExp(`  function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\n`))[0];

test("pictures on a phone: 88 to 96 px in the list, beside the prices and not above them; the quantity stands under the picture", () => {
  const rows = CSS.split("\n").filter(l => l.startsWith("#bk-app[data-look=rows]")).join("\n"), px = +/\.bk-card \.bk-photo \{ width: (\d+)px; height: \1px; \}/.exec(rows)[1];
  assert.ok(px >= 88 && px <= 96, String(px)); assert.match(rows, /\.bk-card \.bk-thumb \{ grid-row: 1 \/ span 2; grid-column: 1;/); assert.match(rows, /\.bk-pr \{ grid-row: 2 \/ span 2; grid-column: 2; \}/); assert.match(rows, /\.bk-card \.bk-qty \{ grid-row: 3; grid-column: 1;/);
  assert.match(rows, /\.bk-pt \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/, "two shops in a line, whatever their number");
});
test("the photo in the item's panel: sized from the file, never more than one and a half times its width, so a larger file fills the panel without a change here", () => {
  const made = (w, photo) => { const i = { naturalWidth: w, style: {}, attrs: { width: 1, height: 1 }, removeAttribute(k) { delete this.attrs[k]; }, addEventListener(e, f) { this.on = f; } }, box = { firstChild: i };
    new Function("thumbNode", "photoOf", "SHARP", fn("bigPhoto") + "return bigPhoto;")(() => box, () => photo, 1.5)({}); return { box, i }; };
  for (const [w, px] of [[160, "240px"], [50, "75px"], [600, "900px"]]) { const { i, box } = made(w, {}); assert.strictEqual(i.style.width, px); assert.deepStrictEqual(i.attrs, {}); assert.match(box.className, /bk-big/); }
  const late = made(0, {}); assert.strictEqual(late.i.style.width, undefined); late.i.naturalWidth = 100; late.i.on(); assert.strictEqual(late.i.style.width, "150px", "set when the file has come");
  assert.strictEqual(made(24, null).i.style.width, undefined, "our own drawing is not touched"); assert.match(JS, /var SHARP = 1\.5;/); assert.match(CSS, /\.bk-photo \{ max-width: 100%;/);
});
test("a press on the photo shows it alone: a real button with a name, the credit stays beside it, and the way back returns to the same button", () => {
  assert.match(JS, /var pb = el\('button', null, 'bk-photobtn'\); pb\.type = 'button'; pb\.dataset\.k = 'photo'; pb\.setAttribute\('aria-label', 'Show only the photo of ' \+ it\.name\)/);
  const f = fn("openPhoto"); assert.match(f, /creditNode\(it\)/); assert.match(f, /openItem\(it\); refocus\('photo'\)/);
});
