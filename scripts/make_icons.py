"""Rasterize public/icon.svg into every PNG icon: the web app's, the iPhone and iPad app's, the desktop app's (dev utility)."""
import pathlib
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
svg = (root / 'public' / 'icon.svg').read_text()
PLACE = 'transform="translate(-216 45) scale(0.34)"'
assert PLACE in svg and 'rx="112"' in svg
# phones round the corners themselves: they get the picture right to the edge
square = svg.replace('rx="112"', 'rx="0"')
# Android may cut the icon to a circle: there the rat is smaller, so its ears and hand stay inside
masked = square.replace(PLACE, 'transform="translate(-134 87) scale(0.28)"')

JOBS = [
    ('public/icon-192.png', 192, svg, True),
    ('public/icon-512.png', 512, svg, True),
    ('public/icon-maskable-512.png', 512, masked, False),
    ('public/icon-180.png', 180, square, False),
    ('ios/MUSI/Assets.xcassets/AppIcon.appiconset/AppIcon.png', 1024, square, False),
    ('desktop/build/icon.png', 1024, svg, True),
]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for name, size, src, clear in JOBS:
        pg = b.new_page(viewport={'width': size, 'height': size})
        pg.set_content(f'<body style="margin:0;background:{"transparent" if clear else "#f6f2e8"}">{src.replace("<svg ", f"<svg width={size} height={size} ")}</body>')
        pg.screenshot(path=str(root / name), omit_background=clear)
        pg.close()
    b.close()
print('icons written')
