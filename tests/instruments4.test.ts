import { describe, expect, it } from 'vitest'
import { defaults, type PluginDSP } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

const SR = 48000

export function make(id: string, params: Record<string, number> = {}): PluginDSP {
  const def = getPlugin(id)!
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  return dsp
}
export function preset(id: string, name: string, more: Record<string, number> = {}): PluginDSP {
  const def = getPlugin(id)!
  const p = def.presets.find((x) => x.name === name)
  if (!p) throw new Error('no preset ' + name)
  return make(id, { ...p.params, ...more })
}

/** Render with a list of [time in seconds, note, velocity (0 = off)] events. */
export function run(dsp: PluginDSP, events: [number, number, number][], seconds: number) {
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const bl = new Float32Array(128)
  const br = new Float32Array(128)
  const ev = events.map((e) => ({ at: Math.round(e[0] * SR), note: e[1], vel: e[2] })).sort((a, b) => a.at - b.at)
  let k = 0
  for (let i = 0; i < n; i += 128) {
    while (k < ev.length && ev[k].at <= i) {
      if (ev[k].vel > 0) dsp.noteOn?.(ev[k].note, ev[k].vel)
      else dsp.noteOff?.(ev[k].note)
      k++
    }
    bl.fill(0)
    br.fill(0)
    dsp.process(bl, br, 0, 128)
    L.set(bl.subarray(0, Math.min(128, n - i)), i)
    R.set(br.subarray(0, Math.min(128, n - i)), i)
  }
  return { L, R }
}

export const peak = (b: Float32Array, from = 0, to = b.length) => {
  let m = 0
  for (let i = Math.round(from); i < Math.round(to); i++) m = Math.max(m, Math.abs(b[i]))
  return m
}
export const rms = (b: Float32Array, from = 0, to = b.length) => {
  let s = 0
  for (let i = Math.round(from); i < Math.round(to); i++) s += b[i] * b[i]
  return Math.sqrt(s / (Math.round(to) - Math.round(from)))
}
/** Strength of one frequency in a stretch of sound (Goertzel). */
export function tone(b: Float32Array, hz: number, from: number, to: number): number {
  const w = (2 * Math.PI * hz) / SR
  const c = 2 * Math.cos(w)
  let s1 = 0
  let s2 = 0
  for (let i = Math.round(from); i < Math.round(to); i++) {
    const s0 = b[i] + c * s1 - s2
    s2 = s1
    s1 = s0
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / (Math.round(to) - Math.round(from))
}
export const clean = (b: Float32Array) => b.every((x) => Number.isFinite(x))
const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12)

