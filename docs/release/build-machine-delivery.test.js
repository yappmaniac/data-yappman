// Tests for docs/release/build-machine-delivery.js.   node --test docs/release/build-machine-delivery.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const cp = require("child_process");
const { build, check, write, OUT, SRC } = require("./build-machine-delivery.js");

const SCRIPT = path.join(__dirname, "build-machine-delivery.js");
const REAL = path.join(__dirname, "..", "..");
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const HDR = "vintage,publishedAt,revision,recordType,retailer,class,level,weekOnWeekPct,fourWeekPct,matched,matchedShare,status,entered,left,relinked,missingPackSize,base";
const jrow = (v, rev, rt, ret, cls, level, wow) => ({ vintage: v, publishedAt: "2026-12-07T10:00:00Z", revision: rev, recordType: rt, retailer: ret, class: cls, level, weekOnWeekPct: wow, fourWeekPct: null, matched: 5, matchedShare: 0.9, status: wow === null ? "base" : "ok", entered: null, left: null, relinked: null, missingPackSize: null });
const csvLine = r => [r.vintage, r.publishedAt, r.revision, r.recordType, r.retailer, r.class, r.level, r.weekOnWeekPct ?? "", "", r.matched, r.matchedShare, r.status, "", "", "", "", "2026-W49"].join(",");
const put = (root, csv, json, rows) => {
  fs.writeFileSync(path.join(root, csv), HDR + "\n" + rows.map(csvLine).join("\n") + "\n");
  fs.writeFileSync(path.join(root, json), JSON.stringify([{ vintage: "2026-W49", recordType: "meta", revision: 1 }, ...rows]) + "\n");
};
// `rows`: every revision; `used`: the rows of the default files (the same until a figure is corrected)
function site(rows, used = rows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "md-"));
  fs.mkdirSync(path.join(root, "data/v1"), { recursive: true });
  put(root, SRC.csv, SRC.json, used); put(root, SRC.allCsv, SRC.allJson, rows);
  return root;
}
const FIX = [
  jrow("2026-W49", 1, "headline", "", "", 100, null), jrow("2026-W49", 1, "retailer", "tesco", "", 100, null), jrow("2026-W49", 1, "class", "", "meat", 100, null),
  jrow("2026-W50", 1, "headline", "", "", 100.5, 0.5), jrow("2026-W50", 1, "retailer", "tesco", "", 101, 1), jrow("2026-W50", 1, "class", "", "meat", 99, -1), jrow("2026-W50", 1, "class", "", "fish", 100, 0),
];
const rd = (root, f) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));

test("fixture: vintage hash is over the vintage's CSV lines, LF, no header", () => {
  const root = site(FIX); write(root, build(root));
  const v = rd(root, OUT.vintages).vintages;
  assert.deepStrictEqual(v.map(x => x.vintage), ["2026-W49", "2026-W50"]);
  assert.strictEqual(v[1].sha256, sha(Buffer.from(FIX.slice(3).map(csvLine).join("\n") + "\n")));
  assert.strictEqual(v[1].rows, 4);
});

test("fixture: counts of retailers and classes up, down, flat", () => {
  const root = site(FIX); write(root, build(root));
  const w = rd(root, OUT.changes).weeks[1];
  assert.deepStrictEqual(w.classes, { count: 2, up: 0, down: 1, flat: 1, unavailable: 0 });
  assert.strictEqual(w.retailers.up, 1); assert.strictEqual(w.previous, "2026-W49"); assert.strictEqual(w.weeksSincePrevious, 1);
});

test("fixture: a revision is its own record of the whole week, and only the latest is flagged: the one the default file holds", () => {
  const second = { ...jrow("2026-W50", 2, "class", "", "meat", 100.2, 0.2), publishedAt: "2027-01-04T10:00:00Z" }; // a corrected class, no headline
  const used = FIX.map(r => (r.vintage === "2026-W50" && r.class === "meat" ? second : r));
  const root = site([...FIX, second], used); write(root, build(root));
  const v = rd(root, OUT.vintages).vintages.filter(x => x.vintage === "2026-W50"), hash = rows => sha(Buffer.from(rows.map(csvLine).join("\n") + "\n"));
  assert.deepStrictEqual(v.map(x => [x.revision, x.latest, x.rows, x.publishedAt.slice(0, 10)]), [[1, false, 4, "2026-12-07"], [2, true, 4, "2027-01-04"]]);
  assert.deepStrictEqual(v.map(x => x.sha256), [hash(FIX.slice(3)), hash(used.slice(3))]); // the first hash stays what it was
  assert.strictEqual(rd(root, OUT.latest).revision, 2); assert.strictEqual(rd(root, OUT.latest).rows, 4);
  const weeks = rd(root, OUT.changes).weeks;
  assert.strictEqual(weeks.length, 2); assert.strictEqual(weeks[1].rowsAdded, 4);
  assert.deepStrictEqual(weeks[1].classes, { count: 2, up: 1, down: 0, flat: 1, unavailable: 0 }); // meat: down as published, up corrected
  assert.throws(() => build(site([...FIX, second])), /not the newest revision/); // two rows for one figure in the default file
  assert.throws(() => build(site([...FIX, second], FIX)), /not the newest revision/); // the default file left as it was
});

