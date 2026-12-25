import { describe, expect, it } from 'vitest'
import { audioClip, instTrack, midiClip, newProject, newTrack, note, patternClip } from '../src/core/factory'
import { blendPartner, clipFades, clipGain, crossfade, gainText, setClipFade, setClipGain } from '../src/core/fades'
import { regionGain } from '../src/engine/engine'
import { makeEngine, render } from './helpers'

const SR = 48000
const sec = (s: number) => Math.round(s * SR)
const rms = (b: Float32Array, from: number, to: number) => {
  let s = 0
  for (let i = from; i < to; i++) s += b[i] * b[i]
  return Math.sqrt(s / (to - from))
}

describe('a region’s own volume and fades', () => {
  it('are kept in beats on note and beat regions, in seconds on audio, and never take more than the region', () => {
    const m = midiClip(0, 8)
    setClipFade(m, 'in', 2, 120)
    setClipFade(m, 'out', 4, 120)
    expect([m.fadeIn, m.fadeOut]).toEqual([2, 4])
    setClipFade(m, 'out', 20, 120)
    expect(m.fadeOut).toBe(6)
    setClipFade(m, 'in', 0, 120)
    expect('fadeIn' in m).toBe(false)
    const a = audioClip(0, 'x', 4) // four seconds = eight beats at 120
    expect(clipFades(a, 120)).toEqual({ in: 0, out: 0 })
    setClipFade(a, 'out', 2, 120)
    expect(a.fadeOut).toBeCloseTo(1, 6)
    expect(clipFades(a, 120).out).toBeCloseTo(2, 6)
    setClipFade(a, 'out', 0, 120)
    expect(a.fadeOut).toBeCloseTo(0.005, 6)
    const p = patternClip(0, 4)
    setClipGain(p, 0.5)
    expect([clipGain(p), clipGain(m)]).toEqual([0.5, 1])
    setClipGain(p, 1)
    expect('gain' in p).toBe(false)
    expect([gainText(1), gainText(0.5), gainText(2), gainText(0)]).toEqual(['0 dB', '-6 dB', '+6 dB', 'silent'])
  })

  it('the track’s volume follows the region: in from nothing, out to nothing, held after the end, then let go', () => {
    const c = midiClip(4, 8)
    c.fadeIn = 2
    c.fadeOut = 4
    c.gain = 0.5
    const g = (beat: number) => regionGain([c], beat, 120)
    expect(g(0)).toBe(1)
    expect(g(4)).toBeCloseTo(0, 6)
    expect(g(5)).toBeCloseTo(0.5 * Math.SQRT1_2, 6)
    expect(g(6)).toBeCloseTo(0.5, 6)
    expect(g(8)).toBeCloseTo(0.5, 6)
    expect(g(10)).toBeCloseTo(0.5 * Math.SQRT1_2, 6)
    expect(g(11.99)).toBeLessThan(0.01)
    // past the end it stays down while the last notes ring off, then comes back
    expect(g(12)).toBe(0)
    expect(g(14.5)).toBe(0)
    expect(g(15.5)).toBeCloseTo(0.5, 6)
    expect(g(17)).toBe(1)
    // a region with a volume and no fade holds that volume
    const q = midiClip(0, 4)
    q.gain = 0.25
    expect(regionGain([q], 5, 120)).toBe(0.25)
    // the next region takes over at once
    const next = midiClip(13, 4)
    expect(regionGain([c, next], 13.5, 120)).toBe(1)
    // two fades across one another keep their combined power level
    const a = midiClip(0, 8)
    a.fadeOut = 4
    const b = midiClip(4, 8)
    b.fadeIn = 4
    for (const beat of [4.5, 5, 6, 7, 7.5]) {
      const ga = regionGain([a], beat, 120)
      const gb = regionGain([b], beat, 120)
      expect(ga * ga + gb * gb).toBeCloseTo(1, 6)
    }
  })

  it('is heard: a held organ chord fades in and out, and a region volume of a half is 6 dB down', () => {
    const level = (shape: (c: ReturnType<typeof midiClip>) => void) => {
      const p = newProject()
      p.bpm = 120
      const t = instTrack('organ', 'Chapel Principal', 'Organ', 0)
      const c = midiClip(0, 8, [note(0, 8, 60, 100), note(0, 8, 67, 100)])
      shape(c)
      t.clips = [c]
      p.tracks = [t]
      const { engine } = makeEngine(p)
      engine.handle({ t: 'play', beat: 0 })
      return render(engine, sec(5)).L
    }
    const plain = level(() => {})
    const faded = level((c) => {
      c.fadeIn = 2
      c.fadeOut = 2
    })
    const full = rms(plain, sec(1.5), sec(2.5))
    expect(rms(faded, sec(0.02), sec(0.1))).toBeLessThan(full * 0.25)
    expect(rms(faded, sec(0.45), sec(0.55)) / full).toBeGreaterThan(0.55)
    expect(rms(faded, sec(0.45), sec(0.55)) / full).toBeLessThan(0.85)
    expect(rms(faded, sec(1.5), sec(2.5))).toBeCloseTo(full, 2)
    expect(rms(faded, sec(3.9), sec(3.99))).toBeLessThan(full * 0.25)
    const half = level((c) => void (c.gain = 0.5))
    expect(rms(half, sec(1.5), sec(2.5)) / full).toBeCloseTo(0.5, 2)
    // nothing clicks: no jump between neighbouring samples bigger than the plain chord has
    let jump = 0
    let jumpPlain = 0
    for (let i = 1; i < faded.length; i++) {
      jump = Math.max(jump, Math.abs(faded[i] - faded[i - 1]))
      jumpPlain = Math.max(jumpPlain, Math.abs(plain[i] - plain[i - 1]))
    }
    expect(jump).toBeLessThanOrEqual(jumpPlain * 1.05)
  })

  it('with the song stopped the track is itself again, whatever the region said', () => {
    const p = newProject()
    const t = instTrack('organ', 'Chapel Principal', 'Organ', 0)
    const c = midiClip(0, 4, [note(0, 4, 60, 100)])
    c.gain = 0.1
    t.clips = [c]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const quiet = rms(render(engine, sec(1)).L, sec(0.5), sec(1))
    engine.handle({ t: 'stop' })
    render(engine, sec(1))
    engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
    const live = rms(render(engine, sec(1)).L, sec(0.5), sec(1))
    expect(live).toBeGreaterThan(quiet * 6)
  })
})

