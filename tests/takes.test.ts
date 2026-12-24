import { describe, expect, it } from 'vitest'
import { audioClip, newProject, newTrack } from '../src/core/factory'
import { splitClip } from '../src/core/ops'
import { pickTake, setTake, splitTakes } from '../src/core/takes'
import { Engine, projectMessages, type FromEngine } from '../src/engine/engine'

describe('takes from a loop recording', () => {
  it('a recording that went round the loop is cut into one take for each pass', () => {
    // 120 bpm, loop over bars 2 and 3 (beats 4..12 = 4 s), recording begun at beat 4, stopped after 10.5 s
    const takes = splitTakes(10.5, 0.02, 4, { start: 4, end: 12 }, 120)
    expect(takes.map((t) => t.start)).toEqual([4, 4, 4])
    expect(takes.map((t) => +t.offset.toFixed(3))).toEqual([0.02, 4.02, 8.02])
    expect(takes.map((t) => +t.len.toFixed(3))).toEqual([4, 4, 2.48])
    // the last pass was cut short by Stop, but ran more than half the loop: it is the one to hear
    expect(pickTake(takes, 4)).toBe(2)
    expect(pickTake(splitTakes(9.2, 0.02, 4, { start: 4, end: 12 }, 120), 4)).toBe(1)
  })

  it('a recording begun inside the loop has a shorter first take that starts where it began', () => {
    const takes = splitTakes(7, 0, 8, { start: 4, end: 12 }, 120)
    expect(takes).toEqual([
      { start: 8, offset: 0, len: 2 },
      { start: 4, offset: 2, len: 4 },
      { start: 4, offset: 6, len: 1 },
    ])
    expect(pickTake(takes, 4)).toBe(1)
  })

  it('no takes when the recording never came round, or began after the loop', () => {
    expect(splitTakes(3.9, 0.02, 4, { start: 4, end: 12 }, 120)).toEqual([])
    expect(splitTakes(4.1, 0.02, 4, { start: 4, end: 12 }, 120)).toEqual([]) // stopped a moment late
    expect(splitTakes(20, 0.02, 12, { start: 4, end: 12 }, 120)).toEqual([])
  })

  it('switching takes moves the region to that pass and keeps a shift made by hand', () => {
    const takes = splitTakes(7, 0, 8, { start: 4, end: 12 }, 120)
    const c = audioClip(8, 'a', 7, 'Take')
    c.takes = takes
    setTake(c, 1)
    expect([c.start, c.offset, c.len, c.take]).toEqual([4, 2, 4, 1])
    c.start = 20 // dragged four bars later
    setTake(c, 0)
    expect([c.start, c.offset, c.len, c.take]).toEqual([24, 0, 2, 0])
    setTake(c, 9) // no such take
    expect(c.take).toBe(0)
  })

  it('a split region is two plain regions: neither half can jump to another take', () => {
    const p = newProject()
    const t = newTrack('audio', 'Voice', 0)
    const c = audioClip(4, 'a', 4, 'Take')
    c.takes = splitTakes(10.5, 0, 4, { start: 4, end: 12 }, 120)
    c.take = 0
    t.clips = [c]
    p.tracks = [t]
    p.bpm = 120
    const rid = splitClip(p, c.id, 6)
    const right = t.clips.find((x) => x.id === rid)
    expect(t.clips.length).toBe(2)
    expect(t.clips[0].kind === 'audio' && t.clips[0].takes).toBeUndefined()
    expect(right && right.kind === 'audio' && right.takes).toBeUndefined()
  })
})

describe('recording audio while the loop runs', () => {
  it('the loop keeps going and the recording runs on without a gap', () => {
    const sr = 48000
    const p = newProject()
    p.bpm = 120
    p.loop = { on: true, start: 0, end: 4 } // 2 s = 96000 frames
    const t = newTrack('audio', 'Voice', 0)
    t.arm = true
    t.input = 1 // the left input alone
    p.tracks = [t]
    const msgs: FromEngine[] = []
    const engine = new Engine(sr, (m) => msgs.push(m))
    for (const m of projectMessages(p)) engine.handle(m)
    engine.handle({ t: 'play', beat: 0, rec: true })
    const L = new Float32Array(128)
    const R = new Float32Array(128)
    const inp = new Float32Array(128)
    let n = 0
    const frames = sr * 5 // two and a half passes
    while (n < frames) {
      for (let i = 0; i < 128; i++) inp[i] = ((n + i) % 100000) / 100000 // a ramp that names each frame
      engine.process(L, R, inp, inp, 128)
      n += 128
    }
    engine.handle({ t: 'stop' })
    const rec = msgs.filter((m): m is Extract<FromEngine, { t: 'recAudio' }> => m.t === 'recAudio')
    let got = 0
    let bad = 0
    for (const m of rec) {
      for (let i = 0; i < m.n; i++) {
        if (Math.abs(m.ch[0][i] - ((got + i) % 100000) / 100000) > 1e-6) bad++
      }
      got += m.n
    }
    expect(rec[0].beat).toBe(0)
    expect(got).toBe(n)
    expect(bad).toBe(0)
    // and the transport did wrap: the last reported position is inside the loop
    const ticks = msgs.filter((m): m is Extract<FromEngine, { t: 'tick' }> => m.t === 'tick')
    expect(Math.max(...ticks.map((x) => x.beat))).toBeLessThan(4.01)
    expect(ticks[ticks.length - 1].beat).toBeGreaterThan(1.5)
    expect(ticks[ticks.length - 1].beat).toBeLessThan(2.5)
    expect(msgs.some((m) => m.t === 'recEnd')).toBe(true)
  })

  it('a recording begun in the middle of the loop does not pause when the loop jumps back before that point', () => {
    const sr = 48000
    const p = newProject()
    p.bpm = 120
    p.loop = { on: true, start: 0, end: 4 }
    const t = newTrack('audio', 'Voice', 0)
    t.arm = true
    p.tracks = [t]
    const msgs: FromEngine[] = []
    const engine = new Engine(sr, (m) => msgs.push(m))
    for (const m of projectMessages(p)) engine.handle(m)
    engine.handle({ t: 'play', beat: 2, rec: true })
    const L = new Float32Array(128)
    const inp = new Float32Array(128).fill(0.25)
    let n = 0
    while (n < sr * 3) {
      engine.process(L, new Float32Array(128), inp, inp, 128)
      n += 128
    }
    engine.handle({ t: 'stop' })
    const rec = msgs.filter((m): m is Extract<FromEngine, { t: 'recAudio' }> => m.t === 'recAudio')
    expect(rec.reduce((a, m) => a + m.n, 0)).toBe(n)
    // the mono mix of two inputs that carry the same signal is that signal, not twice it
    expect(rec[0].ch[0][100]).toBeCloseTo(0.25, 6)
  })
})
