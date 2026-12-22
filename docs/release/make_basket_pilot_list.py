#!/usr/bin/env python3
"""One-off: turn the Basket session's pinned list (pinned-list-17nov.json) into the compact data/basket-pilot-list.json the page uses.

  python docs/release/make_basket_pilot_list.py PINNED_LIST.json [--out data/basket-pilot-list.json] [--version V] [--checked-on D]

The list changes only when a person re-pins an item (the page's method text says so). Item numbers `n` are permanent: never reused or
renumbered; a new item takes the next number, a retired item keeps its number (list "retired"). Display names are ours: the pinned
list has only slot ids. No network.

Stage 2 (growth to about 300 items, EAN audit field):
  numbering   an item whose slot id is already in the file being replaced keeps its number; a new slot takes the next free number
              (above every number ever used, including retired ones); a slot that is gone is added to "retired" with its number.
  name        a slot not in NAMES must carry its own display name in the pinned item ("name"): ours, plain, size included.
  ean         a cell's "ean" (a list of barcodes from the shop's own data) is kept as an audit field when every value is a valid
              GTIN-13 after normalisation (8, 12, 13 or 14 digits with a leading 0); invalid values are dropped, never guessed. Never kept
              for Aldi (its data carries none). The page logic does not use it.
  version     --version and --checked-on default to the values in the file being replaced (else 2026-11-17).

Two entries are never set here: they are carried over from the file being replaced (--out), because a person set them.
  removedShops  a shop taken off the page (docs/release/basket-remove-shop.js). It stays removed, and its product entries are left
                out of the new list too. To put a shop back, run basket-remove-shop.js --restore SHOP first, then this.
  statements    the page sentences switched on once a person confirmed them.
If the file being replaced exists but cannot be read, or its removedShops is not a list of our shops, nothing is written.
"""
import argparse
import json
import os
import re
import sys

SHOPS = ['aldi', 'asda', 'sainsburys', 'tesco']

GROUPS = [('dairy-eggs', 'Dairy and eggs'), ('bakery', 'Bakery'), ('meat', 'Meat'), ('fish', 'Fish'), ('fruit-veg', 'Fruit and vegetables'),
          ('cupboard', 'Cupboard'), ('frozen', 'Frozen'), ('drinks', 'Drinks'), ('household', 'Household'), ('personal-care', 'Personal care')]
