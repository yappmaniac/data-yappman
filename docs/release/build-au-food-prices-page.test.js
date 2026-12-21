// Tests for docs/release/build-au-food-prices-page.js.   node --test docs/release/build-au-food-prices-page.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const { build, check, write, OUT, ATTRIBUTION } = require("./build-au-food-prices-page.js");

const REPO = path.join(__dirname, "..", "..");
const SCRIPT = path.join(__dirname, "build-au-food-prices-page.js");
const FILES = ["data/au-abs-food-cpi.json", "data/au-shelf-price-index.json", "data-status/index.html", "_template/nav.tpl", "_template/footer.tpl"];

function tmpRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "au-food-"));
  for (const f of FILES) { const to = path.join(root, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(REPO, f), to); }
  return root;
}
const edit = (root, f, fn) => { const p = path.join(root, f); fs.writeFileSync(p, fn(fs.readFileSync(p, "utf8"))); };
const html = root => build(root).get(OUT);

test("the page is the rebuild of the data file, and --check agrees; a stale page fails it", () => {
  const root = tmpRoot();
  write(root, build(root));
  assert.deepStrictEqual(check(root), []);
  edit(root, "data/au-abs-food-cpi.json", s => s.replace(/"retrievedAt": "[^"]*"/, '"retrievedAt": "2099-01-01T00:00:00Z"'));
  assert.ok(check(root).length > 0);
});

test("the headline tiles, attribution and downloads are on the page", () => {
  const root = tmpRoot();
  const doc = JSON.parse(fs.readFileSync(path.join(root, "data/au-abs-food-cpi.json"), "utf8"));
  const food = doc.series.find(s => s.role === "headline"), n = doc.months.length - 1;
  const h = html(root);
  assert.ok(h.includes(Number(food.index[n]).toFixed(2)));
  assert.ok(h.includes(`${food.pctYear[n] > 0 ? "+" : ""}${food.pctYear[n].toFixed(1)}%`));
  assert.ok(h.includes(ATTRIBUTION), "the attribution sentence is on the page");
  assert.strictEqual(ATTRIBUTION, "Source: Australian Bureau of Statistics, Consumer Price Index, Australia (CC BY 4.0). Yappman Data is not affiliated with the ABS.");
  assert.match(h, /href="\/data\/au-abs-food-cpi\.csv"/);
  assert.match(h, /href="\/data\/au-abs-food-cpi\.json"/);
  assert.match(h, /<h1>Australia food prices \(ABS data\)<\/h1>/);
  assert.match(h, /updated after each release/);
});

test("the paused shelf-price panel is separate: the two series share no chart", () => {
  const root = tmpRoot();
  const h = html(root);
  const panel = h.split('<h2 id="shelf">')[1].split('<h2 id="read">')[0];
  assert.match(panel, /paused/);
  assert.match(panel, /not combined and share no axis/);
  assert.ok(!/<svg/.test(panel), "no chart in the shelf-price panel");
  const charts = h.split('<h2 id="annual">')[1].split('<h2 id="table">')[0];
  assert.ok(!/shelf/i.test(charts), "no shelf-price series in the ABS charts");
  assert.strictEqual((h.match(/<svg/g) || []).length, 1 + 7);   // the annual chart and seven sub-group panels
});

test("the page carries one valid Dataset block with the ABS licence, source and both files", () => {
  const root = tmpRoot();
  const m = /<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/.exec(html(root));
  const d = JSON.parse(m[1]);
  assert.strictEqual(d["@type"], "Dataset");
  assert.strictEqual(d.license, "https://creativecommons.org/licenses/by/4.0/");
  assert.strictEqual(d.url, "https://data.yappman.com/au-food-prices/");
  assert.strictEqual(d.creator.name, "Yappman Data");
  assert.strictEqual(d.isBasedOn.creator.name, "Australian Bureau of Statistics");
  assert.deepStrictEqual(d.distribution.map(x => x.encodingFormat), ["text/csv", "application/json"]);
  assert.match(d.temporalCoverage, /^2024-04-01\/\d{4}-\d{2}-\d{2}$/);
});

test("the build stops on a changed base period or attribution, a missing series or a newer AU shelf-price week", () => {
  let root = tmpRoot();
  edit(root, "data/au-abs-food-cpi.json", s => s.replace("Sep 2025 = 100.0", "Sep 2026 = 100.0"));
  assert.throws(() => build(root), /base period/);
  root = tmpRoot();
  edit(root, "data/au-abs-food-cpi.json", s => s.replace(/"role": "all"/, '"role": "sub"'));
  assert.throws(() => build(root), /seven sub-groups/);
  root = tmpRoot();
  edit(root, "data/au-shelf-price-index.json", s => { const a = JSON.parse(s); const m = a.filter(r => r.recordType === "meta").pop(); a.push({ ...m, vintage: "2026-W50" }); return JSON.stringify(a); });
  assert.throws(() => build(root), /must be reviewed first/);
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

test("the committed page equals the rebuild from the committed data", () => {
  assert.deepStrictEqual(check(REPO), []);
});
