// Tests for docs/release/build-data-status-page.js.   node --test docs/release/build-data-status-page.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const { build, check, write, OUT } = require("./build-data-status-page.js");

const REPO = path.join(__dirname, "..", "..");
const SCRIPT = path.join(__dirname, "build-data-status-page.js");
const FILES = ["data/uk-shelf-price-index.json", "data/au-shelf-price-index.json", "data/christmas-basket.json",
  "data/driving-test-waits/driving-test-waits-latest.json", "data/sold-prices/district-medians-latest.json", "data/rental-yield/rental-yield-latest.json", "data/au-abs-food-cpi.json",
  "notices/w41-skipped/index.html", "_template/nav.tpl", "_template/footer.tpl"];
const PAGES = ["shelf-price-index", "au-shelf-price-index", "christmas-basket", "au-food-prices", "driving-test-wait-index", "sold-prices", "rental-yield", "data/v1", "licences", "actors", "coverage", "data-quality", "notices", "free-data"];

function tmpRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "data-status-"));
  for (const f of [...FILES, ...PAGES.map(p => p + "/index.html")]) {
    const to = path.join(root, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(REPO, f), to);
  }
  return root;
}
const edit = (root, f, fn) => { const p = path.join(root, f); fs.writeFileSync(p, fn(fs.readFileSync(p, "utf8"))); };

test("the page is the rebuild of the data files, and --check agrees", () => {
  const root = tmpRoot();
  write(root, build(root));
  assert.deepStrictEqual(check(root), []);
  const html = fs.readFileSync(path.join(root, OUT), "utf8");
  assert.match(html, /<h1>Data status<\/h1>/);
  for (const n of ["UK Online Shelf-Price Index", "AU Online Shelf-Price Index", "UK Christmas dinner basket", "Driving test waits", "Median sold prices", "Gross rental yield"]) assert.ok(html.includes(n), n);
  assert.match(html, /10\.5281\/zenodo\.24832805/);
  assert.match(html, /<td>Ended 24 December 2026<\/td>/);
});

test("the page has no price figure, no product name and no clock", () => {
  const root = tmpRoot();
  const html = [...build(root).values()][0];
  const main = html.split('<main id="main"')[1].split("</main>")[0];
  assert.ok(!/[£$€]\s?\d/.test(main), "no price");
  assert.ok(!/official/i.test(main), "no 'official'");
  assert.strictEqual(build(root).get(OUT), build(root).get(OUT));
});

test("a new week in the data moves the page; a stale page fails --check", () => {
  const root = tmpRoot();
  write(root, build(root));
  edit(root, "data/uk-shelf-price-index.json", s => { const a = JSON.parse(s); const m = a.filter(r => r.recordType === "meta").pop(); a.push({ ...m, vintage: "2099-W01", publishedAt: "2099-01-05T11:00:00Z" }); return JSON.stringify(a); });
  assert.ok(check(root).length > 0);
  assert.match([...build(root).values()][0], /Week 2099-W01, published 5 January 2099/);
});

test("the build stops on a malformed file or a missing source statement", () => {
  let root = tmpRoot();
  edit(root, "data/au-shelf-price-index.json", s => s.replace(/"2026-W48"/g, '"W48"'));
  assert.throws(() => build(root), /no valid week/);
  root = tmpRoot();
  edit(root, "data/christmas-basket.json", s => s.replace(/"asOf":"[^"]*"/g, '"asOf":"x"'));
  assert.throws(() => build(root), /no valid date/);
  root = tmpRoot();
  edit(root, "au-shelf-price-index/index.html", s => s.split("10.5281/zenodo.24832805").join("gone"));
  assert.throws(() => build(root), /concept DOI/);
  root = tmpRoot();
  fs.rmSync(path.join(root, "licences"), { recursive: true });
  assert.throws(() => build(root), /does not exist/);
  root = tmpRoot();
  edit(root, "data/sold-prices/district-medians-latest.json", s => s.replace("HM Land Registry", "Somebody"));
  assert.throws(() => build(root), /does not name HM Land Registry/);
});

test("the command line: write, then --check passes; unknown argument is refused", () => {
  const root = tmpRoot();
  let r = cp.spawnSync("node", [SCRIPT, "--root", root], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  r = cp.spawnSync("node", [SCRIPT, "--check", "--root", root], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  r = cp.spawnSync("node", [SCRIPT, "--bogus"], { encoding: "utf8" });
  assert.strictEqual(r.status, 2);
});

test("UK on-time record: one row per published week, planned Monday after the week ends, late counted in days, base weeks folded in", () => {
  const root = tmpRoot();
  const html = [...build(root).values()][0];
  const sec = html.slice(html.indexOf('id="on-time"'), html.indexOf('id="notes"'));
  const ids = [...sec.matchAll(/<th scope="row">(2026-W\d\d)<\/th>/g)].map(m => m[1]);
  const metas = JSON.parse(fs.readFileSync(path.join(root, "data/uk-shelf-price-index.json"), "utf8")).filter(r => r.recordType === "meta").map(r => r.vintage);
  assert.deepStrictEqual(ids, metas.slice().sort());
  assert.match(sec, /<th scope="row">2026-W46<\/th><td>16 November 2026<\/td><td>23 November 2026, 11:07<\/td><td>Late, 7 days<\/td>/);
  assert.match(sec, /<th scope="row">2026-W45<\/th><td>9 November 2026<\/td><td>9 November 2026, 12:49<\/td><td>On time<\/td>/);
  assert.match(sec, /<th scope="row">2026-W42<\/th><td>Base week<\/td>/);
  assert.ok(!/live|official/i.test(sec), "no 'live' or 'official'");
});