NAMES = {
    'milk-semi-2l': 'Semi-skimmed milk, 2 litres', 'milk-whole-2l': 'Whole milk, 2 litres', 'milk-skimmed-2l': 'Skimmed milk, 2 litres',
    'butter-salted-250g': 'Salted butter, 250 g', 'cheddar-mature-400g': 'Mature cheddar, 400 g', 'cream-double-300ml': 'Double cream, 300 ml',
    'yogurt-natural-500g': 'Natural yogurt, 500 g', 'yogurt-greek-500g': 'Greek-style yogurt, 500 g', 'bread-white-800g': 'White sliced bread, 800 g',
    'bread-wholemeal-800g': 'Wholemeal sliced bread, 800 g', 'tortilla-wraps-8': 'Tortilla wraps, pack of 8', 'crumpets-6': 'Crumpets, pack of 6',
    'pitta-6': 'Pitta breads, pack of 6', 'chicken-breast-fillets-1kg': 'Chicken breast fillets, 1 kg', 'chicken-thighs-1kg': 'Chicken thighs, 1 kg',
    'whole-chicken-1.6kg': 'Whole chicken, about 1.6 kg', 'mince-beef-lean-500g': 'Lean beef mince, 500 g', 'sausages-pork-8': 'Pork sausages, pack of 8',
    'bacon-back-300g': 'Back bacon, 300 g', 'ham-wafer-thin-120g': 'Wafer-thin ham, 120 g', 'mince-lamb-500g': 'Lamb mince, about 500 g',
    'mince-turkey-500g': 'Turkey mince, 500 g', 'pork-loin-steaks-500g': 'Pork loin steaks, 480 g', 'salmon-fillets-240g': 'Salmon fillets, 240 g',
    'cod-fillets-240g': 'Cod fillets, about 250 g', 'smoked-salmon-100g': 'Smoked salmon, 100 g', 'fish-fingers-10': 'Fish fingers, pack of 10',
    'bananas-5': 'Bananas, pack of 5', 'apples-gala-6': 'Gala apples, pack of 6', 'easy-peelers-600g': 'Easy peelers, 500 to 600 g', 'lemons-4': 'Lemons, pack of 4',
    'carrots-1kg': 'Carrots, 1 kg', 'onions-brown-1kg': 'Brown onions, 1 kg', 'broccoli-350g': 'Broccoli, about 360 g', 'cucumber-1': 'Cucumber, one',
    'tomatoes-salad-6': 'Salad tomatoes, pack of 6', 'peppers-3': 'Peppers, pack of 3', 'mushrooms-closed-cup-250g': 'Closed cup mushrooms, 250 g',
    'spinach-baby-200g': 'Baby spinach, about 200 g', 'grapes-seedless-500g': 'Seedless grapes, 500 g', 'blueberries-150g': 'Blueberries, 150 g',
    'spaghetti-500g': 'Spaghetti, 500 g', 'penne-500g': 'Penne, 500 g', 'fusilli-500g': 'Fusilli, 500 g', 'rice-basmati-1kg': 'Basmati rice, 500 g',
    'rice-long-grain-1kg': 'Long grain rice, 1 kg', 'baked-beans-400g': 'Baked beans, 400 g', 'tomatoes-chopped-400g': 'Chopped tomatoes, 400 g',
    'sweetcorn-tin-340g': 'Sweetcorn, tin of about 325 g', 'kidney-beans-400g': 'Red kidney beans, 400 g', 'chickpeas-400g': 'Chickpeas, 400 g',
    'tomato-ketchup-460g': 'Tomato ketchup, about 550 g', 'mayonnaise-400g': 'Mayonnaise, 400 g', 'flour-plain-1.5kg': 'Plain flour, 1.5 kg',
    'sugar-granulated-1kg': 'Granulated sugar, 1 kg', 'sunflower-oil-1l': 'Sunflower oil, 1 litre', 'olive-oil-500ml': 'Olive oil, 500 ml',
    'porridge-oats-1kg': 'Porridge oats, 1 kg', 'cornflakes-500g': 'Cornflakes, 450 g', 'bran-flakes-500g': 'Bran flakes, 500 g', 'tea-bags-80': 'Tea bags, pack of 80',
    'coffee-instant-100g': 'Instant coffee, 95 g', 'honey-clear-340g': 'Clear honey, 340 g', 'peanut-butter-340g': 'Peanut butter, 340 g',
    'stock-cubes-chicken-12': 'Chicken stock cubes, pack of 12', 'soup-tomato-400g': 'Tomato soup, 400 g', 'digestive-biscuits-400g': 'Digestive biscuits, 400 g',
    'orange-juice-1l': 'Orange juice, 1 litre', 'apple-juice-1l': 'Apple juice, 1 litre', 'cola-2l': 'Cola, 2 litres', 'lemonade-2l': 'Lemonade, 2 litres',
    'water-still-6x2l': 'Still water, 6 x 2 litres', 'peas-frozen-900g': 'Frozen peas, 900 g to 1 kg', 'oven-chips-1.5kg': 'Oven chips, 1.5 kg',
    'ice-cream-vanilla-1l': 'Vanilla ice cream, 900 ml', 'pizza-margherita-350g': 'Margherita pizza, 245 g', 'toilet-roll-9': 'Toilet roll, pack of 9',
    'kitchen-roll-2': 'Kitchen roll, pack of 2', 'washing-up-liquid-500ml': 'Fairy original washing-up liquid, 320 ml', 'laundry-liquid-1.5l': 'Laundry liquid, 1.43 litres',
    'bin-bags-20': 'Bin bags, pack of 20', 'dishwasher-tabs-30': 'Dishwasher tablets, pack of 30', 'bleach-thick-750ml': 'Thick bleach, 750 ml',
    'fabric-conditioner-1.5l': 'Fabric conditioner, 1.56 litres', 'toothpaste-75ml': 'Toothpaste, 75 ml', 'shampoo-400ml': 'Shampoo, 375 ml',
    'deodorant-spray-150ml': 'Deodorant spray, 150 ml', 'hand-wash-250ml': 'Hand wash, 300 ml', 'baby-wipes-72': 'Baby wipes, pack of 60',
    'eggs-free-range-12': 'Free-range eggs, 12', 'eggs-free-range-6': 'Free-range eggs, 6', 'mince-beef-20pct-500g': 'Beef mince, 20% fat, 500 g',
    'tuna-chunks-brine-4x145g': 'Tuna chunks in brine, 4 x 145 g', 'jam-strawberry-454g': 'Strawberry jam, 454 g', 'bacon-streaky-300g': 'Streaky bacon, 300 g',
    'potatoes-white-2kg': 'White potatoes, 2 kg', 'avocado-single': 'Avocado, one', 'bolognese-sauce-500g': 'Bolognese sauce, about 500 g',
    'cheese-cheddar-slices-240g': 'Cheddar slices, about 250 g', 'fish-pie-mix-360g': 'Fish pie mix, about 350 g', 'sauce-bbq-460g': 'BBQ sauce, about 460 g', 'hash-browns-frozen-750g': 'Hash browns, about 750 g', 'british-fresh-medium-whole-chicken-1550g': 'British fresh medium whole chicken, about 1.55 kg',
    'butter-lurpak-slightly-salted-250g': 'Lurpak slightly salted spreadable (butter and rapeseed oil), 250 g', 'kingsmill-medium-sliced-bread-800g': 'Kingsmill 50/50 medium sliced bread, 800 g', 'lasagne-sheets-250g': 'Fresh lasagne sheets, about 250 g',
}


