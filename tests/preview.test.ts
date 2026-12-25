import { describe, expect, it } from 'vitest'
import { instTrack, midiClip, newProject, patternClip } from '../src/core/factory'
import { deletePattern, placeFirstBeat } from '../src/core/ops'
import { makeEngine, ons, offs, probeTrack, render, resetProbe } from './helpers'

describe('notes with a moment of their own (a pattern looping by itself)', () => {
  it('sound at exactly the frame they name, with the song stopped, whatever the block size', () => {
    for (const block of [128, 64, 37]) {
      resetProbe()
      const p = newProject()
      const t = probeTrack()
      p.tracks = [t]
      const { engine } = makeEngine(p)
      const at = [1000, 1001, 4800, 12345, 12345, 40000]
      at.forEach((frame, i) => engine.handle({ t: 'noteAt', id: t.id, note: 36 + i, vel: 100, frame }))
      engine.handle({ t: 'noteAt', id: t.id, note: 36, vel: 0, frame: 2000 })
      render(engine, 48000, block)
      expect(ons().map((e) => e.sample), `block ${block}`).toEqual(at)
      expect(offs().map((e) => [e.sample, e.note])).toEqual([[2000, 36]])
    }
  })

  it('a moment that has already passed sounds at once; unschedule drops what is still waiting', () => {
    resetProbe()
    const p = newProject()
    const t = probeTrack()
    p.tracks = [t]
    const { engine } = makeEngine(p)
    render(engine, 1280)
    engine.handle({ t: 'noteAt', id: t.id, note: 40, vel: 90, frame: 5 })
    engine.handle({ t: 'noteAt', id: t.id, note: 41, vel: 90, frame: 30000 })
    render(engine, 1280)
    expect(ons().map((e) => [e.sample, e.note])).toEqual([[1280, 40]])
    engine.handle({ t: 'unschedule', id: t.id })
    render(engine, 48000)
    expect(ons().length).toBe(1)
  })

  it('they keep their place while the song plays and loops beside them', () => {
    resetProbe()
    const p = newProject()
    p.bpm = 120
    p.loop = { on: true, start: 0, end: 1 } // the song's loop jumps every 24000 frames
    const t = probeTrack()
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    engine.handle({ t: 'noteAt', id: t.id, note: 50, vel: 100, frame: 23999 })
    engine.handle({ t: 'noteAt', id: t.id, note: 51, vel: 100, frame: 24000 })
    engine.handle({ t: 'noteAt', id: t.id, note: 52, vel: 100, frame: 24001 })
    render(engine, 48000)
    expect(ons().map((e) => e.sample)).toEqual([23999, 24000, 24001])
  })
})

describe('the first beat goes onto the timeline by itself', () => {
  it('four bars from the start, looped when it is the first thing in the song', () => {
    const p = newProject()
    const keys = instTrack('polysynth', 'Init Saw', 'Keys', 0)
    const d = instTrack('drums', 'Club Punch Kit', 'Drums', 1)
    p.tracks = [keys, d]
    p.loop = { on: false, start: 0, end: 8 }
    const id = placeFirstBeat(p, d, 2)
    expect(id).not.toBeNull()
    expect(d.clips.map((c) => [c.kind, c.start, c.len, c.kind === 'pattern' && c.chain])).toEqual([['pattern', 0, 16, [2]]])
    expect(p.loop).toEqual({ on: true, start: 0, end: 16 })
    // only the first time
    expect(placeFirstBeat(p, d, 0)).toBeNull()
    expect(d.clips.length).toBe(1)
  })

  it('leaves the loop alone when the song already has music, and stays out of the way of a region at the start', () => {
    const p = newProject()
    const keys = instTrack('polysynth', 'Init Saw', 'Keys', 0)
    keys.clips = [midiClip(0, 4)]
    const d = instTrack('drums', 'Club Punch Kit', 'Drums', 1)
    p.tracks = [keys, d]
    p.loop = { on: false, start: 0, end: 8 }
    expect(placeFirstBeat(p, d, 0)).not.toBeNull()
    expect(p.loop.on).toBe(false)
    const d2 = instTrack('drums', 'Club Punch Kit', 'Drums 2', 2)
    d2.clips = [midiClip(4, 4)] // notes drawn by hand at bar 2
    p.tracks.push(d2)
    expect(placeFirstBeat(p, d2, 0)).toBeNull()
    expect(placeFirstBeat(p, keys, 0)).toBeNull() // not a drum machine
  })

  it('deleting a pattern keeps every region playing what is left', () => {
    const d = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
    d.clips = [patternClip(0, 16, [0, 1, 2, 3]), patternClip(16, 4, [1])]
    d.slots = [patternClip(0, 4, [3, 1])]
    deletePattern(d, 1)
    expect(d.patterns.length).toBe(3)
    expect(d.clips.map((c) => c.kind === 'pattern' && c.chain)).toEqual([[0, 1, 2], [0]])
    expect(d.slots[0]!.kind === 'pattern' && d.slots[0]!.chain).toEqual([2])
    const one = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
    one.patterns.length = 1
    deletePattern(one, 0)
    expect(one.patterns.length).toBe(1) // the last pattern stays
  })
})
