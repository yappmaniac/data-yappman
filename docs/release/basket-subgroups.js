#!/usr/bin/env node
"use strict";
// Sub-aisles for the basket list: a display grouping only (item numbers never change). The rules are in basket-subgroups.json.
//
//   node docs/release/basket-subgroups.js [--root DIR]          write groups[].subs and items[].s into data/basket-pilot-list.json
//   node docs/release/basket-subgroups.js --check [--root DIR]  fail unless the list already carries exactly what the rules give
//
// Deterministic: the first rule whose pattern matches the item id wins; no match means the group's fallback sub-aisle. No network, no clock.
const fs = require("fs");
const path = require("path");
const LIST = "data/basket-pilot-list.json";
const MAX_SUB = 30;

function rules() { return JSON.parse(fs.readFileSync(path.join(__dirname, "basket-subgroups.json"), "utf8")); }

function subOf(rule, id) {
  for (const s of rule.subs) if (s.match && new RegExp(s.match).test(id)) return s.id;
  return rule.fallback;
}

// Returns a copy of the list with subs on the groups that have rules and s on their items (and no s anywhere else).
function assign(list, R = rules()) {
  const out = JSON.parse(JSON.stringify(list));
  for (const g of out.groups) { delete g.subs; if (R[g.id]) g.subs = R[g.id].subs.map(s => ({ id: s.id, name: s.name })); }
  for (const it of out.items) { delete it.s; if (R[it.g]) it.s = subOf(R[it.g], it.id); }
  return out;
}

// Problems with a list's sub-aisles (empty = fine): every item in a split group has exactly one known sub-aisle, items elsewhere have none,
// and no sub-aisle holds more than MAX_SUB items. A group over MAX_SUB items without sub-aisles is a problem too.
function validate(list) {
  const bad = [], byGroup = {};
  for (const g of list.groups) byGroup[g.id] = g;
  const count = {};
  for (const it of list.items) {
    const g = byGroup[it.g];
    if (!g) { bad.push(`${it.id}: unknown group ${it.g}`); continue; }
    if (g.subs) {
      if (typeof it.s !== "string" || !g.subs.some(s => s.id === it.s)) bad.push(`${it.id}: needs one sub-aisle of ${g.id}`);
      else count[`${g.id}/${it.s}`] = (count[`${g.id}/${it.s}`] || 0) + 1;
    } else {
      if (it.s !== undefined) bad.push(`${it.id}: has a sub-aisle but ${g.id} has none`);
      count[g.id] = (count[g.id] || 0) + 1;
    }
  }
  for (const [k, n] of Object.entries(count)) if (n > MAX_SUB) bad.push(`${k} holds ${n} items, over ${MAX_SUB}`);
  for (const g of list.groups) if (g.subs && (new Set(g.subs.map(s => s.id)).size !== g.subs.length)) bad.push(`${g.id}: sub-aisle ids repeat`);
  return bad;
}

const dump = l => JSON.stringify(l) + "\n";
const read = root => fs.readFileSync(path.join(root, LIST), "utf8");

function check(root) {
  const cur = read(root).replace(/\r\n/g, "\n"), parsed = JSON.parse(cur);
  const bad = dump(parsed) === dump(assign(parsed)) ? [] : [`${LIST} does not carry the sub-aisles the rules give; run basket-subgroups.js`];
  return bad.concat(validate(parsed));          // compared as data, not as text: the generator writes 2000.0 where JSON.stringify writes 2000
}

module.exports = { assign, validate, check, dump, subOf, rules, MAX_SUB, LIST };

if (require.main === module) {
  const a = process.argv.slice(2);
  let root = ".", doCheck = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--check") doCheck = true;
    else if (a[i] === "--root" && a[i + 1] && !a[i + 1].startsWith("--")) root = a[++i];
    else { console.error("usage error: unknown or incomplete argument " + a[i]); process.exit(2); }
  }
  if (doCheck) { const bad = check(root); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("the list's sub-aisles agree with the rules"); }
  else {
    const out = assign(JSON.parse(read(root))), bad = validate(out);
    if (bad.length) { console.error("NOTHING WRITTEN. " + bad.join("\n")); process.exit(1); }
    fs.writeFileSync(path.join(root, LIST), dump(out)); console.log("wrote sub-aisles to " + LIST);
  }
}
