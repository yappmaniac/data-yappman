"use strict";
// node --test docs/release/page-head.test.js
// The real site: every page has complete, true search and preview tags. A small invented site: each fault is caught, so a new page without
// its tags, its preview picture or its structured data fails here.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const { apply, check, write, parts, pngSize, PICTURES } = require("./page-head.js");

const TOP = path.resolve(__dirname, "..", "..");
const SCRIPT = path.join(__dirname, "page-head.js");
const SITE = "https://data.yappman.com";
const DESC = "An invented page for the test of the search and preview tags, with a long enough text.";

function page(rel, o = {}) {
  const url = `${SITE}/${rel.replace(/index\.html$/, "")}`, title = o.title || `Page ${rel}`, desc = o.desc || `${DESC} ${rel}`;
  return `<!DOCTYPE html>\n<html lang="${o.lang || "en-GB"}">\n<head>\n<title>${title}</title>\n<meta name="description" content="${desc}">\n${o.robots ? "<meta name=\"robots\" content=\"noindex\">\n" : ""}` +
    `<meta property="og:type" content="website">\n<meta property="og:site_name" content="Yappman Data">\n<meta property="og:title" content="${title}">\n<meta property="og:description" content="${desc}">\n` +
    `<meta property="og:url" content="${url}">\n<meta property="og:image" content="${SITE}/assets/og.png">\n<meta name="twitter:card" content="summary_large_image">\n<link rel="canonical" href="${url}">\n${o.ld || ""}</head>\n<body>\n<h1>${o.h1 || `Heading ${rel}`}</h1>\n<p>Text.</p>\n</body>\n</html>\n`;
}
function site(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "page-head-"));
  const put = (rel, s) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
  for (const { file } of Object.values(PICTURES)) { fs.mkdirSync(path.join(root, "assets"), { recursive: true }); fs.copyFileSync(path.join(TOP, file), path.join(root, file)); }
  for (const [rel, s] of Object.entries(files)) put(rel, s);
  return { root, put, get: rel => fs.readFileSync(path.join(root, rel), "utf8"), edit: (rel, a, b) => { const s = fs.readFileSync(path.join(root, rel), "utf8"); assert.ok(s.includes(a), a); put(rel, s.replace(a, () => b)); } };
}
const good = () => { const s = site({ "index.html": page("index.html"), "notices/index.html": page("notices/index.html", { h1: "Notices &amp; news" }), "notices/a/index.html": page("notices/a/index.html") }); write(s.root); return s; };

test("the real site: the tags of every page are complete and true", () => assert.deepStrictEqual(check(TOP), []));

test("the preview pictures are 1200 x 630 PNG files", () => {
  for (const { file } of Object.values(PICTURES)) { const s = pngSize(path.join(TOP, file)); assert.deepStrictEqual([s.width, s.height], [1200, 630], file); }
});

test("--write gives a new page its picture lines, a WebPage and the path of its parent pages; a second run changes nothing", () => {
  const s = good();
  assert.deepStrictEqual(check(s.root), []);
  assert.deepStrictEqual(write(s.root), []);
  const html = s.get("notices/a/index.html"), p = parts(html);
  assert.deepStrictEqual([p.metas["og:image:width"], p.metas["og:image:height"], p.metas["og:locale"]], [["1200"], ["630"], ["en_GB"]]);
  const g = JSON.parse(/<script type="application\/ld\+json">\n(.*)\n<\/script>/.exec(html)[1])["@graph"];
  assert.strictEqual(g[0].name, "Heading notices/a/index.html");
  assert.deepStrictEqual(g[1].itemListElement.map(i => [i.position, i.name, i.item]), [[1, "Yappman Data", SITE + "/"], [2, "Notices & news", SITE + "/notices/"], [3, "Heading notices/a/index.html", SITE + "/notices/a/"]]);
});

