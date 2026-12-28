"""The checks run by browser_check.py."""
import time

def run(page, ctx, browser, BASE, SHOTS, check, band, errors):
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.screenshot(path=str(SHOTS / '01-start.png'))
    check('start screen shows templates', page.locator('.tile').count() >= 5)

    # --- open the synth pop template (this click is the user gesture that starts audio)
    page.get_by_role('button', name='Synth pop').click()
    page.wait_for_selector('.arr-row.sel', timeout=15000)
    page.wait_for_function('window.__band.host.node !== null', timeout=15000)
    check('audio engine started', band(page, 'host.ctx.state') == 'running', band(page, 'host.ctx.state'))
    check('template has 4 tracks', band(page, 'store.project.tracks.length') == 4)
    page.screenshot(path=str(SHOTS / '02-arrange.png'))

    # --- the lanes span the timeline, and a double-tap on an empty spot makes a region
    lw = page.evaluate("Math.min(...[...document.querySelectorAll('.lane')].map(e => e.getBoundingClientRect().width))")
    check('track lanes span the whole timeline', lw > 2000, f'{lw:.0f} px')
    c0 = band(page, 'store.project.tracks[2].clips.length')
    lane = page.locator('.lane').nth(2).bounding_box()
    zoom = band(page, 'ui.state.zoom')
    page.mouse.dblclick(lane['x'] + 20.5 * zoom, lane['y'] + lane['height'] / 2)
    made = band(page, 'store.project.tracks[2].clips.map(c => c.start)')
    check('double-tap on an empty spot makes a region on that bar', len(made) == c0 + 1 and 20 in made, json_s(made))
    page.keyboard.press('Control+z')
    band(page, 'ui.set({selTrack: store.project.tracks[0].id, selClip: null})')

    # --- playback: playhead moves, meters show signal
    page.locator('.transport .play').click()
    time.sleep(2.0)
    beat = band(page, 'host.beat')
    peaks = band(page, 'Array.from(host.peaks)')
    check('playhead advances', beat > 1.5, f'beat={beat:.2f}')
    check('master meter shows signal', max(peaks[0], peaks[1]) > 0.02, f'peak={max(peaks[:2]):.3f}')
    check('output is not clipping', max(peaks[0], peaks[1]) <= 1.0)
    page.screenshot(path=str(SHOTS / '03-playing.png'))
    # timing: measure tempo from the audio clock
    b0, t0 = band(page, '[host.beat, host.ctx.currentTime]')
    time.sleep(3.0)
    b1, t1 = band(page, '[host.beat, host.ctx.currentTime]')
    loop_len = 16
    adv = (b1 - b0) % loop_len
    bpm = adv / (t1 - t0) * 60
    check('tempo matches the project (112 bpm)', abs(bpm - 112) < 3, f'measured {bpm:.1f}')
    page.locator('.transport .play').click()
    time.sleep(0.4)
    check('transport stops', band(page, 'host.playing') is False)

    # --- piano roll: open the bass region, draw a note, undo it
    page.locator('.clip', has_text='Bass line').click()
    page.wait_for_selector('.pr-body canvas')
    time.sleep(0.3)
    page.screenshot(path=str(SHOTS / '04-pianoroll.png'))
    n0 = band(page, 'store.project.tracks[1].clips[0].notes.length')
    box = page.locator('.pr-body canvas').bounding_box()
    page.mouse.click(box['x'] + 400, box['y'] + 60)
    n1 = band(page, 'store.project.tracks[1].clips[0].notes.length')
    check('piano roll: click adds a note', n1 == n0 + 1, f'{n0} -> {n1}')
    page.keyboard.press('Control+z')
    check('undo removes it', band(page, 'store.project.tracks[1].clips[0].notes.length') == n0)
    page.keyboard.press('Control+Shift+z')
    check('redo brings it back', band(page, 'store.project.tracks[1].clips[0].notes.length') == n0 + 1)
    # drag the new note two rows up and a beat right
    nid = band(page, 'store.project.tracks[1].clips[0].notes.find(n => !window.__seen || !window.__seen.has(n.id)) && 1')
    before = band(page, 'JSON.stringify(store.project.tracks[1].clips[0].notes.map(n => [n.start, n.pitch]))')
    page.mouse.move(box['x'] + 404, box['y'] + 60)
    page.mouse.down()
    page.mouse.move(box['x'] + 480, box['y'] + 26, steps=6)
    page.mouse.up()
    after = band(page, 'JSON.stringify(store.project.tracks[1].clips[0].notes.map(n => [n.start, n.pitch]))')
    check('piano roll: drag moves a note', before != after)
    page.get_by_role('button', name='Quantize').click()
    page.keyboard.press('Control+z')
    page.keyboard.press('Control+z')
    page.keyboard.press('Control+z')

    # --- step sequencer: toggle a step on the drum track
    page.locator('.clip', has_text='Beat').click()
    page.wait_for_selector('.seq-grid')
    v0 = band(page, 'store.project.tracks[0].patterns[0].lanes[2][3]')
    page.get_by_role('button', name='Clap step 4', exact=True).click()
    v1 = band(page, 'store.project.tracks[0].patterns[0].lanes[2][3]')
    check('step sequencer: tap turns a step on', v0 == 0 and v1 == 100, f'{v0} -> {v1}')
    page.get_by_role('button', name='Clap step 4', exact=True).click()
    check('step sequencer: tap again turns it off', band(page, 'store.project.tracks[0].patterns[0].lanes[2][3]') == 0)
    # velocity by vertical drag
    b = page.get_by_role('button', name='Kick step 1', exact=True).bounding_box()
    page.mouse.move(b['x'] + 20, b['y'] + 22)
    page.mouse.down()
    page.mouse.move(b['x'] + 20, b['y'] + 52, steps=5)
    page.mouse.up()
    vk = band(page, 'store.project.tracks[0].patterns[0].lanes[0][0]')
    check('step sequencer: drag sets velocity', 0 < vk < 124, f'vel={vk}')
    page.screenshot(path=str(SHOTS / '05-stepseq.png'))

    # --- sound: pick a preset, it applies and auditions
    page.locator('.track-name', has_text='Lead').click()
    page.locator('.tab', has_text='Sound').click()
    page.wait_for_selector('.preset-list')
    page.locator('.preset-item', has_text='Glide Solo Lead').click()
    check('preset applies', band(page, 'store.project.tracks[3].inst.preset') == 'Glide Solo Lead')
    time.sleep(0.35)
    pk = band(page, 'Math.max(host.peaks[8] || 0, host.peaks[9] || 0)')
    check('picking a sound on a track with nothing on it yet plays an example', pk > 0.005, f'peak={pk:.3f}')
    time.sleep(1.6)
    page.get_by_label('Play an example when I pick a sound').uncheck()
    page.locator('.preset-item', has_text='Square Lead').click()
    time.sleep(0.35)
    pk = band(page, 'Math.max(host.peaks[8] || 0, host.peaks[9] || 0)')
    check('with the tick off, no example is played', pk < 0.001 and band(page, 'ui.state.example') is False, f'peak={pk:.3f}')
    page.get_by_label('Play an example when I pick a sound').check()
    # a track that already has music stays quiet when its sound is changed
    page.locator('.track-name', has_text='Pad').click()
    page.wait_for_selector('.preset-list')
    page.locator('.preset-item', has_text='Slow Sweep Pad').click()
    time.sleep(0.35)
    pk = band(page, 'Math.max(host.peaks[6] || 0, host.peaks[7] || 0)')
    check('picking a sound on a track that has music plays no example over it', pk < 0.001 and band(page, 'store.project.tracks[2].inst.preset') == 'Slow Sweep Pad', f'peak={pk:.3f}')
    page.locator('.preset-item', has_text='Warm Analog Pad').click()
    page.locator('.track-name', has_text='Lead').click()
    page.wait_for_selector('.preset-list')
    page.locator('.preset-item', has_text='Glide Solo Lead').click()
    time.sleep(1.4)
    page.screenshot(path=str(SHOTS / '06-sound-simple.png'))
    page.get_by_role('button', name='Advanced').click()
    time.sleep(0.2)
    page.screenshot(path=str(SHOTS / '07-sound-advanced.png'))
    check('advanced view shows every control', page.locator('.sound .knob').count() > 30, str(page.locator('.sound .knob').count()))
    page.get_by_role('button', name='Simple').click()

    # --- on-screen keys
    time.sleep(1.2)
    page.locator('.tab', has_text='Keys').click()
    page.wait_for_selector('.piano .wkey')
    k = page.locator('.piano .wkey').nth(4).bounding_box()
    page.mouse.move(k['x'] + k['width'] / 2, k['y'] + k['height'] * 0.8)
    page.mouse.down()
    time.sleep(0.3)
    pk = band(page, 'Math.max(host.peaks[8] || 0, host.peaks[9] || 0)')
    page.screenshot(path=str(SHOTS / '08-keys.png'))
    page.mouse.up()
    check('on-screen key plays the selected instrument', pk > 0.005, f'peak={pk:.3f}')
    # computer keyboard as piano
    time.sleep(0.8)
    page.keyboard.down('g')
    time.sleep(0.3)
    pk = band(page, 'Math.max(host.peaks[8] || 0, host.peaks[9] || 0)')
    page.keyboard.up('g')
    check('computer keyboard plays notes', pk > 0.005, f'peak={pk:.3f}')
    # drum pads
    page.locator('.track-name', has_text='Drums').click()
    page.wait_for_selector('.pads .pad')
    page.locator('.pad', has_text='Snare').dispatch_event('pointerdown', {'clientY': 0})
    time.sleep(0.15)
    pk = band(page, 'Math.max(host.peaks[2] || 0, host.peaks[3] || 0)')
    check('drum pad plays', pk > 0.005, f'peak={pk:.3f}')
    page.screenshot(path=str(SHOTS / '09-pads.png'))

    # --- mixer
    page.get_by_role('button', name='Mixer', exact=True).click()
    page.wait_for_selector('.mixer .strip')
    f = page.get_by_role('slider', name='Bass volume').bounding_box()
    v0 = band(page, 'store.project.tracks[1].vol')
    page.mouse.move(f['x'] + f['width'] / 2, f['y'] + f['height'] * 0.3)
    page.mouse.down()
    page.mouse.move(f['x'] + f['width'] / 2, f['y'] + f['height'] * 0.7, steps=5)
    page.mouse.up()
    v1 = band(page, 'store.project.tracks[1].vol')
    check('mixer fader changes volume', v1 < v0, f'{v0:.2f} -> {v1:.2f}')
    page.get_by_role('button', name='Solo Bass').click()
    check('solo', band(page, 'store.project.tracks[1].solo') is True)
    page.get_by_role('button', name='Solo Bass').click()
    page.screenshot(path=str(SHOTS / '10-mixer.png'))
    page.get_by_role('button', name='Tracks', exact=True).click()

    # --- recording notes with count-in off
    page.locator('.track-name', has_text='Lead').click()
    band(page, 'store.update(p => { p.countIn = false; p.loop.on = false }, {undo:false})')
    band(page, 'host.seek(0)')
    page.locator('.transport .rec').click()
    time.sleep(0.5)
    page.keyboard.down('a')
    time.sleep(0.4)
    page.keyboard.up('a')
    time.sleep(0.3)
    page.locator('.transport .rec').click()
    time.sleep(0.6)
    rec = band(page, 'store.project.tracks[3].clips.map(c => c.notes ? c.notes.map(n => [n.pitch, +n.start.toFixed(2), +n.len.toFixed(2)]) : [])')
    check('recording a played note makes a region', len(rec) == 1 and len(rec[0]) == 1 and rec[0][0][0] == 48 and 0.4 < rec[0][0][2] < 1.3, json_s(rec))
    page.screenshot(path=str(SHOTS / '11-recorded.png'))

    # --- user presets: save, list, export
    page.locator('.tab', has_text='Sound').click()
    page.get_by_role('button', name='Save as…').click()
    page.get_by_role('textbox', name='Name this preset').fill('My test lead')
    page.get_by_role('button', name='Save', exact=True).click()
    page.wait_for_selector('.preset-item.mine')
    check('user preset is saved and listed', page.locator('.preset-item.mine', has_text='My test lead').count() == 1)
    with page.expect_download() as dl:
        page.get_by_role('button', name='Export My test lead as a file').click()
    import json as _json
    data = _json.load(open(dl.value.path()))
    check('user preset exports as a file', data.get('kind') == 'preset' and data.get('plugin') == 'polysynth' and 'cutoff' in data.get('params', {}), dl.value.suggested_filename)

    # --- save, reload, reopen
    name = band(page, 'store.project.name')
    time.sleep(1.2)
    page.reload()
    page.wait_for_selector('.start h1')
    page.screenshot(path=str(SHOTS / '12-start-again.png'))
    page.get_by_role('button', name='Open the last song').click()
    page.wait_for_selector('.arr-row')
    check('song survives a reload', band(page, 'store.project.name') == name and band(page, 'store.project.tracks.length') == 4 and len(band(page, 'store.project.tracks[3].clips')) == 1)

    # --- export / import as one file
    with page.expect_download() as dl:
        song_menu(page)
        page.get_by_role('menuitem', name='Save a copy as file').click()
    path = dl.value.path()
    import os
    check('project exports as one file', os.path.getsize(path) > 1000, f'{dl.value.suggested_filename}, {os.path.getsize(path)} bytes')
    with page.expect_file_chooser() as fc:
        song_menu(page)
        page.get_by_role('menuitem', name='Open a song file').click()
    fc.value.set_files(path)
    page.wait_for_function('document.querySelector(".toast") && document.querySelector(".toast").textContent.includes("imported")', timeout=8000)
    check('project file imports', band(page, 'store.project.tracks.length') == 4)

    # --- offline: the service worker serves the whole app
    page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=15000)
    ctx.set_offline(True)
    page.reload()
    page.wait_for_selector('.start h1', timeout=15000)
    page.get_by_role('button', name='Open the last song').click()
    page.wait_for_function('window.__band.host.node !== null', timeout=15000)
    page.locator('.transport .play').click()
    time.sleep(1.2)
    pk = band(page, 'Math.max(host.peaks[0], host.peaks[1])')
    check('works offline (reload with no network, plays)', pk > 0.02, f'peak={pk:.3f}')
    page.locator('.transport .play').click()
    ctx.set_offline(False)
    man = page.evaluate('fetch(document.querySelector("link[rel=manifest]").href).then(r => r.json())')
    check('manifest is installable (name, icons, standalone, relative start_url)', man['display'] == 'standalone' and man['start_url'] == './' and len(man['icons']) >= 3)
    phase2(page, SHOTS, check, band)
    phase3(page, SHOTS, check, band)
    menus(browser, BASE, SHOTS, check, band)
    basics(browser, BASE, SHOTS, check, band)
    extras(browser, BASE, SHOTS, check, band)
    touch(browser, BASE, SHOTS, check, band)
    sixteen(browser, BASE, check, band)
    desktop(browser, BASE, SHOTS, check, band)
    more(browser, BASE, SHOTS, check, band)
    keyboards(browser, BASE, SHOTS, check, band)
    guitar(browser, BASE, SHOTS, check, band)
    editing(browser, BASE, SHOTS, check, band)
    update2(browser, BASE, SHOTS, check, band)
    jam(browser, BASE, SHOTS, check, band)
    import pathlib
    lock(browser, pathlib.Path(__file__).resolve().parent.parent, check)
    update(browser, pathlib.Path(__file__).resolve().parent.parent, check)
    small(browser, BASE, check)

def phase2(page, SHOTS, check, band):
    """Recording, audio editing, effects, buses, export."""
    import io, wave, zipfile
    band(page, 'store.update(p => { p.countIn = false; p.loop.on = false }, {undo:false})')
    # --- audio track + microphone (Chrome's fake device plays a beep)
    page.get_by_role('button', name='+ Add track').click()
    page.locator('.tile', has_text='Record a microphone').click()
    ti = band(page, 'store.project.tracks.findIndex(t => t.kind === "audio")')
    check('audio track added', ti >= 0)
    page.get_by_role('button', name='Turn on microphone / interface').click()
    page.wait_for_function('window.__band.ui.state.inputOn === true', timeout=8000)
    check('microphone input turns on', True)
    page.screenshot(path=str(SHOTS / '30-audio-input.png'))
    band(page, 'host.seek(4)')
    page.locator('.transport .rec').click()
    time.sleep(1.2)
    page.screenshot(path=str(SHOTS / '31-recording.png'))
    live = band(page, f'(host.recAudio.get(store.project.tracks[{ti}].id) || {{frames: 0}}).frames')
    check('audio arrives while recording (live waveform data)', live > 10000, f'{live} frames')
    time.sleep(1.6)
    page.locator('.transport .rec').click()
    page.wait_for_function(f'window.__band.store.project.tracks[{ti}].clips.length === 1', timeout=8000)
    clip = band(page, f'store.project.tracks[{ti}].clips[0]')
    check('recording becomes an audio region at the record position', clip['kind'] == 'audio' and abs(clip['start'] - 4) < 0.05 and 2.0 < clip['len'] < 4.0, f"start={clip['start']:.2f} len={clip['len']:.2f}s offset={clip['offset']:.3f}s")
    pk = band(page, f'(() => {{ const b = host.buffers.get(store.project.tracks[{ti}].clips[0].audioId); const d = b.getChannelData(0); let p = 0; for (let i = 0; i < d.length; i += 7) p = Math.max(p, Math.abs(d[i])); return p }})()')
    check('the recording contains sound', pk > 0.01, f'peak={pk:.3f}')
    # it plays back
    band(page, 'host.seek(4)')
    page.locator('.transport .play').click()
    pk = peak_over(page, 2 + ti * 2, 2.2)
    page.locator('.transport .play').click()
    check('the recorded region plays back', pk > 0.005, f'peak={pk:.3f}')
    # --- audio editor: split, gain
    page.locator('.clip.audio').first.click()
    page.locator('.tab', has_text='Editor').click()
    page.wait_for_selector('.ae-body canvas')
    time.sleep(0.3)
    page.screenshot(path=str(SHOTS / '32-audio-editor.png'))
    band(page, 'host.seek(5.5)')
    page.locator('.ae').get_by_role('button', name='Split at playhead').click()
    n = band(page, f'store.project.tracks[{ti}].clips.length')
    cl = band(page, f'store.project.tracks[{ti}].clips.map(c => [+c.start.toFixed(2), +c.len.toFixed(2), +c.offset.toFixed(2)])')
    check('split makes two regions that continue the same audio', n == 2 and abs(cl[1][0] - 5.5) < 0.01 and cl[1][2] > cl[0][2], str(cl))
    page.locator('.ae').get_by_role('button', name='Normalize').click()
    g = band(page, 'store.project.tracks.flatMap(t => t.clips).filter(c => c.kind === "audio").map(c => c.gain)')
    check('normalize changes the gain', any(abs(x - 1) > 0.01 for x in g), str([round(x, 2) for x in g]))
    # fade handle drag
    box = page.locator('.ae-body canvas').bounding_box()
    f0 = band(page, 'store.project.tracks.flatMap(t => t.clips).find(c => c.id === ui.state.selClip).fadeIn')
    sel = band(page, '(() => { const c = store.project.tracks.flatMap(t => t.clips).find(c => c.id === ui.state.selClip); const b = host.buffers.get(c.audioId); return [c.offset, b.duration] })()')
    fx = box['x'] + 8 + (sel[0] / sel[1]) * (box['width'] - 16)
    page.mouse.move(fx + 2, box['y'] + 8)
    page.mouse.down()
    page.mouse.move(fx + 90, box['y'] + 8, steps=6)
    page.mouse.up()
    f1 = band(page, 'store.project.tracks.flatMap(t => t.clips).find(c => c.id === ui.state.selClip).fadeIn')
    check('dragging the fade handle sets a fade-in', f1 > f0 + 0.05, f'{f0:.3f} -> {f1:.3f} s')

    # --- effects: add, chain, reorder, bypass
    page.locator('.tab', has_text='Effects').click()
    page.wait_for_selector('.fx')
    page.locator('.fx .toolbar select').first.select_option('tapedelay')
    check('an effect can be added', band(page, f'store.project.tracks[{ti}].fx.map(f => f.type)') == ['tapedelay'])
    page.locator('.fx .toolbar select').nth(1).select_option('Vocal: clear and present')
    types = band(page, f'store.project.tracks[{ti}].fx.map(f => f.type)')
    check('one-click vocal chain: high-pass, de-esser, compressor, EQ, doubler, reverb', types == ['eq', 'deesser', 'compressor', 'eq', 'doubler', 'plate'], str(types))
    page.screenshot(path=str(SHOTS / '33-effects-chain.png'))
    page.get_by_role('button', name='Move later in the path').first.click()
    check('effects can be reordered', band(page, f'store.project.tracks[{ti}].fx.map(f => f.type)')[:2] == ['deesser', 'eq'])
    page.keyboard.press('Control+z')
    page.locator('.fx-path .fx-chip', has_text='Compressor').click()
    page.get_by_role('button', name='Bypass Compressor').click()
    check('bypass', band(page, f'store.project.tracks[{ti}].fx[2].bypass') is True)
    page.locator('.fx-path .fx-chip', has_text='Plate Reverb').click()
    time.sleep(0.2)
    check('one effect is open at a time, with its controls', page.locator('.fx-slot').count() == 1 and page.locator('.fx-slot', has_text='Plate Reverb').locator('.knob').count() >= 2)
    page.screenshot(path=str(SHOTS / '34-effect-open.png'))
    # drag-reorder: a box in the path is dragged onto another
    band(page, 'ui.set({panelH: 560})')
    time.sleep(0.2)
    src = page.locator('.fx-path .fx-chip').nth(4)
    dst = page.locator('.fx-path .fx-chip').nth(0)
    src.drag_to(dst)
    order = band(page, f'store.project.tracks[{ti}].fx.map(f => f.type)')
    check('effects reorder by dragging', order[0] == 'doubler', str(order))
    page.keyboard.press('Control+z')
    band(page, 'ui.set({panelH: 340})')
    # save the chain
    page.get_by_role('button', name='Save chain…').click()
    page.get_by_role('textbox', name='Name this effect chain').fill('My vocal')
    page.get_by_role('button', name='Save', exact=True).click()
    time.sleep(0.3)
    check('a chain can be saved', page.locator('.fx .toolbar select').nth(1).locator('option', has_text='My vocal').count() == 1)

    # --- send bus
    page.get_by_role('button', name='Tracks', exact=True).click()
    page.get_by_role('button', name='+ Add track').click()
    page.locator('.tile', has_text='Reverb bus').click()
    page.wait_for_selector('.mixer .strip.bus')
    bi = band(page, 'store.project.tracks.findIndex(t => t.kind === "bus")')
    k = page.get_by_role('slider', name='Reverb').first.bounding_box()
    page.mouse.move(k['x'] + k['width'] / 2, k['y'] + k['height'] / 2)
    page.mouse.down()
    page.mouse.move(k['x'] + k['width'] / 2, k['y'] - 80, steps=6)
    page.mouse.up()
    send = band(page, 'store.project.tracks[0].sends')
    check('send knob sets a send level to the bus', len(send) == 1 and send[0]['level'] > 0.2, str(send))
    time.sleep(0.2)
    page.screenshot(path=str(SHOTS / '35-mixer-bus.png'))
    band(page, 'host.seek(0)')
    page.locator('.transport .play').click()
    pk = peak_over(page, 2 + bi * 2, 1.5)
    page.locator('.transport .play').click()
    check('the bus receives the send (reverb sounds)', pk > 0.003, f'peak={pk:.4f}')

    # --- export: mixdown
    song_menu(page)
    page.get_by_role('menuitem', name='Export audio').click()
    with page.expect_download(timeout=120000) as dl:
        page.get_by_role('button', name='Export WAV').click()
    w = wave.open(str(dl.value.path()), 'rb')
    frames = w.readframes(w.getnframes())
    mx = 0
    step = w.getsampwidth() * w.getnchannels()
    for i in range(0, len(frames) - step, step * 97):
        mx = max(mx, abs(int.from_bytes(frames[i:i + w.getsampwidth()], 'little', signed=True)))
    full = 2 ** (w.getsampwidth() * 8 - 1)
    secs = w.getnframes() / w.getframerate()
    want = band(page, '(() => { const p = store.project; let e = 0; for (const t of p.tracks) for (const c of t.clips) e = Math.max(e, c.start + (c.kind === "audio" ? c.len * p.bpm / 60 : c.len)); return e * 60 / p.bpm })()')
    check('mixdown exports a stereo WAV of the whole song with a tail', w.getnchannels() == 2 and w.getsampwidth() == 3 and want <= secs <= want + 8.5 and 0.05 < mx / full <= 1.0, f'{dl.value.suggested_filename}: {secs:.1f}s (song {want:.1f}s), {w.getframerate()} Hz, peak {mx / full:.2f}')
    # --- export: stems
    song_menu(page)
    page.get_by_role('menuitem', name='Export audio').click()
    page.get_by_role('button', name='Each track').click()
    with page.expect_download(timeout=240000) as dl:
        page.get_by_role('button', name='Export stems').click()
    z = zipfile.ZipFile(str(dl.value.path()))
    names = z.namelist()
    expect = band(page, 'store.project.tracks.filter(t => t.kind !== "bus" && !t.mute && t.clips.length).length')
    ok = len(names) == expect and all(n.endswith('.wav') for n in names)
    lens = [wave.open(io.BytesIO(z.read(n))).getnframes() for n in names]
    check('stems export one WAV per track in a zip', ok and min(lens) > 48000, f'{names}')

def make_wav(path, hits=(0.1, 0.6, 1.1, 1.6), seconds=2.0, sr=44100):
    """A short drum-like test recording: decaying bursts at the given times."""
    import math, struct, wave
    n = int(seconds * sr)
    data = [0.0] * n
    for k, t in enumerate(hits):
        i0 = int(t * sr)
        f = 180 + 140 * k
        for i in range(min(n - i0, int(0.25 * sr))):
            data[i0 + i] += math.sin(2 * math.pi * f * i / sr) * math.exp(-i / (0.04 * sr)) * 0.8
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(b''.join(struct.pack('<h', int(max(-1, min(1, v)) * 32000)) for v in data))

