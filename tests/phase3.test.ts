import { beforeEach, describe, expect, it } from 'vitest'
import { audioClip, drawPattern, instTrack, newTrack } from '../src/core/factory'
import { DRUM_NOTES } from '../src/core/time'
import { trackMsg } from '../src/engine/engine'
import { makeEngine, midiClip, newProject, note, ons, patternClip, probeTrack, render, resetProbe } from './helpers'

beforeEach(resetProbe)
const SR = 48000
const BEAT = 24000 // samples per beat at 120 bpm

const rms = (b: Float32Array, from: number, to: number) => {
  let s = 0
  for (let i = from; i < to; i++) s += b[i] * b[i]
  return Math.sqrt(s / (to - from))
}

describe('clip launcher', () => {
  const song = () => {
    const p = newProject()
    const t = probeTrack()
    t.clips = [midiClip(0, 64, Array.from({ length: 64 }, (_, b) => note(b, 0.5, 40)))]
    t.slots = [midiClip(0, 4, [note(0, 0.5, 60), note(2, 0.5, 62)]), midiClip(0, 2, [note(0, 0.5, 72)])]
    p.tracks = [t]
    return p
  }

  it('a clip launched while the song plays starts on the next bar, to the sample, and loops', () => {
    const p = song()
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, Math.round(1.3 * BEAT))
    engine.handle({ t: 'launch', id: p.tracks[0].id, slot: 0 })
    render(engine, 12 * BEAT)
    const clip = ons().filter((e) => e.note === 60 || e.note === 62)
    expect(clip.map((e) => [e.sample / BEAT, e.note])).toEqual([[4, 60], [6, 62], [8, 60], [10, 62], [12, 60]])
    // the timeline plays until the clip takes over, and not after
    expect(ons().filter((e) => e.note === 40).map((e) => e.sample / BEAT)).toEqual([0, 1, 2, 3])
  })

  it('switching clips and stopping also wait for the bar; the timeline then comes back', () => {
    const p = song()
    const id = p.tracks[0].id
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    engine.handle({ t: 'launch', id, slot: 0, now: true })
    render(engine, Math.round(4.5 * BEAT))
    engine.handle({ t: 'launch', id, slot: 1 })
    render(engine, Math.round(5 * BEAT))
    engine.handle({ t: 'launch', id, slot: -1 })
    render(engine, Math.round(5 * BEAT))
    const seq = ons().map((e) => [e.sample / BEAT, e.note])
    expect(seq).toEqual([
      [0, 60], [2, 62], [4, 60], [6, 62], // slot 0 from beat 0, two cycles
      [8, 72], [10, 72], // slot 1 from the bar at beat 8, a 2-beat loop
      [12, 40], [13, 40], [14, 40], // stopped at the bar at beat 12: the timeline is back
    ])
  })

  it('launching with the song stopped starts playback at once', () => {
    const p = song()
    const { engine, msgs } = makeEngine(p)
    engine.handle({ t: 'launch', id: p.tracks[0].id, slot: 1, now: true })
    render(engine, 3 * BEAT)
    expect(ons().map((e) => [e.sample / BEAT, e.note])).toEqual([[0, 72], [2, 72]])
    const tick = msgs.filter((m) => m.t === 'tick').pop()
    expect(tick && tick.t === 'tick' && tick.playing).toBe(true)
    expect(tick && tick.t === 'tick' && tick.launch[p.tracks[0].id]).toBe(1)
  })

  it('drum pattern clips loop their chain in the launcher', () => {
    const p = newProject()
    const d = instTrack('drums', undefined, 'Drums', 0)
    d.inst = { id: 'probe-d', type: 'probe', params: {}, bypass: false, preset: '', adv: false }
    d.patterns = [drawPattern('A', { kick: 'x...............' }), drawPattern('B', { snare: 'x...............' })]
    d.slots = [patternClip(0, 4, [0, 1])]
    p.tracks = [d]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'launch', id: d.id, slot: 0, now: true })
    render(engine, 13 * BEAT)
    expect(ons().map((e) => [e.sample / BEAT, e.note])).toEqual([[0, DRUM_NOTES[0]], [4, DRUM_NOTES[1]], [8, DRUM_NOTES[0]], [12, DRUM_NOTES[1]]])
  })
})