test("a page with its own structured data gets no second block, and an old one is taken out", () => {
  const ld = `<script type="application/ld+json">\n{"@context":"https://schema.org","@type":"Dataset","url":"${SITE}/x-sample/"}\n</script>\n`;
  const s = good(), withRegion = apply(s.root, "x-sample/index.html", page("x-sample/index.html"));
  assert.match(withRegion, /site:ld/);
  const out = apply(s.root, "x-sample/index.html", withRegion.replace("</head>", () => ld + "</head>"));
  assert.strictEqual(out.split("application/ld+json").length, 2);
  assert.doesNotMatch(out, /site:ld/);
  assert.match(out, /og:image" content="https:\/\/data\.yappman\.com\/assets\/og-tables\.png"/);
});

test("a new page that was not finished fails: no --write run, no share tags, no picture, no structured data", () => {
  const s = good();
  s.put("new/index.html", page("new/index.html"));
  const bad = check(s.root).join("\n");
  assert.match(bad, /new\/index\.html: no structured data/);
  assert.match(bad, /new\/index\.html: needs exactly one og:image:width tag/);
  s.put("new/index.html", "<!DOCTYPE html>\n<html lang=\"en-GB\">\n<head>\n<title>New</title>\n</head>\n<body><h1>New</h1></body></html>\n");
  write(s.root);
  const bare = check(s.root).join("\n");
  for (const t of ["description", "og:title", "og:description", "og:url", "og:image", "og:type", "og:site_name", "twitter:card"]) assert.match(bare, new RegExp(`new/index\\.html: needs exactly one ${t} tag`), t);
  assert.match(bare, /new\/index\.html: needs one canonical link/);
});

test("untrue or broken tags are caught", () => {
  const cases = [
    ["<link rel=\"canonical\" href=\"https://data.yappman.com/notices/a/\">", "<link rel=\"canonical\" href=\"https://data.yappman.com/notices/\">", /needs one canonical link/],
    ["<meta property=\"og:title\" content=\"Page", "<meta property=\"og:title\" content=\"Other", /og:title is not the title/],
    ["og:url\" content=\"https://data.yappman.com/notices/a/", "og:url\" content=\"https://data.yappman.com/notices/b/", /og:url is not/],
    ["/assets/og.png", "/assets/none.png", /the preview picture does not exist/],
    ["og:image:width\" content=\"1200", "og:image:width\" content=\"1000", /stated picture size is not its real size/],
    ["{\"@context\"", "{\"@context", /not valid JSON/],
    ["<h1>Heading", "<h1>New heading", /derived lines are out of date/],
    ["<title>Page notices/a/index.html</title>", "<title>Page notices/index.html</title>", /same title as|og:title is not the title/],
  ];
  for (const [a, b, re] of cases) { const s = good(); s.edit("notices/a/index.html", a, b); assert.match(check(s.root).join("\n"), re, b); }
  const cut = good(); cut.put("notices/a/index.html", page("notices/a/index.html", { desc: DESC + " and then…" })); write(cut.root);
  assert.match(check(cut.root).join("\n"), /description is cut off/);
  const twin = good(); twin.put("b/index.html", page("b/index.html", { desc: DESC + " index.html" })); write(twin.root);
  assert.match(check(twin.root).join("\n"), /same description as/);
});

test("a picture of the wrong size is caught", () => {
  const s = good();
  fs.copyFileSync(path.join(TOP, "assets/icon-512.png"), path.join(s.root, "assets/og.png"));
  assert.match(check(s.root).join("\n"), /the preview picture is 512 x 512, not 1200 x 630/);
});

test("structured data: heading row, HTML code, another page's address and answers that are not on the page are caught", () => {
  const block = d => `<script type="application/ld+json">\n${JSON.stringify({ "@context": "https://schema.org", ...d })}\n</script>\n`;
  const cases = [
    [{ "@type": "Dataset", variableMeasured: [{ name: "Column", description: "Description" }] }, /heading row/],
    [{ "@type": "Dataset", description: "Supermarket &amp; Grocery" }, /HTML code inside/],
    [{ "@type": "WebSite", url: SITE + "/other/" }, /names another address/],
    [{ "@type": "FAQPage", mainEntity: [{ name: "Text.", acceptedAnswer: { text: "Not there." } }] }, /is not on the page/],
  ];
  for (const [d, re] of cases) { const s = good(); s.put("c/index.html", page("c/index.html", { ld: block(d) })); write(s.root); assert.match(check(s.root).join("\n"), re); }
});

test("the sitemap must list every indexable page and no noindex page", () => {
  const s = good();
  s.put("old/index.html", page("old/index.html", { robots: true })); write(s.root);
  s.put("sitemap.xml", ["", "notices/", "old/"].map(u => `<url><loc>${SITE}/${u}</loc></url>`).join("\n"));
  const bad = check(s.root).join("\n");
  assert.match(bad, /notices\/a\/index\.html: not in sitemap\.xml/);
  assert.match(bad, /old\/index\.html: is noindex but in sitemap\.xml/);
});

test("the AU index: paused on /data-status/ means paused in its description and structured data", () => {
  const row = t => `<table>\n<tr><th scope="row"><a href="/au-shelf-price-index/">AU</a></th><td>${t}</td></tr>\n</table>`;
  const ld = `<script type="application/ld+json">\n{"@context":"https://schema.org","@type":"Dataset","description":"Weekly.","temporalCoverage":"2026-10-05/.."}\n</script>\n`;
  const s = good();
  s.put("data-status/index.html", page("data-status/index.html").replace("<p>Text.</p>", row("Paused since 9 December 2026")));
  s.put("au-shelf-price-index/index.html", page("au-shelf-price-index/index.html", { ld })); write(s.root);
  const bad = check(s.root).join("\n");
  assert.match(bad, /disagree on whether the index is paused \(since 9 December 2026\)/);
  assert.match(bad, /open-ended while the index is paused/);
});

test("the command line: --check fails with the list, --write repairs, an unknown argument is refused", () => {
  const s = good(), run = (...a) => cp.spawnSync(process.execPath, [SCRIPT, ...a, "--root", s.root], { encoding: "utf8" });
  s.edit("notices/a/index.html", "<h1>Heading", "<h1>New heading");
  assert.strictEqual(run("--check").status, 1);
  assert.strictEqual(run("--write").status, 0);
  const r = run("--check"); assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(run("--bogus").status, 2);
});

test("the script uses only fs, path and the site template module: no network, eval or child process", () => {
  const src = fs.readFileSync(SCRIPT, "utf8");
  assert.doesNotMatch(src, /\beval\s*\(|new Function|fetch\s*\(|process\.env/);
  assert.deepStrictEqual([...src.matchAll(/require\(["']([^"']+)["']\)/g)].map(m => m[1]).sort(), ["./site-template.js", "fs", "path"]);
});