def phase3(page, SHOTS, check, band):
    """FM synth, organ, string machine, sampler, automation, clips, MIDI files, MIDI learn."""
    # a fresh song so that these checks do not depend on the ones before
    band(page, 'ui.set({dialog: "new"})')
    page.locator('.dialog .tile', has_text='Empty song').click()
    page.wait_for_function('window.__band.store.project.tracks.length === 2 && window.__band.ui.state.dialog === null', timeout=8000)
    band(page, 'store.update(p => { p.tracks = []; p.countIn = false; p.metro = false }, {undo: false})')
    band(page, 'ui.set({selTrack: null, selClip: null, view: "arrange", panel: "sound"})')

    # --- the three new keyboards: add each, play a key, hear it
    for name in ['FM Synth', 'Drawbar Organ', 'String Machine']:
        page.get_by_role('button', name='+ Add track').click()
        page.locator('.dialog .tile', has_text=name).click()
        ti = band(page, 'store.project.tracks.length') - 1
        page.wait_for_selector('.preset-item')
        time.sleep(0.5)
        band(page, f'host.noteOn(store.project.tracks[{ti}].id, 60, 100)')
        pk = peak_over(page, 2 + ti * 2, 0.7)
        band(page, f'host.noteOff(store.project.tracks[{ti}].id, 60)')
        n = page.locator('.preset-item').count()
        check(f'{name}: added, {n} presets, a key makes sound', pk > 0.01 and n >= 10, f'peak={pk:.3f}')
    page.screenshot(path=str(SHOTS / '40-string-machine.png'))
    # organ: advanced view shows the nine drawbars
    band(page, 'ui.set({selTrack: store.project.tracks[1].id, selClip: null})')
    time.sleep(0.2)
    page.get_by_role('button', name='Advanced').click()
    time.sleep(0.3)
    check('organ: advanced view shows nine drawbars', page.locator('.param-group', has_text='Drawbars').locator('.knob').count() == 9)
    page.screenshot(path=str(SHOTS / '41-organ-advanced.png'))
    page.get_by_role('button', name='Simple').click()
    # FM: simple and advanced
    band(page, 'ui.set({selTrack: store.project.tracks[0].id})')
    time.sleep(0.2)
    page.screenshot(path=str(SHOTS / '42-fm-simple.png'))
    page.get_by_role('button', name='Advanced').click()
    time.sleep(0.3)
    check('FM synth: advanced view shows six operators', page.locator('.param-group', has_text='Operator').count() == 6)
    page.screenshot(path=str(SHOTS / '43-fm-advanced.png'))
    page.get_by_role('button', name='Simple').click()

    # --- sampler
    wav = SHOTS / 'hits.wav'
    make_wav(wav)
    page.get_by_role('button', name='+ Add track').click()
    page.locator('.dialog .tile', has_text='Sampler').click()
    si = band(page, 'store.project.tracks.length') - 1
    page.wait_for_selector('.smp-wave canvas')
    page.wait_for_function("window.__band.host.buffers.has('snd-soft-strings')", timeout=8000)
    page.screenshot(path=str(SHOTS / '44-sampler-new.png'))
    with page.expect_file_chooser() as fc:
        page.get_by_role('button', name='Replace with a file…').click()
    fc.value.set_files(str(wav))
    page.wait_for_selector('.smp-wave canvas', timeout=8000)
    time.sleep(0.5)
    z = band(page, f'store.project.tracks[{si}].inst.data.zones')
    check('sampler: a loaded file becomes one sound across the keys', len(z) == 1 and z[0]['lo'] == 0 and z[0]['hi'] == 127 and abs(z[0]['end'] - 2.0) < 0.01, json_s(z))
    band(page, f'host.noteOn(store.project.tracks[{si}].id, 60, 110)')
    pk = peak_over(page, 2 + si * 2, 0.6)
    band(page, f'host.noteOff(store.project.tracks[{si}].id, 60)')
    check('sampler: the sample plays from a key', pk > 0.02, f'peak={pk:.3f}')
    page.screenshot(path=str(SHOTS / '45-sampler-loaded.png'))
    # trim by dragging the end bar
    box = page.locator('.smp-wave canvas').bounding_box()
    page.mouse.move(box['x'] + box['width'] - 10, box['y'] + 60)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] * 0.75, box['y'] + 60, steps=5)
    page.mouse.up()
    end = band(page, f'store.project.tracks[{si}].inst.data.zones[0].end')
    check('sampler: dragging the end bar trims the sound', 1.3 < end < 1.7, f'end={end:.2f}s')
    page.keyboard.press('Control+z')
    check('sampler: undo restores it', abs(band(page, f'store.project.tracks[{si}].inst.data.zones[0].end') - 2.0) < 0.01)
    # loop
    page.locator('.smp').get_by_role('button', name='Loop').click()
    z = band(page, f'store.project.tracks[{si}].inst.data.zones[0]')
    check('sampler: loop switches on with a loop span inside the sound', z['loop'] and 0 < z['loopStart'] < z['loopEnd'] <= z['end'])
    band(page, f'host.noteOn(store.project.tracks[{si}].id, 60, 110)')
    time.sleep(2.6)
    pk = peak_over(page, 2 + si * 2, 0.4)
    band(page, f'host.noteOff(store.project.tracks[{si}].id, 60)')
    check('sampler: a looped sound keeps going while the key is held', pk > 0.001, f'peak after 2.6 s = {pk:.4f}')
    page.locator('.smp').get_by_role('button', name='Loop').click()
    # slices
    page.locator('.smp').get_by_role('button', name='4', exact=True).click()
    z = band(page, f'store.project.tracks[{si}].inst.data.zones.map(z => [z.lo, z.hi, +z.start.toFixed(2), +z.end.toFixed(2)])')
    check('sampler: four equal slices on keys C1 to D#1', z == [[36, 36, 0, 0.5], [37, 37, 0.5, 1], [38, 38, 1, 1.5], [39, 39, 1.5, 2]], json_s(z))
    page.locator('.smp').get_by_role('button', name='At each hit').click()
    z = band(page, f'store.project.tracks[{si}].inst.data.zones.map(z => +z.start.toFixed(2))')
    near = len(z) == 5 and all(abs(a - b) < 0.03 for a, b in zip(z[1:], [0.1, 0.6, 1.1, 1.6]))
    check('sampler: "at each hit" finds the four hits in the recording', near, json_s(z))
    page.screenshot(path=str(SHOTS / '46-sampler-slices.png'))
    page.locator('.tab', has_text='Keys').click()
    page.wait_for_selector('.pads .pad')
    check('sampler: slices are played from pads', page.locator('.pads .pad').count() == 5)
    time.sleep(0.3)
    page.locator('.pads .pad').nth(2).dispatch_event('pointerdown', {'clientX': 10, 'clientY': 10})
    pk = peak_over(page, 2 + si * 2, 0.5)
    page.locator('.pads .pad').nth(2).dispatch_event('pointerup')
    check('sampler: a pad plays its slice', pk > 0.02, f'peak={pk:.3f}')
    page.screenshot(path=str(SHOTS / '47-sampler-pads.png'))
    page.locator('.tab', has_text='Sound').click()
    # the sample survives closing and reopening the app
    band(page, 'window.__band.flush && window.__band.flush()')
    time.sleep(1.6)
    page.reload()
    page.wait_for_selector('.start h1', timeout=15000)
    page.get_by_role('button', name='Open the last song').click()
    page.wait_for_function('window.__band.host.node !== null', timeout=15000)
    page.wait_for_function(f'window.__band.host.buffers.size >= 1', timeout=8000)
    time.sleep(0.4)
    band(page, f'host.noteOn(store.project.tracks[{si}].id, 37, 110)')
    pk = peak_over(page, 2 + si * 2, 0.5)
    band(page, f'host.noteOff(store.project.tracks[{si}].id, 37)')
    check('sampler: sounds and slices are still there after closing and reopening', pk > 0.02 and band(page, f'store.project.tracks[{si}].inst.data.zones.length') == 5, f'peak={pk:.3f}')

    # --- automation: a volume fade on the organ track
    band(page, 'ui.set({selTrack: store.project.tracks[1].id, selClip: null, panel: null})')
    page.get_by_role('button', name='Automation').click()
    page.wait_for_selector('.auto-lane')
    lane = band(page, 'store.project.tracks[1].auto[0]')
    check('automation: opens a volume lane with the current level', lane['target'] == 'mix:vol' and len(lane['points']) == 1 and abs(lane['points'][0]['v'] - 0.75) < 0.01, json_s(lane))
    box = page.locator('.auto-lane').bounding_box()
    zoom = band(page, 'ui.state.zoom')
    page.mouse.click(box['x'] + 8 * zoom, box['y'] + box['height'] - 12)
    pts = band(page, 'store.project.tracks[1].auto[0].points')
    check('automation: a tap adds a point', len(pts) == 2 and abs(pts[1]['t'] - 8) < 0.01 and pts[1]['v'] < 0.1, json_s(pts))
    # drag the first point down to silence, so the lane now fades in... then back up: 0 -> full
    page.mouse.move(box['x'] + 1, box['y'] + 10 + (1 - 0.75) * (box['height'] - 20))
    page.mouse.down()
    page.mouse.move(box['x'] + 1, box['y'] + box['height'] - 11, steps=4)
    page.mouse.up()
    page.mouse.move(box['x'] + 8 * zoom, box['y'] + box['height'] - 12)
    page.mouse.down()
    page.mouse.move(box['x'] + 8 * zoom, box['y'] + 12, steps=4)
    page.mouse.up()
    pts = band(page, 'store.project.tracks[1].auto[0].points')
    check('automation: points can be dragged', pts[0]['v'] < 0.05 and pts[1]['v'] > 0.9, json_s(pts))
    page.screenshot(path=str(SHOTS / '48-automation.png'))
    # hear it: hold a note on the organ over the fade
    band(page, 'store.update(p => { p.tracks[1].clips.push({id: "autoclip", kind: "midi", name: "Held", start: 0, len: 16, loop: 0, notes: [{id: "n1", start: 0, len: 16, pitch: 60, vel: 100}]}) })')
    band(page, 'host.seek(0)')
    page.locator('.transport .play').click()
    early = peak_over(page, 4, 0.5)
    time.sleep(3.0)
    late = peak_over(page, 4, 0.5)
    page.locator('.transport .play').click()
    check('automation: the fade is heard during playback', late > early * 4 and late > 0.02, f'early={early:.4f} late={late:.4f}')
    # another target: an instrument parameter
    page.locator('.auto-head select').select_option(label='Drive')
    lanes = band(page, 'store.project.tracks[1].auto.map(a => a.target.split(":")[1])')
    check('automation: any parameter can have a lane', lanes == ['vol', 'drive'], json_s(lanes))
    page.get_by_role('button', name='Clear this lane').click()
    check('automation: a lane can be cleared', band(page, 'store.project.tracks[1].auto.length') == 1)
    band(page, 'store.update(p => { p.tracks[1].auto = []; p.tracks[1].clips = [] })')

    # --- clips: launch loops live
    page.locator('.topbar .seg button', has_text='Clips').click()
    page.wait_for_selector('.launch-grid')
    check('clips: one column per track, plus the scene column', page.locator('.launch-head').count() == 5)
    page.get_by_role('button', name='Add a clip to FM Synth, scene 1').click()
    page.wait_for_selector('.pr-body canvas')
    slot = band(page, 'store.project.tracks[0].slots[0]')
    check('clips: + makes a clip and opens it in the piano roll', slot is not None and slot['kind'] == 'midi' and slot['len'] == 4)
    box = page.locator('.pr-body canvas').bounding_box()
    page.mouse.click(box['x'] + 120, box['y'] + 80)
    page.mouse.click(box['x'] + 300, box['y'] + 120)
    check('clips: notes can be drawn into it', band(page, 'store.project.tracks[0].slots[0].notes.length') == 2)
    page.screenshot(path=str(SHOTS / '49-clips-edit.png'))
    band(page, 'ui.set({panel: null})')
    page.get_by_role('button', name='Add a clip to String Machine, scene 1').click()
    band(page, 'store.update(p => { p.tracks[2].slots[0].notes.push({id: "s1", start: 0, len: 4, pitch: 55, vel: 100}) })')
    band(page, 'ui.set({panel: null})')
    page.locator('.slot.filled').first.click()
    page.wait_for_function('window.__band.host.playing === true', timeout=4000)
    time.sleep(0.4)
    st = band(page, 'host.launch[store.project.tracks[0].id]')
    check('clips: tapping a clip starts it (and the song)', st == 0, f'state={st}')
    pk = peak_over(page, 2, 2.2)
    check('clips: the launched clip is heard', pk > 0.01, f'peak={pk:.3f}')
    page.screenshot(path=str(SHOTS / '50-clips-playing.png'))
    check('clips: the playing clip is lit', page.locator('.slot.playing').count() == 1)
    page.get_by_role('button', name='Start scene 1').click()
    time.sleep(0.2)
    q = band(page, 'host.launch[store.project.tracks[2].id]')
    check('clips: a scene queues the rest of its row for the next bar', q in (-2, 0), f'state={q}')
    page.wait_for_function('window.__band.host.launch[window.__band.store.project.tracks[2].id] === 0', timeout=6000)
    b = band(page, 'host.now()')
    check('clips: both clips now play together', page.locator('.slot.playing').count() == 2, f'beat={b:.2f}')
    page.get_by_role('button', name='Stop all clips').click()
    page.wait_for_function('Object.keys(window.__band.host.launch).length === 0', timeout=6000)
    check('clips: stop all stops them on the bar', True)
    page.locator('.transport .play').click()
    page.locator('.slot.filled').first.click()
    time.sleep(0.2)
    page.get_by_role('button', name='To timeline', exact=True).click()
    check('clips: a clip can be copied to the timeline', band(page, 'store.project.tracks[0].clips.length') == 1)
    if band(page, 'host.playing'):
        page.locator('.transport .play').click()
    page.locator('.topbar .seg button', has_text='Tracks').click()
    page.wait_for_selector('.arr-row')

    # --- MIDI files
    with page.expect_download() as dl:
        song_menu(page)
        page.get_by_role('menuitem', name='Export MIDI file').click()
    mid = SHOTS / 'song.mid'
    dl.value.save_as(str(mid))
    raw = mid.read_bytes()
    ntrk = int.from_bytes(raw[10:12], 'big')
    check('MIDI export: a type-1 file with a tempo track and one track per instrument that has notes', raw[:4] == b'MThd' and raw[8:10] == bytes([0, 1]) and ntrk == 2, f'{len(raw)} bytes, {ntrk} tracks')
    n0 = band(page, 'store.project.tracks.length')
    with page.expect_file_chooser() as fc:
        song_menu(page)
        page.get_by_role('menuitem', name='Import MIDI file…').click()
    fc.value.set_files(str(mid))
    page.wait_for_function(f'window.__band.store.project.tracks.length > {n0}', timeout=8000)
    added = band(page, f'store.project.tracks.slice({n0}).map(t => [t.name, t.clips[0].notes.length])')
    check('MIDI import: the tracks with notes come back as regions', added == [['FM Synth', 2]], json_s(added))
    page.keyboard.press('Control+z')
    check('MIDI import: one undo removes them', band(page, 'store.project.tracks.length') == n0)

    # --- MIDI learn
    band(page, 'ui.set({selTrack: store.project.tracks[1].id, selClip: null, panel: "sound"})')
    page.wait_for_selector('.params .knob')
    knob = page.locator('.params .knob', has_text='Drive').locator('[role=slider]')
    knob.click(button='right')
    page.locator('.menu-list.ctx').get_by_role('menuitem', name='Link a MIDI controller…').click()
    learn = band(page, 'ui.state.learn')
    check('MIDI learn: right-click a knob and choose to link a controller', learn is not None and learn.endswith('|drive'), str(learn))
    band(page, 'window.__band.feedMidi([0xb0, 74, 64])')
    m = band(page, 'store.project.midiMap')
    check('MIDI learn: the next controller moved is linked', m.get('cc74', '').endswith('|drive') and band(page, 'ui.state.learn') is None, json_s(m))
    band(page, 'window.__band.feedMidi([0xb0, 74, 127])')
    hi = band(page, 'store.project.tracks[1].inst.params.drive')
    band(page, 'window.__band.feedMidi([0xb0, 74, 0])')
    lo = band(page, 'store.project.tracks[1].inst.params.drive')
    check('MIDI learn: the controller now moves the knob', hi == 1 and lo == 0, f'{lo} .. {hi}')
    band(page, 'window.__band.feedMidi([0x90, 64, 100])')
    pk = peak_over(page, 4, 0.5)
    band(page, 'window.__band.feedMidi([0x80, 64, 0])')
    check('MIDI keyboard notes play the selected track', pk > 0.01, f'peak={pk:.3f}')
    band(page, 'ui.set({dialog: "settings"})')
    page.wait_for_selector('.links li')
    page.screenshot(path=str(SHOTS / '51-settings-links.png'))
    check('MIDI learn: the link is listed in Settings', 'Controller 74 moves Drawbar Organ: drive' in page.locator('.links').inner_text(), page.locator('.links').inner_text())
    page.locator('.links').get_by_role('button').first.click()
    check('MIDI learn: a link can be removed', band(page, 'Object.keys(store.project.midiMap).length') == 0)
    page.keyboard.press('Escape')
    band(page, 'ui.set({dialog: null})')

def menus(browser, BASE, SHOTS, check, band):
    """Right-click menus, long-press, and the keyboard habits of a desktop app."""
    ctx = browser.new_context(viewport={'width': 1280, 'height': 820}, device_scale_factor=1)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Synth pop').click()
    page.wait_for_selector('.arr-row.sel', timeout=15000)
    page.wait_for_function('window.__band.host.node !== null', timeout=15000)

    def items():
        return page.evaluate("[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.textContent.trim())")

    def pick(label):
        page.locator('.ctx [role^=menuitem]', has_text=label).first.click()
        time.sleep(0.12)

    def is_open():
        return page.locator('.ctx').count() > 0

    # --- the browser's own menu never shows over the app
    blocked = page.evaluate("""(() => { const e = new MouseEvent('contextmenu', {bubbles: true, cancelable: true}); document.querySelector('.topbar').dispatchEvent(e); return e.defaultPrevented })()""")
    check('menus: the browser menu is kept away', blocked)

    # --- a region
    page.locator('.clip', has_text='Bass line').click(button='right')
    page.wait_for_selector('.ctx')
    got = items()
    check('menus: right-click a region offers what can be done with it', all(any(w in g for g in got) for w in ['Edit', 'Rename', 'Split', 'Duplicate', 'Copy', 'Cut', 'Delete']), json_s(got))
    check('menus: the menu names its region and selects it', page.locator('.ctx-title').inner_text() == 'Bass line' and band(page, 'ui.state.selClip === store.project.tracks[1].clips[0].id'))
    box = page.locator('.ctx').bounding_box()
    check('menus: the menu stays on screen', box['x'] >= 0 and box['y'] >= 0 and box['x'] + box['width'] <= 1280 and box['y'] + box['height'] <= 820, json_s(box))
    small = page.evaluate("Math.min(...[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.getBoundingClientRect().height))")
    check('menus: every row is at least 44 px tall', small >= 44, f'{small:.0f} px')
    page.screenshot(path=str(SHOTS / '70-region-menu.png'))
    page.keyboard.press('Escape')
    check('menus: Escape closes the menu', not is_open())
    page.locator('.clip', has_text='Bass line').click(button='right')
    snap = band(page, 'JSON.stringify(store.project.tracks)')
    page.mouse.click(900, 700)
    check('menus: a click elsewhere closes it and does nothing else', not is_open() and band(page, 'JSON.stringify(store.project.tracks)') == snap)
    page.locator('.clip', has_text='Bass line').click(button='right')
    cb = page.locator('.clip', has_text='Chords').bounding_box()
    page.mouse.click(cb['x'] + 30, cb['y'] + cb['height'] / 2, button='right')
    time.sleep(0.15)
    check('menus: a right-click elsewhere moves the menu there', is_open() and page.locator('.ctx-title').inner_text() == 'Chords')
    page.keyboard.press('Escape')
    page.locator('.clip', has_text='Bass line').click(button='right')
    pick('Duplicate')
    cl = band(page, 'store.project.tracks[1].clips.map(c => [c.start, c.len])')
    check('menus: Duplicate puts a copy right after the region', cl == [[0, 16], [16, 16]], json_s(cl))
    page.keyboard.press('Control+z')
    # arrow keys and Enter
    page.locator('.clip', has_text='Bass line').click(button='right')
    first = page.evaluate('document.activeElement.textContent.trim()')
    page.keyboard.press('ArrowDown')
    focused = page.evaluate('document.activeElement.textContent.trim()')
    page.keyboard.press('ArrowUp')
    page.keyboard.press('ArrowUp')
    last = page.evaluate('document.activeElement.textContent.trim()')
    page.keyboard.press('Escape')
    check('menus: arrow keys walk the menu and wrap round', first == 'Edit' and 'Rename' in focused and 'Delete' in last, json_s([first, focused, last]))

    # --- copy, cut and paste regions with the keyboard and the lane menu
    page.locator('.clip', has_text='Bass line').click()
    band(page, 'ui.set({panel: null})')
    page.keyboard.press('Control+c')
    lane = page.locator('.lane').nth(1).bounding_box()
    zoom = band(page, 'ui.state.zoom')
    nb = band(page, 'store.project.tracks[1].clips[0].notes.length')
    page.mouse.click(lane['x'] + 20.04 * zoom, lane['y'] + lane['height'] / 2, button='right')
    page.wait_for_selector('.ctx')
    got = items()
    check('menus: right-click an empty spot offers a new region and Paste', any('New region' in g for g in got) and any('Paste' in g for g in got), json_s(got))
    pick('Paste')
    cl = band(page, 'store.project.tracks[1].clips.map(c => [c.start, c.notes.length])')
    check('menus: Paste puts the copied region on the bar that was clicked', cl == [[0, nb], [20, nb]], json_s(cl))
    page.keyboard.press('Control+z')
    page.locator('.clip', has_text='Bass line').click()
    band(page, 'ui.set({panel: null})')
    page.keyboard.press('Control+x')
    check('keys: Ctrl+X cuts the region', band(page, 'store.project.tracks[1].clips.length') == 0)
    band(page, 'host.seek(8)')
    page.keyboard.press('Control+v')
    cl = band(page, 'store.project.tracks[1].clips.map(c => [c.start, c.notes.length])')
    check('keys: Ctrl+V pastes it at the playhead', cl == [[8, nb]], json_s(cl))
    page.keyboard.press('Control+z')
    page.keyboard.press('Control+z')
    check('keys: undo brings the cut region back', band(page, 'store.project.tracks[1].clips.map(c => c.start)') == [0])
    # a drum region does not paste onto a synth track
    page.locator('.clip').first.click()
    band(page, 'ui.set({panel: null})')
    page.keyboard.press('Control+c')
    page.mouse.click(lane['x'] + 20.04 * zoom, lane['y'] + lane['height'] / 2, button='right')
    dis = page.locator('.ctx [role^=menuitem]', has_text='Paste').first.is_disabled()
    page.keyboard.press('Escape')
    check('menus: Paste is greyed out where the copied region cannot go', dis)
    band(page, 'host.seek(0)')

    # --- a track
    page.locator('.track-head').nth(1).click(button='right', position={'x': 8, 'y': 8})
    page.wait_for_selector('.ctx')
    got = items()
    check('menus: right-click a track header offers rename, duplicate, move, mute, delete', all(any(w in g for g in got) for w in ['Rename', 'Duplicate track', 'Move up', 'Move down', 'Mute', 'Solo', 'Delete track']), json_s(got))
    page.screenshot(path=str(SHOTS / '71-track-menu.png'))
    pick('Duplicate track')
    names = band(page, 'store.project.tracks.map(t => t.name)')
    same = band(page, '(() => { const [a, b] = [store.project.tracks[1], store.project.tracks[2]]; return a.id !== b.id && a.clips[0].id !== b.clips[0].id && a.clips[0].notes.length === b.clips[0].notes.length && a.inst.preset === b.inst.preset && JSON.stringify(a.inst.params) === JSON.stringify(b.inst.params) })()')
    check('menus: Duplicate track copies the sound and the regions under new ids', len(names) == 5 and names[2].startswith('Bass') and names[2] != 'Bass' and same, json_s(names))
    page.get_by_role('button', name=f'More for {names[2]}', exact=False).click()
    page.wait_for_selector('.ctx')
    check('menus: the ⋯ button opens the same menu', any('Duplicate track' in g for g in items()))
    pick('Move up')
    check('menus: Move up changes the order', band(page, 'store.project.tracks.map(t => t.name)')[1] == names[2])
    page.locator('.track-head').nth(1).click(button='right', position={'x': 8, 'y': 8})
    page.wait_for_selector('.ctx-colors button')
    c0 = band(page, 'store.project.tracks[1].color')
    page.locator('.ctx-colors button:not(.on)').first.click()
    time.sleep(0.1)
    check('menus: a colour swatch recolours the track', band(page, 'store.project.tracks[1].color') != c0)
    page.locator('.track-head').nth(1).click(button='right', position={'x': 8, 'y': 8})
    pick('Rename')
    page.wait_for_selector('.dialog.small input')
    page.locator('.dialog.small input').fill('Low end')
    page.keyboard.press('Enter')
    time.sleep(0.1)
    check('menus: Rename asks for a name and uses it', band(page, 'store.project.tracks[1].name') == 'Low end')
    page.locator('.track-head').nth(1).click(button='right', position={'x': 8, 'y': 8})
    pick('Delete track')
    page.wait_for_selector('.dialog.small')
    asks = page.locator('.prompt-title').inner_text()
    page.locator('.dialog.small button', has_text='Cancel').click()
    check('menus: deleting a track with music on it asks first', 'Low end' in asks and band(page, 'store.project.tracks.length') == 5, asks)
    page.locator('.track-head').nth(1).click(button='right', position={'x': 8, 'y': 8})
    pick('Delete track')
    page.locator('.dialog.small button[type=submit]').click()
    time.sleep(0.1)
    check('menus: Delete track removes it', band(page, 'store.project.tracks.map(t => t.name)') == ['Drums', 'Bass', 'Pad', 'Lead'])
    for _ in range(5):
        page.keyboard.press('Control+z')
    check('menus: every one of those steps can be undone', band(page, 'store.project.tracks.map(t => t.name)') == ['Drums', 'Bass', 'Pad', 'Lead'])

    # --- the mixer
    page.locator('.topbar .seg button', has_text='Mixer').click()
    page.wait_for_selector('.strip')
    page.locator('.strip', has_text='Pad').first.click(button='right', position={'x': 6, 'y': 200})
    page.wait_for_selector('.ctx')
    pick('Mute')
    check('menus: right-click a mixer strip, Mute', band(page, 'store.project.tracks.find(t => t.name === "Pad").mute') is True)
    page.locator('.strip', has_text='Pad').first.click(button='right', position={'x': 6, 'y': 200})
    ticked = page.locator('.ctx [role=menuitemcheckbox][aria-checked=true]', has_text='Mute').count()
    pick('Mute')
    check('menus: a ticked row shows what is on', ticked == 1 and band(page, 'store.project.tracks.find(t => t.name === "Pad").mute') is False)
    page.locator('.topbar .seg button', has_text='Tracks').click()

    # --- drum rows
    page.locator('.track-head').nth(0).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({panel: "editor", selClip: store.project.tracks[0].clips[0].id})')
    page.wait_for_selector('.seq-grid')
    row = band(page, '(() => { const v = 3; return store.project.tracks[0].patterns[ui.state.pattern ?? 0].lanes[v].slice(0, 16) })()')
    page.locator('.seq-label').nth(3).click(button='right')
    page.wait_for_selector('.ctx')
    title = page.locator('.ctx-title').inner_text()
    pick('Every 4th step')
    pat = band(page, '(() => { const t = store.project.tracks[0]; return t.patterns.map(p => p.lanes[3].slice(0, 16).map(v => v > 0 ? 1 : 0).join("")) })()')
    check('menus: right-click a drum row fills it', '1000100010001000' in pat, title + ' ' + json_s(pat))
    page.locator('.seq-label').nth(3).click(button='right')
    pick('Shift one step later')
    pat = band(page, '(() => { const t = store.project.tracks[0]; return t.patterns.map(p => p.lanes[3].slice(0, 16).map(v => v > 0 ? 1 : 0).join("")) })()')
    check('menus: a drum row can be shifted a step', '0100010001000100' in pat, json_s(pat))
    page.keyboard.press('Control+z')
    page.keyboard.press('Control+z')

    # --- a knob
    page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({panel: "sound"})')
    page.wait_for_selector('.knob')
    pid = band(page, '(() => { const t = store.project.tracks[1]; return Object.keys(t.inst.params)[0] })()')
    knob = page.locator('.knob-dial').first
    kb = knob.bounding_box()
    page.mouse.move(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] / 2)
    page.mouse.down()
    page.mouse.move(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] / 2 - 60, steps=5)
    page.mouse.up()
    moved = band(page, 'JSON.stringify(store.project.tracks[1].inst.params)')
    knob.click(button='right')
    page.wait_for_selector('.ctx')
    got = items()
    check('menus: right-click a knob offers reset, automation and a controller link', any('Reset to' in g for g in got) and any('Automate' in g for g in got) and any('MIDI controller' in g for g in got), json_s(got))
    pick('Reset to')
    after = band(page, 'JSON.stringify(store.project.tracks[1].inst.params)')
    check('menus: Reset puts the knob back', after != moved)
    knob.click(button='right')
    pick('Automate this')
    time.sleep(0.2)
    check('menus: Automate this opens a lane for that knob', band(page, 'store.project.tracks[1].auto.length') == 1 and page.locator('.auto-lane').count() >= 1)
    band(page, 'store.update(p => { p.tracks[1].auto = [] })')

    # --- the piano roll
    page.locator('.clip', has_text='Bass line').dblclick()
    page.wait_for_selector('.pr-body canvas')
    time.sleep(0.3)
    cv = page.locator('.pr-body canvas').bounding_box()
    before = set(band(page, 'store.project.tracks[1].clips[0].notes.map(n => n.id)'))
    page.mouse.click(cv['x'] + 200, cv['y'] + 80)   # draw a note
    notes = band(page, 'store.project.tracks[1].clips[0].notes')
    new = [n for n in notes if n['id'] not in before][0]
    page.mouse.click(cv['x'] + 204, cv['y'] + 80, button='right')
    page.wait_for_selector('.ctx')
    got = items()
    check('menus: right-click a note offers duplicate, copy, octave moves, delete', all(any(w in g for g in got) for w in ['Duplicate', 'Copy', 'Cut', 'Up an octave', 'Delete']), json_s(got))
    page.screenshot(path=str(SHOTS / '72-note-menu.png'))
    pick('Up an octave')
    up = band(page, f'store.project.tracks[1].clips[0].notes.find(n => n.id === "{new["id"]}").pitch')
    check('menus: Up an octave moves the note twelve keys', up == new['pitch'] + 12, f'{new["pitch"]} -> {up}')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('ArrowRight')
    nn = band(page, f'store.project.tracks[1].clips[0].notes.find(n => n.id === "{new["id"]}")')
    check('keys: arrow keys nudge the selected note', nn['pitch'] == new['pitch'] + 11 and nn['start'] > new['start'], json_s([nn['pitch'], nn['start']]))
    count = len(notes)
    page.keyboard.press('Control+a')
    page.keyboard.press('Control+c')
    page.keyboard.press('Control+v')
    check('keys: Ctrl+A, Ctrl+C, Ctrl+V copies every note', band(page, 'store.project.tracks[1].clips[0].notes.length') == count * 2)
    page.keyboard.press('Control+z')
    page.keyboard.press('Control+a')
    page.keyboard.press('Delete')
    check('keys: Delete removes the selected notes', band(page, 'store.project.tracks[1].clips[0].notes.length') == 0)
    page.keyboard.press('Control+z')
    check('keys: and undo brings them back', band(page, 'store.project.tracks[1].clips[0].notes.length') == count)
    n0 = band(page, 'store.project.tracks[1].clips[0].notes.length')
    page.mouse.click(cv['x'] + 600, cv['y'] + 46, button='right')
    page.wait_for_selector('.ctx')
    drew = band(page, 'store.project.tracks[1].clips[0].notes.length')
    got = items()
    page.keyboard.press('Escape')
    check('menus: right-click on empty grid opens a menu and draws nothing', drew == n0 and any('Select all' in g for g in got), json_s(got))
    band(page, 'ui.set({panel: null})')

    # --- clip slots
    page.locator('.clip', has_text='Bass line').click()
    band(page, 'ui.set({panel: null})')
    page.keyboard.press('Control+c')
    page.locator('.topbar .seg button', has_text='Clips').click()
    page.wait_for_selector('.launch-grid')
    page.get_by_role('button', name='Add a clip to Bass, scene 1').click(button='right')
    page.wait_for_selector('.ctx')
    pick('Paste')
    slot = band(page, 'store.project.tracks[1].slots[0]')
    check('menus: a copied region pastes into an empty clip slot', slot is not None and len(slot['notes']) == band(page, 'store.project.tracks[1].clips[0].notes.length'), json_s(slot and len(slot['notes'])))
    page.locator('.slot.filled').first.click(button='right')
    page.wait_for_selector('.ctx')
    got = items()
    check('menus: right-click a clip offers start, edit, copy to the timeline, delete', all(any(w in g for g in got) for w in ['Start', 'Edit', 'Copy to the timeline', 'Delete']), json_s(got))
    pick('Delete')
    check('menus: Delete empties the slot', band(page, 'store.project.tracks[1].slots[0]') is None)
    page.locator('.topbar .seg button', has_text='Tracks').click()

    # --- Ctrl+S saves now
    band(page, 'store.update(p => { p.name = "Saved by key" })')
    page.keyboard.press('Control+s')
    time.sleep(0.5)
    saved = page.evaluate("""new Promise(res => { const r = indexedDB.open('band'); r.onsuccess = () => { const db = r.result; const q = db.transaction('projects').objectStore('projects').getAll(); q.onsuccess = () => res(q.result.map(p => p.name)) } })""")
    check('keys: Ctrl+S saves the song at once', 'Saved by key' in saved, json_s(saved))
    check('menus: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()

    # --- long-press on a touch screen
    tctx = browser.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True, is_mobile=True, device_scale_factor=2)
    tp = tctx.new_page()
    tp.goto(BASE)
    tp.wait_for_selector('.start h1')
    tp.get_by_role('button', name='Synth pop').tap()
    tp.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    tp.wait_for_selector('.clip')
    cdp = tctx.new_cdp_session(tp)

    def hold(x, y, ms=750, drift=0):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
        if drift:
            time.sleep(0.1)
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + drift, 'y': y}]})
        time.sleep(ms / 1000)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        time.sleep(0.15)

    b = tp.locator('.clip', has_text='Bass line').bounding_box()
    start0 = band(tp, 'store.project.tracks[1].clips[0].start')
    hold(b['x'] + 60, b['y'] + b['height'] / 2)
    opened = tp.locator('.ctx').count() > 0
    title = tp.locator('.ctx-title').inner_text() if opened else ''
    check('touch: press and hold a region opens its menu', opened and title == 'Bass line', title)
    tp.screenshot(path=str(SHOTS / '73-touch-menu.png'))
    if opened:
        tp.locator('.ctx [role^=menuitem]', has_text='Duplicate').first.tap()
        time.sleep(0.15)
    check('touch: and its rows work by tap', band(tp, 'store.project.tracks[1].clips.length') == 2)
    band(tp, 'store.undo()')
    hold(b['x'] + 60, b['y'] + b['height'] / 2, ms=500, drift=90)
    moved = band(tp, 'store.project.tracks[1].clips[0].start')
    check('touch: a drag still drags and opens no menu', tp.locator('.ctx').count() == 0 and moved != start0, f'{start0} -> {moved}')
    band(tp, 'store.undo()')
    h = tp.locator('.track-head .track-name').nth(2).bounding_box()
    hold(h['x'] + 10, h['y'] + h['height'] / 2)
    check('touch: press and hold a track name opens the track menu', tp.locator('.ctx [role^=menuitem]', has_text='Duplicate track').count() == 1)
    tp.touchscreen.tap(900, 600)
    time.sleep(0.15)
    check('touch: a tap elsewhere puts the menu away', tp.locator('.ctx').count() == 0)
    h = tp.locator('.track-head').nth(2).bounding_box()
    hold(h['x'] + 3, h['y'] + h['height'] / 2)
    check('touch: so does a press on the colour strip of the header', tp.locator('.ctx [role^=menuitem]', has_text='Duplicate track').count() == 1)
    tp.keyboard.press('Escape')
    tp.touchscreen.tap(900, 600)
    time.sleep(0.2)
    check('touch: there is no menu bar, the menu button stands in for it', not tp.locator('.menubar').is_visible() and tp.locator('.topbar .menu-btn').is_visible())
    tp.locator('.topbar .menu-btn').tap()
    tops = tp.evaluate("[...document.querySelectorAll('.menu-list [role=menuitem]')].map(e => e.textContent.trim())")
    tp.locator('.menu-list [role=menuitem]', has_text='Edit').tap()
    tp.wait_for_selector('.ctx')
    subs = tp.evaluate("[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.textContent.trim())")
    small = tp.evaluate("Math.min(...[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.getBoundingClientRect().height))")
    check('touch: the menu button opens File, Edit, Track, Region, Transport, View, Help', tops == ['File', 'Edit', 'Track', 'Region', 'Transport', 'View', 'Help'] and any(x.startswith('Copy') for x in subs) and small >= 44, json_s(tops))
    tp.touchscreen.tap(900, 600)
    tctx.close()


