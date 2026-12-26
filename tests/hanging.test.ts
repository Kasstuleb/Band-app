/** Notes that are edited while they sound must end where the edited note ends: no note may go on by itself. */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Clip } from '../src/core/types'
import { clipsMsg } from '../src/engine/engine'
import { makeEngine, midiClip, newProject, note, offs, ons, patternClip, probeTrack, render, resetProbe } from './helpers'

beforeEach(resetProbe)

/** 120 bpm at 48 kHz */
const BEAT = 24000

function song(clips: Clip[]) {
  const p = newProject()
  p.bpm = 120
  p.loop = { ...p.loop, on: false }
  const t = probeTrack()
  t.clips = clips
  p.tracks = [t]
  const { engine } = makeEngine(p)
  return { t, engine, resend: () => engine.handle(clipsMsg(t)) }
}

describe('editing a note while it sounds', () => {
  it('stops a note that is deleted', () => {
    const c = midiClip(0, 16, [note(0, 16, 60)])
    const { t, engine, resend } = song([c])
    engine.handle({ t: 'play', beat: 0 })
    render(engine, BEAT)
    t.clips = [{ ...c, notes: [] }]
    resend()
    render(engine, 256)
    expect(offs().map((e) => e.note)).toEqual([60])
  })

  it('ends a shortened note at its new end, and a lengthened one no sooner than that', () => {
    for (const len of [2, 6]) {
      resetProbe()
      const c = midiClip(0, 16, [note(0, 4, 60)])
      const { t, engine, resend } = song([c])
      engine.handle({ t: 'play', beat: 0 })
      render(engine, BEAT)
      t.clips = [{ ...c, notes: [{ ...c.notes[0], len }] }]
      resend()
      render(engine, BEAT * 8)
      expect(offs().map((e) => e.sample)).toEqual([len * BEAT])
    }
  })

  it('stops a note that is moved to another pitch, or away from the playhead', () => {
    for (const change of [{ pitch: 72 }, { start: 8 }]) {
      resetProbe()
      const c = midiClip(0, 16, [note(0, 6, 60)])
      const { t, engine, resend } = song([c])
      engine.handle({ t: 'play', beat: 0 })
      render(engine, BEAT)
      t.clips = [{ ...c, notes: [{ ...c.notes[0], ...change }] }]
      resend()
      render(engine, 256)
      expect(offs().map((e) => e.note)).toEqual([60])
    }
  })

  it('stops the notes of a region that is deleted, moved away or cut short', () => {
    const c = midiClip(0, 16, [note(0, 16, 60)])
    for (const clips of [[], [{ ...c, start: 8 }], [{ ...c, len: 1 }]]) {
      resetProbe()
      const { t, engine, resend } = song([c])
      engine.handle({ t: 'play', beat: 0 })
      render(engine, BEAT * 2)
      t.clips = clips
      resend()
      render(engine, 256)
      expect(offs().map((e) => e.note)).toEqual([60])
    }
  })

  it('leaves everything else alone: other notes, repeats of a looping region, and drum hits', () => {
    const c = { ...midiClip(0, 16, [note(0, 3, 60), note(0, 2, 64)]), loop: 4 }
    const beat = patternClip(0, 16, [0])
    const run = (edit: boolean) => {
      resetProbe()
      const { engine, resend } = song([c, beat])
      engine.handle({ t: 'play', beat: 0 })
      for (let i = 0; i < 40; i++) {
        render(engine, 6000)
        if (edit) resend()
      }
      return JSON.stringify([ons(), offs()])
    }
    expect(run(true)).toBe(run(false))
  })

  it('works on a launched clip too', () => {
    const c = midiClip(0, 4, [note(0, 4, 60)])
    const { t, engine, resend } = song([])
    t.slots = [c]
    resend()
    engine.handle({ t: 'launch', id: t.id, slot: 0, now: true })
    render(engine, BEAT)
    expect(ons().length).toBe(1)
    t.slots = [{ ...c, notes: [] }]
    resend()
    render(engine, 256)
    expect(offs().map((e) => e.note)).toEqual([60])
  })

  it('pressing Play again while playing leaves nothing behind', () => {
    const { engine } = song([midiClip(0, 16, [note(0, 16, 60)])])
    engine.handle({ t: 'play', beat: 0 })
    render(engine, BEAT)
    engine.handle({ t: 'play', beat: 20 })
    render(engine, 256)
    expect(offs().map((e) => e.note)).toEqual([60])
  })
})
