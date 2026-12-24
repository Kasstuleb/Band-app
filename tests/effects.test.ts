import { describe, expect, it } from 'vitest'
import { newProject, instTrack, midiClip, note } from './helpers'
import { makeEngine, render } from './helpers'
import { defaults, type PluginDef } from '../src/engine/plugin'
import { effects, getPlugin } from '../src/engine/registry'
import { newPlugin } from '../src/core/factory'
import { CHAIN_PRESETS } from '../src/core/chains'

const SR = 48000

/** Run a mono test signal through an effect. gen(t) gives the input sample. */
function run(def: PluginDef, params: Record<string, number>, seconds: number, gen: (i: number) => number, bpm = 120) {
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  dsp.tempo?.(bpm)
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const bl = new Float32Array(128)
  const br = new Float32Array(128)
  for (let i = 0; i < n; i += 128) {
    const m = Math.min(128, n - i)
    for (let j = 0; j < m; j++) bl[j] = br[j] = gen(i + j)
    dsp.process(bl, br, 0, m)
    L.set(bl.subarray(0, m), i)
    R.set(br.subarray(0, m), i)
  }
  return { L, R }
}
const peak = (b: Float32Array, from = 0, to = b.length) => {
  let p = 0
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(b[i]))
  return p
}
const rms = (b: Float32Array, from = 0, to = b.length) => {
  let s = 0
  for (let i = from; i < to; i++) s += b[i] * b[i]
  return Math.sqrt(s / (to - from))
}
const sine = (hz: number, amp = 0.5) => (i: number) => Math.sin((2 * Math.PI * hz * i) / SR) * amp
const burst = (hz: number, onSec: number, amp = 0.5) => (i: number) => (i < onSec * SR ? Math.sin((2 * Math.PI * hz * i) / SR) * amp : 0)
const sec = (s: number) => Math.round(s * SR)

describe('every effect', () => {
  it('there are the effects the plan asks for', () => {
    const ids = effects().map((e) => e.id)
    for (const id of ['eq', 'compressor', 'gate', 'limiter', 'chorus', 'phaser', 'flanger', 'tremolo', 'tapedelay', 'plate', 'spring', 'overdrive', 'fuzz', 'bitcrusher', 'amp', 'deesser', 'doubler']) expect(ids, id).toContain(id)
  })
  for (const def of effects()) {
    it(`${def.name}: every preset stays finite and bounded, and falls silent after the input stops`, () => {
      for (const pre of def.presets) {
        const { L, R } = run(def, pre.params, 14, burst(220, 1, 0.6))
        for (const b of [L, R]) {
          let finite = true
          for (let i = 0; i < b.length; i += 7) if (!Number.isFinite(b[i])) finite = false
          expect(finite, `${pre.name} produced NaN/Infinity`).toBe(true)
          expect(peak(b), `${pre.name} is far too loud`).toBeLessThan(4)
          expect(peak(b, sec(13.5)), `${pre.name} never falls silent`).toBeLessThan(2e-3)
        }
        if (def.id !== 'gate') expect(peak(L, 0, sec(1)), `${pre.name} passes no signal`).toBeGreaterThan(0.01)
      }
    })
  }
})

