/* Basket check: pick items, see each shop's total. Client-side only: no network except two same-site JSON files, no cookies,
   nothing about your list is sent anywhere (page-level Umami button counts only: see track below). Pure functions first (tested in Node), the page code last. All text is set with textContent. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Basket = factory();
})(this, function () {
  'use strict';
  var ALL_SHOPS = ['aldi', 'asda', 'sainsburys', 'tesco'];
  var SHOPS = ALL_SHOPS.slice(), REMOVED = [];
  var WORD = ['no', 'one', 'two', 'three', 'four'];
  // A shop named in the list file's removedShops is taken out of every column, total, note and download. SHOPS keeps its identity
  // (it is emptied and refilled), so code holding the array sees the change.
  function setRemoved(removed) {
    REMOVED = ALL_SHOPS.filter(function (s) { return (removed || []).indexOf(s) >= 0; });
    SHOPS.length = 0;
    ALL_SHOPS.forEach(function (s) { if (REMOVED.indexOf(s) < 0) SHOPS.push(s); });
    return SHOPS;
  }
  // A product link is used only if it is an https address on that shop's own site; anything else is shown as plain text.
  var HOST = { aldi: 'www.aldi.co.uk', asda: 'www.asda.com', sainsburys: 'www.sainsburys.co.uk', tesco: 'www.tesco.com' };
  function shopUrl(shop, url) { var m = /^https:\/\/([^\/?#@:]+)\//.exec(String(url || '')); return m && HOST[shop] && m[1].toLowerCase() === HOST[shop] ? String(url) : ''; }
  function allWord(k) { return k === 2 ? 'both' : 'all ' + WORD[k]; }
  function joinNames(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  var NAME ={ aldi: 'Aldi', asda: 'Asda', sainsburys: "Sainsbury's", tesco: 'Tesco' };
  var SCHEME = { tesco: 'Clubcard Price', sainsburys: 'Nectar Price' };
  var MAX_QTY = 20, STALE_MS = 2 * 24 * 3600 * 1000;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function fmt(p) { return '£' + (p / 100).toFixed(2); }
  function dateText(iso) { var d = new Date(iso); return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
  function shortDate(iso) { var d = new Date(iso); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3) + ' ' + d.getUTCFullYear(); }
  function timeWindow(from, to) { var a = from.slice(11, 16), b = to.slice(11, 16); return (a === b ? 'at ' + a : a + ' to ' + b) + ' UTC'; }
  function unitText(cell, p) {
    if (!cell.sz || !p) return '';
    if (cell.su === 'g') return fmt(Math.round(p / cell.sz * 1000)) + ' per kg';
    if (cell.su === 'ml') return fmt(Math.round(p / cell.sz * 1000)) + ' per litre';
    if (cell.su === 'ea') return fmt(Math.round(p / cell.sz)) + ' each';
    return '';
  }

  // One cell of the list as it stands today: what to show and whether it counts in totals.
  function cellInfo(item, shop, prices, opts, readDate) {
    var pin = item.cells[shop];
    if (!pin) return { state: 'none', text: 'No matching product at this shop.', counts: false };
    var c = (prices.cells[item.n] || {})[shop] || { s: 'x' };
    var base = { pin: pin, label: pin.q };
    if (c.s === 'x') return Object.assign(base, { state: 'none', text: 'We could not read a price for this product on ' + readDate + '.', counts: false });
    if (c.s === 'n') return Object.assign(base, { state: 'none', text: 'No price was shown for this product on ' + readDate + '.', counts: false });
    if (c.s === 'h') return Object.assign(base, { state: 'none', text: 'Held while we check the match.', counts: false });
    var useMember = !!(opts.schemes && opts.schemes[shop] && c.m);
    var price = useMember ? c.m : c.p, note = [];
    if (useMember) note.push(SCHEME[shop] + ' ' + fmt(c.m) + '; regular ' + fmt(c.p) + '.');
    else if (opts.schemes && opts.schemes[shop] && SCHEME[shop]) note.push('regular price (no member price shown)');
    var counts = true;
    if (pin.q === 'd') { counts = !!opts.includeDiff; note.push('Pack size differs (' + (pin.pack || 'size not shown') + ' here; the item is ' + item.name + ')' + (counts ? '.' : '; left out of totals unless you include different sizes.')); }
    if (pin.q === 'v') { counts = !!opts.includeDiff; note.push('Value-range product against other shops\' standard own-label' + (counts ? '.' : '; left out of totals unless you include different sizes.')); }
    if (c.f) note.push('An offer is listed for this item. The price is for one item; multibuy and card terms are not applied.');
    if (c.o === 2) note.push('Shown as out of stock on ' + readDate + ' (price shown for information; counted in the total).');
    return Object.assign(base, { state: 'priced', price: price, regular: c.p, member: c.m || 0, counts: counts, unit: unitText(pin, price), note: note, memberAvailable: !!c.m && !useMember });
  }

  function indexPicks(list, picks) {
    var byN = {}; list.items.forEach(function (it) { byN[it.n] = it; });
    return Object.keys(picks).map(function (n) { return { item: byN[n], qty: picks[n] }; }).filter(function (x) { return x.item && x.qty > 0; });
  }

  // Totals per shop and the lowest-total rule. Nothing is guessed: a cell that does not count is listed, never zero.
  function compute(list, prices, picks, opts, nowMs) {
    var readDate = shortDate(prices.readTo);
    var chosen = indexPicks(list, picks);
    var per = {}, i;
    SHOPS.forEach(function (shop) {
      var total = 0, priced = 0, missing = [];
      chosen.forEach(function (x) {
        var ci = cellInfo(x.item, shop, prices, opts, readDate);
        if (ci.state === 'priced' && ci.counts) { total += ci.price * x.qty; priced++; } else missing.push({ item: x.item, why: ci.text || (ci.note && ci.note.join(' ')) });
      });
      per[shop] = { total: total, priced: priced, of: chosen.length, missing: missing, complete: chosen.length > 0 && priced === chosen.length };
    });
    var stale = !!nowMs && (nowMs - Date.parse(prices.readTo)) > STALE_MS;
    var eligible = SHOPS.filter(function (s) { return per[s].complete; });
    var mark = { kind: 'none', shops: [] };
    if (chosen.length) {
      if (eligible.length >= 2) {
        var low = Math.min.apply(null, eligible.map(function (s) { return per[s].total; }));
        mark = { kind: 'lowest', shops: eligible.filter(function (s) { return per[s].total === low; }), count: eligible.length };
      } else if (eligible.length === 1) mark = { kind: 'only', shops: eligible };
      else mark = { kind: 'nobody', shops: [] };
    }
    // the second line: the items every shop prices
    var common = chosen.filter(function (x) { return SHOPS.every(function (s) { var ci = cellInfo(x.item, s, prices, opts, readDate); return ci.state === 'priced' && ci.counts; }); });
    var commonTotals = {};
    SHOPS.forEach(function (s) { commonTotals[s] = common.reduce(function (t, x) { return t + cellInfo(x.item, s, prices, opts, readDate).price * x.qty; }, 0); });
    // the split of the picked items by how they were matched, and the member prices not used
    var split = { s: 0, o: 0 };
    chosen.forEach(function (x) { var k = x.item.kind; split[k] = (split[k] || 0) + 1; });
    var memberNotUsed = { tesco: 0, sainsburys: 0 };
    chosen.forEach(function (x) { ['tesco', 'sainsburys'].filter(function (s) { return SHOPS.indexOf(s) >= 0; }).forEach(function (s) { var ci = cellInfo(x.item, s, prices, Object.assign({}, opts, { schemes: {} }), readDate); if (ci.state === 'priced' && (prices.cells[x.item.n][s] || {}).m && !(opts.schemes && opts.schemes[s])) memberNotUsed[s]++; }); });
    return { per: per, chosen: chosen, mark: mark, stale: stale, common: common, commonTotals: commonTotals, split: split, memberNotUsed: memberNotUsed, readDate: readDate };
  }

  // When a shop's prices were read: its own time if the prices file carries one (asOf), otherwise the one read window.
  function shopTime(prices, shop) { return (prices.asOf && prices.asOf[shop]) || prices.readTo; }
  function shopStale(prices, shop, nowMs) { return !!nowMs && (nowMs - Date.parse(shopTime(prices, shop))) > STALE_MS; }
  function freshness(prices, nowMs) {
    return SHOPS.map(function (s) {
      var t = shopTime(prices, s), stale = shopStale(prices, s, nowMs);
      return { shop: s, stale: stale, text: NAME[s] + ': prices read ' + dateText(t) + ', ' + t.slice(11, 16) + ' UTC' + (stale ? '; may be out of date' : '') + '.' };
    });
  }

  // Your usual shop against the others. A missing price is never zero.
  //  - your total: the lines your shop prices
  //  - another shop is compared only on the lines BOTH price (overlap); it is offered as cheaper only if it prices EVERY line your shop prices
  //  - per line: the lowest priced shop (ties named together); the mix total buys each of your shop's lines at its lowest priced shop
  // A stale shop (read more than two days ago) is never offered, and the headline is withdrawn if your own shop is stale.
  function compare(list, prices, picks, opts, nowMs) {
    var mine = opts && opts.shop, rd = shortDate(prices.readTo);
    if (SHOPS.indexOf(mine) < 0) return { kind: 'noshop' };
    var chosen = indexPicks(list, picks);
    if (!chosen.length) return { kind: 'empty', shop: mine };
    var lines = chosen.map(function (x) {
      var cells = {}, priced = [], low = null;
      SHOPS.forEach(function (s) { var ci = cellInfo(x.item, s, prices, opts, rd); cells[s] = ci; if (ci.state === 'priced' && ci.counts) priced.push(s); });
      priced.forEach(function (s) { var p = cells[s].price; if (low === null || p < low.price) low = { price: p, shops: [s] }; else if (p === low.price) low.shops.push(s); });
      return { item: x.item, qty: x.qty, cells: cells, priced: priced, mine: priced.indexOf(mine) >= 0, low: low };
    });
    var yours = lines.filter(function (l) { return l.mine; });
    var yourTotal = yours.reduce(function (t, l) { return t + l.cells[mine].price * l.qty; }, 0);
    var others = {}, anyStale = false;
    SHOPS.forEach(function (s) {
      if (s === mine) return;
      var over = yours.filter(function (l) { return l.priced.indexOf(s) >= 0; });
      var theirs = over.reduce(function (t, l) { return t + l.cells[s].price * l.qty; }, 0), ours = over.reduce(function (t, l) { return t + l.cells[mine].price * l.qty; }, 0);
      var stale = shopStale(prices, s, nowMs); if (stale) anyStale = true;
      others[s] = { overlap: over.length, notCompared: yours.length - over.length, theirs: theirs, ours: ours, diff: ours - theirs, complete: yours.length > 0 && over.length === yours.length, stale: stale };
    });
    var mineStale = shopStale(prices, mine, nowMs); if (mineStale) anyStale = true;
    var head = { kind: 'overlap' };
    if (mineStale) head = { kind: 'stale' };
    else if (!yours.length) head = { kind: 'noyours' };
    else {
      var eligible = Object.keys(others).filter(function (s) { return others[s].complete && !others[s].stale; });
      var cheaper = eligible.filter(function (s) { return others[s].diff > 0; });
      if (cheaper.length) {
        var most = Math.max.apply(null, cheaper.map(function (s) { return others[s].diff; }));
        var top = cheaper.filter(function (s) { return others[s].diff === most; });
        head = { kind: 'cheaper', shops: top, diff: most, theirs: others[top[0]].theirs, items: yours.length };
      } else if (eligible.length) head = { kind: 'none' };
    }
    var mix = null;
    if (yours.length && !anyStale) {
      var used = {}, total = 0;
      yours.forEach(function (l) { used[l.low.shops.indexOf(mine) >= 0 ? mine : l.low.shops[0]] = true; total += l.low.price * l.qty; });
      mix = { total: total, diff: yourTotal - total, shops: Object.keys(used) };
    }
    return { kind: 'ok', shop: mine, lines: lines, yourTotal: yourTotal, yourPriced: yours.length, of: lines.length, others: others, head: head, mix: mix, anyStale: anyStale };
  }

  // How many items are priced at 4, 3, 2 or 1 shops today (default basis: cells that count).
  function coverage(list, prices) {
    var out = { 4: 0, 3: 0, 2: 0, 1: 0 }, rd = shortDate(prices.readTo);
    list.items.forEach(function (it) { var n = SHOPS.filter(function (s) { var ci = cellInfo(it, s, prices, {}, rd); return ci.state === 'priced' && ci.counts; }).length; if (n) out[n]++; });
    return out;
  }

  // Share link. #v1. then 3 characters per item (2 for its permanent number, 1 for the quantity), then ~ and three setting digits.
  // #v2. is the same with one extra character after the dot: the shop the visitor usually uses (0 to 3, the place in ALL_SHOPS, or x for none).
  // v1 links still decode. A v2 shop that is no longer shown decodes as none. Fragment only; nothing is sent to a server.
  var b36 = function (n, w) { var s = n.toString(36); while (s.length < w) s = '0' + s; return s; };
  function encodeShare(picks, opts) {
    var shop = opts.shop ? ALL_SHOPS.indexOf(opts.shop) : -1;
    var s = opts.shop !== undefined && opts.shop !== null ? '#v2.' + (shop >= 0 ? shop : 'x') : '#v1.';
    Object.keys(picks).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) { var q = Math.min(MAX_QTY, picks[n]); if (q > 0) s += b36(n, 2) + b36(q, 1); });
    return s + '~' + ((opts.schemes && opts.schemes.tesco) ? 1 : 0) + ((opts.schemes && opts.schemes.sainsburys) ? 1 : 0) + (opts.includeDiff ? 1 : 0);
  }
  function decodeShare(hash, list) {
    var m = /^#v1\.([0-9a-z]*)~([01]{3})$/.exec(hash || ''), shop = null;
    if (!m) {
      var m2 = /^#v2\.([0-3x])([0-9a-z]*)~([01]{3})$/.exec(hash || '');
      if (!m2) return null;
      m = [m2[0], m2[2], m2[3]];
      if (m2[1] !== 'x' && SHOPS.indexOf(ALL_SHOPS[+m2[1]]) >= 0) shop = ALL_SHOPS[+m2[1]];
    }
    var known = {}, picks = {}, unknown = 0, retired = 0;
    list.items.forEach(function (it) { known[it.n] = true; });
    var retiredSet = {}; (list.retired || []).forEach(function (n) { retiredSet[n] = true; });
    if (m[1].length % 3) return null;
    for (var i = 0; i < m[1].length; i += 3) {
      var n = parseInt(m[1].slice(i, i + 2), 36), q = parseInt(m[1].slice(i + 2, i + 3), 36);
      if (!(q > 0 && q <= MAX_QTY)) continue;
      if (known[n]) picks[n] = q; else if (retiredSet[n]) retired++; else unknown++;
    }
    return { picks: picks, unknown: unknown, retired: retired, opts: { shop: shop, schemes: { tesco: m[2][0] === '1', sainsburys: m[2][1] === '1' }, includeDiff: m[2][2] === '1' } };
  }

  // CSV of the visitor's own list only. Row 1 is one notice cell, row 2 the column names. Cells that could be read as formulas are neutralised.
  function csvCell(v) { var s = String(v === undefined || v === null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function notice(prices, opts) {
    var out = ['Morrisons'].concat(REMOVED.map(function (s) { return NAME[s]; })).sort();
    return 'Prices read by our software, without signing in, ' + dateText(prices.readTo) + ' ' + timeWindow(prices.readFrom, prices.readTo) + '. Basis: ' + basisText(opts) +
      '. Method: https://data.yappman.com/basket/#how-this-works . ' + joinNames(SHOPS.map(function (s) { return NAME[s]; })) + ' are named only to say where each price was read. ' +
      joinNames(out) + (out.length > 1 ? ' are named only to say they are not included.' : ' is named only to say it is not included.') + ' We are not affiliated with, endorsed by or supplied by any of them, and we do not have their permission. Questions or corrections: info@yappman.com. Not shopping advice.';
  }
  function basisText(opts) { var s = []; if (opts.schemes && opts.schemes.tesco) s.push('Tesco Clubcard Prices'); if (opts.schemes && opts.schemes.sainsburys) s.push("Sainsbury's Nectar Prices"); return s.length ? 'regular prices, plus ' + s.join(' and ') + ' where shown' : 'regular prices'; }
  function toCsv(list, prices, picks, opts) {
    var rows = [[notice(prices, opts)], ['Item', 'Group', 'Quantity', 'Shop', 'Product', 'Pack', 'Match', 'Price (GBP)', 'Unit price', 'Counted in total', 'Note', 'Shop link']];
    var rd = shortDate(prices.readTo), G = {}; list.groups.forEach(function (g) { G[g.id] = g.name; });
    var LABEL = { s: 'Same product', o: 'Comparable own-label', d: 'Comparable own-label, size differs', v: 'Comparable own-label, value range', u: 'Held while we check the match' };
    indexPicks(list, picks).forEach(function (x) {
      SHOPS.forEach(function (s) {
        var ci = cellInfo(x.item, s, prices, opts, rd), pin = x.item.cells[s];
        rows.push([x.item.name, G[x.item.g], x.qty, NAME[s], pin ? pin.name : '', pin ? pin.pack : '', pin ? LABEL[pin.q] : '', ci.state === 'priced' ? (ci.price / 100).toFixed(2) : '', ci.state === 'priced' ? ci.unit : '',
          ci.state === 'priced' ? (ci.counts ? 'yes' : 'no') : 'no', ci.state === 'priced' ? ci.note.join(' ') : ci.text, pin ? pin.url : '']);
      });
    });
    var r = compute(list, prices, picks, opts, 0);
    SHOPS.forEach(function (s) { rows.push(['Total at ' + NAME[s], '', '', NAME[s], '', '', '', (r.per[s].total / 100).toFixed(2), '', '', r.per[s].priced + ' of ' + r.per[s].of + ' items priced', '']); });
    return rows.map(function (row) { return row.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }
  function toText(list, prices, picks, opts) {
    var r = compute(list, prices, picks, opts, 0), G = {}; list.groups.forEach(function (g) { G[g.id] = g.name; });
    var out = ['Basket check, ' + dateText(prices.readTo), notice(prices, opts), ''];
    list.groups.forEach(function (g) {
      var rows = r.chosen.filter(function (x) { return x.item.g === g.id; });
      if (!rows.length) return;
      out.push(g.name.toUpperCase());
      rows.forEach(function (x) { out.push('  ' + x.qty + ' x ' + x.item.name); });
    });
    out.push('', 'Totals (' + basisText(opts) + ')');
    SHOPS.forEach(function (s) { out.push('  ' + NAME[s] + ': ' + fmt(r.per[s].total) + ', ' + r.per[s].priced + ' of ' + r.per[s].of + ' items priced'); });
    return out.join('\n') + '\n';
  }

  // Page-level Umami events (no cookie, no identifier, nothing about the list): only the event name and the page path are sent, and only if Umami's
  // script is present (it is not when blocked or when the visitor sends Do Not Track). Names: basket-item-added, basket-shop-switch, basket-copy-list,
  // basket-print-list, basket-download-csv, basket-copy-link, basket-clear-list.
  var EVENTS = ['basket-item-added', 'basket-shop-switch', 'basket-copy-list', 'basket-print-list', 'basket-download-csv', 'basket-copy-link', 'basket-clear-list'];
  function track(win, name, path) {
    if (EVENTS.indexOf(name) < 0 || !win || !win.umami || typeof win.umami.track !== 'function') return false;
    try { win.umami.track(name, { path: path }); return true; } catch (e) { return false; }
  }

  return { track: track, EVENTS: EVENTS, SHOPS: SHOPS, ALL_SHOPS: ALL_SHOPS, WORD: WORD, setRemoved: setRemoved, joinNames: joinNames, shopUrl: shopUrl, allWord: allWord, NAME: NAME, SCHEME: SCHEME, MAX_QTY: MAX_QTY, fmt: fmt, dateText: dateText, shortDate: shortDate, timeWindow: timeWindow, unitText: unitText, cellInfo: cellInfo,
    compute: compute, compare: compare, freshness: freshness, shopTime: shopTime, shopStale: shopStale, coverage: coverage, encodeShare: encodeShare, decodeShare: decodeShare, toCsv: toCsv, toText: toText, basisText: basisText, notice: notice, csvCell: csvCell };
});

/* ------------------------------ the page ------------------------------ */
(function () {
  'use strict';
  if (typeof document === 'undefined' || !document.getElementById('bk-root')) return;
  var B = this.Basket || window.Basket, S = B.SHOPS, N = B.NAME;
  var data = null, picks = {}, opts = { shop: null, schemes: { tesco: false, sainsburys: false }, includeDiff: false }, KEY = 'yd-basket-v1';
  var $ = function (id) { return document.getElementById(id); };
  var ev = function (name) { B.track(window, name, location.pathname); };
  var el = function (tag, text, cls) { var e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = text; if (cls) e.className = cls; return e; };
  var clear = function (e) { while (e.firstChild) e.removeChild(e.firstChild); return e; };
  var remember = function () { return $('bk-remember') && $('bk-remember').checked; };
  function save() { try { if (remember()) localStorage.setItem(KEY, JSON.stringify({ picks: picks, opts: opts })); else localStorage.removeItem(KEY); } catch (e) { /* storage blocked: it still works for this visit */ } }
  function load() { try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.picks) { picks = s.picks; opts = Object.assign({ shop: null }, s.opts || opts); if ($('bk-remember')) $('bk-remember').checked = true; } } catch (e) { /* ignore */ } }

  function renderHeader() {
    var p = data.prices, c = B.coverage(data.list, p), n = data.list.items.length, k = S.length, W = B.WORD, fewer = [];
    for (var j = k - 1; j >= 2; j--) fewer.push(c[j] + ' at ' + W[j]);
    $('bk-head').textContent = 'Pick items from our list of ' + n + ' and see each shop\'s total. Prices were read by our software, without signing in, on ' + B.dateText(p.readTo) + ', ' + B.timeWindow(p.readFrom, p.readTo) + '. Today ' +
      c[k] + ' items are priced at ' + B.allWord(k) + ' shops' + (fewer.length ? ', ' + fewer.join(' and ') : '') + (c[1] ? ' (and ' + c[1] + ' at one shop only, which cannot be compared)' : '') + '. This is ' + W[k] + ' shops and ' + n + ' items, not the whole market and not everything a shop sells.';
    var fr = B.freshness(p, Date.now());
    if ($('bk-fresh')) $('bk-fresh').textContent = p.asOf ? fr.map(function (f) { return f.text; }).join(' ') : 'All shops: prices read ' + B.dateText(p.readTo) + ', ' + B.timeWindow(p.readFrom, p.readTo) + '.';
    var old = fr.filter(function (f) { return f.stale; });
    if (old.length) { $('bk-stale').hidden = false; $('bk-stale').textContent = 'Prices at ' + B.joinNames(old.map(function (f) { return N[f.shop]; })) + ' were read more than two days ago and may be out of date. The cheaper-elsewhere line, the split-shop line and the lowest-total mark are not shown.'; }
    else $('bk-stale').hidden = true;
  }

  function cellNode(item, shop) {
    var ci = B.cellInfo(item, shop, data.prices, opts, B.shortDate(data.prices.readTo)), td = el('td', null, 'bk-cell'), pin = item.cells[shop];
    if (ci.state === 'priced') {
      td.appendChild(el('strong', B.fmt(ci.price)));
      if (ci.unit) td.appendChild(el('span', ' ' + ci.unit, 'meta'));
    } else td.appendChild(el('span', ci.text, 'meta'));
    if (pin) {
      var href = B.shopUrl(shop, pin.url), a = el(href ? 'a' : 'span', pin.name + (pin.pack ? ', ' + pin.pack : '')); if (href) { a.href = href; a.rel = 'noopener nofollow'; a.target = '_blank'; }
      var d = el('div', null, 'meta'); d.appendChild(a); td.appendChild(d);
      var LAB = { s: 'Same product', o: 'Comparable own-label', d: 'Comparable own-label, size differs', v: 'Comparable own-label, value range', u: 'Match being checked' };
      td.appendChild(el('div', LAB[pin.q], 'bk-label bk-' + pin.q));
    }
    if (ci.state === 'priced') ci.note.forEach(function (t) { td.appendChild(el('div', t, 'meta')); });
    return td;
  }

  function renderList() {
    var box = clear($('bk-list')), q = ($('bk-search').value || '').toLowerCase().trim(), shown = 0;
    data.list.groups.forEach(function (g) {
      var items = data.list.items.filter(function (it) {
        if (it.g !== g.id) return false;
        if (!q) return true;
        return (it.name + ' ' + g.name + ' ' + S.map(function (s) { return it.cells[s] ? it.cells[s].name : ''; }).join(' ')).toLowerCase().indexOf(q) >= 0;
      });
      if (!items.length) return;
      shown += items.length;
      box.appendChild(el('h3', g.name + ' (' + items.length + ')'));
      var wrap = el('div', null, 'table-wrap'), tb = el('table'), head = el('tr');
      head.appendChild(el('th', 'Item')); head.appendChild(el('th', 'How many'));
      S.forEach(function (s) { head.appendChild(el('th', N[s])); });
      var th = el('thead'); th.appendChild(head); tb.appendChild(th);
      var body = el('tbody');
      items.forEach(function (it) {
        var tr = el('tr'), first = el('td'); first.appendChild(el('strong', it.name));
        if (opts.shop && !it.cells[opts.shop]) first.appendChild(el('div', 'Not in our list at ' + N[opts.shop] + '.', 'meta'));
        tr.appendChild(first);
        var qd = el('td'), inp = el('input'); inp.type = 'number'; inp.min = 0; inp.max = B.MAX_QTY; inp.step = 1; inp.value = picks[it.n] || 0; inp.setAttribute('aria-label', 'How many: ' + it.name);
        inp.addEventListener('input', function () { setQty(it.n, parseInt(inp.value, 10) || 0, null); });
        qd.appendChild(inp);
        var add = el('button', 'Add'); add.type = 'button'; add.className = 'btn btn-ghost'; add.setAttribute('aria-label', 'Add one: ' + it.name); add.dataset.k = 'n' + it.n;
        add.addEventListener('click', function () { setQty(it.n, (picks[it.n] || 0) + 1, 'n' + it.n); });
        qd.appendChild(add); tr.appendChild(qd);
        S.forEach(function (s) { tr.appendChild(cellNode(it, s)); });
        body.appendChild(tr);
      });
      tb.appendChild(body); wrap.appendChild(tb); box.appendChild(wrap);
    });
    if (!shown) box.appendChild(el('p', 'No item matches that search.'));
  }

  function renderResult() {
    var r = B.compute(data.list, data.prices, picks, opts, Date.now()), box = clear($('bk-result'));
    if (!r.chosen.length) { box.appendChild(el('p', 'Pick items below to see each shop\'s total.')); return; }
    var date = B.shortDate(data.prices.readTo), basis = B.basisText(opts);
    renderCompare(box, date, basis);
    if (!r.stale && r.mark.kind === 'lowest') box.appendChild(el('p', 'Lowest total for your list among the ' + r.mark.count + ' shops that priced every item you picked' + (r.mark.shops.length > 1 ? ' (tie: ' + r.mark.shops.map(function (s) { return N[s]; }).join(' and ') + ')' : ': ' + N[r.mark.shops[0]]) + '. Prices read ' + date + '. Basis: ' + basis + '. Your list: ' + r.split.s + ' same product, ' + r.split.o + ' comparable own-label. ', 'bk-mark'));
    else if (!r.stale && r.mark.kind === 'only') box.appendChild(el('p', 'Only ' + N[r.mark.shops[0]] + ' priced everything you picked, so there is no lowest total to show.', 'bk-mark'));
    else if (!r.stale && r.mark.kind === 'nobody') box.appendChild(el('p', 'No shop priced everything you picked. Totals below cover different numbers of items and cannot be compared.', 'bk-mark'));
    else if (r.stale) box.appendChild(el('p', 'The lowest-total mark is not shown because these prices are more than two days old.', 'bk-mark'));
    if (!r.stale && r.mark.kind === 'lowest') { var a = el('a', 'How items are matched.'); a.href = '#matching'; box.lastChild.appendChild(a); }
    var tb = el('table'), th = el('tr');
    ['Shop', 'Total', 'Items priced', 'Not priced'].forEach(function (h) { th.appendChild(el('th', h)); }); tb.appendChild(th);
    S.forEach(function (s) {
      var p = r.per[s], tr = el('tr');
      tr.appendChild(el('td', N[s])); tr.appendChild(el('td', B.fmt(p.total)));
      tr.appendChild(el('td', p.priced + ' of ' + p.of));
      tr.appendChild(el('td', p.missing.length ? p.missing.map(function (m) { return m.item.name; }).join('; ') : 'none'));
      tb.appendChild(tr);
    });
    var wrap = el('div', null, 'table-wrap'); wrap.appendChild(tb); box.appendChild(wrap);
    if (r.common.length && r.common.length !== r.chosen.length) {
      box.appendChild(el('p', 'Over the ' + r.common.length + ' items ' + B.allWord(S.length) + ' shops priced on ' + date + ', ' + basis + ': ' + S.map(function (s) { return N[s] + ' ' + B.fmt(r.commonTotals[s]); }).join(', ') + '.'));
    }
    if (!(opts.schemes.tesco || opts.schemes.sainsburys) && (r.memberNotUsed.tesco || r.memberNotUsed.sainsburys)) {
      var ms = ['tesco', 'sainsburys'].filter(function (s) { return S.indexOf(s) >= 0; });
      box.appendChild(el('p', ms.length === 2 ? r.memberNotUsed.tesco + ' of your items showed a lower Clubcard Price and ' + r.memberNotUsed.sainsburys + ' a lower Nectar Price. They are not in these totals.'
        : r.memberNotUsed[ms[0]] + ' of your items showed a lower ' + B.SCHEME[ms[0]] + '. They are not in these totals.', 'meta'));
    }
    box.appendChild(el('p', 'These are regular shelf prices as read without signing in and without a loyalty card' + (opts.schemes.tesco || opts.schemes.sainsburys ? ', with the member price where one was shown without signing in and you have ticked that card\'s box' : '') +
      '. Asda and Aldi prices are read for one fixed store or service area. Prices may differ in store, by postcode, and for delivery or click and collect. Offers and multibuys are not applied. This is not shopping or financial advice. We are not affiliated with, endorsed by or supplied by any of the shops, and we do not have their permission. Corrections or removal: info@yappman.com.', 'meta'));
  }

  // Change one quantity (0 removes the line). A key means a button was used: the list is redrawn and focus returns to that button if it still exists.
  function setQty(n, v, key) {
    v = Math.max(0, Math.min(B.MAX_QTY, v));
    if (v && !picks[n]) ev('basket-item-added');            // an item going from none to some: counted once per item, not per click
    if (v) picks[n] = v; else delete picks[n];
    save(); if (key) renderList();
    renderResult();
    if (key) { var f = document.querySelector('[data-k="' + key + '"]') || document.querySelector('[data-k="n' + n + '"]'); if (f) f.focus(); }
  }

  // Your usual shop against the others: headline, a line table and the split-shop line. Wording avoids any claim beyond the items and date shown.
  function renderCompare(box, date, basis) {
    var c = B.compare(data.list, data.prices, picks, opts, Date.now());
    if (c.kind === 'noshop') { box.appendChild(el('p', 'Choose where you usually shop (above) to compare your list with the other shops.', 'meta')); return; }
    if (c.kind !== 'ok') return;
    var mine = N[c.shop], h = c.head;
    box.appendChild(el('p', 'Your shop, ' + mine + ': ' + B.fmt(c.yourTotal) + ' for the ' + c.yourPriced + ' of your ' + c.of + ' items it prices.', 'bk-mark'));
    var line, sp = { s: 0, o: 0 }; c.lines.forEach(function (l) { if (l.mine) sp[l.item.kind] = (sp[l.item.kind] || 0) + 1; });
    if (h.kind === 'cheaper') line = 'Cheaper elsewhere: ' + B.joinNames(h.shops.map(function (s) { return N[s]; })) + ' ' + (h.shops.length > 1 ? 'each price' : 'prices') + ' all ' + h.items + ' of those items at ' + B.fmt(h.theirs) + ', ' + B.fmt(h.diff) + ' less than ' + mine + ', for this list on ' + date + '. Basis: ' + basis + '. Your list: ' + sp.s + ' same product, ' + sp.o + ' comparable own-label.';
    else if (h.kind === 'none') line = 'No other shop that prices all of these ' + c.yourPriced + ' items has a lower total than ' + mine + ' on ' + date + '.';
    else if (h.kind === 'stale') line = 'The comparison is not shown because the prices at ' + mine + ' are more than two days old.';
    else if (h.kind === 'noyours') line = mine + ' has no counted price for any item on your list, so there is nothing to compare.';
    else if (S.some(function (s) { return s !== c.shop && c.others[s].complete && c.others[s].stale; })) line = 'The only shops that price all of these items have prices more than two days old, so no comparison is shown.';
    else line = 'Not enough overlap to compare: no other shop prices every one of the items ' + mine + ' prices.';
    box.appendChild(el('p', line, 'bk-mark'));
    var tb = el('table'), hr = el('tr');
    ['Shop', 'Items both price', 'Not compared', 'Your shop on those', 'This shop on those', 'Difference'].forEach(function (t) { hr.appendChild(el('th', t)); }); tb.appendChild(hr);
    S.forEach(function (s) {
      if (s === c.shop) return;
      var o = c.others[s], tr = el('tr');
      tr.appendChild(el('td', N[s] + (o.stale ? ' (may be out of date)' : '')));
      tr.appendChild(el('td', String(o.overlap))); tr.appendChild(el('td', String(o.notCompared)));
      var hide = o.stale || h.kind === 'stale';
      tr.appendChild(el('td', hide ? 'not shown' : o.overlap ? B.fmt(o.ours) : 'none')); tr.appendChild(el('td', hide ? 'not shown' : o.overlap ? B.fmt(o.theirs) : 'none'));
      tr.appendChild(el('td', hide ? 'not shown' : !o.overlap ? 'none' : o.diff > 0 ? N[s] + ' ' + B.fmt(o.diff) + ' less' : o.diff < 0 ? N[s] + ' ' + B.fmt(-o.diff) + ' more' : 'same'));
      tb.appendChild(tr);
    });
    var w = el('div', null, 'table-wrap'); w.appendChild(tb); box.appendChild(w);
    if (c.mix) box.appendChild(el('p', (c.mix.shops.length > 1 ? 'If you split your shop across ' + c.mix.shops.length + ' shops (each item where its price is lowest): ' + B.fmt(c.mix.total) + (c.mix.diff > 0 ? ', ' + B.fmt(c.mix.diff) + ' less than ' + mine + ' on the same items' : ', no lower than ' + mine) + '. This is not the headline: it means more than one trip or order.' : 'Each of these items has its lowest price at ' + N[c.mix.shops[0]] + ': ' + B.fmt(c.mix.total) + (c.mix.diff > 0 ? ', ' + B.fmt(c.mix.diff) + ' less than ' + mine + ' on the same items' : '') + '.'), 'meta'));
    // one row per line: your price, the lowest priced shop, notes
    var lt = el('table'), lh = el('tr');
    ['Item', 'How many', mine + ' price', 'Lowest price among these shops', 'Notes'].forEach(function (t) { lh.appendChild(el('th', t)); }); lt.appendChild(lh);
    c.lines.forEach(function (l) {
      var tr = el('tr'), ci = l.cells[c.shop];
      tr.appendChild(el('td', l.item.name));
      var qd = el('td'), mk = function (label, fn, key) { var b = el('button', label); b.type = 'button'; b.className = 'btn btn-ghost'; b.dataset.k = key; b.addEventListener('click', fn); return b; };
      var minus = mk('-', function () { setQty(l.item.n, l.qty - 1, 'm' + l.item.n); }, 'm' + l.item.n); minus.setAttribute('aria-label', 'One fewer: ' + l.item.name);
      var plus = mk('+', function () { setQty(l.item.n, l.qty + 1, 'p' + l.item.n); }, 'p' + l.item.n); plus.setAttribute('aria-label', 'One more: ' + l.item.name);
      var rm = mk('Remove', function () { setQty(l.item.n, 0, 'r' + l.item.n); }, 'r' + l.item.n); rm.setAttribute('aria-label', 'Remove: ' + l.item.name);
      qd.appendChild(minus); qd.appendChild(el('span', ' ' + l.qty + ' ')); qd.appendChild(plus); qd.appendChild(rm); tr.appendChild(qd);
      tr.appendChild(el('td', l.mine ? B.fmt(ci.price) : (ci.state === 'none' ? ci.text : 'Not counted at ' + mine + '.')));
      tr.appendChild(el('td', l.low ? B.fmt(l.low.price) + ' at ' + B.joinNames(l.low.shops.map(function (s) { return N[s]; })) + (l.priced.length === 1 ? ' (the only shop with a counted price)' : l.mine && l.low.shops.indexOf(c.shop) >= 0 ? ' (your shop is lowest or tied)' : '') : 'no shop has a counted price'));
      var notes = []; S.forEach(function (s) { var x = l.cells[s]; if (x.state === 'priced' && (s === c.shop || (l.low && l.low.shops.indexOf(s) >= 0))) x.note.forEach(function (t) { notes.push(N[s] + ': ' + t); }); });
      tr.appendChild(el('td', notes.join(' ') || '', 'meta'));
      lt.appendChild(tr);
    });
    var w2 = el('div', null, 'table-wrap'); w2.appendChild(lt); box.appendChild(w2);
  }

  function renderTools() {
    var t = clear($('bk-tools'));
    var btn = function (label, fn) { var b = el('button', label); b.type = 'button'; b.className = 'btn btn-ghost'; b.addEventListener('click', fn); t.appendChild(b); return b; };
    var msg = el('span', '', 'meta'); msg.setAttribute('role', 'status');
    btn('Copy my list', function () { ev('basket-copy-list'); var s = B.toText(data.list, data.prices, picks, opts); (navigator.clipboard ? navigator.clipboard.writeText(s) : Promise.reject()).then(function () { msg.textContent = ' Copied.'; }, function () { msg.textContent = ' Could not copy: select the text in the print view instead.'; }); });
    btn('Print my list', function () { ev('basket-print-list'); window.print(); });
    btn('Download CSV', function () { ev('basket-download-csv');
      var blob = new Blob(['﻿' + B.toCsv(data.list, data.prices, picks, opts)], { type: 'text/csv;charset=utf-8' }), a = el('a'); a.href = URL.createObjectURL(blob); a.download = 'basket-check-' + data.prices.readTo.slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    });
    btn('Copy link to my list', function () { ev('basket-copy-link'); var u = location.origin + location.pathname + B.encodeShare(picks, opts); (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { msg.textContent = ' Link copied. Anyone with the link sees your list.'; }, function () { msg.textContent = ' Could not copy the link.'; }); });
    btn('Clear my list', function () { ev('basket-clear-list'); picks = {}; save(); renderAll(); });
    t.appendChild(msg);
  }

  function renderOptions() {
    var o = clear($('bk-opts'));
    var chk = function (id, label, checked, fn) { var l = el('label'), i = el('input'); i.type = 'checkbox'; i.id = id; i.checked = checked; i.addEventListener('change', function () { fn(i.checked); save(); renderAll(); }); l.appendChild(i); l.appendChild(document.createTextNode(' ' + label)); o.appendChild(l); o.appendChild(el('br')); };
    var fs = el('fieldset'); fs.appendChild(el('legend', 'Where do you usually shop?'));
    S.forEach(function (s) {
      var l = el('label'), i = el('input'); i.type = 'radio'; i.name = 'bk-shop'; i.value = s; i.checked = opts.shop === s;
      i.addEventListener('change', function () { ev('basket-shop-switch'); opts.shop = s; save(); renderAll(); });
      l.appendChild(i); l.appendChild(document.createTextNode(' ' + N[s] + '  ')); fs.appendChild(l);
    });
    o.appendChild(fs);
    o.appendChild(el('p', 'Price basis: Regular prices (as read without signing in and without a loyalty card).'));
    if (S.indexOf('tesco') >= 0) chk('bk-club', 'I have a Clubcard: use Clubcard Prices.', opts.schemes.tesco, function (v) { opts.schemes.tesco = v; });
    if (S.indexOf('sainsburys') >= 0) chk('bk-nectar', 'I have a Nectar card: use Nectar Prices.', opts.schemes.sainsburys, function (v) { opts.schemes.sainsburys = v; });
    var plain = S.filter(function (s) { return !B.SCHEME[s]; }).map(function (s) { return N[s]; });
    o.appendChild(el('p', (plain.length ? B.joinNames(plain) + ': no member price in our data. ' : '') + 'Member prices are counted only where one was shown without signing in. We never sign in. Offers personal to you are not included. Schemes change.', 'meta'));
    chk('bk-diff', 'Include items whose pack size differs or that are a value-range product (shown with a note; left out by default).', opts.includeDiff, function (v) { opts.includeDiff = v; });
    var b = el('button', 'Reset to regular prices'); b.type = 'button'; b.className = 'btn btn-ghost'; b.addEventListener('click', function () { opts = { shop: opts.shop, schemes: { tesco: false, sainsburys: false }, includeDiff: false }; save(); renderAll(); }); o.appendChild(b);
  }

  function renderAll() { renderHeader(); renderOptions(); renderTools(); renderList(); renderResult(); }

  function start(list, prices) {
    data = { list: list, prices: prices };
    B.setRemoved(list.removedShops);                       // a shop taken out in the list file is not shown anywhere on the page
    if (S.length < 2) { fail(); return; }
    load();
    var shared = B.decodeShare(location.hash, list);
    if (shared) { picks = shared.picks; opts = shared.opts; }
    if (S.indexOf(opts.shop) < 0) opts.shop = null;
    ['tesco', 'sainsburys'].forEach(function (s) { if (S.indexOf(s) < 0) opts.schemes[s] = false; });   // no member prices for a shop that is not shown
    if (shared) { var n = shared.unknown + shared.retired; if (n) { var w = $('bk-share-note'); w.hidden = false; w.textContent = n + ' item' + (n > 1 ? 's' : '') + ' in this link ' + (n > 1 ? 'are' : 'is') + ' no longer in our list and ' + (n > 1 ? 'were' : 'was') + ' left out.'; } }
    $('bk-search').addEventListener('input', renderList);
    if ($('bk-remember')) $('bk-remember').addEventListener('change', save);
    renderAll();
    $('bk-status').textContent = '';
  }
  function fail() { $('bk-status').textContent = 'The prices could not be loaded just now. Please try again later.'; }
  var get = function (u) { return fetch(u, { credentials: 'omit', cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : Promise.reject(); }); };
  $('bk-status').textContent = 'Loading prices…';      // set here, not in the page, so a visitor without JavaScript never sees a loading message
  Promise.all([get('/data/basket-pilot-list.json'), get('/data/basket-pilot.json')]).then(function (a) { start(a[0], a[1]); }).catch(fail);
}).call(typeof window !== 'undefined' ? window : this);
