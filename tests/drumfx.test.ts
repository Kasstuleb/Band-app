import { describe, expect, it } from 'vitest'
import { CHAIN_PRESETS, chain, tuneToSong } from '../src/core/chains'
import { defaults } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

const SR = 48000

/** Run a signal through an effect at 120 bpm with the song playing from a beat. */
function run(id: string, params: Record<string, number>, seconds: number, gen: (i: number) => number, from = 0) {
  const def = getPlugin(id)!
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  dsp.tempo?.(120)
  const n = Math.round(seconds * SR)
  const L = Float32Array.from({ length: n }, (_, i) => gen(i))
  const R = L.slice()
  for (let i = 0; i < n; i += 128) {
    dsp.beat?.(from + i / (SR / 2))
    dsp.process(L, R, i, Math.min(n, i + 128))
  }
  return { L, R }
}
const rms = (a: Float32Array, from: number, to: number) => {
  let s = 0
  for (let i = Math.round(from * SR); i < Math.round(to * SR); i++) s += a[i] * a[i]
  return Math.sqrt(s / ((to - from) * SR))
}
/** A short click on every beat (half a second at 120 bpm). */
const beat = (i: number) => (i % (SR / 2) < 480 ? Math.sin(i * 0.13) * 0.6 : 0)

describe('stutter', () => {
  it('leaves the beat alone, then repeats the last hit in time', () => {
    // every bar (2 s), the last quarter (from 1.5 s), in sixteenths (0.125 s)
    const { L } = run('stutter', { every: 1, burst: 0, slice: 2, fade: 0 }, 2, beat)
    for (let i = 0; i < 1.5 * SR; i += 11) expect(L[i]).toBeCloseTo(beat(i), 6)
    for (const t of [1.5, 1.625, 1.75, 1.875]) {
      expect(rms(L, t, t + 0.01), String(t)).toBeGreaterThan(0.25)
      expect(rms(L, t + 0.03, t + 0.12), String(t)).toBeLessThan(0.01)
    }
  })
  it('speeds up when asked', () => {
    const { L } = run('stutter', { every: 1, burst: 0, slice: 2, fade: 0, build: 1 }, 2, beat)
    // half way through: thirty-seconds
    for (const t of [1.75, 1.8125]) expect(rms(L, t, t + 0.01), String(t)).toBeGreaterThan(0.25)
  })
  it('does nothing when the song starts in the middle of a fill, and catches the next one', () => {
    const { L } = run('stutter', { every: 1, burst: 0, slice: 2, fade: 0 }, 2.5, (i) => beat(i + SR / 4), 3.5)
    expect(rms(L, 0.13, 0.2)).toBeLessThan(0.001)
    expect(rms(L, 1.875, 1.885)).toBeGreaterThan(0.25)
  })
})

describe('slam room', () => {
  const click = (i: number) => (i < 480 ? Math.sin(i * 0.13) * 0.6 : 0)
  it('holds the room up and then shuts it', () => {
    const { L } = run('slam', { time: 400, mix: 1 }, 1.2, click)
    expect(rms(L, 0.25, 0.37)).toBeGreaterThan(rms(L, 0.05, 0.15) * 0.5)
    expect(rms(L, 0.55, 0.65)).toBeLessThan(rms(L, 0.25, 0.37) * 0.05)
  })
  it('can fade, or grow', () => {
    const fade = run('slam', { time: 400, mix: 1, shape: 1 }, 1, click).L
    const grow = run('slam', { time: 400, mix: 1, shape: 2 }, 1, click).L
    expect(rms(fade, 0.02, 0.1)).toBeGreaterThan(rms(fade, 0.3, 0.38) * 5)
    expect(rms(grow, 0.3, 0.38)).toBeGreaterThan(rms(grow, 0.02, 0.1) * 5)
  })
  it('leaves a low kick dry', () => {
    const wet = (hz: number) => rms(run('slam', { mix: 1 }, 1, (i) => (i < SR / 2 ? Math.sin((2 * Math.PI * hz * i) / SR) * 0.4 : 0)).L, 0.35, 0.5)
    expect(wet(50)).toBeLessThan(wet(600) * 0.15)
  })
})

describe('tuned ring', () => {
  it('rings in tune, at every octave and brightness', () => {
    for (const oct of [1, 3, 5])
      for (const tone of [0.2, 0.9]) {
        const { L } = run('ring', { key: 9, chord: 5, oct, tone, ring: 2, mix: 1, spread: 0 }, 1.5, (i) => (i < 24 ? 0.8 : 0))
        const from = 0.4 * SR
        const level = (hz: number) => {
          let re = 0
          let im = 0
          for (let i = 0; i < SR; i++) {
            const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SR)
            re += L[from + i] * w * Math.cos((2 * Math.PI * hz * i) / SR)
            im += L[from + i] * w * Math.sin((2 * Math.PI * hz * i) / SR)
          }
          return Math.hypot(re, im)
        }
        const root = 440 * Math.pow(2, oct - 4)
        const cents = Array.from({ length: 41 }, (_, k) => (k - 20) * 5)
        const best = cents.reduce((a, c) => (level(root * Math.pow(2, c / 1200)) > level(root * Math.pow(2, a / 1200)) ? c : a), 0)
        expect(Math.abs(best), `octave ${oct}, brightness ${tone}: ${best} cents`).toBeLessThanOrEqual(oct === 1 ? 25 : 10)
      }
  })
  it('takes the key of the song', () => {
    const [r] = tuneToSong(chain('Drums: a chord inside'), { root: 7, scale: 'major' })
    expect([r.params.key, r.params.chord]).toEqual([7, 3])
  })
})

it('the one-tap drum chains do not turn the drums up or down by much', () => {
  const chains = CHAIN_PRESETS.filter((c) => c.name.startsWith('Drums:'))
  expect(chains.length).toBeGreaterThan(8)
  for (const c of chains) {
    const n = 4 * SR
    const L = Float32Array.from({ length: n }, (_, i) => (i % (SR / 2) < 4800 ? Math.sin(i * (i % SR < SR / 2 ? 0.008 : 0.03)) * 0.4 * Math.exp(-(i % (SR / 2)) / 1500) : 0))
    const R = L.slice()
    const dry = rms(L, 0, 4)
    for (const f of c.build()) {
      const dsp = getPlugin(f.type)!.create(SR)
      for (const [k, v] of Object.entries(f.params)) dsp.set(k, v)
      dsp.tempo?.(120)
      for (let i = 0; i < n; i += 128) {
        dsp.beat?.(i / (SR / 2))
        dsp.process(L, R, i, Math.min(n, i + 128))
      }
    }
    const change = 20 * Math.log10(rms(L, 0, 4) / dry)
    expect(Math.abs(change), `${c.name}: ${change.toFixed(1)} dB`).toBeLessThan(9)
  }
})
