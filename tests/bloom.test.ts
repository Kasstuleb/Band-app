import { describe, expect, it } from 'vitest'
import { growth, strandPoint, vibratoHz } from '../src/core/bloom'

describe('the light on a held key', () => {
  it('shows nothing for an ordinary note, then grows for as long as the key is held', () => {
    expect(growth(0.3, 0.25)).toBe(0)
    expect(growth(0.6, 0.25)).toBe(0)
    let last = 0
    for (let t = 0.8; t < 4.6; t += 0.2) {
      const g = growth(t, 0.25)
      expect(g).toBeGreaterThan(last)
      last = g
    }
    expect(growth(6, 0.25)).toBe(1)
    expect(growth(60, 0.25)).toBe(1)
  })

  it('waits for a vibrato that itself starts late', () => {
    expect(growth(1.5, 0.25)).toBeGreaterThan(0)
    expect(growth(1.5, 1.5)).toBe(0)
  })

  it('goes at the speed of the vibrato, free or in time', () => {
    expect(vibratoHz({ rate: 6, sync: 0 }, 120)).toBe(6)
    expect(vibratoHz({ rate: 6, sync: 1 }, 120)).toBe(2)
    expect(vibratoHz({ rate: 6, sync: 2 }, 120)).toBe(4)
    expect(vibratoHz({ rate: 6, sync: 4 }, 120)).toBe(8)
  })

  it('leaves the key as one line and opens upwards', () => {
    const k = { grown: 1, height: 300, spread: 100, sway: 0, phase: 0, drift: 0, seed: 0 }
    expect(Math.hypot(...strandPoint(k, -1, 0))).toBe(0)
    const left = strandPoint(k, -1, 1)
    const right = strandPoint(k, 1, 1)
    expect(right[0] - left[0]).toBeCloseTo(200)
    const tip = strandPoint(k, 0, 1)[1]
    expect(tip).toBeLessThan(-250)
    expect(tip).toBeGreaterThanOrEqual(-300)
  })
})
