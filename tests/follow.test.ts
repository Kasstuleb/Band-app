import { describe, expect, it } from 'vitest'
import { audioClip, midiClip, newProject, newTrack } from '../src/core/factory'
import { follows, playClip, playProject, playTrack, stretchedId, stretchesNeeded, stretchRatio } from '../src/core/follow'
import { setClipBeats, splitClip } from '../src/core/ops'
import { clipBeats, songEnd } from '../src/core/time'
import { stretch } from '../src/core/stretch'
import type { AudioClip } from '../src/core/types'
import { Engine, projectMessages } from '../src/engine/engine'

function song(bpm: number) {
  const p = newProject()
  p.bpm = bpm
  const t = newTrack('audio', 'Voice', 0)
  const c = audioClip(4, 'a1', 8, 'Take') // 8 s recorded at 120 bpm = 16 beats
  c.bpm = 120
  c.follow = true
  c.offset = 0.5
  c.fadeIn = 0.1
  t.clips = [c]
  p.tracks = [t]
  return { p, t, c }
}

describe('audio that follows the tempo', () => {
  it('keeps its length in beats when the tempo changes', () => {
    for (const bpm of [90, 120, 150]) {
      const { p, c } = song(bpm)
      expect(clipBeats(c, p.bpm)).toBeCloseTo(16, 9)
      expect(songEnd(p)).toBeCloseTo(20, 9)
    }
    // a region that does not follow keeps its seconds instead
    const { p, c } = song(150)
    c.follow = false
    expect(clipBeats(c, p.bpm)).toBeCloseTo(20, 9)
  })

  it('is played from a stretched copy, with its seconds scaled to the new tempo', () => {
    const { p, c } = song(150)
    expect(stretchRatio(c, 150)).toBe(1.25)
    const d = playClip(c, p.bpm) as AudioClip
    expect(d.audioId).toBe('a1~1.2500')
    expect(d.len).toBeCloseTo(6.4, 9) // 16 beats at 150 bpm
    expect(d.offset).toBeCloseTo(0.4, 9)
    expect(d.fadeIn).toBeCloseTo(0.08, 9)
    expect(d.start).toBe(4)
    // the copy is an ordinary region in real seconds: same beats, same end of song
    expect(clipBeats(d, p.bpm)).toBeCloseTo(16, 9)
    expect(songEnd(playProject(p))).toBeCloseTo(songEnd(p), 9)
    expect([...stretchesNeeded(p)]).toEqual([['a1~1.2500', { audioId: 'a1', ratio: 1.25, semis: 0 }]])
  })

  it('at its own tempo, or when it does not follow, it is played as it is', () => {
    const { p, t, c } = song(120)
    expect(playClip(c, 120)).toBe(c)
    expect(playTrack(t, 120)).toBe(t)
    expect(playProject(p)).toBe(p)
    expect(stretchesNeeded(p).size).toBe(0)
    c.follow = false
    expect(playClip(c, 150)).toBe(c)
    expect(follows(t)).toBe(false)
    const m = midiClip(0, 4, [])
    expect(playClip(m, 150)).toBe(m)
    expect(playClip(null, 150)).toBe(null)
  })

  it('the played track is worked out once for each tempo', () => {
    const { t } = song(150)
    const a = playTrack(t, 150)
    expect(a).not.toBe(t)
    expect(playTrack(t, 150)).toBe(a)
    expect(playTrack(t, 140)).not.toBe(a)
  })

  it('tiny differences in tempo are not worth a stretch, and wild ones are held to a range', () => {
    const { c } = song(120)
    expect(stretchRatio(c, 120.04)).toBe(1)
    expect(stretchRatio(c, 600)).toBe(4)
    expect(stretchRatio(c, 20)).toBe(0.25)
    expect(stretchedId('x', 0.8)).toBe('x~0.8000')
  })

  it('splitting and resizing work in beats at any tempo', () => {
    const { p, t, c } = song(150)
    const rid = splitClip(p, c.id, 12) // 8 beats into the region
    const right = t.clips.find((x) => x.id === rid) as AudioClip
    expect(clipBeats(c, p.bpm)).toBeCloseTo(8, 9)
    expect(clipBeats(right, p.bpm)).toBeCloseTo(8, 9)
    expect(right.start).toBeCloseTo(12, 9)
    expect(right.offset).toBeCloseTo(0.5 + 4, 9) // 8 beats of a 120 bpm recording are 4 s of its audio
    setClipBeats(right, 4, p.bpm)
    expect(right.len).toBeCloseTo(2, 9)
  })
})

describe('audio that follows the tempo, as it is played and exported', () => {
  it('hits recorded on the beat at 120 bpm land on the beat at 150 bpm', () => {
    const sr = 48000
    // four seconds with a hit on every beat of 120 bpm
    const x = new Float32Array(sr * 4)
    for (let b = 0; b < 8; b++) for (let i = 0; i < 900; i++) x[b * 24000 + i] += 0.8 * Math.exp(-i / 150) * Math.sin(i * 0.8)
    const p = newProject()
    p.bpm = 150
    p.loop.on = false
    const t = newTrack('audio', 'Loop', 0)
    const c = audioClip(4, 'a1', 4, 'Loop')
    c.bpm = 120
    c.follow = true
    c.fadeIn = 0
    c.fadeOut = 0
    t.clips = [c]
    p.tracks = [t]
    const play = playProject(p)
    const [need] = [...stretchesNeeded(p)]
    const engine = new Engine(sr)
    for (const m of projectMessages(play)) engine.handle(m)
    engine.handle({ t: 'audio', id: need[0], ch: stretch([x], need[1].ratio, sr), sr })
    engine.handle({ t: 'play', beat: 0 })
    const total = sr * 6
    const out = new Float32Array(total)
    const L = new Float32Array(128)
    const R = new Float32Array(128)
    for (let n = 0; n + 128 <= total; n += 128) {
      engine.process(L, R, null, null, 128)
      out.set(L, n)
    }
    const spb = (sr * 60) / 150 // 19200 samples in a beat now
    // silence before the region, which starts on beat 4
    let before = 0
    for (let i = 0; i < 4 * spb - 600; i++) before = Math.max(before, Math.abs(out[i]))
    expect(before).toBeLessThan(0.001)
    for (let b = 0; b < 8; b++) {
      const want = (4 + b) * spb
      let pk = 0
      let where = 0
      for (let i = Math.round(want - 0.05 * sr); i < want + 0.05 * sr && i < total; i++) {
        if (Math.abs(out[i]) > pk) {
          pk = Math.abs(out[i])
          where = i
        }
      }
      expect(pk, `hit ${b + 1}`).toBeGreaterThan(0.15)
      expect(Math.abs(where - want) / sr, `hit ${b + 1}`).toBeLessThan(0.016)
    }
    // and it ends when its eight beats are over
    let after = 0
    for (let i = Math.round(12 * spb + 0.05 * sr); i < total; i++) after = Math.max(after, Math.abs(out[i]))
    expect(after).toBeLessThan(0.001)
  })
})
