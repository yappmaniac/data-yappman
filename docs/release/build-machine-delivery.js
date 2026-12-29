#!/usr/bin/env node
// Machine delivery for the UK Online Shelf-Price Index: three small generated files under data/v1/.
//
//   node docs/release/build-machine-delivery.js [--root DIR]         write data/v1/vintages.json, latest.json, changes.json
//   node docs/release/build-machine-delivery.js --check [--root DIR] fail unless the committed files equal a rebuild
//
// Inputs (read only): data/v1/uk-shelf-price-index.csv and .json, and data/v1/uk-shelf-price-index-all-revisions.csv and .json
// (the stable v1 copies, written by build-endpoints.js).
// Outputs:
//   data/v1/vintages.json  one record per vintage AND revision (latest revision flagged): week, revision, publishedAt, base, row count,
//                          and the SHA-256 of that vintage's rows. Every record is a WHOLE week: revision 1 is the week as first
//                          published, revision 2 the week with its corrected rows, and so on; latest marks the one to use, which is what
//                          uk-shelf-price-index.csv holds. Canonical serialisation, so a reader can reproduce it: the vintage's lines of
//                          that file exactly as in it, the header line left out, each line ended by one LF (0x0A), in file order; for an
//                          earlier revision, the lines of the all-revisions file, of every row the highest revision up to that one, in
//                          the place of its first line. (The meta item of the JSON file is not in the CSV and is not hashed.)
//   data/v1/latest.json    a small file to poll: the latest week, when it was published, that week's SHA-256, and the size and SHA-256
//                          of the two whole files. Whole-file hashes change every week; the hash of an old week's revision never should.
//   data/v1/changes.json   week over week, aggregate only: for each week the headline figures already public, how many retailers and
//                          classes moved up, down or stayed level, rows added by record type, and the files that grew. No product rows,
//                          no row fields beyond those named here.
// Deterministic: only the inputs are read, no clock, no network, no git, no child process. Run it after build-endpoints.js in the
// same commit as each weekly release (docs/release/index-publish-checklist.md).
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { newest: newestRows } = require("./build-index-files.js");

const V1 = "data/v1";
const SRC = { csv: `${V1}/uk-shelf-price-index.csv`, json: `${V1}/uk-shelf-price-index.json`,
  allCsv: `${V1}/uk-shelf-price-index-all-revisions.csv`, allJson: `${V1}/uk-shelf-price-index-all-revisions.json` };
const OUT = { vintages: `${V1}/vintages.json`, latest: `${V1}/latest.json`, changes: `${V1}/changes.json` };
const BASE_URL = "https://data.yappman.com";
const WEEK_RE = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/;
const NOTE = "Weekly series, not real time; no delivery hour is promised. Aggregate figures only, nothing at product level. Free files, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).";
const sha = buf => crypto.createHash("sha256").update(buf).digest("hex");
const read = (root, f) => { try { return fs.readFileSync(path.join(root, f)); } catch (e) { throw new Error(`${f}: cannot be read (${e.code || e.message})`); } };
// A Windows checkout can hold CRLF while the served file is LF: everything is read as LF.
const lf = buf => Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
const weekNo = v => { const m = WEEK_RE.exec(v); return m ? Number(m[1]) * 53 + Number(m[2]) : NaN; };

