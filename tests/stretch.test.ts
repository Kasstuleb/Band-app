import { describe, expect, it } from 'vitest'
import { stretch } from '../src/core/stretch'

const SR = 48000

/** Strongest frequency of a stretch of sound, by counting zero crossings of a clean tone. */
function pitchOf(x: Float32Array, from: number, to: number): number {
  let n = 0
  let first = -1
  let last = -1
  for (let i = from + 1; i < to; i++) {
    if (x[i - 1] <= 0 && x[i] > 0) {
      const at = i - 1 + -x[i - 1] / (x[i] - x[i - 1])
      if (first < 0) first = at
      last = at
      n++
    }
  }
  return n > 1 ? ((n - 1) * SR) / (last - first) : 0
}

const rms = (x: Float32Array, from: number, to: number) => {
  let s = 0
  for (let i = from; i < to; i++) s += x[i] * x[i]
  return Math.sqrt(s / (to - from))
}

describe('time-stretching', () => {
  it('changes the length and keeps the pitch and the level', () => {
    const x = new Float32Array(SR * 2)
    for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR)
    for (const speed of [0.75, 0.9, 1.1, 1.25, 1.5]) {
      const [y] = stretch([x], speed, SR)
      expect(y.length, `length at ${speed}`).toBe(Math.ceil(x.length / speed))
      expect(pitchOf(y, 4800, y.length - 4800), `pitch at ${speed}`).toBeCloseTo(440, 0)
      const level = rms(y, 4800, y.length - 4800) / rms(x, 4800, x.length - 4800)
      expect(Math.abs(20 * Math.log10(level)), `level at ${speed}`).toBeLessThan(0.5)
    }
  })

  it('keeps events in time: a click every half second lands where the new tempo puts it', () => {
    const x = new Float32Array(SR * 4)
    const at = [0.5, 1, 1.5, 2, 2.5, 3, 3.5]
    // short decaying bursts over a quiet tone, like drum hits over a pad
    for (let i = 0; i < x.length; i++) x[i] = 0.02 * Math.sin((2 * Math.PI * 220 * i) / SR)
    for (const t of at) for (let i = 0; i < 1200; i++) x[Math.round(t * SR) + i] += 0.8 * Math.exp(-i / 200) * Math.sin(i * 0.9)
    for (const speed of [0.8, 1.2, 1.37]) {
      const [y] = stretch([x], speed, SR)
      for (const t of at) {
        const want = (t / speed) * SR
        // the loudest sample within 40 ms of where the click belongs
        let pk = 0
        let where = 0
        for (let i = Math.max(0, Math.round(want - 0.04 * SR)); i < Math.min(y.length, want + 0.04 * SR); i++) {
          if (Math.abs(y[i]) > pk) {
            pk = Math.abs(y[i])
            where = i
          }
        }
        expect(pk, `click at ${t} s, speed ${speed}`).toBeGreaterThan(0.3)
        expect(Math.abs(where - want) / SR, `click at ${t} s, speed ${speed}`).toBeLessThan(0.016)
      }
    }
  })

  it('starts at once: the first instant of the sound is not faded in', () => {
    const x = new Float32Array(SR)
    for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 330 * i) / SR + 1)
    const [y] = stretch([x], 1.2, SR)
    expect(rms(y, 0, 480)).toBeGreaterThan(0.25)
  })

  it('moves both channels of a stereo sound together', () => {
    const L = new Float32Array(SR)
    const R = new Float32Array(SR)
    for (let i = 0; i < SR; i++) {
      L[i] = 0.4 * Math.sin((2 * Math.PI * 300 * i) / SR)
      R[i] = 0.4 * Math.sin((2 * Math.PI * 300 * i) / SR + Math.PI / 2) // a quarter turn behind
    }
    const [l, r] = stretch([L, R], 0.85, SR)
    // the quarter turn between the channels survives: l^2 + r^2 stays at 0.16
    let worst = 0
    for (let i = 4800; i < l.length - 4800; i++) worst = Math.max(worst, Math.abs(l[i] * l[i] + r[i] * r[i] - 0.16))
    expect(worst).toBeLessThan(0.03)
  })

  it('at the same speed the sound comes back as it was', () => {
    const x = new Float32Array(1000).map((_, i) => Math.sin(i * 0.1))
    const [y] = stretch([x], 1, SR)
    expect(Array.from(y)).toEqual(Array.from(x))
    expect(y).not.toBe(x)
  })

  it('is fast enough: a minute of stereo sound in well under a minute', () => {
    const L = new Float32Array(SR * 20)
    for (let i = 0; i < L.length; i++) L[i] = Math.sin(i * 0.05) * Math.sin(i * 0.0007)
    const t0 = performance.now()
    stretch([L, L.slice()], 1.12, SR)
    const sec = (performance.now() - t0) / 1000
    expect(sec * 3).toBeLessThan(20)
  })
})