describe('keyboards', () => {
  const def = getPlugin('keys')!

  it('has pianos, electric pianos, plucked keys and mallets: more than twenty sounds', () => {
    expect(def.presets.length).toBeGreaterThanOrEqual(20)
    expect(new Set(def.presets.map((p) => p.cat))).toEqual(new Set(['Piano', 'Electric piano', 'Plucked keys', 'Mallets']))
    for (const p of def.presets) for (const k of Object.keys(p.params)) expect(def.params.some((d) => d.id === k), `${p.name}: ${k}`).toBe(true)
  })

  it('every sound plays in tune, at a sane level, and ends', () => {
    for (const p of def.presets) {
      const dsp = make('keys', p.params)
      const oct = p.params.oct ?? 0
      const rings = (p.params.ring ?? 0) >= 0.5
      const { L, R } = run(dsp, [[0.01, 69, 100], [0.6, 69, 0]], rings ? 16 : 9)
      expect(clean(L) && clean(R), p.name).toBe(true)
      const pk = Math.max(peak(L), peak(R))
      expect(pk, `${p.name} level`).toBeGreaterThan(0.03)
      expect(pk, `${p.name} level`).toBeLessThan(0.9)
      // the A that was played is stronger than its neighbours a semitone either side
      const f = hz(69 + 12 * oct)
      const here = tone(L, f, 0.03 * SR, 0.4 * SR)
      expect(here, `${p.name} pitch`).toBeGreaterThan(tone(L, f * 1.0595, 0.03 * SR, 0.4 * SR) * 3)
      expect(here, `${p.name} pitch`).toBeGreaterThan(tone(L, f / 1.0595, 0.03 * SR, 0.4 * SR) * 3)
      // and it has gone quiet by the end
      expect(peak(L, L.length - 4800), `${p.name} ends`).toBeLessThan(0.002)
    }
  })

  it('a harder touch is louder and brighter', () => {
    for (const name of ['Concert Grand', 'Classic Tine Electric Piano', 'Vibraphone, Motor Off']) {
      const soft = run(preset('keys', name), [[0.01, 60, 30]], 0.5).L
      const hard = run(preset('keys', name), [[0.01, 60, 120]], 0.5).L
      expect(rms(hard), name).toBeGreaterThan(rms(soft) * 2)
      const f = hz(60)
      const bright = (b: Float32Array) => (tone(b, f * 3, 480, 0.3 * SR) + tone(b, f * 4, 480, 0.3 * SR) + tone(b, f * 2, 480, 0.3 * SR)) / tone(b, f, 480, 0.3 * SR)
      if (name !== 'Vibraphone, Motor Off') expect(bright(hard), `${name} brighter`).toBeGreaterThan(bright(soft) * 1.25)
    }
  })

  it('a piano note dies away while the key is held, low notes ring longer, and letting go damps it', () => {
    const held = run(preset('keys', 'Concert Grand'), [[0.01, 60, 100]], 6).L
    expect(rms(held, 5 * SR, 6 * SR)).toBeLessThan(rms(held, 0.1 * SR, 0.5 * SR) * 0.25)
    expect(rms(held, 5 * SR, 6 * SR)).toBeGreaterThan(0.0005)
    const low = run(preset('keys', 'Concert Grand'), [[0.01, 36, 100]], 4).L
    const high = run(preset('keys', 'Concert Grand'), [[0.01, 96, 100]], 4).L
    expect(rms(low, 3 * SR, 4 * SR) / rms(low, 0.05 * SR, 0.3 * SR)).toBeGreaterThan((rms(high, 3 * SR, 4 * SR) / rms(high, 0.05 * SR, 0.3 * SR)) * 5)
    const let_go = run(preset('keys', 'Concert Grand'), [[0.01, 60, 100], [0.5, 60, 0]], 2).L
    expect(rms(let_go, 1.5 * SR, 2 * SR)).toBeLessThan(rms(held, 1.5 * SR, 2 * SR) * 0.02)
  })

  it('a grand piano is slightly sharp in its upper partials, as stiff strings are', () => {
    const b = run(preset('keys', 'Concert Grand', { detune: 0 }), [[0.01, 48, 110]], 1).L
    const f = hz(48)
    // the tenth partial sits above ten times the fundamental
    let best = 0
    let at = 0
    for (let r = 9.9; r <= 10.5; r += 0.01) {
      const e = tone(b, f * r, 0.02 * SR, 0.6 * SR)
      if (e > best) {
        best = e
        at = r
      }
    }
    expect(at).toBeGreaterThan(10.02)
    expect(at).toBeLessThan(10.4)
  })

  it('Bark bends the electric piano tone: more second harmonic', () => {
    const f = hz(57)
    const h2 = (drive: number) => {
      const b = run(preset('keys', 'Classic Tine Electric Piano', { drive }), [[0.01, 57, 110]], 0.6).L
      return tone(b, f * 2, 0.05 * SR, 0.5 * SR) / tone(b, f, 0.05 * SR, 0.5 * SR)
    }
    expect(h2(1)).toBeGreaterThan(h2(0) * 2)
  })

  it('tremolo moves an electric piano between the speakers', () => {
    const { L, R } = run(preset('keys', 'Tremolo Tine Piano', { tremr: 4, width: 0 }), [[0.01, 60, 100]], 1)
    let swings = 0
    let side = 0
    for (let i = 4800; i < SR; i += 480) {
      const s = rms(L, i, i + 480) > rms(R, i, i + 480) ? 1 : -1
      if (s !== side) swings++
      side = s
    }
    expect(swings).toBeGreaterThanOrEqual(6)
  })

  it('many notes at once, and the same key hammered, stay in bounds', () => {
    const chord: [number, number, number][] = []
    for (let i = 0; i < 40; i++) chord.push([0.01 + i * 0.01, 36 + i * 2, 127])
    const a = run(preset('keys', 'Bright Pop Piano'), chord, 1.5)
    expect(clean(a.L)).toBe(true)
    expect(Math.max(peak(a.L), peak(a.R))).toBeLessThan(4)
    const rep: [number, number, number][] = []
    for (let i = 0; i < 40; i++) rep.push([0.01 + i * 0.05, 60, 127])
    const b = run(preset('keys', 'Concert Grand'), rep, 2.5)
    expect(Math.max(peak(b.L), peak(b.R))).toBeLessThan(1.2)
  })

  it('low keys sit to the left and high keys to the right', () => {
    const low = run(preset('keys', 'Concert Grand', { width: 1 }), [[0.01, 30, 100]], 0.4)
    const high = run(preset('keys', 'Concert Grand', { width: 1 }), [[0.01, 96, 100]], 0.4)
    expect(rms(low.L)).toBeGreaterThan(rms(low.R) * 1.3)
    expect(rms(high.R)).toBeGreaterThan(rms(high.L) * 1.3)
  })
})

