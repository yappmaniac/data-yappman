// Keyboard, heading and phone-screen fixes of 24 December 2026.   node --test docs/release/page-access.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");

test("no page footer jumps from h2 to h4", () => {
  const pages = cp.execFileSync("git", ["ls-files", "*.html"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  const bad = pages.filter(p => /<h4>(Data|Notices|Contact)<\/h4>/.test(read(p)));
  assert.deepStrictEqual(bad, []);
  assert.match(read("assets/site.css"), /\.site-footer h2\{/);
});

test("a table that scrolls sideways can be reached by keyboard and has a name", () => {
  const js = read("assets/site.js");
  assert.match(js, /setAttribute\('tabindex', '0'\)/);
  assert.match(js, /setAttribute\('role', 'region'\)/);
  assert.match(js, /'Table that scrolls sideways: '/);
});

test("phone screen: caption stays a caption, banner wraps, charts draw narrow", () => {
  assert.doesNotMatch(read("assets/sold-history.css"), /caption\{display:block/);
  assert.match(read("assets/site.css"), /\.strip\{white-space:normal\}/);
  for (const f of ["shelf-price-index/index.html", "au-shelf-price-index/index.html"]) assert.match(read(f), /const W = narrow \? 360 : 880/);
  assert.match(read("christmas-basket/index.html"), /innerWidth < 600 \? 360 : 640/);
});
