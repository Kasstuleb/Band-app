import { describe, expect, it } from 'vitest'
import { charDrumName, DRUM_CHARS, DRUM_IDS, drumNames } from '../src/core/drumkit'
import { DRUM_NOTES } from '../src/core/time'
import { drums } from '../src/engine/instruments/drums'
import { defaults } from '../src/engine/plugin'

const SR = 48000

function hit(params: Record<string, number>, note: number, seconds = 0.6, block = 128): Float32Array {
  const dsp = drums.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(drums), ...params })) dsp.set(k, v)
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  dsp.noteOn!(note, 100)
  for (let i = 0; i < n; i += block) dsp.process(L, R, i, Math.min(n, i + block))
  return L
}
const peak = (a: Float32Array, from = 0) => a.subarray(from).reduce((m, x) => Math.max(m, Math.abs(x)), 0)

/** What a hit sounds like, roughly: its level in ten bands, in four stretches of time, in dB below its loudest. */
function print(a: Float32Array): number[] {
  const out: number[] = []
  const edges = [0, 0.02, 0.06, 0.18, 0.6].map((s) => Math.round(s * SR))
  for (let b = 0; b < 10; b++) {
    const w = (2 * Math.PI * 50 * Math.pow(2, b * 0.82)) / SR
    const r = 1 - w * 0.4
    let y1 = 0, y2 = 0, e = 0, t = 0
    for (let i = 0; i < edges[4]; i++) {
      const y = a[i] * (1 - r) + 2 * r * Math.cos(w) * y1 - r * r * y2
      y2 = y1
      y1 = y
      e += y * y
      if (i + 1 === edges[t + 1]) {
        out.push(e / (edges[t + 1] - edges[t]))
        e = 0
        t++
      }
    }
  }
  const top = Math.max(...out)
  return out.map((x) => Math.max(-50, 10 * Math.log10(x / top + 1e-9)))
}
const apart = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length)

describe('drums that are not a drum machine', () => {
  it('every drum of every character sounds, sits at a sensible level and stops', () => {
    for (let char = 3; char < DRUM_CHARS.length; char++) {
      DRUM_NOTES.forEach((note, i) => {
        const a = hit({ char }, note, 7)
        const what = `${DRUM_CHARS[char]}: ${charDrumName(char, i)}`
        expect(a.every(Number.isFinite), what).toBe(true)
        expect(peak(a), `${what} is too quiet`).toBeGreaterThan(0.06)
        expect(peak(a), `${what} is too loud`).toBeLessThan(0.9)
        expect(peak(a, a.length - 2400), `${what} never stops`).toBeLessThan(1e-3)
      })
    }
  })

  it('stays finite and in range with every knob at either end', () => {
    for (let char = 3; char < DRUM_CHARS.length; char++)
      DRUM_NOTES.forEach((note, i) => {
        for (const [tune, decay, tone] of [[-12, 0, 0], [12, 1, 1], [12, 0, 1], [-12, 1, 0]]) {
          const id = DRUM_IDS[i]
          const a = hit({ char, [id + '_tune']: tune, [id + '_decay']: decay, [id + '_tone']: tone }, note, 0.5)
          expect(a.every(Number.isFinite)).toBe(true)
          expect(peak(a), `${DRUM_CHARS[char]} ${id} ${tune} ${decay} ${tone}`).toBeLessThan(2.5)
        }
      })
  })

  it('the new characters are further from the drum machines than the drum machines are from each other', () => {
    const prints = DRUM_CHARS.map((_, char) => DRUM_NOTES.map((n) => print(hit({ char }, n))))
    const dist = (a: number, b: number) => prints[a].reduce((s, p, i) => s + apart(p, prints[b][i]), 0) / 12
    const old = (dist(0, 1) + dist(0, 2) + dist(1, 2)) / 3
    for (let a = 3; a < DRUM_CHARS.length; a++) {
      const nearest = Math.min(...DRUM_CHARS.map((_, b) => (b === a ? Infinity : dist(a, b))))
      expect(nearest, `${DRUM_CHARS[a]} (${nearest.toFixed(1)} dB) against ${old.toFixed(1)}`).toBeGreaterThan(old)
    }
  })

  it('one drum can take its sound from another character, and goes by its name', () => {
    const plain = print(hit({ char: 0 }, 38))
    const swapped = print(hit({ char: 0, snare_src: 4 }, 38))
    const whole = print(hit({ char: 3 }, 38))
    expect(apart(swapped, whole)).toBeLessThan(3)
    expect(apart(swapped, plain)).toBeGreaterThan(5)
    // its neighbour is left alone
    expect(hit({ char: 0, snare_src: 4 }, 56)).toEqual(hit({ char: 0 }, 56))
    const names = drumNames({}, { char: 0, snare_src: 4 })
    expect(names[1]).toBe('Cajon Slap')
    expect(names[0]).toBe('Kick')
    // a recording keeps the drum's own name, a kit's own name wins
    expect(drumNames({ samples: { snare: { audioId: 'x' } } }, { char: 3 })[1]).toBe('Snare')
    expect(drumNames({ names: { snare: 'Mine' } }, { char: 3 })[1]).toBe('Mine')
  })

  it('a closed hat ends a ringing open one', () => {
    const dsp = drums.create(SR)
    for (const [k, v] of Object.entries({ ...defaults(drums), char: 4, chat_lvl: 0 })) dsp.set(k, v)
    const L = new Float32Array(SR)
    const R = new Float32Array(SR)
    dsp.noteOn!(46, 110)
    for (let i = 0; i < 9600; i += 128) dsp.process(L, R, i, i + 128)
    dsp.noteOn!(42, 110)
    for (let i = 9600; i < SR; i += 128) dsp.process(L, R, i, Math.min(SR, i + 128))
    expect(peak(L.subarray(7000, 9600))).toBeGreaterThan(0.02)
    expect(peak(L, 12000)).toBeLessThan(0.001)
  })

  it('every kit is its own: no two presets sound the same', () => {
    const kits = drums.presets.filter((p) => p.cat !== 'Recorded')
    const prints = kits.map((k) => DRUM_NOTES.map((n) => print(hit(k.params, n, 0.6))))
    for (let a = 0; a < kits.length; a++)
      for (let b = a + 1; b < kits.length; b++) {
        const d = prints[a].reduce((s, p, i) => s + apart(p, prints[b][i]), 0) / 12
        expect(d, `${kits[a].name} / ${kits[b].name}`).toBeGreaterThan(0.5)
      }
  })
})
