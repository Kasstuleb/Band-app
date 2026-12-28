import { describe, expect, it } from 'vitest'
import { audioClip, newPattern, newProject, newTrack, patternClip } from '../src/core/factory'
import { playClip } from '../src/core/follow'
import { trackNotes } from '../src/core/midifile'
import { setRepeat, splitClip, trimStart } from '../src/core/ops'
import { setTake } from '../src/core/takes'
import type { AudioClip, Project } from '../src/core/types'
import { Engine, projectMessages } from '../src/engine/engine'
import { makeEngine, ons, probeTrack, render, resetProbe } from './helpers'

const SR = 48000

/** A second of sound that says at every sample where in the file it is. */
const ramp = () => Float32Array.from({ length: SR }, (_, i) => 0.1 + (i / SR) * 0.8)

function sound(p: Project, seconds: number) {
  const e = new Engine(SR, () => {})
  e.handle({ t: 'audio', id: 'a', ch: [ramp()], sr: SR })
  for (const m of projectMessages(p)) e.handle(m)
  e.handle({ t: 'play', beat: 0 })
  const n = Math.ceil((seconds * SR) / 128) * 128
  const out = new Float32Array(n)
  const L = new Float32Array(128)
  const R = new Float32Array(128)
  for (let i = 0; i < n; i += 128) {
    e.process(L, R, null, null, 128)
    out.set(L, i)
  }
  return out
}

function song() {
  const p = newProject()
  p.bpm = 120
  p.master.fx = []
  const t = newTrack('audio', 'Loop', 0)
  t.fx = []
  // the first second of the file goes round for four seconds: beats 0 to 8
  const c = audioClip(0, 'a', 4, 'Loop')
  c.loop = 1
  t.clips = [c]
  p.tracks = [t]
  return { p, t, c }
}

describe('a repeating recording cut in the middle of a round', () => {
  it('sounds as it did before it was cut', () => {
    const a = song()
    const whole = sound(a.p, 4)
    const b = song()
    const id = splitClip(b.p, b.c.id, 3) // a second and a half in: half way through the second round
    splitClip(b.p, id!, 6.5)
    const cut = sound(b.p, 4)
    expect(whole.some((v) => v > 0.1)).toBe(true)
    let worst = 0
    for (let i = 0; i < whole.length; i++) {
      const s = i / SR
      // but for the few milliseconds of fade at the cuts
      if (Math.abs(s - 1.5) < 0.02 || Math.abs(s - 3.25) < 0.02) continue
      worst = Math.max(worst, Math.abs(whole[i] - cut[i]))
    }
    expect(worst).toBeLessThan(1e-3)
  })

  it('its start trimmed keeps what follows in its place, and drawn out again it is whole', () => {
    const { p, t, c } = song()
    const was = { ...c }
    trimStart(c, was, 3, 120)
    expect([c.start, c.len, c.offset, c.loop, c.phase]).toEqual([3, 2.5, 0, 1, 1.5])
    const whole = sound(song().p, 4)
    const cut = sound(p, 4)
    for (const s of [1.6, 2.2, 3.9]) expect(cut[Math.round(s * SR)]).toBeCloseTo(whole[Math.round(s * SR)], 3)
    trimStart(c, was, 0, 120)
    expect(c).toEqual(was)
    expect(t.clips.length).toBe(1)
  })

  it('no longer repeating, it plays on from where it began; following another tempo, it begins at the same place', () => {
    const { c } = song()
    trimStart(c, { ...c }, 3, 120)
    c.bpm = 120
    c.follow = true
    const d = playClip(c, 150) as AudioClip
    expect(d.phase! / d.loop).toBeCloseTo(c.phase! / c.loop, 9)
    setRepeat(c, false)
    expect([c.offset, c.loop, c.phase]).toEqual([0.5, 0, undefined])
  })
})

describe('a repeating take trimmed by more than a round, and then no longer repeating', () => {
  it('leaves the other takes where they were', () => {
    const { c } = song()
    c.takes = [{ start: 0, offset: 0, len: 4, loop: 1 }, { start: 0, offset: 0, len: 4, audioId: 'b' }]
    c.take = 0
    trimStart(c, { ...c }, 5, 120) // two and a half seconds: two and a half rounds
    setRepeat(c, false)
    setTake(c, 1, 120)
    expect([c.audioId, c.start]).toEqual(['b', 0])
  })
})

describe('a beat cut in the middle of a pattern', () => {
  it('plays the same hits', () => {
    const make = () => {
      const p = newProject()
      const t = probeTrack()
      const a = newPattern('A')
      const b = newPattern('B')
      for (const s of [0, 3, 6, 10, 15]) a.lanes[0][s] = 100
      for (const s of [1, 8, 12]) b.lanes[1][s] = 90
      t.patterns = [a, b]
      const c = patternClip(0, 16, [0, 1])
      t.clips = [c]
      p.tracks = [t]
      return { p, t, c }
    }
    const whole = trackNotes(make().t)
    const { p, t, c } = make()
    const id = splitClip(p, c.id, 2.5)
    const id2 = splitClip(p, id!, 7)
    splitClip(p, id2!, 9.25)
    expect(t.clips.length).toBe(4)
    expect(trackNotes(t).map((n) => [n.pitch, +n.start.toFixed(4)])).toEqual(whole.map((n) => [n.pitch, +n.start.toFixed(4)]))
    // and in the engine too, at the same samples
    const hits = (q: Project) => {
      resetProbe()
      const { engine } = makeEngine(q, SR)
      engine.handle({ t: 'play', beat: 0 })
      render(engine, SR * 9)
      return ons().map((e) => [e.sample, e.note, +e.vel.toFixed(3)])
    }
    const w = hits(make().p)
    expect(w.length).toBe(16)
    expect(hits(p)).toEqual(w)
  })
})