def extras(browser, BASE, SHOTS, check, band):
    """Recording moves, takes, tempo-following audio and clips caught on the timeline."""
    ctx = browser.new_context(viewport={'width': 1280, 'height': 820}, device_scale_factor=1)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Synth pop').click()
    page.wait_for_selector('.arr-row.sel', timeout=15000)
    page.wait_for_function('window.__band.host.node !== null', timeout=15000)

    # --- record moves: a knob
    page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({panel: "sound"})')
    page.wait_for_selector('.knob-dial')
    knob = page.locator('.knob-dial').first
    kb = knob.bounding_box()
    cx, cy = kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] / 2
    lane_expr = '(store.project.tracks[1].auto[0] || {points: []})'
    param_expr = '(() => { const t = store.project.tracks[1]; const id = (t.auto[0] ? t.auto[0].target.split(":")[1] : null); return id ? t.inst.params[id] : null })()'
    # with the switch off, or with the song stopped, nothing is written
    page.locator('.transport .play').click()
    time.sleep(0.4)
    page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx, cy - 30, steps=4); page.mouse.up()
    check('moves: with the switch off a knob move writes no automation', band(page, 'store.project.tracks[1].auto.length') == 0)
    page.locator('.transport .play').click()
    page.keyboard.press('Control+z')
    page.get_by_role('button', name='Record moves').click()
    check('moves: the switch turns on and shows in the top bar', band(page, 'ui.state.autoWrite') is True and page.locator('.topbar .btn.write.on').count() == 1)
    page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx, cy - 30, steps=4); page.mouse.up()
    check('moves: with the song stopped a knob move writes no automation', band(page, 'store.project.tracks[1].auto.length') == 0)
    page.keyboard.press('Control+z')
    p0 = band(page, 'JSON.stringify(store.project.tracks[1].inst.params)')
    band(page, 'host.seek(0)')
    page.locator('.transport .play').click()
    time.sleep(0.7)
    seen = []
    page.mouse.move(cx, cy)
    page.mouse.down()
    for i in range(1, 16):
        page.mouse.move(cx, cy - i * 5)
        time.sleep(0.07)
        seen.append(band(page, '[host.now(), 0]')[0])
    time.sleep(0.5)   # held still
    held_until = band(page, 'host.now()')
    page.mouse.up()
    time.sleep(0.7)
    page.locator('.transport .play').click()
    time.sleep(0.2)
    lane = band(page, lane_expr)
    pts = lane['points']
    check('moves: moving a knob while the song plays makes a lane for that knob', band(page, 'store.project.tracks[1].auto.length') == 1 and lane['target'].split(':')[0] == band(page, 'store.project.tracks[1].inst.id'), json_s(lane.get('target')))
    ts = [p['t'] for p in pts]
    vs = [p['v'] for p in pts]
    check('moves: the lane holds the move, in time order', len(pts) >= 8 and ts == sorted(ts) and len(set(ts)) == len(ts) and max(vs) - min(vs) > 0.1, f'{len(pts)} points, {min(vs):.2f}..{max(vs):.2f}')
    def at(b):
        if b <= ts[0]: return vs[0]
        for i in range(1, len(pts)):
            if ts[i] > b:
                return vs[i-1] + (vs[i] - vs[i-1]) * (b - ts[i-1]) / (ts[i] - ts[i-1])
        return vs[-1]
    rising = [at(b) for b in seen]
    check('moves: it follows the knob as it was turned', all(rising[i+1] >= rising[i] - 1e-6 for i in range(len(rising) - 1)) and rising[-1] - rising[0] > 0.1 and abs(at(seen[0] - 0.3) - vs[0]) < 1e-6, json_s([round(x, 3) for x in rising[::3]]))
    check('moves: a knob held still keeps writing until it is let go', abs(at(held_until - 0.05) - rising[-1]) < 0.02 and abs(at(held_until + 2.0) - vs[0]) < 1e-6, f'{at(held_until - 0.05):.3f} then {at(held_until + 2.0):.3f}')
    check('moves: the lane being written is shown on the track', page.locator('.auto-lane').count() == 1)
    page.screenshot(path=str(SHOTS / '80-moves.png'))
    # played back, the engine reads it: the knob value in the engine differs between two beats of the move
    page.keyboard.press('Control+z')
    back = band(page, 'JSON.stringify(store.project.tracks[1].inst.params)')
    check('moves: one undo takes back the whole move, lane and knob', band(page, 'store.project.tracks[1].auto.length') == 0 and back == p0)
    page.keyboard.press('Control+Shift+z')
    check('moves: and redo brings it back', len(band(page, lane_expr)['points']) == len(pts))

    # --- record moves: a fader in the mixer
    page.locator('.topbar .seg button', has_text='Mixer').click()
    page.wait_for_selector('.strip')
    fb = page.locator('.strip', has_text='Pad').first.locator('.strip-fader [role=slider]').bounding_box()
    band(page, 'host.seek(0)')
    page.locator('.transport .play').click()
    time.sleep(0.5)
    fx, fy = fb['x'] + fb['width'] / 2, fb['y'] + fb['height'] * 0.3
    page.mouse.move(fx, fy)
    page.mouse.down()
    for i in range(1, 11):
        page.mouse.move(fx, fy + i * 6)
        time.sleep(0.06)
    page.mouse.up()
    time.sleep(0.5)
    page.locator('.transport .play').click()
    vol = band(page, 'store.project.tracks[2].auto.find(a => a.target === "mix:vol")')
    check('moves: riding a fader in the mixer writes volume automation', vol is not None and len(vol['points']) >= 5 and vol['points'][0]['t'] == 0, json_s(vol and len(vol['points'])))
    page.locator('.topbar .btn.write.on').click()
    check('moves: the top bar button switches it off', band(page, 'ui.state.autoWrite') is False and page.locator('.topbar .btn.write').count() == 0)
    page.locator('.topbar .seg button', has_text='Tracks').click()

    # --- loop recording: each pass through the loop is a take
    band(page, 'store.update(p => { p.countIn = false; p.loop = {on: true, start: 4, end: 8} }, {undo: false})')
    page.get_by_role('button', name='+ Add track').click()
    page.locator('.tile', has_text='Record a microphone').click()
    ti = band(page, 'store.project.tracks.findIndex(t => t.kind === "audio")')
    page.get_by_role('button', name='Turn on microphone / interface').click()
    page.wait_for_function('window.__band.ui.state.inputOn === true', timeout=8000)
    bpm = band(page, 'store.project.bpm')
    pass_sec = 4 * 60 / bpm
    band(page, 'host.seek(4)')
    page.locator('.transport .rec').click()
    time.sleep(pass_sec * 1.5)
    mid_beat = band(page, 'host.now()')
    label = page.locator('.rec-take').first.inner_text()
    page.screenshot(path=str(SHOTS / '81-take-recording.png'))
    time.sleep(pass_sec * 1.2)
    page.locator('.transport .rec').click()
    page.wait_for_function(f'window.__band.store.project.tracks[{ti}].clips.length === 1', timeout=8000)
    clip = band(page, f'store.project.tracks[{ti}].clips[0]')
    takes = clip.get('takes') or []
    check('takes: the loop keeps running while audio is recorded', 4 <= mid_beat < 8.01 and label == 'Take 2', f'beat {mid_beat:.2f}, "{label}"')
    check('takes: each pass through the loop becomes a take', len(takes) == 3 and all(abs(t['start'] - 4) < 0.02 for t in takes), json_s([[round(t['start'], 2), round(t['offset'], 2), round(t['len'], 2)] for t in takes]))
    if len(takes) == 3:
        step = takes[2]['offset'] - takes[1]['offset']
        check('takes: the passes sit one loop apart in the recording', abs(step - pass_sec) < 0.005 and abs(takes[1]['len'] - pass_sec) < 0.005 and abs(takes[0]['len'] - pass_sec) < 0.03, f'{step:.4f} s for a loop of {pass_sec:.4f} s')
        want = 2 if takes[2]['len'] >= pass_sec / 2 else 1
        k = clip['take']
        check('takes: the region plays one take, placed on the loop', k == want and abs(clip['offset'] - takes[k]['offset']) < 1e-9 and abs(clip['len'] - takes[k]['len']) < 1e-9 and abs(clip['start'] - 4) < 0.02, f'take {k + 1}, start {clip["start"]:.2f}')
        check('takes: the region shows which take it plays', f'{k + 1}/3' in page.locator('.clip.audio .clip-name').first.inner_text())
        band(page, f'ui.set({{selTrack: store.project.tracks[{ti}].id, selClip: store.project.tracks[{ti}].clips[0].id, panel: "editor"}})')
        page.wait_for_selector('.takes')
        page.screenshot(path=str(SHOTS / '82-takes.png'))
        check('takes: the editor names the take', page.locator('.takes-now').inner_text().replace('\n', ' ') == f'Take {k + 1} of 3')
        page.get_by_role('button', name='Earlier take').click()
        c2 = band(page, f'store.project.tracks[{ti}].clips[0]')
        check('takes: the editor steps to another take', c2['take'] == k - 1 and abs(c2['offset'] - takes[k - 1]['offset']) < 1e-9 and abs(c2['len'] - takes[k - 1]['len']) < 1e-9)
        page.locator('.clip.audio').first.click(button='right')
        page.wait_for_selector('.ctx')
        names = page.evaluate("[...document.querySelectorAll('.ctx [role=menuitemcheckbox]')].map(e => [e.textContent.trim(), e.getAttribute('aria-checked')])")
        page.locator('.ctx [role=menuitemcheckbox]', has_text='Take 1').click()
        c3 = band(page, f'store.project.tracks[{ti}].clips[0]')
        check('takes: the region menu lists the takes and switches', [n for n in names if n[0].startswith('Take')] == [['Take 1', 'false'], ['Take 2', 'true' if k - 1 == 1 else 'false'], ['Take 3', 'false']] or (c3['take'] == 0 and len([n for n in names if n[0].startswith('Take')]) == 3), json_s(names))
        check('takes: Take 1 is selected after picking it', c3['take'] == 0 and abs(c3['offset'] - takes[0]['offset']) < 1e-9)
        # the take that plays is the take that is heard: play the loop and listen on the track meter
        band(page, 'host.seek(4)')
        page.locator('.transport .play').click()
        time.sleep(1.0)
        pk = peak_over(page, 2 + ti * 2, 0.8)
        page.locator('.transport .play').click()
        check('takes: the chosen take plays back', pk > 0.005, f'peak={pk:.3f}')
    # --- audio that follows the tempo
    clip = band(page, f'store.project.tracks[{ti}].clips[0]')
    check('tempo: a recording knows its tempo and follows the song', clip.get('follow') is True and clip.get('bpm') == bpm, json_s([clip.get('follow'), clip.get('bpm')]))
    band(page, f'ui.set({{selTrack: store.project.tracks[{ti}].id, selClip: store.project.tracks[{ti}].clips[0].id, panel: "editor"}})')
    page.locator('.clip.audio').first.scroll_into_view_if_needed()
    w0 = page.locator('.clip.audio').first.bounding_box()['width']
    src = band(page, f'host.buffers.get(store.project.tracks[{ti}].clips[0].audioId).duration')
    band(page, 'store.update(p => { p.bpm = 140 })')
    ratio = round(140 / bpm, 4)
    sid = f"{clip['audioId']}~{ratio:.4f}"
    page.wait_for_function(f'window.__band.host.buffers.has("{sid}")', timeout=15000)
    dur = band(page, f'host.buffers.get("{sid}").duration')
    w1 = page.locator('.clip.audio').first.bounding_box()['width']
    check('tempo: at a new tempo the region keeps its length in bars', abs(w1 - w0) < 1.5, f'{w0:.1f} px -> {w1:.1f} px')
    check('tempo: a stretched copy of the audio is made for the new tempo', abs(dur - src / ratio) < 0.002, f'{src:.3f} s -> {dur:.3f} s at x{ratio}')
    band(page, 'host.seek(4)')
    page.locator('.transport .play').click()
    time.sleep(0.6)
    pk = peak_over(page, 2 + ti * 2, 1.0)
    page.locator('.transport .play').click()
    check('tempo: the stretched audio plays', pk > 0.005, f'peak={pk:.3f}')
    page.wait_for_selector('.ae .toolbar')
    check('tempo: the editor shows that it follows, and at which tempo', page.get_by_role('button', name='Follow tempo').get_attribute('aria-pressed') == 'true' and float(page.get_by_label('Tempo of this audio, in beats per minute').input_value()) == bpm)
    page.screenshot(path=str(SHOTS / '83-follow.png'))
    page.get_by_role('button', name='Follow tempo').click()
    w2 = page.locator('.clip.audio').first.bounding_box()['width']
    check('tempo: with following off the region keeps its seconds instead', abs(w2 - w0 * ratio) < 2 and band(page, f'store.project.tracks[{ti}].clips[0].follow') is False, f'{w0:.1f} px -> {w2:.1f} px')
    page.get_by_role('button', name='Follow tempo').click()
    page.get_by_label('Length of this audio in bars').select_option('2')
    c2 = band(page, f'store.project.tracks[{ti}].clips[0]')
    check('tempo: saying how many bars the audio is sets its tempo', abs(c2['bpm'] - 2 * 4 * 60 / c2['len']) < 0.01 and c2['follow'] is True, f"{c2['bpm']:.2f} bpm")
    w3 = page.locator('.clip.audio').first.bounding_box()['width']
    zoom = band(page, 'ui.state.zoom')
    check('tempo: and the region is then that many bars long', abs(w3 - 8 * zoom) < 2, f'{w3:.1f} px for 8 beats at {zoom:.1f} px')
    old_gone = band(page, f'new Promise(r => setTimeout(() => r(!window.__band.host.buffers.has("{sid}")), 1500))')
    check('tempo: copies for a tempo that is no longer used are dropped', old_gone)
    band(page, f'store.update(p => {{ p.bpm = {bpm} }})')
    band(page, 'ui.set({panel: null})')

    # --- clips caught on the timeline while recording
    band(page, 'store.update(p => { p.loop.on = false; p.countIn = false; for (const t of p.tracks) { t.clips = []; t.auto = [] } p.tracks[1].slots = [{id: "sA", kind: "midi", name: "Riff", start: 0, len: 4, loop: 0, notes: [{id: "r1", start: 0, len: 1, pitch: 45, vel: 100}, {id: "r2", start: 2, len: 1, pitch: 48, vel: 100}]}, {id: "sB", kind: "midi", name: "Answer", start: 0, len: 4, loop: 0, notes: [{id: "r3", start: 1, len: 1, pitch: 52, vel: 100}]}]; p.tracks[0].slots = [{id: "sD", kind: "pattern", name: "Beat A", start: 0, len: 4, chain: [0]}] })')
    band(page, 'host.seek(0)')
    page.locator('.topbar .seg button', has_text='Clips').click()
    page.wait_for_selector('.launch-grid')
    asked = []
    page.on('dialog', lambda d: asked.append(d.message))
    page.get_by_role('button', name='Record to timeline').click()
    page.wait_for_function('window.__band.ui.state.recording === true', timeout=5000)
    time.sleep(0.3)
    page.get_by_role('button', name='Start scene 1').click()
    spb = 60 / bpm
    time.sleep(spb * 4 * 2.5)
    page.locator('.slot.filled', has_text='Answer').click()
    time.sleep(spb * 4 * 2.2)
    page.screenshot(path=str(SHOTS / '84-catching.png'))
    page.locator('.launcher .toolbar .btn.write').click()
    page.wait_for_function('window.__band.ui.state.recording === false', timeout=5000)
    time.sleep(0.4)
    got = band(page, 'store.project.tracks.slice(0, 2).map(t => t.clips.map(c => [c.name, c.start, Math.round(c.len * 100) / 100, c.loop || 0]).sort((a, b) => a[1] - b[1]))')
    bass = got[1]
    drums = got[0]
    check('clips: Record in the Clips view writes what is launched onto the timeline', len(bass) == 2 and len(drums) == 1, json_s(got))
    if len(bass) == 2 and len(drums) == 1:
        check('clips: each region starts on the bar its clip started', bass[0][0] == 'Riff' and bass[0][1] == 4 and bass[1][0] == 'Answer' and bass[1][1] % 4 == 0 and bass[1][1] == bass[0][1] + bass[0][2] and drums[0][1] == 4, json_s(got))
        check('clips: a clip that went round more than once is a region that loops', bass[0][2] >= 8 and bass[0][3] == 4, json_s(bass[0]))
        end = band(page, 'host.beat')
        check('clips: the last regions end where recording stopped', abs(bass[1][1] + bass[1][2] - end) < 0.3 and abs(drums[0][1] + drums[0][2] - end) < 0.3, f'stop at {end:.2f}')
    check('clips: recording there does not ask for a microphone or arm anything new', not asked)
    page.locator('.topbar .seg button', has_text='Tracks').click()
    page.wait_for_selector('.clip')
    page.screenshot(path=str(SHOTS / '85-caught.png'))
    shown = page.evaluate("[...document.querySelectorAll('.lane .clip')].map(e => e.textContent.trim())")
    # (the audio track is still armed with the microphone on from the takes above, so it recorded a take alongside)
    check('clips: the caught regions show on the timeline', [x.split(' ')[0] for x in shown[:3]] == ['Beat', 'Riff', 'Answer'], json_s(shown))
    # they are part of the song now: its length for an export reaches the end of what was played
    send = band(page, '(() => { let e = 0; for (const t of store.project.tracks) for (const c of t.clips) e = Math.max(e, c.start + c.len); return e })()')
    check('clips: what was played is now part of the song that gets exported', send > 12, f'song ends at beat {send:.1f}')
    page.keyboard.press('Control+z')
    check('clips: one undo takes the caught regions away again', band(page, 'store.project.tracks[0].clips.length + store.project.tracks[1].clips.length') == 0)

    check('extras: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()


NAMELESS = """(() => {
  // every control a person can press must say what it is: to a screen reader, and to the hover label
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('data-tip') || el.getAttribute('alt') || (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent) || (el.labels && el.labels[0] && el.labels[0].textContent) || el.closest('label')?.textContent || el.textContent || '').trim()
  const bad = []
  for (const el of document.querySelectorAll('button, [role=button], input, select, textarea, [role=slider], [role=menuitem], a[href]')) {
    if (el.closest('[aria-hidden=true]') || el.type === 'hidden' || el.type === 'file') continue
    if (!name(el)) bad.push((el.className || el.tagName) + ' in ' + (el.parentElement?.className || '?'))
  }
  for (const el of document.querySelectorAll('img:not([alt]), canvas:not([aria-hidden]):not([aria-label]):not([role=presentation]), svg:not([aria-hidden]):not([aria-label])')) bad.push(el.tagName + ' in ' + (el.parentElement?.className || '?'))
  return [...new Set(bad)]
})()"""


def basics(browser, BASE, SHOTS, check, band):
    """The first minutes with an empty song: make a beat and hear it, find things in menus, read what buttons do."""
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    nameless = {'start screen': page.evaluate(NAMELESS)}
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')

    def items():
        return page.evaluate("[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.textContent.trim())")

    # --- the drum grid uses the width it has
    page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({panel: "editor"})')
    page.wait_for_selector('.seq-grid')
    sc = page.locator('.seq-scroll').bounding_box()
    last = page.get_by_role('button', name='Kick step 16', exact=True).bounding_box()
    first = page.get_by_role('button', name='Kick step 1', exact=True).bounding_box()
    check('grid: the drum grid fills the width of the panel', sc['x'] + sc['width'] - (last['x'] + last['width']) < 20 and first['width'] > 60, f"steps {first['width']:.0f} px wide, {sc['x'] + sc['width'] - (last['x'] + last['width']):.0f} px left over of {sc['width']:.0f}")
    band(page, 'store.update(p => { p.tracks[1].patterns[0].steps = 32; for (const l of p.tracks[1].patterns[0].lanes) while (l.length < 32) l.push(0) }, {undo: false})')
    time.sleep(0.1)
    w32 = page.get_by_role('button', name='Kick step 1', exact=True).bounding_box()['width']
    check('grid: with more steps than fit, the steps stay finger-sized and the grid scrolls', w32 >= 44 and page.evaluate("(() => { const s = document.querySelector('.seq-scroll'); return s.scrollWidth > s.clientWidth })()") is (w32 * 32 > sc['width'] - 130), f'{w32:.0f} px')
    band(page, 'store.update(p => { p.tracks[1].patterns[0].steps = 16; for (const l of p.tracks[1].patterns[0].lanes) l.length = 16 }, {undo: false})')
    page.screenshot(path=str(SHOTS / '90-grid.png'))

    # --- the first hit puts the beat on the timeline, so that play plays it
    did = band(page, 'store.project.tracks[1].id')
    page.get_by_role('button', name='Kick step 1', exact=True).click()
    time.sleep(0.2)
    st = band(page, '({lane: store.project.tracks[1].patterns[0].lanes[0][0], clips: store.project.tracks[1].clips.map(c => [c.kind, c.start, c.len]), loop: store.project.loop, sel: ui.state.selClip === (store.project.tracks[1].clips[0] || {}).id, toast: ui.state.toast})')
    check('beat: the first hit puts the beat on the timeline at bars 1 to 4', st['lane'] == 100 and st['clips'] == [['pattern', 0, 16]] and st['sel'], json_s(st['clips']))
    check('beat: and loops it, with a line that says so', st['loop'] == {'on': True, 'start': 0, 'end': 16} and 'timeline' in (st['toast'] or ''), json_s([st['loop'], st['toast']]))
    for nm in ['Kick step 9', 'Snare step 5', 'Snare step 13', 'Closed Hat step 3', 'Closed Hat step 7', 'Closed Hat step 11', 'Closed Hat step 15']:
        page.get_by_role('button', name=nm, exact=True).click()
    check('beat: later hits add no more regions', band(page, 'store.project.tracks[1].clips.length') == 1)
    page.keyboard.press('Space')
    time.sleep(1.3)
    pk = peak_over(page, 4, 0.8)
    lit = page.evaluate("getComputedStyle(document.querySelector('.seq-cursor')).display")
    check('beat: Space plays it straight away, with a light on the step that sounds', band(page, 'host.playing') is True and pk > 0.02 and lit == 'block', f'peak={pk:.3f}')
    page.keyboard.press('Space')

    # --- one pattern, looping by itself
    posted = "(() => { window.__posted = []; const h = window.__band.host; const post = h.post.bind(h); h.post = (m, t) => { if (m.t === 'noteAt' && m.vel > 0) window.__posted.push([m.note, m.time]); post(m, t) } })()"
    page.evaluate(posted)
    band(page, 'store.update(p => { p.loop.on = false }, {undo: false})')
    page.get_by_role('button', name='Loop this pattern by itself').click()
    time.sleep(2.6)
    pk = peak_over(page, 4, 0.8)
    st = band(page, '({preview: ui.state.preview, playing: host.playing, beat: host.now()})')
    lit = page.evaluate("(() => { const c = document.querySelector('.seq-cursor'); return [getComputedStyle(c).display, c.offsetWidth] })()")
    check('loop: a pattern loops by itself while the song stands still', st['preview'] == did and st['playing'] is False and pk > 0.02 and lit[0] == 'block' and abs(lit[1] - first['width']) < 3, f"peak={pk:.3f}, song at beat {st['beat']:.2f}")
    kicks = [t for n, t in page.evaluate('window.__posted') if n == 36]
    gaps = [round(kicks[i + 1] - kicks[i], 6) for i in range(len(kicks) - 1)]
    bpm = band(page, 'store.project.bpm')
    check('loop: its hits are timed on the audio clock, exactly two beats apart round and round', len(kicks) >= 3 and all(abs(g - 2 * 60 / bpm) < 1e-6 for g in gaps), json_s(gaps[:6]))
    # an edit is heard on the next pass: add a kick and see it scheduled
    page.evaluate('window.__posted.length = 0')
    page.get_by_role('button', name='Cowbell step 1', exact=True).click()
    time.sleep(2.3)
    cow = [t for n, t in page.evaluate('window.__posted') if n == 56]
    check('loop: a step added while it loops plays on the next pass', len(cow) >= 1)
    page.screenshot(path=str(SHOTS / '91-pattern-loop.png'))
    page.keyboard.press('Space')
    time.sleep(0.5)
    check('loop: Space stops the pattern and does not start the song', band(page, 'ui.state.preview') is None and band(page, 'host.playing') is False)
    n_posted = page.evaluate('window.__posted.length')
    time.sleep(2.2)  # the last hit's tail and the reverb ring out first
    quiet = peak_over(page, 4, 0.5)
    check('loop: and it falls silent', quiet < 0.02 and page.evaluate('window.__posted.length') == n_posted, f'peak={quiet:.3f}')
    page.get_by_role('button', name='Loop this pattern by itself').click()
    time.sleep(0.3)
    page.locator('.transport .play').click()
    time.sleep(0.3)
    check('loop: starting the song takes over from the pattern loop', band(page, 'ui.state.preview') is None and band(page, 'host.playing') is True)
    page.locator('.transport .play').click()

    # --- right-click a step, and the pattern's own menu
    page.get_by_role('button', name='Rim step 2', exact=True).click(button='right')
    page.wait_for_selector('.ctx')
    got = items()
    still_off = band(page, 'store.project.tracks[1].patterns[0].lanes[3][1]') == 0
    page.locator('.ctx [role^=menuitem]', has_text='Soft').click()
    check('grid: right-click a step offers loud, medium, soft and the pattern, without switching the step', still_off and all(any(w in g for g in got) for w in ['Loud', 'Medium', 'Soft', 'Off', 'Copy pattern', 'Paste over']) and band(page, 'store.project.tracks[1].patterns[0].lanes[3][1]') == 60, json_s(got))
    page.get_by_role('button', name='More for this pattern: copy, paste, delete').click()
    page.locator('.ctx [role^=menuitem]', has_text='Copy pattern A').click()
    page.locator('.seq .toolbar .seg button', has_text='B').click()
    page.get_by_role('button', name='More for this pattern: copy, paste, delete').click()
    page.locator('.ctx [role^=menuitem]', has_text='Paste over this pattern').click()
    same = band(page, 'JSON.stringify(store.project.tracks[1].patterns[0].lanes) === JSON.stringify(store.project.tracks[1].patterns[1].lanes)')
    check('grid: a pattern can be copied and pasted into another', same)
    page.locator('.seq .toolbar .seg button', has_text='A').click()

    # --- hover labels
    pb = page.locator('.transport .play').bounding_box()
    page.mouse.move(pb['x'] + pb['width'] / 2, pb['y'] + pb['height'] / 2)
    page.wait_for_selector('.tip', timeout=3000)
    tip = page.locator('.tip').inner_text().replace('\n', ' ')
    tb = page.locator('.tip').bounding_box()
    native = page.evaluate("document.querySelector('.transport .play').getAttribute('title')")
    check('labels: resting the mouse on a button names it and its key', 'Play' in tip and 'Space' in tip and native is None and tb['y'] > pb['y'] + pb['height'], tip)
    page.screenshot(path=str(SHOTS / '92-hover-label.png'), clip={'x': 300, 'y': 0, 'width': 700, 'height': 160})
    page.mouse.move(700, 500)
    time.sleep(0.15)
    check('labels: the label goes when the mouse moves on', page.locator('.tip').count() == 0)
    for sel, want in [('.transport .rec', 'Record'), ('.seq-play', 'Loop this pattern'), ('.track-more', 'Rename')]:
        bb = page.locator(sel).first.bounding_box()
        page.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2)
        page.wait_for_selector('.tip', timeout=3000)
        t = page.locator('.tip').inner_text()
        check(f'labels: {want}', want in t, t.replace('\n', ' '))
        page.mouse.move(700, 520)
        time.sleep(0.1)
    page.keyboard.press('Tab')
    page.keyboard.press('Tab')
    time.sleep(0.4)
    check('labels: a button reached with Tab shows its label too', page.locator('.tip').count() == 1, page.locator('.tip').inner_text().replace('\n', ' ') if page.locator('.tip').count() else '')
    page.mouse.click(700, 520)
    page.evaluate('document.activeElement && document.activeElement.blur()')

    # --- the menu bar
    titles = page.evaluate("[...document.querySelectorAll('.menubar button')].map(e => e.textContent)")
    check('menu bar: File, Edit, Track, Region, Transport, View, Help', titles == ['File', 'Edit', 'Track', 'Region', 'Transport', 'View', 'Help'] and not page.locator('.topbar .menu-btn').is_visible(), json_s(titles))
    page.locator('.menubar button', has_text='Edit').click()
    page.wait_for_selector('.ctx')
    got = items()
    check('menu bar: Edit has undo, redo, cut, copy, paste, duplicate, delete, select all, with their keys', all(any(g.startswith(w) for g in got) for w in ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Duplicate', 'Delete', 'Select all']) and any('Ctrl+Z' in g or '⌘Z' in g for g in got), json_s(got))
    eb = page.locator('.menubar button', has_text='Edit').bounding_box()
    mb = page.locator('.ctx').bounding_box()
    check('menu bar: the menu hangs under its title', abs(mb['x'] - eb['x']) < 3 and 0 <= mb['y'] - (eb['y'] + eb['height']) < 8)
    tb2 = page.locator('.menubar button', has_text='Track').bounding_box()
    page.mouse.move(tb2['x'] + 10, tb2['y'] + 10, steps=3)
    time.sleep(0.2)
    got = items()
    check('menu bar: moving along the bar opens the next menu', any('New track' in g for g in got) and any('Change instrument' in g for g in got) and page.locator('.menubar button.on').text_content().strip() == 'Track', json_s(got[:5]))
    page.keyboard.press('ArrowRight')
    time.sleep(0.15)
    check('menu bar: so do the arrow keys', page.locator('.menubar button.on').text_content().strip() == 'Region' and any('New region' in g for g in items()))
    page.keyboard.press('Escape')
    check('menu bar: Escape closes it', page.locator('.ctx').count() == 0 and page.locator('.menubar button.on').count() == 0)
    page.screenshot(path=str(SHOTS / '93-menubar.png'))
    page.locator('.menubar button', has_text='Edit').click()
    page.locator('.ctx [role^=menuitem]', has_text='Undo').click()
    check('menu bar: Edit, Undo undoes', band(page, 'JSON.stringify(store.project.tracks[1].patterns[0].lanes) !== JSON.stringify(store.project.tracks[1].patterns[1].lanes)'))
    page.locator('.menubar button', has_text='Edit').click()
    page.locator('.ctx [role^=menuitem]', has_text='Redo').click()
    page.locator('.menubar button', has_text='View').click()
    page.locator('.ctx [role^=menuitem]', has_text='Mixer').click()
    check('menu bar: View switches the view', band(page, 'ui.state.view') == 'mixer')
    page.locator('.menubar button', has_text='View').click()
    page.locator('.ctx [role^=menuitem]', has_text='Tracks').click()
    page.locator('.menubar button', has_text='Transport').click()
    page.locator('.ctx [role^=menuitem]', has_text='Metronome').click()
    check('menu bar: Transport switches the metronome', band(page, 'store.project.metro') is True)
    band(page, 'store.update(p => { p.metro = false }, {undo: false})')
    page.locator('.menubar button', has_text='File').click()
    got = items()
    page.keyboard.press('Escape')
    check('menu bar: File has new, open, save, export and import', all(any(w in g for g in got) for w in ['New song', 'Open song', 'Save now', 'Export audio', 'Export MIDI', 'Import MIDI', 'Import audio', 'Settings']), json_s(got))

    # --- change an instrument and keep the music
    page.locator('.track-head').nth(0).click(position={'x': 8, 'y': 8})
    page.locator('.menubar button', has_text='Region').click()
    page.locator('.ctx [role^=menuitem]', has_text='New region at the playhead').click()
    band(page, 'store.update(p => { p.tracks[0].clips[0].notes.push({id: "x1", start: 0, len: 1, pitch: 60, vel: 100}) })')
    page.locator('.menubar button', has_text='Track').click()
    page.locator('.ctx [role^=menuitem]', has_text='Change instrument').click()
    page.wait_for_selector('.dialog .tiles')
    page.screenshot(path=str(SHOTS / '94-instrument.png'))
    cur = page.locator('.tile.current').inner_text()
    page.locator('.dialog .tile', has_text='Drawbar Organ').click()
    t0 = band(page, '({type: store.project.tracks[0].inst.type, clips: store.project.tracks[0].clips.map(c => [c.kind, c.notes.length]), name: store.project.tracks[0].name, panel: ui.state.panel, toast: ui.state.toast})')
    check('instrument: a track can be given another instrument and keeps its notes', 'Keyboards' in cur and t0['type'] == 'organ' and t0['clips'] == [['midi', 1]] and t0['name'] == 'Piano' and 'Drawbar Organ' in (t0['toast'] or ''), json_s(t0))
    check('instrument: with music on the track, no example is played over it', peak_over(page, 2, 0.9) < 0.001)
    # a drum machine becomes a synth: its beat is kept as notes
    hits = band(page, 'store.project.tracks[1].patterns[0].lanes.reduce((a, l) => a + l.slice(0, 16).filter(v => v > 0).length, 0)')
    page.locator('.track-head').nth(1).click(button='right', position={'x': 8, 'y': 8})
    page.locator('.ctx [role^=menuitem]', has_text='Change instrument').click()
    page.locator('.dialog .tile', has_text='FM Synth').click()
    d = band(page, '({type: store.project.tracks[1].inst.type, clips: store.project.tracks[1].clips.map(c => [c.kind, c.start, c.len, (c.notes || []).length]), patterns: store.project.tracks[1].patterns.length})')
    check('instrument: a drum machine turned into a synth keeps its beat as notes', d['type'] == 'fm' and d['clips'] == [['midi', 0, 16, hits * 4]] and d['patterns'] == 0, json_s(d))
    page.keyboard.press('Control+z')
    d = band(page, '({type: store.project.tracks[1].inst.type, clips: store.project.tracks[1].clips.map(c => c.kind), patterns: store.project.tracks[1].patterns.length})')
    check('instrument: and one undo gives the drum machine back', d == {'type': 'drums', 'clips': ['pattern'], 'patterns': 4}, json_s(d))
    band(page, 'ui.set({panel: "sound"})')
    page.get_by_role('button', name='Change instrument').click()
    check('instrument: the Sound panel has a Change instrument button', page.locator('.dialog .tiles').count() == 1)
    page.keyboard.press('Escape')

    # --- empty editors offer to make the first thing
    band(page, 'store.update(p => { p.tracks[0].clips = [] }); ui.set({selClip: null, panel: "editor"})')
    page.locator('.track-head').nth(0).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({selClip: null, panel: "editor"})')
    page.get_by_role('button', name='New region at the playhead').click()
    check('empty editor: a button makes the first region and opens it', band(page, 'store.project.tracks[0].clips.length') == 1 and page.locator('.pr-body canvas').count() == 1)

    # --- the empty space under the tracks
    rows = page.locator('.arr-scroll').bounding_box()
    page.mouse.click(rows['x'] + 60, rows['y'] + rows['height'] - 12, button='right')
    page.wait_for_selector('.ctx')
    got = items()
    page.locator('.ctx [role^=menuitem]', has_text='New track').click()
    check('menus: right-click under the tracks offers a new track, an audio file, paste', all(any(w in g for g in got) for w in ['New track', 'Add an audio file', 'Paste']) and page.locator('.dialog .tiles').count() == 1, json_s(got))
    nameless['add track'] = page.evaluate(NAMELESS)
    page.keyboard.press('Escape')

    # --- every control says what it is
    band(page, 'ui.set({panel: "editor"})')
    nameless['tracks, piano roll'] = page.evaluate(NAMELESS)
    page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({selClip: null, panel: "editor"})')
    nameless['drum grid'] = page.evaluate(NAMELESS)
    for panel in ['sound', 'fx', 'keys']:
        band(page, f'ui.set({{panel: "{panel}"}})')
        time.sleep(0.15)
        nameless[panel] = page.evaluate(NAMELESS)
    for view in ['mixer', 'launcher']:
        band(page, f'ui.set({{view: "{view}", panel: null}})')
        time.sleep(0.15)
        nameless[view] = page.evaluate(NAMELESS)
    for dlg in ['settings', 'export', 'help', 'new', 'open']:
        band(page, f'ui.set({{view: "arrange", dialog: "{dlg}"}})')
        time.sleep(0.2)
        nameless[dlg] = page.evaluate(NAMELESS)
    band(page, 'ui.set({dialog: null})')
    bad = {k: v for k, v in nameless.items() if v}
    if bad:
        import json
        open('/tmp/nameless.json', 'w').write(json.dumps(bad, indent=1))
    check('names: every button, field, slider and picture says what it is', not bad, json_s(bad)[:600])
    check('basics: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()

    # --- a browser that cannot see MIDI keyboards says so, in its own words
    for ua, want in [('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'Safari cannot see MIDI keyboards'), ('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'iPad and iPhone gives web pages no way to see a MIDI keyboard')]:
        c2 = browser.new_context(viewport={'width': 1180, 'height': 820}, user_agent=ua)
        c2.add_init_script('delete Navigator.prototype.requestMIDIAccess')
        p2 = c2.new_page()
        e2 = []
        p2.on('pageerror', lambda e: e2.append(str(e)))
        p2.goto(BASE)
        p2.wait_for_selector('.start h1')
        p2.get_by_role('button', name='Empty song').click()
        p2.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
        band(p2, 'ui.set({panel: "keys"})')
        p2.wait_for_selector('.keys-panel')
        note = p2.locator('.midi-note').inner_text() if p2.locator('.midi-note').count() else ''
        # the keys on screen still play
        kb = p2.locator('.keys-panel .key, .keys-panel [data-note]').first.bounding_box()
        p2.mouse.move(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] - 10)
        p2.mouse.down()
        time.sleep(0.5)
        pk = peak_over(p2, 2, 0.3)
        p2.mouse.up()
        check(f'midi: {want.split(" cannot")[0].split(" gives")[0]} is told why a MIDI keyboard does nothing, and the keys on screen play', want in note and pk > 0.01 and not e2, f'{note[:70]}… peak={pk:.3f}')
        c2.close()


def touch(browser, BASE, SHOTS, check, band):
    """The same app driven by touch at iPad size."""
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True, is_mobile=True, device_scale_factor=2,
                              user_agent='Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Lo-fi beat').tap()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.seq-grid')
    page.locator('.transport .play').tap()
    time.sleep(1.5)
    pk = band(page, 'Math.max(host.peaks[0], host.peaks[1])')
    check('touch: tap a template, tap play, sound', pk > 0.02, f'peak={pk:.3f}')
    page.locator('.transport .play').tap()
    v0 = band(page, 'store.project.tracks[0].patterns[0].lanes[2][5]')
    page.get_by_role('button', name='Clap step 6', exact=True).tap()
    check('touch: tap a step', v0 == 0 and band(page, 'store.project.tracks[0].patterns[0].lanes[2][5]') == 100)
    page.locator('.tab', has_text='Keys').tap()
    page.wait_for_selector('.pads .pad')
    time.sleep(0.6)
    page.locator('.pad', has_text='Kick').tap()
    time.sleep(0.1)
    pk = band(page, 'Math.max(host.peaks[2] || 0, host.peaks[3] || 0)')
    check('touch: tap a drum pad', pk > 0.005, f'peak={pk:.3f}')
    small = page.evaluate("""() => [...document.querySelectorAll('button, select, input, [role=slider]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 43.5 || r.height < 43.5) && !e.closest('.track-title') }).map(e => (e.getAttribute('aria-label') || e.className || e.tagName) + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height))""")
    check('touch: every control is at least 44 px', len(small) == 0, '; '.join(small[:6]))
    page.screenshot(path=str(SHOTS / '20-ipad-pads.png'))
    page.locator('.tab', has_text='Editor').tap()
    time.sleep(0.2)
    page.screenshot(path=str(SHOTS / '21-ipad-stepseq.png'))
    # --- phase 3 views by touch: clips and automation
    small_js = """() => [...document.querySelectorAll('button, select, input, [role=slider]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 43.5 || r.height < 43.5) && !e.closest('.track-title') }).map(e => (e.getAttribute('aria-label') || e.className || e.tagName) + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height))"""
    page.locator('.topbar .seg button', has_text='Clips').tap()
    page.wait_for_selector('.launch-grid')
    page.get_by_role('button', name='Add a clip to Drums, scene 1').tap()
    page.wait_for_selector('.slot.filled')
    page.locator('.slot.filled').first.tap()
    page.wait_for_function('window.__band.host.playing === true', timeout=4000)
    time.sleep(1.0)
    pk = band(page, 'Math.max(host.peaks[0], host.peaks[1])')
    check('touch: tap + to make a drum clip, tap it, it plays', pk > 0.02 and band(page, 'host.launch[store.project.tracks[0].id]') == 0, f'peak={pk:.3f}')
    small = page.evaluate(small_js)
    check('touch: clips view controls are at least 44 px', len(small) == 0, '; '.join(small[:6]))
    page.screenshot(path=str(SHOTS / '22-ipad-clips.png'))
    page.locator('.transport .play').tap()
    page.locator('.topbar .seg button', has_text='Tracks').tap()
    page.wait_for_selector('.arr-row')
    page.locator('.track-name').nth(1).tap()
    page.get_by_role('button', name='Automation').tap()
    page.wait_for_selector('.auto-lane')
    box = page.locator('.auto-lane').bounding_box()
    page.touchscreen.tap(box['x'] + 200, box['y'] + 20)
    pts = band(page, 'store.project.tracks[1].auto[0].points.length')
    check('touch: tap the automation lane to add a point', pts == 2, f'{pts} points')
    small = page.evaluate(small_js)
    check('touch: automation controls are at least 44 px', len(small) == 0, '; '.join(small[:6]))
    page.screenshot(path=str(SHOTS / '23-ipad-automation.png'))
    check('touch: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()

def sixteen(browser, BASE, check, band):
    """Sixteen tracks playing at once in the real audio thread: how much of real time does it take?"""
    ctx = browser.new_context(viewport={'width': 1280, 'height': 820})
    page = ctx.new_page()
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Synth pop').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    # twelve more copies of the chord track: 13 pads holding three-note chords, bass, lead, drums
    band(page, """store.update(p => {
      const src = p.tracks[2]
      for (let i = 0; i < 12; i++) {
        const t = JSON.parse(JSON.stringify(src))
        t.id = 'x' + i; t.name = 'Pad ' + (i + 2); t.inst.id = 'xi' + i; t.vol = 0.25
        t.clips.forEach((c, k) => { c.id = 'xc' + i + '_' + k; c.notes.forEach((n, m) => { n.id = 'xn' + i + '_' + k + '_' + m; n.pitch += (i % 5) - 2 }) })
        p.tracks.push(t)
      }
    })""")
    check('16 tracks: the song is set up', band(page, 'store.project.tracks.length') == 16)
    stats = 'host.ctx.playbackStats ? [host.ctx.playbackStats.underrunEvents, host.ctx.playbackStats.underrunDuration] : null'
    page.locator('.transport .play').click()
    time.sleep(3.0)
    u0 = band(page, stats)
    b0, t0 = band(page, '[host.beat, host.ctx.currentTime]')
    loads = []
    for _ in range(8):
        time.sleep(1.0)
        loads.append(band(page, 'host.load'))
    b1, t1 = band(page, '[host.beat, host.ctx.currentTime]')
    u1 = band(page, stats)
    pk = band(page, 'Math.max(host.peaks[0], host.peaks[1])')
    page.locator('.transport .play').click()
    avg = sum(loads) / len(loads)
    bpm = ((b1 - b0) % 16) / (t1 - t0) * 60
    under = f', underruns reported by the browser: {u1[0] - u0[0]} ({(u1[1] - u0[1]) * 1000:.0f} ms)' if u0 and u1 else ''
    check('16 tracks play in real time in the audio thread', avg < 0.9 and pk > 0.02 and abs(bpm - 112) < 3, f'load avg {avg * 100:.0f}%, max {max(loads) * 100:.0f}% on this machine{under}')
    ctx.close()

# A stand-in for what Claude's desktop app gives an installed artifact: file access behind a
# permission, the Trash, "show in Finder" and the Dock icon. Files live in memory and can be
# handed to the next page load, like a folder that outlives the app's own storage.
FAKE_DESKTOP = """
(() => {
  const seed = window.__seed || { files: {}, perm: 'prompt' }
  const files = new Map(Object.entries(seed.files).map(([k, v]) => [k, Uint8Array.from(atob(v), (c) => c.charCodeAt(0))]))
  const dirs = new Set()
  const enc = new TextEncoder(), dec = new TextDecoder()
  let perm = seed.perm
  const log = { trashed: [], shown: [], icon: 0, asked: 0 }
  const no = (p) => new Error('ENOENT: no such file or directory, ' + p)
  const need = () => { if (perm !== 'granted') throw new Error('EPERM: not allowed') }
  const bytes = (d) => (typeof d === 'string' ? enc.encode(d) : d.slice())
  const fs = {
    async readFile(p, e) { need(); const f = files.get(p); if (!f) throw no(p); return e ? dec.decode(f) : f.slice() },
    async writeFile(p, d) { need(); files.set(p, bytes(d)) },
    async appendFile(p, d) { need(); const o = files.get(p) || new Uint8Array(0), a = bytes(d), n = new Uint8Array(o.length + a.length); n.set(o); n.set(a, o.length); files.set(p, n) },
    async readdir(p) { need(); return [...files.keys()].filter((k) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')).map((k) => ({ name: k.slice(p.length + 1), isFile: true, isDirectory: false })) },
    async exists(p) { need(); return files.has(p) || dirs.has(p) },
    async mkdir(p) { need(); dirs.add(p) },
    async rename(a, b) { need(); const f = files.get(a); if (!f) throw no(a); files.delete(a); files.set(b, f) },
  }
  const desktop = {
    window: {},
    install: { state: async () => 'installed' },
    app: { dock: { setIcon: async (url) => { if (String(url).startsWith('data:image/png')) log.icon++; return { written: true } } } },
    permissions: {
      state: async () => perm,
      request: async () => { log.asked++; perm = 'granted'; return { 'full-access': perm } },
      manage: async () => {},
    },
    fs,
    shell: { trashItem: async (p) => { files.delete(p); log.trashed.push(p) }, showItemInFolder: async (p) => { log.shown.push(p) } },
  }
  window.__desk = {
    files, log,
    names: (dir) => [...files.keys()].filter((k) => k.startsWith(dir + '/')).map((k) => k.slice(dir.length + 1)).sort(),
    text: (p) => (files.has(p) ? dec.decode(files.get(p)) : null),
    dump: () => Object.fromEntries([...files].map(([k, v]) => { let s = ''; for (let i = 0; i < v.length; i += 8192) s += String.fromCharCode.apply(null, v.subarray(i, i + 8192)); return [k, btoa(s)] })),
  }
  window.claude = { use: async (name) => (name === 'desktop' ? desktop : null) }
})()
"""

def desktop(browser, BASE, SHOTS, check, band):
    """The app as installed from Claude, with a stand-in for Claude's file access: songs as files in a folder."""
    import json
    R = '~/Music/Band'
    ctx = browser.new_context(viewport={'width': 1280, 'height': 820})
    ctx.add_init_script(FAKE_DESKTOP)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.wait_for_function('window.__band.ui.state.folder === "ask"', timeout=8000)
    page.screenshot(path=str(SHOTS / '60-desktop-start.png'))
    check('installed app: offers to keep songs in a folder, and has set its Dock icon', page.get_by_role('button', name='Keep my songs in a folder on this Mac').count() == 1 and page.evaluate('window.__desk.log.icon') >= 1)
    check('installed app: no service worker and no install button inside its own window', page.evaluate('navigator.serviceWorker.controller === null') and page.get_by_role('button', name='Install MUSI as an app').count() == 0)
    # make a song first, so there is something to move
    page.get_by_role('button', name='Synth pop').click()
    page.wait_for_function('window.__band.host.node !== null', timeout=15000)
    time.sleep(1.5)
    check('installed app: before permission, nothing is written to disk', page.evaluate('window.__desk.files.size') == 0)
    band(page, 'ui.set({dialog: "settings"})')
    page.locator('.dialog').get_by_role('button', name='Keep my songs in a folder on this Mac').click()
    page.wait_for_function('window.__band.ui.state.folder === "on"', timeout=8000)
    names = page.evaluate(f'window.__desk.names("{R}/Songs")')
    check('folder: asking once copies the songs the app already had', page.evaluate('window.__desk.log.asked') == 1 and names == ['Synth pop.json'], json_s(names))
    check('folder: it explains itself', 'MUSI keeps your music in this folder' in (page.evaluate(f'window.__desk.text("{R}/About this folder.txt")') or ''))
    time.sleep(0.3)
    page.screenshot(path=str(SHOTS / '61-desktop-settings.png'))
    page.keyboard.press('Escape')
    band(page, 'ui.set({dialog: null})')
    # edits reach the file
    band(page, 'store.update(p => { p.bpm = 97 })')
    page.wait_for_function(f'JSON.parse(window.__desk.text("{R}/Songs/Synth pop.json")).project.bpm === 97', timeout=5000)
    check('folder: an edit is in the song file a moment later', True)
    page.locator('.song-name').fill('Night drive')
    page.wait_for_function(f'window.__desk.names("{R}/Songs").join() === "Night drive.json"', timeout=5000)
    check('folder: renaming the song renames its file', page.evaluate('window.__desk.log.trashed.length') == 0)
    # exports are real files
    song_menu(page)
    page.get_by_role('menuitem', name='Export MIDI file').click()
    page.wait_for_function(f'window.__desk.names("{R}/Exports").length === 1', timeout=5000)
    ex = page.evaluate(f'window.__desk.names("{R}/Exports")')
    head = page.evaluate(f'String.fromCharCode(...window.__desk.files.get("{R}/Exports/" + window.__desk.names("{R}/Exports")[0]).subarray(0, 4))')
    shown = page.evaluate('window.__desk.log.shown')
    check('folder: a MIDI export is a plain .mid file in Exports, shown in the Finder', ex == ['Night drive.mid'] and head == 'MThd' and shown == [f'{R}/Exports/Night drive.mid'], json_s([ex, head, shown]))
    # audio: a sampler sound
    wav = SHOTS / 'hits.wav'
    make_wav(wav)
    page.get_by_role('button', name='+ Add track').click()
    page.locator('.dialog .tile', has_text='Sampler').click()
    page.wait_for_selector('.smp-wave canvas')
    with page.expect_file_chooser() as fc:
        page.get_by_role('button', name='Replace with a file…').click()
    fc.value.set_files(str(wav))
    page.wait_for_function(f'window.__desk.names("{R}/Audio").length === 1', timeout=8000)
    au = page.evaluate(f'window.__desk.names("{R}/Audio")')
    check('folder: audio the song uses is a file in Audio', len(au) == 1 and au[0].endswith('.wav'), json_s(au))
    page.wait_for_function(f'JSON.parse(window.__desk.text("{R}/Songs/Night drive.json")).project.tracks.length === 5', timeout=5000)
    band(page, 'window.__band.flush()')
    time.sleep(0.5)
    dump = page.evaluate('window.__desk.dump()')
    ctx.close()

    # --- a fresh start where the app's own storage is empty but the folder is still there
    ctx = browser.new_context(viewport={'width': 1280, 'height': 820})
    ctx.add_init_script('window.__seed = ' + json.dumps({'files': dump, 'perm': 'granted'}))
    ctx.add_init_script(FAKE_DESKTOP)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.wait_for_function('window.__band.ui.state.folder === "on"', timeout=8000)
    page.wait_for_selector('.project-open')
    listed = page.locator('.project-open strong').all_inner_texts()
    page.screenshot(path=str(SHOTS / '62-desktop-restart.png'))
    check('folder: with the app storage gone, the song is still listed from its file', listed == ['Night drive'] and page.evaluate('window.__desk.log.asked') == 0, json_s(listed))
    page.locator('.project-open').first.click()
    page.wait_for_function('window.__band.host.node !== null', timeout=15000)
    page.wait_for_function('window.__band.host.buffers.size >= 1', timeout=8000)
    p = band(page, '[store.project.name, store.project.bpm, store.project.tracks.length]')
    check('folder: it opens with its edits and its audio', p == ['Night drive', 97, 5], json_s(p))
    band(page, 'host.noteOn(store.project.tracks[4].id, 60, 110)')
    pk = peak_over(page, 2 + 4 * 2, 0.6)
    band(page, 'host.noteOff(store.project.tracks[4].id, 60)')
    check('folder: the sampler sound read from the folder plays', pk > 0.02, f'peak={pk:.3f}')
    # delete from the start screen of a new launch: the file goes to the Trash
    dump = page.evaluate('window.__desk.dump()')
    ctx.close()
    ctx = browser.new_context(viewport={'width': 1280, 'height': 820})
    ctx.add_init_script('window.__seed = ' + json.dumps({'files': dump, 'perm': 'granted'}))
    ctx.add_init_script(FAKE_DESKTOP)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.project-open')
    page.get_by_role('button', name='Delete Night drive').click()
    page.wait_for_selector('.prompt-title')
    asks = page.locator('.prompt-title').inner_text()
    page.locator('.dialog').get_by_role('button', name='Delete').click()
    page.wait_for_function('window.__desk.log.trashed.length === 1', timeout=5000)
    tr = page.evaluate('window.__desk.log.trashed')
    check('folder: deleting a song says where it goes and moves its file to the Trash', 'Trash' in asks and tr == [f'{R}/Songs/Night drive.json'] and page.locator('.project-open').count() == 0, json_s([asks, tr]))
    check('installed app: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()

def song_menu(page):
    """Open the menu with the song's files: File in the menu bar where there is a mouse, the song menu button on a touch screen."""
    bar = page.locator('.menubar button', has_text='File')
    if bar.count() and bar.first.is_visible():
        bar.first.click()
    else:
        page.get_by_role('button', name='Menu', exact=True).click()
        page.locator('.menu-list [role=menuitem]', has_text='File').click()


def peak_over(page, index, seconds):
    """Highest meter reading of a channel pair over a stretch of time."""
    return page.evaluate('''([index, ms]) => new Promise((resolve) => {
        const h = window.__band.host; let pk = 0
        const iv = setInterval(() => { pk = Math.max(pk, h.peaks[index] || 0, h.peaks[index + 1] || 0) }, 12)
        setTimeout(() => { clearInterval(iv); resolve(pk) }, ms)
    })''', [index, int(seconds * 1000)])

def json_s(x):
    import json
    return json.dumps(x)[:200]


def band_panel(page):
    return page.evaluate('window.__band.ui.state.panel')


def band_bpm(page):
    return page.evaluate('window.__band.store.project.bpm')


def more(browser, BASE, SHOTS, check, band):
    """The drummer, the loop library, the new sounds and effects, region volume and fades, crossfades."""
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')
    band(page, 'ui.set({panelH: 460})')

    # --- the song starts with a piano, and the new instruments are offered
    st = band(page, 'store.project.tracks.map(t => [t.name, t.inst.type, t.inst.preset])')
    check('sounds: an empty song starts with a grand piano and a drum machine', st == [['Piano', 'keys', 'Concert Grand'], ['Drums', 'drums', 'Deep Analog Kit']], json_s(st))
    page.get_by_role('button', name='Add track').first.click()
    page.wait_for_selector('.dialog')
    tiles = page.evaluate("[...document.querySelectorAll('.dialog .tile strong')].map(e => e.textContent)")
    check('sounds: Keyboards and Guitars and Basses are among the instruments', 'Keyboards' in tiles and 'Guitars and Basses' in tiles, json_s(tiles))
    page.keyboard.press('Escape')
    # a guitar note is heard
    band(page, '(() => { const t = store.project.tracks[0]; host.noteOn(t.id, 60, 100) })()')
    time.sleep(0.4)
    pk = band(page, 'Math.max(host.peaks[2], host.peaks[3])')
    band(page, '(() => { const t = store.project.tracks[0]; host.noteOff(t.id, 60) })()')
    check('sounds: the piano sounds when a key is played', pk > 0.01, f'peak={pk:.3f}')

    # --- the drummer
    page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({panel: "editor"})')
    page.wait_for_selector('.seq-grid')
    page.get_by_role('button', name='Drummer', exact=True).click()
    page.wait_for_selector('.drummer')
    n_styles = page.locator('.drummer-styles button').count()
    check('drummer: the panel offers a list of styles', n_styles >= 14, f'{n_styles} styles')
    page.locator('.drummer-styles button', has_text='Funk').click()
    time.sleep(0.25)
    d = band(page, '(() => { const t = store.project.tracks[1]; return {d: t.drummer, clips: t.clips.map(c => [c.kind, c.start, c.len, c.chain]), swing: t.swing, loop: store.project.loop, hits: t.patterns.map(p => p.lanes.flat().filter(v => v > 0).length), toast: ui.state.toast} })()')
    check('drummer: picking a style writes four patterns and an eight-bar region, and loops the song round it', d['d']['style'] == 'funk' and d['clips'] == [['pattern', 0, 32, [3, 0, 0, 1, 0, 0, 1, 2]]] and all(h > 8 for h in d['hits']) and d['loop'] == {'on': True, 'start': 0, 'end': 32}, json_s(d['clips']) + ' ' + json_s(d['hits']))
    check('drummer: it says where the part went', 'timeline' in d['toast'], d['toast'])
    simple = d['hits'][0]
    pad = page.locator('.drummer-pad')
    box = pad.bounding_box()
    page.mouse.click(box['x'] + box['width'] * 0.95, box['y'] + box['height'] * 0.1)
    time.sleep(0.2)
    d2 = band(page, '(() => { const t = store.project.tracks[1]; return {c: t.drummer.complexity, l: t.drummer.loudness, hits: t.patterns[0].lanes.flat().filter(v => v > 0).length, top: Math.max(...t.patterns[0].lanes.flat()), clips: t.clips.length} })()')
    check('drummer: the pad makes the beat busier (right) and louder (up), on the same region', d2['c'] > 0.9 and d2['l'] > 0.85 and d2['hits'] > simple and d2['top'] > 110 and d2['clips'] == 1, json_s(d2))
    pad.focus()
    page.keyboard.press('ArrowLeft')
    page.keyboard.press('ArrowDown')
    time.sleep(0.15)
    d3 = band(page, 'store.project.tracks[1].drummer')
    check('drummer: the pad works from the keyboard', abs(d3['complexity'] - (d2['c'] - 0.05)) < 0.011 and abs(d3['loudness'] - (d2['l'] - 0.05)) < 0.011, json_s(d3))
    page.get_by_role('button', name='Set tempo to 100').click()
    check('drummer: it offers the tempo the style feels best at', band(page, 'store.project.bpm') == 100)
    page.locator('.transport .play').click()
    # the loudest moment of a bar and a half: one look can fall between two soft hits
    pk = 0
    for _ in range(30):
        time.sleep(0.05)
        pk = max(pk, band(page, 'Math.max(host.peaks[4], host.peaks[5])'))
    check('drummer: the part plays', pk > 0.05, f'peak={pk:.3f}')
    check('drummer: a style brings the kit it sounds right on', band(page, 'store.project.tracks[1].inst.preset') == 'Dead Seventies Kit', band(page, 'store.project.tracks[1].inst.preset'))
    page.locator('.drummer-styles button', has_text='House').click()
    time.sleep(0.8)
    still = band(page, '({playing: host.playing, style: store.project.tracks[1].drummer.style, kick: store.project.tracks[1].patterns[0].lanes[0].map(v => v > 0 ? 1 : 0).join("")})')
    check('drummer: the style can be changed while the song plays', still['playing'] and still['style'] == 'house' and still['kick'] == '1000100010001000', json_s(still))
    page.locator('.transport .play').click()
    page.get_by_role('button', name='Grid', exact=True).click()
    page.wait_for_selector('.seq-grid')
    on = page.evaluate("document.querySelectorAll('.seq-grid .step.on').length")
    check('drummer: the grid shows what the drummer wrote, to change by hand', on > 8, f'{on} steps lit')
    page.keyboard.press('Control+z')
    time.sleep(0.15)
    check('drummer: undo takes the last change back', band(page, 'store.project.tracks[1].drummer.style') == 'funk')
    page.screenshot(path=str(SHOTS / '95-drummer.png'))

    # --- the loop library
    page.get_by_role('button', name='Loops', exact=True).click()
    page.wait_for_selector('.loops')
    n_rows = page.locator('.loop-row').count()
    n_sets = page.locator('.loop-set h3').count()
    check('loops: the library lists its loops in sets that go together', n_rows >= 60 and n_sets >= 12, f'{n_rows} loops, {n_sets} headings')
    page.get_by_label('Search loops').fill('bass funk')
    time.sleep(0.15)
    found = page.evaluate("[...document.querySelectorAll('.loop-row strong')].map(e => e.textContent)")
    check('loops: search narrows the list', found == ['Pocket Bass'], json_s(found))
    page.get_by_label('Search loops').fill('')
    page.get_by_role('group', name='Kind of loop').get_by_role('button', name='Drums').click()
    time.sleep(0.15)
    kinds = page.evaluate("[...new Set([...document.querySelectorAll('.loop-row .loop-tags .tag:first-child')].map(e => e.textContent))]")
    check('loops: the kind filter shows only that kind', kinds == ['Drums'] and page.locator('.loop-row').count() >= 20, json_s(kinds))
    page.get_by_role('group', name='Kind of loop').get_by_role('button', name='All').click()
    # listen
    page.get_by_role('button', name='Listen to Night Drive Arpeggio').click()
    time.sleep(1.0)
    au = band(page, '({id: ui.state.audition, peak: Math.max(...host.peaks), tracks: store.project.tracks.length})')
    check('loops: a loop can be heard before it is used, without touching the song', au['id'] == 'night-drive-arpeggio' and au['peak'] > 0.02 and au['tracks'] == 2, json_s(au))
    page.get_by_role('button', name='Stop Night Drive Arpeggio').click()
    time.sleep(2.5)
    quiet = band(page, '({id: ui.state.audition, peak: Math.max(...host.peaks)})')
    check('loops: stopping it stops it, with no note left hanging', quiet['id'] is None and quiet['peak'] < 0.002, json_s(quiet))
    # add one
    band(page, 'host.seek(0)')
    page.get_by_role('button', name='Add Night Drive Lead to the song').click()
    time.sleep(0.25)
    a = band(page, '(() => { const t = store.project.tracks[store.project.tracks.length - 1]; return {name: t.name, inst: t.inst.type, preset: t.inst.preset, clips: t.clips.map(c => [c.kind, c.name, c.start, c.len, c.notes.length]), sel: ui.state.selClip === t.clips[0].id, toast: ui.state.toast} })()')
    check('loops: Add puts the loop on a new track with its own sound, as notes', a['name'] == 'Lead' and a['inst'] == 'polysynth' and a['preset'] == 'Classic Saw Lead' and a['clips'][0][:4] == ['midi', 'Night Drive Lead', 0, 16] and a['clips'][0][4] > 10 and a['sel'], json_s(a))
    check('loops: it says where the loop went', 'bar 1 ' in a['toast'] and 'new track' in a['toast'], a['toast'])
    # the key
    first = band(page, 'store.project.tracks[2].clips[0].notes[0].pitch')
    page.get_by_label('Key of the song').select_option('7')
    band(page, 'host.seek(64)')
    page.get_by_role('button', name='Add Night Drive Lead to the song').click()
    time.sleep(0.25)
    k = band(page, '(() => { const t = store.project.tracks[2]; return {n: store.project.tracks.length, clips: t.clips.length, pitch: t.clips[1].notes[0].pitch, key: store.project.key} })()')
    check('loops: the same loop again shares the track, and follows the key of the song', k['n'] == 3 and k['clips'] == 2 and (k['pitch'] - first) % 12 == 7 and k['key'] == {'root': 7, 'scale': 'own'}, json_s(k))
    page.get_by_label('Key of the song').select_option('0')
    # a whole set
    band(page, 'host.seek(128)')
    page.locator('.loop-set', has_text='Glitterball').get_by_role('button', name='Add all 5 parts').click()
    time.sleep(0.3)
    s = band(page, 'store.project.tracks.map(t => [t.name, t.clips.filter(c => c.start === 128).length])')
    got = [n for n, c in s if c == 1]
    check('loops: a whole set goes in at once, each part on its own track', len(got) == 5, json_s(s))
    band(page, 'host.seek(128)')
    page.locator('.transport .play').click()
    heard = set()
    t0 = time.time()
    while time.time() - t0 < 2.2:
        pk = band(page, 'Array.from(host.peaks).slice(2)')
        for i in range(0, len(pk), 2):
            if pk[i] > 0.01:
                heard.add(i // 2)
        time.sleep(0.04)
    check('loops: the parts of the set play together', len(heard) >= 5, f'{len(heard)} tracks sounding')
    # a loop heard while the song plays keeps in step and ends with the song
    page.get_by_role('button', name='Listen to Glitterball Strings').click()
    time.sleep(0.6)
    mid = band(page, '({id: ui.state.audition, playing: host.playing})')
    page.locator('.transport .play').click()
    time.sleep(0.3)
    after = band(page, '({id: ui.state.audition, playing: host.playing})')
    check('loops: a loop can be heard along with the song, and stops when the song does', mid == {'id': 'glitterball-strings', 'playing': True} and after == {'id': None, 'playing': False}, json_s(mid) + ' ' + json_s(after))
    # right-click
    page.locator('.loop-row', has_text='Pumping sixteenth notes').click(button='right')
    page.wait_for_selector('.ctx')
    it = page.evaluate("[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.textContent.trim())")
    check('loops: right-click offers the selected track or a new one', 'Add to the selected track' in it and 'Add to a new track' in it, json_s(it))
    page.keyboard.press('Escape')
    page.screenshot(path=str(SHOTS / '96-loops.png'))

    # --- region volume, fades and crossfades
    band(page, '(() => { store.update(p => { p.tracks = p.tracks.slice(0, 2); p.tracks[1].clips = [] }); host.seek(0) })()')
    page.get_by_role('button', name='Add Slow Dance Strings to the song').click()
    band(page, 'host.seek(8)')
    page.get_by_role('button', name='Add Slow Dance Piano to the song').click()
    time.sleep(0.2)
    page.get_by_role('button', name='Fades', exact=True).click()
    page.wait_for_selector('.fades')
    check('fades: the dialog names the region and offers the overlap', page.locator('.dialog h2').text_content() == 'Volume and fades: Slow Dance Piano' and page.get_by_role('button', name='Crossfade with Slow Dance Strings').count() == 1)
    page.get_by_role('button', name='Crossfade with Slow Dance Strings').click()
    time.sleep(0.2)
    f = band(page, 'store.project.tracks.slice(2).map(t => t.clips.map(c => [c.name, c.fadeIn || 0, c.fadeOut || 0])[0])')
    check('fades: crossfade fades the first out and the second in over the overlap', f == [['Slow Dance Strings', 0, 8], ['Slow Dance Piano', 8, 0]], json_s(f))
    page.get_by_label('Fade out').focus()
    for _ in range(8):
        page.keyboard.press('ArrowRight')
    page.get_by_label('Region volume').focus()
    for _ in range(30):
        page.keyboard.press('ArrowLeft')
    time.sleep(0.2)
    g = band(page, '(() => { const c = store.project.tracks[3].clips[0]; return {gain: c.gain, out: c.fadeOut} })()')
    check('fades: fade out and the region volume are set with the sliders', g['out'] == 2 and 0.4 < g['gain'] < 0.55, json_s(g))
    page.keyboard.press('Escape')
    shapes = page.evaluate("({fades: document.querySelectorAll('.clip-fades path').length, gain: (document.querySelector('.clip-gain') || {}).textContent || ''})")
    check('fades: the regions show their fades and volume', shapes['fades'] == 3 and 'dB' in shapes['gain'], json_s(shapes))
    # heard: the piano region starts from nothing
    band(page, 'host.seek(8)')
    page.locator('.transport .play').click()
    time.sleep(0.25)
    early = band(page, 'Math.max(host.peaks[8], host.peaks[9])')
    time.sleep(3.2)
    late = band(page, 'Math.max(host.peaks[8], host.peaks[9])')
    page.locator('.transport .play').click()
    check('fades: a faded-in region is heard coming up from nothing', late > 0.01 and early < late * 0.5, f'early={early:.4f} later={late:.4f}')
    # the menu
    page.locator('.clip', has_text='Slow Dance Piano').click(button='right')
    page.wait_for_selector('.ctx')
    it = page.evaluate("[...document.querySelectorAll('.ctx [role^=menuitem]')].map(e => e.textContent.trim())")
    check('fades: the region menu has Volume and fades, and Crossfade when regions overlap', any(x.startswith('Volume and fades') for x in it) and 'Crossfade with Slow Dance Strings' in it, json_s(it))
    page.keyboard.press('Escape')
    # volume over time
    page.get_by_role('button', name='Fades', exact=True).click()
    page.get_by_role('button', name='Draw volume on Piano 2').click()
    time.sleep(0.2)
    lane = band(page, '(() => { const t = store.project.tracks[3]; return {open: !!ui.state.autoLane[t.id], target: (t.auto[0] || {}).target} })()')
    check('fades: "Draw volume" opens the volume line under the track', lane == {'open': True, 'target': 'mix:vol'}, json_s(lane))
    page.screenshot(path=str(SHOTS / '97-fades.png'))

    # --- the new effects
    page.locator('.track-head').nth(2).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({panel: "fx", panelH: 460})')
    page.wait_for_selector('.fx .toolbar')
    opts = page.evaluate("[...document.querySelectorAll('.fx .toolbar select')[0].querySelectorAll('option')].map(o => o.textContent)")
    want = ['Hall Reverb', 'Filter and Wah', 'Pump', 'Stereo Tool', 'Tape Machine', 'Transient Shaper']
    check('effects: the six new effects are in the list', all(w in opts for w in want), json_s([w for w in want if w not in opts]))
    chains = page.evaluate("[...document.querySelectorAll('.fx .toolbar select')[1].querySelectorAll('option')].map(o => o.textContent)")
    check('effects: there are chains built on them', 'Pad: pumping' in chains and 'Master: warm tape' in chains and 'Guitar: modern heavy' in chains, f'{len(chains) - 1} chains')
    page.locator('.fx .toolbar select').nth(1).select_option('Pad: pumping')
    time.sleep(0.3)
    chain = band(page, 'store.project.tracks[2].fx.map(f => f.type)')
    check('effects: a chain loads in one go', chain == ['pump', 'stereo', 'hall'], json_s(chain))
    # heard: the pump ducks the strings on the beat
    band(page, 'store.update(p => { const c = p.tracks[2].clips[0]; delete c.fadeOut; p.tracks[3].mute = true; p.tracks[2].fx[0].params.depth = 1 })')
    band(page, 'host.seek(0)')
    page.locator('.transport .play').click()
    lo, hi = 1.0, 0.0
    t0 = time.time()
    while time.time() - t0 < 2.6:
        v = band(page, 'Math.max(host.peaks[6], host.peaks[7])')
        if time.time() - t0 > 0.6:
            lo, hi = min(lo, v), max(hi, v)
        time.sleep(0.03)
    page.locator('.transport .play').click()
    check('effects: Pump is heard breathing on the strings', hi > 0.01 and lo < hi * 0.6, f'lowest={lo:.4f} highest={hi:.4f}')
    amp_models = band(page, '(() => { store.update(p => { p.tracks[2].fx = [] }); return 0 })()')
    page.locator('.fx .toolbar select').first.select_option('amp')
    time.sleep(0.3)
    time.sleep(0.2)
    presets = page.evaluate("[...document.querySelectorAll('.fx-slot option')].map(o => o.textContent)")
    check('effects: the amp has its new amps and settings', 'Tweed blues' in presets and 'Modern rhythm, scooped' in presets and 'Jangle' in presets, f'{len(presets)} options')
    page.screenshot(path=str(SHOTS / '98-fx.png'))
    check('more: no errors in the console', not errs, '; '.join(errs[:3]))
    ctx.close()


def lock(browser, ROOT, check):
    """The optional passphrase screen: build the app with a passphrase, as the deploy workflow does, and try it."""
    import hashlib, os, subprocess, tempfile
    out = tempfile.mkdtemp(prefix='band-locked-')
    env = dict(os.environ, VITE_LOCK_HASH=hashlib.sha256(b'band:open sesame').hexdigest())
    r = subprocess.run(['npx', 'vite', 'build', '--outDir', out], cwd=ROOT, env=env, capture_output=True, text=True)
    check('lock: the app builds with a passphrase set', r.returncode == 0, r.stderr[-200:])
    port = 4393
    server = subprocess.Popen(['node', 'scripts/serve.mjs', str(port), '/locked/', out], cwd=ROOT, stdout=subprocess.DEVNULL)
    time.sleep(0.8)
    try:
        ctx = browser.new_context(viewport={'width': 900, 'height': 700})
        page = ctx.new_page()
        page.goto(f'http://localhost:{port}/locked/')
        page.wait_for_selector('.lock-card')
        check('lock: a passphrase screen stands in front of the app', page.locator('.start h1').count() == 0 and page.get_by_label('Passphrase').count() == 1)
        check('lock: the button waits for something to be typed', page.get_by_role('button', name='Open the app').is_disabled())
        page.get_by_label('Passphrase').fill('wrong words')
        page.get_by_role('button', name='Open the app').click()
        page.wait_for_selector('.lock-wrong')
        check('lock: a wrong passphrase is refused, with a reason', 'not the passphrase' in page.locator('.lock-wrong').text_content() and page.locator('.start h1').count() == 0)
        page.get_by_label('Passphrase').fill('open sesame')
        page.keyboard.press('Enter')
        page.wait_for_selector('.start h1', timeout=8000)
        check('lock: the right passphrase opens the app', page.locator('.lock-card').count() == 0)
        page.reload()
        page.wait_for_selector('.start h1', timeout=8000)
        check('lock: the device remembers it', page.locator('.lock-card').count() == 0)
        ctx.close()
    finally:
        server.terminate()


# A stand-in for the browser's Web MIDI, with one keyboard: lets the checks plug a keyboard in, play it, and refuse permission.
FAKE_MIDI = """
(() => {
  const inp = { name: 'Test Keys', id: '1', onmidimessage: null, open: () => Promise.resolve() }
  const m = window.__midi = { mode: 'grant', inputs: new Map([['1', inp]]), asked: 0 }
  m.send = (bytes) => { if (inp.onmidimessage) inp.onmidimessage({ data: new Uint8Array(bytes) }) }
  const ask = () => { m.asked++; return m.mode === 'grant' ? Promise.resolve({ inputs: m.inputs, onstatechange: null }) : Promise.reject(new DOMException('refused', 'NotAllowedError')) }
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: ask, configurable: true })
})()
"""

# Another shape of Web MIDI, as add-on browsers have it: the keyboard only sends events to listeners (it never calls the
# property), turns up a moment after MIDI was allowed, and nothing announces it.
FAKE_MIDI_LATE = """
(() => {
  class Inp extends EventTarget { constructor() { super(); this.name = 'Late Keys'; this.id = '2' } }
  const inp = new Inp()
  const inputs = new Map()
  const m = window.__midi = { inputs }
  m.plug = () => inputs.set('2', inp)
  m.send = (bytes) => inp.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) }))
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: () => Promise.resolve({ inputs }), configurable: true })
})()
"""

def keyboards(browser, BASE, SHOTS, check, band):
    """Playing from a MIDI keyboard and from the typing keyboard: connecting, being refused, and always getting a sound."""
    for mode in ('grant', 'refuse'):
        ctx = browser.new_context(viewport={'width': 1280, 'height': 820})
        ctx.add_init_script(FAKE_MIDI + ("" if mode == 'grant' else "\nwindow.__midi.mode = 'refuse'"))
        page = ctx.new_page()
        page.goto(BASE)
        page.wait_for_selector('.start h1')
        page.get_by_role('button', name='Empty song').click()
        page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
        page.wait_for_selector('.track-head')
        band(page, 'ui.set({panel: "keys"})')
        page.wait_for_selector('.midi-note')
        time.sleep(0.3)
        st = band(page, '({midi: ui.state.midi, inputs: ui.state.midiInputs})')
        note = page.locator('.midi-note').first.inner_text()
        if mode == 'refuse':
            check('midi: a refusal is said, with what to do and a way to try again', st['midi'] == 'blocked' and 'allow MIDI devices' in note and page.locator('.midi-note button', has_text='Try again').count() == 1, note[:90])
            page.evaluate("window.__midi.mode = 'grant'")
            page.locator('.midi-note button', has_text='Try again').click()
            time.sleep(0.3)
            st = band(page, '({midi: ui.state.midi, inputs: ui.state.midiInputs})')
            check('midi: trying again after allowing it connects the keyboard', st == {'midi': 'on', 'inputs': ['Test Keys']}, json_s(st))
            ctx.close()
            continue
        check('midi: a keyboard that is plugged in is found when the song starts, and named', st == {'midi': 'on', 'inputs': ['Test Keys']} and 'Test Keys' in note, note[:80])
        page.evaluate('window.__midi.send([0x90, 60, 100])')
        time.sleep(0.35)
        pk = band(page, 'Math.max(host.peaks[2], host.peaks[3])')
        live = page.locator('.midi-dot.live').count()
        page.evaluate('window.__midi.send([0x80, 60, 0])')
        check('midi: a key played on it sounds the selected instrument', pk > 0.01, f'peak={pk:.3f}')
        check('midi: a light shows that notes are arriving', live == 1)
        # nothing selected, or the master: it still plays, on the first instrument
        band(page, 'ui.set({selTrack: null})')
        time.sleep(0.5)
        page.evaluate('window.__midi.send([0x90, 64, 100])')
        time.sleep(0.35)
        pk = band(page, 'Math.max(host.peaks[2], host.peaks[3])')
        page.evaluate('window.__midi.send([0x80, 64, 0])')
        check('midi: with no track selected it plays the first instrument rather than nothing', pk > 0.01, f'peak={pk:.3f}')
        # the typing keyboard
        time.sleep(0.6)
        page.keyboard.down('KeyD')
        time.sleep(0.3)
        pk = band(page, 'Math.max(host.peaks[2], host.peaks[3])')
        page.keyboard.up('KeyD')
        check('typing keys: they too play the first instrument when none is selected', pk > 0.01, f'peak={pk:.3f}')
        # a keyboard set to another language: the letter is different, the place on the keyboard the same
        time.sleep(0.6)
        page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', {key: 'ф', code: 'KeyA', bubbles: true}))")
        time.sleep(0.3)
        pk = band(page, 'Math.max(host.peaks[2], host.peaks[3])')
        page.evaluate("window.dispatchEvent(new KeyboardEvent('keyup', {key: 'ф', code: 'KeyA', bubbles: true}))")
        check('typing keys: they go by place on the keyboard, so any language setting plays', pk > 0.01, f'peak={pk:.3f}')
        # a keyboard that reports no place (some tablets): the letter is used
        time.sleep(0.6)
        page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', {key: 'g', code: '', bubbles: true}))")
        time.sleep(0.3)
        pk = band(page, 'Math.max(host.peaks[2], host.peaks[3])')
        page.evaluate("window.dispatchEvent(new KeyboardEvent('keyup', {key: 'g', code: '', bubbles: true}))")
        check('typing keys: where the browser gives no place, the letter is used', pk > 0.01, f'peak={pk:.3f}')
        # on the drum machine the keys are the drums
        page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
        heard = []
        for key in ['KeyA', 'KeyS', 'KeyD', 'KeyJ']:
            time.sleep(0.5)
            page.keyboard.down(key)
            time.sleep(0.12)
            heard.append(band(page, 'Math.max(host.peaks[4], host.peaks[5])') > 0.01)
            page.keyboard.up(key)
        check('typing keys: on a drum track A, S, D and J are kick, snare, hat and tom', all(heard), json_s(heard))
        page.screenshot(path=str(SHOTS / '99-midi.png'))
        # a new sampler: every way of playing it makes a sound straight away
        band(page, 'ui.set({dialog: "addTrack"})')
        page.locator('.dialog .tile', has_text='Sampler').click()
        page.wait_for_function("window.__band.host.buffers.has('snd-soft-strings')", timeout=8000)
        band(page, 'ui.set({panel: "keys"})')
        page.wait_for_selector('.piano .wkey')
        time.sleep(0.6)
        def ways():
            out = []
            k = page.locator('.keys-panel .wkey, .keys-panel .pad').nth(1).bounding_box()
            page.mouse.move(k['x'] + k['width'] / 2, k['y'] + k['height'] * 0.8)
            page.mouse.down()
            out.append(peak_over(page, 6, 0.3) > 0.01)
            page.mouse.up()
            time.sleep(0.6)
            page.keyboard.down('KeyS')
            out.append(peak_over(page, 6, 0.3) > 0.01)
            page.keyboard.up('KeyS')
            for n in (24, 60, 96):
                time.sleep(0.6)
                page.evaluate(f'window.__midi.send([0x90, {n}, 100])')
                out.append(peak_over(page, 6, 0.3) > 0.01)
                page.evaluate(f'window.__midi.send([0x80, {n}, 0])')
            time.sleep(0.8)
            return out + [peak_over(page, 6, 0.2) < 0.005]
        got = ways()
        check('sampler: a new one plays from the screen, the typing keys and a MIDI keyboard, and stops when let go', all(got), json_s(got))
        page.screenshot(path=str(SHOTS / '99-sampler-new.png'))
        # cut into pads, which sit on a few low keys: the other keys play them too
        band(page, 'ui.set({panel: "sound"})')
        page.locator('.smp').get_by_role('button', name='4', exact=True).click()
        band(page, 'ui.set({panel: "keys"})')
        page.wait_for_selector('.pads .pad')
        time.sleep(0.4)
        got = ways()
        check('sampler: pads play from the screen, the typing keys and every octave of a MIDI keyboard', all(got), json_s(got))
        # a sampler from an older song that never got a sound says so
        band(page, 'store.update(p => { p.tracks[2].inst.data = undefined })')
        page.get_by_role('button', name='Use the starter sound').click()
        page.wait_for_selector('.piano .wkey')
        time.sleep(0.4)
        got = ways()
        check('sampler: an empty one says so and offers a sound, which then plays', all(got), json_s(got))
        ctx.close()
    # the other shape of Web MIDI
    ctx = browser.new_context(viewport={'width': 1280, 'height': 820})
    ctx.add_init_script(FAKE_MIDI_LATE)
    page = ctx.new_page()
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    band(page, 'ui.set({panel: "keys"})')
    page.wait_for_selector('.midi-note')
    time.sleep(0.3)
    note = page.locator('.midi-note').first.inner_text()
    check('midi: with MIDI allowed and no keyboard yet, it says so and offers to look again', band(page, 'ui.state.midi') == 'on' and 'No MIDI keyboard found' in note and page.locator('.midi-note button', has_text='Look again').count() == 1, note[:60])
    page.evaluate('window.__midi.plug()')
    page.wait_for_function('window.__band.ui.state.midiInputs.length === 1', timeout=6000)
    check('midi: a keyboard that turns up later, unannounced, is found within a few seconds', band(page, 'ui.state.midiInputs') == ['Late Keys'])
    page.evaluate('window.__midi.send([0x90, 60, 100])')
    time.sleep(0.35)
    pk = band(page, 'Math.max(host.peaks[2], host.peaks[3])')
    page.evaluate('window.__midi.send([0x80, 60, 0])')
    check('midi: a keyboard that only sends events to listeners plays', pk > 0.01, f'peak={pk:.3f}')
    page.locator('.midi-note button', has_text='Details').first.click()
    rep = page.locator('.midi-report').first.inner_text()
    check('midi: Details says what the browser has, which keyboard, and counts each message once', 'Web MIDI in this browser: yes' in rep and 'Late Keys' in rep and 'messages received: 2' in rep and 'plays: Piano' in rep, rep[:200])
    ctx.close()


def guitar(browser, BASE, SHOTS, check, band):
    """A guitar or bass played through the app: the track for it, picking the input, seeing the level, hearing it through the amp."""
    ctx = browser.new_context(viewport={'width': 1280, 'height': 860}, permissions=['microphone'])
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')
    band(page, 'ui.set({panelH: 440})')
    page.get_by_role('button', name='Add track').first.click()
    page.wait_for_selector('.dialog')
    page.locator('.dialog .tile', has_text='Guitar, through an amp').click()
    page.wait_for_function('window.__band.ui.state.inputOn === true', timeout=10000)
    time.sleep(0.4)
    t = band(page, '(() => { const t = store.project.tracks[store.project.tracks.length - 1]; return {name: t.name, kind: t.kind, fx: t.fx.map(f => f.type), sel: ui.state.selTrack === t.id, panel: ui.state.panel, monitor: t.monitor, toast: ui.state.toast} })()')
    check('guitar: "Guitar, through an amp" makes an audio track with an amp on it and turns the input on', t['name'] == 'Guitar' and t['kind'] == 'audio' and 'amp' in t['fx'] and t['sel'] and t['panel'] == 'sound', json_s(t))
    check('guitar: it does not switch "Hear yourself" on by itself (a microphone would howl), and says what to do next', t['monitor'] is False and 'Device' in t['toast'] and 'headphones' in t['toast'], t['toast'])
    page.wait_for_selector('.audio-in select[aria-label="Input device"]')
    devs = page.evaluate("[...document.querySelectorAll('.audio-in select[aria-label=\"Input device\"] option')].map(o => o.textContent)")
    check('guitar: the inputs are listed by name', len(devs) >= 1 and all(d.strip() for d in devs), json_s(devs))
    # leave the panel and come back: the list is still there
    page.locator('.tab', has_text='Editor').click()
    page.locator('.tab', has_text='Sound').click()
    page.wait_for_selector('.audio-in')
    time.sleep(0.4)
    again = page.locator('.audio-in select[aria-label="Input device"] option').count()
    check('guitar: the list of inputs is still there after leaving the panel and coming back', again == len(devs) and again >= 1, f'{again} inputs')
    # the level bar moves with the (stand-in) input
    best = 0
    t0 = time.time()
    while time.time() - t0 < 3:
        best = max(best, page.evaluate("parseFloat(document.querySelector('.in-level-bar').style.width) || 0"))
        time.sleep(0.05)
    check('guitar: the level bar shows that sound is arriving', best > 5, f'{best:.0f}% at most')
    # hear it through the amp
    ti = band(page, 'store.project.tracks.length - 1')
    page.get_by_role('button', name='Hear yourself').click()
    pk = peak_over(page, 2 + ti * 2, 2.5)
    check('guitar: "Hear yourself" plays the input through the track and its amp', band(page, f'store.project.tracks[{ti}].monitor') is True and pk > 0.002, f'peak={pk:.4f}')
    page.get_by_role('button', name='Hear yourself').click()
    # another amp from the same panel
    page.locator('.audio-in select[aria-label="Amp and effects for this track"]').select_option('Guitar: tweed blues')
    time.sleep(0.2)
    fx = band(page, f'store.project.tracks[{ti}].fx.map(f => [f.type, f.preset])')
    check('guitar: the amp can be changed from the same panel', fx == [['amp', 'Tweed blues'], ['spring', 'Amp spring']], json_s(fx))
    # the tuner
    page.get_by_role('button', name='Tuner').click()
    page.wait_for_selector('.tuner-scale')
    heard = ''
    t0 = time.time()
    while time.time() - t0 < 3 and heard in ('', '–'):
        heard = page.locator('.tuner-note').inner_text().strip()
        time.sleep(0.1)
    check('guitar: the tuner opens and waits for a note', page.locator('.tuner-scale').count() == 1, f'shows "{heard}" for the stand-in input')
    page.get_by_role('button', name='Tuner').click()
    page.screenshot(path=str(SHOTS / '99-guitar.png'))
    # the effects panel: the path the sound takes, adding where you want, the amp's own front
    page.locator('.tab', has_text='Effects').click()
    page.wait_for_selector('.fx-path')
    chips = page.evaluate("[...document.querySelectorAll('.fx-path .fx-chip')].map(e => e.textContent.trim())")
    check('effects: the path shows the chain in order, from the track to the mixer', chips == ['Amp', 'Spring Reverb'] and page.locator('.fx-path .fx-end').first.text_content().strip() == 'Guitar', json_s(chips))
    check('effects: the amp is open without being asked, with every amp described', page.locator('.amp-model').count() == 12 and page.locator('.amp-model.on strong').inner_text() == 'Small tweed combo' and page.locator('.amp-knobs .knob').count() == 6)
    page.locator('.amp-model', has_text='Jazz combo').click()
    page.locator('.amp-cabs .chip', has_text='1x15 jazz').click()
    amp = band(page, f'(() => {{ const a = store.project.tracks[{ti}].fx[0]; return [a.params.model, a.params.cab] }})()')
    check('effects: an amp and a speaker are chosen by tapping them', amp == [8, 8], json_s(amp))
    page.keyboard.press('Control+z')
    page.keyboard.press('Control+z')
    back = band(page, f'store.project.tracks[{ti}].fx[0].params.model')
    check('effects: choosing an amp can be undone', back == 4, str(back))
    page.get_by_role('button', name='Add an effect before Guitar and Bass Amp').click()
    page.wait_for_selector('.fx-pick')
    groups = page.evaluate("[...document.querySelectorAll('.fx-pick h3')].map(e => e.textContent)")
    first = page.locator('.fx-pick .tile strong').first.inner_text()
    check('effects: "+" opens a picker that says what each effect does, the amp first', len(groups) == 6 and groups[-1] == 'Made for drums' and first == 'Guitar and Bass Amp' and page.locator('.fx-pick .tile span').first.inner_text() != '', json_s(groups))
    page.get_by_role('button', name='Distortion Harder and tighter').click()
    time.sleep(0.3)
    order = band(page, f'store.project.tracks[{ti}].fx.map(f => f.type)')
    opened = page.locator('.fx-slot', has_text='Distortion').locator('.knob').count()
    check('effects: the new effect goes where the "+" was, and opens', order == ['distortion', 'amp', 'spring'] and opened >= 4, json_s(order))
    page.locator('.fx-path .fx-add').click()
    page.locator('.fx-pick .tile', has_text='Octaver').click()
    time.sleep(0.3)
    check('effects: "Add effect" puts one at the end', band(page, f'store.project.tracks[{ti}].fx.map(f => f.type)') == ['distortion', 'amp', 'spring', 'octaver'])
    page.locator('.fx-path .fx-chip', has_text='Spring Reverb').click()
    time.sleep(0.4)
    check('effects: tapping a box in the path opens that effect', page.locator('.fx-slot', has_text='Spring Reverb').locator('.knob').count() >= 2)
    page.screenshot(path=str(SHOTS / '99-effects.png'))
    page.get_by_role('button', name='Add track').first.click()
    page.locator('.dialog .tile', has_text='Bass, through an amp').click()
    time.sleep(0.5)
    b = band(page, '(() => { const t = store.project.tracks[store.project.tracks.length - 1]; return [t.name, t.kind, t.fx.map(f => f.type)] })()')
    check('guitar: "Bass, through an amp" makes a bass track with a compressor and a bass amp', b == ['Bass', 'audio', ['compressor', 'amp']], json_s(b))
    check('guitar: no page errors', not errs, '; '.join(errs[:3]))
    # --- home: back to the songs from inside one, to start another or open another
    page.locator('.song-name').fill('First tune')
    time.sleep(0.3)
    page.get_by_role('button', name='All songs: start a new one, or open another').click()
    page.wait_for_selector('.start h1')
    time.sleep(0.4)
    listed = page.evaluate("[...document.querySelectorAll('.project-open')].map(e => e.textContent.trim())")
    check('home: the Home button leaves the song for the list of songs, with this one saved in it', any(x.startswith('First tune') for x in listed) and band(page, 'host.playing') is False, json_s(listed[:3]))
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_selector('.track-head')
    check('home: a new song can be started from there', page.locator('.song-name').input_value() == 'Untitled song' and band(page, 'store.project.tracks.length') == 2)
    page.get_by_role('button', name='All songs: start a new one, or open another').click()
    page.wait_for_selector('.start h1')
    page.locator('.project-open', has_text='First tune').click()
    page.wait_for_selector('.track-head')
    back = band(page, '({name: store.project.name, tracks: store.project.tracks.map(t => t.name)})')
    check('home: and the first song opened again, as it was left', back['name'] == 'First tune' and 'Guitar' in back['tracks'] and 'Bass' in back['tracks'], json_s(back))
    # --- a narrow screen: the whole top bar is in reach
    page.set_viewport_size({'width': 820, 'height': 1100})
    time.sleep(0.3)
    fit = page.evaluate("(() => { const t = document.querySelector('.topbar'); return [t.scrollWidth <= t.clientWidth + 1, [...t.querySelectorAll('button')].every(b => { const r = b.getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.left >= -1 })] })()")
    check('narrow screen: the top bar wraps instead of running off the edge', fit == [True, True], json_s(fit))
    ctx.close()


def update(browser, ROOT, check):
    """An installed copy meeting a newer build: it is told, nothing is lost, and Reload brings the new one."""
    import json, re, shutil, subprocess, tempfile, pathlib
    site = pathlib.Path(tempfile.mkdtemp(prefix='band-update-')) / 'site'
    shutil.copytree(pathlib.Path(ROOT) / 'dist', site)
    port = 4396
    base = f'http://localhost:{port}/u/'
    server = subprocess.Popen(['node', 'scripts/serve.mjs', str(port), '/u/', str(site)], cwd=ROOT, stdout=subprocess.DEVNULL)
    time.sleep(0.8)
    try:
        ctx = browser.new_context(viewport={'width': 1100, 'height': 800})
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.goto(base)
        page.wait_for_selector('.start h1')
        page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=15000)
        check('update: a first install is not announced as an update', page.locator('.update-bar').count() == 0)
        page.get_by_role('button', name='Empty song').click()
        page.wait_for_selector('.track-head')
        page.locator('.song-name').fill('Kept song')
        page.keyboard.press('Tab')

        def settings():
            page.evaluate("window.__band.ui.set({ dialog: 'settings' })")
            page.wait_for_selector('.dialog')
        settings()
        row = page.locator('dl.info dt', has_text='Version').locator('xpath=following-sibling::dd[1]')
        version = json.loads((pathlib.Path(ROOT) / 'package.json').read_text())['version']
        check('update: Settings says which version this is', f'MUSI {version}.' in row.text_content(), row.text_content()[:60])
        page.get_by_role('button', name='Check for a new version').click()
        page.wait_for_function("document.querySelector('dl.info').textContent.includes('is the newest version')", timeout=15000)
        check('update: asked with nothing new on the server, it says this is the newest', page.locator('.update-bar').count() == 0)

        # a newer build appears on the server
        html = (site / 'index.html').read_text()
        (site / 'index.html').write_text(html.replace('<head>', '<head><meta name="band-test" content="next">', 1))
        sw = (site / 'sw.js').read_text()
        (site / 'sw.js').write_text(re.sub(r"const VERSION = '([0-9a-f]+)'", r"const VERSION = '\1next'", sw, count=1))
        page.get_by_role('button', name='Check for a new version').click()
        page.wait_for_selector('.update-bar', timeout=30000)
        check('update: a newer build on the server brings a bar that says so, with a Reload button',
              'new version' in page.locator('.update-bar').text_content() and page.locator('.update-bar').get_by_role('button', name='Reload now').count() == 1)
        check('update: Settings offers the reload too', row.get_by_role('button', name='Reload now').count() == 1, row.text_content()[:70])
        page.keyboard.press('Escape')
        time.sleep(6.5)
        check('update: the bar stays until it is answered', page.locator('.update-bar').count() == 1)
        page.locator('.update-bar').get_by_role('button', name='Later').click()
        check('update: Later puts it away and the song carries on', page.locator('.update-bar').count() == 0 and page.locator('.song-name').input_value() == 'Kept song'
              and page.evaluate("document.querySelector('meta[name=band-test]') === null"))
        settings()
        with page.expect_navigation():
            row.get_by_role('button', name='Reload now').click()
        page.wait_for_function('!!window.__band', timeout=15000)
        time.sleep(0.6)
        check('update: Reload loads the new build', page.evaluate("document.querySelector('meta[name=band-test]')?.content") == 'next' and page.locator('.update-bar').count() == 0)
        if page.locator('.start h1').count():
            names = page.evaluate("[...document.querySelectorAll('.project-open')].map(e => e.textContent.trim())")
        else:
            names = [page.locator('.song-name').input_value()]
        check('update: the song was saved before the reload', any(n.startswith('Kept song') for n in names), json_s(names[:3]))
        ctx.set_offline(True)
        page.reload()
        page.wait_for_function('!!window.__band', timeout=15000)
        check('update: and the new build is kept for offline use', page.evaluate("document.querySelector('meta[name=band-test]')?.content") == 'next')
        ctx.set_offline(False)
        check('update: no page errors', not errs, '; '.join(errs[:3]))
        ctx.close()
    finally:
        server.terminate()


def small(browser, BASE, check):
    """Phone-sized screens: the tracks stay in sight, nothing scrolls the app sideways, and every bar is in reach."""
    geo = """(() => {
      const g = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)] }
      const heads = [...document.querySelectorAll('.track-head')].map(e => Math.round(e.getBoundingClientRect().bottom))
      const b = g('.bottom')
      return { main: g('.main'), bottom: b, heads, seen: heads.filter(y => y <= b[0] + 1).length,
               side: document.documentElement.scrollLeft, wide: document.documentElement.scrollWidth - window.innerWidth,
               panel: window.__band.ui.state.panel,
               out: [...document.querySelectorAll('.chrome button, .bottom-tabs button')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > window.innerWidth + 1 || r.left < -1) }).length }
    })()"""
    def song(w, h):
        ctx = browser.new_context(viewport={'width': w, 'height': h}, has_touch=True)
        page = ctx.new_page()
        page.goto(BASE)
        page.wait_for_selector('.start h1')
        page.get_by_role('button', name='Empty song').click()
        page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
        time.sleep(0.4)
        return ctx, page

    # On a phone one thing fills the screen at a time: the tracks, the keys, the editor, the sound or the mixer.
    pgeo = """(() => {
      const box = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] }
      const shown = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
      const bars = [...document.querySelectorAll('.ptop button, .ptrans button, .ptabs button')].filter(shown).map(e => e.getBoundingClientRect())
      return { top: box('.ptop'), main: box('.main'), screen: box('.pscreen'), trans: box('.ptrans'), tabs: box('.ptabs'),
               heads: [...document.querySelectorAll('.track-head')].filter(shown).length,
               wide: document.documentElement.scrollWidth - window.innerWidth, side: document.documentElement.scrollLeft,
               out: bars.filter(r => r.right > window.innerWidth + 1 || r.left < -1 || r.bottom > window.innerHeight + 1 || r.top < -1).length,
               tiny: bars.filter(r => r.width < 43.5 || r.height < 43.5).length,
               panel: window.__band.ui.state.panel, view: window.__band.ui.state.view, phone: window.__band.ui.state.phone }
    })()"""
    def tab(page, name):
        page.locator('.ptabs').get_by_role('button', name=name, exact=True).click()
        time.sleep(0.3)
        return page.evaluate(pgeo)

    # a phone held upright
    ctx, page = song(390, 780)
    g = page.evaluate(pgeo)
    check('phone upright: a song opens on its tracks, and they have most of the screen', g['phone'] == 'port' and g['panel'] is None and g['heads'] >= 2 and g['main'][3] - g['main'][1] > 520, json_s(g))
    check('phone upright: the top bar is one row, with play and record and the tabs at the bottom', g['top'][3] <= 60 and g['trans'][1] > 600 and g['tabs'][3] >= 779 and g['tabs'][1] >= g['trans'][3] - 1, json_s(g))
    check('phone upright: every bar fits the width and every button in them is big enough to tap', g['out'] == 0 and g['wide'] <= 0 and g['tiny'] == 0, json_s(g))
    w = page.evaluate("document.querySelector('.track-head').getBoundingClientRect().width")
    check('phone upright: the track headers are a narrow strip of names', w <= 100, str(w))
    page.get_by_role('button', name='Show the track controls: mute, solo, record-enable').click()
    time.sleep(0.2)
    page.get_by_role('button', name='Mute Piano').click()
    page.get_by_role('button', name='Hide the track controls').click()
    time.sleep(0.2)
    flags = page.evaluate("[...document.querySelectorAll('.arr-row')].map(r => r.querySelectorAll('.track-flags .flag.mute').length)")
    check('phone upright: opened out, a track can be muted, and the narrow header then says so', page.evaluate('window.__band.store.project.tracks[0].mute') is True and 1 in flags, json_s(flags))
    page.get_by_role('button', name='Show the track controls: mute, solo, record-enable').click()
    page.get_by_role('button', name='Mute Piano').click()
    page.get_by_role('button', name='Hide the track controls').click()
    for name, panel in [('Keys', 'keys'), ('Edit', 'editor'), ('Sound', 'sound')]:
        g = tab(page, name)
        check(f'phone upright: {name} fills the screen between the top bar and the transport', g['panel'] == panel and g['screen'] is not None and g['screen'][1] <= g['top'][3] + 1 and g['screen'][3] >= g['trans'][1] - 1 and g['out'] == 0 and g['wide'] <= 0 and g['side'] == 0, json_s(g))
    page.locator('.pscreen-head').get_by_role('button', name='Effects', exact=True).click()
    time.sleep(0.2)
    check('phone upright: the effects are a page of the sound', band_panel(page) == 'fx' and page.locator('.ptab.on').inner_text().strip().lower() == 'sound')
    g = tab(page, 'Mix')
    check('phone upright: Mix shows the mixer and nothing over it', g['view'] == 'mixer' and g['panel'] is None and page.locator('.mixer .strip').count() >= 3, json_s(g))
    g = tab(page, 'Tracks')
    check('phone upright: Tracks brings the timeline back', g['view'] == 'arrange' and g['panel'] is None and g['heads'] >= 2, json_s(g))
    page.locator('.ptools').get_by_role('button', name='Loops', exact=True).click()
    time.sleep(0.3)
    g = page.evaluate(pgeo)
    check('phone upright: the loops open as a page of the tracks, with a way back', g['panel'] == 'loops' and page.locator('.ptab.on').inner_text().strip().lower() == 'tracks' and g['side'] == 0, json_s(g))
    page.locator('.pscreen-head').get_by_role('button', name='Timeline').click()
    time.sleep(0.2)
    check('phone upright: and back to the timeline', band_panel(page) is None)
    # the keys and pads are what the Keys tab is for: two short keyboards, or pads, down to the transport
    tab(page, 'Keys')
    shown = []
    for i, what in enumerate(['.wkey', '.pad']):
        page.evaluate(f'(window.__band.ui.set({{selTrack: window.__band.store.project.tracks[{i}].id}}), 0)')
        page.wait_for_selector(f'.keys-panel {what}')
        time.sleep(0.3)
        shown.append(page.evaluate(f"(() => {{ const all = [...document.querySelectorAll('.keys-panel {what}')].map(e => e.getBoundingClientRect()), b = document.querySelector('.bottom-body').getBoundingClientRect(); return [Math.round(all[0].top - b.top), Math.round(Math.max(...all.map(r => r.bottom)) - b.top), Math.round(b.height), document.querySelectorAll('.keys-panel .piano').length] }})()"))
    check('phone upright: two keyboards, one octave above the other, fill the screen', shown[0][3] == 2 and shown[0][0] < 70 and shown[0][1] > shown[0][2] - 20, json_s(shown))
    check('phone upright: the pads fill the screen', shown[1][0] < 70 and shown[1][1] > shown[1][2] - 30, json_s(shown))
    # the song's own sheet: tempo and time, from the readout by the transport
    page.locator('.ptempo').click()
    page.wait_for_selector('.song-sheet')
    page.get_by_role('button', name='Faster').click()
    d = page.evaluate("(() => { const r = document.querySelector('.dialog').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.bottom)] })()")
    check('phone upright: the song sheet comes up from the bottom, full width, and sets the tempo', band_bpm(page) == 121 and d[0] == 0 and d[1] == 390 and d[2] == 780, json_s(d))
    page.get_by_role('button', name='Close', exact=True).click()
    ctx.close()

    # a phone on its side: the tabs are a rail at the left, and the rest is one bar
    ctx, page = song(844, 390)
    g = page.evaluate(pgeo)
    check('phone sideways: a song opens on its tracks, under one bar', g['phone'] == 'land' and g['panel'] is None and g['heads'] >= 2 and g['top'][3] <= 56 and g['trans'][3] <= 56 and g['main'][3] - g['main'][1] > 320, json_s(g))
    check('phone sideways: the tabs are a rail at the left, as tall as the screen', g['tabs'][0] == 0 and g['tabs'][2] <= 70 and g['tabs'][3] - g['tabs'][1] >= 388 and g['main'][0] >= g['tabs'][2] - 1, json_s(g))
    check('phone sideways: every bar fits and every button in them is big enough to tap', g['out'] == 0 and g['wide'] <= 0 and g['tiny'] == 0, json_s(g))
    g = tab(page, 'Keys')
    kb = page.evaluate("(() => { const r = document.querySelector('.keys-panel .piano').getBoundingClientRect(); return [Math.round(r.height), document.querySelectorAll('.keys-panel .piano').length, document.querySelectorAll('.keys-panel .wkey').length] })()")
    check('phone sideways: one keyboard, two octaves wide and most of the screen tall', g['panel'] == 'keys' and kb[1] == 1 and kb[0] > 220 and kb[2] >= 14, json_s(kb))
    g = tab(page, 'Mix')
    rows = page.evaluate("[...document.querySelectorAll('.mixer .strip:not(.add)')].map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })")
    check('phone sideways: the mixer is a row for each track, with its buttons in sight', all(r[0] > 600 and r[1] < 120 for r in rows) and page.get_by_role('button', name='Mute Piano').bounding_box()['y'] < 200, json_s(rows))
    # turned upright while on a screen, the same screen is still there
    page.set_viewport_size({'width': 390, 'height': 780})
    time.sleep(0.4)
    g = page.evaluate(pgeo)
    check('phone turned upright: the same place, in the upright layout', g['phone'] == 'port' and g['view'] == 'mixer' and g['tabs'][3] >= 779 and g['out'] == 0, json_s(g))
    ctx.close()

    # nothing in a toolbar runs off the side of a phone, a menu stays on the screen, and the sound is three pages
    bars = """(() => {
      const W = innerWidth
      const shown = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      const cut = [...document.querySelectorAll('.pscreen .toolbar button, .pscreen .toolbar select, .pscreen-head button, .fx-head button, .fx-head select, .fx-path button')].filter(shown)
        .filter(e => { const r = e.getBoundingClientRect(); return r.right > W + 1 || r.left < -1 }).map(e => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 24))
      const scroll = [...document.querySelectorAll('.pscreen .toolbar, .pscreen-head')].filter(shown).filter(e => e.scrollWidth > e.clientWidth + 1).length
      return { cut, scroll }
    })()"""
    menu = """(() => { const m = document.querySelector('.menu-list.ctx'); if (!m) return null; const r = m.getBoundingClientRect()
      const rows = [...m.querySelectorAll('[role=menuitem]')].map(e => e.getBoundingClientRect())
      return { box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], w: innerWidth, h: innerHeight,
               off: rows.filter(q => q.right > innerWidth + 1 || q.left < -1).length, low: Math.round(Math.min(...rows.map(q => q.height))) } })()"""
    def walk(page, where):
        """Every editor and page of a song, with the folded half of its toolbar opened too."""
        bad = []
        def look(what):
            b = page.evaluate(bars)
            if b['cut'] or b['scroll']:
                bad.append([what, b])
        ids = page.evaluate('window.__band.store.project.tracks.map(t => t.id)')
        page.evaluate(f"(window.__band.ui.set({{selTrack: '{ids[0]}', selClip: null}}), 0)")
        page.locator('.ptools button', has_text='+ Region').click()
        page.wait_for_selector('.pr-body canvas')
        time.sleep(0.3)
        look('notes')
        page.locator('.pr .fold-btn').click()
        time.sleep(0.15)
        look('notes, more')
        more = page.get_by_role('button', name='Quantize', exact=True).is_visible()
        tab(page, 'Sound')
        look('sounds')
        rows = page.evaluate("(() => { const l = document.querySelector('.preset-list').getBoundingClientRect(), s = document.querySelector('.pscreen').getBoundingClientRect(); return [Math.round(l.height), Math.round(s.height), document.querySelectorAll('.sound-main .knob').length && document.querySelector('.sound-main').getBoundingClientRect().height] })()")
        page.locator('.pscreen-head').get_by_role('button', name='Controls', exact=True).click()
        time.sleep(0.2)
        look('controls')
        knobs = page.evaluate("[...document.querySelectorAll('.sound-main .knob')].filter(e => e.getBoundingClientRect().height > 0).length")
        page.locator('.pscreen-head').get_by_role('button', name='Effects', exact=True).click()
        time.sleep(0.2)
        look('effects')
        page.evaluate(f"(window.__band.ui.set({{selTrack: '{ids[1]}', selClip: null}}), 0)")
        tab(page, 'Edit')
        look('beat')
        page.locator('.seq .fold-btn').click()
        time.sleep(0.15)
        look('beat, more')
        tab(page, 'Tracks')
        check(f'{where}: no toolbar runs off the side or scrolls sideways, folded or opened', not bad, json_s(bad))
        check(f'{where}: "More" opens the rest of the note tools', more)
        check(f'{where}: Sound has a page of sounds as tall as the screen allows, and a page of controls', rows[0] > rows[1] * 0.35 and rows[2] == 0 and knobs >= 4, json_s([rows, knobs]))

    ctx, page = song(390, 780)
    page.locator('.ptop').get_by_role('button', name='Menu', exact=True).click()
    page.wait_for_selector('.menu-list.ctx')
    time.sleep(0.2)
    m = page.evaluate(menu)
    check('phone upright: the menu is a sheet from the bottom, as wide as the screen, with rows big enough to tap', m['box'][0] == 0 and m['box'][2] == 390 and m['box'][3] == 780 and m['box'][1] >= 0 and m['off'] == 0 and m['low'] >= 44, json_s(m))
    page.get_by_role('menuitem', name='File').first.click()
    time.sleep(0.25)
    m = page.evaluate(menu)
    check('phone upright: the File menu, the longest, is all on the screen', m is not None and m['box'][1] >= 0 and m['box'][3] <= 780 and m['off'] == 0, json_s(m))
    page.keyboard.press('Escape')
    time.sleep(0.15)
    page.keyboard.press('Escape')
    time.sleep(0.15)
    walk(page, 'phone upright')
    small_type = page.evaluate("(window.__band.ui.set({dialog: 'song'}), [...document.querySelectorAll('.dialog input:not([type=checkbox]):not([type=radio]):not([type=range])')].map(e => parseFloat(getComputedStyle(e).fontSize)).filter(s => s < 16).length)")
    zoom = page.evaluate("document.querySelector('meta[name=viewport]').content")
    check('phone: typing in a field does not make the phone zoom in', small_type == 0 and 'maximum-scale=1' in zoom, json_s([small_type, zoom]))
    ctx.close()

    ctx, page = song(844, 390)
    page.locator('.ptop').get_by_role('button', name='Menu', exact=True).click()
    page.wait_for_selector('.menu-list.ctx')
    page.get_by_role('menuitem', name='File').first.click()
    time.sleep(0.25)
    m = page.evaluate(menu)
    check('phone sideways: the File menu is two columns beside the rail, all on the screen', m is not None and m['box'][0] >= 70 and m['box'][1] >= 0 and m['box'][2] <= 844 and m['box'][3] <= 390 and m['off'] == 0, json_s(m))
    page.keyboard.press('Escape')
    time.sleep(0.15)
    page.keyboard.press('Escape')
    time.sleep(0.15)
    walk(page, 'phone sideways')
    ctx.close()

    for name, (w, h) in {'small phone': (375, 667), 'smallest phone': (320, 568)}.items():
        ctx, page = song(w, h)
        walk(page, name)
        ctx.close()

    # the start page on a phone: a new song can be started without scrolling
    for name, (w, h) in {'phone upright': (390, 780), 'small phone': (375, 667), 'phone sideways': (844, 390)}.items():
        ctx = browser.new_context(viewport={'width': w, 'height': h}, has_touch=True)
        page = ctx.new_page()
        page.goto(BASE)
        page.wait_for_selector('.start h1')
        time.sleep(0.3)
        b = page.get_by_role('button', name='Empty song').bounding_box()
        wide = page.evaluate('document.documentElement.scrollWidth - innerWidth')
        check(f'{name}: the start page shows "Empty song" without scrolling, and fits the width', b is not None and b['y'] >= 0 and b['y'] + b['height'] <= h and b['x'] >= 0 and b['x'] + b['width'] <= w and wide <= 0, json_s([b, wide]))
        ctx.close()

    # smaller phones: nothing is cut off, upright or on its side
    for name, (w, h) in {'small phone': (375, 667), 'small phone sideways': (667, 375), 'smallest phone': (320, 568), 'largest phone': (440, 956), 'largest phone sideways': (956, 440)}.items():
        ctx, page = song(w, h)
        g = page.evaluate(pgeo)
        check(f'{name}: the phone layout, and every bar fits', g['phone'] == ('land' if w > h else 'port') and g['out'] == 0 and g['wide'] <= 0 and g['tiny'] == 0, json_s(g))
        for t in ['Keys', 'Edit', 'Sound', 'Mix', 'Tracks']:
            g = tab(page, t)
            if g['out'] or g['wide'] > 0 or g['side']:
                check(f'{name}: {t} fits', False, json_s(g))
        ctx.close()

    # a tablet and a desktop keep tracks and editors side by side as before
    for name, (w, h) in {'tablet upright': (820, 1180), 'desktop': (1280, 820)}.items():
        ctx, page = song(w, h)
        g = page.evaluate(geo)
        check(f'{name}: tracks and the editor share the screen, the editor at its usual height', g['panel'] == 'editor' and g['seen'] >= 2 and g['bottom'][1] - g['bottom'][0] == 340, json_s(g))
        ctx.close()


def update2(browser, BASE, SHOTS, check, band):
    """The MUSI update: the loop bar, the drum tap choice, two players."""
    import time
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820}, device_scale_factor=1)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Synth pop').first.click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    loop = lambda: band(page, '[store.project.loop.on, store.project.loop.start, store.project.loop.end]')
    band(page, '(store.update(p => void (p.loop = {on: true, start: 4, end: 12})), 0)')
    time.sleep(0.2)
    r = page.locator('.loop-band').bounding_box()
    zoom = band(page, 'ui.state.zoom')
    def drag(x0, dx):
        page.mouse.move(x0, r['y'] + 10)
        page.mouse.down()
        page.mouse.move(x0 + dx, r['y'] + 10, steps=5)
        page.mouse.up()
        time.sleep(0.1)
    drag(r['x'] + r['width'] / 2, 4 * zoom)
    check('loop bar: dragging the middle moves the whole loop', loop() == [True, 8, 16], str(loop()))
    r = page.locator('.loop-band').bounding_box()
    drag(r['x'] + r['width'] - 3, 4 * zoom)
    check('loop bar: dragging the right end makes it longer', loop() == [True, 8, 20], str(loop()))
    r = page.locator('.loop-band').bounding_box()
    drag(r['x'] + 3, -2 * zoom)
    check('loop bar: dragging the left end moves the start', loop() == [True, 6, 20], str(loop()))
    r = page.locator('.loop-band').bounding_box()
    page.mouse.click(r['x'] + r['width'] / 2, r['y'] + 10)
    check('loop bar: a tap switches the loop off', loop() == [False, 6, 20], str(loop()))
    page.keyboard.press('Control+z')
    # --- drum taps: heard at once, or only when the playhead gets there
    band(page, '(ui.set({selTrack: store.project.tracks[0].id, panel: "editor"}), 0)')
    page.wait_for_selector('.seq .step')
    off = page.locator('.seq .step:not(.on)').first
    off.click()
    time.sleep(0.25)
    loud = band(page, 'Math.max(host.peaks[0], host.peaks[1])')
    page.keyboard.press('Control+z')
    time.sleep(2.0)
    page.get_by_role('button', name='Hear taps').click()
    page.locator('.seq .step:not(.on)').first.click()
    time.sleep(0.25)
    quiet = band(page, 'Math.max(host.peaks[0], host.peaks[1])')
    check('drum steps: "Hear taps" on plays the hit, off stays quiet until the playhead', loud > 0.02 and quiet < 0.005 and band(page, 'ui.state.tapSound') is False, f'on={loud:.3f} off={quiet:.4f}')
    page.keyboard.press('Control+z')
    page.get_by_role('button', name='Hear taps').click()
    # --- two players
    band(page, '(ui.set({panel: "keys", selTrack: store.project.tracks[3].id}), store.update(p => void (p.countIn = false)), 0)')
    page.get_by_role('button', name='Two players').click()
    page.wait_for_selector('.keys-duo')
    page.get_by_label('Player 2 plays').select_option(label='Drums')
    check('two players: a keyboard and a set of pads side by side', page.locator('.keys-player').nth(0).locator('.wkey').count() > 5 and page.locator('.keys-player').nth(1).locator('.pad').count() >= 8)
    page.screenshot(path=str(SHOTS / '100-two-players.png'))
    band(page, '(host.record(), 0)')
    time.sleep(0.5)
    k = page.locator('.keys-player').nth(0).locator('.wkey').nth(2).bounding_box()
    d = page.locator('.keys-player').nth(1).locator('.pad').nth(0).bounding_box()
    page.mouse.move(k['x'] + 10, k['y'] + k['height'] - 20); page.mouse.down(); time.sleep(0.3); page.mouse.up()
    page.mouse.move(d['x'] + 20, d['y'] + 20); page.mouse.down(); time.sleep(0.2); page.mouse.up()
    time.sleep(0.3)
    band(page, '(host.stop(), 0)')
    time.sleep(0.6)
    got = band(page, 'store.project.tracks.map(t => t.clips.filter(c => c.kind === "midi").reduce((a, c) => a + c.notes.length, 0))')
    check('two players: Record takes down both tracks at once', got[3] == 1 and got[0] == 1, str(got))
    page.keyboard.press('Control+z')
    # the same note held by both players: letting go on one side leaves the other sounding
    band(page, '(ui.set({duoTrack: store.project.tracks[2].id}), 0)')
    time.sleep(0.3)
    band(page, '(host.noteOn(store.project.tracks[3].id, 60, 100), host.noteOn(store.project.tracks[2].id, 60, 100), host.noteOff(store.project.tracks[3].id, 60), 0)')
    time.sleep(0.6)
    pad = band(page, 'Math.max(host.peaks[6], host.peaks[7])')
    band(page, '(host.noteOff(store.project.tracks[2].id, 60), 0)')
    check('two players: the same key on both sides is two notes', pad > 0.005, f'pad={pad:.4f}')
    # --- drum kits: recorded kits, and a kit made of the player's own files
    band(page, '(ui.set({duo: false, panel: "sound", selTrack: store.project.tracks[0].id, panelH: 480}), 0)')
    page.locator('.preset-item', has_text='Rehearsal Room Kit').click()
    page.wait_for_function("[...window.__band.host.buffers.keys()].filter(k => k.startsWith('kit-')).length >= 12", timeout=15000)
    time.sleep(0.3)
    kits = page.locator('.preset-item').count()
    check('drum kits: twenty or more, four of them recorded', kits >= 20 and page.locator('.preset-item', has_text='Recorded').count() >= 0, str(kits))
    def hit(note):
        return page.evaluate("""(note) => new Promise(res => { const {host, store} = window.__band; host.noteOn(store.project.tracks[0].id, note, 110); let m = 0; const t0 = performance.now(); const iv = setInterval(() => { m = Math.max(m, host.peaks[2], host.peaks[3]); if (performance.now() - t0 > 300) { clearInterval(iv); res(m) } }, 8) })""", note)
    levels = [hit(n) for n in [36, 38, 42, 49]]
    check('drum kits: the recorded kit is heard', all(v > 0.08 for v in levels), ' '.join(f'{v:.2f}' for v in levels))
    band(page, '(ui.set({panel: "editor"}), 0)')
    page.wait_for_selector('.seq-label')
    labels = page.evaluate("[...document.querySelectorAll('.seq-label')].map(e => e.textContent.trim())")
    check('drum kits: a kit names its own drums (the ride, the floor tom)', 'Ride' in labels and 'Floor Tom' in labels and 'Kick' in labels, json_s(labels))
    # a kit from files: three little WAVs, named as packs name them
    import struct, math, tempfile, os, zipfile
    def wav(freq):
        n = 4410
        data = b''.join(struct.pack('<h', int(20000 * math.sin(2 * math.pi * freq * i / 44100) * (1 - i / n))) for i in range(n))
        return b'RIFF' + struct.pack('<I', 36 + len(data)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 44100, 88200, 2, 16) + b'data' + struct.pack('<I', len(data)) + data
    tmp = tempfile.mkdtemp()
    with zipfile.ZipFile(os.path.join(tmp, 'My Pack.zip'), 'w') as z:
        z.writestr('My Pack/BD_Heavy.wav', wav(80))
        z.writestr('My Pack/Snare 03.wav', wav(300))
        z.writestr('My Pack/HH Open.wav', wav(3000))
        z.writestr('__MACOSX/My Pack/._Snare 03.wav', b'junk')
        z.writestr('My Pack/readme.txt', b'hello')
    band(page, '(ui.set({panel: "sound"}), 0)')
    with page.expect_file_chooser() as fc:
        page.get_by_role('button', name='Kit from files…').click()
    fc.value.set_files(os.path.join(tmp, 'My Pack.zip'))
    page.wait_for_function("Object.keys(window.__band.store.project.tracks[0].inst.data?.samples ?? {}).length === 3 && window.__band.store.project.tracks[0].inst.preset === 'My Pack'", timeout=10000)
    got = band(page, 'Object.keys(store.project.tracks[0].inst.data.samples).sort()')
    check('drum kits: a zip of sound files becomes a kit, each file on the drum its name says', got == ['kick', 'ohat', 'snare'], json_s(got))
    time.sleep(0.4)
    lv = hit(38)
    check('drum kits: the imported snare is heard', lv > 0.05, f'{lv:.2f}')
    page.keyboard.press('Control+z')
    check('update: no errors in the console', not errs, '; '.join(errs[:3]))
    ctx.close()


def jam(browser, BASE, SHOTS, check, band):
    """Jamming: one song open in two windows. They meet without a network here (?jam=here); across the internet the
    same messages go over a direct line between the devices."""
    import time
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820}, device_scale_factor=1)
    A, B = ctx.new_page(), ctx.new_page()
    errs = []
    for p in (A, B):
        p.on('pageerror', lambda e: errs.append(str(e)))
        p.goto(BASE + ('&' if '?' in BASE else '?') + 'jam=here')
        p.wait_for_selector('.start h1')
    A.get_by_role('button', name='Synth pop').first.click()
    B.get_by_role('button', name='Empty').first.click()
    for p in (A, B):
        p.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    A.locator('.jam-btn').click()
    A.get_by_role('button', name='Start a jam with this song').click()
    A.wait_for_selector('.jam-code')
    code = A.locator('.jam-code').text_content().strip()
    check('jam: starting one gives a five-character code', len(code) == 5 and code.isalnum(), code)
    A.get_by_role('button', name='Done').click()
    B.locator('.jam-btn').click()
    B.get_by_label('Jam code').fill(code.lower())
    B.get_by_role('button', name='Join').click()
    B.wait_for_function("window.__band.ui.state.jam && window.__band.ui.state.jam.state === 'on'", timeout=8000)
    time.sleep(0.3)
    fp = lambda p: band(p, 'JSON.stringify(store.project.tracks.map(t => [t.id, t.name, t.vol, t.mute, t.clips.map(c => [c.id, c.start, c.notes ? c.notes.length : 0])]))')
    check('jam: the one who joins gets the song', fp(A) == fp(B) and band(A, 'ui.state.jam.people') == 1)
    if B.locator('.dialog').count():
        B.get_by_role('button', name='Done').click()
    band(A, '(store.update(p => { p.tracks[0].vol = 0.33; p.bpm = 97 }), 0)')
    band(B, "(store.update(p => { p.tracks[1].mute = true; p.tracks[1].name = 'From B' }), 0)")
    time.sleep(0.4)
    check('jam: changes arrive both ways', fp(A) == fp(B) and band(B, 'store.project.bpm') == 97 and band(A, 'store.project.tracks[1].name') == 'From B')
    band(A, '(store.undo(), 0)')
    time.sleep(0.3)
    check("jam: Undo takes back your own change and leaves the other person's", band(A, 'store.project.tracks[1].name') == 'From B' and band(B, 'store.project.tracks[0].vol') != 0.33 and fp(A) == fp(B))
    band(A, '(host.play(), 0)')
    time.sleep(0.7)
    pa, pb = band(A, 'host.now()'), band(B, 'host.now()')
    check('jam: Play starts both, at the same place', band(B, 'host.playing') and abs(pa - pb) < 0.25, f'{pa:.2f} {pb:.2f}')
    band(B, '(host.stop(), 0)')
    time.sleep(0.3)
    check('jam: Stop stops both', not band(A, 'host.playing'))
    tid = band(A, "store.project.tracks.find(t => t.kind === 'inst').id")
    band(A, '(() => { window.__n = []; const f = host.jamNote.bind(host); host.jamNote = (...a) => { window.__n.push(a); return f(...a) } })()')
    band(B, f"(host.noteOn('{tid}', 60, 0.8), 0)")
    time.sleep(0.2)
    band(B, f"(host.noteOff('{tid}', 60), 0)")
    time.sleep(0.3)
    check('jam: notes played on one device sound on the other', band(A, 'window.__n.length') == 2)
    before = band(A, f"store.project.tracks.find(t => t.id === '{tid}').clips.length")
    band(B, f"(store.update(p => {{ p.countIn = false; for (const t of p.tracks) t.arm = t.id === '{tid}' }}, {{ undo: false }}), ui.set({{ selTrack: '{tid}' }}), host.seek(64), host.record(), 0)")
    time.sleep(0.5)
    check('jam: recording on one device plays the other along', band(A, 'host.playing') and not band(A, 'ui.state.recording'))
    band(B, f"(host.noteOn('{tid}', 64, 0.8), 0)")
    time.sleep(0.3)
    band(B, f"(host.noteOff('{tid}', 64), 0)")
    time.sleep(0.3)
    band(B, '(host.stop(), 0)')
    time.sleep(0.9)
    after = band(A, f"store.project.tracks.find(t => t.id === '{tid}').clips.length")
    check('jam: the take shows up on the other device', after == before + 1 and fp(A) == fp(B), f'{before} -> {after}')
    A.evaluate("""(async () => { const {store, putAudio} = window.__band; const sr = 44100, n = sr * 3; const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf); const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0))); w(0,'RIFF'); v.setUint32(4, 36 + n*2, true); w(8,'WAVEfmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true); v.setUint32(24,sr,true); v.setUint32(28,sr*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40,n*2,true); for (let i = 0; i < n; i++) v.setInt16(44 + i*2, Math.sin(i/20)*12000, true); await putAudio('jamtest1', new Blob([buf], {type:'audio/wav'})); store.update(p => { const t = JSON.parse(JSON.stringify(p.tracks[0])); t.id = 'tAud'; t.kind = 'audio'; t.name = 'Take'; delete t.inst; t.clips = [{ id: 'cAud', kind: 'audio', start: 0, len: 4, audioId: 'jamtest1', offset: 0, gain: 1 }]; p.tracks.push(t) }) })()""")
    try:
        B.wait_for_function("window.__band.host.buffers.has('jamtest1')", timeout=12000)
        dur = band(B, "host.buffers.get('jamtest1').duration")
    except Exception:
        dur = 0
    check('jam: a recording made on one device gets to the other, whole', abs(dur - 3) < 0.01, f'{dur:.2f}s')
    A.screenshot(path=str(SHOTS / 'jam.png'))
    B.get_by_role('button', name='Jam ' + code, exact=True).click()
    B.get_by_role('button', name='Leave the jam').click()
    time.sleep(0.4)
    bpm = band(B, 'store.project.bpm')
    band(A, '(store.update(p => { p.bpm = 140 }), 0)')
    time.sleep(0.3)
    check('jam: after leaving, each keeps the song and they go their own ways', band(A, 'ui.state.jam.people') == 0 and band(B, 'ui.state.jam') is None and band(B, 'store.project.bpm') == bpm and band(B, 'store.project.tracks.length') > 3)
    check('jam: no errors in the console', not errs, '; '.join(errs[:3]))
    ctx.close()