test("CRLF checkout gives the same output as LF", () => {
  const a = site(FIX), b = site(FIX);
  const p = path.join(b, SRC.csv); fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/\n/g, "\r\n"));
  assert.deepStrictEqual([...build(a)], [...build(b)]);
});

test("deterministic, --check passes after write and fails after an edit; missing input stops the build", () => {
  const root = site(FIX); write(root, build(root));
  assert.deepStrictEqual([...build(root)], [...build(root)]);
  assert.deepStrictEqual(check(root), []);
  const r = cp.spawnSync("node", [SCRIPT, "--check", "--root", root]); assert.strictEqual(r.status, 0);
  fs.appendFileSync(path.join(root, OUT.latest), " ");
  assert.strictEqual(check(root).length, 1);
  assert.strictEqual(cp.spawnSync("node", [SCRIPT, "--check", "--root", root]).status, 1);
  fs.unlinkSync(path.join(root, SRC.csv));
  assert.throws(() => build(root), /cannot be read/);
  assert.strictEqual(cp.spawnSync("node", [SCRIPT, "--bogus"]).status, 2);
});

test("changes feed carries no product-level or row-level fields", () => {
  const ALLOWED = new Set(["vintage", "revision", "publishedAt", "previous", "weeksSincePrevious", "headline", "retailers", "classes", "rowsAdded", "rowsAddedByType", "filesChanged"]);
  const HEAD = new Set(["level", "weekOnWeekPct", "fourWeekPct", "matchedShare", "status"]);
  const TALLY = new Set(["count", "up", "down", "flat", "unavailable"]);
  for (const root of [site(FIX), REAL]) {
    const c = root === REAL ? rd(REAL, OUT.changes) : (write(root, build(root)), rd(root, OUT.changes));
    for (const w of c.weeks) {
      for (const k of Object.keys(w)) assert.ok(ALLOWED.has(k), "field " + k);
      for (const k of Object.keys(w.headline)) assert.ok(HEAD.has(k), k);
      for (const t of [w.retailers, w.classes]) for (const k of Object.keys(t)) assert.ok(TALLY.has(k), k);
    }
    const text = JSON.stringify(c);
    for (const bad of ["productId", "sku", "ean", "gtin", "barcode", "title", "url\":\"http", "price\""]) assert.ok(!text.includes(bad), bad);
  }
});

test("real files: checksums equal the files, the manifest and the per-vintage rows", () => {
  const latest = rd(REAL, OUT.latest), manifest = rd(REAL, "data/v1/manifest.json");
  const uk = manifest.datasets.find(d => d.id === "uk-shelf-price-index");
  for (const f of latest.files) {
    const buf = Buffer.from(fs.readFileSync(path.join(REAL, f.path)).toString("utf8").replace(/\r\n/g, "\n"));
    assert.strictEqual(f.sha256, sha(buf)); assert.strictEqual(f.bytes, buf.length);
    assert.deepStrictEqual(uk.files.find(m => m.path === f.path), f);
  }
  assert.strictEqual(latest.latestVintage, uk.latestVintage);
  const vs = rd(REAL, OUT.vintages).vintages;
  assert.strictEqual(vs.filter(v => v.latest).reduce((n, v) => n + v.rows, 0), uk.rows);
  const csv = fs.readFileSync(path.join(REAL, SRC.csv), "utf8").replace(/\r\n/g, "\n").split("\n").slice(1, -1);
  const last = vs.filter(v => v.latest).pop();
  assert.strictEqual(sha(Buffer.from(csv.filter(l => l.startsWith(last.vintage + ",")).join("\n") + "\n")), latest.vintageSha256);
  assert.strictEqual(latest.vintageSha256, last.sha256);
});

test("real files: committed output equals a rebuild (--check)", () => {
  assert.deepStrictEqual(check(REAL), []);
});
