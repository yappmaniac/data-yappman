"use strict";
// The start of the licensed files, the VAT words of the pilot and the part-way sentence must agree on every page.
//   node --test docs/release/licence-texts.test.js
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n").replace(/&rsquo;/g, "'").replace(/&pound;/g, "£");
const main = f => { const h = read(f); return h.slice(h.indexOf("<main"), h.indexOf("</main>")); };
const START = "week 47 of 2026 (the collection of 22 November 2026)";

test("every page that says where the licensed files start says week 47, without Sainsbury's week 48", () => {
  for (const f of ["licences/index.html", "methodology/index.html", "coverage/index.html", "dropped-products/index.html"]) {
    const m = main(f);
    assert.ok(m.includes(`icensed files start at ${START}`) || m.includes(`icensed weekly files start at ${START}`), f);
    assert.match(m, /Sainsbury's week 48/, f);
    assert.doesNotMatch(m, /icensed (weekly )?files[^.]{0,80}(week 42|18 Oct)/, f);
  }
  for (const f of ["licences/index.html", "methodology/index.html"]) {
    assert.doesNotMatch(main(f), /week 42|18 Oct/, f);
    assert.match(main(f), /None of weeks 39 to 46 is supplied: we send no file whose run record we do not hold/, f);
    assert.match(main(f), /22 Nov 2026 \(week 47\)/, f);
  }
});

test("the four pages that name week 48 for Sainsbury's name week 52 beside it", () => {
  for (const f of ["licences/index.html", "coverage/index.html", "methodology/index.html", "dropped-products/index.html"]) assert.match(main(f), /Sainsbury's week 48 and week 52/, f);
});

// Week 52 of 2026 has 73,017 products (matched 72,382 plus entered 635 in data/uk-shelf-price-index.csv), so "over 75,000" is not true every week.
// The TQV statement is not in this list: it changes only as a dated revision with an archived copy.
test("no page says over 75,000 products or rows a week", () => {
  for (const f of ["index.html", "press/index.html", "shelf-price-index/index.html", "shelf-price-index/method/index.html", "coverage/index.html", "methodology/index.html", "guides/uk-supermarket-price-data/index.html", "demos/index.html", "llms.txt"]) {
    assert.doesNotMatch(read(f), /(over|more than) 75,000|75,000\+/i, f);
  }
});

// Without Sainsbury's (weeks 48 and 52) the licensed files hold about 25,000 products a week.
test("no page says over 50,000 rows in the licensed files", () => {
  for (const f of ["licences/index.html", "methodology/index.html"]) assert.doesNotMatch(read(f), /(over|more than) 50,000|50,000\+/i, f);
});

test("the Actor's price history still starts at week 42", () => {
  assert.match(main("coverage/index.html"), /The Actor's price history starts at week 42 of 2026/);
});

test("the pilot price is plus VAT where it applies, on both pages that name it", () => {
  for (const f of ["licences/index.html", "index.html"]) {
    assert.match(read(f), /£600[^.;]{0,40}, plus VAT where it applies,/, f);
    assert.doesNotMatch(read(f), /plus VAT(?! where it applies)/, f);
  }
});

test("no page says that a part-way read cannot pass", () => {
  for (const f of ["methodology/index.html", "licences/index.html", "data-quality/index.html"]) assert.doesNotMatch(read(f), /partial rows|fail loudly/, f);
  assert.match(main("methodology/index.html"), /a read that stops part-way can still pass these checks/);
});
