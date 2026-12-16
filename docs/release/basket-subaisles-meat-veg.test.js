"use strict";
// Sub-aisles for Meat and for Vegetables (Stage 4 (a)): node --test docs/release/basket-subaisles-meat-veg.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const subs = require("./basket-subgroups.js");
const ROOT = path.resolve(__dirname, "../..");
const LIVE = JSON.parse(fs.readFileSync(path.join(ROOT, "data/basket-pilot-list.json"), "utf8"));
const count = (g) => { const c = {}; for (const it of LIVE.items.filter(i => i.g === g)) c[it.s] = (c[it.s] || 0) + 1; return c; };

test("Meat is split into four sub-aisles, none over 15, and the rules put chicken, red meat, bacon and ready meals where a shopper looks", () => {
  const R = subs.rules().meat;
  assert.deepStrictEqual(R.subs.map(s => s.id), ["chicken-turkey", "beef-pork-lamb", "bacon-ham-sausages", "ready"]);
  assert.strictEqual(R.fallback, "ready");
  for (const [id, want] of [["chicken-thighs-1kg", "chicken-turkey"], ["mince-turkey-500g", "chicken-turkey"], ["pork-chops-700g", "beef-pork-lamb"], ["beef-burgers-454g", "beef-pork-lamb"],
    ["bacon-streaky-300g", "bacon-ham-sausages"], ["sausage-rolls-6", "bacon-ham-sausages"], ["lasagne-beef-ready-meal-400g", "ready"], ["steak-cut-chips-1500g", "ready"]]) assert.strictEqual(subs.subOf(R, id), want, id);
  const c = count("meat"); assert.ok(Object.keys(c).length === 4 && Object.values(c).every(n => n >= 4 && n <= 15), JSON.stringify(c));
});

test("Fruit and vegetables: fruit stays as it was, the vegetables split in three, each at most 15", () => {
  const R = subs.rules()["fruit-veg"];
  assert.deepStrictEqual(R.subs.map(s => s.id), ["fruit", "salad", "roots", "veg"]); assert.strictEqual(R.fallback, "veg");
  for (const [id, want] of [["bananas-5", "fruit"], ["apples-granny-smith-6", "fruit"], ["cucumber-1", "salad"], ["mushrooms-chestnut-250g", "salad"], ["potatoes-baking-4", "roots"], ["onions-red-3", "roots"], ["broccoli-350g", "veg"], ["mushy-peas-300g", "veg"]]) assert.strictEqual(subs.subOf(R, id), want, id);
  const c = count("fruit-veg"); assert.ok(Object.keys(c).length === 4 && Object.values(c).every(n => n <= 15), JSON.stringify(c));
});

test("item numbers, ids and everything else in the list are unchanged by the split (only s and groups.subs differ from the list before)", () => {
  assert.deepStrictEqual(subs.validate(LIVE), []); assert.deepStrictEqual(subs.check(ROOT), []);
  assert.strictEqual(LIVE.items.length, 297);
});