// One CSV and JSON pair: the CSV lines and the JSON rows, which must be the same rows in the same order.
function load(root, csv, json) {
  const csvBuf = lf(read(root, csv)), jsonBuf = lf(read(root, json));
  const lines = csvBuf.toString("utf8").split("\n");
  if (lines.pop() !== "") throw new Error(`${csv}: does not end with a line feed`);
  const header = lines.shift().split(",");
  const col = n => { const i = header.indexOf(n); if (i < 0) throw new Error(`${csv}: no ${n} column`); return i; };
  const iV = col("vintage"), iR = col("revision"), iT = col("recordType"), iS = col("retailer"), iC = col("class");
  let rows;
  try { rows = JSON.parse(jsonBuf.toString("utf8")); } catch (e) { throw new Error(`${json}: not JSON`); }
  if (!Array.isArray(rows)) throw new Error(`${json}: not an array`);
  rows = rows.filter(r => r && r.recordType !== "meta");
  if (rows.length !== lines.length) throw new Error(`${csv} has ${lines.length} rows, ${json} ${rows.length}`);
  lines.forEach((l, i) => {
    const f = l.split(","), r = rows[i];
    if (!WEEK_RE.test(f[iV]) || !/^[1-9]\d*$/.test(f[iR])) throw new Error(`${csv}: a line has no valid week or revision`);
    if (f[iV] !== r.vintage || Number(f[iR]) !== r.revision || f[iT] !== r.recordType || f[iS] !== r.retailer || f[iC] !== r.class) throw new Error(`${csv} line ${i + 2} is not the same row as in ${json}`);
  });
  return { csvBuf, jsonBuf, lines, rows };
}

const sign = x => (typeof x !== "number" ? null : x > 0 ? "up" : x < 0 ? "down" : "flat");

function derive(root) {
  const { csvBuf, jsonBuf, lines } = load(root, SRC.csv, SRC.json), all = load(root, SRC.allCsv, SRC.allJson);
  if (newestRows(all.rows, all.lines).lines.join("\n") !== lines.join("\n")) throw new Error(`${SRC.csv} is not the newest revision of every row of ${SRC.allCsv}`);
  const weeks = new Map(); // vintage -> its rows and lines, every revision
  all.rows.forEach((r, i) => { if (!weeks.has(r.vintage)) weeks.set(r.vintage, { rows: [], lines: [] }); weeks.get(r.vintage).rows.push(r); weeks.get(r.vintage).lines.push(all.lines[i]); });
  const vintages = [...weeks.keys()].sort().flatMap(v => {
    const w = weeks.get(v), last = Math.max(...w.rows.map(r => r.revision));
    return Array.from({ length: last }, (_, i) => {
      const { items: js, lines: ls } = newestRows(w.rows, w.lines, i + 1); // the whole week as it stood after this revision
      if (!js.some(x => x.recordType === "headline")) throw new Error(`${SRC.allJson}: ${v} revision ${i + 1} has no headline row`);
      const bases = new Set(ls.map(l => l.slice(l.lastIndexOf(",") + 1))); // base is the last CSV column
      if (bases.size !== 1) throw new Error(`${SRC.allCsv}: ${v} has more than one base`);
      return { vintage: v, revision: i + 1, latest: i + 1 === last, publishedAt: js.map(x => x.publishedAt).sort().pop(), base: [...bases][0],
        rows: ls.length, sha256: sha(Buffer.from(ls.join("\n") + "\n", "utf8")), _js: js };
    });
  });
  return { csvBuf, jsonBuf, vintages };
}

