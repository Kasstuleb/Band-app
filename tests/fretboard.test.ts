import { describe, expect, it } from 'vitest'
import { fretAt, fretCount, openStrings, penLean, penSwell, penVelocity, slideBend, SLIDES, strumVelocity, SWELLS, tuningFor } from '../src/core/fretboard'
import { detectPitch } from '../src/core/pitch'
import { newPlugin } from '../src/core/factory'
import { defaults, type PluginDSP } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'
import { BLOCK } from '../src/engine/engine'
import { makeEngine, newProject, probeTrack, render } from './helpers'

const SR = 48000
const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12)
const cents = (a: number, b: number) => 1200 * Math.log2(a / b)

function make(id: string, params: Record<string, number> = {}): PluginDSP {
  const def = getPlugin(id)!
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  return dsp
}
const preset = (id: string, name: string) => make(id, getPlugin(id)!.presets.find((x) => x.name === name)!.params)
/** Render on from where the instrument is. */
function run(dsp: PluginDSP, _events: never[], seconds: number) {
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  for (let i = 0; i < n; i += 128) dsp.process(L, R, i, Math.min(n, i + 128))
  return { L, R }
}
const rms = (b: Float32Array, from = 0, to = b.length) => {
  let s = 0
  for (let i = Math.round(from); i < Math.round(to); i++) s += b[i] * b[i]
  return Math.sqrt(s / (Math.round(to) - Math.round(from)))
}

/** Render on from where the instrument is, and say what pitch the last stretch of it has. */
function pitchAfter(dsp: PluginDSP, seconds: number) {
  const out = run(dsp, [], seconds)
  return detectPitch(out.L.subarray(out.L.length - 8192), SR)
}

describe('the strings view: how an instrument is strung', () => {
  it('a guitar has six strings, a bass four in fourths, bowed strings four in fifths', () => {
    expect(tuningFor(newPlugin('pluck', 'Steel-String Acoustic')).open).toEqual([40, 45, 50, 55, 59, 64])
    expect(tuningFor(newPlugin('pluck', 'Fingered Bass')).open).toEqual([40, 45, 50, 55])
    expect(tuningFor(newPlugin('pluck', 'Upright Bass')).open).toHaveLength(4)
    expect(tuningFor(newPlugin('strings')).open).toEqual([55, 62, 69, 76])
    expect(tuningFor(newPlugin('polysynth')).open).toHaveLength(6)
    expect(tuningFor(null).open).toHaveLength(6)
  })
  it('the octave buttons move every string, and never off the ends of what can be played', () => {
    const g = tuningFor(null)
    expect(openStrings(g, 3, 12)).toEqual(g.open)
    expect(openStrings(g, 4, 12)).toEqual(g.open.map((n) => n + 12))
    for (let o = 0; o <= 7; o++) {
      const open = openStrings(g, o, 12)
      expect(Math.min(...open)).toBeGreaterThanOrEqual(0)
      expect(Math.max(...open) + 12).toBeLessThanOrEqual(127)
    }
  })
  it('as many frets as fingers fit: an octave on an iPad, fewer on a phone', () => {
    expect(fretCount(1180, 56)).toBe(12)
    expect(fretCount(390, 44)).toBe(6)
    expect(fretCount(120, 44)).toBe(3)
  })
  it('a touch on the nut is the open string, and each fret after it a semitone', () => {
    expect(fretAt(10, 50, 80, 12)).toBe(0)
    expect(fretAt(51, 50, 80, 12)).toBe(1)
    expect(fretAt(50 + 80 * 4 + 5, 50, 80, 12)).toBe(5)
    expect(fretAt(5000, 50, 80, 12)).toBe(12)
  })
})

describe('the strings view: fingers and pen', () => {
  it('a finger that wobbles where it came down stays in tune; a slide lands in tune on every fret', () => {
    expect(slideBend(0)).toBe(0)
    expect(slideBend(0.15)).toBe(0)
    expect(slideBend(-0.19)).toBe(0)
    expect(slideBend(2)).toBe(2)
    expect(slideBend(2.1)).toBe(2)
    expect(slideBend(-3.12)).toBe(-3)
  })
  it('between frets the pitch moves smoothly, with no jump anywhere', () => {
    let last = slideBend(-3)
    for (let d = -3; d <= 3; d += 0.01) {
      const b = slideBend(d)
      expect(b).toBeGreaterThanOrEqual(last - 1e-9)
      expect(b - last).toBeLessThan(0.03)
      last = b
    }
    expect(slideBend(0.5)).toBeCloseTo(0.5, 5)
  })
  it('a pen pressed harder plucks harder and swells louder', () => {
    expect(penVelocity(0.05)).toBeLessThan(penVelocity(0.3))
    expect(penVelocity(0.3)).toBeLessThan(penVelocity(0.6))
    expect(penVelocity(0)).toBeGreaterThanOrEqual(1)
    expect(penVelocity(1)).toBe(127)
    expect(penSwell(0.05)).toBeLessThan(penSwell(0.4))
    expect(penSwell(1)).toBe(1)
    expect(penSwell(0)).toBeGreaterThan(0.2)
  })
  it('a faster strum is louder, within what a note can be', () => {
    expect(strumVelocity(0.2)).toBeLessThan(strumVelocity(1.5))
    expect(strumVelocity(50)).toBeLessThanOrEqual(127)
    expect(strumVelocity(0)).toBeGreaterThan(40)
  })
  it('a pen held as for writing adds no vibrato; laid flat it adds all of it', () => {
    expect(penLean(0, 0)).toBe(0)
    expect(penLean(25, 25)).toBe(0)
    expect(penLean(40, 0)).toBe(0)
    expect(penLean(60, 0)).toBeGreaterThan(0.4)
    expect(penLean(0, -75)).toBe(1)
    expect(penLean(55, 55)).toBeGreaterThan(penLean(55, 0))
  })
})

