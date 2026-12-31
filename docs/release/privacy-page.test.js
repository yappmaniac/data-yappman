// The privacy page: its dates agree, and statements corrected on 26 December 2026 do not come back.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const page = read("privacy/index.html");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const iso = s => { const [d, m, y] = s.split(" "); return `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, "0")}-${d.padStart(2, "0")}`; };
const row = name => { const m = page.match(new RegExp(`<tr><td>${name}</td><td>(.*?)</td></tr>`)); assert.ok(m, "row missing: " + name); return m[1]; };

test("'Last updated' is the date of the newest change line, and the sitemap date is not older", () => {
  const changes = page.slice(page.indexOf("<h2>Changes</h2>"));
  const updated = iso(changes.match(/Last updated (\d{1,2} \w+ \d{4})\./)[1]);
  const lines = [...changes.matchAll(/<li>(\d{1,2} \w+ \d{4}):/g)].map(m => iso(m[1]));
  assert.ok(lines.length > 20);
  assert.strictEqual(lines[0], updated);
  assert.strictEqual([...lines].sort().pop(), updated);
  const lastmod = read("sitemap.xml").match(/<loc>https:\/\/data\.yappman\.com\/privacy\/<\/loc>\s*<lastmod>([^<]+)/)[1];
  assert.ok(lastmod >= updated, `sitemap ${lastmod} is older than the page ${updated}`);
});

test("no removal list is said to be outside cloud storage, and the FSA files row states the 45-day rule", () => {
  assert.doesNotMatch(row("Removal lists"), /outside any cloud storage/);
  assert.match(row("Removal lists"), /FSA approved establishments:.*?held on our own computer and in our backups of it;/);
  assert.match(row("Removal lists"), /Fuel price history:.*?held on our own computer, outside our code, and in our backups of it,/);
  assert.match(page, /We keep a private record of each request, on our own computer and in our backups of it,/);
  const fsa = row("FSA approved-establishments files we download");
  assert.doesNotMatch(fsa, /only the newest|never any for more than/);
  assert.match(fsa, /once it is more than 45 days old/);
  assert.match(fsa, /Until 26 December 2026 our nightly backup also copied these files/);
});

test("the CQC and FSA history records are said to have a copy on the network storage", () => {
  for (const name of ["CQC history record", "FSA approved-establishments history record"])
    assert.match(row(name), /as a copy, on our own network storage/, name);
});

test("no removal is promised in 'our backup copies' at once: the page says how backup copies go", () => {
  assert.doesNotMatch(page, /dated file[^.]{0,40}(and|,) (all )?our backup copies/);
  // The backup has a second place on the same computer: only the files of the history itself change at once.
  assert.doesNotMatch(page, /from every dated file on our computer/);
  assert.ok(page.match(/from every dated file of (this|the) history on our computer/g).length >= 3);
  assert.match(page, /<strong>Our backups\.<\/strong>/);
  assert.match(page, /Deleting a file on the computer does not delete every backup copy of it/);
});

test("released and stored things are not described as still to come", () => {
  assert.doesNotMatch(page, /once (the lookup|it) is released|We plan to add new notices/);
  assert.match(row("Electricity grid connection registers \\(NESO\\)"), /as published/);
});

test("the weekly recalls list: the page says that some notices carry our own id, not the publisher's reference", () => {
  assert.match(page, /For each notice the list keeps the publisher, the publisher&rsquo;s reference or our own id for the notice,/);
});

test("no date is left to fill in: the push day and the day of a signature are real dates", () => {
  assert.doesNotMatch(page, /\[[^\]<>]*date[^\]<>]*\]/i);
});

test("the Canadian federal corporations entry is there, with its row, its removal list and what a cut-off run leaves", () => {
  assert.match(page, /<strong>Canadian federal corporations\.<\/strong> We keep weekly dated copies/);
  assert.match(page, /If a run is cut off, the file stays in a folder that our nightly backup skips until the next run clears it\./);
  assert.match(row("Canadian federal corporations"), /^Weekly dated copies with the listed details only\./);
  assert.match(row("Removal lists"), /Canadian federal corporations: corporation numbers, never names,/);
  // "Other products: none is in place yet" closes the row, so Canada comes before it, and it is named among the lists in place.
  assert.match(row("Removal lists"), /Canadian federal corporations: corporation numbers,.*Other products, except /);
  assert.match(page, /Until a removal list is in place for a product \([^)]*the Canadian federal corporations copies[^)]*\)/);
});

