/* "Paste your list" on the basket page: a visitor's own text is matched with the names, sizes and brands of our list. Everything happens in the browser: no request, no storage,
   nothing in an address. The matching comes first (pure functions, tested in Node), the panel after it. A wrong match is worse than none: whatever is not clear is asked, never assumed.
   Pasted text is only ever shown with textContent. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BasketPaste = factory();
})(this, function () {
  'use strict';
  var MAX_LINES = 100, MAX_TEXT = 20000, MAX_SHOWN = 80, MAX_OPTIONS = 8;

  function set(a) { var o = Object.create(null); a.forEach(function (w) { o[w] = 1; }); return o; }      // no inherited names: a visitor may write "constructor"

  // ---- reading the text: one entry per item, with the amount and the size taken out of the words
  var UNIT = { kg: ['g', 1000], g: ['g', 1], l: ['ml', 1000], ml: ['ml', 1], cl: ['ml', 10], pint: ['ml', 568], lb: ['g', 454] };
  var U = '(kgs?|kilos?|kilograms?|grams?|gms?|gr|g|millilitres?|ml|cl|litres?|liters?|ltrs?|lts?|l|pints?|pts?|lbs?)(?![a-z])', NUM = '(\\d+(?:[.,]\\d+)?|half an?|half|½)';
  function unit(u) { return UNIT[/^k/.test(u) ? 'kg' : /^m/.test(u) ? 'ml' : u === 'cl' ? 'cl' : /^lb/.test(u) ? 'lb' : /^g/.test(u) ? 'g' : /^p/.test(u) ? 'pint' : 'l']; }
  function number(s) { return /half|½/.test(s) ? 0.5 : +s.replace(',', '.'); }
  function size(n, u) { var x = unit(u); return { a: number(n) * x[1], u: x[0] }; }
  var COUNT = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12 };
  var BOX = '(tins?|cans?|packs?|packets?|pkts?|bottles?|bags?|boxes|box|jars?|cartons?|loaf|loaves|bunch|bunches|punnets?|tubs?|blocks?|heads?|trays?|multipacks?)';
  // Words for the form of a food. The food without them is another thing: "tinned carrots" are not carrots. plain: also asked when our name says it and the visitor did not.
  var FORMS = [{ id: 'tin', re: /\b(tins?|tinned|cans?|canned)\b/ }, { id: 'jar', re: /\bjars?\b/ }, { id: 'frozen', re: /\bfrozen\b/, plain: 1 }, { id: 'fresh', re: /\bfresh\b/, plain: 1 }, { id: 'dried', re: /\b(dried|dry)\b/, plain: 1 }, { id: 'powder', re: /\bpowder(ed)?\b/ }];
  function formsOf(s) { var o = Object.create(null); FORMS.forEach(function (f) { var m = f.re.exec(s); if (m) o[f.id] = m[0]; }); return o; }
  // A piece that is only a size or a number belongs to the piece before the comma: "Feta, 200 g".
  var ONLY_SIZE = new RegExp('^(about |approx\\.? |tin of |pack of |x ?)*(' + NUM + ' ?(x ' + NUM + ' ?)?' + U + '( tin)?( to .*| \\(.*\\))?|\\d+ x|\\d+( bulbs| cans| pack)?|one|one head|each|20% fat)$', 'i');
  function pieces(text) {
    var out = [];
    text = String(text || ''); if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT).replace(/[^\r\n;,]*$/, '');      // not half an item at the end
    text.split(/[\r\n;\u2028\u2029]+/).forEach(function (line) {
      var part = [];
      line.split(/,(?!\d)/).forEach(function (p) { p = p.replace(/\s+/g, ' ').trim(); if (!p) return; if (part.length && ONLY_SIZE.test(p)) part[part.length - 1] += ', ' + p; else part.push(p); });
      out = out.concat(part);
    });
    return out.filter(function (p) { return /[a-z0-9]/i.test(p) && !/^https?:/i.test(p); });
  }
  function parseLine(raw) {
    var e = { raw: raw.length > MAX_SHOWN ? raw.slice(0, MAX_SHOWN - 1) + '…' : raw, qty: 1, sure: false, count: 0, size: null, multi: 0, tin: false, pieces: false, forms: formsOf(raw.toLowerCase()) }, s = ' ' + raw.toLowerCase().replace(/[’‘`]/g, "'") + ' ', m;
    var take = function (re) { m = re.exec(s); if (m) s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length) + ' '; return m; };
    take(/^\s*(?:[-*•·–—☐☑✓]+|\[[ x]?\]|\d{1,2}[.)](?=\s))\s*/); take(/^\s*(?:\[[ x]?\]|☐)\s*/); take(/£\s*\d+(?:\.\d+)?/); s = s.replace(/[()\[\]"]/g, ' ');
    take(/,\s*(?:one|each|one head)\s*$/); e.full = s;
    if (take(new RegExp('(?:^|\\s)(\\d{1,2})\\s*[x×*]\\s*' + NUM + '\\s*-?' + U))) { e.multi = +m[1]; e.size = size(m[2], m[3]); }
    if (!e.multi && (take(/(?:^|\s)(\d{1,2})\s*[x×*](?=\s|[a-z])/) || take(/\s[x×*]\s*(\d{1,2})(?=\s)/) || take(/\s(\d{1,2})\s*[x×](?=\s*$)/))) { e.qty = +m[1]; e.sure = true; }
    if (!e.size && take(new RegExp('(?:^|\\s)' + NUM + '\\s*-?' + U))) { e.size = size(m[1], m[2]); take(new RegExp('\\sto ' + NUM + '\\s*' + U)); }
    if (take(/\s(?:half an?|half) dozen(?=\s)/)) e.count = 6;
    if (take(/\s(?:packs?|box|bag) of (?:about )?(\d{1,3})(?=\s)/) || take(/\s(\d{1,3})\s*-?(?:pack|pk|cans|tins|rolls|pieces)(?! of)(?=\s)/)) e.count = e.count || +m[1];
    if (!e.sure && !e.count) {
      if (take(/^\s*(\d{1,3})(?=\s)/)) e.bare = +m[1];
      else if (take(/^\s*(?:a )?(dozen|couple of|couple|an?|one|two|three|four|five|six|seven|eight|nine|ten)(?=\s)/)) e.bare = /^couple/.test(m[1]) ? 2 : COUNT[m[1]];
      else if (take(/[\s,](\d{1,3})\s*$/)) e.bare = +m[1];
    }
    if (take(new RegExp('^[\\s,]*' + BOX + '(?: of)?(?=\\s)')) || take(/\s(tins?|cans?|bottles?|cartons?|jars?|packets?|punnets?|loaf)\s*$/)) {                                           // "2 tins of tuna": the number counts tins
      e.tin = /^(tin|can)/.test(m[1]); if (e.bare) { e.qty = e.bare; e.sure = true; e.bare = 0; }
      if (!e.count && take(/^\s*(?:of )?(\d{1,3})(?=\s)/)) e.count = +m[1];
    }
    e.name = s.replace(/[\s,]+/g, ' ').trim(); e.qty = Math.max(1, e.qty); m = /([a-z]+)$/.exec(e.name); e.pieces = e.bare > 1 && !!m && stem(m[1]) !== m[1]; return e;
  }
  function parse(text) { var p = pieces(text); return { lines: p.slice(0, MAX_LINES).map(parseLine), left: Math.max(0, p.length - MAX_LINES), cut: String(text || '').length > MAX_TEXT }; }

  // ---- words: one form for singular and plural, and everyday names for what our list calls something else
  var SAME = [['yoghurt', 'yogurt'], ['yoghurts', 'yogurt'], ['hummus', 'houmous'], ['humous', 'houmous'], ['houmus', 'houmous'], ['(?:coke|coca cola) zero(?: sugar)?', 'coca cola zerosugar'], ['coke', 'coca cola'], ['toilet tissue', 'toilet roll'], ['toilet paper', 'toilet roll'], ['loo rolls?', 'toilet roll'], ['bog rolls?', 'toilet roll'],
    ['kitchen towels?', 'kitchen roll'], ['kitchen paper', 'kitchen roll'], ['mayo', 'mayonnaise'], ['tea ?bags?', 'tea'], ['cornflakes', 'corn flakes'], ['spuds', 'potatoes'], ['veg', 'vegetables'], ['oj', 'orange juice'], ['minced', 'mince'], ['bolognaise', 'bolognese'], ['spag bol', 'spaghetti bolognese'],
    ['bin liners?', 'bin bags'], ['sanitary pads?', 'sanitary towels'], ['fairy liquid', 'fairy washing up liquid'], ['washing up liquid', 'washingupliquid'], ['ketchup', 'tomato ketchup'], ['tomato tomato', 'tomato'], ['self rising', 'self raising'], ['philly', 'philadelphia'], ['breads', 'bread'], ['semi skim(?:med)?', 'semiskimmed'], ['sour cream', 'soured cream'],
    // two words that are one thing: butter is not in "peanut butter", nor milk in "Dairy Milk"
    ['peanut butter', 'peanutbutter'], ['butter beans?', 'butterbeans'], ['ice creams?', 'icecream'], ['cream crackers?', 'creamcrackers'], ['salad cream', 'saladcream'], ['cream cheese', 'creamcheese'], ['dr pepper', 'drpepper'], ['(evaporated|condensed|malted|dairy|coconut|almond|oat|soya|goats?) milk', '$1milk'],
    ['milk chocolate', 'milkchocolate'], ['(hand|face|shaving|body) cream', '$1cream'], ['corned beef', 'cornedbeef'], ['macaroni cheese', 'macaronicheese'], ['pies', 'pie']];
  // What a name does not say but everybody knows: these are kinds of pasta and of cheese. Good for an option, never enough for a match.
  var KIND = { spaghetti: 'pasta', penne: 'pasta', fusilli: 'pasta', macaroni: 'pasta', farfalle: 'pasta', tagliatelle: 'pasta', cheddar: 'cheese', feta: 'cheese', halloumi: 'cheese', mozzarella: 'cheese', leicester: 'cheese', brie: 'cheese', edam: 'cheese' };
  // Close, but not the same thing: the visitor is asked.
  var LOOSE = [['satsumas?|clementines?|mandarins?|tangerines?', 'easy peelers'], ['brown bread', 'wholemeal bread'], ['tinned tomato(es)?', 'chopped tomatoes'], ['tinned tuna', 'tuna chunks'], ['sparkling water|fizzy water', 'mineral water'], ['washing powder|laundry detergent|detergent', 'washing powder']];
  var SKIP = set('and of in with the for a an some please x my any few n about to'.split(' '));
  var PLAIN = set('sliced original british can bottle multipack taste pack'.split(' '));                                             // words of a name that change nothing
  var EASY = set('free range closed cup wafer thin table clear thick'.split(' '));                                                           // and words that are fine when nothing else fits
  var FORM = set('fillet chunk floret slice baton breast thigh wing drumstick cube pot bag multipack spread can bottle sheet pod capsule'.split(' '));   // the word before these names the food
  function stem(w) {
    if (w.length < 4 || /(ss|us|is)$/.test(w)) return w; if (w === 'loaves') return 'loaf';
    return /ies$/.test(w) ? w.slice(0, -3) + 'y' : /oes$|(s|x|ch|sh)es$/.test(w) && !/(cheeses|houses)$/.test(w) ? w.slice(0, -2) : /s$/.test(w) ? w.slice(0, -1) : w;
  }
  function plainText(B, s) {
    var t = B.norm(String(s).replace(/['’]/g, ''));
    SAME.forEach(function (x) { t = t.replace(new RegExp('\\b(?:' + x[0] + ')\\b', 'g'), x[1]); }); return t;
  }
  function tokens(t) { return t.split(' ').filter(function (w) { return w && !SKIP[w]; }); }

  // The size of one of our items, from the last part of its name.
  function itemSize(t) {
    var m;
    if (/ to /.test(t)) { m = /([\d.]+)\s*(g|kg|ml|litres?)? to ([\d.]+)\s*(g|kg|ml|litres?)/.exec(t); if (m) { var hi = size(m[3], m[4]); return { lo: size(m[1], m[2] || m[4]).a, a: hi.a, u: hi.u }; } }
    if ((m = /(\d+) x ([\d.]+) (g|kg|ml|litres?)/.exec(t))) { var o = size(m[2], m[3]); return { a: o.a * +m[1], u: o.u, n: +m[1], each: o.a }; }
    if ((m = /([\d.]+) (kg|g|ml|litres?)\b/.exec(t))) return size(m[1], m[2]);
    if (/^one\b/.test(t)) return { a: 1, u: 'ea' };
    return (m = /(\d+)/.exec(t)) ? { a: +m[1], u: 'ea' } : null;
  }
  function near(a, b) { return Math.abs(a - b) <= 0.08 * b; }
  // true = the size the visitor wrote, false = another one, null = they wrote none (or one that can not be held against this item)
  function fits(e, z) {
    if (e.size) { if (!z || z.u !== e.size.u) return false; if (e.multi && z.n) return z.n === e.multi && near(z.each, e.size.a); return z.lo ? e.size.a >= z.lo * 0.95 && e.size.a <= z.a * 1.05 : near(e.size.a, z.a) || near(e.size.a * (e.multi || 1), z.a); }
    var n = e.count || e.bare; if (!n) return null;
    return z && z.u === 'ea' && z.a === n ? true : e.count ? false : null;
  }
  // How many packs of this item the line asks for.
  function amount(B, e, z) {
    var q = e.qty, r, per = z && z.can ? (z.u === 'ea' ? z.a : Math.round(z.a / 330)) : 0;
    if (per > 1 && !e.count && (e.forms.tin || (e.size && e.size.u === 'ml' && e.size.a <= 500))) return Math.max(1, Math.min(B.MAX_QTY, Math.ceil((e.multi || e.qty) / per)));      // the line counts cans, our item is a pack of them
    if (e.multi) q = z && ((z.n === e.multi && near(z.each, e.size.a)) || near(e.size.a * e.multi, z.a)) ? 1 : e.multi;
    if (e.size && z && z.u === e.size.u && !(z.lo && fits(e, z))) { r = e.size.a / z.a; if (Math.round(r) > 1 && near(r, Math.round(r))) q *= Math.round(r); }
    else if (e.count && z && z.u === 'ea') q *= Math.ceil(e.count / z.a);
    else if (e.bare) q = z && z.u === 'ea' ? Math.ceil(e.bare / z.a) : e.pieces && z ? 1 : e.bare;
    return Math.max(1, Math.min(B.MAX_QTY, q));
  }

  // ---- our list, made ready once; shops: the shops shown, an item without a product at any of them is left out
  function prepare(list, B) {
    var vocab = Object.create(null), items = list.items.filter(function (it) { return B.SHOPS.some(function (s) { return !!it.cells[s]; }); }).map(function (it) {
      var np = B.nameParts(it.name), t = plainText(B, np[0]), brand = tokens(plainText(B, B.brandOf(it))).map(stem), all = tokens(t), own = all.map(stem), main = tokens(t.split(/ (?:in|with|for) /)[0]).map(stem), h = {}, i = main.length - 1;
      h[main[i]] = 1; while (i > 0 && FORM[main[i]]) h[main[--i]] = 1;
      var z = itemSize(np[1]), forms = formsOf(it.name.toLowerCase()); if (z && forms.tin && (z.u === 'ea' || z.a >= 1000)) z.can = true;
      own.concat(brand).forEach(function (w) { vocab[w] = 1; });
      return { it: it, raw: set(all), t: set(own), bare: own.filter(function (w) { return !PLAIN[w]; }), brand: set(brand), kind: main.map(function (w) { return h[w] ? KIND[w] : 0; }).filter(Boolean)[0] || '', named: brand.length > 0, heads: h, forms: forms, size: z, shops: B.SHOPS.filter(function (s) { return !!it.cells[s]; }).length };
    });
    var names = Object.create(null); items.forEach(function (x) { names[B.norm(x.it.name)] = x.it; names[B.norm(x.it.name.replace(/, (one|one head)$/, ''))] = x.it; });
    return { items: items, vocab: vocab, names: names };
  }
  function distance(a, b) {
    var p = [], i, j; for (j = 0; j <= b.length; j++) p[j] = j;
    for (i = 1; i <= a.length; i++) { var d = p[0]; p[0] = i; for (j = 1; j <= b.length; j++) { var k = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, d + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)); d = k; } }
    return p[b.length];
  }
  // A word that is on no item, as the one word of our list it is closest to; '' when there is none or more than one.
  function spelt(w, vocab) {
    if (w.length < 5) return ''; var most = w.length > 7 ? 2 : 1, hit = [], low = most + 1;
    Object.keys(vocab).forEach(function (v) { if (v.charAt(0) !== w.charAt(0) || Math.abs(v.length - w.length) > most) return; var d = distance(w, v); if (d < low) { low = d; hit = [v]; } else if (d === low) hit.push(v); });
    return low <= most && hit.length === 1 ? hit[0] : '';
  }

  // One line against our list. kind: 'found' (one clear item), 'choose' (the visitor picks one, or none), 'none'.
  // why, for 'choose': 'several', 'size' (we have it in another size only), 'near' (not exactly this on our list).
  function matchLine(B, ix, e) {
    var t = plainText(B, e.name), loose = false, full = B.norm(e.full).replace(/^(\d{1,2}) x /, '');
    if (ix.names[full]) return { raw: e.raw, kind: 'found', item: ix.names[full], qty: Math.min(B.MAX_QTY, full === B.norm(e.full) ? 1 : Math.max(1, +/^\d+/.exec(B.norm(e.full))[0])), options: [] };      // one of our own names, copied as it stands
    if (e.tin) t = 'tinned ' + t;
    LOOSE.forEach(function (x) { var u = t.replace(new RegExp(x[0].charAt(0) === '^' ? x[0] : '\\b(?:' + x[0] + ')\\b'), x[1]); if (u !== t) { t = u; loose = true; } });
    t = t.replace(/^(tinned|canned) /, '');
    var raw = tokens(t), q = raw.map(stem).map(function (w) { if (ix.vocab[w]) return w; var s = spelt(w, ix.vocab); if (s) loose = true; return s || w; });
    var out = { raw: e.raw, kind: 'none', options: [] }; if (!q.length) return out;
    var Q = set(q), head = q[q.length - 1], n = Object.keys(Q).length;
    var has = function (x, w) { return x.t[w] || x.brand[w]; }, opts = [], byKind = false;
    ix.items.forEach(function (x) {
      var k = x.kind && Q[x.kind] && !has(x, x.kind), hit = Object.keys(Q).filter(function (w) { return has(x, w); }).length + (k ? 1 : 0); if (!hit) return; if (k) byKind = true;
      var extra = x.bare.filter(function (w) { return !Q[w]; });
      opts.push({ x: x, all: hit === n, hit: hit, strong: k || Object.keys(x.heads).some(function (w) { return Q[w]; }) || !x.bare.filter(function (w) { return !Q[w]; }).length, exact: hit === n && !extra.length && !k, extra: extra, fit: fits(e, x.size), headHit: k || !!x.heads[head] || (q.length === 1 && !!x.t[head]), word: raw.length === 1 && !!x.raw[raw[0]] });
    });
    var every = opts.filter(function (o) { return o.all; }), strong = every.filter(function (o) { return o.strong; }), exact = every.filter(function (o) { return o.exact; }), right = function (o) { return o.fit !== false; }, one = null;
    var clear = exact.filter(right), bySize = exact.filter(function (o) { return o.fit === true; }); if (bySize.length) clear = bySize;
    if (clear.length === 1) {
      // a brand that the visitor did not write, or the same word in another aisle, is asked when there is anything else it could be
      var o1 = clear[0], other = strong.filter(function (o) { return o !== o1 && (o.fit !== false || o1.fit === null); });
      if (!(o1.x.named && !Object.keys(o1.x.brand).some(function (w) { return Q[w]; }) && other.length) && !(other.some(function (o) { return o.x.it.g !== o1.x.it.g; }) && raw.length === 1 && !o1.word)) one = o1;
    } else if (!exact.length) {
      var sized = strong.filter(function (o) { return o.fit === true; }), easy = (sized.length ? sized : strong.filter(right)).filter(function (o) { return o.extra.every(function (w) { return EASY[w]; }); });
      if (easy.length === 1 && (strong.length === 1 || sized.length === 1)) one = easy[0];
    }
    if (byKind && one && !one.exact) one = null;
    var unsaid = Object.keys(e.forms), said = function (o) { return unsaid.every(function (f) { return o.x.forms[f]; }); };
    if (one && !loose) {
      if (!said(one)) { out.why = 'form'; out.word = e.forms[unsaid.filter(function (f) { return !one.x.forms[f]; })[0]]; one = null; }
      else if (FORMS.some(function (f) { return one.x.forms[f.id] && !e.forms[f.id] && (f.plain || (f.id === 'tin' && strong.length > 1)); })) one = null;
      else if (e.pieces && one.x.size && one.x.size.u !== 'ea') { out.why = 'pieces'; one = null; }
    }
    if (one && !loose) { out.kind = 'found'; out.item = one.x.it; out.qty = amount(B, e, one.x.size); return out; }
    var list = strong.length ? strong : every;
    if (strong.length && strong.length < MAX_OPTIONS) { var at = set(strong.map(function (o) { return o.x.it.g + '/' + o.x.it.s; })); list = strong.concat(every.filter(function (o) { return !o.strong && at[o.x.it.g + '/' + o.x.it.s]; })); }
    if (!list.length && ix.vocab[head]) { list = opts.filter(function (o) { return o.headHit && n - o.hit <= 2; }); var top = Math.max.apply(null, list.map(function (o) { return o.hit; })); list = list.filter(function (o) { return o.hit === top; }); if (list.length) out.why = 'near'; }
    if (!list.length) return out;
    var rank = function (o) { return [said(o) ? 0 : 1, o.fit === true ? 0 : o.fit === null ? 1 : 2, o.exact ? 0 : 1, o.strong ? 0 : 1, o.extra.length, -o.x.shops]; };
    list.sort(function (a, b) { var x = rank(a), y = rank(b); for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return a.x.it.n - b.x.it.n; });
    // an item of another aisle with many more words in its name is not what was meant
    var least = Math.min.apply(null, list.map(function (o) { return o.extra.length; })), g = list[0].x.it.g; list = list.filter(function (o) { return o.x.it.g === g || o.extra.length <= least + 1; });
    out.kind = 'choose'; out.why = out.why || (loose ? 'near' : list.every(function (o) { return o.fit === false; }) ? 'size' : 'several');
    out.options = list.slice(0, MAX_OPTIONS).map(function (o) { return { item: o.x.it, qty: amount(B, e, o.x.size) }; }); return out;
  }
  function match(B, list, text) { var p = parse(text), ix = prepare(list, B); return { left: p.left, cut: p.cut, rows: p.lines.map(function (e) { return matchLine(B, ix, e); }) }; }

  // ---- the panel. c is what the page lends it: its helpers, its list, and the two things that change something (add, keep).
  function open(c) {
    var B = c.B, el = c.el, btn = c.btn, plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
    var label = function (it) { var b = B.brandOf(it); return it.name + (b ? ' (' + b + ')' : ''); };
    c.openSheet('Paste your list', function (box, close) {
      var body = el('div'), text = ''; box.appendChild(body);
      var clear = function () { while (body.firstChild) body.removeChild(body.firstChild); };
      var ask = function (message) {
        clear();
        var l = el('label', 'One item on each line, or commas between them.'), t = el('textarea'), say = el('p', message || '', 'bk-pastesay'); l.htmlFor = t.id = 'bk-paste'; t.rows = 9; t.value = text; t.placeholder = '2 x milk\n6 eggs\n500g pasta'; t.autocomplete = 'off'; t.spellcheck = false; say.setAttribute('role', 'status');
        body.appendChild(l); body.appendChild(t);
        var go = btn('Find these items', 'btn-primary', function () { text = t.value; if (!parse(text).lines.length) { say.textContent = 'Type or paste at least one item first.'; t.focus(); return; } show(match(B, c.list, text)); }); go.id = 'bk-pastego';
        var row = el('div', null, 'bk-actions'); row.appendChild(go); body.appendChild(row); body.appendChild(say); body.appendChild(el('p', 'Matched here in your browser. Your text is not sent anywhere.', 'meta')); setTimeout(function () { t.focus(); }, 0);
      };
      var show = function (r) {
        clear();
        var rows = r.rows.map(function (x) { return { x: x, item: x.item || null, qty: x.qty || (x.options[0] || {}).qty || 1 }; }), kinds = { found: [], choose: [], none: [] }, add, say = el('p', '', 'bk-pastesay'), form = el('div');
        rows.forEach(function (w) { kinds[w.x.kind].push(w); }); say.setAttribute('role', 'status');
        var chosen = function () { return rows.filter(function (w) { return w.item && w.qty > 0; }); }, rest = function () { return rows.filter(function (w) { return !w.item; }).map(function (w) { return w.x.raw; }); };
        var picks = function () { var p = {}; chosen().forEach(function (w) { p[w.item.n] = Math.min(B.MAX_QTY, (p[w.item.n] || 0) + w.qty); }); return p; };
        var count = function () { add.textContent = 'Add to this trolley (' + Object.keys(picks()).length + ')'; };
        var head = el('h3', kinds.found.length + ' found, ' + kinds.choose.length + ' to choose, ' + kinds.none.length + ' not on our list'); head.tabIndex = -1; body.appendChild(head);
        if (r.cut) body.appendChild(el('p', 'We read the first 20,000 characters, at most ' + MAX_LINES + ' items. The rest was left out.', 'bk-pastesay'));
        else if (r.left) body.appendChild(el('p', 'We read the first ' + MAX_LINES + ' items. ' + r.left + ' more were left out.', 'bk-pastesay'));
        var howMany = function (w, name) {
          var s = el('select'); s.setAttribute('aria-label', 'How many: ' + name); for (var i = 0; i <= B.MAX_QTY; i++) { var o = el('option', String(i)); o.value = String(i); s.appendChild(o); }
          s.value = String(w.qty); s.addEventListener('change', function () { w.qty = +s.value; count(); }); return s;
        };
        var part = function (title, list, draw) { if (!list.length) return; body.appendChild(el('h4', title + ' (' + list.length + ')')); var ul = el('ul', null, 'bk-pasted'); list.forEach(function (w) { var li = el('li'); draw(li, w); ul.appendChild(li); }); body.appendChild(ul); };
        part('Found', kinds.found, function (li, w) {
          li.appendChild(c.thumb(w.item)); var m = el('div', null, 'bk-body'); m.appendChild(el('strong', label(w.item))); m.appendChild(el('div', 'You wrote: ' + w.x.raw, 'meta')); li.appendChild(m); li.appendChild(howMany(w, w.item.name));
        });
        var cr = c.credit(kinds.found.map(function (w) { return w.item; })); if (cr) body.appendChild(cr);
        part('Choose', kinds.choose, function (li, w) {
          var m = el('div', null, 'bk-body'), s = el('select', null, 'bk-which'), q = howMany(w, w.x.raw), o = el('option', 'Choose, or leave out'); m.appendChild(el('strong', w.x.raw));
          if (w.x.why === 'near') m.appendChild(el('div', 'Not exactly this on our list. The nearest:', 'meta')); if (w.x.why === 'form') m.appendChild(el('div', 'Our name does not say "' + w.x.word + '":', 'meta')); if (w.x.why === 'pieces') m.appendChild(el('div', 'Our pack is given by weight. Choose how many packs:', 'meta')); if (w.x.why === 'size') m.appendChild(el('div', 'On our list in another size:', 'meta'));
          s.setAttribute('aria-label', 'Which item: ' + w.x.raw); o.value = ''; s.appendChild(o);
          w.x.options.forEach(function (p, i) { var e = el('option', label(p.item)); e.value = String(i); s.appendChild(e); });
          q.disabled = true; s.addEventListener('change', function () { var p = w.x.options[s.value]; w.item = p && s.value !== '' ? p.item : null; if (w.item) { w.qty = p.qty; q.value = String(p.qty); } q.disabled = !w.item; count(); });
          m.appendChild(s); li.appendChild(m); li.appendChild(q);
        });
        part('Not on our list', kinds.none, function (li, w) { li.appendChild(el('span', w.x.raw)); });
        if (kinds.none.length) body.appendChild(el('p', 'Kept as a note in your trolley for this visit.', 'meta'));
        add = btn('', 'btn-primary', function () { if (!chosen().length) { say.textContent = 'Choose at least one item first.'; return; } c.add(picks(), rest(), close); });
        var act = el('div', null, 'bk-actions'), foot = el('div', null, 'bk-pasteact'); foot.appendChild(add); foot.appendChild(say);
        act.appendChild(btn('Keep as a new list', 'btn-outline', function () { if (!chosen().length) { say.textContent = 'Choose at least one item first.'; return; } keepForm(); }));
        act.appendChild(btn('Change the text', 'btn-outline', function () { ask(); }));
        // a list of its own in My lists; the trolley stays as it is
        var keepForm = function () {
          while (form.firstChild) form.removeChild(form.firstChild);
          var f = el('form', null, 'bk-keepform'), l = el('label', 'Name of the new list:'), i = el('input'), k = btn('Keep', 'btn-primary', function () { }), tick = null; k.type = 'submit'; i.type = 'text'; i.maxLength = B.LISTS.name; i.autocomplete = 'off'; l.htmlFor = i.id = 'bk-pastename';
          f.appendChild(l); f.appendChild(i); f.appendChild(k);
          if (!c.remember()) { var tl = el('label', null, 'bk-allow'); tick = el('input'); tick.type = 'checkbox'; tl.appendChild(tick); tl.appendChild(document.createTextNode(' Remember my list and settings on this device')); f.appendChild(tl); }
          f.addEventListener('submit', function (e) {
            e.preventDefault(); if (tick && !tick.checked) { say.textContent = 'Lists are kept only in this browser, and only if you tick the box.'; tick.focus(); return; }
            if (tick) { c.setRemember(true); f.removeChild(tl); tick = null; }
            var a = c.keep(i.value, picks()); if (typeof a === 'string') { say.textContent = a; i.focus(); return; }
            clear(); var done = el('p', 'Kept in My lists: "' + a.name + '".' + (rest().length ? ' It holds our items only: ' + plural(rest().length, 'line') + ' of your text ' + (rest().length === 1 ? 'is' : 'are') + ' not in it.' : '')); done.tabIndex = -1; body.appendChild(done);
            var x = el('div', null, 'bk-actions'); x.appendChild(btn('Open it', 'btn-primary', function () { c.openKept(a.id); })); x.appendChild(btn('Close', 'btn-outline', close)); body.appendChild(x); done.focus();
          });
          form.appendChild(f); i.focus();
        };
        body.appendChild(act); body.appendChild(form); body.appendChild(foot); count(); head.focus();
      };
      ask();
    });
  }

  return { open: open, MAX_LINES: MAX_LINES, pieces: pieces, parseLine: parseLine, parse: parse, prepare: prepare, matchLine: matchLine, match: match, itemSize: itemSize, stem: stem };
});