describe('effect behaviour', () => {
  it('equalizer: low cut removes lows and leaves highs', () => {
    const def = getPlugin('eq')!
    const lo = run(def, { hp: 400 }, 1, sine(60))
    const hi = run(def, { hp: 400 }, 1, sine(4000))
    expect(rms(lo.L, sec(0.5))).toBeLessThan(0.02)
    expect(rms(hi.L, sec(0.5))).toBeGreaterThan(0.33)
    const boost = run(def, { m2F: 1000, m2G: 12, m2Q: 1 }, 1, sine(1000, 0.1))
    expect(rms(boost.L, sec(0.5)) / (0.1 / Math.SQRT2)).toBeGreaterThan(3.5)
  })
  it('compressor: reduces a loud signal by about the ratio, leaves a quiet one alone', () => {
    const def = getPlugin('compressor')!
    const p = { thresh: -20, ratio: 4, knee: 0, attack: 1, release: 50, makeup: 0 }
    const loud = run(def, p, 1, sine(500, 1)) // 0 dB peak: 20 dB over -> 15 dB reduction
    const db = 20 * Math.log10(peak(loud.L, sec(0.6)))
    expect(db).toBeGreaterThan(-16.5)
    expect(db).toBeLessThan(-13.5)
    const quiet = run(def, p, 1, sine(500, 0.05))
    expect(peak(quiet.L, sec(0.6))).toBeCloseTo(0.05, 2)
  })
  it('gate: silences what is below the threshold and passes what is above', () => {
    const def = getPlugin('gate')!
    const quiet = run(def, { thresh: -30 }, 1, sine(300, 0.005))
    expect(peak(quiet.L, sec(0.6))).toBeLessThan(0.0005)
    const loud = run(def, { thresh: -30 }, 1, sine(300, 0.5))
    expect(peak(loud.L, sec(0.6))).toBeGreaterThan(0.45)
  })
  it('limiter: output never exceeds the ceiling, whatever the input gain', () => {
    const def = getPlugin('limiter')!
    const { L } = run(def, { gain: 24, ceiling: -6 }, 1, sine(200, 1))
    expect(peak(L)).toBeLessThanOrEqual(Math.pow(10, -6 / 20) + 1e-4)
    expect(peak(L, sec(0.5))).toBeGreaterThan(0.4)
  })
  it('de-esser: turns down a loud high band, leaves the low band', () => {
    const def = getPlugin('deesser')!
    const ess = run(def, { thresh: -40, amount: 1, freq: 5000 }, 1, sine(9000, 0.5))
    expect(rms(ess.L, sec(0.6))).toBeLessThan(0.5 / Math.SQRT2 / 3)
    const low = run(def, { thresh: -40, amount: 1, freq: 5000 }, 1, sine(300, 0.5))
    expect(rms(low.L, sec(0.6))).toBeGreaterThan(0.33)
  })
  it('tape delay: the first echo arrives after the delay time, and follows the tempo when asked', () => {
    const def = getPlugin('tapedelay')!
    const click = (i: number) => (i < 48 ? 1 : 0)
    const firstEcho = (b: Float32Array) => {
      let best = 0
      let at = 0
      for (let i = 2400; i < b.length; i++) if (Math.abs(b[i]) > best) (best = Math.abs(b[i])), (at = i)
      return at / SR
    }
    const free = run(def, { time: 250, wow: 0, mix: 1, feedback: 0.3, tone: 1 }, 1.2, click)
    expect(firstEcho(free.L)).toBeGreaterThan(0.24)
    expect(firstEcho(free.L)).toBeLessThan(0.27)
    const synced = run(def, { sync: 3, wow: 0, mix: 1, feedback: 0.3, tone: 1 }, 1.2, click, 100) // 1/8 at 100 bpm = 0.3 s
    expect(firstEcho(synced.L)).toBeGreaterThan(0.29)
    expect(firstEcho(synced.L)).toBeLessThan(0.32)
  })
  it('reverbs: a tail that decays, longer when asked', () => {
    for (const id of ['plate', 'spring']) {
      const def = getPlugin(id)!
      const short = run(def, { decay: 0.2, mix: 1 }, 4, burst(800, 0.05))
      const long = run(def, { decay: 0.9, mix: 1 }, 4, burst(800, 0.05))
      expect(rms(short.L, sec(0.1), sec(0.4)), id).toBeGreaterThan(0.002)
      expect(rms(long.L, sec(1.5), sec(2)), id).toBeGreaterThan(rms(short.L, sec(1.5), sec(2)) * 3)
      // the two sides differ: it is a stereo effect
      let diff = 0
      for (let i = sec(0.2); i < sec(0.6); i++) diff += Math.abs(long.L[i] - long.R[i])
      expect(diff, id).toBeGreaterThan(0.1)
    }
  })
  it('overdrive, fuzz and amp add harmonics; the amp is louder with more gain', () => {
    const third = (b: Float32Array, f: number) => {
      // magnitude at 3f by correlation over the last half second
      let re = 0
      let im = 0
      for (let i = sec(0.5); i < sec(1); i++) {
        re += b[i] * Math.cos((2 * Math.PI * 3 * f * i) / SR)
        im += b[i] * Math.sin((2 * Math.PI * 3 * f * i) / SR)
      }
      return Math.hypot(re, im) / sec(0.5)
    }
    for (const id of ['overdrive', 'fuzz', 'amp']) {
      const { L } = run(getPlugin(id)!, {}, 1, sine(330, 0.3))
      expect(third(L, 330), id).toBeGreaterThan(0.003)
    }
    const clean = run(getPlugin('eq')!, {}, 1, sine(330, 0.3))
    expect(third(clean.L, 330)).toBeLessThan(1e-4)
  })
  it('bitcrusher: at 3 bits there are only a few output levels', () => {
    const { L } = run(getPlugin('bitcrusher')!, { bits: 3, rate: 48000 }, 0.5, sine(200, 0.9))
    const levels = new Set<number>()
    for (let i = 1000; i < L.length; i++) levels.add(Math.round(L[i] * 1000))
    expect(levels.size).toBeLessThanOrEqual(9)
    expect(levels.size).toBeGreaterThan(3)
  })
  it('tremolo: the volume pulses at the set rate', () => {
    const { L } = run(getPlugin('tremolo')!, { rate: 4, depth: 1, shape: 0 }, 2, () => 0.5)
    // count the dips over one second
    let dips = 0
    for (let i = sec(1) + 1; i < sec(2) - 1; i++) if (L[i] < L[i - 1] && L[i] <= L[i + 1] && L[i] < 0.1) dips++
    expect(dips).toBe(4)
  })
  it('chorus, flanger, phaser and doubler change the signal and keep its level sensible', () => {
    for (const id of ['chorus', 'flanger', 'phaser', 'doubler']) {
      const { L, R } = run(getPlugin(id)!, {}, 2, sine(440, 0.4))
      let diff = 0
      for (let i = sec(1); i < sec(2); i++) diff += Math.abs(L[i] - Math.sin((2 * Math.PI * 440 * i) / SR) * 0.4)
      expect(diff / sec(1), id).toBeGreaterThan(0.01)
      expect(peak(L, sec(1)), id).toBeLessThan(1.2)
      expect(peak(R, sec(1)), id).toBeGreaterThan(0.1)
    }
  })
})

