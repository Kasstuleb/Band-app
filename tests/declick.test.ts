import { describe, expect, it } from 'vitest'
import { audioClip, newTrack } from '../src/core/factory'
import { makeEngine, newProject, render } from './helpers'

const SR = 48000
/** A low tone changes by at most this much from one sample to the next; anything well above it is heard as a click. */
const NATURAL = (0.8 * 2 * Math.PI * 100) / SR
const LIMIT = NATURAL * 6

function song(edit: (p: ReturnType<typeof newProject>, c: ReturnType<typeof audioClip>) => void = () => {}) {
  const p = newProject()
  p.bpm = 120
  p.master.limiter = false
  p.loop.on = false
  const t = newTrack('audio', 'Voice', 0)
  const c = audioClip(0, 'x', 10)
  t.clips = [c]
  p.tracks = [t]
  edit(p, c)
  const { engine } = makeEngine(p, SR)
  const ch = new Float32Array(SR * 12).map((_, i) => 0.8 * Math.sin((i * 2 * Math.PI * 100) / SR))
  engine.handle({ t: 'audio', id: 'x', ch: [ch], sr: SR })
  let prev = 0
  /** the biggest jump between two neighbouring samples over the next frames */
  const step = (frames: number) => {
    let m = 0
    for (const v of render(engine, frames).L) {
      m = Math.max(m, Math.abs(v - prev))
      prev = v
    }
    return m
  }
  return { engine, step }
}

// beats at which this tone is at the top of its wave: the worst place to cut it
const TOP = 0.505

describe('no clicks where a recording is cut', () => {
  it('stop', () => {
    const { engine, step } = song()
    engine.handle({ t: 'play', beat: 0 })
    step(12120)
    engine.handle({ t: 'stop' })
    expect(step(4800)).toBeLessThan(LIMIT)
    // and then it is silent
    expect(Math.max(...render(engine, 480).L.map(Math.abs))).toBeLessThan(1e-4)
  })

  it('play from the middle of a region, and the playhead moved while playing', () => {
    const { engine, step } = song()
    engine.handle({ t: 'play', beat: TOP })
    expect(step(4800)).toBeLessThan(LIMIT)
    engine.handle({ t: 'seek', beat: 3 + TOP })
    expect(step(4800)).toBeLessThan(LIMIT)
  })

  it('the song loop jumps back', () => {
    const { engine, step } = song((p) => void (p.loop = { on: true, start: 0, end: TOP }))
    engine.handle({ t: 'play', beat: 0 })
    expect(step(48000)).toBeLessThan(LIMIT)
  })

  it('a region that repeats itself', () => {
    const { engine, step } = song((_, c) => void (c.loop = 0.2525))
    engine.handle({ t: 'play', beat: 0 })
    expect(step(48000)).toBeLessThan(LIMIT)
  })

  it('a clip in the Clips view goes round, and is stopped', () => {
    const { engine, step } = song((p, c) => {
      c.len = 0.2525
      p.tracks[0].clips = []
      p.tracks[0].slots = [c]
    })
    const id = [...(engine as unknown as { tracks: Map<string, unknown> }).tracks.keys()][0]
    engine.handle({ t: 'launch', id, slot: 0 })
    expect(step(48000)).toBeLessThan(LIMIT)
    engine.handle({ t: 'launch', id, slot: -1, now: true })
    expect(step(4800)).toBeLessThan(LIMIT)
  })

  it('a region deleted while it plays', () => {
    const { engine, step } = song()
    engine.handle({ t: 'play', beat: 0 })
    step(12120)
    const id = [...(engine as unknown as { tracks: Map<string, unknown> }).tracks.keys()][0]
    engine.handle({ t: 'clips', id, clips: [], patterns: [], swing: 0, slots: [] })
    expect(step(4800)).toBeLessThan(LIMIT)
  })

  it('leaves what is not cut exactly as it was recorded', () => {
    const { engine } = song((_, c) => void (c.fadeIn = c.fadeOut = 0))
    engine.handle({ t: 'play', beat: 0 })
    const { L } = render(engine, 24000)
    for (let i = 600; i < 24000; i += 97) expect(L[i]).toBeCloseTo(0.8 * Math.sin((i * 2 * Math.PI * 100) / SR), 4)
  })
})
