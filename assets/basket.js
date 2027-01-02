/* Basket check: pick items, see each shop's total. Client-side only: no network except two same-site JSON files, no cookies,
   nothing about your list is sent anywhere (page-level Umami button counts only: see track below). Pure functions first (tested in Node), the page code last. All text is set with textContent. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Basket = factory();
})(this, function () {
  'use strict';
  var ALL_SHOPS = ['aldi', 'asda', 'morrisons', 'sainsburys', 'tesco'];      // every shop this script knows; the list file says which are shown
  var FIRST = ['aldi', 'asda', 'sainsburys', 'tesco'];         // shown while no list file has been read
  var SHOPS = FIRST.slice(), REMOVED = [];
  var SHARE_ORDER = ['aldi', 'asda', 'sainsburys', 'tesco', 'morrisons'];   // a shop's place in shared links: only ever add at the end
  var NOT_COMPARED = [];                                       // shops this script does not know, named on the page only to say they are not in the comparison
  var WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
  // A shop named in the list file's removedShops is taken out of every column, total, note and download. SHOPS keeps its identity
  // (it is emptied and refilled), so code holding the array sees the change.
  function setRemoved(removed, listed) {
    REMOVED = ALL_SHOPS.filter(function (s) { return (removed || []).indexOf(s) >= 0; });
    SHOPS.length = 0;
    ALL_SHOPS.forEach(function (s) { if ((listed || FIRST).indexOf(s) >= 0 && REMOVED.indexOf(s) < 0) SHOPS.push(s); });
    return SHOPS;
  }
  // A product link is used only if it is an https address on that shop's own site.
  var HOST = { aldi: 'www.aldi.co.uk', asda: 'www.asda.com', morrisons: 'groceries.morrisons.com', sainsburys: 'www.sainsburys.co.uk', tesco: 'www.tesco.com' };
  function shopUrl(shop, url) { var m = /^https:\/\/([^\/?#@:]+)\//.exec(String(url || '')); return m && HOST[shop] && m[1].toLowerCase() === HOST[shop] ? String(url) : ''; }
  // The shops whose prices are read for one fixed store or service area; the others are read with no store chosen. Only shops still shown are named.
  var FIXED_STORE = ['asda', 'aldi'];
  function fixedNote() { var a = FIXED_STORE.filter(function (s) { return SHOPS.indexOf(s) >= 0; }).map(function (s) { return NAME[s]; }); return a.length ? joinNames(a) + ' prices are read for one fixed store or service area. ' : ''; }
  function allWord(k) { return k === 2 ? 'both' : 'all ' + WORD[k]; }
  function joinNames(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  var NAME ={ aldi: 'Aldi', asda: 'Asda', morrisons: 'Morrisons', sainsburys: "Sainsbury's", tesco: 'Tesco' };
  var SCHEME = { tesco: 'Clubcard Price', sainsburys: 'Nectar Price' };
  var MAX_QTY = 20, STALE_MS = 2 * 24 * 3600 * 1000;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function fmt(p) { return '£' + (p / 100).toFixed(2); }
  function itemsWord(n) { return n === 1 ? '1 item' : n + ' items'; }   // '1 item', never '1 items'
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

  // An item added to the list (item.a, a date) after the last daily read has never had a read.
  function isNewItem(item, prices) { return !!(item.a && prices.readTo && String(prices.readTo).slice(0, 10) < item.a); }
  // Items with no priced cell whose every cell is new.
  function newItems(list, prices) {
    var n = 0, a = '';
    list.items.forEach(function (it) {
      var cells = SHOPS.filter(function (s) { return !!it.cells[s]; }).map(function (s) { return cellInfo(it, s, prices, {}, ''); });
      if (cells.length && cells.every(function (c) { return c.isNew; })) { n++; if (it.a > a) a = it.a; }
    });
    return { n: n, a: a };
  }

  // One cell of the list as it stands today: what to show and whether it counts in totals.
  function cellInfo(item, shop, prices, opts, readDate) {
    var pin = item.cells[shop];
    if (!pin) return { state: 'none', text: 'No matching product at this shop.', short: 'No matching product', counts: false };
    if (prices.missing && prices.missing[item.g]) return { state: 'none', unavailable: true, text: 'Prices for this aisle could not be loaded just now.', short: 'Prices not loaded', counts: false, pin: pin, label: pin.q };
    var c = (prices.cells[item.n] || {})[shop] || { s: 'x' };
    var base = { pin: pin, label: pin.q };
    if (c.s === 'x' && isNewItem(item, prices)) return Object.assign(base, { state: 'none', isNew: true, text: 'New: first price after the next daily read.', short: 'New: first price after the next daily read', counts: false });
    if (c.s === 'x') return Object.assign(base, { state: 'none', text: 'No price read on ' + readDate + '.', short: 'No price read', counts: false });
    if (c.s === 'n') return Object.assign(base, { state: 'none', text: 'No price was shown for this product on ' + readDate + '.', short: 'No price shown', counts: false });
    if (c.s === 'h') return Object.assign(base, { state: 'none', text: 'Held while we check the match.', short: 'Match being checked', counts: false });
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

  // Totals per shop and the lowest-total rule. Nothing is guessed.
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
    // the split of the picked items by how they were matched.
    var split = { s: 0, o: 0 };
    chosen.forEach(function (x) { var k = x.item.kind; split[k] = (split[k] || 0) + 1; });
    var memberNotUsed = { tesco: 0, sainsburys: 0 };
    chosen.forEach(function (x) { ['tesco', 'sainsburys'].filter(function (s) { return SHOPS.indexOf(s) >= 0; }).forEach(function (s) { var ci = cellInfo(x.item, s, prices, Object.assign({}, opts, { schemes: {} }), readDate); if (ci.state === 'priced' && (prices.cells[x.item.n][s] || {}).m && !(opts.schemes && opts.schemes[s])) memberNotUsed[s]++; }); });
    return { per: per, chosen: chosen, mark: mark, stale: stale, common: common, commonTotals: commonTotals, split: split, memberNotUsed: memberNotUsed, readDate: readDate };
  }

  // When a shop's prices were read: its asOf time, else the one read window.
  function shopTime(prices, shop) { return (prices.asOf && prices.asOf[shop]) || prices.readTo; }
  function shopStale(prices, shop, nowMs) { return !!nowMs && (nowMs - Date.parse(shopTime(prices, shop))) > STALE_MS; }
  function unread(prices, shop) { return !!prices.asOf && !prices.asOf[shop]; }                 // no row of that shop in the read the page shows
  function freshness(prices, nowMs) {
    return SHOPS.map(function (s) {
      if (unread(prices, s)) return { shop: s, stale: false, unread: true, text: NAME[s] + ': no prices read on ' + dateText(prices.readTo) + '.' };
      var t = shopTime(prices, s), stale = shopStale(prices, s, nowMs);
      return { shop: s, stale: stale, text: NAME[s] + ': prices read ' + dateText(t) + ', ' + t.slice(11, 16) + ' UTC' + (stale ? '; may be out of date' : '') + '.' };
    });
  }

  // Your usual shop against the others. A missing price is never zero.
  //  - your total: the lines your shop prices
  // - another shop is compared only on the lines BOTH price.
  // - per line: the lowest priced shop (ties named together).
  // A stale shop (read more than two days ago) is never offered.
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

  // ---- Stage 5: the split-basket planner. A split of the list across at most SPLIT.maxShops shops is suggested only when it comes to at least
  // SPLIT.minPercent percent AND at least SPLIT.minSaving pence less than the best single shop that prices every item of the plan.
  // as read; delivery, minimum spend and store choice are not in the data.
  var SPLIT = { minPercent: 5, minSaving: 100, maxShops: 2 };
  function splitPlan(list, prices, picks, opts, nowMs) {
    var rd = shortDate(prices.readTo), usable = SHOPS.filter(function (s) { return !shopStale(prices, s, nowMs); });
    var rows = lines(list, prices, picks, opts, nowMs).map(function (l) {
      var p = {}, pa = {}, oos = {}, m = {}; usable.forEach(function (s) { var ci = cellInfo(l.item, s, prices, opts, rd), c = (prices.cells[l.item.n] || {})[s] || {}; if (ci.state === 'priced' && ci.counts) { pa[s] = ci.price; if (c.o === 2) oos[s] = true; else { p[s] = ci.price; if (opts.schemes && opts.schemes[s] && c.m) m[s] = true; } } }); return { item: l.item, qty: l.qty, p: p, pa: pa, oos: oos, m: m };
    });
    var plan = rows.filter(function (x) { return Object.keys(x.p).length > 0; }), left = rows.length - plan.length;
    if (!plan.length) return { kind: 'none', why: 'empty', left: left };
    // The single shop to compare with is the one the comparison table calls lowest.
    // worked out against a dearer shop than the page shows.
    var total = function (shop) { return plan.reduce(function (t, x) { return t + x.pa[shop] * x.qty; }, 0); };
    var whole = usable.filter(function (s) { return plan.every(function (x) { return x.pa[s] !== undefined; }); });
    if (!whole.length) return { kind: 'none', why: 'nowhole', left: left };           // no single shop prices every item: there is nothing fair to compare a split with
    var base = whole.reduce(function (b, s) { var t = total(s); return !b || t < b.total ? { shop: s, total: t } : b; }, null), best = null;
    base.oos = plan.filter(function (x) { return x.oos[base.shop]; }).length;          // items of the plan shown out of stock at that shop today.
    for (var i = 0; i < usable.length; i++) for (var j = i + 1; j < usable.length && SPLIT.maxShops >= 2; j++) {
      var a = usable[i], b = usable[j];
      if (!plan.every(function (x) { return x.p[a] !== undefined || x.p[b] !== undefined; })) continue;
      var sides = {}, sum = 0; sides[a] = []; sides[b] = [];
      plan.forEach(function (x) {
        var pick = x.p[a] === undefined ? b : x.p[b] === undefined ? a : x.p[a] < x.p[b] ? a : x.p[b] < x.p[a] ? b : (a === base.shop ? a : b === base.shop ? b : a);
        sides[pick].push(x); sum += x.p[pick] * x.qty;
      });
      if (!sides[a].length || !sides[b].length) continue;                              // all at one shop is not a split
      if (!best || sum < best.total) best = { shops: [a, b], total: sum, sides: sides };
    }
    if (!best) return { kind: 'none', why: 'nopair', left: left, base: base };
    var saving = base.total - best.total;
    if (saving * 100 < SPLIT.minPercent * base.total || saving < SPLIT.minSaving) return { kind: 'none', why: 'small', left: left, base: base, saving: Math.max(saving, 0) };
    return { kind: 'split', shops: best.shops, total: best.total, base: base, saving: saving, percent: Math.round(saving * 1000 / base.total) / 10, sides: best.sides, left: left, items: plan.length };
  }

  function splitBaseNote(plan) {
    var n = plan.base && plan.base.oos;
    return n ? ' ' + (n === 1 ? '1 item is' : n + ' items are') + ' shown out of stock at ' + NAME[plan.base.shop] + ' today and counted at ' + (n === 1 ? 'its' : 'their') + ' shelf ' + (n === 1 ? 'price' : 'prices') + '.' : '';
  }

  // How many items are priced at all, some or one of the shops today.
  function coverage(list, prices) {
    var out = {}, rd = shortDate(prices.readTo);
    for (var k = Math.max(4, SHOPS.length); k > 0; k--) out[k] = 0;
    list.items.forEach(function (it) { var n = SHOPS.filter(function (s) { var ci = cellInfo(it, s, prices, {}, rd); return ci.state === 'priced' && ci.counts; }).length; if (n) out[n]++; });
    return out;
  }


  // ---- the shopping flow (Stage 3): search, aisles, product rows.
  // Search text is compared in a plain form: lower case.
  function norm(s) { return String(s === undefined || s === null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim(); }
  function words(s) { var n = norm(s); return n ? n.split(' ') : []; }
  // One entry per item, in list order: the words of the item name.
  function buildIndex(list) {
    var G = {}; list.groups.forEach(function (g) { G[g.id] = g.name; });
    return list.items.map(function (it) {
      var shop = [];
      SHOPS.forEach(function (s) { var c = it.cells[s]; if (c) shop = shop.concat(words(c.name)); });
      return { n: it.n, name: words(it.name), shop: shop, group: words(G[it.g]) };
    });
  }
  // A word of the search scores 4 for a whole word of the item name.
  function tokenScore(ix, t, useGroup) {
    var forms = [t], best = 0;
    if (t.length > 3 && t.charAt(t.length - 1) === 's') forms.push(t.slice(0, -1));
    forms.forEach(function (f) {
      ix.name.forEach(function (w) { if (w === f) best = Math.max(best, 4); else if (w.indexOf(f) === 0) best = Math.max(best, 3); });
      ix.shop.forEach(function (w) { if (w === f) best = Math.max(best, 2); else if (w.indexOf(f) === 0) best = Math.max(best, 1.5); });
      if (useGroup) ix.group.forEach(function (w) { if (w.indexOf(f) === 0) best = Math.max(best, 1); });
    });
    return best;
  }
  // The items that match every word of the query, best match first.
  function search(list, index, query) {
    var q = norm(query), toks = q ? q.split(' ') : [];
    if (!toks.length) return [];
    function pass(useGroup) {
      var out = [];
      list.items.forEach(function (it, i) {
        var score = 0;
        for (var k = 0; k < toks.length; k++) { var t = tokenScore(index[i], toks[k], useGroup); if (!t) return; score += t; }
        out.push({ item: it, score: score });
      });
      return out;
    }
    var found = pass(false);
    if (!found.length) found = pass(true);          // an aisle name counts only when nothing matches by item or product name.
    return found.sort(function (a, b) { return b.score - a.score || a.item.n - b.item.n; }).map(function (x) { return x.item; });
  }
  // The aisles with at least one item, in the list's order, with their item counts.
  function aisles(list) {
    return list.groups.map(function (g) { return { id: g.id, name: g.name, count: list.items.filter(function (it) { return it.g === g.id; }).length }; }).filter(function (a) { return a.count > 0; });
  }
  // One item across the shops: each cell, the shops with a counted price.
  function itemView(item, prices, opts, nowMs) {
    var rd = shortDate(prices.readTo), cells = {}, priced = [], low = null;
    SHOPS.forEach(function (s) {
      var ci = cellInfo(item, s, prices, opts, rd); cells[s] = ci;
      if (ci.state === 'priced' && ci.counts) { priced.push(s); if (low === null || ci.price < low.price) low = { price: ci.price, shops: [s] }; else if (ci.price === low.price) low.shops.push(s); }
    });
    var stale = priced.some(function (s) { return shopStale(prices, s, nowMs); });       // as the totals do: no "lowest" while any shop that prices the item has prices over two days old
    return { item: item, cells: cells, priced: priced, low: low && priced.length > 1 && !stale ? low : null, only: priced.length === 1, stale: stale };
  }
  // Short flags for one cell (the long notes stay in cellInfo).
  function cellFlags(ci, item, shop, prices) {
    var out = [], c = (prices.cells[item.n] || {})[shop] || {}, pin = item.cells[shop];
    if (ci.state !== 'priced') return out;
    if (pin && pin.q === 'd') out.push(ci.counts ? 'size differs' : 'size differs: not counted');
    if (pin && pin.q === 'v') out.push(ci.counts ? 'value range' : 'value range: not counted');
    if (c.f) out.push(c.m && MEMBER_LABEL[shop] ? 'offer: may need ' + MEMBER_LABEL[shop] : 'offer listed');
    if (c.o === 2) out.push('shown out of stock');
    return out;
  }
  // The basket as lines, by aisle then item number.
  function lines(list, prices, picks, opts, nowMs) {
    var order = {}, sub = {}; list.groups.forEach(function (g, i) { order[g.id] = i; (g.subs || []).forEach(function (x, j) { sub[g.id + '/' + x.id] = j; }); });
    return indexPicks(list, picks).sort(function (a, b) { return (order[a.item.g] - order[b.item.g]) || ((sub[a.item.g + '/' + a.item.s] || 0) - (sub[b.item.g + '/' + b.item.s] || 0)) || a.item.n - b.item.n; })
      .map(function (x) { var v = itemView(x.item, prices, opts, nowMs); return { item: x.item, qty: x.qty, cells: v.cells, priced: v.priced, low: v.low, only: v.only }; });
  }
  // ---- Stage 3.1: shop first. "all" = compare every shop shown.
  var ALL = 'all';
  var FLAGS = { lastWeekShelf: true };             // the last-week shelf: data-driven (it shows only where the prices file carries last week's price, 5 to 9 days back, for a fresh read); set false to switch it off
  // Offer badge: an offer cell that also has a member price never reads as a plain offer.
  var MEMBER_LABEL = { tesco: 'Clubcard', sainsburys: 'Nectar' };
  function offerBadge(shop, c) { if (!c || c.f !== 1) return ''; return c.m && MEMBER_LABEL[shop] ? 'Offer: may need ' + MEMBER_LABEL[shop] : 'On offer'; }
  function isChoice(v) { return v === ALL || SHOPS.indexOf(v) >= 0; }
  function offerItems(list, prices, shop) {
    return list.items.filter(function (it) { var c = (prices.cells[it.n] || {})[shop]; return !!it.cells[shop] && !!c && c.s === undefined && c.f === 1; });
  }
  function offerShops(item, prices) { return SHOPS.filter(function (s) { var c = (prices.cells[item.n] || {})[s]; return !!item.cells[s] && !!c && c.s === undefined && c.f === 1; }); }
  function offerAny(list, prices) { return list.items.filter(function (it) { return offerShops(it, prices).length > 0; }); }
  function offerCounts(list, prices) { var o = { any: offerAny(list, prices).length }; SHOPS.forEach(function (s) { o[s] = offerItems(list, prices, s).length; }); return o; }
  function offerMemberCount(list, prices, shop) { return offerItems(list, prices, shop).filter(function (it) { return !!(prices.cells[it.n][shop].m); }).length; }
  // Price history of one cell: the regular price on each earlier day the file remembers.
  // Returns null unless the cell is priced today and at least one earlier day has a price.
  function priceHistory(item, shop, prices) {
    var c = (prices.cells[item.n] || {})[shop], hd = prices.hd;
    if (!item.cells[shop] || !c || c.s !== undefined || !(c.p > 0) || !Array.isArray(hd) || !Array.isArray(c.h) || c.h.length !== hd.length) return null;
    var today = String(shopTime(prices, shop)).slice(0, 10), pts = [], read = 0, lo = 0, hi = 0, i;
    if (!(today > hd[0])) return null;
    for (i = hd.length - 1; i >= 0; i--) {
      var v = c.h[i] > 0 ? c.h[i] : 0; pts.push({ d: hd[i], p: v });
      if (v) { read++; if (!lo || v < lo) lo = v; if (v > hi) hi = v; }
    }
    if (!read) return null;
    pts.push({ d: today, p: c.p });
    return { pts: pts, read: read, lo: lo, hi: hi, flat: lo === hi, same: lo === hi && lo === c.p, today: c.p };   // lo and hi come from the earlier days only
  }
  function historyText(h) {
    var n = h.read, days = n === 1 ? '1 earlier day' : n + ' earlier days';
    return h.same ? 'Regular price: ' + fmt(h.today) + ' today, the same on the ' + days + ' we read it.'
         : h.flat ? 'Regular price: ' + fmt(h.today) + ' today; ' + fmt(h.lo) + ' on the ' + days + ' we read it.'
         : 'Regular price: ' + fmt(h.today) + ' today; on the ' + days + ' we read it, between ' + fmt(h.lo) + ' and ' + fmt(h.hi) + '.';
  }
  // Last-week shelf: flag on, a last-week price above today's, a fresh read, a last-week date 5 to 9 days back.
  function lastWeekItems(list, prices, shop, flags, nowMs) {
    if (!flags || !flags.lastWeekShelf || !prices.lastWeek || !prices.lastWeek[shop] || shopStale(prices, shop, nowMs)) return [];
    var days = (Date.parse(shopTime(prices, shop)) - Date.parse(prices.lastWeek[shop])) / 86400000;
    if (!(days >= 5 && days <= 9)) return [];
    return list.items.filter(function (it) { var c = (prices.cells[it.n] || {})[shop]; return !!it.cells[shop] && !!c && c.s === undefined && c.l > 0 && c.p < c.l; });
  }
  // The two days a last-week row compares, as 'D Month'.
  function lastWeekDates(prices, shop) {
    var a = prices && prices.lastWeek && prices.lastWeek[shop], b = prices && prices.asOf && prices.asOf[shop];
    if (typeof a !== 'string' || typeof b !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(a) || !/^\d{4}-\d{2}-\d{2}/.test(b)) return null;
    var da = new Date(a.slice(0, 10) + 'T00:00:00Z'), db = new Date(b.slice(0, 10) + 'T00:00:00Z');
    if (isNaN(da) || isNaN(db) || !(db > da)) return null;
    return { last: da.getUTCDate() + ' ' + MONTHS[da.getUTCMonth()], today: db.getUTCDate() + ' ' + MONTHS[db.getUTCMonth()] };
  }
  // One shelf row: 'D Month £x; D Month £y.' (the earlier day first).
  function lastWeekRow(prices, shop, cell) {
    var d = lastWeekDates(prices, shop);
    return d ? d.last + ' ' + fmt(cell.l) + '; ' + d.today + ' ' + fmt(cell.p) + '.' : null;
  }
  // The basket's quiet comparison: the chosen shop, then each other shop's total. No shop is ranked.
  function quietTotals(r, mine, nowMs, prices) {
    var m = r.per[mine], n = r.chosen.length;
    var head = m.priced ? 'This list: ' + fmt(m.total) + ' at ' + NAME[mine] + (m.complete ? '' : ', for the ' + m.priced + ' of your ' + n + ' items it prices') : 'This list at ' + NAME[mine] + ': not priced (' + NAME[mine] + ' prices none of these items).';
    var others = SHOPS.filter(function (s) { return s !== mine; }).map(function (s) {
      var p = r.per[s], stale = shopStale(prices, s, nowMs), t;
      if (!p.priced) t = NAME[s] + ' prices none of these items.';
      else if (p.complete && m.complete) t = NAME[s] + ' would be ' + fmt(p.total) + '.';
      else if (p.complete) t = NAME[s] + ': ' + fmt(p.total) + ' for all ' + itemsWord(n) + '.';
      else t = NAME[s] + ': ' + fmt(p.total) + ' for those ' + p.priced + ' of ' + n + ' items only.';
      return { shop: s, text: t + (stale && p.priced ? ' Prices may be out of date.' : '') };
    });
    return { head: head, others: others };
  }
  // What a person has and has not checked, from the list file itself.
  function checkedNote(list) {
    var n = list.items.length, k = Number.isInteger(list.checkedItems) && list.checkedItems < n ? list.checkedItems : n;
    if (k >= n) return 'A person checked every match.';
    var d = new Date(list.checkedOn);
    var five = SHOPS.indexOf('morrisons') >= 0;                  // its matches were made later, and no person has checked them
    return 'A person checked the original ' + k + ' matches ' + (five ? 'at ' + joinNames(SHOPS.filter(function (s) { return s !== 'morrisons'; }).map(function (s) { return NAME[s]; })) + ' ' : '') + 'on ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + '. The other ' + (n - k) + ' were matched by a script' + (list.sampleCheckedOn ? ', and a sample of them was checked by a person.' : '; a person has not yet checked them line by line.') +
      (five ? ' We added Morrisons later: software matched its products, and a person has not checked them line by line.' : '');
  }
  function units(picks) { return Object.keys(picks).reduce(function (t, n) { return t + (picks[n] > 0 ? picks[n] : 0); }, 0); }
  // The list for one chosen shop: each line, its price and link.
  function handoff(list, prices, picks, opts, shop) {
    var rows = lines(list, prices, picks, opts).map(function (l) {
      var pin = l.item.cells[shop] || null, ci = l.cells[shop], counted = ci.state === 'priced' && ci.counts;
      return { item: l.item, qty: l.qty, pin: pin, ci: ci, counted: counted, href: pin ? shopUrl(shop, pin.url) : '', lineTotal: counted ? ci.price * l.qty : 0 };
    });
    var got = rows.filter(function (r) { return r.counted; });
    return { shop: shop, rows: rows, total: got.reduce(function (t, r) { return t + r.lineTotal; }, 0), priced: got.length, of: rows.length, complete: rows.length > 0 && got.length === rows.length };
  }
  function subLabel(list, item) { var g = list.groups.filter(function (x) { return x.id === item.g; })[0], x = g && (g.subs || []).filter(function (y) { return y.id === item.s; })[0]; return x ? x.name : ''; }
  // The split as plain text: one section per shop in aisle order.
  function toSplitText(list, prices, picks, opts, plan) {
    var G = {}; list.groups.forEach(function (g) { G[g.id] = g.name; });
    var out = ['Split shopping list, from Basket check, ' + dateText(prices.readTo), notice(prices, opts), ''];
    plan.shops.forEach(function (s) {
      var rows = plan.sides[s], sub = rows.reduce(function (t, x) { return t + x.p[s] * x.qty; }, 0), last = null;
      out.push(NAME[s].toUpperCase() + ': ' + itemsWord(rows.length) + ', ' + fmt(sub));
      rows.forEach(function (x) {
        if (x.item.g !== last) { out.push('  ' + G[x.item.g]); last = x.item.g; }
        var pin = x.item.cells[s], href = pin ? shopUrl(s, pin.url) : '';
        out.push('    [ ] ' + x.qty + ' x ' + x.item.name + ': ' + (pin ? pin.name + (pin.pack ? ', ' + pin.pack : '') + ', ' : '') + fmt(x.p[s]) + ' each' + (x.m && x.m[s] ? ' (' + SCHEME[s] + ')' : ''));
        if (href) out.push('        ' + href);
      });
      out.push('');
    });
    out.push('Together ' + fmt(plan.total) + ', ' + fmt(plan.saving) + ' less than ' + NAME[plan.base.shop] + ' for all ' + itemsWord(plan.items) + ' (' + fmt(plan.base.total) + ').' + splitBaseNote(plan) + ' Delivery, minimum spend and store choice are not included, and a split means two trips or two orders.');
    return out.join('\n') + '\n';
  }
  // Plain text of the list for one shop, to paste or print.
  function toShopText(list, prices, picks, opts, shop) {
    var h = handoff(list, prices, picks, opts, shop), G = {}; list.groups.forEach(function (g) { G[g.id] = g.name; });
    var out = ['Shopping list for ' + NAME[shop] + ', from Basket check, ' + dateText(prices.readTo), notice(prices, opts), ''], last = null, lastSub = null;
    h.rows.forEach(function (r) {
      if (r.item.g !== last) { out.push(G[r.item.g].toUpperCase()); last = r.item.g; lastSub = null; }
      var sn = subLabel(list, r.item); if (sn && sn !== lastSub) { out.push('  ' + sn); lastSub = sn; }
      out.push('  [ ] ' + r.qty + ' x ' + r.item.name);
      if (r.counted) out.push('     ' + r.pin.name + (r.pin.pack ? ', ' + r.pin.pack : '') + ': ' + fmt(r.ci.price) + ' each');
      else out.push('     ' + (r.pin ? r.pin.name + ': ' : '') + (r.ci.state === 'priced' ? 'not counted in the total (' + r.ci.note.join(' ') + ')' : r.ci.text));
      if (r.href) out.push('     ' + r.href);
    });
    out.push('', 'Total at ' + NAME[shop] + ' (' + basisText(opts) + '): ' + (h.priced ? fmt(h.total) + ', ' + h.priced + ' of ' + itemsWord(h.of) + ' priced' : 'not priced (0 of ' + itemsWord(h.of) + ' priced)'));
    return out.join('\n') + '\n';
  }

  // ---- a text for the visitor's own shopping assistant. One line for each pair that was tried: the shop, the assistant, its maker and the day.
  // A shop without a line gets no button, and the page names no assistant that was not tried at that shop. A new pair is a new line here and nothing else.
  var ASSISTANTS = [{ shop: 'sainsburys', by: 'Meta\'s Muse', maker: 'Meta', on: '1 January 2027', name: 'Muse', open: 'https://muse.ai/chat' }], ASSISTANT_MANY = 60;
  function assistantsAt(shop) { return SHOPS.indexOf(shop) < 0 ? [] : ASSISTANTS.filter(function (a) { return a.shop === shop; }); }
  // The two sentences that name them.
  function assistantWords(shop) {
    var at = assistantsAt(shop), firms = [NAME[shop]]; at.forEach(function (a) { if (firms.indexOf(a.maker) < 0) firms.push(a.maker); });
    return { open: 'Open your assistant (tested with ' + joinNames(at.map(function (a) { return a.by + ' on ' + a.on; })) + ').', none: 'We have no link with ' + firms.slice(0, -1).join(', ') + ' or ' + firms[firms.length - 1] + '.' };
  }
  var oneLine = function (s) { return String(s).replace(/[\s\u0085\u2028\u2029]+/g, ' ').trim(); };      // a line break in a name would look like another product
  function assistantText(shop, rows, left) {
    var n = rows.length, out = ['Please put ' + (n === 1 ? 'this 1 product' : 'these ' + n + ' products') + ' into my ' + NAME[shop] + (/s$/.test(NAME[shop]) ? '' : '\'s') + ' basket. Use exactly these products and amounts. Do not swap a product without asking me. Tell me what is missing. Do not book a slot and do not check out.'];
    rows.forEach(function (r, i) { out.push((i + 1) + '. ' + r.qty + ' x ' + oneLine(r.name) + ': ' + r.href); });
    if (left.length) out.push('Not in this list, because we found no match: ' + left.map(oneLine).join('; ') + '.');
    return out.join('\n') + '\n';
  }
  // The basket as that text. In go the products matched at the shop; an item without a product there, one whose match is held, one in another size that is not counted
  // are named at the end, so that the assistant does not look for them. null = this shop has no tested assistant, or nothing to put in.
  // Lines of a pasted text that are not on our list stay out: somebody else may have written them, and an assistant could take them for instructions.
  function toAssistant(list, prices, picks, opts, shop) {
    if (!assistantsAt(shop).length) return null;
    var rows = [], left = [];
    handoff(list, prices, picks, opts, shop).rows.forEach(function (r) { if (r.href && r.ci.short !== 'Match being checked' && (r.ci.state !== 'priced' || r.ci.counts)) rows.push({ qty: r.qty, name: r.pin.name, href: r.href }); else left.push(r.item.name); });
    return rows.length ? { text: assistantText(shop, rows, left), count: rows.length, left: left.length, many: rows.length > ASSISTANT_MANY } : null;
  }

  // Share link: #v1. then 3 characters per item.
  // #v2. is the same with one extra character after the dot.
  // v1 links still decode. A v2 shop that is no longer shown decodes as none.
  var b36 = function (n, w) { var s = n.toString(36); while (s.length < w) s = '0' + s; return s; };
  function encodeShare(picks, opts) {
    var shop = opts.shop ? SHARE_ORDER.indexOf(opts.shop) : -1;
    var s = opts.shop !== undefined && opts.shop !== null ? '#v2.' + (shop >= 0 ? shop : 'x') : '#v1.';
    Object.keys(picks).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) { var q = Math.min(MAX_QTY, picks[n]); if (q > 0) s += b36(n, 2) + b36(q, 1); });
    return s + '~' + ((opts.schemes && opts.schemes.tesco) ? 1 : 0) + ((opts.schemes && opts.schemes.sainsburys) ? 1 : 0) + (opts.includeDiff ? 1 : 0);
  }
  function decodeShare(hash, list) {
    var m = /^#v1\.([0-9a-z]*)~([01]{3})$/.exec(hash || ''), shop = null;
    if (!m) {
      var m2 = /^#v2\.([0-9x])([0-9a-z]*)~([01]{3})$/.exec(hash || '');
      if (!m2 || +m2[1] >= SHARE_ORDER.length) return null;
      m = [m2[0], m2[2], m2[3]];
      if (m2[1] !== 'x' && SHOPS.indexOf(SHARE_ORDER[+m2[1]]) >= 0) shop = SHARE_ORDER[+m2[1]];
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

  // CSV of the visitor's own list only: row 1 a notice, row 2 the column names; formula-like cells are neutralised.
  function csvCell(v) { var s = String(v === undefined || v === null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function notCompared() { return NOT_COMPARED.concat(ALL_SHOPS.filter(function (s) { return SHOPS.indexOf(s) < 0; }).map(function (s) { return NAME[s]; })).sort(); }
  function notice(prices, opts) {
    var out = notCompared();
    return 'Prices read by our software, without signing in, ' + dateText(prices.readTo) + ' ' + timeWindow(prices.readFrom, prices.readTo) + '. Basis: ' + basisText(opts) +
      '. Method: https://data.yappman.com/basket/prices/#how-this-works . ' + joinNames(SHOPS.map(function (s) { return NAME[s]; })) + ' are named only to say where each price was read. ' +
      (out.length ? joinNames(out) + (out.length > 1 ? ' are named only to say they are not included. ' : ' is named only to say it is not included. ') : '') + 'We are not affiliated with, endorsed by or supplied by any of them, and we do not have their permission. Questions or corrections: info@yappman.com. Not shopping advice.';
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
    SHOPS.forEach(function (s) { rows.push(['Total at ' + NAME[s], '', '', NAME[s], '', '', '', (r.per[s].total / 100).toFixed(2), '', '', r.per[s].priced + ' of ' + itemsWord(r.per[s].of) + ' priced', '']); });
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
    SHOPS.forEach(function (s) { out.push('  ' + NAME[s] + ': ' + (r.per[s].priced ? fmt(r.per[s].total) + ', ' + r.per[s].priced + ' of ' + itemsWord(r.per[s].of) + ' priced' : 'not priced (0 of ' + itemsWord(r.per[s].of) + ' priced)')); });
    return out.join('\n') + '\n';
  }

  // ---- the shop front: brand names, filters, sorting, similar items, starter lists. They choose and order what is shown; no price, total or rule above depends on them.
  // 39 "same product" items have a general name ("Whole milk, 2 litres") although every shop's match is one brand: the brand is the first word of the product's own name.
  var BRAND2 = { "Ben's": "Ben's Original", Filippo: 'Filippo Berio' };
  function brandOf(item) {
    var s = item.kind === 's' ? ['tesco', 'sainsburys'].filter(function (x) { return SHOPS.indexOf(x) >= 0 && item.cells[x]; })[0] : null, w = s ? String(item.cells[s].name).split(' ')[0] : '';
    if (!/^[A-Z]/.test(w) || words(item.name).join('').indexOf(words(w).join('')) >= 0) return '';
    return BRAND2[w] || w;
  }
  // 'Whole milk, 2 litres' as name and size; a name without a size stays whole.
  function nameParts(name) { var m = /^(.+), ((?:about |pack |tin |jar |bag |single$|one$|each|\d)[^,]*(?:, .*)?)$/.exec(name); return m ? [m[1], m[2]] : [name, '']; }
  // One test per filter. With one shop chosen the offer and last-week filters look at that shop only.
  function keepers(list, prices, opts, nowMs) {
    var at = SHOPS.indexOf(opts.shop) >= 0 ? [opts.shop] : SHOPS, low = {}, day = Date.parse(String(prices.readTo).slice(0, 10));
    at.forEach(function (s) { lastWeekItems(list, prices, s, FLAGS, nowMs).forEach(function (it) { low[it.n] = true; }); });
    return {
      offer: function (it) { return offerShops(it, prices).some(function (s) { return at.indexOf(s) >= 0; }); },
      lower: function (it) { return !!low[it.n]; },
      own: function (it) { return it.kind === 'o'; },
      brand: function (it) { return it.kind === 's'; },
      every: function (it) { return itemView(it, prices, opts, nowMs).priced.length === SHOPS.length; },
      fresh: function (it) { return !!it.a && day - Date.parse(it.a) <= 14 * 864e5; }
    };
  }
  // The counted prices an item is ordered by: the chosen shop's, else every shop's.
  function countedCells(it, prices, opts, nowMs) { var v = itemView(it, prices, opts, nowMs); return v.priced.filter(function (s) { return SHOPS.indexOf(opts.shop) < 0 || s === opts.shop; }).map(function (s) { return { price: v.cells[s].price, sz: it.cells[s].sz, su: it.cells[s].su }; }); }
  function sortItems(items, how, prices, opts, nowMs) {
    if (!how) return items.slice();
    var U = ['g', 'ml', 'ea'], rows = items.map(function (it, i) {
      var k = [0, 0], c = how === 'name' ? [] : countedCells(it, prices, opts, nowMs);
      if (how === 'price') k = c.length ? [0, Math.min.apply(null, c.map(function (x) { return x.price; }))] : [1, 0];
      if (how === 'unit') { c = c.filter(function (x) { return x.sz && U.indexOf(x.su) >= 0; }); k = c.length ? [U.indexOf(c[0].su), Math.min.apply(null, c.filter(function (x) { return x.su === c[0].su; }).map(function (x) { return x.price / x.sz; }))] : [9, 0]; }
      return { it: it, i: i, k: k };
    });
    rows.sort(function (a, b) { return how === 'name' ? (norm(a.it.name) < norm(b.it.name) ? -1 : norm(a.it.name) > norm(b.it.name) ? 1 : 0) : a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i; });
    return rows.map(function (x) { return x.it; });
  }
  // The unit prices of one item across the shops as one short text: '£1.10 to £1.32 per litre'. Empty when the shops' sizes are not given in the same unit.
  function unitRange(v) {
    var p = v.priced.map(function (s) { return v.cells[s].unit; }), u = {}, n = [];
    p.forEach(function (t) { var m = /^£([\d.]+) (.+)$/.exec(t || ''); if (m) { u[m[2]] = true; n.push(+m[1]); } });
    if (!n.length || n.length !== p.length || Object.keys(u).length !== 1) return '';
    var lo = Math.min.apply(null, n), hi = Math.max.apply(null, n);
    return '£' + lo.toFixed(2) + (hi > lo ? ' to £' + hi.toFixed(2) : '') + ' ' + Object.keys(u)[0];
  }
  // Items from the same part of the list that share a word of the name and are priced where this one is not. shop = the chosen shop, or null for "at more shops than this one".
  var PLAIN = ['g', 'kg', 'ml', 'l', 'litre', 'litres', 'pack', 'of', 'and', 'about', 'in', 'with', 'tin', 'x', 'the', 'original', 'large', 'medium', 'small'];
  function similar(list, prices, opts, item, shop, nowMs) {
    var key = function (it) { return words(it.name).filter(function (w) { return !/\d/.test(w) && PLAIN.indexOf(w) < 0; }).map(function (w) { return w.replace(/s$/, ''); }); };
    var mine = key(item), have = itemView(item, prices, opts, nowMs).priced.length;
    return list.items.map(function (it) {
      if (it.n === item.n || it.g !== item.g || it.s !== item.s) return null;
      var hit = key(it).filter(function (w) { return mine.indexOf(w) >= 0; }).length; if (!hit) return null;
      var v = itemView(it, prices, opts, nowMs);
      return (shop ? v.priced.indexOf(shop) >= 0 : v.priced.length > have) ? { item: it, hit: hit, n: v.priced.length } : null;
    }).filter(Boolean).sort(function (a, b) { return b.hit - a.hit || b.n - a.n || a.item.n - b.item.n; }).map(function (x) { return x.item; });
  }
  // Why a shop's total leaves an item out: '' = the shop has no matching product, null = the item counts.
  function lackWhy(ci) { return ci.state === 'priced' ? (ci.counts ? null : ci.label === 'v' ? 'Value range, not counted' : 'Another size, not counted') : ci.short === 'No matching product' ? '' : ci.short; }
  // One card for each shop: its total, how many of the items it covers, and every item it leaves out with the reason and whether our list has a similar item that this shop prices.
  function shopCards(list, prices, picks, opts, nowMs) {
    var r = compute(list, prices, picks, opts, nowMs), ls = lines(list, prices, picks, opts, nowMs), anyOld = SHOPS.some(function (s) { return shopStale(prices, s, nowMs); });
    return SHOPS.map(function (s) {
      var p = r.per[s];
      return { shop: s, total: p.total, priced: p.priced, of: p.of, complete: p.complete, low: !r.stale && !anyOld && r.mark.kind === 'lowest' && r.mark.shops.indexOf(s) >= 0, old: p.priced > 0 && shopStale(prices, s, nowMs),
        out: ls.filter(function (l) { return lackWhy(l.cells[s]) === null && (prices.cells[l.item.n] || {})[s].o === 2; }).length,
        missing: ls.filter(function (l) { return lackWhy(l.cells[s]) !== null; }).map(function (l) { return { item: l.item, qty: l.qty, why: lackWhy(l.cells[s]), similar: similar(list, prices, opts, l.item, s, nowMs).length > 0 }; }) };
    });
  }
  // What the search box offers while typing: parts of the list whose name has the word, then items.
  function suggest(list, index, query, max) {
    var toks = words(query), parts = [], hit = function (name) { var w = words(name); return toks.length > 0 && toks.every(function (t) { return w.some(function (x) { return x.indexOf(t) === 0; }); }); };
    list.groups.forEach(function (g) {
      var n = function (s) { return list.items.filter(function (it) { return it.g === g.id && (!s || it.s === s); }).length; };
      if (hit(g.name) && n()) parts.push({ g: g.id, s: null, name: g.name, count: n() });
      (g.subs || []).forEach(function (x) { if (hit(x.name) && n(x.id)) parts.push({ g: g.id, s: x.id, name: x.name, count: n(x.id) }); });
    });
    parts = parts.slice(0, 2);
    return { parts: parts, items: search(list, index, query).slice(0, max - parts.length) };
  }
  // Starter lists: our own items, chosen by kind, never by how much they cost. An item that a shop shown has no product for is left out, so a shop that joins or leaves needs
  // no change here.
  var STARTERS = [
    { name: 'Weekly basics', ids: ['milk-semi-1130ml', 'bread-white-800g', 'eggs-free-range-12', 'cheddar-mature-400g', 'chicken-breast-diced-400g', 'spaghetti-500g', 'baked-beans-400g', 'peas-frozen-900g', 'easy-peelers-600g', 'orange-juice-1l', 'digestive-biscuits-400g'] },
    { name: 'Breakfast', ids: ['milk-semi-1130ml', 'bread-white-800g', 'eggs-free-range-12', 'blueberries-150g', 'jam-strawberry-454g', 'peanut-butter-340g', 'orange-juice-1l'] },
    { name: 'Packed lunch', ids: ['tortilla-wraps-8', 'cheese-cheddar-medium-400g', 'lettuce-iceberg-1', 'black-seedless-grapes-500g', 'crackers-cream-300g', 'apple-juice-1l'] },
    { name: 'Freezer and cupboard', ids: ['peas-frozen-900g', 'oven-chips-1.5kg', 'sweetcorn-frozen-1000g', 'macaroni-500g', 'bolognese-sauce-500g', 'baked-beans-400g', 'veg-mixed-frozen-1000g', 'soup-vegetable-400g'] }
  ];
  function starterItems(list, st) { var by = {}; list.items.forEach(function (it) { by[it.id] = it; }); return st.ids.map(function (id) { return by[id]; }).filter(function (it) { return !!it && SHOPS.every(function (s) { return !!it.cells[s]; }); }); }

  // ---- My lists: several named lists, kept in the visitor's own browser. Everything read back (from the browser, a file or a link) is checked piece by piece here.
  // They stand under a key of their own, so an older copy of this page reads and writes its one list exactly as before and never touches them.
  var LISTS = { key: 'yd-basket-lists-v1', max: 20, name: 40, file: 1000000 };
  function cleanName(s) {
    var t = (typeof s === 'string' ? s : '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/[\ud800-\udfff]/gu, '').replace(/\s+/g, ' ').trim();
    return Array.from(t).slice(0, LISTS.name).join('').trim();
  }
  function sameName(a, b) { return cleanName(a).toLowerCase() === cleanName(b).toLowerCase(); }
  // 'Weekly shop', then 'Weekly shop (2)', '(3)' ...
  function freeName(lists, name) {
    var base = cleanName(name) || 'My list', t = base, i = 2, used = function (x) { return lists.some(function (l) { return sameName(l.name, x); }); };
    while (used(t)) { var end = ' (' + i++ + ')'; t = Array.from(base).slice(0, LISTS.name - end.length).join('').trim() + end; }
    return t;
  }
  // The prices of one day for the items of a list: { at, basis: [Clubcard, Nectar, other sizes], p: { item: { shop: [pence, product, size, unit, member price used, offer listed] } } }.
  // Only prices that count that day, and none of a shop whose prices were more than two days old.
  function snapshot(list, prices, ns, opts, nowMs) {
    var by = {}, p = {}, sc = opts.schemes || {}; list.items.forEach(function (it) { by[it.n] = it; });
    ns.forEach(function (n) {
      var it = by[n], c = {}; if (!it) return;
      SHOPS.forEach(function (s) { var ci = cellInfo(it, s, prices, opts, ''), pin = it.cells[s]; if (ci.state === 'priced' && ci.counts && !shopStale(prices, s, nowMs)) c[s] = [ci.price, String(pin.id), pin.sz || 0, pin.su || '', sc[s] && ci.member && ci.price === ci.member ? 1 : 0, prices.cells[n][s].f === 1 ? 1 : 0]; });
      p[n] = c;
    });
    return { at: prices.readTo, basis: [sc.tesco ? 1 : 0, sc.sainsburys ? 1 : 0, opts.includeDiff ? 1 : 0], p: p };
  }
  function basisOpts(b) { return { shop: null, schemes: { tesco: b[0] === 1, sainsburys: b[1] === 1 }, includeDiff: b[2] === 1 }; }
  var isInt = function (x, lo, hi) { return typeof x === 'number' && Math.floor(x) === x && x >= lo && x <= hi; }, isDay = function (x) { return typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(x) && !isNaN(Date.parse(x)); };
  function cleanSnap(x) {
    if (!x || typeof x !== 'object' || !isDay(x.at) || !Array.isArray(x.basis) || x.basis.length !== 3 || !x.basis.every(function (b) { return b === 0 || b === 1; }) || !x.p || typeof x.p !== 'object') return null;
    var p = {};
    Object.keys(x.p).forEach(function (n) {
      if (!/^\d{1,4}$/.test(n) || !x.p[n] || typeof x.p[n] !== 'object') return; p[n] = {};
      SHOPS.forEach(function (s) { var c = Object.prototype.hasOwnProperty.call(x.p[n], s) ? x.p[n][s] : null; if (Array.isArray(c) && isInt(c[0], 1, 1e6) && typeof c[1] === 'string' && c[1].length <= 40 && typeof c[2] === 'number' && isFinite(c[2]) && /^[a-z]{0,3}$/.test(c[3])) p[n][s] = [c[0], c[1], c[2], c[3], c[4] === 1 ? 1 : 0, c[5] === 1 ? 1 : 0]; });
    });
    return { at: x.at, basis: x.basis.slice(), p: p };
  }
  function cleanKept(x) {
    if (!x || typeof x !== 'object' || !Array.isArray(x.items) || !cleanName(x.name)) return null;
    var seen = {}, id = function (v) { return typeof v === 'string' && /^[a-z][a-z-]{0,40}$/.test(v) ? v : ''; };
    var items = x.items.slice(0, 1296).filter(function (i) { return i && isInt(i.n, 0, 1295) && isInt(i.q, 1, MAX_QTY) && !seen[i.n] && (seen[i.n] = true); }).map(function (i) { return { n: i.n, q: i.q, name: typeof i.name === 'string' ? i.name.slice(0, 120) : '', g: id(i.g), s: id(i.s) }; });
    return items.length ? { id: typeof x.id === 'string' && /^[a-z0-9]{1,24}$/.test(x.id) ? x.id : '', name: cleanName(x.name), items: items, last: cleanSnap(x.last), prev: cleanSnap(x.prev) } : null;
  }
  // The text under the key, or of a file. bad = there is something there that this page can not read: it is never written over.
  function readKept(text) {
    var out = { v: 1, open: null, lists: [] }, x;
    if (text === null || text === undefined || text === '') return out;
    try { x = JSON.parse(text); } catch (e) { return Object.assign(out, { bad: true }); }
    if (!x || x.v !== 1 || !Array.isArray(x.lists)) return Object.assign(out, { bad: true });
    x.lists.forEach(function (l, i) { var k = cleanKept(l); if (!k || out.lists.length >= LISTS.max) return; if (!k.id || out.lists.some(function (y) { return y.id === k.id; })) k.id = 'r' + i + 'x' + out.lists.length; out.lists.push(k); });
    out.open = out.lists.some(function (l) { return l.id === x.open; }) ? x.open : null;
    return out;
  }
  // The entries of a list from the basket, plus items of the kept list that are gone from ours and that the visitor has not taken off.
  function keptItems(list, picks, gone) {
    return indexPicks(list, picks).sort(function (a, b) { return a.item.n - b.item.n; }).map(function (x) { return { n: x.item.n, q: x.qty, name: x.item.name, g: x.item.g, s: x.item.s || '' }; }).concat(gone || []);
  }
  function addKept(to, from) {
    var out = to.map(function (i) { return Object.assign({}, i); });
    from.forEach(function (i) { var h = out.filter(function (o) { return o.n === i.n; })[0]; if (h) h.q = Math.min(MAX_QTY, h.q + i.q); else out.push(Object.assign({}, i)); });
    return out;
  }
  // The earlier day a list is compared with: the last one, or the one before when the last one is today's read. null = there is no earlier day yet.
  function earlier(kept, prices) { var day = function (x) { return x ? String(x.at).slice(0, 10) : ''; }, today = String(prices.readTo).slice(0, 10); return kept.last && day(kept.last) < today ? kept.last : kept.prev && day(kept.prev) < today ? kept.prev : null; }
  // A list then and now. For each shop the two totals stand on the same items, the same products, the same sizes, the same quantities and the same price basis;
  // every other item is left out of BOTH totals and named with the reason.
  function compareAgain(list, prices, kept, base, nowMs) {
    var by = {}, o = basisOpts(base.basis), out = { at: base.at, basis: base.basis, unloaded: Object.keys(prices.missing || {}).length, of: kept.items.length, gone: [], shops: {}, up: [], down: [], lost: [], other: [] }, now;
    list.items.forEach(function (it) { by[it.n] = it; });
    now = snapshot(list, prices, kept.items.map(function (i) { return i.n; }), o, nowMs).p;
    SHOPS.forEach(function (s) { // unread: no row of that shop today. fresh: today's prices, and none kept from the earlier day: a shop that joined since, or was not read then
      out.shops[s] = { stale: shopStale(prices, s, nowMs), unread: unread(prices, s), fresh: !kept.items.some(function (i) { return (base.p[i.n] || {})[s]; }) && kept.items.some(function (i) { return (now[i.n] || {})[s]; }), then: 0, now: 0, used: 0, left: [] };
    });
    kept.items.forEach(function (i) {
      var it = by[i.n], a = base.p[i.n] || {}, b = now[i.n] || {}, up = [], down = [], lost = [], other = [];
      if (!it) out.gone.push(i);
      SHOPS.forEach(function (s) {
        var S = out.shops[s], x = a[s], y = b[s], why = !it ? 'gone' : prices.missing && prices.missing[it.g] ? 'unloaded' : S.stale ? 'stale' : S.unread ? 'unread' : !x && !y ? 'never' : !x ? 'then' : !y ? 'now' : x[1] !== y[1] || x[2] !== y[2] || x[3] !== y[3] ? 'other' : '';
        if (why) { S.left.push({ item: i, name: it ? it.name : i.name, why: why }); if (why === 'now') lost.push(s); if (why === 'other') other.push({ shop: s, size: x[1] === y[1] }); return; }
        S.then += x[0] * i.q; S.now += y[0] * i.q; S.used++;
        if (y[0] !== x[0]) (y[0] > x[0] ? up : down).push({ shop: s, then: x[0], now: y[0], member: x[4] !== y[4], offer: x[5] !== y[5] });
      });
      if (up.length) out.up.push({ item: it, at: up }); if (down.length) out.down.push({ item: it, at: down });
      if (lost.length) out.lost.push({ item: it, q: i.q, shops: lost }); if (other.length) out.other.push({ item: it, at: other });
    });
    return out;
  }
  // Today has no row of a shop that the last kept day has prices of (Morrisons on a Sunday): that day stays kept, for two days at most, so the next read is compared with it.
  function keepsDay(last, prices) {
    if (!last || Date.parse(String(prices.readTo).slice(0, 10)) - Date.parse(String(last.at).slice(0, 10)) > 2 * 24 * 3600 * 1000) return false;
    return SHOPS.some(function (s) { return unread(prices, s) && Object.keys(last.p).some(function (n) { return !!last.p[n][s]; }); });
  }
  // Two items of the same kind: the same last word of the name proper ('beans' in 'Branston baked beans in tomato sauce') and every key word of the one in the other.
  // 'Baked beans' and 'Branston baked beans' are, 'Baked beans' and 'Red kidney beans' are not. Rather none than a loose one.
  function sameKind(a, b) {
    var key = function (t) { return words(nameParts(t)[0].split(/ (?:in|with|and|for|from|of) /)[0]).filter(function (w) { return !/\d/.test(w) && PLAIN.indexOf(w) < 0; }).map(function (w) { return w.replace(/s$/, ''); }); };
    var x = key(a), y = key(b), all = function (p, q) { return p.every(function (w) { return q.indexOf(w) >= 0; }); };
    return x.length > 0 && y.length > 0 && x[x.length - 1] === y[y.length - 1] && (all(x, y) || all(y, x));
  }
  // Up to three items of the same kind for one that is gone or has no price: the swap rule and sameKind, never put in by itself. A gone item is known by the name and the place we kept.
  function instead(list, prices, opts, item, shop, nowMs) { return similar(list, prices, opts, item.cells ? item : { n: -1, name: item.name, g: item.g, s: item.s || undefined, cells: {} }, shop, nowMs).filter(function (x) { return sameKind(item.name, x.name); }).slice(0, 3); }
  // A link with the list's name: #v3. then the v1 or v2 link's own text, then ~ and the name. v1 and v2 links are made and read as before.
  function encodeNamed(picks, opts, name) { return '#v3.' + encodeShare(picks, opts).slice(1) + '~' + encodeURIComponent(cleanName(name)).replace(/[!'()*~]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); }); }
  function decodeNamed(hash, list) {
    var m = /^#v3\.(v[12]\.[0-9a-z]*~[01]{3})~([A-Za-z0-9%._-]{1,600})$/.exec(hash || ''), r = m ? decodeShare('#' + m[1], list) : null, name = '';
    if (!r) return m ? null : decodeShare(hash, list);
    try { name = cleanName(decodeURIComponent(m[2])); } catch (e) { name = ''; }
    r.name = name; return r;
  }

  // Page-level Umami events (no cookie, no identifier, nothing about the list).
  // script is present (it is not when blocked or when the visitor sends Do Not Track).
  // basket-print-list, basket-download-csv, basket-copy-link.
  var EVENTS = ['basket-item-added', 'basket-shop-switch', 'basket-copy-list', 'basket-print-list', 'basket-download-csv', 'basket-copy-link', 'basket-clear-list',
    'basket-search-used', 'basket-aisle-opened', 'basket-view-trolley', 'basket-view-compare', 'basket-view-handoff', 'basket-item-removed', 'basket-shop-link-opened', 'basket-copy-assistant'];
  function track(win, name, path) {
    if (EVENTS.indexOf(name) < 0 || !win || !win.umami || typeof win.umami.track !== 'function') return false;
    try { win.umami.track(name, { path: path }); return true; } catch (e) { return false; }
  }

  return { ASSISTANTS: ASSISTANTS, assistantsAt: assistantsAt, assistantWords: assistantWords, assistantText: assistantText, toAssistant: toAssistant, lackWhy: lackWhy, shopCards: shopCards, sameKind: sameKind, LISTS: LISTS, cleanName: cleanName, sameName: sameName, freeName: freeName, snapshot: snapshot, basisOf: basisOpts, readKept: readKept, keptItems: keptItems, addKept: addKept, earlier: earlier, keepsDay: keepsDay, compareAgain: compareAgain, instead: instead, encodeNamed: encodeNamed, decodeNamed: decodeNamed,
    FIXED_STORE: FIXED_STORE, fixedNote: fixedNote, brandOf: brandOf, nameParts: nameParts, keepers: keepers, sortItems: sortItems, unitRange: unitRange, similar: similar, suggest: suggest, STARTERS: STARTERS, starterItems: starterItems, offerBadge: offerBadge, ALL: ALL, FLAGS: FLAGS, isChoice: isChoice, offerItems: offerItems, offerShops: offerShops, offerAny: offerAny, offerCounts: offerCounts, offerMemberCount: offerMemberCount, lastWeekItems: lastWeekItems, lastWeekDates: lastWeekDates, lastWeekRow: lastWeekRow, priceHistory: priceHistory, historyText: historyText, quietTotals: quietTotals,
    itemsWord: itemsWord, splitBaseNote: splitBaseNote, SPLIT: SPLIT, splitPlan: splitPlan, toSplitText: toSplitText, subLabel: subLabel, newItems: newItems, isNewItem: isNewItem, track: track, EVENTS: EVENTS, NOT_COMPARED: NOT_COMPARED, notCompared: notCompared, unread: unread, SHARE_ORDER: SHARE_ORDER, SHOPS: SHOPS, ALL_SHOPS: ALL_SHOPS, WORD: WORD, setRemoved: setRemoved, joinNames: joinNames, shopUrl: shopUrl, allWord: allWord, NAME: NAME, SCHEME: SCHEME, MAX_QTY: MAX_QTY, fmt: fmt, dateText: dateText, shortDate: shortDate, timeWindow: timeWindow, unitText: unitText, cellInfo: cellInfo,
    compute: compute, compare: compare, norm: norm, buildIndex: buildIndex, search: search, aisles: aisles, itemView: itemView, cellFlags: cellFlags, lines: lines, units: units, checkedNote: checkedNote, handoff: handoff, toShopText: toShopText, freshness: freshness, shopTime: shopTime, shopStale: shopStale, coverage: coverage, encodeShare: encodeShare, decodeShare: decodeShare, toCsv: toCsv, toText: toText, basisText: basisText, notice: notice, csvCell: csvCell };
});

/* ------------------------------ the page ------------------------------ */
/* A shop front: aisles, search with suggestions, product cards and a basket that is always at hand; then the comparison and the list to take to a shop.
   Everything is drawn with textContent and createElement. The basket is kept in this browser only, under the one existing storage key, and only if the visitor ticks the box. */