describe('guitars and basses', () => {
  const def = getPlugin('pluck')!

  it('has acoustic and electric guitars, basses and other strings', () => {
    expect(def.presets.length).toBeGreaterThanOrEqual(14)
    expect(new Set(def.presets.map((p) => p.cat))).toEqual(new Set(['Acoustic guitar', 'Electric guitar', 'Bass', 'Other strings']))
    for (const p of def.presets) for (const k of Object.keys(p.params)) expect(def.params.some((d) => d.id === k), `${p.name}: ${k}`).toBe(true)
  })

  it('every sound plays at a sane level and ends', () => {
    for (const p of def.presets) {
      const dsp = make('pluck', p.params)
      const { L, R } = run(dsp, [[0.01, 57, 100], [0.5, 57, 0]], 30)
      expect(clean(L) && clean(R), p.name).toBe(true)
      const pk = Math.max(peak(L), peak(R))
      expect(pk, `${p.name} level`).toBeGreaterThan(0.05)
      expect(pk, `${p.name} level`).toBeLessThan(1.1)
      expect(peak(L, L.length - 4800), `${p.name} ends`).toBeLessThan(0.002)
    }
  })

  it('strings are in tune across the neck, to within a few cents', () => {
    for (const name of ['Steel-String Acoustic', 'Nylon Guitar', 'Clean Electric, Neck', 'Fingered Bass', 'Banjo']) {
      const oct = def.presets.find((p) => p.name === name)!.params.oct ?? 0
      for (const note of [45, 57, 69, 81]) {
        const b = run(preset('pluck', name, { ring: 1, body: 0 }), [[0.01, note, 100]], 1.6).L
        const f = hz(note + 12 * oct)
        let best = 0
        let cents = 0
        for (let c = -60; c <= 60; c += 2) {
          const e = tone(b, f * Math.pow(2, c / 1200), 0.05 * SR, 1.55 * SR)
          if (e > best) {
            best = e
            cents = c
          }
        }
        expect(Math.abs(cents), `${name}, note ${note}: ${cents} cents`).toBeLessThanOrEqual(8)
      }
    }
  })

  it('a pluck is bright at first and mellows as it rings, and a harder pluck is brighter', () => {
    const b = run(preset('pluck', 'Steel-String Acoustic', { ring: 1, body: 0 }), [[0.01, 52, 110]], 3).L
    const f = hz(52)
    const high = (from: number, to: number) => (tone(b, f * 5, from * SR, to * SR) + tone(b, f * 6, from * SR, to * SR) + tone(b, f * 7, from * SR, to * SR)) / tone(b, f, from * SR, to * SR)
    expect(high(0.02, 0.3)).toBeGreaterThan(high(2, 2.9) * 2)
    const soft = run(preset('pluck', 'Steel-String Acoustic', { body: 0 }), [[0.01, 52, 30]], 0.4).L
    const hard = run(preset('pluck', 'Steel-String Acoustic', { body: 0 }), [[0.01, 52, 125]], 0.4).L
    const hi = (x: Float32Array) => (tone(x, f * 6, 480, 0.3 * SR) + tone(x, f * 9, 480, 0.3 * SR)) / tone(x, f, 480, 0.3 * SR)
    expect(rms(hard)).toBeGreaterThan(rms(soft) * 2)
    expect(hi(hard)).toBeGreaterThan(hi(soft) * 1.3)
  })

  it('letting go damps the string, a muted guitar is short, and a bass rings longer than a banjo', () => {
    const held = run(preset('pluck', 'Steel-String Acoustic'), [[0.01, 57, 100]], 1.5).L
    const let_go = run(preset('pluck', 'Steel-String Acoustic'), [[0.01, 57, 100], [0.3, 57, 0]], 1.5).L
    expect(rms(let_go, 1 * SR, 1.5 * SR)).toBeLessThan(rms(held, 1 * SR, 1.5 * SR) * 0.05)
    const mute = run(preset('pluck', 'Palm Mute'), [[0.01, 52, 100]], 1).L
    expect(rms(mute, 0.5 * SR, 1 * SR)).toBeLessThan(rms(mute, 0.01 * SR, 0.1 * SR) * 0.05)
    const bass = run(preset('pluck', 'Fingered Bass'), [[0.01, 52, 100]], 2).L
    const banjo = run(preset('pluck', 'Banjo'), [[0.01, 52, 100]], 2).L
    expect(rms(bass, 1.5 * SR, 2 * SR) / rms(bass, 0.02 * SR, 0.2 * SR)).toBeGreaterThan((rms(banjo, 1.5 * SR, 2 * SR) / rms(banjo, 0.02 * SR, 0.2 * SR)) * 3)
  })

  it('where the string is plucked changes its tone: at the middle the even harmonics go', () => {
    const f = hz(52)
    const even = (pos: number) => {
      const b = run(preset('pluck', 'Clean Electric, Neck', { pos }), [[0.01, 52, 100]], 0.5).L
      return tone(b, f * 2, 480, 0.4 * SR) / tone(b, f, 480, 0.4 * SR)
    }
    expect(even(0.5)).toBeLessThan(even(0.12) * 0.4)
  })

  it('a twelve-string plays pairs of strings, and many notes or a hammered string stay in bounds', () => {
    // plucked at its middle a string has no octave harmonic of its own, so what is heard there is the second string
    const one = run(preset('pluck', 'Twelve-String', { body: 0, pos: 0.5, double: 0 }), [[0.01, 52, 100]], 0.5).L
    const twelve = run(preset('pluck', 'Twelve-String', { body: 0, pos: 0.5 }), [[0.01, 52, 100]], 0.5).L
    const f = hz(52)
    expect(tone(twelve, f * 2, 480, 0.4 * SR) / tone(twelve, f, 480, 0.4 * SR)).toBeGreaterThan((tone(one, f * 2, 480, 0.4 * SR) / tone(one, f, 480, 0.4 * SR)) * 3)
    const many: [number, number, number][] = []
    for (let i = 0; i < 40; i++) many.push([0.01 + i * 0.02, 40 + i, 127])
    const a = run(preset('pluck', 'Bright Strummer'), many, 2)
    expect(clean(a.L)).toBe(true)
    expect(Math.max(peak(a.L), peak(a.R))).toBeLessThan(5)
    const rep: [number, number, number][] = []
    for (let i = 0; i < 50; i++) rep.push([0.01 + i * 0.04, 52, 127])
    const b = run(preset('pluck', 'Steel-String Acoustic'), rep, 2.5)
    expect(Math.max(peak(b.L), peak(b.R))).toBeLessThan(1.6)
  })
})
