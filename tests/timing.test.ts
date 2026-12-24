import { beforeEach, describe, expect, it } from 'vitest'
import { drawPattern } from '../src/core/factory'
import { DRUM_NOTES, MAX_SWING } from '../src/core/time'
import { songMsg } from '../src/engine/engine'
import { makeEngine, midiClip, newProject, note, offs, ons, patternClip, probeTrack, render, resetProbe } from './helpers'

beforeEach(resetProbe)

const spb = (sr: number, bpm: number) => (sr * 60) / bpm

describe('note scheduling', () => {
  it('places quarter notes on exact samples at 120 bpm', () => {
    const p = newProject()
    const t = probeTrack()
    t.clips = [midiClip(0, 8, [0, 1, 2, 3, 4, 5, 6, 7].map((b) => note(b, 0.5, 60 + b)))]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 48000 * 4 + 100)
    expect(ons().map((e) => e.sample)).toEqual([0, 24000, 48000, 72000, 96000, 120000, 144000, 168000])
    expect(ons().map((e) => e.note)).toEqual([60, 61, 62, 63, 64, 65, 66, 67])
  })

  it('note-offs land on the exact sample too, and before a note-on on the same sample', () => {
    const p = newProject()
    const t = probeTrack()
    t.clips = [midiClip(0, 4, [note(0, 1, 60), note(1, 1, 60), note(2, 0.5, 62)])]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 48000 * 2)
    expect(offs().map((e) => e.sample)).toEqual([24000, 48000, 60000])
    // at sample 24000 the first note ends and the second starts: off must come first
    const at = (s: number) => ons().concat(offs()).filter((e) => e.sample === s)
    expect(at(24000).length).toBe(2)
    const order = (s: number) => {
      const all: { on: boolean }[] = []
      for (const e of [...ons(), ...offs()].sort((a, b) => a.sample - b.sample)) if (e.sample === s) all.push(e)
      return all
    }
    expect(order(24000).length).toBe(2)
  })

  it('is sample-accurate at odd tempos and sample rates', () => {
    for (const [sr, bpm] of [
      [44100, 137],
      [48000, 93.5],
      [96000, 171],
    ]) {
      resetProbe()
      const p = newProject()
      p.bpm = bpm
      const t = probeTrack()
      const beats = [0, 0.25, 0.5, 1 / 3, 2 / 3, 1, 1.75, 2.5, 3.999, 7.125]
      t.clips = [midiClip(0, 8, beats.map((b) => note(b, 0.1, 60)))]
      p.tracks = [t]
      const { engine } = makeEngine(p, sr)
      engine.handle({ t: 'play', beat: 0 })
      render(engine, Math.ceil(8 * spb(sr, bpm)) + 256)
      const want = [...beats].sort((a, b) => a - b).map((b) => Math.round(b * spb(sr, bpm)))
      expect(ons().map((e) => e.sample)).toEqual(want)
    }
  })

  it('gives identical timing whatever the render block size', () => {
    const run = (block: number) => {
      resetProbe()
      const p = newProject()
      p.bpm = 128
      const t = probeTrack()
      const notes = []
      for (let i = 0; i < 64; i++) notes.push(note(i * 0.25 + (i % 3) * 0.01, 0.2, 48 + (i % 12)))
      t.clips = [midiClip(0, 16, notes)]
      p.tracks = [t]
      const { engine } = makeEngine(p)
      engine.handle({ t: 'play', beat: 0 })
      render(engine, 48000 * 8, block)
      return JSON.stringify([ons(), offs()])
    }
    const a = run(128)
    expect(run(64)).toBe(a)
    expect(run(37)).toBe(a)
    expect(run(1)).toBe(a)
  })

  it('never drops or doubles a note over a long run', () => {
    const p = newProject()
    p.bpm = 143
    const t = probeTrack()
    const notes = []
    for (let i = 0; i < 2000; i++) notes.push(note(i * 0.125, 0.1, 60))
    t.clips = [midiClip(0, 250, notes)]
    p.tracks = [t]
    const sr = 44100
    const { engine } = makeEngine(p, sr)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, Math.ceil(250 * spb(sr, 143)) + 512)
    expect(ons().length).toBe(2000)
    expect(offs().length).toBe(2000)
    ons().forEach((e, i) => expect(e.sample).toBe(Math.round(i * 0.125 * spb(sr, 143))))
  })

  it('starts in the middle of a song without replaying earlier notes', () => {
    const p = newProject()
    const t = probeTrack()
    t.clips = [midiClip(0, 8, [note(0, 1, 60), note(2, 1, 62), note(4, 1, 64), note(6, 1, 65)])]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 4 })
    render(engine, 48000 * 2)
    expect(ons().map((e) => [e.sample, e.note])).toEqual([
      [0, 64],
      [48000, 65],
    ])
  })

  it('cuts notes at the end of their region', () => {
    const p = newProject()
    const t = probeTrack()
    t.clips = [midiClip(0, 2, [note(1, 4, 60)])]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 48000 * 3)
    expect(offs().map((e) => e.sample)).toEqual([48000])
  })
})