def _gtin13_ok(v):
    if len(v) != 13 or not (v.isascii() and v.isdigit()):
        return False
    t = sum(int(c) * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(v[:-1])))
    return (10 - t % 10) % 10 == int(v[-1])


def norm_ean(value):
    """One barcode to a valid GTIN-13 string, or None (as GroceryPricesActor src/normalise/ean.py)."""
    d = ''.join(c for c in str(value).strip() if c in '0123456789')
    if len(d) == 14:
        if d[0] != '0':
            return None
        d = d[1:]
    elif len(d) in (8, 12):
        d = d.zfill(13)
    return d if _gtin13_ok(d) else None


def eans(raw):
    out = []
    for v in (raw if isinstance(raw, list) else [raw] if raw else []):
        e = norm_ean(v)
        if e and e not in out:
            out.append(e)
    return out


def name_defect(name):
    """None if a display name is clean, else why not: a unit or pack word left dangling before the size (' g,' / ' x ml'), a lone letter, digits in the words."""
    base = name.rsplit(',', 1)[0]
    if re.search(r'(^|\s)(g|kg|ml|l|cl|ltr|x|pk|pack|packs|litre|litres|pint|pints)(\s|$)', base, re.I):
        return 'dangling unit or pack word'
    if re.search(r'\bx\s*(g|ml)\b', name, re.I):
        return 'x g / x ml'
    if re.search(r'\d', base):
        return 'digits in the words'
    return None


