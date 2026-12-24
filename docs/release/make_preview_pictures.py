"""Make assets/og-tables.png and assets/og-actors.png from assets/og.png.

    python -B docs/release/make_preview_pictures.py

Same picture, other words under the name. Needs Pillow and Windows' Segoe UI. Run by hand, only when og.png or a line below changes;
the lines must match the alt texts in docs/release/page-head.js.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ASSETS = Path(__file__).resolve().parents[2] / 'assets'
AREA = (300, 345, 1000, 430)          # the two lines of og.png, on the plain dark background
LINES = {
    'og-tables.png': ('Free tables and samples.', 'Each page names its source and its dates.'),
    'og-actors.png': ('Pay-per-use data Actors', 'on the Apify Store.'),
}


def main():
    base = Image.open(ASSETS / 'og.png').convert('RGB')
    assert base.size == (1200, 630)
    ground, font = base.getpixel((900, 300)), ImageFont.truetype('segoeui.ttf', 26)
    for name, lines in LINES.items():
        picture = base.copy()
        draw = ImageDraw.Draw(picture)
        draw.rectangle(AREA, fill=ground)
        for i, line in enumerate(lines):
            draw.text((310, 346 + 35 * i), line, font=font, fill=(215, 225, 235))
        picture.save(ASSETS / name, optimize=True)
        print(name, picture.size, (ASSETS / name).stat().st_size)


if __name__ == '__main__':
    main()