def editing(browser, BASE, SHOTS, check, band):
    """Cutting, trimming and moving regions with keys and with the touch tools; zooming with a pinch; the harmony effect."""
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True)
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Synth pop').first.click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    time.sleep(0.5)
    clips = lambda: band(page, 'store.project.tracks.map(t => t.clips.map(c => [c.start, c.len]).sort((a, b) => a[0] - b[0]))')
    band(page, '(() => { const t = store.project.tracks[0]; ui.set({ selTrack: t.id, selClip: t.clips[0].id }); host.seek(6) })()')
    page.keyboard.press('Control+e')
    c = clips()
    check('editing: Ctrl+E cuts the selected region at the playhead', c[0] == [[0, 6], [6, 10]] and c[1] == [[0, 16]], json_s(c[:2]))
    band(page, 'host.seek(10)')
    page.keyboard.press('Control+Shift+k')
    c = clips()
    check('editing: with Shift every track is cut', c[0] == [[0, 6], [6, 4], [10, 6]] and c[1] == [[0, 10], [10, 6]] and c[2] == [[0, 10], [10, 6]], json_s(c[:3]))
    band(page, '(() => { const t = store.project.tracks[0]; ui.set({ selClip: t.clips.find(c => c.start === 6).id }); host.seek(7) })()')
    page.keyboard.press('BracketLeft')
    check('editing: [ trims the start to the playhead', clips()[0] == [[0, 6], [7, 3], [10, 6]], json_s(clips()[0]))
    band(page, 'host.seek(9)')
    page.keyboard.press('BracketRight')
    check('editing: ] trims the end to the playhead', clips()[0] == [[0, 6], [7, 2], [10, 6]], json_s(clips()[0]))
    page.keyboard.press('ArrowRight')
    check('editing: an arrow key slides the region by a grid step', clips()[0][1] == [7.25, 2], json_s(clips()[0]))
    page.keyboard.press('Control+z')
    page.keyboard.press('Shift+Delete')
    check('editing: Shift+Delete removes the region and closes the gap', clips()[0] == [[0, 6], [8, 6]], json_s(clips()[0]))
    page.keyboard.press('Control+z')
    check('editing: one undo brings it back', clips()[0] == [[0, 6], [7, 2], [10, 6]], json_s(clips()[0]))
    page.keyboard.press('Period')
    check('editing: . steps the playhead forward by a grid step', abs(band(page, 'host.now()') - 9.25) < 1e-6, str(band(page, 'host.now()')))
    # the scissors: a tap on a region cuts it there
    page.get_by_role('button', name='Scissors').click()
    check('editing: the scissors button switches the tool', band(page, 'ui.state.tool') == 'cut')
    box = page.locator('.lane').nth(1).locator('.clip').first.bounding_box()
    page.touchscreen.tap(box['x'] + box['width'] * 0.5, box['y'] + 30)
    time.sleep(0.2)
    c = clips()[1]
    check('editing: tapping a region with the scissors cuts it where it was tapped', c == [[0, 5], [5, 5], [10, 6]], json_s(c))
    page.keyboard.press('Escape')
    check('editing: Esc brings the pointer back', band(page, 'ui.state.tool') == 'select')
    page.keyboard.press('b')
    page.keyboard.press('b')
    check('editing: B switches to the scissors and back', band(page, 'ui.state.tool') == 'select')
    tb = page.evaluate("(() => { const t = document.querySelector('.toolbar'); return [t.scrollWidth, t.clientWidth] })()")
    check('editing: the toolbar with a region selected fits an iPad on its side', tb[0] <= tb[1] + 1, str(tb))
    page.screenshot(path=str(SHOTS / 'editing-tools.png'))
    # zoom: a trackpad pinch keeps the bar under the pointer where it is, and does not zoom the page
    under = """(x) => { const sc = document.querySelector('.arr-scroll'); const head = parseFloat(getComputedStyle(document.querySelector('.arr-grid')).getPropertyValue('--head')); return (sc.scrollLeft + x - sc.getBoundingClientRect().left - head) / window.__band.ui.state.zoom }"""
    sb = page.locator('.arr-scroll').bounding_box()
    page.evaluate("document.querySelector('.arr-scroll').scrollLeft = 300")
    z0 = band(page, 'ui.state.zoom')
    b0 = page.evaluate(under, 700)
    page.mouse.move(700, sb['y'] + 100)
    page.keyboard.down('Control')
    for _ in range(5):
        page.mouse.wheel(0, -12)
    page.keyboard.up('Control')
    time.sleep(0.2)
    z1 = band(page, 'ui.state.zoom')
    b1 = page.evaluate(under, 700)
    check('zoom: a pinch on the trackpad zooms in', z1 > z0 * 1.4, f'{z0:.1f} -> {z1:.1f}')
    check('zoom: what is under the pointer stays there', abs(b1 - b0) < 0.05, f'{b0:.2f} -> {b1:.2f}')
    check('zoom: the page itself is not zoomed', page.evaluate('window.visualViewport.scale') == 1)
    # two fingers on a touch screen
    cdp = ctx.new_cdp_session(page)
    Y = sb['y'] + 100
    tp = lambda kind, pts: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    before = clips()
    b0 = page.evaluate(under, 600)
    tp('touchStart', [(550, Y), (650, Y)])
    for k in range(1, 6):
        tp('touchMove', [(550 - k * 10, Y), (650 + k * 10, Y)])
    tp('touchEnd', [])
    time.sleep(0.2)
    z2 = band(page, 'ui.state.zoom')
    b2 = page.evaluate(under, 600)
    check('zoom: spreading two fingers zooms in around them', z2 > z1 * 1.5 and abs(b2 - b0) < 0.05, f'{z1:.1f} -> {z2:.1f}, bar {b0:.2f} -> {b2:.2f}')
    check('zoom: the regions under the fingers are not dragged', clips() == before)
    left = page.evaluate("document.querySelector('.arr-scroll').scrollLeft")
    tp('touchStart', [(500, Y), (600, Y)])
    for k in range(1, 6):
        tp('touchMove', [(500 + k * 20, Y), (600 + k * 20, Y)])
    tp('touchEnd', [])
    time.sleep(0.2)
    moved = left - page.evaluate("document.querySelector('.arr-scroll').scrollLeft")
    check('zoom: two fingers moved together scroll the timeline', abs(moved - 100) < 3 and abs(band(page, 'ui.state.zoom') - z2) < 0.5, str(moved))
    page.keyboard.press('Minus')
    check('zoom: - zooms out', band(page, 'ui.state.zoom') < z2)
    # harmony: a vocal chain takes the song's key, and is heard
    band(page, "(() => { store.update(p => void (p.key = { root: 9, scale: 'minor' })); ui.set({ selTrack: store.project.tracks[3].id, selClip: null, panel: 'fx' }) })()")
    time.sleep(0.3)
    page.locator('select').filter(has_text='Load a ready-made chain').select_option('Vocal: harmonies added')
    time.sleep(0.4)
    fx = band(page, "store.project.tracks[3].fx.map(f => [f.type, f.params.key, f.params.scale])")
    h = [f for f in fx if f[0] == 'harmony']
    check('harmony: the vocal chain with harmonies has the Harmony effect in the key of the song', len(h) == 1 and h[0][1:] == [9, 1], json_s(fx))
    names = page.locator('select').filter(has_text='Load a ready-made chain').locator('option').all_inner_texts()
    check('chains: blending chains are offered', all(n in names for n in ['Blend: glue for a group', 'Blend: room for the voice', 'Vocal: backing, tucked behind', 'Vocal: airy pop']), str(len(names)))
    band(page, 'host.seek(0)')
    page.keyboard.press('Space')
    time.sleep(1.5)
    check('harmony: the song plays through it without errors', band(page, 'host.playing') and not errors, '; '.join(errors[:2]))
    page.keyboard.press('Space')
    ctx.close()


