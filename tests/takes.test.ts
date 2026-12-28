import { describe, expect, it } from 'vitest'
import { audioClip, midiClip, newProject, newTrack, note } from '../src/core/factory'
import { splitClip } from '../src/core/ops'
import { landAudio, landNotes, pickTake, setNoteTake, setTake, splitTakes } from '../src/core/takes'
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

describe('recording over something that is there', () => {
  const song = () => {
    const p = newProject()
    p.bpm = 120
    const t = newTrack('audio', 'Voice', 0)
    p.tracks = [t]
    return { p, t }
  }
  // 120 bpm: two beats a second
  const rec = (start: number, seconds: number, file: string) => {
    const c = audioClip(start, file, seconds, 'Take')
    c.offset = 0.02
    return c
  }

  it('as takes: the second recording of a stretch joins the first as a take, and is the one that plays', () => {
    const { p, t } = song()
    const a = rec(4, 4, 'one')
    expect(landAudio(p, t, a, 'takes')).toEqual({ id: a.id, takes: 1 })
    a.gain = 2
    // let go a little late, and begun a little late: still the same stretch
    const b = rec(4.5, 4.4, 'two')
    const r = landAudio(p, t, b, 'takes')
    expect(r).toEqual({ id: a.id, takes: 2 })
    expect(t.clips.length).toBe(1)
    expect([a.audioId, a.start, a.len, a.take, a.gain]).toEqual(['two', 4.5, 4.4, 1, 1])
    // the first is a tap away, with its own file, place and level
    setTake(a, 0)
    expect([a.audioId, a.start, a.len, a.offset, a.gain]).toEqual(['one', 4, 4, 0.02, 2])
    // a third one, and a region dragged elsewhere keeps its takes together
    landAudio(p, t, rec(4, 4, 'three'), 'takes')
    expect(a.takes!.map((k) => k.audioId)).toEqual(['one', 'two', 'three'])
    expect(a.audioId).toBe('three')
  })

  it('as takes: a recording somewhere else on the track, or one that only brushes a region, stands on its own', () => {
    const { p, t } = song()
    landAudio(p, t, rec(0, 4, 'one'), 'takes')
    const far = rec(16, 4, 'two')
    expect(landAudio(p, t, far, 'takes').takes).toBe(1)
    // begins in the last half second of an eight-beat region and runs on for four seconds
    const next = rec(7, 4, 'three')
    expect(landAudio(p, t, next, 'takes')).toEqual({ id: next.id, takes: 1 })
    expect(t.clips.length).toBe(3)
  })

  it('as takes: the passes of a loop recording all join the region they were played over', () => {
    const { p, t } = song()
    const a = rec(4, 4, 'one')
    landAudio(p, t, a, 'takes')
    const b = rec(4, 10.5, 'two')
    b.takes = splitTakes(10.5, 0.02, 4, { start: 4, end: 12 }, 120)
    setTake(b, pickTake(b.takes, 4))
    expect(landAudio(p, t, b, 'takes').takes).toBe(4)
    expect(a.takes!.map((k) => k.audioId)).toEqual(['one', 'two', 'two', 'two'])
    expect([a.take, a.audioId, +a.offset.toFixed(2)]).toEqual([3, 'two', 8.02])
  })

  it('replace: the new recording takes the place of what lay under it, and leaves the rest', () => {
    const { p, t } = song()
    const a = rec(0, 8, 'one') // beats 0 to 16
    landAudio(p, t, a, 'replace')
    const b = rec(4, 2, 'two') // beats 4 to 8, in the middle of it
    landAudio(p, t, b, 'replace')
    const lie = t.clips.map((c) => (c.kind === 'audio' ? [c.audioId, c.start, +(c.start + c.len * 2).toFixed(3)] : [])).sort((x, y) => (x[1] as number) - (y[1] as number))
    expect(lie).toEqual([
      ['one', 0, 4],
      ['two', 4, 8],
      ['one', 8, 16],
    ])
    // one that covers everything leaves only itself
    landAudio(p, t, rec(0, 9, 'three'), 'replace')
    expect(t.clips.map((c) => c.kind === 'audio' && c.audioId)).toEqual(['three'])
  })

  it('layer: both lie there, as before', () => {
    const { p, t } = song()
    landAudio(p, t, rec(0, 4, 'one'), 'layer')
    landAudio(p, t, rec(0, 4, 'two'), 'layer')
    expect(t.clips.length).toBe(2)
  })

  it('notes: takes keep the earlier playing, replace drops it, layer adds to it; notes outside the stretch are never touched', () => {
    const make = () => midiClip(0, 16, [note(0, 1, 60), note(4, 1, 62), note(12, 1, 64)])
    const played = () => [note(4.2, 3, 72)]
    const pitches = (c: { notes: { pitch: number }[] }) => c.notes.map((n) => n.pitch)

    const layer = make()
    expect(landNotes(layer, played(), 4, 8, 'layer')).toBe(1)
    expect(pitches(layer)).toEqual([60, 62, 72, 64])

    const repl = make()
    landNotes(repl, played(), 4, 8, 'replace')
    expect(pitches(repl)).toEqual([60, 72, 64])
    expect(repl.takes).toBeUndefined()

    const takes = make()
    expect(landNotes(takes, played(), 4, 8, 'takes')).toBe(2)
    expect(pitches(takes)).toEqual([60, 72, 64])
    setNoteTake(takes, 0)
    expect(pitches(takes)).toEqual([60, 62, 64])
    // an edit made by hand to the take that plays comes back with it
    takes.notes[0].pitch = 59
    setNoteTake(takes, 1)
    setNoteTake(takes, 0)
    expect(pitches(takes)).toEqual([59, 62, 64])
    // onto an empty stretch nothing is a take of anything
    const empty = make()
    expect(landNotes(empty, [note(8.5, 1, 70)], 8, 11, 'takes')).toBe(1)
    expect(empty.takes).toBeUndefined()
  })
})

