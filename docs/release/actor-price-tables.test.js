'use strict';
// Reads the price-table cells on the Actor pages and checks each event's Free-plan price.
// Reason: the Store-price gate passed while the recalls table still said 0.003 (the Gold+ price).
// When a price changes on the Apify Store, change EXPECTED here in the same commit as the page.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const EXPECTED = {
  'uk-eu-recalls-feed': { run: 0.005, recall: 0.005, 'product-check': 0.002 },
  'serbia-grocery-prices': { run: 0.005, retailerFile: 0.003, row: 0.002 },
  'croatia-grocery-prices': { run: 0.005, storeFile: 0.003, row: 0.002 },
  'lidl-romania-prices': { run: 0.005, priceFile: 0.003, row: 0.002 },
  'uk-gender-pay-gap': { run: 0.005, 'employer-year': 0.002, change: 0.004, compare: 0.005 },
  'tc-operator-licences': { change: 0.003 },
  'oscr-charity-changes': { run: 0.005, change: 0.003 },
};
const READ_ON = { 'tc-operator-licences': '30 December 2026', 'oscr-charity-changes': '30 December 2026' };  // the others were read on 10 December 2026

function tableCells(html) {
  const out = {};
  for (const m of html.matchAll(/<tr><td><code>([^<]+)<\/code><\/td><td class="num">([0-9.]+)<\/td>/g)) out[m[1]] = Number(m[2]);
  return out;
}

for (const [slug, want] of Object.entries(EXPECTED)) {
  test(`${slug}: price table cells are the Free-plan prices`, () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'actors', slug, 'index.html'), 'utf8');
    const got = tableCells(html);
    for (const [event, price] of Object.entries(want)) {
      assert.strictEqual(got[event], price, `${slug}: ${event} is ${got[event]} in the table, expected ${price}`);
    }
    assert.deepStrictEqual(Object.keys(got).sort(), Object.keys(want).sort(), `${slug}: table has unexpected or missing events`);
    assert.ok(html.includes(READ_ON[slug] || '10 December 2026'), `${slug}: price date not refreshed`);
  });
}
