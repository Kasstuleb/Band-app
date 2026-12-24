import { describe, expect, it } from 'vitest'
import { Capture, clearRange, writePlayed } from '../src/core/capture'
import { audioClip, instTrack, midiClip, newProject, newTrack, patternClip } from '../src/core/factory'
import { clipBeats, songEnd } from '../src/core/time'
import type { AudioClip, MidiClip, Note } from '../src/core/types'
import { Engine, projectMessages, type FromEngine } from '../src/engine/engine'
import { exportMidi, parseMidi } from '../src/core/midifile'

const note = (start: number, len: number, pitch: number): Note => ({ id: 'n' + start + pitch, start, len, pitch, vel: 100 })

describe('catching launched clips on the timeline', () => {
  it('keeps track of what played from when to when', () => {
    const cap = new Capture()
    cap.launched('a', 0, 4)
    cap.launched('b', 1, 4)
    cap.launched('a', 2, 12) // a switches clip
    cap.launched('b', -1, 16) // b stops
    expect(cap.finish(20)).toEqual([
      { id: 'a', slot: 0, from: 4, to: 12 },
      { id: 'b', slot: 1, from: 4, to: 16 },
      { id: 'a', slot: 2, from: 12, to: 20 },
    ])
    // finished: nothing is left over for the next recording
    expect(cap.finish(30)).toEqual([])
  })

  it('when the loop jumps back, what is playing goes on from the loop start', () => {
    const cap = new Capture()
    cap.launched('a', 0, 4)
    cap.wrapped(8, 0)
    cap.launched('a', 1, 4)
    expect(cap.finish(6)).toEqual([
      { id: 'a', slot: 0, from: 4, to: 8 },
      { id: 'a', slot: 0, from: 0, to: 4 },
      { id: 'a', slot: 1, from: 4, to: 6 },
    ])
  })

  it('a one-bar clip that played for three bars becomes a region that loops', () => {
    const p = newProject()
    const t = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    t.slots = [midiClip(0, 4, [note(0, 1, 60), note(2, 1, 64)], 'Riff')]
    p.tracks = [t]
    expect(writePlayed(p, [{ id: t.id, slot: 0, from: 8, to: 20 }])).toBe(1)
    const c = t.clips[0] as MidiClip
    expect([c.start, c.len, c.loop, c.name]).toEqual([8, 12, 4, 'Riff'])
    expect(c.id).not.toBe(t.slots[0]!.id)
    expect(songEnd(p)).toBe(20)
    // and with that it is in a MIDI export: the two notes, three times over
    const back = parseMidi(exportMidi(p))
    const notes = back.tracks.flatMap((tr) => tr.notes)
    expect(notes.map((n) => n.start)).toEqual([8, 10, 12, 14, 16, 18])
  })

  it('a clip stopped before it came round is a plain region cut where it stopped', () => {
    const p = newProject()
    const t = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    t.slots = [midiClip(0, 8, [note(0, 1, 60), note(6, 1, 64)], 'Long')]
    p.tracks = [t]
    writePlayed(p, [{ id: t.id, slot: 0, from: 4, to: 8 }])
    const c = t.clips[0] as MidiClip
    expect([c.start, c.len, c.loop]).toEqual([4, 4, 0])
  })

  it('drum patterns and audio clips are caught the same way', () => {
    const p = newProject()
    p.bpm = 120
    const d = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
    d.slots = [patternClip(0, 4, [0], 'Beat')]
    const a = newTrack('audio', 'Loop', 1)
    a.slots = [audioClip(0, 'x', 2, 'Loop')] // 2 s = one bar at 120
    p.tracks = [d, a]
    expect(writePlayed(p, [
      { id: d.id, slot: 0, from: 4, to: 16 },
      { id: a.id, slot: 0, from: 4, to: 14 },
    ])).toBe(2)
    expect([d.clips[0].start, d.clips[0].len]).toEqual([4, 12])
    const ac = a.clips[0] as AudioClip
    expect([ac.start, ac.len, ac.loop]).toEqual([4, 5, 2])
    expect(clipBeats(ac, 120)).toBe(10)
  })

  it('what was on the timeline under a caught clip gives way; what is beside it stays', () => {
    const p = newProject()
    const t = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    t.clips = [midiClip(0, 16, [note(1, 1, 60), note(5, 1, 62), note(9, 1, 64), note(13, 1, 65)], 'Old')]
    t.slots = [midiClip(0, 4, [note(0, 1, 72)], 'New')]
    p.tracks = [t]
    writePlayed(p, [{ id: t.id, slot: 0, from: 4, to: 12 }])
    const spans = t.clips.map((c) => [c.name, c.start, c.len]).sort((x, y) => (x[1] as number) - (y[1] as number))
    expect(spans).toEqual([
      ['Old', 0, 4],
      ['New', 4, 8],
      ['Old', 12, 4],
    ])
    const left = t.clips.find((c) => c.start === 0) as MidiClip
    const right = t.clips.find((c) => c.start === 12) as MidiClip
    expect(left.notes.map((n) => n.pitch)).toEqual([60])
    expect(right.notes.map((n) => [n.pitch, n.start])).toEqual([[65, 1]])
    // a later pass over the same bars replaces the earlier one
    writePlayed(p, [{ id: t.id, slot: 0, from: 4, to: 8 }])
    expect(t.clips.filter((c) => c.name === 'New').map((c) => [c.start, c.len]).sort()).toEqual([
      [4, 4],
      [8, 4],
    ])
  })

  it('clearRange leaves a region that only touches the edge alone', () => {
    const p = newProject()
    const t = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    t.clips = [midiClip(0, 4, [], 'A'), midiClip(8, 4, [], 'B')]
    p.tracks = [t]
    clearRange(p, t, 4, 8)
    expect(t.clips.map((c) => c.name)).toEqual(['A', 'B'])
  })
})

