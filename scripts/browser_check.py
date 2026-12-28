"""End-to-end check in a real browser (headless Chrome via Playwright).

Builds must exist in ./dist. The app is served from a sub-path to prove that
the static build does not depend on being hosted at the site root.

  python3 scripts/browser_check.py [phase]
"""
import json, os, subprocess, sys, time, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = int(os.environ.get('PORT', '4391'))
BASE = f'http://localhost:{PORT}/some/sub/path/'
SHOTS = pathlib.Path(os.environ.get('SHOTS', '/tmp/shots'))
SHOTS.mkdir(parents=True, exist_ok=True)
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')

results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

def band(page, expr):
    return page.evaluate(f'(() => {{ const {{host, store, ui}} = window.__band; return {expr} }})()')

def main():
    server = subprocess.Popen(['node', 'scripts/serve.mjs', str(PORT), '/some/sub/path/'], cwd=ROOT, stdout=subprocess.DEVNULL)
    time.sleep(0.8)
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=CHROME, args=['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
            ctx = browser.new_context(viewport={'width': 1280, 'height': 820}, device_scale_factor=1)
            page = ctx.new_page()
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: errors.append(str(e)))
            import checks
            only = sys.argv[1] if len(sys.argv) > 1 else ''
            if only == 'desktop':
                checks.desktop(browser, BASE, SHOTS, check, band)
            elif only == 'menus':
                checks.menus(browser, BASE, SHOTS, check, band)
            elif only == 'basics':
                checks.basics(browser, BASE, SHOTS, check, band)
            elif only == 'extras':
                checks.extras(browser, BASE, SHOTS, check, band)
            elif only == 'more':
                checks.more(browser, BASE, SHOTS, check, band)
            elif only == 'lock':
                checks.lock(browser, ROOT, check)
            elif only == 'update':
                checks.update(browser, ROOT, check)
            elif only == 'update2':
                checks.update2(browser, BASE, SHOTS, check, band)
            elif only == 'jam':
                checks.jam(browser, BASE, SHOTS, check, band)
            elif only == 'small':
                checks.small(browser, BASE, check)
            elif only == 'keyboards':
                checks.keyboards(browser, BASE, SHOTS, check, band)
            elif only == 'strings':
                checks.strings(browser, BASE, SHOTS, check, band)
            elif only == 'winds':
                checks.winds(browser, BASE, SHOTS, check, band)
            elif only == 'editing':
                checks.editing(browser, BASE, SHOTS, check, band)
            elif only == 'letgo':
                checks.letgo(browser, BASE, SHOTS, check, band)
            elif only == 'guitar':
                checks.guitar(browser, BASE, SHOTS, check, band)
            elif only == 'sweep':
                checks.sweep(browser, BASE, check, band)
            elif only == 'fingers':
                checks.fingers(browser, BASE, check, band)
            elif only == 'rough':
                checks.rough(browser, BASE, SHOTS, check, band)
            elif only == '16':
                checks.sixteen(browser, BASE, check, band)
            elif only == '3':
                # phase 3 alone: start from an empty song
                page.goto(BASE)
                page.wait_for_selector('.start h1')
                page.get_by_role('button', name='Empty song').click()
                page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
                checks.phase3(page, SHOTS, check, band)
            else:
                checks.run(page, ctx, browser, BASE, SHOTS, check, band, errors)
            browser.close()
    finally:
        server.terminate()
    real = [e for e in errors if 'favicon' not in e]
    check('no console errors', not real, '; '.join(real[:4]))
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    sys.path.insert(0, str(ROOT / 'scripts'))
    main()