describe('the strings view: what the instruments do with a slide and with pressure', () => {
  it('every instrument said to slide or swell has a way to be touched', () => {
    for (const id of [...SLIDES, ...SWELLS]) expect(typeof getPlugin(id)!.create(SR).touch, id).toBe('function')
  })
  it('a plucked string slid up two frets sounds two semitones higher, and back down it is in tune again', () => {
    const dsp = preset('pluck', 'Steel-String Acoustic')
    dsp.noteOn!(57, 100)
    expect(Math.abs(cents(pitchAfter(dsp, 0.4), hz(57)))).toBeLessThan(8)
    dsp.touch!(57, 2, 1)
    expect(Math.abs(cents(pitchAfter(dsp, 0.4), hz(59)))).toBeLessThan(8)
    dsp.touch!(57, 0, 1)
    expect(Math.abs(cents(pitchAfter(dsp, 0.4), hz(57)))).toBeLessThan(8)
  })
  it('a slid string rings on about as long as one that was plucked at that fret', () => {
    const slid = preset('pluck', 'Steel-String Acoustic')
    slid.noteOn!(50, 100)
    slid.touch!(50, 5, 1)
    const plain = preset('pluck', 'Steel-String Acoustic')
    plain.noteOn!(55, 100)
    const a = run(slid, [], 1.5)
    const b = run(plain, [], 1.5)
    const left = (x: Float32Array) => rms(x, SR * 1.2, SR * 1.5) / rms(x, SR * 0.1, SR * 0.4)
    expect(left(a.L) / left(b.L)).toBeGreaterThan(0.4)
    expect(left(a.L) / left(b.L)).toBeLessThan(2.5)
  })
  it('a string plucked again after a slide starts in tune', () => {
    const dsp = preset('pluck', 'Nylon Guitar')
    dsp.noteOn!(57, 100)
    dsp.touch!(57, 3, 1)
    run(dsp, [], 0.2)
    dsp.noteOn!(57, 100)
    expect(Math.abs(cents(pitchAfter(dsp, 0.4), hz(57)))).toBeLessThan(8)
  })
  it('the string machine slides too, and a lighter pen makes it quieter', () => {
    const dsp = make('strings', { ens: 0, atk: 0.01, bass: 0, violin: 0, cello: 1 })
    dsp.noteOn!(69, 100)
    expect(Math.abs(cents(pitchAfter(dsp, 0.5), hz(69)))).toBeLessThan(8)
    dsp.touch!(69, -2, 1)
    expect(Math.abs(cents(pitchAfter(dsp, 0.5), hz(67)))).toBeLessThan(8)
    const full = run(dsp, [], 0.5)
    dsp.touch!(69, -2, 0.3)
    run(dsp, [], 0.5)
    const soft = run(dsp, [], 0.5)
    expect(rms(soft.L) / rms(full.L)).toBeGreaterThan(0.2)
    expect(rms(soft.L) / rms(full.L)).toBeLessThan(0.45)
    // the same key played again is at full strength
    dsp.noteOff!(69)
    run(dsp, [], 2)
    dsp.noteOn!(69, 100)
    run(dsp, [], 0.5)
    const again = run(dsp, [], 0.5)
    expect(rms(again.L) / rms(full.L)).toBeGreaterThan(0.9)
  })
  it('a synth note follows the finger', () => {
    const dsp = make('polysynth', { o2lvl: 0, sublvl: 0, univ: 1, chorus: 0, lfopitch: 0 })
    dsp.noteOn!(60, 100)
    run(dsp, [], 0.3)
    dsp.touch!(60, 1, 1)
    expect(Math.abs(cents(pitchAfter(dsp, 0.4), hz(61)))).toBeLessThan(8)
  })
  it('a touch on a key that is not sounding does nothing', () => {
    for (const id of SLIDES) {
      const dsp = make(id)
      dsp.touch!(60, 4, 0.5)
      const out = run(dsp, [], 0.1)
      expect(rms(out.L), id).toBe(0)
    }
  })
})

describe('the strings view: through the engine', () => {
  it('a bend sent together with its note reaches the instrument after the note has begun', () => {
    const log: string[] = []
    const p = newProject()
    const t = probeTrack()
    p.tracks = [t]
    const { engine } = makeEngine(p)
    // listen in on the probe
    const dsp = (engine as unknown as { tracks: Map<string, { inst: { dsp: PluginDSP } }> }).tracks.get(t.id)!.inst.dsp
    const on = dsp.noteOn!.bind(dsp)
    dsp.noteOn = (n, v) => (log.push('on ' + n), on(n, v))
    dsp.touch = (n, b, pr) => void log.push(`touch ${n} ${b} ${pr}`)
    engine.handle({ t: 'touch', id: t.id, note: 60, bend: 1.5, press: 0.5 })
    engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
    render(engine, BLOCK)
    expect(log).toEqual(['on 60', 'touch 60 1.5 0.5'])
    engine.handle({ t: 'touch', id: t.id, note: 60, bend: 2, press: 1 })
    render(engine, BLOCK)
    expect(log[2]).toBe('touch 60 2 1')
    // nothing waits around for a later block
    render(engine, BLOCK)
    expect(log).toHaveLength(3)
  })
})