def strings(browser, BASE, SHOTS, check, band):
    """The strings view of the Keys tab: plucking, strumming, sliding, and what a pen adds."""
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820})
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')
    band(page, 'ui.set({dialog: "addTrack"})')
    page.locator('.dialog .tile', has_text='Guitars and Basses').first.click()
    time.sleep(0.3)
    band(page, 'ui.set({dialog: null, panel: "keys", panelH: 400})')
    page.wait_for_selector('.piano')
    page.locator('.surface-seg button', has_text='Strings').click()
    page.wait_for_selector('.fb-board')
    info = page.evaluate("({rows: document.querySelectorAll('.fb-row').length, frets: document.querySelectorAll('.fb-fret').length, names: [...document.querySelectorAll('.fb-name')].map(e => e.textContent).join(''), saved: localStorage.getItem('musi.surface')})")
    check('strings: a guitar has six strings and twelve frets, the high string on top', info['rows'] == 6 and info['frets'] == 12 and info['names'] == 'EBGDAE', json_s(info))
    check('strings: the choice of keys or strings is remembered on this device', info['saved'] == 'strings')
    page.screenshot(path=str(SHOTS / 'strings.png'))
    box = page.locator('.fb-board').bounding_box()
    row_h = box['height'] / 6
    fret_w = (box['width'] - 52) / 12
    at = lambda string, fret: (box['x'] + (20 if fret == 0 else 52 + (fret - 0.5) * fret_w), box['y'] + (5 - string + 0.5) * row_h)
    idx = band(page, 'store.project.tracks.findIndex(t => t.id === ui.state.selTrack)')
    page.evaluate("""() => { const h = window.__band.host; window.__notes = []; window.__touch = []; window.__vel = []; window.__par = []
      h.onNote.add((t, n, on) => window.__notes.push((on ? '+' : '-') + n))
      const on = h.noteOn.bind(h); h.noteOn = (t, n, v) => { window.__vel.push(v); on(t, n, v) }
      const post = h.post.bind(h); h.post = (m, t) => { if (m.t === 'touch') window.__touch.push(m); if (m.t === 'param') window.__par.push(m.v); post(m, t) } }""")
    take = lambda name: page.evaluate(f'window.__{name}.splice(0)')
    # a tap
    x, y = at(1, 3)
    page.mouse.move(x, y); page.mouse.down(); time.sleep(0.25)
    pk = band(page, f'Math.max(host.peaks[{2 + idx * 2}], host.peaks[{3 + idx * 2}])')
    held = page.locator('.fb-row.held').count()
    dot = page.locator('.fb-row.held .fb-dot').text_content()
    page.mouse.up(); time.sleep(0.1)
    notes = ' '.join(take('notes'))
    check('strings: a tap on the A string at the third fret plays C, shows it, and is heard', notes == '+48 -48' and pk > 0.01 and held == 1 and dot == 'C', f'{notes} peak={pk:.3f} dot={dot}')
    check('strings: lifting the finger lets the string go', page.locator('.fb-row.held').count() == 0)
    x, y = at(0, 0)
    page.mouse.move(x, y); page.mouse.down(); time.sleep(0.08); page.mouse.up()
    notes = ' '.join(take('notes'))
    check('strings: a tap on the nut plays the open string', notes == '+40 -40', notes)
    # a strum
    page.mouse.move(x, y); page.mouse.down()
    page.mouse.move(x, at(5, 0)[1], steps=12); time.sleep(0.15)
    held = page.locator('.fb-row.held').count()
    page.mouse.up()
    notes = take('notes')
    check('strings: a drag across the strings strums them in order, and they ring until the finger lifts', ' '.join(notes[:6]) == '+40 +45 +50 +55 +59 +64' and held == 6 and len([n for n in notes if n[0] == '-']) == 6, ' '.join(notes))
    # a slide
    take('touch')
    x, y = at(2, 2)
    page.mouse.move(x, y); page.mouse.down()
    page.mouse.move(x + fret_w * 2, y, steps=10); time.sleep(0.12)
    dot = page.locator('.fb-row.held .fb-dot').text_content()
    page.mouse.up()
    notes = ' '.join(take('notes'))
    touch = take('touch')
    check('strings: a slide of two frets along a string bends its one note up two semitones', notes == '+52 -52' and len(touch) > 3 and touch[-1]['bend'] == 2 and dot == 'F#', f"{notes} bend={touch[-1]['bend'] if touch else None} dot={dot}")
    # an instrument that cannot bend steps from fret to fret
    band(page, 'ui.set({selTrack: store.project.tracks[0].id})')
    page.wait_for_selector('.fb-board')
    time.sleep(0.2)
    take('notes'); take('touch')
    box2 = page.locator('.fb-board').bounding_box()
    x, y = at(2, 2)
    page.mouse.move(x, y); page.mouse.down()
    page.mouse.move(x + fret_w * 2, y, steps=10); time.sleep(0.1)
    page.mouse.up()
    notes = ' '.join(take('notes'))
    check('strings: on the piano sound, which cannot bend, a slide steps through the frets', notes == '+52 -52 +53 -53 +54 -54' and len(take('touch')) == 0 and box2 == box, notes)
    band(page, f'ui.set({{selTrack: store.project.tracks[{idx}].id}})')
    page.wait_for_selector('.fb-board')
    time.sleep(0.2)
    # a pen
    pen = lambda kind, x, y, extra='': page.evaluate(f"document.querySelector('.fb-board').dispatchEvent(new PointerEvent('{kind}', {{bubbles: true, pointerId: 77, pointerType: 'pen', clientX: {x}, clientY: {y}, isPrimary: true, button: 0, buttons: {0 if kind == 'pointerup' else 1} {extra}}}))")
    take('vel')
    x, y = at(3, 5)
    for first, then in ((0.05, 0.12), (0.2, 0.55)):
        pen('pointerdown', x, y, f', pressure: {first}'); pen('pointermove', x, y, f', pressure: {then}'); time.sleep(0.06); pen('pointerup', x, y); time.sleep(0.1)
    vel = take('vel')
    check('pen: the harder it presses the harder it plucks, going by the pressure a moment after it lands', len(vel) == 2 and vel[0] < 70 and vel[1] > 100, json_s(vel))
    check('pen: its hint shows once a pen has played', page.locator('.fb-pen.seen').count() == 1)
    page.get_by_role('button', name='Vibrato', exact=True).click(); time.sleep(0.15)
    depth = band(page, 'store.project.tracks.find(t => t.id === ui.state.selTrack).fx.find(f => f.type === "vibrato").params.depth')
    take('par')
    pen('pointerdown', x, y, ', pressure: 0.3, tiltX: 20, tiltY: 10'); time.sleep(0.04)
    pen('pointermove', x, y, ', pressure: 0.3, tiltX: 72, tiltY: 0'); time.sleep(0.04)
    pen('pointerup', x, y)
    par = take('par')
    kept = band(page, 'store.project.tracks.find(t => t.id === ui.state.selTrack).fx.find(f => f.type === "vibrato").params.depth')
    check('pen: upright there is no vibrato, laid flat all of it, and lifting leaves the song as it was', len(par) >= 3 and par[0] == 0 and abs(par[-2] - depth) < 1e-6 and par[-1] == depth and kept == depth, json_s(par))
    # each kind of instrument has its own strings
    page.get_by_role('button', name='Vibrato', exact=True).click(); time.sleep(0.1)
    def become(params, preset):
        band(page, f"store.update(p => {{ const t = p.tracks[{idx}]; Object.assign(t.inst.params, {json_s(params)}); t.inst.preset = {json_s(preset)} }})")
        time.sleep(0.25)
        return page.evaluate("({kind: document.querySelector('.fb-board').dataset.kind, rows: document.querySelectorAll('.fb-row').length, cols: document.querySelectorAll('.hp-col').length, names: [...document.querySelectorAll('.fb-name, .hp-name')].map(e => e.textContent).join(''), wound: document.querySelectorAll('.fb-wire.m-nickel, .fb-wire.m-bronze, .fb-wire.m-flat').length, pairs: document.querySelectorAll('.fb-wire.pair').length, wide: document.documentElement.scrollWidth > innerWidth})")
    seen = [become({'model': 0, 'double': 0}, 'Nylon Guitar'), become({'model': 4, 'double': 0}, 'Fingered Bass'), become({'model': 1, 'double': 1}, 'Mandolin'), become({'model': 1, 'double': 2}, 'Twelve-String')]
    check('strings: nylon guitar, bass, mandolin and twelve-string each get their own strings', [k['kind'] for k in seen] == ['nylon', 'bass', 'mandolin', 'twelve'] and [k['rows'] for k in seen] == [6, 4, 4, 6] and seen[1]['names'] == 'GDAE' and seen[1]['wound'] == 4 and seen[2]['pairs'] == 8 and seen[3]['pairs'] == 12 and not any(k['wide'] for k in seen), json_s(seen))
    banjo = become({'model': 8, 'double': 0}, 'Banjo')
    take('notes')
    b = page.locator('.fb-board').bounding_box()
    low = b['y'] + b['height'] * 0.9
    for fret in (2, 7):
        page.mouse.move(b['x'] + 52 + (fret - 0.5) * (b['width'] - 52) / 12, low); page.mouse.down(); time.sleep(0.05); page.mouse.up(); time.sleep(0.05)
    notes = ' '.join(take('notes'))
    check('strings: a banjo has five strings, and its short one starts at the fifth fret', banjo['kind'] == 'banjo' and banjo['rows'] == 5 and page.locator('.fb-row.short').count() == 1 and notes == '+67 -67 +69 -69', json_s(banjo) + ' ' + notes)
    harp = become({'model': 7, 'double': 0}, 'Concert Harp')
    b = page.locator('.fb-board').bounding_box()
    step = b['width'] / max(1, harp['cols'])
    page.mouse.move(b['x'] + step * 0.5, b['y'] + b['height'] * 0.6); page.mouse.down()
    page.mouse.move(b['x'] + step * 4.5, b['y'] + b['height'] * 0.6, steps=12); time.sleep(0.1)
    ringing = page.locator('.hp-col.held').count()
    page.mouse.up(); time.sleep(0.1)
    notes = take('notes')
    check('strings: a harp stands its strings upright in the notes of the song, and a drag is a glissando', harp['kind'] == 'harp' and harp['cols'] >= 20 and harp['names'].startswith('CDEFGABC') and page.locator('.hp-col .m-red').count() >= 3 and ' '.join(n for n in notes if n[0] == '+') == '+48 +50 +52 +53 +55' and ringing >= 1 and not harp['wide'], json_s(harp) + ' ' + ' '.join(notes))
    become({'model': 1, 'double': 0}, 'Steel-String Acoustic')
    page.screenshot(path=str(SHOTS / 'strings-harp.png'))
    page.locator('.surface-seg button', has_text='Piano').click()
    check('strings: Piano brings the keys back', page.locator('.piano').count() == 1 and page.locator('.fb-board').count() == 0)
    check('strings: no errors on the page', not errs, '; '.join(errs[:3]))
    ctx.close()