describe('chains, sends and buses', () => {
  it('every one-click chain builds from effects that exist', () => {
    expect(CHAIN_PRESETS.length).toBeGreaterThan(5)
    for (const c of CHAIN_PRESETS) {
      const chain = c.build()
      expect(chain.length).toBeGreaterThan(1)
      for (const p of chain) expect(getPlugin(p.type), `${c.name}: ${p.type}`).toBeTruthy()
    }
    const vocal = CHAIN_PRESETS.find((c) => c.name.startsWith('Vocal'))!.build().map((p) => p.type)
    expect(vocal).toEqual(['eq', 'deesser', 'compressor', 'eq', 'doubler', 'plate'])
  })
  it('a send feeds a bus, and the bus effect is heard after the track stops', () => {
    const build = (send: number) => {
      const p = newProject()
      const t = instTrack('polysynth', 'Pluck Keys', 'Keys', 0)
      t.clips = [midiClip(0, 4, [note(0, 0.25, 60)])]
      const bus = instTrack('polysynth', undefined, 'Reverb', 1)
      bus.kind = 'bus'
      bus.inst = null
      bus.fx = [newPlugin('plate', 'Send (all wet)')]
      t.sends = [{ bus: bus.id, level: send }]
      p.tracks = [t, bus]
      const { engine } = makeEngine(p)
      engine.handle({ t: 'play', beat: 0 })
      return render(engine, SR * 3)
    }
    const dry = build(0)
    const wet = build(0.8)
    expect(rms(dry.L, sec(2), sec(3))).toBeLessThan(1e-4)
    expect(rms(wet.L, sec(1.2), sec(2))).toBeGreaterThan(rms(dry.L, sec(1.2), sec(2)) * 5 + 1e-4)
  })
  it('insert effects process the track, in order, and bypass works', () => {
    const build = (bypass: boolean) => {
      const p = newProject()
      const t = instTrack('polysynth', 'Init Saw', 'Saw', 0)
      t.clips = [midiClip(0, 4, [note(0, 2, 48)])]
      const cut = newPlugin('eq', 'Flat')
      cut.params.lp = 1000
      cut.bypass = bypass
      t.fx = [cut]
      p.tracks = [t]
      const { engine } = makeEngine(p)
      engine.handle({ t: 'play', beat: 0 })
      return render(engine, SR)
    }
    // high-frequency energy: energy of the sample-to-sample difference
    const hf = (b: Float32Array) => {
      let s = 0
      for (let i = sec(0.3); i < sec(0.9); i++) s += (b[i] - b[i - 1]) ** 2
      return s
    }
    expect(hf(build(false).L)).toBeLessThan(hf(build(true).L) * 0.3)
  })
})