describe('the engine says when launched clips start and stop while recording', () => {
  function setup() {
    const p = newProject()
    p.bpm = 120
    p.loop.on = false
    const t = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    t.slots = [midiClip(0, 4, [note(0, 1, 60)], 'A'), midiClip(0, 4, [note(0, 1, 64)], 'B')]
    p.tracks = [t]
    const msgs: FromEngine[] = []
    const engine = new Engine(48000, (m) => msgs.push(m))
    for (const m of projectMessages(p)) engine.handle(m)
    const L = new Float32Array(128)
    const R = new Float32Array(128)
    const run = (frames: number) => {
      for (let n = 0; n < frames; n += 128) engine.process(L, R, null, null, 128)
    }
    const launched = () => msgs.filter((m): m is Extract<FromEngine, { t: 'launched' }> => m.t === 'launched').map((m) => [m.slot, +m.beat.toFixed(3)])
    return { engine, t, run, launched }
  }

  it('a clip launched while recording is reported at the bar it starts on, and again when it is swapped or stopped', () => {
    const { engine, t, run, launched } = setup()
    engine.handle({ t: 'play', beat: 0, rec: true })
    run(12000) // half a beat in
    engine.handle({ t: 'launch', id: t.id, slot: 0, now: false })
    run(48000 * 3)
    engine.handle({ t: 'launch', id: t.id, slot: 1, now: false })
    run(48000 * 2)
    engine.handle({ t: 'launch', id: t.id, slot: -1, now: false })
    run(48000 * 2)
    expect(launched()).toEqual([
      [0, 4],
      [1, 8],
      [-1, 12],
    ])
  })

  it('nothing is reported when not recording; switching recording on reports what is already playing', () => {
    const { engine, t, run, launched } = setup()
    engine.handle({ t: 'launch', id: t.id, slot: 0, now: true })
    run(48000)
    expect(launched()).toEqual([])
    engine.handle({ t: 'recOn' })
    expect(launched().length).toBe(1)
    expect(launched()[0][0]).toBe(0)
    expect(launched()[0][1]).toBeGreaterThan(1.9)
    expect(launched()[0][1]).toBeLessThan(2.1)
  })
})