describe('looping', () => {
  it('wraps on the exact sample with no drift over many cycles', () => {
    const sr = 44100
    const bpm = 133
    const p = newProject()
    p.bpm = bpm
    p.loop = { on: true, start: 4, end: 7 }
    const t = probeTrack()
    t.clips = [midiClip(0, 16, [note(4, 0.5, 60), note(5.5, 0.5, 62), note(8, 1, 70)])]
    p.tracks = [t]
    const { engine } = makeEngine(p, sr)
    engine.handle({ t: 'play', beat: 4 })
    const cycle = Math.round(3 * spb(sr, bpm))
    render(engine, cycle * 200 + 10)
    const o = ons()
    expect(o.length).toBe(401)
    for (let k = 0; k < 200; k++) {
      expect(o[k * 2].sample).toBe(k * cycle)
      expect(o[k * 2 + 1].sample).toBe(k * cycle + Math.round(1.5 * spb(sr, bpm)))
    }
    expect(o.every((e) => e.note !== 70)).toBe(true)
  })

  it('releases notes held across the loop end', () => {
    const p = newProject()
    p.loop = { on: true, start: 0, end: 4 }
    const t = probeTrack()
    t.clips = [midiClip(0, 8, [note(3, 3, 60)])]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 48000 * 2 + 10)
    expect(ons().map((e) => e.sample)).toEqual([72000])
    expect(offs().map((e) => e.sample)).toEqual([96000])
  })

  it('repeats a looped region', () => {
    const p = newProject()
    const t = probeTrack()
    const c = midiClip(0, 6, [note(0, 0.5, 60), note(1, 0.5, 64)])
    c.loop = 2
    t.clips = [c]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 48000 * 4)
    expect(ons().map((e) => [e.sample, e.note])).toEqual([
      [0, 60],
      [24000, 64],
      [48000, 60],
      [72000, 64],
      [96000, 60],
      [120000, 64],
    ])
  })
})

describe('tempo', () => {
  it('keeps the beat position continuous across a tempo change', () => {
    const p = newProject()
    p.bpm = 120
    const t = probeTrack()
    t.clips = [midiClip(0, 8, [note(0, 0.5, 60), note(1, 0.5, 61), note(2, 0.5, 62), note(3, 0.5, 63)])]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 36000) // 1.5 beats at 120
    p.bpm = 60
    engine.handle(songMsg(p))
    render(engine, 48000 * 2)
    // beat 2 is 0.5 beat away = 24000 samples at 60 bpm; beat 3 a further 48000
    expect(ons().map((e) => e.sample)).toEqual([0, 24000, 36000 + 24000, 36000 + 72000])
  })
})

