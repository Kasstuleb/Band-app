import { describe, expect, it } from 'vitest'
import { chain, tuneToSong } from '../src/core/chains'
import { harmonySemis } from '../src/engine/effects/harmony'
import { defaults } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

const SR = 48000
const def = getPlugin('harmony')!
const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12)

/** A voice-like tone: a fundamental with a few overtones. */
function tone(f: number, seconds: number) {
  const n = Math.round(seconds * SR)
  const b = new Float32Array(n)
  for (let i = 0; i < n; i++) for (let h = 1; h <= 4; h++) b[i] += (0.3 / h) * Math.sin((2 * Math.PI * f * h * i) / SR)
  return b
}
function run(params: Record<string, number>, input: Float32Array) {
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  const L = Float32Array.from(input)
  const R = Float32Array.from(input)
  for (let i = 0; i < L.length; i += 128) dsp.process(L, R, i, Math.min(L.length, i + 128))
  return { L, R }
}
/** How strongly a frequency is present in the last part of a buffer. */
function level(b: Float32Array, f: number, from = 0.5) {
  let re = 0
  let im = 0
  const i0 = Math.round(from * SR)
  for (let i = i0; i < b.length; i++) {
    re += b[i] * Math.cos((2 * Math.PI * f * i) / SR)
    im += b[i] * Math.sin((2 * Math.PI * f * i) / SR)
  }
  return (2 * Math.hypot(re, im)) / (b.length - i0)
}
/** The same, allowing for a voice that is a few cents off. */
const near = (b: Float32Array, f: number) => Math.max(...[-6, -4, -2, 0, 2, 4, 6].map((d) => level(b, f + d)))
/** Which of the notes around is loudest in the output. */
function loudest(b: Float32Array, lo: number, hi: number) {
  let best = lo
  let top = 0
  for (let n = lo; n <= hi; n++) {
    const l = level(b, hz(n))
    if (l > top) {
      top = l
      best = n
    }
  }
  return best
}

describe('harmony', () => {
  it('finds the third, fifth and octave inside a key', () => {
    const maj = [0, 2, 4, 5, 7, 9, 11]
    const min = [0, 2, 3, 5, 7, 8, 10]
    expect(harmonySemis(60, 2, 0, maj)).toBe(4) // C -> E
    expect(harmonySemis(62, 2, 0, maj)).toBe(3) // D -> F
    expect(harmonySemis(69, 2, 0, maj)).toBe(3) // A -> C
    expect(harmonySemis(60, 4, 0, maj)).toBe(7)
    expect(harmonySemis(71, 4, 0, maj)).toBe(6) // B -> F
    expect(harmonySemis(64, -2, 0, maj)).toBe(-4) // E -> C
    expect(harmonySemis(60, -2, 0, maj)).toBe(-3) // C -> A
    expect(harmonySemis(60, 7, 0, maj)).toBe(12)
    expect(harmonySemis(57, 2, 9, min)).toBe(3) // A minor: A -> C
    expect(harmonySemis(61, 2, 0, maj)).toBe(4) // a note outside the key leans on the one below
  })
  it('sings a third above that follows the key: minor under A, major under C', () => {
    const a = run({ dry: 0, human: 0 }, tone(hz(57), 1.2)) // A3 in C major -> C4
    expect(loudest(a.L, 55, 66)).toBe(60)
    const c = run({ dry: 0, human: 0 }, tone(hz(60), 1.2)) // C4 -> E4
    expect(loudest(c.L, 58, 69)).toBe(64)
    const fixed = run({ dry: 0, human: 0, scale: 2 }, tone(hz(57), 1.2)) // exact: always four semitones
    expect(loudest(fixed.L, 55, 66)).toBe(61)
  })
  it('keeps the lead untouched under the harmony, and is silent with both voices off', () => {
    const inp = tone(hz(60), 1)
    const off = run({ v1: 0, v2: 0 }, inp)
    let d = 0
    for (let i = 0; i < inp.length; i++) d = Math.max(d, Math.abs(off.L[i] - inp[i]))
    expect(d).toBeLessThan(1e-6)
    const on = run({}, inp)
    expect(level(on.L, hz(60))).toBeGreaterThan(0.25)
    expect(near(on.L, hz(64))).toBeGreaterThan(0.05)
    for (const v of on.L) expect(Number.isFinite(v)).toBe(true)
  })
  it('spreads two voices left and right', () => {
    const o = run({ dry: 0, v2: 8, spread: 1, human: 0 }, tone(hz(60), 1.2))
    expect(level(o.L, hz(64))).toBeGreaterThan(level(o.R, hz(64)) * 4)
    expect(level(o.R, hz(67))).toBeGreaterThan(level(o.L, hz(67)) * 4)
  })
  it('takes the key of the song when it is added', () => {
    const fx = tuneToSong(chain('Vocal: harmonies added'), { root: 9, scale: 'minor' })
    const h = fx.find((f) => f.type === 'harmony')!
    expect([h.params.key, h.params.scale]).toEqual([9, 1])
  })
})