test("the contract notices archive says that company numbers are kept, supplier names are not, and how a number is removed", () => {
  const entry = (page.match(/<p><strong>UK contract notices archive\.<\/strong>[\s\S]*?<\/ul>/) || [""])[0];
  const point = name => { const m = entry.match(new RegExp(`<li><strong>${name}:</strong> (.*?)</li>`)); assert.ok(m, "point missing: " + name); return m[1]; };
  assert.match(entry, /we do not publish or sell it\./);
  assert.match(point("What a copy holds"), /January 2016 for Contracts Finder and from January 2021 for Find a Tender/);
  const numbers = point("Company numbers of suppliers");
  assert.match(numbers, /we keep that number, not the supplier&rsquo;s name\./);
  assert.match(numbers, /The register copy we use for this is deleted when the older notices are done, on 31 March 2027 at the latest; backup copies follow in the days after\.$/);
  assert.match(point("Not kept"), /the names of suppliers, and any number of a supplier other than a Companies House number\./);
  assert.doesNotMatch(entry, /identifying numbers of suppliers/);
  assert.match(point("Where a person can appear"), /names a person and hints at that person&rsquo;s health or care, we remove the notice from the archive\.$/);
  assert.match(point("Lawful basis"), /which includes a data protection impact assessment, signed on /);
  assert.match(point("Why you were not told directly"), /Article 14\(5\)\(e\) UK GDPR, and this page is the notice\.$/);
  assert.match(point("Asking us"), /If we remove a company number, we delete it from every notice in the archive/);
  assert.match(row("Removal lists"), /each removed notice, and each removed company number, never a name,/);
});

test("the UK company accounts entry is there and says what the approved rule says: what is kept, never kept, deleted and removed", () => {
  const entry = (page.match(/<p><strong>UK company accounts figures\.<\/strong>[\s\S]*?<\/ul>/) || [""])[0];
  assert.match(entry, /We do not offer them as a product, and we do not publish or sell them\./);
  const point = name => { const m = entry.match(new RegExp(`<li><strong>${name}:</strong> (.*?)</li>`)); assert.ok(m, "point missing: " + name); return m[1]; };
  for (const kept of ["the year before", "company number", "balance sheet", "revised", "currency", "audited", "accounting standard", "trading status", "legal form", "dormant", "group", "average number of employees"])
    assert.ok(point("What we keep").includes(kept), "kept, not said: " + kept);
  for (const never of ["name of the company", "director", "officer", "auditor", "accountant", "addresses", "postcodes", "signing date", "free text", "pay", "pensions", "dividends", "loans or advances to or from directors"])
    assert.ok(point("Never kept").includes(never), "never kept, not said: " + never);
  assert.match(point("What we keep"), /for eight of these figures, whether the page of the accounts shows brackets or a minus sign that the data behind the page leaves out\.$/);
  assert.match(entry, /<strong>The files we download<\/strong> do contain names and addresses\. We delete each file at the end of the run, also when the run fails\. If a run is cut off, the file stays in a folder that our nightly backup skips until the next run clears it\./);
  assert.match(point("Lawful basis"), /^legitimate interests, set out in a written assessment, which includes a data protection impact assessment, signed on /);
  assert.match(point("Why you were not told directly"), /Article 14\(5\)\(e\) UK GDPR, and this page is the notice\./);
  assert.match(point("Asking us"), /with the company number\. We reply within one month\./);
  assert.match(page, /<li>the daily accounts files published by Companies House, of which we keep the figures without names;<\/li>/);
  assert.match(row("UK company accounts figures"), /No original files, except backup copies of one test file of 4 November 2026, which we delete by 31 January 2027\.$/);
  assert.match(row("Removal lists"), /UK company accounts figures: company numbers, never names,.*Other products, except /);
  assert.match(page, /Until a removal list is in place for a product \([^)]*the UK company accounts figures[^)]*\)/);
});

