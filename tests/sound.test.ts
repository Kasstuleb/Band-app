import { describe, expect, it } from 'vitest'
import { DRUM_NOTES, DRUM_VOICES } from '../src/core/time'
import { Limiter } from '../src/engine/dsp/dsp'
import { defaults, type PluginDef } from '../src/engine/plugin'
import { PLUGINS, getPlugin } from '../src/engine/registry'

const SR = 48000

function play(def: PluginDef, params: Record<string, number>, notes: number[], holdSec: number, tailSec: number, data?: unknown) {
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  if (data !== undefined) dsp.data?.(data, { get: () => undefined })
  const n = Math.round((holdSec + tailSec) * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const bl = new Float32Array(128)
  const br = new Float32Array(128)
  for (const nt of notes) dsp.noteOn?.(nt, 100)
  const off = Math.round(holdSec * SR)
  let released = false
  for (let i = 0; i < n; i += 128) {
    if (!released && i >= off) {
      for (const nt of notes) dsp.noteOff?.(nt)
      released = true
    }
    bl.fill(0)
    br.fill(0)
    dsp.process(bl, br, 0, 128)
    L.set(bl.subarray(0, Math.min(128, n - i)), i)
    R.set(br.subarray(0, Math.min(128, n - i)), i)
  }
  return { L, R }
}

const stats = (b: Float32Array, from = 0, to = b.length) => {
  let peak = 0
  let sum = 0
  let finite = true
  for (let i = from; i < to; i++) {
    const v = b[i]
    if (!Number.isFinite(v)) finite = false
    const a = Math.abs(v)
    if (a > peak) peak = a
    sum += v * v
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, to - from)), finite }
}

/** Fundamental by autocorrelation. */
function pitchOf(b: Float32Array, from: number, len: number): number {
  let best = 0
  let bestLag = 0
  for (let lag = 20; lag < 2000; lag++) {
    let c = 0
    for (let i = from; i < from + len; i++) c += b[i] * b[i + lag]
    if (c > best) {
      best = c
      bestLag = lag
    }
  }
  return SR / bestLag
}

describe('instruments', () => {
  const insts = PLUGINS.filter((p) => p.kind === 'inst' && p.id !== 'probe' && p.id !== 'sampler')
  for (const def of insts) {
    it(`${def.name}: every preset makes sound, stays finite and in range`, () => {
      expect(def.presets.length).toBeGreaterThan(0)
      for (const pre of def.presets) {
        const notes = def.id === 'drums' ? [36, 38, 42] : [48, 55, 60]
        const { L, R } = play(def, pre.params, notes, 1.2, 0.3, pre.data)
        const s = stats(L)
        const r = stats(R)
        expect(s.finite && r.finite, `${pre.name} produced NaN/Infinity`).toBe(true)
        expect(Math.max(s.peak, r.peak), `${pre.name} is silent`).toBeGreaterThan(0.004)
        expect(Math.max(s.peak, r.peak), `${pre.name} is far too loud`).toBeLessThan(2.5)
      }
    })
  }

  it('the polysynth has at least 30 presets across bass, lead, pad, keys and strings', () => {
    const def = getPlugin('polysynth')!
    expect(def.presets.length).toBeGreaterThanOrEqual(30)
    const cats = new Set(def.presets.map((p) => p.cat))
    for (const c of ['Bass', 'Lead', 'Pad', 'Keys', 'Strings']) expect(cats.has(c), c).toBe(true)
  })

  it('the polysynth plays in tune (A4 = 440 Hz)', () => {
    const def = getPlugin('polysynth')!
    const { L } = play(def, { cutoff: 20000, fenv: 0 }, [69], 0.5, 0.1)
    expect(pitchOf(L, 8000, 4096)).toBeGreaterThan(437)
    expect(pitchOf(L, 8000, 4096)).toBeLessThan(443)
  })

  it('polysynth voices fall silent after release', () => {
    const def = getPlugin('polysynth')!
    const { L } = play(def, { aR: 0.2, chorus: 0 }, [60, 64, 67], 0.3, 3)
    expect(stats(L, L.length - 4800).peak).toBeLessThan(1e-4)
  })

  it('the drum machine has three kit characters and every voice sounds and decays', () => {
    const def = getPlugin('drums')!
    expect(def.presets.filter((p) => p.cat === 'Kit').length).toBeGreaterThanOrEqual(3)
    expect(new Set(def.presets.filter((p) => p.cat === 'Kit').map((p) => p.params.char)).size).toBe(3)
    for (const char of [0, 1, 2]) {
      DRUM_NOTES.forEach((note, i) => {
        const { L } = play(def, { char }, [note], 0.05, 7)
        const head = stats(L, 0, 12000)
        expect(head.finite, DRUM_VOICES[i]).toBe(true)
        expect(head.peak, `${DRUM_VOICES[i]} (character ${char}) is silent`).toBeGreaterThan(0.01)
        expect(stats(L, L.length - 2400).peak, `${DRUM_VOICES[i]} (character ${char}) never stops`).toBeLessThan(1e-3)
      })
    }
  })
})

describe('limiter', () => {
  it('never lets the output above its ceiling', () => {
    const lim = new Limiter(SR)
    const n = SR
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const burst = i > 10000 && i < 30000 ? 4 : 0.2
      L[i] = Math.sin(i * 0.05) * burst + (i === 40000 ? 6 : 0)
      R[i] = Math.sin(i * 0.031) * burst
    }
    for (let i = 0; i < n; i += 128) lim.process(L, R, i, Math.min(n, i + 128))
    expect(stats(L).peak).toBeLessThanOrEqual(lim.ceiling + 1e-6)
    expect(stats(R).peak).toBeLessThanOrEqual(lim.ceiling + 1e-6)
    // quiet passages are left alone (after the look-ahead delay)
    expect(stats(L, 2000, 9000).peak).toBeGreaterThan(0.19)
  })
})