(function () {
  'use strict';
  // The shop itself, or /basket/prices/, where this script only fills in today's counts and read times.
  if (typeof document === 'undefined' || !(document.getElementById('bk-root') || document.getElementById('bk-about-head'))) return;
  var SHOP = !!document.getElementById('bk-root');
  // Texts that stood on this page until 31 December 2026: an old link to one of them goes on to where it stands now.
  var MOVED = { '#about-these-prices': '/basket/prices/', '#how-this-works': '/basket/prices/#how-this-works', '#matching': '/basket/prices/#matching', '#bk-photo-credits': '/basket/prices/#bk-photo-credits', '#bk-data': '/basket/prices/#bk-data', '#bk-example': '/basket/week-by-week/' };
  if (SHOP && Object.prototype.hasOwnProperty.call(MOVED, location.hash)) { location.replace(MOVED[location.hash]); return; }
  if (SHOP) window.addEventListener('hashchange', function () { if (Object.prototype.hasOwnProperty.call(MOVED, location.hash)) location.replace(MOVED[location.hash]); else if (location.hash.slice(0, 4) === '#v3.') location.reload(); });   // the same when the page is open already; a named link is read by a fresh load
  var B = this.Basket || window.Basket, S = B.SHOPS, N = B.NAME;
  var data = null, index = null, picks = {}, opts = { shop: null, schemes: { tesco: false, sainsburys: false }, includeDiff: false }, KEY = 'yd-basket-v1';
  var PAGE = 48, SHELF = 6;                       // cards drawn at a time; cards on a front-page shelf: both until the visitor chooses a number
  var ui = { back: null, returned: false, view: 'shop', aisle: null, sub: null, query: '', all: false, hand: null, f: {}, sort: '', shown: PAGE, filtersOpen: null, wrap: false, undo: null, act: -1, sug: null, list: null, off: {}, from: null, report: null, next: null, open: {}, notes: [] };
  var MEMBER_LABEL2 = { tesco: 'Clubcard', sainsburys: 'Nectar' }, CARD = { tesco: 'Clubcard', sainsburys: 'Nectar card' };
  var $ = function (id) { return document.getElementById(id); };
  var ev = function (name) { B.track(window, name, location.pathname); };
  var el = function (tag, text, cls) { var e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = text; if (cls) e.className = cls; return e; };
  var clear = function (e) { while (e.firstChild) e.removeChild(e.firstChild); return e; };
  var remember = function () { return $('bk-remember') && $('bk-remember').checked; };
  function validSeen(x) {
    if (!x || typeof x !== 'object' || typeof x.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(x.at) || isNaN(Date.parse(x.at)) || !x.t || typeof x.t !== 'object') return null;
    var ok = S.every(function (s) { var v = x.t[s]; return Array.isArray(v) && v.length === 3 && v.every(function (n) { return typeof n === 'number' && isFinite(n) && n >= 0; }); });
    return ok ? x : null;
  }
  function seenNow() { if (!data || !B.units(picks)) return null; var r = B.compute(data.list, data.prices, picks, opts, Date.now()), t = {}; S.forEach(function (s) { var p = r.per[s]; t[s] = [p.total, p.priced, p.of]; }); return { at: data.prices.readTo, t: t }; }
  function save(keep) { if (keep !== true) ui.returned = false; try { if (remember()) localStorage.setItem(KEY, JSON.stringify({ picks: picks, opts: opts, seen: seenNow() })); else localStorage.removeItem(KEY); } catch (e) { /* storage blocked: it still works for this visit */ } }
  function load() { try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.picks) { picks = s.picks; ui.back = validSeen(s.seen); opts = Object.assign({ shop: null }, s.opts || opts); if ($('bk-remember')) $('bk-remember').checked = true; } } catch (e) { /* ignore */ } }
  var btn = function (label, cls, fn) { var b = el('button', label, 'btn ' + cls); b.type = 'button'; b.addEventListener('click', fn); return b; };
  var announce = function (t) { var a = $('bk-announce'); a.textContent = ''; setTimeout(function () { a.textContent = t; }, 30); };
  var refocus = function (k) { var f = document.querySelector('[data-k="' + k + '"]'); if (f) f.focus(); return f; };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  var groupOf = function (id) { return data.list.groups.filter(function (x) { return x.id === id; })[0] || {}; };
  var itemOf = function (n) { return data.list.items.filter(function (x) { return x.n === +n; })[0]; };
  var shopMode = function () { return S.indexOf(opts.shop) >= 0; };          // no choice yet is the same as comparing all the shops
  var picked = function () { return Object.keys(picks).filter(function (k) { return picks[k] > 0; }).length; };
  function icon(id) {
    var ok = typeof id === 'string' && /^[a-z]+(-[a-z]+)*$/.test(id) && data.list.groups.some(function (g) { return g.id === id || (g.subs || []).some(function (x) { return x.id === id; }); });
    if (!ok) return null;
    var i = document.createElement('img'); i.src = '/assets/icons/basket/' + id + '.svg'; i.width = 24; i.height = 24; i.alt = ''; i.setAttribute('aria-hidden', 'true'); i.className = 'bk-ico'; return i;
  }
  // Product photos (Open Food Facts contributors, CC BY-SA 3.0).
  // Nothing is requested from Open Food Facts by the page.
  var PHOTO_BOX = 112;
  // An item can have several photos ({ b: barcode, s: [shops] }): the chosen shop's, else the first. With a shop chosen an own-label item shows that
  // shop's own, or our drawing when that is missing; while all shops are compared it shows one shop's pack with the name of that shop. So no pack of a shop that was taken off the page can appear.
  // The file name and the Open Food Facts link are built from the barcode alone.
  // all = false: a small picture without room for the shop's name, so an own-label item keeps our drawing there while all shops are compared.
  function photoOf(it, all) {
    var m = data.photos, l = m && m.items && m.items[it.id];
    if (!Array.isArray(l)) return null;
    var ok = l.filter(function (e) { return e && typeof e.b === 'string' && /^\d{8,14}$/.test(e.b); });
    if (!ok.length) return null;
    var mine = ok.filter(function (e) { return Array.isArray(e.s) && e.s.indexOf(opts.shop) >= 0; })[0];
    var of;
    if (it.kind === 'o' && S.indexOf(opts.shop) >= 0) { if (!mine) return null; }
    else if (it.kind === 'o') {          // no shop chosen: the pack of the first shop on the page that has one, named on the picture
      if (all === false) return null;
      of = S.filter(function (s) { return ok.some(function (e) { return Array.isArray(e.s) && e.s.indexOf(s) >= 0; }); })[0]; if (!of) return null;
      mine = ok.filter(function (e) { return Array.isArray(e.s) && e.s.indexOf(of) >= 0; })[0];
    }
    mine = mine || ok[0];
    return { file: mine.b + '.webp', barcode: mine.b, product_url: 'https://world.openfoodfacts.org/product/' + mine.b, large: mine.l === 1, of: of };
  }
  function thumbNode(it, all) {
    var box = el('div', null, 'bk-thumb'), e = photoOf(it, all);
    if (e) {
      var i = document.createElement('img'); i.src = '/assets/basket-photos/' + e.file; i.width = PHOTO_BOX; i.height = PHOTO_BOX; i.alt = it.name; i.loading = 'lazy'; i.decoding = 'async'; i.className = 'bk-photo'; box.appendChild(i);
      if (e.of) box.appendChild(el('span', 'Pictured: ' + N[e.of], 'bk-picof'));
    } else { var ic = icon(it.s || it.g); if (ic) { ic.className = 'bk-ico bk-fallback'; box.appendChild(ic); } }
    return box;
  }
  // The photo in an item's own panel: as wide as the panel allows, but never more than SHARP times the width of the file, so a small file stays clean and a larger one fills the panel.
  var SHARP = 1.5;
  function bigPhoto(it) {
    var box = thumbNode(it), i = box.firstChild, fit = function () { if (i.naturalWidth) i.style.width = Math.round(i.naturalWidth * SHARP) + 'px'; };
    var e = photoOf(it); box.className = 'bk-thumb bk-big'; if (!e) return box;
    if (e.large) i.src = '/assets/basket-photos-400/' + e.file;   // the same picture, at most 400 px; the lists keep the small one
    i.removeAttribute('width'); i.removeAttribute('height'); i.loading = 'eager'; i.addEventListener('load', fit); fit(); return box;
  }
  // A press on that photo shows it alone, with its credit and the way back.
  function openPhoto(it) {
    openSheet(it.name, function (box) {
      box.appendChild(btn('Back to the item', 'btn-outline', function () { openItem(it); refocus('photo'); })); var p = bigPhoto(it); p.className += ' bk-alone'; box.appendChild(p);
      box.appendChild(creditNode(it));
    });
  }
  // The credit for a photo (the licence needs one).
  // For a panel with several items: one line, only when a photo is shown there.
  function photoLine(items) {
    if (!items.some(photoOf)) return null;
    var p = el('p', null, 'meta'), a = el('a', 'Product photos: Open Food Facts contributors, CC BY-SA 3.0'); a.href = '/basket/prices/#bk-photo-credits'; newTab(a); p.appendChild(a); return p;
  }
  function creditNode(it) {
    var e = photoOf(it); if (!e) return null;
    var box = el('div', null, 'bk-prod bk-photocredit'), a = el('a', 'Open Food Facts contributors');
    a.href = e.product_url; a.rel = 'noopener noreferrer nofollow'; a.target = '_blank'; a.setAttribute('aria-label', 'Product photo of ' + it.name + ': Open Food Facts contributors, CC BY-SA 3.0. Opens the Open Food Facts product page.');
    box.appendChild(el('span', 'Product photo: ')); box.appendChild(a); box.appendChild(el('span', ' (CC BY-SA 3.0)'));
    return box;
  }
  var withIcon = function (node, id) { var i = icon(id); if (i) node.insertBefore(i, node.firstChild); return node; };
  var subName = function (it) { var g = groupOf(it.g), x = (g.subs || []).filter(function (y) { return y.id === it.s; })[0]; return x ? x.name : ''; };
  var groupName = function (id) { return groupOf(id).name || ''; };
  var LAB = { s: 'Same product', o: 'Comparable own-label', d: 'Comparable own-label, size differs', v: 'Comparable own-label, value range', u: 'Match being checked' };

  // ---- display settings: theme, text size, cards or rows. Kept with the list, only when the visitor has ticked the "Remember" box.
  var LOOK = { theme: ['auto', 'light', 'dark'], text: ['normal', 'large'], view: ['auto', 'cards', 'rows'], n: [String(PAGE), '12', '24', '96', 'all'], m: [String(SHELF), '3', '12', '24', '48'] }, SMALL = window.matchMedia('(max-width: 599px)');
  function look() { var l = opts.look || {}, o = {}; Object.keys(LOOK).forEach(function (k) { o[k] = LOOK[k].indexOf(l[k]) >= 0 ? l[k] : LOOK[k][0]; }); return o; }
  function setLook(k, v) { var o = look(); o[k] = v; opts.look = o; save(ui.returned); }
  var perPage = function () { var n = look().n; return n === 'all' ? 9999 : +n; }, perShelf = function () { return +look().m; };
  // 'Show [48] items at a time': a labelled list box; the choice is a display setting like the others.
  function howMany(key, before, after, done) {
    var lab = el('label', before + ' ', 'bk-many'), sel = el('select'); sel.dataset.k = 'many-' + key;
    LOOK[key].slice().sort(function (a, b) { return (a === 'all' ? 1e6 : +a) - (b === 'all' ? 1e6 : +b); }).forEach(function (v) { var o = el('option', v); o.value = v; o.selected = look()[key] === v; sel.appendChild(o); });
    sel.addEventListener('change', function () { setLook(key, sel.value); done(); refocus('many-' + key); }); lab.appendChild(sel); lab.appendChild(document.createTextNode(' ' + after)); return lab;
  }
  function applyLook() {
    var l = look(), d = document.documentElement.dataset;
    if (l.theme === 'auto') delete d.bkTheme; else d.bkTheme = l.theme;
    if (l.text === 'large') d.bkText = 'large'; else delete d.bkText;
    $('bk-app').dataset.look = l.view === 'auto' ? (SMALL.matches ? 'rows' : 'cards') : l.view;
  }
  function renderDisplay() {
    var box = clear($('bk-display-set')), l = look();
    [['theme', 'Colours', ['Same as my device', 'Light', 'Dark']], ['text', 'Text size', ['Normal', 'Larger']], ['view', 'Items as', ['Whichever fits my screen', 'Cards', 'Compact rows']]].forEach(function (g) {
      var fs = el('fieldset'); fs.appendChild(el('legend', g[1]));
      LOOK[g[0]].forEach(function (v, i) {
        var lab = el('label'), r = el('input'); r.type = 'radio'; r.name = 'bk-look-' + g[0]; r.checked = l[g[0]] === v;
        r.addEventListener('change', function () { setLook(g[0], v); applyLook(); renderShop(); });
        lab.appendChild(r); lab.appendChild(document.createTextNode(' ' + g[2][i])); fs.appendChild(lab);
      });
      box.appendChild(fs);
    });
    box.appendChild(el('p', remember() ? 'Kept on this device with your list.' : 'Kept for this visit. To keep it for next time, tick "Remember my list and settings on this device" in your basket.', 'meta'));
  }

  // The first screen carries one short line and a link.
  // A link that leaves the shop opens beside it, so a basket that is not remembered is not lost.
  function newTab(a) { a.target = '_blank'; a.rel = 'noopener'; a.appendChild(el('span', ' (opens in a new tab)', 'bk-sr')); return a; }
  // Today's counts, read times and the disclaimer, on /basket/prices/.
  function fillAbout() {
    var p = data.prices, c = B.coverage(data.list, p), n = data.list.items.length, k = S.length, W = B.WORD, fewer = [], priced = 0, none;
    for (var j = k; j >= 1; j--) { priced += c[j]; if (j >= 2 && j < k) fewer.push(c[j] + ' at ' + W[j]); }
    var fresh = B.newItems(data.list, p), lost = p.missing ? data.list.items.filter(function (it) { return p.missing[it.g]; }).length : 0; none = n - priced - fresh.n - lost;
    var gap = S.filter(function (s) { return B.unread(p, s); }).map(function (s) { return N[s]; });
    $('bk-about-head').textContent = 'Pick items from our list of ' + n + ' and see each shop\'s total. Prices were read by our software, without signing in, on ' + B.dateText(p.readTo) + ', ' + B.timeWindow(p.readFrom, p.readTo) + '. ' + (gap.length ? B.joinNames(gap) + (gap.length > 1 ? ' were' : ' was') + ' not read today. ' : '') + 'Today ' +
      c[k] + ' items are priced at ' + B.allWord(k) + ' shops' + (fewer.length ? ', ' + B.joinNames(fewer) : '') + (c[1] ? ' (and ' + c[1] + ' at one shop only, which cannot be compared)' : '') + '. ' + (none === 1 ? 'One has no price read today. ' : none > 1 ? none + ' have no price read today. ' : '') + (lost ? 'Prices for ' + plural(Object.keys(p.missing).length, 'aisle') + ' (' + plural(lost, 'item') + ') could not be loaded just now; reload the page to try again. ' : '') + (fresh.n ? plural(fresh.n, 'item') + (fresh.n === 1 ? ' was' : ' were') + ' added on ' + B.dateText(fresh.a + 'T00:00Z') + '; ' + (fresh.n === 1 ? 'its first price appears' : 'their first prices appear') + ' after the next daily read. ' : '') + 'This is ' + W[k] + ' shops and ' + n + ' items, not the whole market and not everything a shop sells.';
    var fr = B.freshness(p, Date.now());
    $('bk-fresh').textContent = p.asOf ? fr.map(function (f) { return f.text; }).join(' ') : 'All shops: prices read ' + B.dateText(p.readTo) + ', ' + B.timeWindow(p.readFrom, p.readTo) + '.';
    $('bk-about-disclaimer').textContent = disclaimerText();
  }
  function renderHeader() {
    var p = data.prices;
    var head = clear($('bk-head')), a = el('a', 'About these prices'); a.href = '/basket/prices/'; newTab(a);
    head.appendChild(document.createTextNode('Prices read ' + B.dateText(p.readTo).replace(/^\w+ /, '') + '. '));
    head.appendChild(a);
    var fr = B.freshness(p, Date.now());
    var old = fr.filter(function (f) { return f.stale; });
    if (old.length) { $('bk-stale').hidden = false; $('bk-stale').textContent = 'Prices at ' + B.joinNames(old.map(function (f) { return N[f.shop]; })) + ' were read more than two days ago and may be out of date. The cheaper-elsewhere line, the split-shop line and the lowest-total mark are not shown.'; }
    else {
      var gap = fr.filter(function (f) { return f.unread; }).map(function (f) { return N[f.shop]; }); $('bk-stale').hidden = !gap.length;
      $('bk-stale').textContent = gap.length ? 'No prices were read at ' + B.joinNames(gap) + ' on ' + B.dateText(p.readTo) + ', so ' + (gap.length > 1 ? 'they have' : 'it has') + ' no total for that day.' : '';
    }
  }

  // ---- which prices are shown: every shop side by side, or one shop first. A switch, never a gate.
  function chooseShop(s) {
    ev('basket-shop-switch'); opts.shop = s; save(); renderAll();
    announce(s === B.ALL ? 'Comparing all ' + B.WORD[S.length] + ' shops.' : 'Shopping at ' + N[s] + '.');
    refocus('shop-' + s);
  }
  function renderShops() {
    var box = clear($('bk-shops'));
    [B.ALL].concat(S).forEach(function (s) {
      var b = el('button', s === B.ALL ? 'All ' + B.WORD[S.length] : N[s], 'bk-seg'); b.type = 'button'; b.dataset.k = 'shop-' + s;
      b.setAttribute('aria-pressed', (s === B.ALL ? !shopMode() : opts.shop === s) ? 'true' : 'false');
      b.addEventListener('click', function () { chooseShop(s); }); box.appendChild(b);
    });
  }

  // ---- the steps after the shop front, and the dock at the foot of a small screen ----
  var STEPS = [['shop', 'Find items'], ['trolley', 'Basket'], ['compare', 'Compare shops'], ['list', 'Take your list']];
  function renderSteps() {
    var ol = clear($('bk-steps').firstChild), empty = !B.units(picks);
    STEPS.forEach(function (st, i) {
      var li = el('li'), b = el('button', (i + 1) + '. ' + st[1], 'bk-step'); b.type = 'button';
      if (ui.view === st[0]) b.setAttribute('aria-current', 'step');
      if (empty && i >= 2) b.disabled = true;
      b.addEventListener('click', function () { go(st[0]); });
      li.appendChild(b); ol.appendChild(li);
    });
  }
  function renderDock() {
    var bar = clear($('bk-bar')), n = picked(), u = clear($('bk-undo'));
    u.hidden = !ui.undo || (ui.view === 'compare' && !ui.undo.compare) || ui.view === 'list';
    if (ui.undo) {
      u.appendChild(el('span', ui.undo.text));
      var ub = btn('Undo', 'btn-outline', function () { var x = ui.undo; ui.undo = null; if (x.run) x.run(); picks = x.picks; changed(); announce('Undone. ' + plural(picked(), 'item') + ' in your basket.'); stay(x.keys); }); ub.dataset.k = 'undo'; u.appendChild(ub);
      var x = btn('×', 'btn-outline bk-sq', function () { ui.undo = null; renderDock(); }); x.setAttribute('aria-label', 'Close this message'); u.appendChild(x);
    }
    bar.hidden = !(ui.view === 'shop' && n > 0);
    if (bar.hidden) return;
    var r = B.compute(data.list, data.prices, picks, opts, Date.now()), ul = el('ul', null, 'bk-bartot');
    (shopMode() ? [opts.shop] : S).forEach(function (s) { var p = r.per[s], li = el('li'); li.appendChild(el('span', N[s])); li.appendChild(el(p.complete ? 'strong' : 'span', p.priced ? B.fmt(p.total) : 'none')); if (!p.complete) { var of = el('span', p.priced + ' of ' + p.of, 'bk-lack'); of.appendChild(el('span', ' items', 'bk-sr')); li.appendChild(of); } ul.appendChild(li); });
    bar.appendChild(ul);
    var vb = btn('Basket', 'btn-primary', function () { go('trolley'); }), c = el('span', String(n), 'bk-count'); vb.appendChild(c); vb.setAttribute('aria-label', 'Basket: ' + plural(n, 'item')); bar.appendChild(vb);
  }
  // ---- the browser's Back button: one step back closes a panel, then leaves an aisle, a search or a step, and only then the page.
  // A history entry holds a number and no address, so a shared link after the # is never touched; what was open is kept in this page's memory only.
  var visit = String(Date.now()), places = [], here = 0, link = window.bkLink || (history.state && history.state.link) || null;     // link: a list that came with a named link, see start()
  function place() { return { view: ui.view, aisle: ui.aisle, sub: ui.sub, query: ui.query, all: ui.all, sort: ui.sort, shown: ui.shown, f: Object.assign({}, ui.f) }; }
  // Once the visitor has cleared, forgotten or kept a list, the link it came with is dropped, so a reload does not bring it back.
  function dropLink() { ui.from = null; if (!link) return; link = null; try { history.replaceState(entry(), ''); } catch (e) { /* no history */ } }
  function entry(more) { return Object.assign({ bk: ui.view, visit: visit, p: here }, link ? { link: link } : null, more); }
  function step(more) { here++; places[here] = place(); places.length = here + 1; try { history.pushState(entry(more), ''); } catch (e) { /* no history: everything still works */ } }
  // After a change of what the shop shows: a first step away from the front page is a new entry, a change within the results is not, and "Start" goes back the step.
  function moved(front) {
    if (front && !onFront()) step({ away: 1 });
    else { places[here] = place(); if (!front && onFront() && history.state && history.state.away) history.back(); }
  }
  function goBack(e) {
    var s = e.state, d = $('bk-sheet'), k = document.activeElement && document.activeElement.dataset.k, p;
    if (!s || !s.bk) return;                                          // an anchor on this page
    if (d.open && !s.sheet) d.close();
    if (!link && s.link) { var bare = Object.assign({}, s, { link: null }); try { history.replaceState(bare, ''); } catch (e2) { /* no history */ } }
    here = s.visit === visit ? s.p : 0; p = s.visit === visit && places[s.p] ? places[s.p] : { view: s.bk, aisle: null, sub: null, query: '', all: false, sort: '', shown: perPage(), f: {} };
    var next = ui.next; ui.next = null;
    if (JSON.stringify(p) === JSON.stringify(place())) { if (next) setTimeout(function () { go(next); }, 0); return; }
    Object.keys(p).forEach(function (x) { ui[x] = p[x]; }); ui.f = Object.assign({}, p.f); $('bk-search').value = ui.query; renderAll();
    if (k && !document.activeElement.dataset.k) stay([k]);
  }
  function go(v, noPush) {
    if (v === 'trolley') ev('basket-view-trolley'); else if (v === 'compare') ev('basket-view-compare'); else if (v === 'list') ev('basket-view-handoff');
    ui.view = v; if (!noPush) step(); renderAll();
    var h = $('bk-h-' + v); if (h) { h.focus(); if (h.scrollIntoView) h.scrollIntoView(); }
  }
  function renderViews() {
    if (!B.units(picks) && (ui.view === 'compare' || ui.view === 'list')) ui.view = 'shop';
    $('bk-app').dataset.view = ui.view;
    $('bk-steps').hidden = ui.view === 'shop';
    $('bk-shopping').hidden = ui.view === 'compare' || ui.view === 'list';
    $('bk-v-compare').hidden = ui.view !== 'compare'; $('bk-v-list').hidden = ui.view !== 'list';
  }

  // ---- find items: aisles, search, filters, cards ----
  var onFront = function () { return !ui.query && !ui.aisle && !ui.all && !ui.sort && !Object.keys(ui.f).length; };
  function show(change) { var front = onFront(); ui.query = ''; $('bk-search').value = ''; ui.aisle = null; ui.sub = null; ui.all = false; ui.f = {}; ui.sort = ''; ui.shown = perPage(); Object.keys(change || {}).forEach(function (k) { ui[k] = change[k]; }); renderShop(); toTop(); moved(front); }
  function toTop() { var m = $('bk-results-top'); if (m && m.scrollIntoView && m.getBoundingClientRect().top < 0) m.scrollIntoView(); }
  function toResults() { var h = $('bk-results-h'); h.scrollIntoView(); h.focus({ preventScroll: true }); }
  function openAisle(g, s) { ev('basket-aisle-opened'); show({ aisle: g, sub: s || null }); if (window.innerWidth < 1000) toResults(); announce((s ? subName({ g: g, s: s }) : groupName(g)) + ': ' + plural(baseItems().length, 'item') + '.'); }
  function renderAisles() {
    var box = $('bk-aisles'), at = box.querySelector('ul'), x = at ? at.scrollLeft : 0, ul = el('ul', null, 'bk-aislelist' + (ui.wrap ? ' bk-wrap' : ''));
    clear(box).appendChild(ul);
    var put = function (id, name, count, on, fn) {
      var li = el('li'), b = el('button', null, 'bk-aisle'); b.type = 'button'; b.dataset.k = 'aisle-' + id; b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.appendChild(el('span', name)); if (count) b.appendChild(el('span', String(count), 'bk-num'));
      b.addEventListener('click', function () { fn(); if (id === 'home' || id === 'wrap' || window.innerWidth >= 1000) refocus('aisle-' + id); }); if (icon(id)) withIcon(b, id); li.appendChild(b); ul.appendChild(li); return b;
    };
    put('home', 'Start', 0, onFront(), function () { show(); });
    var w = put('wrap', ui.wrap ? 'Aisles in one line' : 'See every aisle', 0, ui.wrap, function () { ui.wrap = !ui.wrap; renderAisles(); renderSubs(); }); w.parentNode.className = 'bk-small-only';
    B.aisles(data.list).forEach(function (a) { put(a.id, a.name, a.count, ui.aisle === a.id, function () { openAisle(a.id); }); });
    put('all', 'All items', data.list.items.length, ui.all, function () { show({ all: true }); if (window.innerWidth < 1000) toResults(); });
    ul.scrollLeft = x;
  }
  function renderSubs() {
    var box = clear($('bk-subs')), g = ui.aisle ? groupOf(ui.aisle) : {}; box.hidden = !g.subs; if (!g.subs) return;
    var ul = el('ul', null, 'bk-sublist' + (ui.wrap ? ' bk-wrap' : '')), at = null;
    [{ id: null, name: 'All of ' + g.name }].concat(g.subs).forEach(function (x) {
      var c = data.list.items.filter(function (it) { return it.g === g.id && (!x.id || it.s === x.id); }).length; if (!c) return;
      var li = el('li'), b = el('button', x.name + ' (' + c + ')', 'bk-sub'); b.type = 'button'; b.dataset.k = 'sub-' + x.id; b.setAttribute('aria-pressed', ui.sub === x.id ? 'true' : 'false');
      b.addEventListener('click', function () { openAisle(g.id, x.id); refocus('sub-' + x.id); }); li.appendChild(b); ul.appendChild(li); if (ui.sub === x.id) at = li;
    });
    box.appendChild(ul); if (at) ul.scrollLeft = at.offsetLeft - ul.offsetLeft - 40;
  }

  function stepper(it, ctx) {
    var q = picks[it.n] || 0, wrap = el('div', null, 'bk-qty'), k = ctx + it.n;
    wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-label', 'Quantity: ' + it.name); wrap.dataset.st = it.n; wrap.dataset.ctx = ctx;
    if (!q) {
      var add = btn('Add', 'btn-primary bk-add', function () { setQty(it.n, 1, ctx); }); add.setAttribute('aria-label', 'Add to basket: ' + it.name); add.dataset.k = 'a' + k; wrap.appendChild(add); return wrap;
    }
    var minus = btn('−', 'btn-outline bk-sq', function () { setQty(it.n, q - 1, ctx); }); minus.setAttribute('aria-label', 'One fewer: ' + it.name); minus.dataset.k = 'm' + k;
    var plus = btn('+', 'btn-outline bk-sq', function () { setQty(it.n, q + 1, ctx); }); plus.setAttribute('aria-label', 'One more: ' + it.name); plus.dataset.k = 'p' + k;
    if (q >= B.MAX_QTY) plus.disabled = true;
    wrap.appendChild(minus); wrap.appendChild(el('span', String(q), 'bk-n')); wrap.appendChild(plus);
    return wrap;
  }

  // Price history (regular prices only): a sentence, a small line drawn from the same numbers.
  function historyNode(it, s) {
    var h = B.priceHistory(it, s, data.prices); if (!h) return null;
    var box = el('details', null, 'bk-hist'), sum = el('summary', 'Price history'); sum.setAttribute('aria-label', 'Price history at ' + N[s] + ' (regular price)'); box.appendChild(sum);
    box.appendChild(el('p', B.historyText(h), 'meta'));
    var ps = h.pts.filter(function (x) { return x.p; });
    if (ps.length > 2) {
      var BARS = '\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588', lo = Math.min.apply(null, ps.map(function (x) { return x.p; })), hi = Math.max.apply(null, ps.map(function (x) { return x.p; })), span = hi - lo, line = h.pts.map(function (x) { return x.p ? (span ? BARS.charAt(Math.round(7 * (x.p - lo) / span)) : BARS.charAt(3)) : '\u00b7'; }).join('');
      var sp = el('div', line, 'bk-spark'); sp.setAttribute('aria-hidden', 'true'); box.appendChild(sp);
    }
    var ul = el('ul', null, 'bk-histlist');
    h.pts.slice().reverse().forEach(function (x, i) { ul.appendChild(el('li', B.shortDate(x.d) + (i === 0 ? ' (latest read)' : '') + ': ' + (x.p ? B.fmt(x.p) : 'no read'))); });
    box.appendChild(ul); return box;
  }

  // One row for each shop: its price, the product it is for, its notes and its price history. What holds for every shop is said once, under the rows; then the photo credit.
  function productDetails(it, v) {
    var d = el('div', null, 'bk-more'), none = [], offer = false;
    S.forEach(function (s) {
      var ci = v.cells[s], pin = it.cells[s], box = el('div', null, 'bk-prod'), top = el('div', null, 'bk-prodtop'), bd = B.offerBadge(s, (data.prices.cells[it.n] || {})[s]);
      if (!pin) { none.push(N[s]); return; }
      top.appendChild(el('strong', N[s]));
      if (ci.state === 'priced') {
        if (bd) { offer = true; top.appendChild(el('span', bd, 'bk-offer')); }
        var pr = el('span', null, 'bk-pr1'); if (v.low && v.low.shops.indexOf(s) >= 0) { var tg = el('span', 'lowest ', 'bk-tag bk-low'); tg.appendChild(el('span', 'of the shops that price it ', 'bk-sr')); pr.appendChild(tg); }
        pr.appendChild(el('strong', B.fmt(ci.price))); top.appendChild(pr);
      }
      box.appendChild(top);
      var href = B.shopUrl(s, pin.url), a = el(href ? 'a' : 'span', pin.name + (pin.pack ? ', ' + pin.pack : ''));
      if (href) { a.href = href; a.rel = 'noopener noreferrer nofollow'; a.target = '_blank'; a.addEventListener('click', function () { ev('basket-shop-link-opened'); }); }
      var line = el('div', null, 'bk-prodline'); line.appendChild(a); if (ci.unit) line.appendChild(el('span', ci.unit, 'meta')); box.appendChild(line);
      if (pin.q !== it.kind) box.appendChild(el('div', LAB[pin.q], 'meta bk-label bk-' + pin.q));
      if (ci.state === 'priced') ci.note.forEach(function (t) { if (t.indexOf('An offer is listed') !== 0) box.appendChild(el('div', t, 'meta')); }); else box.appendChild(el('div', ci.text, 'meta'));
      if (s === opts.shop && ci.memberAvailable) box.appendChild(el('div', memberText(s, ci), 'meta bk-member'));
      var hn = ci.state === 'priced' ? historyNode(it, s) : null; if (hn) box.appendChild(hn);
      d.appendChild(box);
    });
    if (none.length) d.appendChild(el('p', 'Missing at ' + B.joinNames(none) + ': no matching product.', 'bk-miss'));
    if (offer) d.appendChild(el('p', 'Offers: one-item price; multibuy and card terms not applied.', 'meta'));
    var cn = creditNode(it); if (cn) d.appendChild(cn);
    return d;
  }
  function priceList(cells, low, it, qty, only) {
    var ul = el('ul', null, 'bk-prices');
    (only || S).forEach(function (s) {
      var ci = cells[s], p = el('li'), lowHere = !!low && low.shops.indexOf(s) >= 0;
      p.appendChild(el('span', N[s], 'bk-shop'));
      if (ci.state === 'priced') {
        p.appendChild(el('strong', B.fmt(ci.price * qty), lowHere ? 'bk-low' : ''));
        if (lowHere) { var tg = el('span', 'lowest', 'bk-tag'); tg.appendChild(el('span', ' of the shops that price it', 'bk-sr')); p.appendChild(tg); }
        var bits = []; if (qty > 1) bits.push(B.fmt(ci.price) + ' each'); else if (ci.unit) bits.push(ci.unit);
        B.cellFlags(ci, it, s, data.prices).forEach(function (f) { bits.push(f); });
        if (bits.length) p.appendChild(el('span', bits.join('; '), 'meta'));
      } else p.appendChild(el('span', ci.short, 'meta'));
      ul.appendChild(p);
    });
    return ul;
  }

  function memberText(s, ci) { return 'Member price: ' + B.SCHEME[s] + ' ' + B.fmt(ci.member) + ' with a ' + CARD[s] + '.'; }
  // The chosen shop's price leads the card: price, unit price, an offer flag, a labelled member price.
  function leadNode(it, v) {
    var s = opts.shop, ci = v.cells[s], c = (data.prices.cells[it.n] || {})[s] || {}, box = el('div', null, 'bk-lead');
    if (!it.cells[s]) { box.appendChild(el('span', 'No matching product at ' + N[s] + '.', 'meta')); return box; }
    if (ci.state !== 'priced') { box.appendChild(el('span', N[s] + ': ' + ci.short + '.', 'meta')); return box; }
    var top = el('div', null, 'bk-leadtop'); top.appendChild(el('strong', B.fmt(ci.price), 'bk-price'));
    if (c.f === 1) top.appendChild(el('span', B.offerBadge(s, c), 'bk-offer'));
    box.appendChild(top);
    var bits = []; if (ci.unit) bits.push(ci.unit);
    B.cellFlags(ci, it, s, data.prices).forEach(function (f) { if (f.indexOf('offer') !== 0) bits.push(f); });
    if (bits.length) box.appendChild(el('div', bits.join('; '), 'meta'));
    if (ci.memberAvailable) box.appendChild(el('div', memberText(s, ci), 'meta bk-member'));
    else if (ci.member && ci.price === ci.member) box.appendChild(el('div', 'Member price shown: ' + B.SCHEME[s] + ' ' + B.fmt(ci.member) + '; regular ' + B.fmt(ci.regular) + '.', 'meta bk-member'));
    return box;
  }

  // The card's price table: one line per shop, the lowest marked by the word. The full reasons are in the item's panel.
  var SHORT = { 'No matching product': 'no match', 'No price read': 'no price', 'No price shown': 'no price', 'Match being checked': 'being checked', 'Prices not loaded': 'not loaded' };
  function cardPrices(v) {
    var ul = el('ul', null, 'bk-pt');
    S.forEach(function (s) {
      var ci = v.cells[s], low = !!v.low && v.low.shops.indexOf(s) >= 0, li = el('li', null, low ? 'bk-is-low' : '');
      li.appendChild(el('span', N[s], 'bk-shop'));
      if (low) { var tg = el('span', 'lowest', 'bk-tag'); tg.appendChild(el('span', ' of the shops that price it', 'bk-sr')); li.appendChild(tg); }
      if (ci.state === 'priced') { if (plainOffer(v.item, s)) { var of = el('span', 'offer', 'bk-of'); of.appendChild(el('span', ' listed', 'bk-sr')); li.insertBefore(of, li.children[1] || null); } li.appendChild(el('strong', B.fmt(ci.price))); if (!ci.counts) li.appendChild(el('span', 'other size or range: not counted', 'bk-nt')); }
      else li.appendChild(el('span', ci.isNew ? 'new' : SHORT[ci.short] || ci.short, 'bk-none'));
      ul.appendChild(li);
    });
    return ul;
  }
  // A plain offer is a mark beside the shop's name (cardPrices); only an offer that may need a card takes a line.
  function plainOffer(it, s) { return B.offerBadge(s, (data.prices.cells[it.n] || {})[s]) === 'On offer'; }
  function offerLine(it) {
    return B.offerShops(it, data.prices).filter(function (s) { return !plainOffer(it, s); }).map(function (s) { return 'Offer at ' + N[s] + ': may need ' + MEMBER_LABEL2[s] + '.'; }).join(' ');
  }
  function nameNode(it, ctx, kind) {
    var np = B.nameParts(it.name), b = el('button', null, 'bk-nm'); b.type = 'button'; b.dataset.k = 'n' + ctx + it.n; b.setAttribute('aria-haspopup', 'dialog');
    b.appendChild(el('span', np[0], 'bk-name')); if (np[1]) { b.appendChild(el('span', ', ', 'bk-sr')); b.appendChild(el('span', np[1], 'bk-size')); }
    if (kind) { b.appendChild(el('span', ', ', 'bk-sr')); b.appendChild(el('span', kind, 'bk-kind')); }
    b.addEventListener('click', function () { openItem(it); }); return b;
  }
  function cardNode(it, ctx, extra) {
    var v = B.itemView(it, data.prices, opts, Date.now()), li = el('li', null, 'bk-card'), pic = thumbNode(it), body = el('div', null, 'bk-body'), pr = el('div', null, 'bk-pr'), foot = el('div', null, 'bk-foot');
    pic.addEventListener('click', function () { openItem(it); }); li.appendChild(pic);
    body.appendChild(nameNode(it, ctx, B.brandOf(it) || (it.kind === 'o' ? 'Own label' : '')));
    li.appendChild(body);
    if (shopMode()) pr.appendChild(leadNode(it, v));
    else {
      pr.appendChild(cardPrices(v)); var ur = B.unitRange(v), off = offerLine(it), oos = S.filter(function (s) { return v.cells[s].state === 'priced' && data.prices.cells[it.n][s].o === 2; });
      if (ur && ctx === 'r') foot.appendChild(el('div', ur, 'bk-unit')); if (off) foot.appendChild(el('div', off, 'bk-offerline'));
      if (oos.length) foot.appendChild(el('div', 'Shown out of stock: ' + B.joinNames(oos.map(function (s) { return N[s]; })) + '.', 'bk-unit'));
    }
    if (extra) foot.appendChild(el('div', extra, 'bk-unit'));
    pr.appendChild(foot); li.appendChild(pr); li.appendChild(stepper(it, ctx)); return li;
  }
  // A shelf shows items from different aisles: the first of each aisle in our order, then the second of each, and so on.
  function spread(items) { var by = {}, out = []; items.forEach(function (it) { (by[it.g] = by[it.g] || []).push(it); }); for (var i = 0; out.length < Math.min(perShelf(), items.length); i++) data.list.groups.forEach(function (g) { if (by[g.id] && by[g.id][i]) out.push(by[g.id][i]); }); return out.slice(0, perShelf()); }
  function grid(items, ctx, extraFor) { var ul = el('ul', null, 'bk-grid'); items.forEach(function (it) { ul.appendChild(cardNode(it, ctx, extraFor ? extraFor(it) : null)); }); return ul; }

  // ---- one item's panel, and the panel with similar items ----
  function openSheet(title, fill) {
    var d = $('bk-sheet'), box = clear(d), h = el('h2', title), top = el('div', null, 'bk-sheettop'); h.id = 'bk-sheet-h'; h.tabIndex = -1;
    var x = btn('Close', 'btn-outline', function () { d.close(); }); top.appendChild(h); top.appendChild(x); box.appendChild(top);
    fill(box, function () { d.close(); }); if (!d.open) { step({ sheet: 1 }); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); } d.scrollTop = 0; h.focus();
  }
  function openItem(it) {
    openSheet(it.name, function (box) {
      var v = B.itemView(it, data.prices, opts, Date.now()), top = el('div', null, 'bk-sheetmain'), side = el('div'), brand = B.brandOf(it);
      if (photoOf(it)) { var pb = el('button', null, 'bk-photobtn'); pb.type = 'button'; pb.dataset.k = 'photo'; pb.setAttribute('aria-label', 'Show only the photo of ' + it.name); pb.addEventListener('click', function () { openPhoto(it); }); pb.appendChild(bigPhoto(it)); top.appendChild(pb); } else top.appendChild(bigPhoto(it));
      side.appendChild(el('p', it.kind === 'o' ? 'Own label: comparable products, not the same one.' : (brand ? brand + ', the' : 'The') + ' same product at each shop that has it.')); side.appendChild(stepper(it, 's')); top.appendChild(side); box.appendChild(top);
      box.appendChild(el('h3', 'Prices, ' + B.shortDate(data.prices.readTo))); box.appendChild(productDetails(it, v));
    });
  }
  function swapFor(it, shop) { return B.similar(data.list, data.prices, opts, it, shop || (shopMode() ? opts.shop : null), Date.now()); }
  function openSwap(it, shop) {
    var at = shop || (shopMode() ? opts.shop : null);
    openSheet((shop ? 'Similar at ' + N[shop] + ': ' : 'Swap: ') + it.name, function (box, close) {
      box.appendChild(el('p', 'From the same part of our list, with a similar name' + (at ? ', priced at ' + N[at] : ', priced at more shops') + '. Not the same product: check the size and kind. A swap counts for every shop.'));
      var ul = el('ul', null, 'bk-swaps');
      swapFor(it, shop).slice(0, 6).forEach(function (x) {
        var li = el('li'), v = B.itemView(x, data.prices, opts, Date.now()), m = el('div', null, 'bk-body'); li.appendChild(thumbNode(x, false)); m.appendChild(el('strong', x.name));
        m.appendChild(el('div', v.priced.map(function (s) { return N[s] + ' ' + B.fmt(v.cells[s].price); }).join(', ') + '.', 'meta')); li.appendChild(m);
        var b = btn('Swap', 'btn-primary', function () { undoable(it.name + ' swapped for ' + x.name + '.', ['nt' + it.n]); picks[x.n] = Math.min(B.MAX_QTY, (picks[x.n] || 0) + picks[it.n]); delete picks[it.n]; close(); changed(); stay(['nt' + x.n]); });
        b.setAttribute('aria-label', 'Swap for ' + x.name); li.appendChild(b); ul.appendChild(li);
      });
      box.appendChild(ul); var cr = photoLine(swapFor(it, shop).slice(0, 6)); if (cr) box.appendChild(cr);
    });
  }

  // A closed box: what is not needed at first stands one press away. It stays open while the page is redrawn.
  function fold(key, title, put) {
    var d = el('details', null, 'bk-fold'); d.open = !!ui.open[key]; d.addEventListener('toggle', function () { ui.open[key] = d.open; }); d.appendChild(el('summary', title));
    [].concat(put).forEach(function (x) { d.appendChild(typeof x === 'string' ? el('p', x, 'meta') : x); }); return d;
  }
  var LOWEST = 'lowest: the lowest price among the shops that price that item, on the date shown.', ONEITEM = 'Offers: the price is for one item; multibuy and card terms are not applied. Offer: may need Clubcard or Nectar: a member price is also shown.';

  // ---- the front page: shelves and starter lists; counts come from the data ----
  // On a phone the second shelf is its heading and its button: the cards stand one press away.
  function shelf(box, title, id, note, items, ctx, extraFor, more) {
    var shut = ctx === 'w' && SMALL.matches;
    var sec = el('section', null, 'bk-shelf'), top = el('div', null, 'bk-shelftop'), h = el('h3', title); h.id = id; sec.setAttribute('aria-labelledby', id);
    top.appendChild(h);
    if (more && (shut || items.length > perShelf())) { var m = btn('Show all ' + items.length, 'btn-outline', function () { show({ f: more[1] }); $('bk-results-h').focus(); }); m.setAttribute('aria-label', more[0]); top.appendChild(m); } sec.appendChild(top);
    if (note) sec.appendChild(el('p', note, 'meta')); if (items.length && !shut) sec.appendChild(grid(spread(items), ctx, extraFor));
    if (id === 'bk-h-offers' && items.length > 3) sec.appendChild(howMany('m', 'Show', 'in each shelf', function () { renderFront(); announce(look().m + ' items in each shelf.'); }));
    box.appendChild(sec);
  }
  function renderFront() {
    var box = clear($('bk-front')); box.hidden = !onFront(); if (box.hidden) return;
    var p = data.prices, shop = shopMode() ? opts.shop : null, n = data.list.items.length, items = shop ? B.offerItems(data.list, p, shop) : B.offerAny(data.list, p), at = shop ? 'at ' + N[shop] : 'at one or more shops', mc = shop ? B.offerMemberCount(data.list, p, shop) : 0;
    box.appendChild(pasteButton('paste', 'bk-paste'));
    listShelf(box);
    var words = [LOWEST];
    if (items.length) words.push(items.length + ' of our ' + n + ' items show an offer ' + at + ' today' + (mc && B.SCHEME[shop] ? '; ' + mc + ' of them also show a member price (' + B.SCHEME[shop] + ')' : '') + '. ' + ONEITEM);
    shelf(box, shop ? 'On offer at ' + N[shop] : 'On offer today', 'bk-h-offers', items.length ? '' : 'No item on our list shows an offer ' + (shop ? at : 'at any shop') + ' today.', items, 'o', null, ['Show all ' + items.length + ' on offer', { offer: true }]);
    var s3 = el('section', null, 'bk-shelf'), h3 = el('h3', 'Start with a list'), ul = el('ul', null, 'bk-starters'); h3.id = 'bk-h-starters'; s3.setAttribute('aria-labelledby', 'bk-h-starters');
    // the way to My lists on a small screen; on a wide one the button beside the basket is in sight
    var t3 = el('div', null, 'bk-shelftop'); t3.appendChild(h3); if (!(remember() && kept().lists.length)) t3.appendChild(btn('My lists', 'btn-outline bk-small-only', function () { openLists(); })); s3.appendChild(t3);
    words.push('Lists to start with: short lists of our own items, chosen by kind and never by price. Every shop here has a product for every item in them. Most items are shops\' own label. Add one, then change what you like.');
    B.STARTERS.forEach(function (st, i) {
      var xs = B.starterItems(data.list, st), li = el('li'); if (!xs.length) return;
      li.appendChild(el('h4', st.name)); var what = fold('st' + i, 'What is in it', xs.map(function (it) { return B.nameParts(it.name)[0]; }).join(', ') + '.'); what.firstChild.appendChild(el('span', ': ' + st.name, 'bk-sr'));
      var b = btn('Add ' + plural(xs.length, 'item'), 'btn-outline', function () { var add = xs.filter(function (it) { return !picks[it.n]; }); if (!add.length) { announce('All of these are in your basket already.'); return; } undoable(plural(add.length, 'item') + ' added from ' + st.name + '.', ['st' + i]); ev('basket-item-added'); add.forEach(function (it) { picks[it.n] = 1; }); changed(); });
      b.dataset.k = 'st' + i; b.setAttribute('aria-label', 'Add ' + plural(xs.length, 'item') + ': ' + st.name); li.appendChild(b); li.appendChild(what); ul.appendChild(li);
    });
    s3.appendChild(ul); box.appendChild(s3);
    // the last-week shelf: on (B.FLAGS.lastWeekShelf).
    var weekNote = 'The price of one item without a loyalty card on each of the two days. Today\'s price may be an offer.';
    var weekOf = function (s) { return B.lastWeekDates(p, s) ? B.lastWeekItems(data.list, p, s, B.FLAGS, Date.now()) : []; };
    if (shop) { var lw = weekOf(shop); if (lw.length) shelf(box, 'Cheaper than last week at ' + N[shop], 'bk-h-week', '', lw, 'w', function (it) { return B.lastWeekRow(p, shop, p.cells[it.n][shop]); }, ['Show all ' + lw.length, { lower: true }]); }
    else {
      var by = {}; S.forEach(function (s) { weekOf(s).forEach(function (it) { (by[it.n] = by[it.n] || []).push(s); }); });
      var any = data.list.items.filter(function (it) { return by[it.n]; });
      if (any.length) shelf(box, 'Lower than last week', 'bk-h-week', '', any, 'w', function (it) { return by[it.n].map(function (s) { return N[s] + ' ' + B.fmt(p.cells[it.n][s].l) + ' on ' + B.lastWeekDates(p, s).last + '.'; }).join(' '); }, ['Show all ' + any.length + ' lower than last week', { lower: true }]);
    }
    if ($('bk-h-week')) words.push('Lower than last week: ' + weekNote.charAt(0).toLowerCase() + weekNote.slice(1));
    box.appendChild(fold('words', 'What the marks mean', words));
  }

  // ---- results: a part of the list or a search, with filters, an order and headings ----
  function baseItems() { return ui.query ? B.search(data.list, index, ui.query) : ui.aisle ? data.list.items.filter(function (it) { return it.g === ui.aisle && (!ui.sub || it.s === ui.sub); }) : data.list.items; }
  var FILTERS = [['offer', 'On offer today'], ['lower', 'Lower than last week'], ['own', 'Shops\' own label'], ['brand', 'Brands'], ['every', ''], ['fresh', 'New on our list']];
  var SORTS = [['', 'Our order'], ['name', 'Name, A to Z'], ['price', 'Price, low to high'], ['unit', 'Unit price, low to high']];
  function renderFilters(base, keep) {
    var box = clear($('bk-filters')), d = el('details', null, 'bk-filter'), on = Object.keys(ui.f).length + (ui.sort ? 1 : 0), row = el('div', null, 'bk-chips');
    d.open = ui.filtersOpen === null ? window.innerWidth >= 900 : ui.filtersOpen; d.addEventListener('toggle', function () { ui.filtersOpen = d.open; });
    d.appendChild(el('summary', 'Filter and sort' + (on ? ' (' + on + ' on)' : ''))); row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Filter');
    FILTERS.forEach(function (f) {
      var n = base.filter(keep[f[0]]).length, b; if (!n && !ui.f[f[0]]) return;
      b = el('button', (f[0] === 'every' ? 'Priced at ' + B.allWord(S.length) + ' shops' : f[1]) + ' (' + n + ')', 'bk-sub'); b.type = 'button'; b.dataset.k = 'f-' + f[0]; b.setAttribute('aria-pressed', ui.f[f[0]] ? 'true' : 'false');
      b.addEventListener('click', function () { if (ui.f[f[0]]) delete ui.f[f[0]]; else { ui.f[f[0]] = true; if (f[0] === 'own') delete ui.f.brand; if (f[0] === 'brand') delete ui.f.own; } if (onFront()) ui.all = true; ui.filtersOpen = true; ui.shown = perPage(); renderShop(); refocus('f-' + f[0]); moved(false); });
      row.appendChild(b);
    });
    d.appendChild(row);
    var lab = el('label', 'Sort by ', 'bk-sort'), sel = el('select'); sel.dataset.k = 'sort';
    SORTS.forEach(function (s) { var o = el('option', s[1]); o.value = s[0]; o.selected = ui.sort === s[0]; sel.appendChild(o); });
    sel.addEventListener('change', function () { ui.sort = sel.value; if (onFront()) ui.all = true; ui.shown = perPage(); renderShop(); refocus('sort'); moved(false); });
    lab.appendChild(sel); d.appendChild(lab);
    if (ui.sort === 'price' || ui.sort === 'unit') d.appendChild(el('p', (shopMode() ? 'Ordered by the price at ' + N[opts.shop] : 'Ordered by the lowest price among the shops that price the item') + (ui.sort === 'unit' ? ': first items priced per kg, then per litre, then each' : '') + '. Items without a price come last.', 'meta'));
    box.appendChild(d);
  }
  function renderList() {
    var box = clear($('bk-list')), st = $('bk-results-status'), head = $('bk-results'); st.textContent = ''; head.hidden = onFront(); renderSubs(); if (head.hidden) return;
    var base = baseItems(), keep = B.keepers(data.list, data.prices, opts, Date.now()), items = base.filter(function (it) { return Object.keys(ui.f).every(function (f) { return keep[f](it); }); });
    $('bk-results-h').textContent = (ui.query ? 'Search: ' + ui.query : ui.aisle ? (ui.sub ? subName({ g: ui.aisle, s: ui.sub }) : groupName(ui.aisle)) : 'All items') + ' (' + items.length + ')';
    renderFilters(base, keep);
    if (ui.query) st.textContent = items.length ? (items.length === 1 ? '1 item matches.' : items.length + ' items match.') : 'No item matches that search.';
    else if (Object.keys(ui.f).length) st.textContent = plural(items.length, 'item') + '.';
    if (!items.length) { box.appendChild(el('p', base.length ? 'No item here matches these filters.' : 'No item matches that search. Try a shorter word, or choose an aisle.')); return; }
    var shownNow = Math.min(ui.shown, items.length), count = el('div', null, 'bk-count-row');
    if (items.length > 12) { count.appendChild(howMany('n', 'Show', 'items at a time', function () { ui.shown = perPage(); renderList(); moved(false); st.textContent = 'Showing ' + Math.min(ui.shown, items.length) + ' of ' + items.length + ' items.'; })); count.appendChild(el('span', shownNow < items.length ? 'Showing ' + shownNow + ' of ' + items.length : 'Showing all ' + items.length, 'meta')); box.appendChild(count); }
    items = B.sortItems(items, ui.sort, data.prices, opts, Date.now());
    var parts = [], heads = !ui.sort && !ui.query && !ui.sub;                 // headings only in our own order
    items.slice(0, ui.shown).forEach(function (it) { var t = !heads ? '' : ui.aisle ? subName(it) : groupName(it.g), l = parts[parts.length - 1]; if (heads && ui.aisle) { l = parts.filter(function (p) { return p.t === t; })[0]; } if (!l || l.t !== t) parts.push(l = { t: t, id: ui.aisle ? it.s : it.g, x: [] }); l.x.push(it); });
    parts.forEach(function (p) { if (p.t) box.appendChild(withIcon(el('h4', p.t), p.id)); box.appendChild(grid(p.x, 'r')); });
    if (items.length > ui.shown) { var next = items[ui.shown], m = btn('Show ' + Math.min(perPage(), items.length - ui.shown) + ' more (' + (items.length - ui.shown) + ' left)', 'btn-outline bk-showmore', function () { ui.shown += perPage(); moved(false); renderList(); refocus('nr' + next.n); }); box.appendChild(m); }
    box.appendChild(fold('words', 'What the marks mean', [LOWEST, ONEITEM]));
  }

  // ---- the search box: suggestions while typing (a listbox the arrow keys move through); Enter or the button shows the results ----
  function closeSuggest() { ui.sug = null; ui.act = -1; var i = $('bk-search'); clear($('bk-suggest')).hidden = true; i.setAttribute('aria-expanded', 'false'); i.removeAttribute('aria-activedescendant'); }
  function pickSuggest(o) { closeSuggest(); if (o.it) openItem(o.it); else { openAisle(o.g, o.s); $('bk-results-h').focus(); } }
  function moveSuggest(d) {
    var n = ui.sug ? ui.sug.length : 0, i = $('bk-search'); if (!n) return;
    ui.act = ui.act < 0 ? (d > 0 ? 0 : n - 1) : ui.act + d >= n || ui.act + d < 0 ? -1 : ui.act + d;
    Array.prototype.forEach.call($('bk-suggest').children, function (li, k) { li.setAttribute('aria-selected', k === ui.act ? 'true' : 'false'); if (k === ui.act) li.scrollIntoView({ block: 'nearest' }); });
    if (ui.act < 0) i.removeAttribute('aria-activedescendant'); else i.setAttribute('aria-activedescendant', 'bk-o' + ui.act);
  }
  function renderSuggest() {
    var q = $('bk-search').value.trim(), box = clear($('bk-suggest')), r = q.length > 1 ? B.suggest(data.list, index, q, 8) : { parts: [], items: [] };
    ui.sug = r.parts.map(function (p) { return { g: p.g, s: p.s, text: p.name, sub: plural(p.count, 'item') }; }).concat(r.items.map(function (it) { return { it: it, text: it.name, sub: B.brandOf(it) || groupName(it.g), where: !B.brandOf(it) }; })); ui.act = -1;
    if (!ui.sug.length) { closeSuggest(); if (q.length > 1) $('bk-results-status').textContent = 'No suggestions.'; return; }
    ui.sug.forEach(function (o, k) {
      var li = el('li'); li.id = 'bk-o' + k; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', 'false');
      var ic = icon(o.it ? o.it.s || o.it.g : o.s || o.g); if (ic) li.appendChild(ic); li.appendChild(el('span', o.text)); li.appendChild(el('span', o.sub, 'meta' + (o.where ? ' bk-where' : '')));
      li.addEventListener('mousedown', function (e) { e.preventDefault(); }); li.addEventListener('click', function () { pickSuggest(o); }); box.appendChild(li);
    });
    box.hidden = false; $('bk-search').setAttribute('aria-expanded', 'true'); $('bk-search').removeAttribute('aria-activedescendant');
    $('bk-results-status').textContent = plural(ui.sug.length, 'suggestion') + '. Use the arrow keys, or press Enter for all results.';
  }
  function searchNow() { var q = $('bk-search').value.trim(), front = onFront(); closeSuggest(); if (!q) return; ev('basket-search-used'); ui.query = q; ui.aisle = null; ui.sub = null; ui.all = false; ui.f = {}; ui.shown = perPage(); if (ui.view !== 'shop') go('shop'); else { renderShop(); moved(front); } toTop(); $('bk-results-h').focus(); }

  // ---- paste a list (assets/basket-paste.js). The text stays in that panel; what comes back is items with amounts, and the lines without an item, which stay as a note for this visit only.
  function pasteButton(k, cls) {
    var b = btn('Paste your list', 'btn-outline ' + (cls || ''), function () {
      window.BasketPaste.open({ B: B, list: data.list, el: el, btn: btn, openSheet: openSheet, thumb: thumbNode, remember: remember, setRemember: setRemember, openKept: openKept, credit: photoLine,
        keep: function (name, items) { var t = keepNew(name, items); if (typeof t !== 'string') { renderTrolley(); if (onFront()) renderFront(); } return t; },
        add: function (items, notes, close) {
          var was = ui.notes, ns = Object.keys(items); undoable(plural(ns.length, 'item') + ' added from your list.', ['paste-t', 'paste']); ui.undo.run = function () { ui.notes = was; };
          ns.forEach(function (n) { picks[n] = Math.min(B.MAX_QTY, (picks[n] || 0) + items[n]); }); ui.notes = was.concat(notes.filter(function (t, i) { return was.indexOf(t) < 0 && notes.indexOf(t) === i; })).slice(0, 100); ui.returned = false; changed(); endReport(close);
        } });
    });
    b.dataset.k = k; b.setAttribute('aria-haspopup', 'dialog'); b.hidden = !(window.BasketPaste && window.BasketPaste.open); return b;
  }
  function noteNode() {
    if (!ui.notes.length) return null;
    var d = el('div', null, 'bk-listline bk-notes'), ul = el('ul'); d.appendChild(el('p', 'Not on our list, in no total:')); ui.notes.forEach(function (t) { ul.appendChild(el('li', t)); }); d.appendChild(ul);
    d.appendChild(btn('Remove this note', 'bk-link', function () { ui.notes = []; renderTrolley(); stay([]); })); return d;
  }
  function withNotes(t) { return ui.notes.length ? t + '\nAlso on your list, without a price from us:\n' + ui.notes.map(function (x) { return '  [ ] ' + x; }).join('\n') + '\n' : t; }

  // ---- changing the basket ----
  // keys: the controls that take the focus after "Undo", the first one that is on the screen; it is never the search box, and the page does not move.
  function undoable(text, keys) { ui.undo = { picks: Object.assign({}, picks), text: text, keys: keys || [], compare: ui.view === 'compare' }; }
  function stay(keys) {
    var seen = function (e) { return e && e.getClientRects().length ? e : null; }, f = null;
    keys.forEach(function (k) { f = f || seen(document.querySelector('[data-k="' + k + '"]')); });
    f = f || seen($('bk-h-trolley')) || seen($('bk-h-compare')) || $('bk-h-shop'); if (f) f.focus({ preventScroll: true });
  }
  function changed() {   // the basket changed in one or more places: every quantity control on the page is redrawn, the cards are not
    save(); Array.prototype.forEach.call(document.querySelectorAll('.bk-qty'), function (w) { var it = itemOf(w.dataset.st); if (it) w.parentNode.replaceChild(stepper(it, w.dataset.ctx), w); });
    renderTrolley(); renderDock(); renderSteps(); renderCompare(); if (ui.undo) announce(ui.undo.text + ' You can undo this.');
  }
  // Change one quantity (0 removes the line).
  function setQty(n, v, ctx) {
    var it = itemOf(n), old = picks[n] || 0;
    v = Math.max(0, Math.min(B.MAX_QTY, v)); ui.undo = null;
    if (v && !old) ev('basket-item-added');            // an item going from none to some: counted once per item.
    if (!v && old) { ev('basket-item-removed'); undoable(it.name + ' removed.', ['m' + ctx + n, 'n' + ctx + n]); }
    if (v) picks[n] = v; else delete picks[n];
    changed();
    if (v) announce(it.name + ': ' + v + ' in your basket.');
    var k = ctx + n;                                    // the focus stays on the button that was pressed
    if (!refocus((v < old || v === B.MAX_QTY ? 'm' : 'p') + k) && !refocus('a' + k) && ctx === 't') stay([]);
  }
  function clearList() {
    var was = ui.list, off = ui.off, open = function (id) { var st = kept(); if (st.lists.length) { st.open = id; putKept(st); } };
    var notes = ui.notes; ui.notes = [];
    ev('basket-clear-list'); undoable('Your list was cleared.'); ui.undo.run = function () { ui.notes = notes; if (was) { ui.list = was; ui.off = off; open(was); } }; if (was) { ui.list = null; ui.off = {}; open(null); } dropLink(); picks = {}; save(); ui.view = 'shop'; renderAll(); announce('Your list was cleared. You can undo this.'); }
  function renderShop() { $('bk-app').dataset.front = onFront() ? 'yes' : 'no'; renderFront(); renderAisles(); renderList(); }

  // ---- My lists: the panel, and "then and now" for one list. Only with the "Remember" box ticked; read afresh before every change, so two open tabs do not undo each other.
  var LKEY = B.LISTS.key, FULL = 'Your browser did not keep this: its storage is full or switched off. Your lists are as they were. Copy the link of a list or download your lists as a file instead.';
  function kept() {
    var t = null; try { t = localStorage.getItem(LKEY); } catch (e) { /* storage blocked: nothing is kept */ }
    try { return B.readKept(t); } catch (e) { return { v: 1, open: null, lists: [], bad: true }; }                 // something there that can not be read: never written over
  }
  function putKept(st) { if (!remember() || kept().bad) return false; try { localStorage.setItem(LKEY, JSON.stringify({ v: 1, open: st.open, lists: st.lists })); return true; } catch (e) { return false; } }
  var keptOf = function (st, id) { return st.lists.filter(function (l) { return l.id === id; })[0] || null; };
  var snapNow = function (ns) { return B.snapshot(data.list, data.prices, ns, opts, Date.now()); };
  var known = function (items) { var p = {}; items.forEach(function (i) { if (itemOf(i.n)) p[i.n] = i.q; }); return p; }, goneOf = function (items) { return items.filter(function (i) { return !itemOf(i.n); }); };
  var nsOf = function (items) { return items.map(function (i) { return i.n; }); };
  var newId = function () { return 'k' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); };
  function openList() { return ui.list && remember() ? keptOf(kept(), ui.list) : null; }
  function isChanged(k) { var a = known(k.items), n = function (p) { return JSON.stringify(Object.keys(p).filter(function (x) { return p[x] > 0 && itemOf(x); }).sort().map(function (x) { return [x, p[x]]; })); }; return n(a) !== n(picks) || goneOf(k.items).some(function (i) { return ui.off[i.n]; }); }
  function itemsNow(k) { return B.keptItems(data.list, picks, k ? goneOf(k.items).filter(function (i) { return !ui.off[i.n]; }) : []); }
  // Keep the basket as a new list. Gives back the sentence to show.
  // only: items and amounts that come from a pasted text; they become a list of their own, the basket stays as it is, and the list itself is given back.
  function keepNew(name, only) {
    var st = kept(), n = B.cleanName(name), it = only ? B.keptItems(data.list, only, []) : itemsNow(null);
    if (!n) return 'Type a name for the list first.';
    if (!it.length) return 'Your basket is empty: there is nothing to keep yet.';
    if (st.lists.some(function (l) { return l.name.toLowerCase() === n.toLowerCase(); })) return 'You already have a list called "' + n + '". Choose another name.';
    if (st.lists.length >= B.LISTS.max) return 'You have ' + B.LISTS.max + ' lists, which is the most this page keeps. Delete one first.';
    var l = { id: newId(), name: n, items: it, last: null, prev: null }; refresh(l); st.lists.push(l); if (only) return putKept(st) ? l : FULL;
    st.open = l.id;
    if (!putKept(st)) return FULL;
    ui.list = l.id; ui.off = {}; dropLink(); save(); return 'Kept on this device: "' + n + '".';
  }
  function keepChanges(st) {   // changes st; the caller writes it and offers Undo
    var k;
    k = keptOf(st, ui.list); if (!k) return 'This list is no longer on this device.';
    var it = itemsNow(k); if (!it.length) return 'Your basket is empty. To remove the list, use Delete in My lists.';
    k.items = it; refresh(k); ui.off = {}; return 'Changes kept in "' + k.name + '".';
  }
  // Today's prices are kept for the next time and the day before them moves up; when a shop's prices are old, a shop was not read today, or an aisle could not be loaded, the last good day stays as it is.
  function refresh(k) {
    var today = String(data.prices.readTo).slice(0, 10), day = k.last ? k.last.at.slice(0, 10) : '';
    if (day > today || data.prices.missing || S.some(function (s) { return B.shopStale(data.prices, s, Date.now()); }) || B.keepsDay(k.last, data.prices)) return;
    if (day && day < today) k.prev = k.last; k.last = snapNow(nsOf(k.items));
  }
  function report(k) { var base = B.earlier(k, data.prices); ui.report = { name: k.name, res: base ? B.compareAgain(data.list, data.prices, k, base, Date.now()) : null, gone: goneOf(k.items) }; }
  // Open a list: it takes the place of the basket (which "Undo" brings back), and is compared with the last earlier day.
  function openKept(id) {
    var st = kept(), k = keptOf(st, id); if (!k) return;
    var was = picks, wasList = ui.list, wasOff = ui.off;
    ui.undo = null; picks = known(k.items); ui.list = id; ui.off = {}; dropLink(); ui.returned = false;
    report(k); refresh(k);
    st.open = id; putKept(st);
    if (Object.keys(was).some(function (n) { return was[n] > 0; }) && wasList !== id) ui.undo = { picks: was, text: '"' + k.name + '" is in your basket now.', keys: [], run: function () { ui.list = wasList; ui.off = wasOff; var s2 = kept(); s2.open = wasList; putKept(s2); } };
    changed(); openReport();
  }
  function endReport(close) { if (ui.view !== 'trolley' && (ui.view !== 'shop' || window.innerWidth < 1000)) ui.next = 'trolley'; close(); if (!ui.next) stay([]); }
  var moreLess = function (a, b) { return a === b ? 'the same' : B.fmt(Math.abs(b - a)) + (b > a ? ' more' : ' less'); };
  // One shop's two cells in 'then and now': the totals, or a dash and why.
  function shopThenNow(c, then, today) {
    if (c.stale || !c.used) return [['-'], ['-', c.stale ? 'not shown: prices more than two days old' : c.unread ? 'not read on ' + today : c.fresh ? 'nothing to compare: no price kept from ' + then : 'nothing to compare']];
    return [[B.fmt(c.then)], [B.fmt(c.now), moreLess(c.then, c.now)]];
  }
  function openReport() {
    var rp = ui.report, r = rp.res, today = B.shortDate(data.prices.readTo);
    openSheet(rp.name + ': then and now', function (box, close) {
      var msg = el('p', '', 'bk-say'); msg.setAttribute('role', 'status'); box.appendChild(msg);
      var top = el('div', null, 'bk-actions'); top.appendChild(btn('Go to the basket', 'btn-primary', function () { endReport(close); })); top.appendChild(btn('My lists', 'btn-outline', function () { openLists(); })); box.appendChild(top);
      // up to three similar items; nothing goes into the basket without a press
      var offer = function (li, item, shop, old, q) {
        var xs = B.instead(data.list, data.prices, opts, item, shop, Date.now()); if (!xs.length) { li.appendChild(el('p', 'We found no item of the same kind in this part of our list.', 'meta')); return; }
        li.appendChild(el('p', 'Items of the same kind' + (shop ? ' priced at ' + N[shop] : '') + '. They are not the same product: check the size.' + (old ? ' Swapping replaces it at every shop.' : ''), 'meta')); var ul = el('ul', null, 'bk-swaps');
        xs.forEach(function (x) {
          var row = el('li'), v = B.itemView(x, data.prices, opts, Date.now()), m = el('div', null, 'bk-body'), b = btn(old ? 'Swap' : 'Add', 'btn-outline', function () {
            undoable(x.name + (old ? ' is in your basket in place of ' + old.name + '.' : ' is in your basket.'), []); if (!old) ui.undo.run = function () { delete ui.off[item.n]; };
            picks[x.n] = Math.min(B.MAX_QTY, (picks[x.n] || 0) + q); if (old) delete picks[old.n]; else ui.off[item.n] = true; changed();
            var done = el('p', x.name + (old ? ' is in your basket in place of ' + old.name + '.' : ' is in your basket.'), 'meta'); done.tabIndex = -1; li.replaceChild(done, ul); msg.textContent = done.textContent; done.focus();
          });
          b.setAttribute('aria-label', (old ? 'Swap for ' : 'Add to basket: ') + x.name); m.appendChild(el('strong', x.name)); m.appendChild(el('div', (B.brandOf(x) ? 'Brand: ' + B.brandOf(x) + '. ' : x.kind === 'o' ? 'Own label. ' : '') + v.priced.map(function (s) { return N[s] + ' ' + B.fmt(v.cells[s].price); }).join(', ') + '.', 'meta')); row.appendChild(m); row.appendChild(b); ul.appendChild(row);
        });
        li.appendChild(ul);
      };
      var part = function (title, note, xs, draw) { if (!xs.length) return; box.appendChild(el('h3', title + ' (' + xs.length + ')')); if (note) box.appendChild(el('p', note, 'meta')); var ul = el('ul', null, 'bk-cmp'); xs.forEach(function (x) { var li = el('li'); draw(li, x); ul.appendChild(li); }); box.appendChild(ul); };
      var goneRow = function (li, i) { li.appendChild(el('strong', i.name || 'An item without a name')); offer(li, i, shopMode() ? opts.shop : null, null, i.q); };
      if (!r) {
        box.appendChild(el('p', data.prices.missing ? 'There is no earlier day to compare with yet, and prices for ' + plural(Object.keys(data.prices.missing).length, 'aisle') + ' could not be loaded just now, so today is not kept either; reload the page to try again.' : 'There is no earlier day to compare with yet. The prices of ' + today + ' are kept with this list; open it again after a later daily read.'));
        part('No longer on our list', 'We took these items off our list, so we have no price for them. The names are the ones we kept with your list.', rp.gone, goneRow); return;
      }
      var then = B.shortDate(r.at);
      if (r.unloaded) box.appendChild(el('p', 'Prices for ' + plural(r.unloaded, 'aisle') + ' could not be loaded just now; reload the page to try again.', 'bk-mark'));
      box.appendChild(el('p', 'Prices read on ' + then + ' and on ' + today + '. Basis for both days: ' + B.basisText(B.basisOf(r.basis)) + (r.basis[2] ? ', other sizes and value ranges included' : '') + '. Each total is for the quantities on this list.'));
      var tb = el('table', null, 'bk-totals'), th = el('tr'); ['Shop, items in both totals', then, today + ', change'].forEach(function (t) { th.appendChild(el('th', t)); }); tb.appendChild(th);
      S.forEach(function (s) { var c = r.shops[s], tr = el('tr'); [[N[s], c.used + ' of ' + r.of]].concat(shopThenNow(c, then, today)).forEach(function (t) { var td = el('td', t[0]); if (t[1]) td.appendChild(el('div', t[1], 'meta')); tr.appendChild(td); }); tb.appendChild(tr); });
      var w = el('div', null, 'table-wrap'); w.tabIndex = 0; w.setAttribute('role', 'region'); w.setAttribute('aria-label', 'Totals then and now'); w.appendChild(tb); box.appendChild(w);
      box.appendChild(el('p', 'Both totals for a shop count the same items, products and sizes. They cover different items at different shops, so do not compare one shop with another here: use Compare shops for that. Where a price was an offer or a member price on one day only, the item is marked below.', 'meta'));
      var WHY = { gone: 'no longer on our list', unloaded: 'prices for this aisle could not be loaded just now', stale: 'old prices', never: 'no price that counts on either day', then: 'no price that counted then', now: 'no price that counts today', other: 'another product or size' };
      var some = S.filter(function (s) { return r.shops[s].left.length && !r.shops[s].stale && !r.shops[s].unread && !r.shops[s].fresh; });
      if (some.length) { var d = el('details'); d.appendChild(el('summary', 'Items left out of both totals')); some.forEach(function (s) { d.appendChild(el('p', N[s] + ': ' + r.shops[s].left.map(function (x) { return x.name + ' (' + WHY[x.why] + ')'; }).join('; ') + '.', 'meta')); }); box.appendChild(d); }
      var moved = function (li, x) { li.appendChild(el('strong', x.item.name)); li.appendChild(el('div', x.at.map(function (a) { return N[a.shop] + ' ' + B.fmt(a.then) + ' then, ' + B.fmt(a.now) + ' now' + (a.member ? ' (a member price on one of the two days only)' : '') + (a.offer ? ' (an offer was listed on one of the two days only)' : ''); }).join('; ') + '.', 'meta')); };
      part('Went up', 'Price of one.', r.up, moved); part('Went down', 'Price of one.', r.down, moved);
      if (!r.up.length && !r.down.length && S.some(function (s) { return r.shops[s].used; })) box.appendChild(el('p', 'No price we can compare has changed.'));
      part('No longer on our list', 'We took these items off our list, so we have no price for them. The names are the ones we kept with your list.', r.gone, goneRow);
      part('No price today', 'These had a price on ' + then + '. It does not mean that the shop has stopped selling them.', r.lost, function (li, x) { li.appendChild(el('strong', x.item.name)); li.appendChild(el('div', 'No price we can use today at ' + B.joinNames(x.shops.map(function (s) { return N[s]; })) + '.', 'meta')); offer(li, x.item, shopMode() ? (x.shops.indexOf(opts.shop) >= 0 ? opts.shop : null) : x.shops.length === 1 ? x.shops[0] : null, x.item, x.q); });
      part('Another product or size since then', 'The prices are not compared, because they are not for the same thing.', r.other, function (li, x) { li.appendChild(el('strong', x.item.name)); li.appendChild(el('div', x.at.map(function (a) { return N[a.shop] + ': ' + (a.size ? 'another size' : 'another product'); }).join('; ') + '.', 'meta')); });
    });
  }

  function setRemember(on) { var c = $('bk-remember'); c.checked = on; c.dispatchEvent(new Event('change')); }
  function linkOf(k) { return location.origin + location.pathname + B.encodeNamed(known(k.items), opts, k.name); }
  function openLists(first) {
    openSheet('My lists', function (box) {
      var msg = el('div', null, 'bk-say'), text = el('p'), body = el('div'); text.setAttribute('role', 'status'); msg.appendChild(text); box.appendChild(msg); box.appendChild(body);
      var say = function (t, back) { while (msg.children.length > 1) msg.removeChild(msg.lastChild); text.textContent = t; if (back) { var u = btn('Undo', 'btn-outline', function () { back(); say('Undone.'); draw(); $('bk-sheet-h').focus(); }); msg.appendChild(u); u.focus(); } };
      // one change of the kept lists: fn works on a fresh copy and gives the sentence; undo puts back what was there
      var change = function (fn, back) { var before = kept(), st = kept(), t = fn(st); if (t === null) return; if (!putKept(st)) { if (back) back(); say(FULL); draw(); return; } draw(); renderTrolley(); if (onFront()) renderFront(); say(t, function () { putKept(before); if (back) back(); if (before.open) ui.list = before.open; renderTrolley(); if (onFront()) renderFront(); }); };
      var draw = function () {
        clear(body); var st = kept(), cur = openList();
        if (!remember()) {
          body.appendChild(el('p', 'Lists are kept only in this browser, and only if you allow it. Nothing is sent to us, and you need no account.'));
          var l0 = el('label', null, 'bk-allow'), c0 = el('input'); c0.type = 'checkbox'; c0.addEventListener('change', function () { setRemember(true); draw(); ($('bk-listname') || $('bk-sheet-h')).focus(); }); l0.appendChild(c0); l0.appendChild(document.createTextNode(' Remember my list and settings on this device')); body.appendChild(l0); return;
        }
        if (st.bad) { body.appendChild(el('p', 'There are lists on this device that this page can not read, perhaps from a newer version of it. We leave them as they are. To start again, use "Forget" in your basket.')); return; }
        if (cur && isChanged(cur)) body.appendChild(btn('Keep the changes in "' + cur.name + '"', 'btn-primary', function () { var off = ui.off; change(keepChanges, function () { ui.off = off; }); }));
        if (picked()) {
          var f = el('form', null, 'bk-keepform'), lab = el('label', 'Keep the basket as a new list. Name:'), inp = el('input'); inp.type = 'text'; inp.id = 'bk-listname'; inp.maxLength = B.LISTS.name; inp.autocomplete = 'off'; inp.value = ui.from || ''; lab.htmlFor = 'bk-listname';
          var go1 = btn('Keep', 'btn-primary', function () { }); go1.type = 'submit'; f.appendChild(lab); f.appendChild(inp); f.appendChild(go1);
          f.addEventListener('submit', function (e) { e.preventDefault(); var n0 = st.lists.length, t = keepNew(inp.value); say(t); if (kept().lists.length > n0) { draw(); renderTrolley(); if (onFront()) renderFront(); $('bk-sheet-h').focus(); } else inp.focus(); }); body.appendChild(f);
        } else body.appendChild(el('p', 'Your basket is empty. Fill it, then keep it here as a list.', 'meta'));
        if (st.lists.length) body.appendChild(el('h3', st.lists.length + ' of ' + B.LISTS.max + ' lists'));
        var ul = el('ul', null, 'bk-kept');
        st.lists.forEach(function (k) {
          var li = el('li'), t = el('div', null, 'bk-body'), ctl = el('div', null, 'bk-tctl'), named = function (b, what) { b.setAttribute('aria-label', what + ': ' + k.name); return b; };
          t.appendChild(el('strong', k.name)); t.appendChild(el('div', plural(k.items.length, 'item') + (cur && cur.id === k.id ? ', open in your basket' : '') + (k.last ? '. Prices kept from ' + B.shortDate(k.last.at) : '') + '.', 'meta')); li.appendChild(t);
          ctl.appendChild(named(btn('Open and compare', 'btn-primary', function () { openKept(k.id); }), 'Open and compare'));
          var d = el('details', null, 'bk-keptmore'), s = el('summary', 'More'), m = el('div', null, 'bk-tctl'); s.setAttribute('aria-label', 'More for ' + k.name); d.appendChild(s); d.appendChild(m);
          m.appendChild(named(btn('Rename', 'btn-outline', function () {
            var rf = el('form', null, 'bk-keepform'), rl = el('label', 'New name:'), ri = el('input'), rb = btn('Rename', 'btn-primary', function () { }); rb.type = 'submit'; ri.type = 'text'; ri.id = 'bk-rename'; rl.htmlFor = 'bk-rename'; ri.maxLength = B.LISTS.name; ri.value = k.name; rf.appendChild(rl); rf.appendChild(ri); rf.appendChild(rb); li.replaceChild(rf, t); ri.focus(); ri.select();
            rf.addEventListener('submit', function (e) { e.preventDefault(); var n = B.cleanName(ri.value); if (!n || kept().lists.some(function (x) { return x.id !== k.id && x.name.toLowerCase() === n.toLowerCase(); })) { say(n ? 'You already have a list called "' + n + '". Choose another name.' : 'Type a name for the list first.'); ri.focus(); return; } change(function (st2) { var x = keptOf(st2, k.id); if (!x) return null; x.name = n; return 'Renamed to "' + n + '".'; }); });
          }), 'Rename'));
          m.appendChild(named(btn('Duplicate', 'btn-outline', function () { if (kept().lists.length >= B.LISTS.max) { say('You have ' + B.LISTS.max + ' lists, which is the most this page keeps. Delete one first.'); return; } change(function (st2) { var x = keptOf(st2, k.id); if (!x) return null; var y = JSON.parse(JSON.stringify(x)); y.id = newId(); y.name = B.freeName(st2.lists, x.name); st2.lists.push(y); return 'Made a copy: "' + y.name + '".'; }); }), 'Duplicate'));
          m.appendChild(named(btn('Copy link', 'btn-outline', function () { ev('basket-copy-link'); (navigator.clipboard ? navigator.clipboard.writeText(linkOf(k)) : Promise.reject()).then(function () { say('Link copied. It holds the items, the quantities and the name of this list; anyone with the link sees them.' + (goneOf(k.items).length ? ' Items that are no longer on our list are not in it.' : '')); }, function () { say('Could not copy the link.'); }); }), 'Copy link'));
          m.appendChild(named(btn('Delete', 'btn-outline', function () { change(function (st2) { st2.lists = st2.lists.filter(function (x) { return x.id !== k.id; }); if (st2.open === k.id) st2.open = null; if (ui.list === k.id) ui.list = null; return '"' + k.name + '" deleted. Your basket is as it was.'; }); }), 'Delete'));
          if (st.lists.length > 1) {
            var al = el('label', 'Add its items to ', 'bk-addto'), sel = el('select'); st.lists.forEach(function (x) { if (x.id === k.id) return; var o = el('option', x.name); o.value = x.id; sel.appendChild(o); }); al.appendChild(sel); m.appendChild(al);
            m.appendChild(named(btn('Add', 'btn-outline', function () { var to = sel.value; change(function (st2) { var x = keptOf(st2, to), y = keptOf(st2, k.id); if (!x || !y) return null; var it = B.addKept(x.items, y.items); x.items = it; refresh(x); return 'The items of "' + y.name + '" were added to "' + x.name + '", which now has ' + plural(it.length, 'item') + '.' + (ui.list === to ? ' Open it again to see them in your basket.' : ''); }); }), 'Add the items of this list to the chosen one'));
          }
          ctl.appendChild(d); li.appendChild(ctl); ul.appendChild(li);
        });
        body.appendChild(ul);
        var mv = el('details'), fl = el('div', null, 'bk-actions'); mv.open = ui.moveOpen === true; mv.addEventListener('toggle', function () { ui.moveOpen = mv.open; }); mv.appendChild(el('summary', 'Move my lists to another device'));
        mv.appendChild(el('p', 'One list: open More beside it and use Copy link, then open the link there. All lists: download the file here and load it there.', 'meta'));
        if (st.lists.length) fl.appendChild(btn('Download my lists as a file', 'btn-outline', function () { var a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ v: 1, lists: kept().lists })], { type: 'application/json' })); a.download = 'basket-check-lists-' + data.prices.readTo.slice(0, 10) + '.json'; document.body.appendChild(a); a.click(); document.body.removeChild(a); say('The file holds your lists and their kept prices. Load it on another device with "Load lists from a file".'); }));
        var fi = el('label', 'Load lists from a file ', 'bk-file'), fin = el('input'); fin.type = 'file'; fin.accept = '.json,application/json'; fi.appendChild(fin); fl.appendChild(fi); mv.appendChild(fl); body.appendChild(mv);
        fin.addEventListener('change', function () {
          var file = fin.files && fin.files[0]; if (!file) return; var bad = 'This file is not one of our list files, so nothing was loaded.'; if (file.size > B.LISTS.file) { say(bad); return; }
          file.text().then(function (txt) { var x = B.readKept(txt), room = B.LISTS.max - kept().lists.length; if (x.bad || !x.lists.length) { say(bad); return; } if (room < 1) { say('You have ' + B.LISTS.max + ' lists, which is the most this page keeps. Delete one first.'); return; }
            change(function (st2) { var some = x.lists.slice(0, room); some.forEach(function (l) { l.id = newId(); l.name = B.freeName(st2.lists, l.name); st2.lists.push(l); }); return plural(some.length, 'list') + ' loaded.' + (x.lists.length > some.length ? ' ' + (x.lists.length - some.length) + ' did not fit: ' + B.LISTS.max + ' lists is the most this page keeps.' : ''); }); }, function () { say(bad); });
        });
        body.appendChild(el('p', 'Your lists stay in this browser on this device. Clearing your browser\'s data, or unticking "Remember my list and settings on this device", removes them.', 'meta'));
      };
      draw(); if (first) setTimeout(function () { var f1 = $('bk-listname') || body.querySelector('.bk-allow input'); if (f1) f1.focus(); }, 0);
    });
  }
  // The line in the basket that says which list is open, or that a list came by a link.
  function listLine() {
    var k = openList(), box;
    if (ui.from) { box = el('div', null, 'bk-listline'); box.appendChild(el('p', 'This list came with a link. Its name there: "' + ui.from + '".')); box.appendChild(btn('Keep it in My lists', 'btn-outline', function () { openLists(true); })); return box; }
    if (!k) return null;
    box = el('div', null, 'bk-listline'); var ch = isChanged(k); box.appendChild(el('p', 'List: ' + k.name + (ch ? ' (changed since you kept it)' : '')));
    if (ch) box.appendChild(btn('Keep changes', 'btn-outline', function () {
      var before = kept(), st = kept(), off = ui.off, t = keepChanges(st);
      if (!putKept(st)) { ui.off = off; openSheet('My lists', function (b) { b.appendChild(el('p', FULL)); }); return; }
      undoable(t, ['lists']); ui.undo.run = function () { putKept(before); ui.off = off; }; renderTrolley(); renderDock(); if (onFront()) renderFront(); announce(t + ' You can undo this.'); stay(['lists']);
    }));
    if (B.earlier(k, data.prices) || goneOf(k.items).length) box.appendChild(btn('Then and now', 'bk-link', function () { var st = kept(), x = keptOf(st, k.id); if (!x) return; report(x); refresh(x); putKept(st); openReport(); }));
    return box;
  }
  // The start page of a visitor who has lists.
  function listShelf(box) {
    var st = remember() ? kept() : { lists: [] }; if (!st.lists.length) return;
    var sec = el('section', null, 'bk-shelf'), top = el('div', null, 'bk-shelftop'), h = el('h3', 'My lists'), ul = el('ul', null, 'bk-starters'); h.id = 'bk-h-mylists'; sec.setAttribute('aria-labelledby', 'bk-h-mylists'); top.appendChild(h); top.appendChild(btn('All my lists', 'btn-outline bk-small-only', function () { openLists(); })); sec.appendChild(top);
    st.lists.slice(0, 3).forEach(function (k) { var li = el('li'), b = btn('Open and compare', 'btn-outline', function () { openKept(k.id); }); li.appendChild(el('h4', k.name)); li.appendChild(el('p', plural(k.items.length, 'item') + (k.last ? '. Prices kept from ' + B.shortDate(k.last.at) : '') + '.', 'meta')); b.setAttribute('aria-label', 'Open and compare: ' + k.name); li.appendChild(b); ul.appendChild(li); });
    sec.appendChild(ul); box.appendChild(sec);
  }
  // Unticking the box takes the lists off the device at once; "Undo" ticks it again and puts them back, as long as this page is open.
  function consentChanged() {
    if (remember()) { if (!ui.list) ui.list = kept().open; renderTrolley(); return; }
    var raw = null; try { raw = localStorage.getItem(LKEY); localStorage.removeItem(LKEY); } catch (e) { /* storage blocked */ }
    if (raw && B.readKept(raw).lists.length) { undoable('Your lists were removed from this device.', []); ui.undo.run = function () { $('bk-remember').checked = true; try { localStorage.setItem(LKEY, raw); } catch (e) { /* storage blocked */ } }; renderDock(); announce(ui.undo.text + ' You can undo this.'); }
    renderTrolley(); if (onFront()) renderFront();
  }

  // ---- the basket: running totals per shop, the rule, the lines ----
  function markLine(r, date, basis) {
    if (r.stale) return el('p', 'The lowest-total mark is not shown because these prices are more than two days old.', 'bk-mark');
    if (r.mark.kind === 'lowest') {
      var p = el('p', 'Lowest total for your list among the ' + r.mark.count + ' shops that priced every item you picked' + (r.mark.shops.length > 1 ? ' (tie: ' + r.mark.shops.map(function (s) { return N[s]; }).join(' and ') + ')' : ': ' + N[r.mark.shops[0]]) + '. Prices read ' + date + '. Basis: ' + basis + '. Your list: ' + r.split.s + ' same product, ' + r.split.o + ' comparable own-label. ', 'bk-mark');
      var a = el('a', 'How items are matched.'); a.href = '/basket/prices/#matching'; newTab(a); p.appendChild(a); return p;
    }
    if (r.mark.kind === 'only') return el('p', 'Only ' + N[r.mark.shops[0]] + ' priced everything you picked, so there is no lowest total to show.', 'bk-mark');
    return el('p', 'No shop priced everything you picked. Totals below cover different numbers of items and cannot be compared.', 'bk-mark');
  }
  // A total that leaves something out is never set like a complete one: it is not bold, and it says for how many items it is.
  function totalNode(p) { return p.complete ? el('strong', B.fmt(p.total)) : el('span', p.priced ? B.fmt(p.total) + ' for ' + B.itemsWord(p.priced) : 'no total', 'bk-part'); }
  function totalsTable(r) {
    var tb = el('table', null, 'bk-totals'), th = el('tr');
    ['Shop', 'Total', 'Items priced'].forEach(function (h) { th.appendChild(el('th', h)); }); tb.appendChild(th);
    S.forEach(function (s) {
      var p = r.per[s], tr = el('tr'), low = !r.stale && r.mark.kind === 'lowest' && r.mark.shops.indexOf(s) >= 0, c = el('td');
      tr.appendChild(el('td', N[s])); c.appendChild(totalNode(p)); if (low) c.appendChild(el('span', ' lowest', 'bk-tag')); tr.appendChild(c);
      var n = el('td', p.priced + ' of ' + p.of + ' '); if (!p.complete) n.appendChild(el('span', (p.of - p.priced) + ' missing', 'bk-lack')); tr.appendChild(n);
      tb.appendChild(tr);
    });
    var w = el('div', null, 'table-wrap'); w.tabIndex = 0; w.setAttribute('role', 'region'); w.setAttribute('aria-label', 'Shop totals table'); w.appendChild(tb); return w;
  }
  // One card for each shop: the total, how many items it covers, and under it by name what is missing there.
  function cardsNode() {
    var ul = el('ul', null, 'bk-cards');
    B.shopCards(data.list, data.prices, picks, opts, Date.now()).forEach(function (c) {
      var li = el('li', null, 'bk-shopcard' + (c.low ? ' bk-is-low' : '')), top = el('div', null, 'bk-cardtop'), tot = totalNode(c), groups = [];
      top.appendChild(el('h3', N[c.shop])); tot.classList.add('bk-sum'); top.appendChild(tot); li.appendChild(top);
      var have = el('p', c.complete ? 'All ' + B.itemsWord(c.of) : c.priced + ' of ' + B.itemsWord(c.of), c.complete ? 'bk-full' : 'bk-lack'); if (c.low) { have.appendChild(el('span', ' lowest', 'bk-tag')); } li.appendChild(have);
      if (c.old) li.appendChild(el('p', 'Prices may be out of date.', 'meta')); if (c.out) li.appendChild(el('p', B.itemsWord(c.out) + ' shown as out of stock, in the total.', 'meta'));
      c.missing.forEach(function (m) { var g = groups.filter(function (x) { return x.why === m.why; })[0]; if (!g) groups.push(g = { why: m.why, x: [] }); g.x.push(m); });
      groups.sort(function (a, b) { return a.why < b.why ? -1 : 1; }).forEach(function (g) {
        var box = el('div', null, 'bk-miss'), l = el('ul'); box.appendChild(el('strong', (g.why || 'Missing') + ' (' + g.x.length + ')')); l.setAttribute('aria-label', (g.why || 'Missing') + ' at ' + N[c.shop]);
        g.x.forEach(function (m) {
          var i = el('li'); i.appendChild(el('span', m.item.name));
          if (m.similar) { var b = btn('See similar', 'bk-link', function () { openSwap(m.item, c.shop); }); b.setAttribute('aria-label', 'See similar items at ' + N[c.shop] + ': ' + m.item.name); i.appendChild(b); }
          l.appendChild(i);
        });
        box.appendChild(l); li.appendChild(box);
      });
      ul.appendChild(li);
    });
    return ul;
  }
  // Where one line of the basket is missing, by the same reasons.
  function lackNode(l) {
    var by = {}; S.forEach(function (s) { var w = B.lackWhy(l.cells[s]); if (w !== null) (by[w] = by[w] || []).push(N[s]); });
    var k = Object.keys(by).sort(); return k.length ? el('div', k.map(function (w) { return w ? w + ': ' + B.joinNames(by[w]) + '.' : 'Missing at ' + B.joinNames(by[w]) + '.'; }).join(' '), 'bk-miss') : null;
  }
  // The short headline above the rule: only when the rule gives a lowest total and the prices are fresh.
  function headLine(r) {
    if (r.stale || r.mark.kind !== 'lowest' || S.some(function (s) { return B.shopStale(data.prices, s, Date.now()); })) return null;
    var box = el('div', null, 'bk-win'), p, a = el('a', 'How items are matched.'); a.href = '/basket/prices/#matching'; newTab(a);
    box.appendChild(el('p', 'Your list costs least at ' + B.joinNames(r.mark.shops.map(function (s) { return N[s]; })) + ': ' + B.fmt(r.per[r.mark.shops[0]].total) + (r.mark.count < S.length ? ', among the ' + r.mark.count + ' shops that price all of it' : '') + '.', 'bk-wintop'));
    p = el('p', 'Lowest total among the ' + r.mark.count + ' shops that price every item on it. Prices read ' + B.shortDate(data.prices.readTo) + '. Basis: ' + B.basisText(opts) + '. Your list: ' + r.split.s + ' same product, ' + r.split.o + ' comparable own-label. ');
    p.appendChild(a); box.appendChild(fold('basis', 'Based on ' + B.basisText(opts) + ', ' + B.shortDate(data.prices.readTo), p)); return box;
  }
  // Member prices that are lower and not in the totals: said beside the totals too, not only on the compare page.
  function memberLine(r) {
    var m = ['tesco', 'sainsburys'].filter(function (s) { return S.indexOf(s) >= 0 && r.memberNotUsed[s] > 0; }), n = m.reduce(function (t, s) { return t + r.memberNotUsed[s]; }, 0);
    return n ? el('p', m.map(function (s, i) { return r.memberNotUsed[s] + (i ? '' : ' of your items showed') + ' a lower ' + B.SCHEME[s]; }).join(' and ') + '. ' + (n === 1 ? 'It is' : 'They are') + ' not in these totals.', 'meta') : null;
  }
  function disclaimer() { return fold('about', 'About these prices', disclaimerText()); }
  function disclaimerText() {
    return ('These are regular shelf prices as read without signing in and without a loyalty card' + (opts.schemes.tesco || opts.schemes.sainsburys ? ', with the member price where one was shown without signing in and you have ticked that card\'s box' : '') +
      ((opts.schemes.tesco || opts.schemes.sainsburys) && S.indexOf('morrisons') >= 0 ? '. Morrisons More Card prices are not counted' : '') + '. ' + B.fixedNote() + 'Prices may differ in store, by postcode, and for delivery or click and collect. Offers and multibuys are not applied. This is not shopping or financial advice. We are not affiliated with, endorsed by or supplied by any of the shops, and we do not have their permission. Corrections or removal: info@yappman.com. ' + B.checkedNote(data.list));
  }
  // The one line shown on a return visit: the remembered list.
  function returnLine(n, r, date) {
    var shop = shopMode() ? opts.shop : null, t = 'Your list from your last visit: ' + plural(n, 'item') + (shop ? ' at ' + N[shop] : '') + '. Prices read ' + date + '.', b = ui.back, p = shop && r.per[shop];
    if (b && b.t && p && b.t[shop] && b.at && String(b.at).slice(0, 10) !== String(data.prices.readTo).slice(0, 10) && p.complete && b.t[shop][1] === b.t[shop][2] && b.t[shop][2] === p.of) t += ' At ' + N[shop] + ' it was ' + B.fmt(b.t[shop][0]) + ' when prices were read on ' + B.shortDate(b.at) + ' and is ' + B.fmt(p.total) + ' now.';
    return t;
  }
  function forget() { try { localStorage.removeItem(KEY); } catch (e) { /* storage blocked */ } try { localStorage.removeItem(LKEY); } catch (e) { /* storage blocked */ } ui.list = null; ui.off = {}; ui.notes = []; ui.report = null; dropLink(); picks = {}; ui.back = null; ui.returned = false; ui.view = 'shop'; ui.undo = null; if ($('bk-remember')) $('bk-remember').checked = false; renderAll(); announce('Everything this page kept was removed from this device.'); }
  function forgetButton() { return kept().lists.length ? btn('Forget my list and all of My lists on this device', 'btn-outline', forget) : btn('Forget my list on this device', 'btn-outline', forget); }
  function renderTrolley() {
    var box = clear($('bk-trolley')), L = B.lines(data.list, data.prices, picks, opts, Date.now()); $('bk-tcount').textContent = L.length ? ' (' + L.length + ')' : '';
    var ll = listLine(); if (ll) box.appendChild(ll);
    var nn = noteNode();
    if (!L.length) {
      box.appendChild(el('p', 'Your basket is empty. Search for an item, choose an aisle or start with one of our short lists.')); box.appendChild(pasteButton('paste-t')); if (nn) box.appendChild(nn);
      if (remember() && (Object.keys(picks).length || kept().lists.length || kept().bad)) { var r0 = el('div', null, 'bk-actions'); r0.appendChild(forgetButton()); box.appendChild(r0); }   // a remembered list of items no longer on the list can still be removed
      return;
    }
    var u = B.units(picks), r = B.compute(data.list, data.prices, picks, opts, Date.now()), date = B.shortDate(data.prices.readTo), hl = headLine(r);
    if (ui.returned) box.appendChild(el('p', returnLine(L.length, r, date), 'meta'));
    if (u !== L.length) box.appendChild(el('p', plural(L.length, 'item') + ', ' + u + ' in all.', 'meta'));
    if (shopMode()) {           // the chosen shop's total leads; the other shops' totals follow quietly.
      var q = B.quietTotals(r, opts.shop, Date.now(), data.prices), ul0 = el('ul', null, 'bk-quiet');
      box.appendChild(el('p', q.head, 'bk-hero'));
      box.appendChild(el('p', 'Prices read ' + date + '. Basis: ' + B.basisText(opts) + '.' + (B.shopStale(data.prices, opts.shop, Date.now()) ? ' These prices may be out of date.' : ''), 'meta'));
      q.others.forEach(function (o) { ul0.appendChild(el('li', o.text, 'meta')); });
      box.appendChild(ul0);
      var dt = el('details', null, 'bk-more'); dt.appendChild(el('summary', 'Totals by shop')); dt.appendChild(totalsTable(r)); dt.appendChild(markLine(r, date, B.basisText(opts))); box.appendChild(dt);
    } else {
      if (hl) box.appendChild(hl);
      var mm = memberLine(r); if (mm) box.appendChild(mm);
      box.appendChild(totalsTable(r));
      if (!hl) box.appendChild(markLine(r, date, B.basisText(opts)));      // the box above holds the same words
    }
    var row = el('div', null, 'bk-actions');
    row.appendChild(btn('Compare shops', 'btn-primary', function () { go('compare'); }));
    row.appendChild(btn('Take your list', 'btn-outline', function () { go('list'); }));
    row.appendChild(btn('Keep shopping', 'btn-outline bk-small-only', function () { go('shop'); }));
    row.appendChild(pasteButton('paste-t'));
    box.appendChild(row);
    var ul = el('ul', null, 'bk-tlines');
    L.forEach(function (l) {
      var li = el('li'), top = el('div', null, 'bk-tline'), mid = el('div', null, 'bk-body'), lack = shopMode() ? l.priced.indexOf(opts.shop) < 0 : l.priced.length < S.length;
      top.appendChild(thumbNode(l.item, false)); mid.appendChild(nameNode(l.item, 't'));
      if (shopMode() && !lack) { var ci = l.cells[opts.shop]; mid.appendChild(el('div', B.fmt(ci.price * l.qty) + (l.qty > 1 ? ' (' + l.qty + ' x ' + B.fmt(ci.price) + ')' : ''), 'meta')); }
      var ln = lackNode(l); if (ln) mid.appendChild(ln);
      top.appendChild(mid); li.appendChild(top);
      var ctl = el('div', null, 'bk-tctl'); ctl.appendChild(stepper(l.item, 't'));
      var rm = btn('Remove', 'bk-link', function () { setQty(l.item.n, 0, 't'); }); rm.setAttribute('aria-label', 'Remove: ' + l.item.name); ctl.appendChild(rm);
      if (lack && swapFor(l.item).length) { var sw = btn('Swap', 'bk-link', function () { openSwap(l.item); }); sw.setAttribute('aria-label', 'Swap for a similar item: ' + l.item.name); ctl.appendChild(sw); }
      li.appendChild(ctl); ul.appendChild(li);
    });
    box.appendChild(ul); if (nn) box.appendChild(nn);
    var end = el('div', null, 'bk-actions'); end.appendChild(btn('Clear my list', 'btn-outline', clearList)); if (remember()) end.appendChild(forgetButton()); box.appendChild(end);
    box.appendChild(disclaimer());
  }

  // ---- compare shops: the checkout-style page ----
  function renderOptions(o) {
    var fs = el('fieldset', null, 'bk-set'); fs.appendChild(el('legend', 'Where do you usually shop?'));
    S.forEach(function (s) {
      var l = el('label'), i = el('input'); i.type = 'radio'; i.name = 'bk-shop'; i.id = 'bk-shop-' + s; i.value = s; i.checked = opts.shop === s;
      i.addEventListener('change', function () { ev('basket-shop-switch'); opts.shop = s; save(); renderAll(); $('bk-shop-' + s).focus(); });
      l.appendChild(i); l.appendChild(document.createTextNode(' ' + N[s] + '  ')); fs.appendChild(l);
    });
    o.appendChild(fs);
    o.appendChild(el('p', 'Price basis: Regular prices (as read without signing in and without a loyalty card).'));
    var chk = function (id, label, checked, fn) { var l = el('label'), i = el('input'); i.type = 'checkbox'; i.id = id; i.checked = checked; i.addEventListener('change', function () { fn(i.checked); save(); renderAll(); $(id).focus(); }); l.appendChild(i); l.appendChild(document.createTextNode(' ' + label)); o.appendChild(l); o.appendChild(el('br')); };
    if (S.indexOf('tesco') >= 0) chk('bk-club', 'I have a Clubcard: use Clubcard Prices.', opts.schemes.tesco, function (v) { opts.schemes.tesco = v; });
    if (S.indexOf('sainsburys') >= 0) chk('bk-nectar', 'I have a Nectar card: use Nectar Prices.', opts.schemes.sainsburys, function (v) { opts.schemes.sainsburys = v; });
    var plain = S.filter(function (s) { return !B.SCHEME[s] && s !== 'morrisons'; }).map(function (s) { return N[s]; });
    o.appendChild(el('p', (plain.length ? B.joinNames(plain) + ': no member price in our data. ' : '') + (S.indexOf('morrisons') >= 0 ? 'Morrisons: More Card prices are not shown or counted here, so a More Card holder may pay less than the total shown. ' : '') + 'Member prices are counted only where one was shown without signing in. We never sign in. Offers personal to you are not included. Schemes change.', 'meta'));
    chk('bk-diff', 'Include items whose pack size differs or that are a value-range product (shown with a note; left out by default).', opts.includeDiff, function (v) { opts.includeDiff = v; });
    o.appendChild(btn('Reset to regular prices', 'btn-outline', function () { opts = { shop: opts.shop, schemes: { tesco: false, sainsburys: false }, includeDiff: false, look: opts.look }; save(); renderAll(); }));
  }
  // Your usual shop against the others: headline, an overlap table and the split-shop line.
  function renderUsual(box, date, basis) {
    var c = B.compare(data.list, data.prices, picks, opts, Date.now());
    if (c.kind !== 'ok') return;                       // no shop chosen: nothing to compare with
    var mine = N[c.shop], h = c.head;
    box.appendChild(el('h3', 'Against your usual shop')); box.appendChild(el('p', 'Your shop, ' + mine + ': ' + B.fmt(c.yourTotal) + ' for the ' + c.yourPriced + ' of your ' + c.of + ' items it prices.', 'bk-mark'));
    var line, sp = { s: 0, o: 0 }; c.lines.forEach(function (l) { if (l.mine) sp[l.item.kind] = (sp[l.item.kind] || 0) + 1; });
    if (h.kind === 'cheaper') line = 'Cheaper elsewhere: ' + B.joinNames(h.shops.map(function (s) { return N[s]; })) + ' ' + (h.shops.length > 1 ? 'each price' : 'prices') + ' all ' + h.items + ' of those items at ' + B.fmt(h.theirs) + ', ' + B.fmt(h.diff) + ' less than ' + mine + ', for this list on ' + date + '. Basis: ' + basis + '. Your list: ' + sp.s + ' same product, ' + sp.o + ' comparable own-label.';
    else if (h.kind === 'none') line = 'No other shop that prices ' + (c.yourPriced === 1 ? 'this 1 item' : 'all of these ' + c.yourPriced + ' items') + ' has a lower total than ' + mine + ' on ' + date + '.';
    else if (h.kind === 'stale') line = 'The comparison is not shown because the prices at ' + mine + ' are more than two days old.';
    else if (h.kind === 'noyours') line = mine + ' has no counted price for any item on your list, so there is nothing to compare.';
    else if (S.some(function (s) { return s !== c.shop && c.others[s].complete && c.others[s].stale; })) line = 'The only shops that price all of these items have prices more than two days old, so no comparison is shown.';
    else line = 'Not enough overlap to compare: no other shop prices every one of the items ' + mine + ' prices.';
    box.appendChild(el('p', line, 'bk-mark'));
    // one line for each other shop, on the items both price; a table of six columns does not fit a phone
    var us = el('ul', null, 'bk-cmp');
    S.forEach(function (s) {
      if (s === c.shop) return;
      var o = c.others[s], li = el('li'); li.appendChild(el('strong', N[s] + ': '));
      li.appendChild(document.createTextNode(o.stale || h.kind === 'stale' ? 'not shown, prices may be out of date.' : !o.overlap ? 'no item that both shops price.' : (o.diff ? B.fmt(Math.abs(o.diff)) + (o.diff > 0 ? ' less' : ' more') : 'the same') + ' on the ' + B.itemsWord(o.overlap) + ' both price (' + B.fmt(o.theirs) + ', ' + mine + ' ' + B.fmt(o.ours) + ').' + (o.notCompared ? ' ' + o.notCompared + ' not compared.' : '')));
      us.appendChild(li);
    });
    box.appendChild(us);
    if (c.mix) box.appendChild(el('p', (c.mix.shops.length > 1 ? 'If you split your shop across ' + c.mix.shops.length + ' shops (each item where its price is lowest): ' + B.fmt(c.mix.total) + (c.mix.diff > 0 ? ', ' + B.fmt(c.mix.diff) + ' less than ' + mine + ' on the same items' : ', no lower than ' + mine) + '. This is not the headline: it means more than one trip or order.' : 'Each of these items has its lowest price at ' + N[c.mix.shops[0]] + ': ' + B.fmt(c.mix.total) + (c.mix.diff > 0 ? ', ' + B.fmt(c.mix.diff) + ' less than ' + mine + ' on the same items' : '') + '.'), 'meta'));
  }
  // Stage 5: the split of the list across two shops, shown only when the planner finds one that clears both thresholds.
  function renderSplit(box) {
    if (B.units(picks) < 2) return;
    var plan = B.splitPlan(data.list, data.prices, picks, opts, Date.now()), T = B.SPLIT;
    if (plan.kind === 'none' && plan.why === 'empty') return;
    box.appendChild(el('h3', 'Split between two shops'));
    if (plan.kind === 'none') {
      box.appendChild(el('p', plan.why === 'nowhole' ? 'No single shop prices every item on your list, so there is nothing fair to compare a split with.'
        : plan.why === 'nopair' ? 'No split across two shops comes to less than buying everything at one shop.'
        : 'No split comes to at least ' + T.minPercent + '% and ' + B.fmt(T.minSaving) + ' less than ' + N[plan.base.shop] + ' alone (' + B.fmt(plan.base.total) + ').' + B.splitBaseNote(plan), 'meta'));
      return;
    }
    var a = plan.shops[0], b = plan.shops[1];
    box.appendChild(el('p', 'Split: ' + B.itemsWord(plan.sides[a].length) + ' at ' + N[a] + ' and ' + plan.sides[b].length + ' at ' + N[b] + ': ' + B.fmt(plan.total) + '. That is ' + B.fmt(plan.saving) + ' (' + plan.percent + '%) less than all ' + B.itemsWord(plan.items) + ' at ' + N[plan.base.shop] + ' (' + B.fmt(plan.base.total) + ').' + B.splitBaseNote(plan), 'bk-mark'));
    var more = el('div'); box.appendChild(fold('split', 'The two lists', more)); box = more;
    box.appendChild(el('p', 'Shelf prices as read. Delivery, minimum spend and store choice are not included, and a split means two trips or two orders.' + (plan.left ? ' ' + B.itemsWord(plan.left) + ' without a price that counts today ' + (plan.left === 1 ? 'is' : 'are') + ' left out.' : ''), 'meta'));
    plan.shops.forEach(function (s) {
      var sub = plan.sides[s].reduce(function (t, x) { return t + x.p[s] * x.qty; }, 0);
      box.appendChild(el('h4', N[s] + ': ' + B.itemsWord(plan.sides[s].length) + ', ' + B.fmt(sub)));
      var ul = el('ul', null, 'bk-cmp');
      plan.sides[s].forEach(function (x) { ul.appendChild(el('li', x.qty + ' x ' + x.item.name + ': ' + B.fmt(x.p[s]) + ' each' + (x.m && x.m[s] ? ' (' + B.SCHEME[s] + ')' : ''))); });
      box.appendChild(ul);
    });
    var t = el('div', null, 'bk-actions'), msg = el('p', '', 'meta'); msg.setAttribute('role', 'status');
    var text = withNotes(B.toSplitText(data.list, data.prices, picks, opts, plan));
    t.appendChild(btn('Copy split list', 'btn-outline', function () { (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { msg.textContent = 'Copied.'; }, function () { msg.textContent = 'Could not copy: use Print split list instead.'; }); }));
    t.appendChild(btn('Print split list', 'btn-outline', function () { $('bk-printsheet').textContent = text; window.print(); }));
    box.appendChild(t); box.appendChild(msg);
  }
  function renderCompare() {
    var box = clear($('bk-compare'));
    if (ui.view !== 'compare') return;
    var r = B.compute(data.list, data.prices, picks, opts, Date.now()), date = B.shortDate(data.prices.readTo), basis = B.basisText(opts);
    box.appendChild(headLine(r) || markLine(r, date, basis));
    box.appendChild(cardsNode());
    if (r.common.length && r.common.length !== r.chosen.length) box.appendChild(el('p', 'On the ' + B.itemsWord(r.common.length) + ' priced at ' + B.allWord(S.length) + ' shops: ' + S.map(function (s) { return N[s] + ' ' + B.fmt(r.commonTotals[s]); }).join(', ') + '.'));
    var mm = memberLine(r); if (mm) box.appendChild(mm);
    renderUsual(box, date, basis);
    renderSplit(box);
    var o = el('div', null, 'bk-opts'); renderOptions(o); box.appendChild(fold('settings', 'Your usual shop, cards and sizes', o));
    var ul = el('ul', null, 'bk-cmp');
    B.lines(data.list, data.prices, picks, opts, Date.now()).forEach(function (l) {
      var li = el('li'); li.appendChild(el('strong', l.qty + ' x ' + l.item.name, 'bk-name'));
      li.appendChild(priceList(l.cells, l.low, l.item, l.qty)); ul.appendChild(li);
    });
    box.appendChild(fold('items', 'Every item at every shop', ul));
    box.appendChild(disclaimer());
    var row = el('div', null, 'bk-actions');
    row.appendChild(btn('Take your list to a shop', 'btn-primary', function () { go('list'); }));
    row.appendChild(btn('Back to basket', 'btn-outline', function () { go('trolley'); }));
    box.appendChild(row);
  }

  // ---- take your list to a shop: nothing is sent.
  function defaultHand(r) {
    if (ui.hand && S.indexOf(ui.hand) >= 0) return ui.hand;
    return null;                                                             // no shop is preselected: the visitor chooses one first
  }
  function common(t, msg) {   // buttons that do not depend on a shop
    var put = function (x, ok, bad) { (navigator.clipboard ? navigator.clipboard.writeText(x) : Promise.reject()).then(function () { msg.textContent = ok; }, function () { msg.textContent = bad; }); };
    t.appendChild(btn('Download CSV', 'btn-outline', function () { ev('basket-download-csv');
      var blob = new Blob(['﻿' + B.toCsv(data.list, data.prices, picks, opts)], { type: 'text/csv;charset=utf-8' }), a = el('a'); a.href = URL.createObjectURL(blob); a.download = 'basket-check-' + data.prices.readTo.slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    }));
    t.appendChild(btn('Copy link to my list', 'btn-outline', function () { ev('basket-copy-link'); put(location.origin + location.pathname + B.encodeShare(picks, opts), 'Link copied. Anyone with the link sees your list.', 'Could not copy the link.'); }));
  }
  // A text to copy for the visitor's own assistant: only at a shop where we have tried one (B.ASSISTANTS). Nothing is sent; the names are plain words and no recommendation.
  // After copying: one press to the assistant itself. Its address opens its app on a phone that has it (tried on 2 January 2027); the text can not go with it, so it is pasted there.
  function assistantLinks(shop) {
    var box = el('div', null, 'bk-actions'); box.hidden = true;
    B.assistantsAt(shop).forEach(function (a) { if (!a.open) return; var l = el('a', 'Open ' + a.name + ' and paste', 'btn btn-outline'); l.href = a.open; newTab(l); box.appendChild(l); });
    return box;
  }
  function assistantNode(shop) {
    var a = B.toAssistant(data.list, data.prices, picks, opts, shop); if (!a) return null;
    var t = B.assistantWords(shop), box = el('section', null, 'bk-assist'), go = assistantLinks(shop), h = el('h3', 'Your shopping assistant'), msg = el('p', '', 'bk-pastesay'), ol = el('ol'); h.id = 'bk-h-assist'; box.setAttribute('aria-labelledby', 'bk-h-assist'); msg.setAttribute('role', 'status'); box.appendChild(h);
    var b = btn('Copy for my shopping assistant', 'btn-primary', function () { ev('basket-copy-assistant'); (navigator.clipboard ? navigator.clipboard.writeText(a.text) : Promise.reject()).then(function () { msg.textContent = 'Copied: ' + plural(a.count, 'product') + (a.left ? '. ' + a.left + ' without a match ' + (a.left === 1 ? 'is' : 'are') + ' named at the end' : '') + '.'; go.hidden = false; }, function () { msg.textContent = 'Could not copy. Select the text below instead.'; d.open = true; }); });
    b.dataset.k = 'assist'; box.appendChild(b); box.appendChild(msg); box.appendChild(go);
    box.appendChild(el('p', 'An ordinary chat can\'t fill a basket. The assistant needs its own browser or access to yours.', 'meta'));
    [t.open, 'Paste the text. The text asks it to name what it can\'t find.', 'You need your own ' + N[shop] + ' account: sign in there yourself, at the first product. Check the basket before you pay.'].forEach(function (x) { ol.appendChild(el('li', x)); }); box.appendChild(ol);
    if (a.many) box.appendChild(el('p', 'This is a long list: ' + a.count + ' products. We tested ten, so an assistant may stop part of the way. Check that all are in the basket.', 'bk-pastesay'));
    box.appendChild(el('p', t.none + ' We never see your account or your basket. Amounts, prices and stock can differ; a minimum spend can apply.', 'meta'));
    var d = el('details', null, 'bk-fold'), pre = el('pre', a.text); d.appendChild(el('summary', 'See the text')); pre.tabIndex = 0; pre.setAttribute('role', 'region'); pre.setAttribute('aria-label', 'The text for your assistant'); d.appendChild(pre); box.appendChild(d); return box;
  }
  function renderHandoff() {
    var box = clear($('bk-handoff'));
    if (ui.view !== 'list') return;
    var r = B.compute(data.list, data.prices, picks, opts, Date.now()), shop = ui.hand = defaultHand(r), h = shop ? B.handoff(data.list, data.prices, picks, opts, shop) : null;
    box.appendChild(el('p', 'Nothing is added to a shop\'s basket from here. Choose a shop, then use the links to open each product on that shop\'s own website, or copy or print the list and shop from it. Some shops may not take online orders: check on the shop\'s own site. The shop\'s own price at the till or checkout is the one that counts.'));
    var fs = el('fieldset', null, 'bk-set'); fs.appendChild(el('legend', 'Shop for this list'));
    S.forEach(function (s) {
      var hh = B.handoff(data.list, data.prices, picks, opts, s), l = el('label', null, 'bk-pick'), i = el('input'); i.type = 'radio'; i.name = 'bk-hand'; i.id = 'bk-hand-' + s; i.checked = s === shop;
      i.addEventListener('change', function () { ui.hand = s; renderHandoff(); $('bk-hand-' + s).focus(); });
      l.appendChild(i); l.appendChild(document.createTextNode(' ' + N[s] + ': ' + (hh.complete ? (hh.of === 1 ? 'prices the 1 item, ' : 'prices all ' + hh.of + ' items, ') + B.fmt(hh.total) : hh.priced ? 'prices ' + hh.priced + ' of ' + hh.of + ' items; ' + B.fmt(hh.total) + ' for those ' + hh.priced + ' only' : 'not priced (prices none of these items)'))); fs.appendChild(l);
    });
    box.appendChild(fs);
    if (!shop) {
      box.appendChild(el('p', 'Choose a shop to see the list for it. Copy list, Print and the product links appear once you have.'));
      var t0 = el('div', null, 'bk-actions'), m0 = el('p', '', 'meta'); m0.setAttribute('role', 'status'); common(t0, m0); box.appendChild(t0); box.appendChild(m0);
      var back0 = el('div', null, 'bk-actions'); back0.appendChild(btn('Back to compare shops', 'btn-outline', function () { go('compare'); })); box.appendChild(back0);
      return;
    }
    var ul = el('ul', null, 'bk-hand');
    h.rows.forEach(function (rw) {
      var li = el('li'); li.appendChild(el('strong', rw.qty + ' x ' + rw.item.name, 'bk-name'));
      var d = el('div', null, 'meta');
      if (rw.counted) {
        var txt = rw.pin.name + (rw.pin.pack ? ', ' + rw.pin.pack : '') + ': ' + B.fmt(rw.ci.price) + ' each', flags = B.cellFlags(rw.ci, rw.item, shop, data.prices);
        if (rw.href) { var a = el('a', txt); a.href = rw.href; a.rel = 'noopener noreferrer nofollow'; a.target = '_blank'; a.addEventListener('click', function () { ev('basket-shop-link-opened'); }); d.appendChild(a); } else d.appendChild(document.createTextNode(txt));
        if (flags.length) d.appendChild(document.createTextNode(' (' + flags.join('; ') + ')'));
      } else d.appendChild(document.createTextNode('Not counted at ' + N[shop] + ': ' + (rw.ci.state === 'priced' ? rw.ci.note.join(' ') : rw.ci.text)));
      li.appendChild(d); ul.appendChild(li);
    });
    box.appendChild(ul);
    box.appendChild(el('p', (h.priced ? 'Total at ' + N[shop] + ' for ' + (h.of === 1 ? 'the 1 item' : 'the ' + h.priced + ' of ' + h.of + ' items') + ' it prices: ' + B.fmt(h.total) : N[shop] + ' prices none of these items: not priced') + '. Basis: ' + B.basisText(opts) + '. Prices read ' + B.shortDate(data.prices.readTo) + '.', 'bk-mark'));
    var t = el('div', null, 'bk-actions'), msg = el('p', '', 'meta'); msg.setAttribute('role', 'status');
    var put = function (s, ok, bad) { (navigator.clipboard ? navigator.clipboard.writeText(s) : Promise.reject()).then(function () { msg.textContent = ok; }, function () { msg.textContent = bad; }); };
    t.appendChild(btn('Copy list for ' + N[shop], 'btn-primary', function () { ev('basket-copy-list'); put(withNotes(B.toShopText(data.list, data.prices, picks, opts, shop)), 'Copied.', 'Could not copy: use Print my list instead.'); }));
    t.appendChild(btn('Print my list', 'btn-outline', function () { ev('basket-print-list'); $('bk-printsheet').textContent = withNotes(B.toShopText(data.list, data.prices, picks, opts, shop)); window.print(); }));
    common(t, msg);
    t.appendChild(btn('Clear my list', 'btn-outline', clearList));
    box.appendChild(t); box.appendChild(msg);
    var as = assistantNode(shop); if (as) box.appendChild(as);
    box.appendChild(disclaimer());
    var back = el('div', null, 'bk-actions'); back.appendChild(btn('Back to compare shops', 'btn-outline', function () { go('compare'); })); box.appendChild(back);
  }

  function renderAll() { renderViews(); renderHeader(); renderShops(); renderSteps(); renderShop(); renderTrolley(); renderDock(); renderCompare(); renderHandoff(); }

  function start(list, prices, photos) {
    data = { list: list, prices: prices, photos: photos && photos.items ? photos : null };
    B.setRemoved(list.removedShops, list.shops);           // the list file says which shops are shown; one taken out there is not shown anywhere on the page
    if (S.length < 2) { fail(); return; }
    index = B.buildIndex(list);
    var shared = B.decodeNamed(link || location.hash, list), look0 = opts.look, mine = picks, mineOpts = opts;
    if (!shared) link = null;
    ui.list = remember() ? kept().open : null;
    if (shared) {
      var mineList = ui.list, unlink = function (id) { var st = kept(); if (st.lists.length) { st.open = id; putKept(st); } };
      picks = shared.picks; opts = shared.opts; opts.look = look0; ui.list = null; ui.from = shared.name || null; if (mineList) unlink(null); if (ui.from) ui.view = 'trolley';
      if (B.units(mine) && remember()) ui.undo = { picks: mine, text: 'The list from the link is in your basket now, in place of yours.', keys: [], run: function () { opts = mineOpts; ui.from = null; ui.list = mineList; if (mineList) unlink(mineList); renderShops(); renderShop(); } };
    }
    if (!B.isChoice(opts.shop)) opts.shop = null;
    if (!shared && B.units(picks) && remember()) { ui.view = 'trolley'; ui.returned = true; }   // a return visit with a remembered list opens on the basket
    ['tesco', 'sainsburys'].forEach(function (s) { if (S.indexOf(s) < 0) opts.schemes[s] = false; });   // no member prices for a shop that is not shown
    if (shared) { var n = shared.unknown + shared.retired; if (n) { var w = $('bk-share-note'); w.hidden = false; w.textContent = n + ' item' + (n > 1 ? 's' : '') + ' in this link ' + (n > 1 ? 'are' : 'is') + ' no longer in our list and ' + (n > 1 ? 'were' : 'was') + ' left out.'; } }
    var q = $('bk-search');
    q.addEventListener('input', renderSuggest);
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!ui.sug) renderSuggest(); if (ui.sug) { e.preventDefault(); moveSuggest(e.key === 'ArrowDown' ? 1 : -1); } }
      else if (e.key === 'Escape' && ui.sug) { e.preventDefault(); closeSuggest(); }
      else if (e.key === 'Enter' && ui.sug && ui.act >= 0) { e.preventDefault(); pickSuggest(ui.sug[ui.act]); }
    });
    q.addEventListener('blur', closeSuggest);
    $('bk-searchform').addEventListener('submit', function (e) { e.preventDefault(); searchNow(); });
    if ($('bk-remember')) { $('bk-remember').addEventListener('change', save); $('bk-remember').addEventListener('change', renderDisplay); $('bk-remember').addEventListener('change', consentChanged); }
    if ($('bk-lists-btn')) { $('bk-lists-btn').addEventListener('click', function () { openLists(); }); $('bk-lists-btn').dataset.k = 'lists'; }
    window.addEventListener('storage', function (e) { if (e.key === LKEY) { renderTrolley(); if (onFront()) renderFront(); } });          // another tab changed the lists
    $('bk-sheet').addEventListener('click', function (e) { if (e.target === $('bk-sheet')) $('bk-sheet').close(); });          // a click beside the panel closes it, as Escape does
    document.addEventListener('click', function (e) { var d = $('bk-display'); if (d.open && !d.contains(e.target)) d.open = false; });
    $('bk-display').addEventListener('keydown', function (e) { if (e.key === 'Escape') { $('bk-display').open = false; $('bk-display').querySelector('summary').focus(); } });
    $('bk-sheet').addEventListener('close', function () { if (history.state && history.state.sheet) history.back(); });                 // closed by hand: its history step goes too
    window.addEventListener('popstate', goBack);
    places[0] = place(); try { history.replaceState(entry(), ''); } catch (e) { /* no history */ }
    q.placeholder = 'Search ' + list.items.length + ' items'; renderDisplay();
    $('bk-app').hidden = false;
    renderAll();
    if (ui.returned) save(true);            // the totals of this visit replace the ones from the last
    $('bk-status').textContent = '';
  }
  if (SHOP) { load(); ui.shown = perPage(); applyLook(); } if (SHOP && SMALL.addEventListener) SMALL.addEventListener('change', function () { applyLook(); if (data) renderShop(); });                      // the list and the display settings are read before the prices arrive, so the page does not change colour later
  function fail() { if (SHOP) $('bk-status').textContent = 'The prices could not be loaded just now. Please try again later.'; }
  // One request per file: a file asked for ahead of time is not asked for again.
  var held = {}, getText = function (u) { return held[u] || (held[u] = fetch(u, { credentials: 'omit', cache: 'no-cache' }).then(function (r) { return r.ok ? r.text() : Promise.reject(); })); };
  var get = function (u) { return getText(u).then(function (t) { return JSON.parse(t); }); };
  // the hex SHA-256 of a text, or a rejection when the browser cannot compute it.
  function sha256hex(t) {
    if (!(window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined')) return Promise.reject();
    return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
    });
  }
  if (SHOP) $('bk-status').textContent = 'Loading prices…';      // set here, not in the page, so a visitor without JavaScript never sees a loading message
  // The prices come as an index plus one file per aisle.
  // (its items say so, and never show a price or a zero).
  function loadPrices(list) {
    return get('/data/basket-pilot/index.json').then(function (idx) {
      if (!idx || idx.schema !== 2 || !idx.files || typeof idx.files !== 'object') return Promise.reject();
      var ids = Object.keys(idx.files).filter(function (id) { return /^[a-z][a-z-]*$/.test(id) && id !== 'index' && idx.files[id] && idx.files[id].file === id + '.json' && list.groups.some(function (g) { return g.id === id; }); });
      return Promise.all(ids.map(function (id) {
        // each aisle file is checked against the sha256 the index gives for it.
        return getText('/data/basket-pilot/' + id + '.json').then(function (t) {
          return sha256hex(t.replace(/\r\n/g, '\n')).then(function (h) {
            if (h !== idx.files[id].sha256) return null;
            var f = JSON.parse(t); return f && f.schema === 2 && f.aisle === id && f.cells && typeof f.cells === 'object' ? f : null;
          });
        }).catch(function () { return null; });
      })).then(function (fs_) {
        var prices = {}, missing = {}, any = false;
        Object.keys(idx).forEach(function (k) { if (k !== 'files' && k !== 'schema') prices[k] = idx[k]; });
        prices.schema = 1; prices.cells = {};
        list.groups.forEach(function (g) { if (idx.files[g.id] && ids.indexOf(g.id) < 0) missing[g.id] = true; });
        fs_.forEach(function (f, i) {
          if (!f) { missing[ids[i]] = true; return; }
          any = true; Object.keys(f.cells).forEach(function (n) { prices.cells[n] = f.cells[n]; });
        });
        if (!any) return Promise.reject();
        if (Object.keys(missing).length) prices.missing = missing;
        return prices;
      });
    }, function () {
      // No usable index. The single file is only the first 297 items once the aisle files exist.
      return get('/data/basket-pilot.json').then(function (p) {
        var missing = {}, cells = (p && p.cells) || {}, retired = {}; (list.retired || []).forEach(function (n) { retired[n] = true; });
        list.items.forEach(function (it) { if (!cells[it.n] && !retired[it.n]) missing[it.g] = true; });
        if (Object.keys(missing).length) p.missing = missing;
        return p;
      });
    });
  }
  // Asked for at once, beside the item list, so a phone does not wait for one file before it asks for the next. What is used is decided and checked in loadPrices.
  var quiet = function () { /* loadPrices deals with a file that did not come */ }, pics = SHOP ? get('/data/basket-photos.json').catch(function () { return null; }) : null;
  getText('/data/basket-pilot/index.json').then(function (t) { var idx = JSON.parse(t); Object.keys(idx.files).forEach(function (id) { if (/^[a-z][a-z-]*$/.test(id) && id !== 'index' && idx.files[id].file === id + '.json') getText('/data/basket-pilot/' + id + '.json').catch(quiet); }); }).catch(quiet);
  get('/data/basket-pilot-list.json').then(function (list) {
    return Promise.all([list, loadPrices(list), pics]);
  }).then(function (a) { if (SHOP) { start(a[0], a[1], a[2]); return; } data = { list: a[0], prices: a[1] }; B.setRemoved(a[0].removedShops, a[0].shops); if (S.length > 1) fillAbout(); }).catch(fail);
}).call(typeof window !== 'undefined' ? window : this);