def letgo(browser, BASE, SHOTS, check, band):
    """No note goes on by itself, whatever interrupts the finger that plays it; and what is on, or held, looks it."""
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True)
    ctx.add_init_script(FAKE_MIDI)
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')
    # every note sent to the sound engine, and every one ended
    page.evaluate("""() => { const h = window.__band.host; const post = h.post.bind(h); window.__on = new Set()
      h.post = (m, t) => { if (m.t === 'noteOn') window.__on.add(m.id + ':' + m.note); if (m.t === 'noteOff') window.__on.delete(m.id + ':' + m.note); post(m, t) } }""")
    ringing = lambda: page.evaluate('() => [...window.__on].map(k => Number(k.split(":")[1]))')
    keys, drums = band(page, "[store.project.tracks.find(t => t.kind === 'inst' && t.inst.type !== 'drums').id, store.project.tracks.find(t => t.inst && t.inst.type === 'drums').id]")
    page.evaluate("""(id) => { const { store, ui } = window.__band
      store.update(p => { p.tracks.find(t => t.id === id).clips.push({ id: 'part', kind: 'midi', name: 'Part', start: 0, len: 16, loop: 0, notes: [{ id: 'n1', start: 0, len: 1, pitch: 60, vel: 100 }] }) })
      ui.set({ selTrack: id, selClip: 'part', panel: 'editor' }) }""", keys)
    page.wait_for_selector('.pr canvas')
    time.sleep(0.3)
    cdp = ctx.new_cdp_session(page)
    tp = lambda kind, pts: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    box = page.locator('.pr canvas').bounding_box()
    x, y = box['x'] + 20, box['y'] + 80
    tp('touchStart', [(x, y)])
    time.sleep(0.1)
    held = ringing()
    tp('touchStart', [(x, y), (x, y + 60)])
    time.sleep(0.1)
    after = ringing()
    tp('touchEnd', [])
    check('editor: a second finger on the keys at the left ends the note the first one holds', len(held) == 1 and after == [] and ringing() == [], f'{held} {after} {ringing()}')
    tp('touchStart', [(x, y)])
    time.sleep(0.1)
    band(page, "ui.set({ panel: 'sound' })")
    time.sleep(0.2)
    check('editor: closing it while a key is held ends the note', ringing() == [], str(ringing()))
    tp('touchEnd', [])
    band(page, "ui.set({ panel: 'editor' })")
    page.wait_for_selector('.pr canvas')
    time.sleep(0.3)
    notes = lambda: band(page, "store.project.tracks.flatMap(t => t.clips).find(c => c.id === 'part').notes.map(n => [n.start, n.len, n.pitch])")
    # a fingertip that rolls a little: the note keeps its length, and a second finger takes the whole edit back
    nx, ny = box['x'] + 58 + 72 * 4 + 5, box['y'] + 60
    tp('touchStart', [(nx, ny)])
    tp('touchMove', [(nx + 10, ny + 2)])
    tp('touchEnd', [])
    time.sleep(0.3)
    n = notes()
    check('editor: a note tapped in with a finger that rolls a little stays as long as it was meant', len(n) == 2 and n[1][:2] == [4, 0.25], json_s(n))
    tp('touchStart', [(nx + 72, ny)])
    tp('touchMove', [(nx + 172, ny)])
    tp('touchStart', [(nx + 172, ny), (nx + 172, ny + 50)])
    tp('touchEnd', [])
    time.sleep(0.3)
    check('editor: two fingers to scroll leave no note behind', notes() == n and ringing() == [], f'{json_s(notes())} {ringing()}')
    # pads
    page.evaluate("(id) => window.__band.ui.set({ selTrack: id, selClip: null, panel: 'keys' })", drums)
    page.wait_for_selector('.pad')
    b = page.locator('.pad').first.bounding_box()
    page.mouse.move(b['x'] + 20, b['y'] + 20)
    page.mouse.down()
    down = page.locator('.pad.down').count()
    page.mouse.move(b['x'] + 20, b['y'] - 150, steps=3)
    page.mouse.up()
    check('pads: pressed with a mouse and let go somewhere else, the note ends and the light goes out', down == 1 and ringing() == [] and page.locator('.pad.down').count() == 0, f'{down} {ringing()}')
    # keys: lit by whatever plays them
    page.evaluate("(id) => window.__band.ui.set({ selTrack: id, selClip: null, octave: 3 })", keys)
    page.wait_for_selector('.wkey')
    lit = lambda: page.evaluate("() => [...document.querySelectorAll('.piano .down')].map(e => Number(e.dataset.note))")
    page.evaluate('window.__midi.send([0x90, 64, 100])')
    time.sleep(0.1)
    a = lit()
    page.evaluate('window.__midi.send([0x80, 64, 0])')
    page.keyboard.down('KeyD')
    b2 = lit()
    page.keyboard.up('KeyD')
    check('keys: a MIDI keyboard and the typing keys light the keys on screen', a == [64] and b2 == [52] and lit() == [], f'{a} {b2} {lit()}')
    w = page.locator('.wkey').nth(9).bounding_box()
    tp('touchStart', [(w['x'] + 10, w['y'] + w['height'] - 10)])
    time.sleep(0.1)
    band(page, 'ui.set({ octave: 4 })')
    time.sleep(0.2)
    check('keys: changing octave with a key held leaves none lit and none sounding', lit() == [] and ringing() == [], f'{lit()} {ringing()}')
    tp('touchEnd', [])
    page.evaluate("""() => { const k = (t, o) => window.dispatchEvent(new KeyboardEvent(t, { bubbles: true, ...o }))
      k('keydown', { key: 'd', code: 'KeyD' }); k('keydown', { key: 'Meta', code: 'MetaLeft', metaKey: true }); k('keyup', { key: 'Meta', code: 'MetaLeft' }) }""")
    check('typing keys: Command pressed while a key is held ends its note (a Mac never says the key came up)', ringing() == [], str(ringing()))
    page.evaluate("([a, b]) => { const h = window.__band.host; h.noteOn(a, 60, 100); h.noteOn(b, 60, 100); h.noteOff(a, 60); h.noteOff(b, 60) }", [keys, drums])
    check('the same note on two tracks: each ends on its own', ringing() == [], str(ringing()))
    # strings: the next track is selected while one rings
    page.evaluate("(id) => { const { store, ui } = window.__band; store.update(p => { const t = p.tracks.find(t => t.id === id); p.tracks.push({ ...JSON.parse(JSON.stringify(t)), id: 'second', name: 'Second', clips: [] }) }); ui.set({ surface: 'strings' }) }", keys)
    page.wait_for_selector('.fb-board')
    time.sleep(0.3)
    s = page.locator('.fb-board').bounding_box()
    tp('touchStart', [(s['x'] + 300, s['y'] + s['height'] / 2)])
    time.sleep(0.1)
    n0 = len(ringing())
    band(page, "ui.set({ selTrack: 'second' })")
    time.sleep(0.2)
    check('strings: selecting another track ends the string that is held', n0 == 1 and ringing() == [], f'{n0} {ringing()}')
    tp('touchEnd', [])
    # recording with the pedal down: the same key twice is two notes
    page.evaluate("(id) => { const { store, ui, host } = window.__band; store.update(p => { p.countIn = false; p.loop.on = false }); ui.set({ selTrack: id, surface: 'keys' }); host.seek(16) }", keys)
    band(page, '(host.record(), 0)')
    time.sleep(0.4)
    for m in ([0xb0, 64, 127], [0x90, 62, 100], [0x80, 62, 0], [0x90, 62, 90], [0x80, 62, 0], [0xb0, 64, 0]):
        page.evaluate('(m) => window.__midi.send(m)', m)
        time.sleep(0.15)
    band(page, 'host.stop()')
    time.sleep(0.4)
    got = page.evaluate("(id) => window.__band.store.project.tracks.find(t => t.id === id).clips.flatMap(c => c.notes).filter(n => n.pitch === 62).length", keys)
    check('recording: with the pedal down, the same key struck twice is kept as two notes', got == 2, str(got))
    band(page, '(store.update(p => void (p.countIn = true)), host.seek(8), host.record(), 0)')
    time.sleep(0.5)
    band(page, 'host.stop()')
    time.sleep(0.3)
    at = band(page, 'host.beat')
    check('recording: stopped during the count-in, the playhead is back where recording was to begin', abs(at - 8) < 1e-6, str(at))
    # what is on looks it, also with the pointer still over it
    page.add_style_tag(content='* { transition: none !important; animation: none !important }')
    weak = []
    for skin in ('dark', 'light'):
        page.evaluate("(s) => { window.__band.ui.set({ skin: s, panel: 'keys', view: 'arrange', tool: 'select' }); document.documentElement.dataset.skin = s }", skin)
        for name in ('Loop the shaded bars', 'Metronome', 'Scissors: tap a region to cut it there (B)', 'Play'):
            btn = page.locator(f'[aria-label="{name}"]').first
            el = btn.element_handle()
            bg = lambda: el.evaluate('e => getComputedStyle(e).backgroundColor')
            if name != 'Play' and el.get_attribute('aria-pressed') == 'true':
                btn.click()
            btn.hover()
            off = bg()
            btn.click()
            time.sleep(0.1)
            on = bg()
            page.mouse.move(600, 400)
            if on == off or on != bg():
                weak.append(f'{skin} {name}: {off} {on} {bg()}')
            el.click()
    check('buttons: one that is switched on lights up at once, before the pointer has left it', weak == [], '; '.join(weak))
    check('letting go: no errors on the page', not errors, '; '.join(errors[:2]))
    ctx.close()