describe('crossfades', () => {
  const song = () => {
    const p = newProject()
    p.bpm = 120
    const a = instTrack('keys', 'Concert Grand', 'Piano', 0)
    const b = instTrack('strings', 'Slow Swell', 'Strings', 1)
    const au = newTrack('audio', 'Audio', 2)
    p.tracks = [a, b, au]
    return { p, a, b, au }
  }

  it('find the region that overlaps, whichever of the two is picked, and fade one out and the other in over the overlap', () => {
    const { p, a, b } = song()
    const first = midiClip(0, 8)
    const second = midiClip(6, 8)
    a.clips = [first]
    b.clips = [second]
    const x = blendPartner(p, first.id)!
    expect([x.a.id, x.b.id, x.overlap]).toEqual([first.id, second.id, 2])
    const y = blendPartner(p, second.id)!
    expect([y.a.id, y.b.id]).toEqual([first.id, second.id])
    crossfade(p, second.id)
    expect([first.fadeOut, second.fadeIn, first.fadeIn, second.fadeOut]).toEqual([2, 2, undefined, undefined])
  })

  it('need an overlap: touching regions, a region inside another, and two note regions on one track have none', () => {
    const { p, a, b } = song()
    const first = midiClip(0, 8)
    a.clips = [first]
    b.clips = [midiClip(8, 8)]
    expect(blendPartner(p, first.id)).toBeNull()
    b.clips = [midiClip(2, 4)]
    expect(blendPartner(p, first.id)).toBeNull()
    b.clips = []
    a.clips = [first, midiClip(6, 8)]
    expect(blendPartner(p, first.id)).toBeNull()
    expect(crossfade(p, first.id)).toBeNull()
  })

  it('work between two audio regions on one track, in the audio’s own seconds, and make room by shortening a fade in the way', () => {
    const { p, au } = song()
    const one = audioClip(0, 'x', 4) // beats 0 to 8
    const two = audioClip(6, 'y', 4) // beats 6 to 14
    one.fadeIn = 3.5 // seven beats: no room for a two-beat fade out
    au.clips = [one, two]
    const x = crossfade(p, one.id)!
    expect(x.overlap).toBe(2)
    expect(one.fadeOut).toBeCloseTo(1, 6)
    expect(two.fadeIn).toBeCloseTo(1, 6)
    expect(one.fadeIn).toBeCloseTo(3, 6)
  })

  it('prefer a region on the same track, then the nearest track', () => {
    const { p, a, b, au } = song()
    const s = audioClip(0, 'x', 4)
    const same = audioClip(7, 'y', 4)
    au.clips = [s, same]
    a.clips = [midiClip(4, 8)]
    b.clips = [midiClip(4, 8)]
    expect(blendPartner(p, s.id)!.b.id).toBe(same.id)
    au.clips = [s]
    expect(blendPartner(p, s.id)!.tb.id).toBe(b.id)
  })

  it('are heard: two organ parts on two tracks blend with no dip and no bump in loudness', () => {
    const p = newProject()
    p.bpm = 120
    const mk = (name: string, clip: ReturnType<typeof midiClip>) => {
      const t = instTrack('organ', 'Chapel Principal', name, 0)
      t.clips = [clip]
      return t
    }
    // the second part plays a fifth above: other notes, so the two add in power, as two different parts do
    const one = midiClip(0, 8, [note(0, 8, 60, 100)])
    const two = midiClip(4, 8, [note(0, 8, 67, 100)])
    p.tracks = [mk('One', one), mk('Two', two)]
    crossfade(p, one.id)
    expect([one.fadeOut, two.fadeIn]).toEqual([4, 4])
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const { L } = render(engine, sec(6))
    const before = rms(L, sec(1), sec(1.8))
    const after = rms(L, sec(4.4), sec(5.2))
    for (const at of [2.3, 2.7, 3, 3.3, 3.7]) {
      const mid = rms(L, sec(at - 0.15), sec(at + 0.15))
      expect(mid, `at ${at} s`).toBeGreaterThan(Math.min(before, after) * 0.8)
      expect(mid, `at ${at} s`).toBeLessThan(Math.max(before, after) * 1.25)
    }
  })
})