def label(q):
    """(code, extra) from the Basket session's quality text. s same product, o comparable own-label, v value-range own-label,
    d pack size differs (extra = percent), u product line unconfirmed (held, not counted)."""
    if q.startswith('same product'):
        return 's', None
    if q.startswith('same brand and size only'):
        return 'u', None
    m = re.search(r'pack size differs (\d+)%', q)
    if m:
        return 'd', int(m.group(1))
    if 'value-range' in q:
        return 'v', None
    if q.startswith('comparable own-label'):
        return 'o', None
    raise SystemExit(f'unknown quality label: {q!r}')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pinned')
    ap.add_argument('--out', default='data/basket-pilot-list.json')
    ap.add_argument('--version')
    ap.add_argument('--checked-on')
    ap.add_argument('--checked-items', type=int, help='how many items (in list order of numbers, the first N) a person checked line by line; default: carried over, else the size of the list being replaced')
    ap.add_argument('--sample-checked-on', help='YYYY-MM-DD: the day a person checked a sample of the items they had not checked line by line')
    a = ap.parse_args()
    src = json.load(open(a.pinned, encoding='utf-8'))
    order = {g: i for i, (g, _) in enumerate(GROUPS)}
    slots = [i['slot'] for i in src]
    if len(set(slots)) != len(slots):
        raise SystemExit('NOTHING WRITTEN. a slot id appears twice in the pinned list')
    missing = [i['slot'] for i in src if i['slot'] not in NAMES and not i.get('name')]
    if missing:
        raise SystemExit(f'no display name for: {missing}')
    bad_names = [(i['slot'], i['name'], name_defect(i['name'])) for i in src if i['slot'] not in NAMES and i.get('name') and name_defect(i['name'])]
    if bad_names:
        raise SystemExit(f'NOTHING WRITTEN. display names that look generated: {bad_names}')
    unknown_groups = sorted({i['category'] for i in src if i['category'] not in order})
    if unknown_groups:
        raise SystemExit(f'NOTHING WRITTEN. unknown group: {unknown_groups}')
    # carried over from the file being replaced: a regenerated list must never put a removed shop back
    removed, statements = [], {'storeSetting': True, 'dailyRead': False}
    old_n, old_retired, old = {}, [], {}
    if os.path.exists(a.out):
        try:
            old = json.load(open(a.out, encoding='utf-8'))
        except (OSError, ValueError) as e:
            raise SystemExit(f'NOTHING WRITTEN. {a.out} exists but cannot be read ({type(e).__name__}); its removedShops would be lost')
        removed = old.get('removedShops', [])
        if not isinstance(removed, list) or any(s not in SHOPS for s in removed) or len(set(removed)) != len(removed):
            raise SystemExit(f'NOTHING WRITTEN. {a.out}: removedShops is not a list of our shops')
        removed = [s for s in SHOPS if s in removed]
        if isinstance(old.get('statements'), dict):
            statements = old['statements']
        old_n = {i['id']: i['n'] for i in old.get('items', [])}
        old_retired = list(old.get('retired', []))
        if len(set(old_n.values())) != len(old_n) or set(old_n.values()) & set(old_retired):
            raise SystemExit(f'NOTHING WRITTEN. {a.out}: item numbers are not unique')
    used = list(old_n.values()) + old_retired
    next_n = max(used) + 1 if used else 0
    retired = sorted(set(old_retired) | {n for sid, n in old_n.items() if sid not in slots})
    if not old_n:                        # first build: numbers follow the pinned order, as before
        old_n = {sid: n for n, sid in enumerate(slots)}
        next_n = len(slots)
    items = []
    for it in src:
        if it['slot'] in old_n:
            n = old_n[it['slot']]
        else:
            n, next_n = next_n, next_n + 1
        cells = {}
        for c in it['cells']:
            if c['shop'] in removed:
                continue                      # a removed shop's product entries stay out
            code, extra = label(c['quality'])
            cell = {'id': str(c['id']), 'name': c['name'], 'pack': c.get('pack') or '', 'url': c['url'], 'q': code}
            if extra:
                cell['d'] = extra
            if c.get('size_value') and c.get('size_unit') in ('g', 'ml', 'ea'):
                cell['sz'] = c['size_value']
                cell['su'] = c['size_unit']
            e = eans(c.get('ean')) if c['shop'] != 'aldi' else []
            if e:
                cell['ean'] = e
            cells[c['shop']] = cell
        items.append({'n': n, 'id': it['slot'], 'g': it['category'], 'name': NAMES.get(it['slot']) or it['name'], 'kind': 's' if it['variant'] == 'same product' else 'o', 'cells': cells})
    items.sort(key=lambda x: (order[x['g']], x['n']))
    # sub-aisles (display grouping only; the rules are in basket-subgroups.json, the same ones basket-subgroups.js applies)
    rules = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'basket-subgroups.json'), encoding='utf-8'))
    for it in items:
        r = rules.get(it['g'])
        if isinstance(r, dict):
            it['s'] = next((x['id'] for x in r['subs'] if x['match'] and re.search(x['match'], it['id'])), r['fallback'])
    version = a.version or old.get('version') or '2026-11-17'
    checked = a.checked_on or old.get('checkedOn') or '2026-11-17'
    checked_items = a.checked_items or old.get('checkedItems') or (len(old.get('items', [])) or len(items))
    out = {'schema': 1, 'version': version,
           'groups': [dict({'id': g, 'name': n}, **({'subs': [{'id': x['id'], 'name': x['name']} for x in rules[g]['subs']]} if isinstance(rules.get(g), dict) else {})) for g, n in GROUPS],
           'shops': SHOPS,
           'checkedOn': checked, 'checkedOnSource': old.get('checkedOnSource') or 'Orchestrator message 08:15Z 17 Nov 2026: Russell approved the quality read; the record itself was not seen by the Data Website session',
           'retired': retired, 'items': items,
           'statements': statements,       # page sentences held back until a person confirms them (see build-basket-page.js)
           'removedShops': removed}        # a shop named here is off the page (docs/release/basket-remove-shop.js sets it)
    out['checkedItems'] = min(checked_items, len(items))      # the first N items by number were checked line by line by a person on checkedOn
    sample = a.sample_checked_on or old.get('sampleCheckedOn')
    if sample:
        out['sampleCheckedOn'] = sample
    with open(a.out, 'w', encoding='utf-8', newline='') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    print(f'{len(items)} items, {sum(len(i["cells"]) for i in items)} cells -> {a.out}' + (f'; removed shops kept out: {", ".join(removed)}' if removed else ''))


if __name__ == '__main__':
    sys.exit(main())