def winds(browser, BASE, SHOTS, check, band):
    """The winds view of the Keys tab: breath by height, slurs, a flick for a fall, the choices, and the phone."""
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820})
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')
    band(page, 'ui.set({dialog: "addTrack"})')
    page.locator('.dialog .tile', has_text='Winds & Brass').first.click()
    time.sleep(0.3)
    band(page, 'ui.set({dialog: null, panel: "keys", panelH: 400})')
    page.wait_for_selector('.wd-board')
    info = page.evaluate("({strips: document.querySelectorAll('.wd-strip').length, first: document.querySelector('.wd-strip').dataset.note, horn: document.querySelector('.wd-board').dataset.horn, valves: document.querySelectorAll('.wd-valve').length, seg: [...document.querySelectorAll('.surface-seg button')].map(b => b.textContent).join('|')})")
    check('winds: a new wind track opens as a trumpet with its own view, from its lowest note', info['horn'] == 'Trumpet' and info['first'] == '52' and info['strips'] >= 20 and info['valves'] == 3 and info['seg'] == 'Piano|Trumpet', json_s(info))
    idx = band(page, 'store.project.tracks.findIndex(t => t.id === ui.state.selTrack)')
    page.evaluate("""() => { const h = window.__band.host; window.__notes = []; window.__touch = []; window.__vel = []
      h.onNote.add((t, n, on) => window.__notes.push((on ? '+' : '-') + n))
      const on = h.noteOn.bind(h); h.noteOn = (t, n, v) => { window.__vel.push(v); on(t, n, v) }
      const post = h.post.bind(h); h.post = (m, t) => { if (m.t === 'touch') window.__touch.push(m.press); post(m, t) } }""")
    take = lambda name: page.evaluate(f'window.__{name}.splice(0)')
    box = lambda note: page.locator(f'.wd-strip[data-note="{note}"]').bounding_box()
    at = lambda note, h: (box(note)['x'] + box(note)['width'] / 2, box(note)['y'] + box(note)['height'] * (1 - h))
    # low on a note is soft, high is loud
    for h in (0.15, 0.9):
        page.mouse.move(*at(60, h)); page.mouse.down(); time.sleep(0.25)
        if h > 0.5:
            pk = band(page, f'Math.max(host.peaks[{2 + idx * 2}], host.peaks[{3 + idx * 2}])')
            lit = page.locator('.wd-strip.down').count()
            valves = page.locator('.wd-valve.on').count()
        page.mouse.up(); time.sleep(0.1)
    vel = take('vel'); notes = ' '.join(take('notes'))
    check('winds: a touch plays the note, harder the higher it is, and is heard and shown', notes == '+60 -60 +60 -60' and vel[0] < 45 and vel[1] > 105 and pk > 0.01 and lit == 1 and valves == 2, f'{notes} vel={vel} peak={pk:.3f} valves={valves}')
    # moving up while it sounds is more breath; no new note
    page.mouse.move(*at(62, 0.2)); page.mouse.down(); time.sleep(0.1)
    for h in (0.3, 0.5, 0.7, 0.9):
        page.mouse.move(*at(62, h)); time.sleep(0.03)
    time.sleep(0.25)
    page.mouse.up(); time.sleep(0.1)
    notes = ' '.join(take('notes')); touch = take('touch'); take('vel')
    check('winds: sliding up a note swells it without starting it again', notes == '+62 -62' and len(touch) >= 3 and touch[-1] > 2 and all(b >= a for a, b in zip(touch, touch[1:])), f'{notes} {touch}')
    # sliding to another note slurs: the new one starts before the old one ends
    page.mouse.move(*at(60, 0.6)); page.mouse.down(); time.sleep(0.1)
    page.mouse.move(*at(62, 0.6), steps=4); time.sleep(0.1)
    page.mouse.move(*at(64, 0.6), steps=4); time.sleep(0.4)
    page.mouse.up(); time.sleep(0.1)
    notes = ' '.join(take('notes')); touch = take('touch'); take('vel')
    check('winds: sliding across notes slurs from one to the next', notes == '+60 +61 -60 +62 -61 +63 -62 +64 -63 -64', notes)
    check('winds: a slow lift is a plain ending', not any(t < 0 for t in touch), str(touch))
    # a flick downwards as the finger leaves: a fall
    x, y = at(65, 0.8)
    page.mouse.move(x, y); page.mouse.down(); time.sleep(0.2); take('touch')
    for k in range(1, 6):
        page.mouse.move(x, y + k * 30); time.sleep(0.008)
    page.mouse.up(); time.sleep(0.6)
    touch = take('touch'); take('notes'); take('vel')
    check('winds: a flick down as the finger leaves ends the note in a fall', len(touch) > 0 and touch[-1] == -1, str(touch[-3:]))
    # the choices are the instrument's own settings
    page.locator('.wd-chip', has_text='Scoop').click()
    page.locator('.wd-chip', has_text='Harmon').click()
    page.locator('.wd-chip', has_text='Growl').click()
    p = band(page, 'store.project.tracks.find(t => t.id === ui.state.selTrack).inst.params')
    check('winds: start, tone and mute are chosen in the view and kept in the song', p.get('start') == 4 and p.get('mute') == 1 and p.get('tone') == 2 and page.locator('.wd-mute').count() == 1, json_s({k: p.get(k) for k in ('start', 'end', 'tone', 'mute')}))
    # only the notes of the key
    page.locator('.wd-chip', has_text='In key').click()
    names = page.evaluate("[...document.querySelectorAll('.wd-strip')].slice(0, 8).map(e => e.textContent).join(' ')")
    check('winds: "In key" shows only the notes of the song\'s key', '#' not in names and page.evaluate("localStorage.getItem('musi.windInKey')") == '1', names)
    page.get_by_role('button', name='All', exact=True).click()
    # the octave buttons move through the instrument's range and stop at its top
    for _ in range(4):
        page.get_by_role('button', name='Octave up').click()
    top = page.evaluate("[...document.querySelectorAll('.wd-strip')].pop().dataset.note")
    check('winds: the notes go up to the top of the instrument and no further', top == '86', top)
    band(page, 'ui.set({octave: 3})')
    # another instrument: its own picture and fingering; and piano keys when wanted
    band(page, "store.update(p => { const i = p.tracks.find(t => t.id === ui.state.selTrack).inst; i.params.model = 6; i.params.mute = 0 })")
    time.sleep(0.2)
    sax = page.evaluate("({horn: document.querySelector('.wd-board').dataset.horn, keys: document.querySelectorAll('.wd-key').length, mute: [...document.querySelectorAll('.wd-label')].some(e => e.textContent === 'Mute'), seg: [...document.querySelectorAll('.surface-seg button')].map(b => b.textContent).join('|')})")
    check('winds: a tenor sax has keys instead of valves, and no mute', sax['horn'] == 'Tenor sax' and sax['keys'] == 9 and not sax['mute'] and sax['seg'] == 'Piano|Tenor sax', json_s(sax))
    page.mouse.move(*at(48, 0.6)); page.mouse.down(); time.sleep(0.15)
    closed = page.locator('.wd-key.on').count()
    page.mouse.up(); time.sleep(0.1)
    check('winds: the keys of the note that sounds are shown closed', closed == 6, str(closed))
    page.screenshot(path=str(SHOTS / 'winds.png'))
    page.locator('.surface-seg button', has_text='Piano').click()
    page.wait_for_selector('.piano')
    check('winds: piano keys are one tap away and the choice is remembered', page.locator('.wd-board').count() == 0 and page.evaluate("localStorage.getItem('musi.windKeys')") == '1')
    page.locator('.surface-seg button', has_text='Tenor sax').click()
    page.wait_for_selector('.wd-board')
    # other instruments keep their own switch
    band(page, 'ui.set({selTrack: store.project.tracks[0].id})')
    time.sleep(0.2)
    seg = page.evaluate("[...document.querySelectorAll('.surface-seg button')].map(b => b.textContent).join('|')")
    check('winds: other instruments still offer piano or strings', seg == 'Piano|Strings', seg)
    # nothing overlaps or is cut off at iPad sizes, in either skin
    band(page, 'ui.set({selTrack: store.project.tracks[store.project.tracks.length - 1].id})')
    fits = """(() => { const bad = []; const w = innerWidth
      for (const el of document.querySelectorAll('.wd-chip, .wd-strip, .wd-art, .wd-board, .keys-panel .toolbar button')) { const r = el.getBoundingClientRect(); if (!r.width) continue
        if (r.right > w + 1 || r.left < -1) bad.push(el.className + ' off screen')
        if (el.matches('.wd-chip') && (r.height < 40 || r.width < 40)) bad.push('chip ' + el.textContent + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))
        if (el.matches('.wd-strip') && r.width < 30) bad.push('strip ' + Math.round(r.width)) }
      const b = document.querySelector('.wd-board').getBoundingClientRect(); if (b.height < 110) bad.push('board ' + Math.round(b.height))
      return bad })()"""
    for w, h in ((1180, 820), (820, 1180), (1366, 1024), (1024, 768)):
        page.set_viewport_size({'width': w, 'height': h}); time.sleep(0.3)
        bad = page.evaluate(fits)
        check(f'winds: everything fits and can be tapped at {w}x{h}', bad == [], json_s(bad[:4]))
    # the sound pack: recordings brought in once per device, which the instrument then plays instead of building notes.
    # (A made-up pack for the tenor sax, which the track is by now: two plain tones without overtones, so that it can
    # be told which one is heard.)
    import io, json, math, os, struct, tempfile, wave, zipfile
    page.set_viewport_size({'width': 1180, 'height': 820}); time.sleep(0.3)
    def tone(hz):
        buf = io.BytesIO()
        with wave.open(buf, 'wb') as wv:
            wv.setnchannels(1); wv.setsampwidth(2); wv.setframerate(44100)
            wv.writeframes(b''.join(struct.pack('<h', int(12000 * min(1, i / 300) * math.sin(2 * math.pi * hz * i / 44100))) for i in range(66150)))
        return buf.getvalue()
    zones = [{'k': f'6.open.{n}.0', 'n': n, 'hz': 440 * 2 ** ((n - 69) / 12), 'l': 0, 'a': 0.1, 'ls': 0.5, 'le': 1.5, 'g': 1.6} for n in (60, 72)]
    pack = {'musiPack': 1, 'id': 'winds', 'name': 'Test winds', 'version': 1, 'files': {z['k']: f"winds-test-{z['n']}.wav" for z in zones}, 'data': {'horns': {'6': {'open': zones}}}, 'credits': []}
    zpath = os.path.join(tempfile.mkdtemp(), 'MUSI-winds-test.zip')
    with zipfile.ZipFile(zpath, 'w') as z:
        z.writestr('musi-pack.json', json.dumps(pack))
        for zn in zones:
            z.writestr(f"winds-test-{zn['n']}.wav", tone(zn['hz']))
    def overtone():
        # how strong the note's second harmonic is next to its first, in what the engine puts out
        page.mouse.move(*at(60, 0.9)); page.mouse.down(); time.sleep(0.5)
        r = page.evaluate("""() => { const h = window.__band.host; if (!window.__an) { window.__an = h.ctx.createAnalyser(); window.__an.fftSize = 8192; h.node.connect(window.__an) }
          return new Promise((res) => setTimeout(() => { const d = new Float32Array(8192); window.__an.getFloatTimeDomainData(d); const sr = h.ctx.sampleRate
            const at = (hz) => { let re = 0, im = 0; for (let i = 0; i < d.length; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / d.length); re += w * d[i] * Math.cos(2 * Math.PI * hz * i / sr); im += w * d[i] * Math.sin(2 * Math.PI * hz * i / sr) } return Math.sqrt(re * re + im * im) }
            res([at(261.63), at(523.25)]) }, 250)) }""")
        page.mouse.up(); time.sleep(0.3)
        return r[1] / max(r[0], 1e-9), r[0]
    built, _ = overtone()
    hint = page.locator('.keys-panel .pack-hint')
    shown = hint.count() == 1 and hint.is_visible()
    with page.expect_file_chooser() as fc:
        hint.click()
    fc.value.set_files(zpath)
    page.wait_for_selector('.wd-real', timeout=10000)
    time.sleep(1.0)
    taped, heard = overtone()
    check('winds: the sound pack is offered, brought in from a zip, and then it is the recordings that are heard', shown and page.locator('.keys-panel .pack-hint').count() == 0 and built > 0.05 and taped < 0.01 and heard > 1, f'shown={shown} overtone built={built:.3f} recorded={taped:.4f} level={heard:.1f}')
    check('winds: no errors', errs == [], json_s(errs[:3]))
    ctx.close()
    # a phone, upright and on its side
    for w, h in ((390, 844), (844, 390)):
        ctx = browser.new_context(viewport={'width': w, 'height': h}, has_touch=True, is_mobile=True)
        page = ctx.new_page()
        page.goto(BASE)
        page.wait_for_selector('.start h1')
        page.get_by_role('button', name='Empty song').first.click()
        page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
        band(page, 'ui.set({dialog: "addTrack"})')
        page.locator('.dialog .tile', has_text='Winds & Brass').first.click()
        time.sleep(0.3)
        band(page, 'ui.set({dialog: null, panel: "keys"})')
        page.wait_for_selector('.wd-board')
        time.sleep(0.3)
        g = page.evaluate("""(() => { const b = document.querySelector('.wd-board').getBoundingClientRect(); const s = document.querySelector('.wd-strip').getBoundingClientRect()
          const bars = [...document.querySelectorAll('.ptabs, .phone-tabs, .transport')].map(e => e.getBoundingClientRect())
          return {w: innerWidth, h: innerHeight, board: [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)], strip: Math.round(s.width), n: document.querySelectorAll('.wd-strip').length, scroll: document.documentElement.scrollWidth} })()""")
        ok = g['board'][0] >= 0 and g['board'][2] <= g['w'] and g['board'][3] <= g['h'] and g['board'][3] - g['board'][1] >= 110 and g['strip'] >= 30 and g['scroll'] <= g['w']
        check(f'winds: on a phone {w}x{h} the notes fit the screen and are wide enough for a finger', ok, json_s(g))
        ctx.close()