describe('audio clips in the launcher', () => {
  it('an audio clip loops at its own length from the moment it starts', () => {
    const p = newProject()
    p.master.limiter = false
    const t = newTrack('audio', 'Loop', 0)
    t.slots = [audioClip(0, 'a1', 0.5, 'Click')]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    const ch = new Float32Array(24000)
    // a click 1000 samples in (the very start of a clip is faded in to avoid a pop)
    for (let i = 1000; i < 1048; i++) ch[i] = 0.9
    engine.handle({ t: 'audio', id: 'a1', ch: [ch], sr: SR })
    engine.handle({ t: 'launch', id: t.id, slot: 0, now: true })
    const { L } = render(engine, 60000)
    const starts: number[] = []
    for (let i = 1; i < L.length; i++) if (Math.abs(L[i]) > 0.2 && Math.abs(L[i - 1]) <= 0.2) starts.push(i)
    expect(starts).toEqual([1000, 25000, 49000])
  })
})

describe('automation', () => {
  const held = () => {
    const p = newProject()
    const t = instTrack('polysynth', 'Init Saw', 'Synth', 0)
    t.clips = [midiClip(0, 8, [note(0, 8, 57)])]
    p.tracks = [t]
    p.master.limiter = false
    return { p, t }
  }

  it('a volume lane fades the track', () => {
    const { p, t } = held()
    t.auto = [{ id: 'a', target: 'mix:vol', on: true, points: [{ t: 0, v: 0 }, { t: 4, v: 0.75 }] }]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const { L } = render(engine, 6 * BEAT)
    const early = rms(L, Math.round(0.4 * BEAT), Math.round(0.6 * BEAT))
    const mid = rms(L, Math.round(2.9 * BEAT), Math.round(3.1 * BEAT))
    const late = rms(L, 5 * BEAT, Math.round(5.5 * BEAT))
    expect(early).toBeLessThan(late * 0.05)
    expect(mid).toBeGreaterThan(early * 4)
    expect(mid).toBeLessThan(late * 0.8)
  })

  it('a lane that is switched off does nothing', () => {
    const { p, t } = held()
    t.auto = [{ id: 'a', target: 'mix:vol', on: false, points: [{ t: 0, v: 0 }, { t: 4, v: 0 }] }]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const { L } = render(engine, 2 * BEAT)
    expect(rms(L, BEAT, 2 * BEAT)).toBeGreaterThan(0.01)
  })

  it('a lane can move any plugin parameter, here the filter of the synth', () => {
    const { p, t } = held()
    const bright = (b: Float32Array, from: number, to: number) => {
      let d = 0
      let s = 0
      for (let i = from + 1; i < to; i++) {
        d += (b[i] - b[i - 1]) ** 2
        s += b[i] * b[i]
      }
      return d / s
    }
    t.auto = [{ id: 'a', target: `${t.inst!.id}:cutoff`, on: true, points: [{ t: 0, v: 0.1 }, { t: 2, v: 0.1 }, { t: 6, v: 1 }] }]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const { L } = render(engine, 8 * BEAT)
    const dark = bright(L, BEAT, 2 * BEAT)
    const open = bright(L, 7 * BEAT, 8 * BEAT)
    expect(open).toBeGreaterThan(dark * 20)
  })

  it('pan automation moves the sound from left to right', () => {
    const { p, t } = held()
    t.auto = [{ id: 'a', target: 'mix:pan', on: true, points: [{ t: 0, v: 0 }, { t: 4, v: 1 }] }]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const { L, R } = render(engine, 5 * BEAT)
    expect(rms(L, 2400, 9600)).toBeGreaterThan(rms(R, 2400, 9600) * 5)
    expect(rms(R, Math.round(4.5 * BEAT), 5 * BEAT)).toBeGreaterThan(rms(L, Math.round(4.5 * BEAT), 5 * BEAT) * 5)
  })

  it('removing a lane gives the fader back its own value', () => {
    const { p, t } = held()
    t.auto = [{ id: 'a', target: 'mix:vol', on: true, points: [{ t: 0, v: 0 }] }]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const quiet = render(engine, 2 * BEAT).L
    expect(rms(quiet, BEAT, 2 * BEAT)).toBeLessThan(1e-4)
    t.auto = []
    engine.handle(trackMsg(t))
    const loud = render(engine, 2 * BEAT).L
    expect(rms(loud, BEAT, 2 * BEAT)).toBeGreaterThan(0.01)
  })
})