function build(root) {
  const { csvBuf, jsonBuf, vintages } = derive(root);
  const latestSet = vintages.filter(v => v.latest);
  const newest = latestSet[latestSet.length - 1];
  const files = [
    { path: "/" + SRC.csv, bytes: csvBuf.length, sha256: sha(csvBuf) },
    { path: "/" + SRC.json, bytes: jsonBuf.length, sha256: sha(jsonBuf) },
  ];
  const vintagesFile = {
    schema: 1, version: "v1", note: NOTE,
    canonicalisation: "sha256 over the vintage's lines of /data/v1/uk-shelf-price-index.csv exactly as in that file, header line excluded, each line ended by one LF, in file order. A revision of a week is its own record; latest marks the revision to use. Every record is the whole week. For a record that is not the latest, take the week's lines of /data/v1/uk-shelf-price-index-all-revisions.csv: of every row the highest revision up to that of the record, in the place of the row's first line.",
    vintages: vintages.map(v => ({ vintage: v.vintage, revision: v.revision, latest: v.latest, publishedAt: v.publishedAt, base: v.base, rows: v.rows, sha256: v.sha256 })),
  };
  const latestFile = {
    schema: 1, version: "v1", note: NOTE,
    latestVintage: newest.vintage, revision: newest.revision, publishedAt: newest.publishedAt, base: newest.base, rows: newest.rows, vintageSha256: newest.sha256,
    files,
    links: { vintages: `${BASE_URL}/${OUT.vintages}`, changes: `${BASE_URL}/${OUT.changes}`, allRevisionsCsv: `${BASE_URL}/${SRC.allCsv}`, allRevisionsJson: `${BASE_URL}/${SRC.allJson}`, manifest: `${BASE_URL}/${V1}/manifest.json`, page: `${BASE_URL}/shelf-price-index/`, dictionary: `${BASE_URL}/shelf-price-index/data-dictionary/` },
    licence: "CC BY 4.0",
  };
  const weeks = latestSet.map((v, i) => {
    const prev = i ? latestSet[i - 1] : null;
    const js = v._js; const by = t => js.filter(r => r.recordType === t);
    const head = by("headline")[0];
    const tally = t => { const o = { count: 0, up: 0, down: 0, flat: 0, unavailable: 0 }; for (const r of by(t)) { o.count++; const s = sign(r.weekOnWeekPct); o[s || "unavailable"]++; } return o; };
    const rowsByType = {}; for (const r of js) rowsByType[r.recordType] = (rowsByType[r.recordType] || 0) + 1;
    const gap = prev ? weekNo(v.vintage) - weekNo(prev.vintage) : null;
    return {
      vintage: v.vintage, revision: v.revision, publishedAt: v.publishedAt, previous: prev ? prev.vintage : null,
      weeksSincePrevious: gap !== null && gap > 0 && gap < 6 ? gap : null,
      headline: { level: head.level, weekOnWeekPct: head.weekOnWeekPct, fourWeekPct: head.fourWeekPct, matchedShare: head.matchedShare, status: head.status },
      retailers: tally("retailer"), classes: tally("class"),
      rowsAdded: v.rows, rowsAddedByType: Object.fromEntries(Object.entries(rowsByType).sort()),
      filesChanged: files.map(f => f.path),
    };
  });
  const changesFile = {
    schema: 1, version: "v1", note: NOTE,
    explanation: "One entry per published week, newest last. Each week appends rows to the two index files (filesChanged); no earlier week's rows change unless that week has a later revision, which vintages.json shows. Counts are of retailers and classes whose week-on-week figure rose, fell or was level; the figures themselves are in the index files.",
    weeks,
  };
  const j = o => JSON.stringify(o, null, 2) + "\n";
  return new Map([[OUT.vintages, j(vintagesFile)], [OUT.latest, j(latestFile)], [OUT.changes, j(changesFile)]]);
}

function check(root) {
  const bad = [];
  for (const [f, s] of build(root)) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) bad.push(`${f} does not exist; run the build`);
    else if (fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n") !== s) bad.push(`${f} is not what the index files give; run the build`);
  }
  return bad;
}

function write(root, files) {
  const tmp = [];
  try {
    for (const [f, s] of files) { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); const t = p + ".md-tmp"; tmp.push([p, t]); fs.writeFileSync(t, s); }
    for (const [p, t] of tmp) fs.renameSync(t, p);
  } finally { for (const [, t] of tmp) { try { if (fs.existsSync(t)) fs.unlinkSync(t); } catch { /* left for git status */ } } }
}

module.exports = { build, check, write, derive, V1, OUT, SRC };

if (require.main === module) {
  const a = process.argv.slice(2); let root = ".", chk = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--check") chk = true;
    else if (a[i] === "--root" && a[i + 1] !== undefined) root = a[++i];
    else { console.error("usage error: unknown argument " + a[i]); process.exit(2); }
  }
  try {
    if (chk) { const bad = check(root); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("machine-delivery files agree with the index files"); }
    else { const f = build(root); write(root, f); console.log("wrote " + [...f.keys()].join(", ")); }
  } catch (e) { console.error("NOTHING WRITTEN. " + e.message); process.exit(1); }
}
