import { describe, expect, it } from 'vitest'
import { audioClip, instTrack, midiClip, newProject, newTrack, note, patternClip } from '../src/core/factory'
import { playClip, stretchedId, stretchesNeeded } from '../src/core/follow'
import { stretchAndShift } from '../src/core/stretch'
import { guessKey, stepInKey, transpose } from '../src/core/transpose'
import type { AudioClip, MidiClip } from '../src/core/types'

const SR = 48000

function song() {
  const p = newProject()
  const keys = instTrack('polysynth', undefined, 'Keys', 0)
  keys.clips = [midiClip(0, 8, [note(0, 1, 60), note(1, 1, 64), note(5, 1, 67)]), midiClip(8, 4, [note(0, 1, 72)])]
  const drums = instTrack('drums', undefined, 'Drums', 1)
  drums.clips = [patternClip(0, 8, [0]), midiClip(8, 4, [note(0, 1, 36)])]
  const voice = newTrack('audio', 'Voice', 2)
  voice.clips = [audioClip(0, 'a', 4)]
  p.tracks = [keys, drums, voice]
  p.loop = { on: true, start: 4, end: 8 }
  return p
}
const pitches = (c: unknown) => (c as MidiClip).notes.map((n) => n.pitch)

describe('moving music up and down', () => {
  it('moves one region and nothing else', () => {
    const p = song()
    expect(transpose(p, 'region', p.tracks[0].clips[0].id, null, { semis: 12 })).toBe(null)
    expect(pitches(p.tracks[0].clips[0])).toEqual([72, 76, 79])
    expect(pitches(p.tracks[0].clips[1])).toEqual([72])
    expect((p.tracks[2].clips[0] as AudioClip).semis).toBeUndefined()
  })

  it('moves a whole track, or a whole song with its key, and leaves the drums alone', () => {
    const p = song()
    p.key = { root: 11, scale: 'minor' }
    transpose(p, 'track', null, p.tracks[0].id, { semis: -1 })
    expect(p.tracks[0].clips.map(pitches)).toEqual([[59, 63, 66], [71]])
    expect(p.key.root).toBe(11)
    transpose(p, 'song', null, null, { semis: 2 })
    expect(p.tracks[0].clips.map(pitches)).toEqual([[61, 65, 68], [73]])
    expect(pitches(p.tracks[1].clips[1])).toEqual([36])
    expect((p.tracks[2].clips[0] as AudioClip).semis).toBe(2)
    expect(p.key.root).toBe(1)
    expect(transpose(p, 'track', null, p.tracks[1].id, { semis: 1 })).toBe('nothing')
  })

  it('moves only what is inside the loop, cutting regions at its edges', () => {
    const p = song()
    expect(transpose(p, 'loop', null, null, { semis: 1 })).toBe(null)
    const clips = [...p.tracks[0].clips].sort((a, b) => a.start - b.start)
    expect(clips.map((c) => [c.start, pitches(c)])).toEqual([[0, [60, 64]], [4, [68]], [8, [72]]])
    expect(p.tracks[1].clips.length).toBe(2)
    // the second time there is nothing left to cut
    transpose(p, 'loop', null, null, { semis: 1 })
    expect(p.tracks[0].clips.length).toBe(3)
  })

  it('is all or nothing: a chord never loses its shape at the end of the keyboard', () => {
    const p = song()
    const c = p.tracks[0].clips[0] as MidiClip
    c.notes = [note(0, 1, 120), note(0, 1, 60)]
    expect(transpose(p, 'region', c.id, null, { semis: 12 })).toBe('reach')
    expect(pitches(c)).toEqual([120, 60])
    expect(transpose(p, 'region', p.tracks[2].clips[0].id, null, { semis: 13 })).toBe('reach')
  })

  it('steps through a key', () => {
    const c = { root: 0, minor: false }
    expect([60, 64, 67].map((n) => stepInKey(n, 1, c))).toEqual([62, 65, 69])
    expect([60, 64, 67].map((n) => stepInKey(n, -1, c))).toEqual([59, 62, 65])
    expect(stepInKey(60, 7, c)).toBe(72)
    expect(stepInKey(61, 1, c)).toBe(63) // C sharp stays a half step above its neighbour
    expect([57, 60, 64].map((n) => stepInKey(n, 1, { root: 9, minor: true }))).toEqual([59, 62, 65])
    expect(stepInKey(2, -2, { root: 11, minor: false })).toBe(-1)
    const p = song()
    expect(transpose(p, 'region', p.tracks[2].clips[0].id, null, { steps: 1, key: c })).toBe('audio')
  })

  it('hears which key notes are in', () => {
    const scale = (root: number, steps: number[]) => steps.map((s, i) => ({ pitch: root + s, len: i === 0 ? 3 : 1 }))
    expect(guessKey(scale(67, [0, 2, 4, 5, 7, 9, 11]))).toEqual({ root: 7, minor: false })
    expect(guessKey(scale(62, [0, 2, 3, 5, 7, 8, 10]))).toEqual({ root: 2, minor: true })
  })
})

describe('recordings played higher or lower', () => {
  const tone = (hz: number, seconds: number) => Float32Array.from({ length: seconds * SR }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / SR))
  const level = (a: Float32Array, hz: number) => {
    let s = 0
    let c = 0
    const from = Math.round(a.length * 0.25)
    const to = Math.round(a.length * 0.75)
    for (let i = from; i < to; i++) {
      s += a[i] * Math.sin((2 * Math.PI * hz * i) / SR)
      c += a[i] * Math.cos((2 * Math.PI * hz * i) / SR)
    }
    return (2 * Math.hypot(s, c)) / (to - from)
  }
  const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length)

  it('come out at the new pitch, as long and as loud as before', () => {
    for (const semis of [-12, -5, 1, 7, 12]) {
      const [y] = stretchAndShift([tone(440, 1)], 1, semis, SR)
      expect(y.length).toBe(SR)
      const at = 440 * Math.pow(2, semis / 12)
      // the level of the new note over a tenth of a second: a longer look would ask the phase to hold as well
      const mid = y.slice(SR * 0.4, SR * 0.5)
      expect(level(mid, at), String(semis)).toBeGreaterThan(0.4)
      expect(level(mid, 440), String(semis)).toBeLessThan(0.12)
      expect(rms(y)).toBeGreaterThan(0.3)
      expect(rms(y)).toBeLessThan(0.4)
    }
  })

  it('do not fold what is too high to play back down again', () => {
    const [y] = stretchAndShift([tone(15000, 0.5)], 1, 12, SR)
    expect(rms(y.slice(2000, -2000))).toBeLessThan(0.01)
  })

  it('can follow the tempo at the same time', () => {
    const [y] = stretchAndShift([tone(300, 1)], 1.25, 5, SR)
    expect(y.length).toBe(SR / 1.25)
    expect(level(y.slice(16000, 21000), 300 * Math.pow(2, 5 / 12))).toBeGreaterThan(0.4)
  })

  it('are played from a copy of their own, and stay where they are', () => {
    const p = song()
    const c = p.tracks[2].clips[0] as AudioClip
    c.semis = 3
    const d = playClip(c, p.bpm)
    expect(d.audioId).toBe(stretchedId('a', 1, 3))
    expect([d.start, d.len, d.offset]).toEqual([c.start, c.len, c.offset])
    expect([...stretchesNeeded(p)]).toEqual([[d.audioId, { audioId: 'a', ratio: 1, semis: 3 }]])
    // a region that is not moved keeps the id it always had
    expect(stretchedId('a', 1.5)).toBe('a~1.5000')
  })
})
