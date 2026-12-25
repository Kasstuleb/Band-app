"""A short run in WebKit, the engine behind Safari: the app starts, a beat can be made and heard, menus and labels work.
WebKit on Linux is not Safari on a Mac or an iPad, but it is the same engine and catches what only that engine trips on."""
import subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent
PORT = 4191
BASE = f'http://localhost:{PORT}/some/sub/path/'
results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))
def band(page, expr):
    return page.evaluate(f'(() => {{ const {{host, store, ui}} = window.__band; return {expr} }})()')
def peak(page, index, secs):
    best = 0
    t0 = time.time()
    while time.time() - t0 < secs:
        best = max(best, page.evaluate(f'Math.max(window.__band.host.peaks[{index}] || 0, window.__band.host.peaks[{index + 1}] || 0)'))
        time.sleep(0.05)
    return best
server = subprocess.Popen(['node', 'scripts/serve.mjs', str(PORT), '/some/sub/path/'], cwd=ROOT, stdout=subprocess.DEVNULL)
time.sleep(0.8)
try:
    with sync_playwright() as p:
        b = p.webkit.launch()
        page = b.new_page(viewport={'width': 1280, 'height': 820})
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        page.goto(BASE)
        page.wait_for_selector('.start h1')
        ua = page.evaluate('navigator.userAgent')
        page.get_by_role('button', name='Empty song').click()
        try:
            page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
            started = True
        except Exception:
            started = False
        check('webkit: the app starts and its audio engine loads', started, ua[-40:])
        if not started:
            print('errors:', errs[:5])
            sys.exit(1)
        state = band(page, 'host.ctx.state')
        page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
        band(page, 'ui.set({panel: "editor"})')
        page.wait_for_selector('.seq-grid')
        sc = page.locator('.seq-scroll').bounding_box()
        last = page.get_by_role('button', name='Kick step 16', exact=True).bounding_box()
        check('webkit: the drum grid fills the width', sc['x'] + sc['width'] - (last['x'] + last['width']) < 20, f"{sc['x'] + sc['width'] - (last['x'] + last['width']):.0f} px left over")
        for nm in ['Kick step 1', 'Kick step 9', 'Snare step 5', 'Snare step 13', 'Closed Hat step 3', 'Closed Hat step 11']:
            page.get_by_role('button', name=nm, exact=True).click()
        st = band(page, '({clips: store.project.tracks[1].clips.map(c => [c.kind, c.start, c.len]), loop: store.project.loop.on})')
        check('webkit: the first beat goes onto the timeline and loops', st == {'clips': [['pattern', 0, 16]], 'loop': True}, str(st))
        page.keyboard.press('Space')
        time.sleep(1.0)
        pk = peak(page, 4, 1.0)
        beat = band(page, 'host.now()')
        check('webkit: Space plays it and sound comes out of the drum track', band(page, 'host.playing') is True and pk > 0.02 and beat > 1, f'audio {state}, peak={pk:.3f}, beat {beat:.2f}')
        page.keyboard.press('Space')
        band(page, 'store.update(p => { p.loop.on = false }, {undo: false})')
        page.get_by_role('button', name='Loop this pattern by itself').click()
        time.sleep(1.6)
        pk = peak(page, 4, 1.0)
        lit = page.evaluate("getComputedStyle(document.querySelector('.seq-cursor')).display")
        check('webkit: a pattern loops by itself, timed on the audio clock', band(page, 'ui.state.preview') is not None and band(page, 'host.playing') is False and pk > 0.02 and lit == 'block', f'peak={pk:.3f}')
        page.keyboard.press('Space')
        # keys on screen
        band(page, 'ui.set({selTrack: store.project.tracks[0].id, panel: "keys"})')
        page.wait_for_selector('.keys-panel .wkey')
        kb = page.locator('.keys-panel .wkey').nth(8).bounding_box()
        page.mouse.move(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] - 10)
        page.mouse.down()
        pk = peak(page, 2, 0.5)
        page.mouse.up()
        note = page.locator('.midi-note').inner_text() if page.locator('.midi-note').count() else ''
        check('webkit: the keys on screen play', pk > 0.01, f'peak={pk:.3f}')
        check('webkit: it says that this browser cannot see MIDI keyboards', 'MIDI keyboards' in note, note[:80])
        # computer keyboard as piano
        page.keyboard.down('a')
        pk = peak(page, 2, 0.4)
        page.keyboard.up('a')
        check('webkit: the computer keyboard plays notes', pk > 0.01, f'peak={pk:.3f}')
        # menu bar, context menu, hover label
        page.locator('.menubar button', has_text='Track').click()
        page.wait_for_selector('.ctx')
        got = page.evaluate("[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.textContent.trim())")
        page.keyboard.press('Escape')
        check('webkit: the menu bar opens', any('Change instrument' in g for g in got), str(got[:4]))
        page.locator('.clip').first.click(button='right')
        page.wait_for_selector('.ctx')
        page.keyboard.press('Escape')
        check('webkit: right-click opens a menu', True)
        pb = page.locator('.transport .play').bounding_box()
        page.mouse.move(pb['x'] + pb['width'] / 2, pb['y'] + pb['height'] / 2)
        page.wait_for_selector('.tip', timeout=3000)
        check('webkit: hover labels show', 'Play' in page.locator('.tip').inner_text())
        page.mouse.move(5, 5)
        # the drummer, the loops, fades
        band(page, 'ui.set({panel: "editor", panelH: 420})')
        page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
        page.get_by_role('button', name='Drummer', exact=True).click()
        page.locator('.drummer-styles button', has_text='House').click()
        time.sleep(0.3)
        d = band(page, '({style: (store.project.tracks[1].drummer || {}).style, kick: store.project.tracks[1].patterns[0].lanes[0].filter(v => v > 0).length})')
        check('webkit: the drummer writes a beat', d == {'style': 'house', 'kick': 4}, str(d))
        page.get_by_role('button', name='Loops', exact=True).click()
        page.wait_for_selector('.loops')
        page.get_by_role('button', name='Listen to Open Road Bass').click()
        pk = peak(page, 0, 1.2)
        check('webkit: a loop from the library can be heard', band(page, 'ui.state.audition') == 'open-road-bass' and pk > 0.02, f'peak={pk:.3f}')
        page.get_by_role('button', name='Stop Open Road Bass').click()
        page.get_by_role('button', name='Add Open Road Piano to the song').click()
        time.sleep(0.3)
        n = band(page, '(() => { const t = store.project.tracks[store.project.tracks.length - 1]; return [t.inst.preset, t.clips.length] })()')
        check('webkit: a loop goes into the song on its own track', n == ['Bright Pop Piano', 1], str(n))
        page.get_by_role('button', name='Fades', exact=True).click()
        page.wait_for_selector('.fades')
        page.get_by_role('button', name='Fade in over a bar').click()
        time.sleep(0.2)
        f = band(page, '(() => { const t = store.project.tracks[store.project.tracks.length - 1]; return t.clips[0].fadeIn })()')
        check('webkit: a region can be faded in', f == 4 and page.locator('.clip-fades path').count() == 1, str(f))
        page.keyboard.press('Escape')
        page.screenshot(path='/tmp/shots/webkit.png')
        check('webkit: no page errors', not errs, '; '.join(errs[:3]))

        # the same engine with a touch screen and an iPad's name: fingers instead of a mouse
        tctx = b.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True, is_mobile=True, device_scale_factor=2, user_agent='Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
        tp = tctx.new_page()
        terrs = []
        tp.on('pageerror', lambda e: terrs.append(str(e)))
        tp.goto(BASE)
        tp.wait_for_selector('.start h1')
        tp.get_by_role('button', name='Empty song').tap()
        tp.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
        check('webkit, touch: a tap starts the app and its sound', band(tp, 'host.ctx.state') == 'running', band(tp, 'host.ctx.state'))
        band(tp, 'ui.set({selTrack: store.project.tracks[0].id, panel: "keys"})')
        tp.wait_for_selector('.keys-panel .wkey')
        kb = tp.locator('.keys-panel .wkey').nth(8).bounding_box()
        tp.touchscreen.tap(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] - 12)
        pk = peak(tp, 2, 0.5)
        note = tp.locator('.midi-note').inner_text() if tp.locator('.midi-note').count() else ''
        check('webkit, touch: a tap on a key on screen plays it', pk > 0.01, f'peak={pk:.3f}')
        check('webkit, touch: it says a connected keyboard will not play here, and what will', 'iPad and iPhone cannot see MIDI keyboards' in note, note[:90])
        band(tp, 'ui.set({selTrack: store.project.tracks[1].id, panel: "editor"})')
        tp.wait_for_selector('.seq-grid')
        tp.get_by_role('button', name='Kick step 1', exact=True).tap()
        pk = peak(tp, 4, 0.4)
        check('webkit, touch: a tap on a drum step switches it on and sounds it', band(tp, 'store.project.tracks[1].patterns[0].lanes[0][0]') == 100 and pk > 0.01, f'peak={pk:.3f}')
        tp.locator('.transport .play').tap()
        time.sleep(0.8)
        check('webkit, touch: Play plays the beat', band(tp, 'host.playing') is True and peak(tp, 4, 0.8) > 0.02)
        tp.locator('.transport .play').tap()
        tp.get_by_role('button', name='Loops', exact=True).tap()
        tp.wait_for_selector('.loops')
        tp.get_by_role('button', name='Listen to Sunday Soul Electric Piano').tap()
        pk = peak(tp, 0, 1.2)
        check('webkit, touch: a tap plays a loop from the library', pk > 0.02, f'peak={pk:.3f}')
        tp.get_by_role('button', name='Stop Sunday Soul Electric Piano').tap()
        tp.get_by_role('button', name='Add Sunday Soul Electric Piano to the song').tap()
        time.sleep(0.3)
        check('webkit, touch: a tap adds it to the song', band(tp, 'store.project.tracks.length') == 3)
        check('webkit, touch: the menu button stands in for the menu bar', not tp.locator('.menubar').is_visible() and tp.locator('.topbar .menu-btn').is_visible())
        check('webkit, touch: no page errors', not terrs, '; '.join(terrs[:3]))
        tp.screenshot(path='/tmp/shots/webkit-touch.png')
        tctx.close()
        b.close()
finally:
    server.terminate()
print(f'{sum(results)}/{len(results)} checks passed')
sys.exit(0 if all(results) else 1)