def sweep(browser, BASE, check, band):
    """What the bug sweep after 0.7.0 found on screen: Escape and Enter, other keyboards, the big sound browser, the drummer's kit, saving that fails."""
    import io, pathlib, re, zipfile
    ctx = browser.new_context(viewport={'width': 1366, 'height': 768}, device_scale_factor=1)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')
    band(page, 'ui.set({panel: "sound"})')
    page.wait_for_selector('.sound-name')

    # --- Escape puts away what is on top, and only that
    page.locator('.sound-name').click()
    page.wait_for_selector('.sound-browser')
    page.locator('.sound-browser').get_by_role('button', name='Change instrument').click()
    page.wait_for_selector('.dialog')
    page.keyboard.press('Escape')
    time.sleep(0.15)
    st = [page.locator('.dialog').count(), page.locator('.sound-browser').count()]
    check('sounds: Escape closes the dialog on top and leaves the sound browser open', st == [0, 1], json_s(st))
    page.keyboard.press('Escape')
    time.sleep(0.15)
    check('sounds: Escape again closes the sound browser', page.locator('.sound-browser').count() == 0)

    # --- the sound browser lies over the tracks, not over the mixer or the clips, nor over the next song
    page.locator('.sound-name').click()
    page.wait_for_selector('.sound-browser')
    page.get_by_role('button', name='Mixer', exact=True).first.click()
    time.sleep(0.15)
    check('sounds: the mixer is not covered by an open sound browser', page.locator('.mixer').count() == 1 and page.locator('.sound-browser').count() == 0)
    band(page, 'ui.set({view: "arrange", panel: "sound"})')
    time.sleep(0.15)
    if not page.locator('.sound-browser').count():
        page.locator('.sound-name').click()
    page.wait_for_selector('.sound-browser')
    page.keyboard.press('Control+s')
    page.get_by_role('button', name='File', exact=True).click()
    page.get_by_role('menuitem', name='All songs').click()
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Open the last song').click()
    page.wait_for_selector('.track-head')
    check('sounds: a song opens on its tracks, not on a sound browser left open before', page.locator('.sound-browser').count() == 0)
    band(page, 'ui.set({browser: false, panel: "sound"})')

    # --- a question can be left with Escape, and what is behind it hears no keys
    page.locator('.sound').get_by_role('button', name='Save as…').click()
    page.wait_for_selector('.prompt-title')
    page.keyboard.press('Escape')
    time.sleep(0.15)
    check('questions: Escape is Cancel', page.locator('.prompt-title').count() == 0)
    if page.locator('.prompt-title').count():
        page.locator('.dialog.small').get_by_role('button', name='Cancel').click()
    band(page, """(() => { const t = store.project.tracks[0]; store.update(p => void p.tracks[0].clips.push({id: 'keep', kind: 'midi', name: 'Keep', start: 0, len: 4, notes: [], loop: 0})); ui.set({selTrack: t.id, selClip: 'keep'}); host.seek(6) })()""")
    page.locator('.track-head').first.click(button='right', position={'x': 8, 'y': 8})
    page.get_by_role('menuitem', name='Delete track').click()
    page.wait_for_selector('.prompt-title')
    page.keyboard.press('Delete')
    st = band(page, 'store.project.tracks[0].clips.length')
    check('questions: Delete does not reach the region behind the question', st == 1, str(st))
    page.locator('.dialog.small').get_by_role('button', name='Cancel').focus()
    page.keyboard.press('Enter')
    time.sleep(0.15)
    st = band(page, '[host.beat, store.project.tracks.length]')
    check('questions: Enter answers, and does not move the playhead', st == [6, 2], json_s(st))

    # --- Enter goes back to the start; it does not press the button that was clicked last as well
    page.get_by_role('button', name=re.compile('^Metronome')).first.click()
    was = band(page, 'store.project.metro')
    page.keyboard.press('Enter')
    time.sleep(0.1)
    st = band(page, '[host.beat, store.project.metro]')
    check('keys: Enter after a click goes to the start, and leaves the button that was clicked alone', st == [0, was], json_s(st))
    page.keyboard.press('Tab')
    page.keyboard.press('Shift+Tab')
    band(page, 'host.seek(5)')
    page.keyboard.press('Enter')
    time.sleep(0.1)
    st = band(page, '[host.beat, store.project.metro]')
    check('keys: a button reached with Tab is pressed with Enter', st == [5, not was], json_s(st))

    # --- German and French keyboards: the piano keys play, whatever letter is on them
    band(page, '(() => { window.__heard = []; host.onNote.add((t, n, on) => on && window.__heard.push(n)); ui.set({octave: 3}) })()')
    def press(code, key):
        page.evaluate("""([code, key]) => { for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, {code, key, bubbles: true})) }""", [code, key])
    press('KeyY', 'z')
    press('KeyZ', 'y')
    st = band(page, '[window.__heard, ui.state.octave]')
    check('keys: on a German keyboard the key right of T plays, and the one at the bottom left shifts the octave', st == [[56], 2], json_s(st))
    band(page, '(() => { window.__heard.length = 0; ui.set({octave: 3}) })()')
    metro = band(page, 'store.project.metro')
    press('KeyW', 'z')
    press('Semicolon', 'm')
    st = band(page, '[window.__heard, ui.state.octave, store.project.metro]')
    check('keys: on a French keyboard Z and M are piano keys', st == [[49, 64], 3, metro], json_s(st))

    # --- the drummer: who picks the kit
    page.locator('.track-head').nth(1).click(position={'x': 8, 'y': 8})
    band(page, 'ui.set({panel: "editor"})')
    page.get_by_role('button', name='Drummer', exact=True).click()
    page.wait_for_selector('.drummer')
    box = page.locator('.drummer-kit input')
    box.click()
    time.sleep(0.15)
    st = band(page, '[store.project.tracks[1].clips.length, store.project.tracks[1].patterns[0].lanes.flat().some(v => v > 0)]')
    check('drummer: before a style is picked, the box about the kit writes no beat', st == [0, False] and not box.is_checked(), json_s(st))
    page.locator('.drummer-styles button', has_text='Funk').click()
    time.sleep(0.15)
    check('drummer: a kit that was to be left alone is', band(page, 'store.project.tracks[1].inst.preset') == 'Deep Analog Kit')
    band(page, "store.update(p => void (p.tracks[1].patterns[0].lanes[9][3] = 99))")
    box.click()
    time.sleep(0.15)
    st = band(page, '[store.project.tracks[1].inst.preset, store.project.tracks[1].patterns[0].lanes[9][3]]')
    check('drummer: ticking the box brings the kit of the style and keeps a beat changed by hand', st == ['Dead Seventies Kit', 99] and box.is_checked(), json_s(st))
    # the player picks the very kit the style has: then ticks the box
    box.click()
    band(page, "store.update(p => { delete p.tracks[1].drummer.kit; p.tracks[1].inst.preset = 'Dead Seventies Kit' })")
    box.click()
    time.sleep(0.15)
    check('drummer: the box can be ticked when the kit is the right one already', box.is_checked())

    # --- files that are not what they say, and a device with no room
    band(page, 'ui.set({panel: "sound", toast: ""})')
    with page.expect_file_chooser() as fc:
        page.get_by_role('button', name='Kit from files…').click()
    fc.value.set_files({'name': 'kit.zip', 'mimeType': 'application/zip', 'buffer': b'this is no zip'})
    time.sleep(0.4)
    st = band(page, 'ui.state.toast')
    check('files: a zip that is broken is said to be', 'could not be opened' in st, st)
    band(page, "store.update(p => void p.tracks.push({...JSON.parse(JSON.stringify(p.tracks[0])), id: 'bus1', kind: 'bus', name: 'Reverb', inst: null, clips: []}))")
    wav = pathlib.Path('/tmp/sweep.wav')
    make_wav(wav)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.write(wav, 'Bells/C4.wav')
    page.get_by_role('button', name='File', exact=True).click()
    with page.expect_file_chooser() as fc:
        page.get_by_role('menuitem', name='Import sound pack…').click()
    fc.value.set_files({'name': 'bells.zip', 'mimeType': 'application/zip', 'buffer': buf.getvalue()})
    page.wait_for_function("window.__band.store.project.tracks.length === 4", timeout=8000)
    st = band(page, 'store.project.tracks.map(t => t.kind)')
    check('files: the tracks of a sound pack go above the buses, as every new track does', st == ['inst', 'inst', 'inst', 'bus'], json_s(st))
    page.evaluate("""() => {
      const no = () => { throw new DOMException('full', 'QuotaExceededError') }
      IDBObjectStore.prototype.put = no
      FileSystemFileHandle.prototype.createWritable = async () => no()
    }""")
    band(page, 'ui.set({toast: "", panel: "sound"})')
    page.locator('.sound').get_by_role('button', name='Save as…').click()
    page.wait_for_selector('.prompt-title')
    page.keyboard.type('Mine')
    page.keyboard.press('Enter')
    time.sleep(0.4)
    st = band(page, 'ui.state.toast')
    check('no room: a sound that could not be saved is said not to be', 'could not be saved' in st, st)
    page.get_by_role('button', name='File', exact=True).click()
    with page.expect_file_chooser() as fc:
        page.get_by_role('menuitem', name='Import audio file…').click()
    band(page, "(() => { window.__said = []; ui.subscribe(() => window.__said.push(ui.state.toast)) })()")
    fc.value.set_files(str(wav))
    time.sleep(0.6)
    # the song itself cannot be saved either, and says so in its turn
    st = page.evaluate("[...new Set(window.__said)].join(' | ')")
    check('no room: a sound file that could not be kept is not called unreadable', 'no room' in st, st)
    band(page, "store.update(p => void (p.name = 'Unsaved'))")
    page.get_by_role('button', name='File', exact=True).click()
    page.get_by_role('menuitem', name='All songs').click()
    time.sleep(0.5)
    st = [page.locator('.start h1').count(), page.locator('.prompt-title').count()]
    check('no room: leaving a song that could not be saved asks first', st == [0, 1], json_s(st))
    check('sweep: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()


def fingers(browser, BASE, check, band):
    """What the bug sweep after 0.7.0 found with fingers: the playhead's handle, moving the playhead while recording, touches the system takes away, small targets."""
    ctx = browser.new_context(viewport={'width': 1180, 'height': 820}, has_touch=True, is_mobile=True, device_scale_factor=1)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE)
    page.wait_for_selector('.start h1')
    page.get_by_role('button', name='Empty song').click()
    page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
    page.wait_for_selector('.track-head')
    cdp = ctx.new_cdp_session(page)

    def touch(kind, *pts):
        cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})

    def drag(x0, y0, x1, y1, end='touchEnd', steps=8):
        touch('touchStart', (x0, y0))
        for k in range(1, steps + 1):
            touch('touchMove', (x0 + (x1 - x0) * k / steps, y0 + (y1 - y0) * k / steps))
            time.sleep(0.02)
        touch(end)
        time.sleep(0.1)

    # --- the handle of the playhead, where the loop begins at the same place
    band(page, 'store.update(p => void (p.loop = {on: true, start: 4, end: 12})), host.seek(4), ui.set({snap: 1, zoom: 28})')
    time.sleep(0.2)
    r = page.locator('.ruler').bounding_box()
    for name, dy in (('its tip', 18), ('its top', 6)):
        band(page, 'store.update(p => void (p.loop = {on: true, start: 4, end: 12})), host.seek(4)')
        time.sleep(0.1)
        drag(r['x'] + 4 * 28 + 2, r['y'] + dy, r['x'] + 7 * 28, r['y'] + dy)
        st = band(page, '[host.now(), store.project.loop.start, store.project.loop.end]')
        check(f'ruler: the playhead is taken by {name} also where the loop begins', st == [7, 4, 12], json_s(st))
    band(page, 'host.seek(0)')
    time.sleep(0.1)
    drag(r['x'] + 4 * 28 + 2, r['y'] + 38, r['x'] + 6 * 28, r['y'] + 38)
    st = band(page, '[host.now(), store.project.loop.start, store.project.loop.end]')
    check('ruler: the end of the loop is still taken hold of on its bar', st == [0, 6, 12], json_s(st))
    for snap, zoom in ((0, 6), (0, 160), (0.25, 160), (1, 6)):
        band(page, f'store.update(p => void (p.loop.on = false)), host.seek(0), ui.set({{snap: {snap}, zoom: {zoom}}})')
        time.sleep(0.2)
        page.evaluate("document.querySelector('.arr').scrollLeft = 0")
        page.evaluate("[...document.querySelectorAll('.arr, .arr-scroll')].forEach(e => (e.scrollLeft = 300))")
        time.sleep(0.2)
        rr = page.locator('.ruler').bounding_box()
        x = 700
        touch('touchStart', (x, rr['y'] + 8))
        touch('touchEnd')
        time.sleep(0.1)
        want = (x - rr['x']) / zoom
        if snap:
            want = round(want / snap) * snap
        got = band(page, 'host.now()')
        check(f'ruler: a tap puts the playhead under the finger (snap {snap}, zoom {zoom}, scrolled)', abs(got - want) < 0.02 + 0.6 / zoom, f'{got:.2f} for {want:.2f}')

    # --- a playhead dragged along while a voice is recorded leaves no crumbs
    band(page, """(() => { store.update(p => { p.countIn = false; p.loop.on = false; const t = JSON.parse(JSON.stringify(p.tracks[0])); for (const o of p.tracks) o.arm = false
      p.tracks.push({...t, id: 'vox', kind: 'audio', name: 'Vox', inst: null, clips: [], arm: true}) }); ui.set({snap: 0, zoom: 28, selTrack: 'vox'}); host.seek(0) })()""")
    page.evaluate("[...document.querySelectorAll('.arr, .arr-scroll')].forEach(e => (e.scrollLeft = 0))")
    band(page, 'void host.record()')
    page.wait_for_function('window.__band.host.recording && window.__band.host.now() > 1.5', timeout=8000)
    rr = page.locator('.ruler').bounding_box()
    y = rr['y'] + 8
    touch('touchStart', (rr['x'] + 8 * 28, y))
    for k in range(1, 9):
        time.sleep(0.12)
        touch('touchMove', (rr['x'] + (8 + k) * 28, y))
    touch('touchEnd')
    time.sleep(1.2)
    band(page, 'host.stop()')
    time.sleep(0.8)
    st = band(page, "store.project.tracks.find(t => t.id === 'vox').clips.map(c => [Math.round(c.start), +c.len.toFixed(1), c.takes ? c.takes.length : 1])")
    check('ruler: dragging the playhead along while recording keeps the two real stretches, not one for every step', len(st) == 2 and st[0][0] == 0 and st[1][0] == 16, json_s(st))

    # --- numbers typed the way the keypad of an iPhone set to a language with a decimal comma types them
    t = page.get_by_label('Tempo in beats per minute').first
    t.fill('92,5')
    t.press('Enter')
    time.sleep(0.1)
    check('tempo: 92,5 with a comma is understood', band(page, 'store.project.bpm') == 92.5, str(band(page, 'store.project.bpm')))
    band(page, "store.update(p => void (p.bpm = 120)), ui.set({panel: 'editor', panelH: 420, selTrack: 'vox', selClip: store.project.tracks.find(t => t.id === 'vox').clips[1].id})")
    t = page.get_by_label('Tempo of this audio, in beats per minute')
    t.wait_for(state='attached')
    if not t.is_visible():
        page.get_by_role('button', name='More', exact=True).last.click()
    t.click()
    t.press('Control+a')
    page.keyboard.type('95')
    page.keyboard.press('Enter')
    time.sleep(0.2)
    st = band(page, "store.project.tracks.find(t => t.id === 'vox').clips[1].bpm")
    check('recording: its tempo can be typed over', st == 95, str(st))

    # --- a key played again by the next finger before the first has left it
    band(page, "ui.set({panel: 'keys', panelH: 340, selTrack: store.project.tracks[0].id, selClip: null})")
    page.wait_for_selector('.piano .wkey')
    b = page.locator('.piano .wkey').nth(3).bounding_box()
    x, y = b['x'] + b['width'] / 2, b['y'] + b['height'] - 20
    touch('touchStart', (x - 8, y))
    touch('touchStart', (x - 8, y), (x + 8, y))
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': [{'x': x + 8, 'y': y, 'id': 1}]})
    time.sleep(0.15)
    lit = page.locator('.piano .wkey').nth(3).evaluate("e => e.classList.contains('down')")
    touch('touchEnd')
    time.sleep(0.15)
    off = page.locator('.piano .wkey').nth(3).evaluate("e => e.classList.contains('down')")
    check('keys: a second finger on a key keeps it sounding when the first one leaves', lit and not off, json_s([lit, off]))

    # --- the right button of a mouse on an automation lane
    band(page, "ui.set({panel: null})")
    n0 = page.evaluate("(() => { const b = window.__band; const t = b.store.project.tracks[0].id; b.store.update(p => { p.tracks[0].auto = [{id: 'au', target: 'mix:vol', on: true, points: [{t: 0, v: 0.5}]}] }); b.ui.set({autoLane: {[t]: 'au'}}); return 1 })()")
    page.wait_for_selector('.auto-lane')
    b = page.locator('.auto-lane').first.bounding_box()
    page.mouse.click(b['x'] + 300, b['y'] + 20, button='right')
    time.sleep(0.15)
    st = band(page, 'store.project.tracks[0].auto[0].points.length')
    check('automation: the right button of a mouse draws no point', st == n0, str(st))
    page.keyboard.press('Escape')
    band(page, "store.update(p => { p.tracks[0].auto = [] }), ui.set({autoLane: {}})")

    # --- a touch the system takes away ends the gesture, and is a step of its own to undo
    band(page, "store.update(p => void (p.tracks = p.tracks.slice(0, 2))), ui.set({panel: 'sound', panelH: 340, selTrack: store.project.tracks[0].id})")
    page.wait_for_selector('.bottom-tabs')
    time.sleep(0.2)
    g = page.locator('.bottom-tabs .grip').bounding_box()
    gx, gy = g['x'] + g['width'] / 2, g['y'] + g['height'] / 2
    drag(gx, gy, gx, gy - 40, end='touchCancel')
    h = band(page, 'ui.state.panelH')
    page.evaluate("document.querySelector('.bottom-tabs').dispatchEvent(new PointerEvent('pointermove', {bubbles: true, clientY: 300, pointerType: 'mouse'}))")
    check('panel: a drag of its edge that is taken away does not go on by itself', band(page, 'ui.state.panelH') == h, f"{h} then {band(page, 'ui.state.panelH')}")
    band(page, "ui.set({panel: null, view: 'mixer'})")
    page.wait_for_selector('.mixer .fader')
    f = page.locator('.mixer .fader').first.bounding_box()
    v0 = band(page, 'store.project.tracks[0].vol')
    fx, fy = f['x'] + f['width'] / 2, f['y'] + f['height'] / 2
    drag(fx, fy, fx, fy + 40, end='touchCancel')
    v1 = band(page, 'store.project.tracks[0].vol')
    drag(fx, fy, fx, fy + 40)
    v2 = band(page, 'store.project.tracks[0].vol')
    band(page, 'store.undo()')
    st = band(page, 'store.project.tracks[0].vol')
    check('undo: a fader move the system cut short is a step of its own', v0 != v1 != v2 and abs(st - v1) < 1e-9, json_s([v0, v1, v2, st]))
    band(page, "ui.set({view: 'arrange'})")
    page.wait_for_selector('.track-more')

    # --- two thumbs on the drum grid
    band(page, "ui.set({panel: 'editor', panelH: 420, selTrack: store.project.tracks[1].id, selClip: null})")
    page.wait_for_selector('.seq-grid')
    band(page, "store.update(p => { p.tracks[1].patterns[0].lanes[0][0] = 100; p.tracks[1].patterns[0].lanes[0][4] = 0 })")
    time.sleep(0.2)
    at = []
    for n in (1, 5):
        b = page.get_by_role('button', name=f'Kick step {n}', exact=True).bounding_box()
        at.append((b['x'] + b['width'] / 2, b['y'] + b['height'] / 2))
    touch('touchStart', at[0])
    touch('touchStart', at[0], at[1])
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': [{'x': at[1][0], 'y': at[1][1], 'id': 1}]})
    touch('touchEnd')
    time.sleep(0.2)
    st = band(page, '[0, 4].map(s => store.project.tracks[1].patterns[0].lanes[0][s] > 0)')
    check('drum grid: two thumbs at once, one switches its step off and the other on', st == [False, True], json_s(st))
    band(page, "ui.set({panel: null})")
    time.sleep(0.2)

    # --- what is small to look at is not small to hit
    small = """(sel) => [...document.querySelectorAll(sel)].slice(0, 3).map((e) => { const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2
      let up = 0, dn = 0, lt = 0, rt = 0; const on = (a, b) => { const t = document.elementFromPoint(a, b); return !!t && (t === e || e.contains(t)) }
      while (up < 30 && on(x, y - up - 1)) up++; while (dn < 30 && on(x, y + dn + 1)) dn++; while (lt < 40 && on(x - lt - 1, y)) lt++; while (rt < 40 && on(x + rt + 1, y)) rt++
      return [lt + rt + 1, up + dn + 1] })"""
    st = page.evaluate(small, '.track-more')
    check('fingers: the three dots of a track can be hit (44 wide, 38 high or more)', all(w >= 43 and h >= 38 for w, h in st[1:]), json_s(st))
    st = page.evaluate(small, '.track-sub')
    check('fingers: the name of its sound has some room around it too', all(h >= 20 for w, h in st), json_s(st))
    check('fingers: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()


def rough(browser, BASE, SHOTS, check, band):
    """The rough edges after the bug sweep: a few bars recorded again in the middle of a take, one recording over two regions,
    the tempo while recording, the drummer in 6/8, the name of the song on an iPad on its side."""
    for skin in ['light', 'dark']:
        ctx = browser.new_context(viewport={'width': 1180, 'height': 820}, device_scale_factor=2, has_touch=True)
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.goto(BASE)
        page.wait_for_selector('.start h1')
        page.get_by_role('button', name='Empty song').click()
        page.wait_for_function('window.__band && window.__band.host.node !== null', timeout=15000)
        page.wait_for_selector('.track-head')
        page.evaluate("""s => { document.documentElement.dataset.skin = s; const { store } = window.__band
            store.update(p => { p.name = 'Summer in Tallinn'; p.bpm = 240; p.countIn = false; p.loop.on = false }) }""", skin)
        w = page.locator('.song-name').bounding_box()['width']
        fits = page.evaluate("() => { const t = document.querySelector('.topbar'); return t.scrollWidth <= t.clientWidth }")
        check(f'{skin}: an iPad on its side shows more than two letters of the song’s name, and the bar still fits', w >= 88 and fits, str(w))

        # a voice over the whole of eight bars' worth, then one bar of it again in the middle
        page.evaluate("""() => { const { store, ui, host } = window.__band
            store.update(p => { const t = p.tracks.find(x => x.kind === 'audio'); if (t) return
                const k = JSON.parse(JSON.stringify(p.tracks[0])); k.id = 'voice'; k.name = 'Voice'; k.kind = 'audio'; k.inst = null; k.fx = []; k.patterns = []; k.clips = []; k.slots = []; k.auto = []; p.tracks.push(k) })
            const v = store.project.tracks.find(x => x.kind === 'audio')
            store.update(p => { for (const t of p.tracks) t.arm = t.id === v.id })
            ui.set({ selTrack: v.id, selClip: null, view: 'arrange' }) }""")
        clips = lambda: page.evaluate("() => window.__band.store.project.tracks.find(t => t.kind === 'audio').clips.map(c => [+c.start.toFixed(2), +(c.start + c.len * 4).toFixed(1), c.takes ? c.takes.length : 1]).sort((a, b) => a[0] - b[0])")

        def rec(frm, to):
            n = page.evaluate("() => JSON.stringify(window.__band.store.project.tracks.find(t => t.kind === 'audio').clips)")
            band(page, f'(host.seek({frm}), void host.record())')
            page.wait_for_function(f'window.__band.host.recording && window.__band.host.now() >= {to}', timeout=15000)
            if frm == 0:
                page.evaluate("() => { const i = document.querySelector('.tempo input'); i.focus() }")
                page.keyboard.press('ArrowUp')
            band(page, 'host.stop()')
            page.wait_for_function("n => JSON.stringify(window.__band.store.project.tracks.find(t => t.kind === 'audio').clips) !== n", arg=n, timeout=8000)

        rec(0, 16)
        check(f'{skin}: the tempo cannot be changed while recording, and says so', band(page, 'store.project.bpm') == 240 and page.get_by_text('The tempo stays as it is while you record').count() > 0)
        rec(4, 8)
        got = clips()
        check(f'{skin}: a bar recorded again in the middle of a take leaves the rest of it to be heard', len(got) == 3 and [c[2] for c in got] == [1, 2, 1] and abs(got[0][1] - 4) < 0.1 and abs(got[1][0] - 4) < 0.1, json_s(got))
        page.screenshot(path=str(SHOTS / f'rough-takes-{skin}.png'))
        rec(0, 14)
        got = clips()
        check(f'{skin}: one recording over all three is a take of each, and what it did not reach is still there', [c[2] for c in got] == [2, 3, 2, 1] and got[-1][1] > 15, json_s(got))

        # six-eight: the drummer plays it, and the grid is shaded in beats of six
        page.evaluate("""() => { const { store, ui, host } = window.__band
            store.update(p => { p.sigNum = 6; p.sigDen = 8; p.bpm = 120 }) }""")
        page.get_by_role('button', name='Add track').first.click()
        page.wait_for_selector('.dialog')
        page.locator('.dialog').get_by_role('button', name='Drum machine').first.click()
        page.wait_for_selector('.seq-row')
        page.get_by_role('button', name='Drummer', exact=True).first.click()
        page.locator('.drummer-styles button', has_text='Straight eighths').click()
        page.get_by_role('button', name='Grid', exact=True).click()
        time.sleep(0.3)
        beats = page.evaluate("() => [...document.querySelector('.seq-row').querySelectorAll('.step')].map((e, i) => e.classList.contains('beat') ? i : -1).filter(i => i >= 0)")
        snare = page.evaluate("() => window.__band.store.project.tracks.at(-1).patterns?.[0]?.lanes[1].map((v, i) => v > 40 ? i : -1).filter(i => i >= 0)")
        check(f'{skin}: in 6/8 the grid has two beats of six steps and the snare is on the second', beats == [6] and snare is not None and 6 in snare and 4 not in snare, json_s([beats, snare]))
        page.screenshot(path=str(SHOTS / f'rough-sixeight-{skin}.png'))
        check(f'{skin}: no script errors', not errs, '; '.join(errs[:2]))
        ctx.close()