describe('recording that stops where the loop ends', () => {
  it('stops on the sample, records nothing past it, and leaves the playhead at the end of the loop', () => {
    const sr = 48000
    const p = newProject()
    p.bpm = 120
    p.loop = { on: true, start: 0, end: 4 } // 96000 frames
    const t = newTrack('audio', 'Voice', 0)
    t.arm = true
    t.input = 1
    p.tracks = [t]
    const msgs: FromEngine[] = []
    const engine = new Engine(sr, (m) => msgs.push(m))
    for (const m of projectMessages(p)) engine.handle(m)
    engine.handle({ t: 'play', beat: 0, rec: true, once: true })
    const L = new Float32Array(128)
    const R = new Float32Array(128)
    const inp = new Float32Array(128).fill(0.5)
    for (let n = 0; n < sr * 3; n += 128) engine.process(L, R, inp, inp, 128)
    const got = msgs.filter((m): m is Extract<FromEngine, { t: 'recAudio' }> => m.t === 'recAudio').reduce((a, m) => a + m.n, 0)
    expect(got).toBe(96000)
    expect(msgs.some((m) => m.t === 'wrapped')).toBe(false)
    expect(msgs.filter((m) => m.t === 'recEnd').length).toBe(1)
    const last = msgs.filter((m): m is Extract<FromEngine, { t: 'tick' }> => m.t === 'tick').pop()!
    expect([last.playing, last.rec, last.beat]).toEqual([false, false, 4])
    // without the choice, the same recording goes round
    const again: FromEngine[] = []
    const e2 = new Engine(sr, (m) => again.push(m))
    for (const m of projectMessages(p)) e2.handle(m)
    e2.handle({ t: 'play', beat: 0, rec: true })
    for (let n = 0; n < sr * 3; n += 128) e2.process(L, R, inp, inp, 128)
    expect(again.some((m) => m.t === 'wrapped')).toBe(true)
  })
})
