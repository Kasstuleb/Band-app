import { describe, expect, it } from 'vitest'
import { defaults } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

const SR = 48000
const def = getPlugin('vibrato')!

function run(params: Record<string, number>, seconds: number, gen: (i: number) => number) {
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  for (let i = 0; i < n; i++) L[i] = R[i] = gen(i)
  for (let i = 0; i < n; i += 128) dsp.process(L, R, i, Math.min(n, i + 128))
  return L
}

/** How far the pitch strays from `hz`, in cents, between two times: from the gaps between upward zero crossings. */
function swing(b: Float32Array, hz: number, from: number, to: number) {
  let last = -1
  let lo = 0
  let hi = 0
  for (let i = Math.round(from * SR) + 1; i < Math.round(to * SR); i++) {
    if (b[i - 1] < 0 && b[i] >= 0) {
      const at = i - 1 + -b[i - 1] / (b[i] - b[i - 1])
      if (last >= 0) {
        const cents = 1200 * Math.log2(SR / (at - last) / hz)
        lo = Math.min(lo, cents)
        hi = Math.max(hi, cents)
      }
      last = at
    }
  }
  return { lo, hi }
}

const sine = (hz: number) => (i: number) => 0.5 * Math.sin((2 * Math.PI * hz * i) / SR)

describe('vibrato', () => {
  it('bends the pitch by the depth asked for, both ways', () => {
    const out = run({ depth: 50, rate: 5, onset: 0 }, 2, sine(440))
    const s = swing(out, 440, 1, 2)
    expect(s.hi).toBeGreaterThan(40)
    expect(s.hi).toBeLessThan(60)
    expect(s.lo).toBeLessThan(-40)
    expect(s.lo).toBeGreaterThan(-60)
  })

  it('leaves the pitch alone at no depth', () => {
    const out = run({ depth: 0, onset: 0 }, 1, sine(440))
    const s = swing(out, 440, 0.5, 1)
    expect(Math.max(s.hi, -s.lo)).toBeLessThan(1)
  })

  it('waits for the note, then comes in', () => {
    // silence, then a note at half a second
    const out = run({ depth: 60, rate: 6, onset: 1 }, 3, (i) => (i < SR / 2 ? 0 : sine(440)(i)))
    const early = swing(out, 440, 0.55, 0.8)
    const late = swing(out, 440, 2, 3)
    expect(Math.max(early.hi, -early.lo)).toBeLessThan(12)
    expect(late.hi).toBeGreaterThan(45)
  })

  it('keeps a low bass note whole', () => {
    const out = run({ depth: 35, rate: 4.2, onset: 0 }, 2, sine(55))
    let peak = 0
    for (let i = SR; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]))
    expect(peak).toBeGreaterThan(0.45)
    expect(peak).toBeLessThan(0.55)
  })

  it('goes on for as long as the note is held', () => {
    const out = run({ depth: 25, rate: 5.5, onset: 0.25 }, 12, sine(440))
    const s = swing(out, 440, 11, 12)
    expect(s.hi).toBeGreaterThan(20)
    expect(s.lo).toBeLessThan(-20)
  })
})