test("the PriceCatcher shop list is named, and the page says that some grocery products return the name or address of a shop", () => {
  assert.match(page, /<li>the list of shops and markets in PriceCatcher, the open price data of the Malaysian government, which our Malaysia grocery prices Actor returns and of which we may keep dated copies\.<\/li>/);
  assert.match(page, /hold product and price fields and, for some countries, the name or address of the shop, with no reviewer,/);
  const at = page.indexOf("<p><strong>PriceCatcher shop list (Malaysia).</strong> We may keep dated copies");
  assert.ok(at > 0);
  const entry = page.slice(at, page.indexOf("<h3>", at));
  for (const said of ["We do not publish or sell our copies.", "Lawful basis: legitimate interests (Article 6(1)(f) UK GDPR)", "Article 14(5)(e) UK GDPR, and this page is the notice.", "Any copies are on the one computer", "We reply within one month.", "There is no removal list for these copies"])
    assert.ok(entry.includes(said), "not said: " + said);
  assert.match(row("PriceCatcher shop list \\(Malaysia\\)"), /^Any copies: the publisher&rsquo;s files, one for each changed version\./);
});

test("the UK property listings and sold prices entry is there: phone numbers, what we keep, the search record, removals and their limits", () => {
  const entry = (page.match(/<p><strong>UK property listings and sold prices\.<\/strong>[\s\S]*?<\/ul>/) || [""])[0];
  const point = name => { const m = entry.match(new RegExp(`<li><strong>${name}:</strong> (.*?)</li>`)); assert.ok(m, "point missing: " + name); return m[1]; };
  assert.match(point("Phone numbers"), /version 0\.4\.0 and later return no phone number for the agent\./);
  assert.match(point("What a sold-price row holds"), /the postcode only as far as its sector/);
  assert.match(point("If a customer follows a search"), /up to 5,000 listings.*not seen for 90 days is dropped.*We keep no such record of our own\.$/);
  assert.match(point("What we keep"), /no street address.*planning copy.*Neither copy has an end date\./);
  assert.match(point("Lawful basis"), /Article 6\(1\)\(f\) UK GDPR\), set out in a written assessment signed on 23 December 2026\./);
  assert.match(point("What a removal does"), /not a name, address or reason/);
  // Until the deletion step runs on our private copy, the page must say that a removed sale is still in it.
  assert.match(point("What a removal does not reach"), /our private copy still holds it\./);
  assert.match(point("Why you were not told directly"), /Article 14\(5\)\(e\) UK GDPR, and this page is the notice\.$/);
  row("UK sale records \\(HM Land Registry\\)");
  row("UK planning applications \\(PlanIt copy\\)");
  assert.match(row("Removal lists"), /UK property listings and sold prices: the website&rsquo;s own number.*never a name, address or reason,.*Other products, except /);
  assert.match(page, /the listing link shown in a property listings row, the date, price and postcode of a property sale,/);
  assert.match(page, /Until a removal list is in place for a product \([^)]*the UK property listings and sold prices[^)]*\)/);
});

test("the UK GDPR's disproportionate effort exception is cited as 14(5)(e), the EU GDPR's as 14(5)(b)", () => {
  // Point (b) left the UK GDPR on 5 February 2026 (Data (Use and Access) Act 2025, section 77); it still stands in the EU GDPR.
  assert.strictEqual(page.split("Article 14(5)(e) UK GDPR").length - 1, 10);
  assert.match(page, /Article 14\(5\)\(e\) of the UK GDPR and Article 14\(5\)\(b\) of the EU GDPR/);
  assert.strictEqual(page.split("14(5)(b)").length - 1, 1);
});

test("both places that say how to complain to us promise an acknowledgement within 30 days and the outcome without undue delay", () => {
  const said = /in the subject[;.] [Ww]e will acknowledge your complaint within 30 days of getting it and tell you the outcome without undue delay\./g;
  assert.strictEqual([...page.matchAll(said)].length, 2);
  assert.doesNotMatch(page, /Complaint(&rdquo;|") in the subject[;.] [Ww]e (will )?reply within one month/);
});
