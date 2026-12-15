#!/usr/bin/env node
// Machine delivery for the UK Online Shelf-Price Index: three small generated files under data/v1/.
//
//   node docs/release/build-machine-delivery.js [--root DIR]         write data/v1/vintages.json, latest.json, changes.json
//   node docs/release/build-machine-delivery.js --check [--root DIR] fail unless the committed files equal a rebuild
//
// Inputs (read only): data/v1/uk-shelf-price-index.csv and .json (the stable v1 copies, written by build-endpoints.js).
// Outputs:
//   data/v1/vintages.json  one record per vintage AND revision (latest revision flagged): week, revision, publishedAt, base, row count,
//                          and the SHA-256 of that vintage's rows. Canonical serialisation, so a reader can reproduce it: the vintage's
//                          lines of uk-shelf-price-index.csv exactly as in the file, the header line left out, each line ended by one LF
//                          (0x0A), in file order. (The meta item of the JSON file is not in the CSV and is not hashed.)
//   data/v1/latest.json    a small file to poll: the latest week, when it was published, that week's SHA-256, and the size and SHA-256
//                          of the two whole files. Whole-file hashes change every week; the vintage hash of an old week never should.
//   data/v1/changes.json   week over week, aggregate only: for each week the headline figures already public, how many retailers and
//                          classes moved up, down or stayed level, rows added by record type, and the files that grew. No product rows,
//                          no row fields beyond those named here.
// Deterministic: only the inputs are read, no clock, no network, no git, no child process. Run it after build-endpoints.js in the
// same commit as each weekly release (docs/release/index-publish-checklist.md).
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const V1 = "data/v1";
const SRC = { csv: `${V1}/uk-shelf-price-index.csv`, json: `${V1}/uk-shelf-price-index.json` };
const OUT = { vintages: `${V1}/vintages.json`, latest: `${V1}/latest.json`, changes: `${V1}/changes.json` };
const BASE_URL = "https://data.yappman.com";
const WEEK_RE = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/;
const NOTE = "Weekly series, not real time; no delivery hour is promised. Aggregate figures only, nothing at product level. Free files, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).";
const sha = buf => crypto.createHash("sha256").update(buf).digest("hex");
const read = (root, f) => { try { return fs.readFileSync(path.join(root, f)); } catch (e) { throw new Error(`${f}: cannot be read (${e.code || e.message})`); } };
// A Windows checkout can hold CRLF while the served file is LF: everything is read as LF.
const lf = buf => Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
const weekNo = v => { const m = WEEK_RE.exec(v); return m ? Number(m[1]) * 53 + Number(m[2]) : NaN; };

function load(root) {
  const csvBuf = lf(read(root, SRC.csv)), jsonBuf = lf(read(root, SRC.json));
  const lines = csvBuf.toString("utf8").split("\n");
  if (lines.pop() !== "") throw new Error(`${SRC.csv}: does not end with a line feed`);
  const header = lines.shift().split(",");
  const col = n => { const i = header.indexOf(n); if (i < 0) throw new Error(`${SRC.csv}: no ${n} column`); return i; };
  const iV = col("vintage"), iR = col("revision");
  let rows;
  try { rows = JSON.parse(jsonBuf.toString("utf8")); } catch (e) { throw new Error(`${SRC.json}: not JSON`); }
  if (!Array.isArray(rows)) throw new Error(`${SRC.json}: not an array`);
  return { csvBuf, jsonBuf, lines, iV, iR, rows: rows.filter(r => r && r.recordType !== "meta") };
}

const sign = x => (typeof x !== "number" ? null : x > 0 ? "up" : x < 0 ? "down" : "flat");

function derive(root) {
  const { csvBuf, jsonBuf, lines, iV, iR, rows } = load(root);
  const groups = new Map(); // "vintage|revision" -> csv lines
  for (const l of lines) {
    const f = l.split(","); const v = f[iV], r = f[iR];
    if (!WEEK_RE.test(v) || !/^[1-9]\d*$/.test(r)) throw new Error(`${SRC.csv}: a line has no valid week or revision`);
    const k = v + "|" + r; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l);
  }
  const jr = new Map(); // same key -> JSON rows
  for (const r of rows) { const k = r.vintage + "|" + r.revision; if (!jr.has(k)) jr.set(k, []); jr.get(k).push(r); }
  const keys = [...groups.keys()].sort((a, b) => { const [va, ra] = a.split("|"), [vb, rb] = b.split("|"); return va < vb ? -1 : va > vb ? 1 : Number(ra) - Number(rb); });
  const latestRev = new Map(); for (const k of keys) { const [v, r] = k.split("|"); latestRev.set(v, Number(r)); }
  const vintages = keys.map(k => {
    const [v, r] = k.split("|"); const ls = groups.get(k); const js = jr.get(k) || [];
    const head = js.find(x => x.recordType === "headline");
    if (!head) throw new Error(`${SRC.json}: ${v} revision ${r} has no headline row`);
    const lastCol = ls[0].split(",").length - 1; // base is the last CSV column
    const bases = new Set(ls.map(l => l.split(",")[lastCol]));
    if (bases.size !== 1) throw new Error(`${SRC.csv}: ${v} has more than one base`);
    return { vintage: v, revision: Number(r), latest: latestRev.get(v) === Number(r), publishedAt: head.publishedAt, base: [...bases][0],
      rows: ls.length, jsonRows: js.length, sha256: sha(Buffer.from(ls.join("\n") + "\n", "utf8")), _js: js };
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
    canonicalisation: "sha256 over the vintage's lines of /data/v1/uk-shelf-price-index.csv exactly as in that file, header line excluded, each line ended by one LF, in file order. A revision of a week is its own record; latest marks the revision to use.",
    vintages: vintages.map(v => ({ vintage: v.vintage, revision: v.revision, latest: v.latest, publishedAt: v.publishedAt, base: v.base, rows: v.rows, sha256: v.sha256 })),
  };
  const latestFile = {
    schema: 1, version: "v1", note: NOTE,
    latestVintage: newest.vintage, revision: newest.revision, publishedAt: newest.publishedAt, base: newest.base, rows: newest.rows, vintageSha256: newest.sha256,
    files,
    links: { vintages: `${BASE_URL}/${OUT.vintages}`, changes: `${BASE_URL}/${OUT.changes}`, manifest: `${BASE_URL}/${V1}/manifest.json`, page: `${BASE_URL}/shelf-price-index/`, dictionary: `${BASE_URL}/shelf-price-index/data-dictionary/` },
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