describe('drum patterns', () => {
  const setup = (swing: number, chain: number[]) => {
    const p = newProject()
    const t = probeTrack()
    t.swing = swing
    t.patterns = [drawPattern('A', { kick: 'x...x...x...x...', chat: 'xxxxxxxxxxxxxxxx' }), drawPattern('B', { snare: 'x.......x.......' })]
    t.clips = [patternClip(0, 16, chain)]
    p.tracks = [t]
    return makeEngine(p)
  }

  it('plays 16 steps per bar on exact 16th positions', () => {
    const { engine } = setup(0, [0])
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 96000)
    const hats = ons().filter((e) => e.note === DRUM_NOTES[4])
    expect(hats.length).toBe(16)
    hats.forEach((e, i) => expect(e.sample).toBe(i * 6000))
    expect(ons().filter((e) => e.note === DRUM_NOTES[0]).map((e) => e.sample)).toEqual([0, 24000, 48000, 72000])
  })

  it('delays off-beat 16ths by the swing amount', () => {
    const { engine } = setup(0.5, [0])
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 96000)
    const hats = ons().filter((e) => e.note === DRUM_NOTES[4])
    const delay = Math.round(0.5 * MAX_SWING * 24000)
    hats.forEach((e, i) => expect(e.sample).toBe(i * 6000 + (i % 2 ? delay : 0)))
  })

  it('chains patterns in order and repeats the chain', () => {
    const { engine } = setup(0, [0, 1, 1])
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 96000 * 4)
    const bars = (n: number) => [...new Set(ons().filter((e) => e.note === n).map((e) => Math.floor(e.sample / 96000)))]
    expect(bars(DRUM_NOTES[0])).toEqual([0, 3])
    expect(bars(DRUM_NOTES[1])).toEqual([1, 2])
  })

  it('carries per-step velocity', () => {
    const p = newProject()
    const t = probeTrack()
    t.patterns = [drawPattern('A', { kick: 'X.o.x...........' })]
    t.clips = [patternClip(0, 4, [0])]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 48000)
    expect(ons().map((e) => e.vel)).toEqual([124, 58, 100])
  })
})

describe('live input and recording', () => {
  it('reports recorded notes with their beat position', () => {
    const p = newProject()
    const t = probeTrack()
    t.arm = true
    p.tracks = [t]
    const { engine, msgs } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0, rec: true })
    render(engine, 24000)
    engine.handle({ t: 'noteOn', id: t.id, note: 64, vel: 90 })
    render(engine, 12000)
    engine.handle({ t: 'noteOff', id: t.id, note: 64 })
    render(engine, 256)
    const rec = msgs.filter((m) => m.t === 'recNote')
    expect(rec.length).toBe(2)
    expect(rec[0]).toMatchObject({ note: 64, vel: 90, on: true })
    expect((rec[0] as { beat: number }).beat).toBeCloseTo(1, 6)
    expect((rec[1] as { beat: number }).beat).toBeCloseTo(1.5, 6)
  })

  it('count-in starts before the record position and clicks', () => {
    const p = newProject()
    const t = probeTrack()
    t.clips = [midiClip(0, 4, [note(0, 1, 60)])]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0, rec: true, countIn: 4 })
    const { L } = render(engine, 48000 * 3)
    // the note at beat 0 arrives after one bar of count-in
    expect(ons().map((e) => e.sample)).toEqual([96000])
    // metronome clicks at each count-in beat even though the metronome is off
    for (const s of [0, 24000, 48000, 72000]) {
      let peak = 0
      for (let i = s; i < s + 200; i++) peak = Math.max(peak, Math.abs(L[i]))
      expect(peak).toBeGreaterThan(0.1)
    }
    let after = 0
    for (let i = 96000 + 2000; i < 96000 + 20000; i++) after = Math.max(after, Math.abs(L[i]))
    expect(after).toBeLessThan(0.001)
  })
})
