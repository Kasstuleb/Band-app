"""Rasterize public/icon.svg into the PNG icons the manifest needs (dev utility)."""
import re, sys, pathlib
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent / 'public'
svg = (root / 'icon.svg').read_text()
inner = re.search(r'<g>(.*)</g>', svg, re.S).group(1)
maskable = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#1b1a20"/><g transform="translate(64 64) scale(0.75)">{inner}</g></svg>'
apple = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#1b1a20"/><g transform="translate(26 26) scale(0.9)">{inner}</g></svg>'

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for name, size, src in [('icon-192.png', 192, svg), ('icon-512.png', 512, svg), ('icon-maskable-512.png', 512, maskable), ('icon-180.png', 180, apple)]:
        pg = b.new_page(viewport={'width': size, 'height': size})
        pg.set_content(f'<body style="margin:0;background:transparent">{src.replace("<svg ", f"<svg width={size} height={size} ")}</body>')
        pg.screenshot(path=str(root / name), omit_background=True)
        pg.close()
    b.close()
print('icons written')
