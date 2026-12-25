import { describe, expect, it } from 'vitest'
import { detectPitch, nearestNote } from '../src/core/pitch'

const SR = 48000
/** A plucked-string-like note: a fundamental with overtones, some of them louder than it. */
const string = (hz: number, n = 8192, second = 0.8) => {
  const b = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / SR
    b[i] = 0.3 * Math.sin(2 * Math.PI * hz * t) + 0.3 * second * Math.sin(2 * Math.PI * hz * 2 * t + 0.5) + 0.12 * Math.sin(2 * Math.PI * hz * 3 * t + 1) + 0.05 * Math.sin(2 * Math.PI * hz * 5 * t)
  }
  return b
}

describe('the tuner', () => {
  it('finds the open strings of a guitar and of a bass to within two cents', () => {
    const strings: [string, number][] = [['E', 41.2], ['A', 55], ['D', 73.42], ['G', 98], ['E', 82.41], ['A', 110], ['D', 146.83], ['G', 196], ['B', 246.94], ['E', 329.63]]
    for (const [name, hz] of strings) {
      const got = detectPitch(string(hz), SR)
      expect(Math.abs(1200 * Math.log2(got / hz)), `${name} ${hz} Hz, got ${got.toFixed(2)}`).toBeLessThan(2)
      expect(nearestNote(got).name).toBe(name)
    }
  })
  it('is not fooled by an overtone louder than the note itself', () => {
    const got = detectPitch(string(110, 8192, 2.5), SR)
    expect(Math.abs(1200 * Math.log2(got / 110))).toBeLessThan(3)
  })
  it('says how far off a string is: flat is minus, sharp is plus', () => {
    const flat = nearestNote(detectPitch(string(110 * Math.pow(2, -20 / 1200)), SR))
    const sharp = nearestNote(detectPitch(string(110 * Math.pow(2, 15 / 1200)), SR))
    expect([flat.name, flat.octave]).toEqual(['A', 2])
    expect(Math.abs(flat.cents + 20)).toBeLessThanOrEqual(2)
    expect(Math.abs(sharp.cents - 15)).toBeLessThanOrEqual(2)
  })
  it('gives nothing for silence and for noise', () => {
    expect(detectPitch(new Float32Array(8192), SR)).toBe(0)
    const noise = new Float32Array(8192)
    let s = 12345
    for (let i = 0; i < noise.length; i++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff
      noise[i] = (s / 0x7fffffff - 0.5) * 0.4
    }
    expect(detectPitch(noise, SR)).toBe(0)
  })
})
