"use strict";
// The supermarket guide: the question-and-answer structured data must say exactly what the page shows, and the title, heading and share title agree.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "../../guides/uk-supermarket-price-data/index.html"), "utf8").replace(/\r\n/g, "\n");
const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
const text = main.replace(/<[^>]+>/g, " ").replace(/&ldquo;|&rdquo;/g, '"').replace(/\s+/g, " ");

test("every question and answer in the structured data is on the page word for word", () => {
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.strictEqual(ld.mainEntity.length, 16);
  for (const q of ld.mainEntity) { assert.ok(text.includes(q.name), q.name); assert.ok(text.includes(q.acceptedAnswer.text), q.name); }
});

test("title, share title and heading carry the same words; the description fits a search result", () => {
  const t = html.match(/<title>(.*?) — Yappman Data<\/title>/)[1];
  assert.ok(html.includes(`property="og:title" content="${t} — Yappman Data"`)); assert.ok(main.includes(`<h1>${t}</h1>`));
  assert.ok(t.length <= 60); const d = html.match(/name="description" content="(.*?)"/)[1];
  assert.ok(d.length <= 155); assert.ok(html.includes(`property="og:description" content="${d}"`));
});

test("the page sends shoppers to the basket first and names no cheapest supermarket of its own", () => {
  assert.ok(main.indexOf('href="/basket/"') < main.indexOf("<h2")); assert.match(text, /Our pages do not name a cheapest supermarket overall\./);
});

test("the source table points down to the sections under it, and the guides list has no broken character", () => {
  assert.ok(main.indexOf("(see below)") > 0 && main.indexOf("(see below)") < main.indexOf('id="research"')); assert.ok(!text.includes("(see above)"));
  assert.ok(!fs.readFileSync(path.join(__dirname, "../../guides/index.html"), "utf8").includes("\uFFFD"));
});
