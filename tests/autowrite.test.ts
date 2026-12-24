import { describe, expect, it } from 'vitest'
import { pointsAt, STEP, writePoint } from '../src/core/autowrite'
import type { AutoPoint } from '../src/core/types'

const sorted = (p: AutoPoint[]) => p.every((x, i) => i === 0 || x.t > p[i - 1].t)

describe('recording moves into an automation lane', () => {
  it('a move replaces what the lane held under it and nothing else', () => {
    // an old ramp from 0 to 1 over 16 beats
    const old: AutoPoint[] = [
      { t: 0, v: 0 },
      { t: 16, v: 1 },
    ]
    let pts = old
    let from: number | null = null
    // the knob is swept from 0.8 down to 0.2 between beats 4 and 6, written every tenth of a beat
    for (let i = 0; i <= 20; i++) {
      const now = 4 + i * 0.1
      pts = writePoint(pts, from, now, 0.8 - 0.03 * i, 0.3)
      from = now
      expect(sorted(pts)).toBe(true)
    }
    // before the move: the old ramp
    for (const b of [0, 1, 2.5, 3.9]) expect(pointsAt(pts, b)).toBeCloseTo(b / 16, 3)
    // during it: the knob
    for (let i = 0; i <= 20; i++) expect(pointsAt(pts, 4 + i * 0.1)).toBeCloseTo(0.8 - 0.03 * i, 6)
    expect(pointsAt(pts, 5.05)).toBeCloseTo(0.8 - 0.03 * 10.5, 3)
    // after the short hold at the end: the old ramp again, exactly
    for (const b of [6.3, 7, 10, 16]) expect(pointsAt(pts, b)).toBeCloseTo(b / 16, 6)
  })

  it('what playback reads just ahead of each write is the knob, not the old curve', () => {
    const old: AutoPoint[] = Array.from({ length: 161 }, (_, i) => ({ t: i * 0.1, v: i % 2 ? 0.9 : 0.1 })) // a dense zigzag
    let pts = old
    let from: number | null = null
    for (let i = 0; i < 30; i++) {
      const now = 2 + i * 0.1
      pts = writePoint(pts, from, now, 0.5, 0.3)
      from = now
      // the engine is at most one write ahead of us
      for (const d of [0, 0.03, 0.09, 0.15, 0.25]) expect(pointsAt(pts, now + d)).toBeCloseTo(0.5, 6)
    }
  })

  it('a knob held still leaves a flat line of a few points', () => {
    let pts: AutoPoint[] = [{ t: 0, v: 0.2 }]
    let from: number | null = null
    for (let i = 0; i < 200; i++) {
      const now = 1 + i * 0.05
      pts = writePoint(pts, from, now, 0.7, 0.3)
      from = now
    }
    expect(pts.length).toBeLessThanOrEqual(7)
    expect(pointsAt(pts, 0.5)).toBeCloseTo(0.2, 6)
    expect(pointsAt(pts, 5)).toBeCloseTo(0.7, 6)
    expect(pointsAt(pts, 11.5)).toBeCloseTo(0.2, 6) // back to what was there
  })

  it('a steady turn is kept as a slope with few points, close to what was played', () => {
    let pts: AutoPoint[] = [{ t: 0, v: 0 }]
    let from: number | null = null
    const knob = (b: number) => 0.1 + 0.2 * (b - 2) + 0.05 * Math.sin(b * 3) // mostly a ramp, with a wobble
    for (let i = 0; i <= 80; i++) {
      const now = 2 + i * 0.05
      pts = writePoint(pts, from, now, knob(now), 0.3)
      from = now
    }
    expect(pts.length).toBeLessThan(60)
    for (let b = 2; b <= 6; b += 0.013) expect(Math.abs(pointsAt(pts, b) - knob(b))).toBeLessThan(0.008)
  })

  it('a move that matches the lane adds no step', () => {
    const pts = writePoint([{ t: 0, v: 0.4 }], null, 3, 0.4, 0.3)
    expect(pts).toEqual([
      { t: 0, v: 0.4 },
      { t: 3, v: 0.4 },
    ])
  })

  it('when the loop jumps back the move starts again at the new place', () => {
    let pts: AutoPoint[] = [{ t: 0, v: 0 }]
    pts = writePoint(pts, null, 7.8, 0.9, 0.3)
    pts = writePoint(pts, 7.8, 7.95, 0.9, 0.3)
    pts = writePoint(pts, 7.95, 4.05, 0.6, 0.3) // wrapped from 8 to 4
    expect(sorted(pts)).toBe(true)
    expect(pointsAt(pts, 4.05)).toBeCloseTo(0.6, 6)
    expect(pointsAt(pts, 4.05 - 2 * STEP)).toBeCloseTo(0, 6)
    expect(pointsAt(pts, 7.9)).toBeCloseTo(0.9, 6)
  })

  it('values are kept inside 0..1 and beats at or after 0', () => {
    const pts = writePoint([], null, -1, 1.7, 0.3)
    expect(pts[0]).toEqual({ t: 0, v: 1 })
  })
})
