import { describe, expect, it } from 'vitest'
import { findHits, newZone, sliceAt, sliceEven, SLICE_KEY } from '../src/core/sampler'
import type { SamplerData } from '../src/core/types'
import { defaults, type AudioData, type PluginDSP } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

const SR = 48000

function make(id: string, params: Record<string, number> = {}): PluginDSP {
  const def = getPlugin(id)!
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  return dsp
}

/** Render with a list of [time in seconds, note, velocity (0 = off)] events. */
function run(dsp: PluginDSP, events: [number, number, number][], seconds: number) {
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

const peak = (b: Float32Array, from = 0, to = b.length) => {
  let p = 0
  for (let i = Math.round(from); i < Math.round(to); i++) {
    if (!Number.isFinite(b[i])) return Infinity
    p = Math.max(p, Math.abs(b[i]))
  }
  return p
}
const rms = (b: Float32Array, from = 0, to = b.length) => {
  let s = 0
  for (let i = Math.round(from); i < Math.round(to); i++) s += b[i] * b[i]
  return Math.sqrt(s / Math.max(1, Math.round(to) - Math.round(from)))
}
/** Frequency of a (nearly) sinusoidal signal from its upward zero crossings. */
function freqOf(b: Float32Array, from: number, to: number): number {
  let first = -1
  let last = -1
  let count = 0
  for (let i = from + 1; i < to; i++) {
    if (b[i - 1] < 0 && b[i] >= 0) {
      const t = i - 1 + -b[i - 1] / (b[i] - b[i - 1])
      if (first < 0) first = t
      else count++
      last = t
    }
  }
  return count > 0 ? (count * SR) / (last - first) : 0
}

describe('FM synth', () => {
  it('has electric piano, bell and bass presets in the 80s style', () => {
    const def = getPlugin('fm')!
    const cats = new Set(def.presets.map((p) => p.cat))
    for (const c of ['Keys', 'Bells', 'Bass']) expect(cats.has(c), c).toBe(true)
    expect(def.presets.length).toBeGreaterThanOrEqual(12)
    expect(def.params.filter((p) => /^o\dratio$/.test(p.id)).length).toBe(6)
  })
  it('a single operator is a sine at the right pitch', () => {
    const dsp = make('fm', { algo: 7, o1lvl: 1, o1s: 1, fb: 0, spread: 0 })
    const { L } = run(dsp, [[0, 69, 100]], 0.5)
    expect(freqOf(L, 4800, 24000)).toBeCloseTo(440, 0)
  })
  it('the operator ratio sets the pitch of a carrier', () => {
    const dsp = make('fm', { algo: 7, o1lvl: 1, o1s: 1, o1ratio: 2, fb: 0 })
    const { L } = run(dsp, [[0, 57, 100]], 0.5)
    expect(freqOf(L, 4800, 24000)).toBeCloseTo(440, 0)
  })
  it('a modulator adds overtones, and more level adds more', () => {
    const hf = (lvl: number) => {
      const dsp = make('fm', { algo: 1, o1lvl: 1, o1s: 1, o2lvl: lvl, o2s: 1, o2ratio: 3, o2vel: 0, fb: 0, kscale: 0 })
      const { L } = run(dsp, [[0, 57, 100]], 0.5)
      let d = 0
      for (let i = 9600; i < 24000; i++) d += (L[i] - L[i - 1]) ** 2
      return d
    }
    const none = hf(0)
    const some = hf(0.7)
    const lots = hf(0.95)
    expect(some).toBeGreaterThan(none * 1.5)
    expect(lots).toBeGreaterThan(some * 1.5)
  })
  it('stays bounded with every routing at full feedback and full modulator levels', () => {
    for (let algo = 0; algo < 8; algo++) {
      const p: Record<string, number> = { algo, fb: 1 }
      for (let k = 1; k <= 6; k++) {
        p[`o${k}lvl`] = 1
        p[`o${k}s`] = 1
      }
      const { L, R } = run(make('fm', p), [[0, 40, 127], [0, 64, 127], [0, 96, 127]], 0.5)
      expect(peak(L), `routing ${algo}`).toBeLessThan(4)
      expect(peak(R), `routing ${algo}`).toBeLessThan(4)
    }
  })
  it('notes fall silent after release and free their voices', () => {
    const def = getPlugin('fm')!
    for (const pre of def.presets) {
      const { L } = run(make('fm', pre.params), [[0, 60, 100], [0.2, 60, 0]], 30)
      expect(peak(L, L.length - 4800), pre.name).toBeLessThan(2e-4)
    }
  })
})

describe('drawbar organ', () => {
  const only = (bar: number, extra: Record<string, number> = {}) => {
    const p: Record<string, number> = { rot: 0, vib: 0, perc: 0, drive: 0, click: 0, ...extra }
    for (let i = 1; i <= 9; i++) p[`d${i}`] = i === bar ? 8 : 0
    return p
  }
  it('each drawbar sounds at its own pitch', () => {
    const want = [220, 659.26, 440, 880, 1318.5, 1760, 2217.5, 2637, 3520]
    for (let bar = 1; bar <= 9; bar++) {
      const { L } = run(make('organ', only(bar)), [[0, 69, 100]], 0.4)
      const f = freqOf(L, 4800, 19000)
      expect(Math.abs(f - want[bar - 1]) / want[bar - 1], `drawbar ${bar}: ${f}`).toBeLessThan(0.004)
    }
  })
  it('stops when the key is released', () => {
    const { L } = run(make('organ', only(3)), [[0, 60, 100], [0.3, 60, 0]], 0.6)
    expect(peak(L, 0.1 * SR, 0.3 * SR)).toBeGreaterThan(0.05)
    expect(peak(L, 0.4 * SR)).toBeLessThan(1e-3)
  })
  it('percussion adds a decaying harmonic to detached notes only', () => {
    const e = (perc: number) => {
      const { L } = run(make('organ', only(3, { perc, percl: 1 })), [[0, 60, 100]], 1.2)
      return [rms(L, 0.01 * SR, 0.06 * SR), rms(L, 1.0 * SR, 1.1 * SR)]
    }
    const off = e(0)
    const on = e(1)
    expect(on[0]).toBeGreaterThan(off[0] * 1.2)
    expect(on[1]).toBeLessThan(off[1] * 1.05)
    // legato: a second key while the first is down gets no new percussion
    const leg = run(make('organ', only(3, { perc: 1, percl: 1 })), [[0, 60, 100], [1, 64, 100]], 1.2)
    const det = run(make('organ', only(3, { perc: 1, percl: 1 })), [[0, 60, 100], [0.9, 60, 0], [1, 64, 100]], 1.2)
    expect(rms(det.L, 1.01 * SR, 1.06 * SR)).toBeGreaterThan(rms(leg.L, 1.01 * SR, 1.06 * SR) * 0.9)
  })
  it('the rotating speaker moves the sound between left and right', () => {
    const { L, R } = run(make('organ', only(4, { rot: 2, rotd: 1, width: 1 })), [[0, 72, 100]], 4)
    let diff = 0
    for (let i = 2 * SR; i < 4 * SR; i++) diff += Math.abs(L[i] - R[i])
    expect(diff / (2 * SR)).toBeGreaterThan(0.005)
    const still = run(make('organ', only(4, { rot: 0 })), [[0, 72, 100]], 1)
    let d2 = 0
    for (let i = 0; i < SR; i++) d2 += Math.abs(still.L[i] - still.R[i])
    expect(d2).toBeLessThan(1e-6)
  })
  it('every key of a full chord with all drawbars out stays in range', () => {
    const p: Record<string, number> = { drive: 1 }
    for (let i = 1; i <= 9; i++) p[`d${i}`] = 8
    const ev: [number, number, number][] = []
    for (let n = 36; n < 97; n += 3) ev.push([0, n, 127])
    const { L, R } = run(make('organ', p), ev, 1)
    expect(peak(L)).toBeLessThan(2.5)
    expect(peak(R)).toBeLessThan(2.5)
  })
})

describe('string machine', () => {
  it('plays in tune', () => {
    const { L } = run(make('strings', { cello: 1, violin: 0, bass: 0, ens: 0, tone: 500, lowcut: 20, atk: 0.005 }), [[0, 69, 100]], 0.6)
    expect(freqOf(L, 9600, 28000)).toBeCloseTo(440, 0)
  })
  it('the three registers are an octave apart', () => {
    const f = (p: Record<string, number>) => freqOf(run(make('strings', { cello: 0, violin: 0, bass: 0, ens: 0, tone: 400, lowcut: 20, atk: 0.005, ...p }), [[0, 57, 100]], 0.6).L, 9600, 28000)
    expect(f({ bass: 1 })).toBeCloseTo(110, 0)
    expect(f({ cello: 1 })).toBeCloseTo(220, 0)
    expect(f({ violin: 1 })).toBeCloseTo(440, 0)
  })
  it('the ensemble makes the sound wide; without it left and right are the same', () => {
    const wide = run(make('strings', { ens: 1 }), [[0, 60, 100]], 1.5)
    const flat = run(make('strings', { ens: 0, phaser: 0 }), [[0, 60, 100]], 1.5)
    let dw = 0
    let df = 0
    for (let i = SR / 2; i < 1.5 * SR; i++) {
      dw += Math.abs(wide.L[i] - wide.R[i])
      df += Math.abs(flat.L[i] - flat.R[i])
    }
    expect(dw / SR).toBeGreaterThan(0.01)
    expect(df).toBeLessThan(1e-6)
  })
  it('attack and release shape the note, and it ends in silence', () => {
    const { L } = run(make('strings', { atk: 0.5, rel: 0.3 }), [[0, 60, 100], [1, 60, 0]], 6)
    expect(rms(L, 0, 0.05 * SR)).toBeLessThan(rms(L, 0.8 * SR, 1 * SR) * 0.3)
    expect(peak(L, 5.5 * SR)).toBeLessThan(1e-4)
  })
})

describe('sampler', () => {
  const sine = (hz: number, sec: number, sr = SR): AudioData => {
    const ch = new Float32Array(Math.round(sec * sr))
    for (let i = 0; i < ch.length; i++) ch[i] = Math.sin((2 * Math.PI * hz * i) / sr) * 0.5
    return { ch: [ch], sr }
  }
  const pool = (m: Record<string, AudioData>) => ({ get: (id: string) => m[id] })
  const zone = (over: object = {}) => ({ ...newZone('a', 'A', 1), root: 69, ...over })
  const samp = (data: SamplerData, audio: Record<string, AudioData>, params: Record<string, number> = {}) => {
    const dsp = make('sampler', params)
    dsp.data!(data, pool(audio))
    return dsp
  }

  it('plays a sample at its recorded pitch on the root key and transposes other keys', () => {
    const a = { a: sine(440, 1) }
    expect(freqOf(run(samp({ zones: [zone()] }, a), [[0, 69, 100]], 0.5).L, 2400, 20000)).toBeCloseTo(440, 0)
    expect(freqOf(run(samp({ zones: [zone()] }, a), [[0, 81, 100]], 0.4).L, 2400, 16000)).toBeCloseTo(880, 0)
    expect(freqOf(run(samp({ zones: [zone()] }, a), [[0, 57, 100]], 0.5).L, 2400, 20000)).toBeCloseTo(220, 0)
    expect(freqOf(run(samp({ zones: [zone()] }, a, { tune: 12 }), [[0, 69, 100]], 0.4).L, 2400, 16000)).toBeCloseTo(880, 0)
  })
  it('converts files recorded at another sample rate', () => {
    const dsp = samp({ zones: [zone()] }, { a: sine(440, 1, 44100) })
    expect(freqOf(run(dsp, [[0, 69, 100]], 0.5).L, 2400, 20000)).toBeCloseTo(440, 0)
  })
  it('stops at the end of the sample, or loops for as long as the key is held', () => {
    const a = { a: sine(440, 0.5) }
    const once = run(samp({ zones: [zone({ end: 0.5 })] }, a), [[0, 69, 100]], 1.5)
    expect(peak(once.L, 0.1 * SR, 0.4 * SR)).toBeGreaterThan(0.2)
    expect(peak(once.L, 0.6 * SR)).toBe(0)
    const looped = run(samp({ zones: [zone({ end: 0.5, loop: true, loopStart: 0.1, loopEnd: 0.4 })] }, a), [[0, 69, 100], [1.2, 69, 0]], 2)
    expect(peak(looped.L, 0.9 * SR, 1.1 * SR)).toBeGreaterThan(0.2)
    expect(peak(looped.L, 1.8 * SR)).toBeLessThan(1e-3)
    // a loop over whole cycles of the sine has no click at the seam
    let jump = 0
    for (let i = 0.2 * SR; i < 1.1 * SR; i++) jump = Math.max(jump, Math.abs(looped.L[i] - looped.L[i - 1]))
    expect(jump).toBeLessThan(0.05)
  })
  it('"play to the end" ignores the key being released', () => {
    const a = { a: sine(440, 0.5) }
    const held = run(samp({ zones: [zone({ end: 0.5 })] }, a, { mode: 0, rel: 0.01 }), [[0, 69, 100], [0.05, 69, 0]], 0.6)
    const shot = run(samp({ zones: [zone({ end: 0.5 })] }, a, { mode: 1, rel: 0.01 }), [[0, 69, 100], [0.05, 69, 0]], 0.6)
    expect(peak(held.L, 0.2 * SR, 0.4 * SR)).toBeLessThan(1e-3)
    expect(peak(shot.L, 0.2 * SR, 0.4 * SR)).toBeGreaterThan(0.2)
  })
  it('slices sit on consecutive keys and play only their own part', () => {
    // a file with a 300 Hz half and a 900 Hz half
    const ch = new Float32Array(SR)
    for (let i = 0; i < SR; i++) ch[i] = Math.sin((2 * Math.PI * (i < SR / 2 ? 300 : 900) * i) / SR) * 0.5
    const zones = sliceEven(newZone('a', 'A', 1), 2)
    expect(zones.map((z) => [z.lo, z.hi, z.root])).toEqual([[SLICE_KEY, SLICE_KEY, SLICE_KEY], [SLICE_KEY + 1, SLICE_KEY + 1, SLICE_KEY + 1]])
    const a = { a: { ch: [ch], sr: SR } }
    const first = run(samp({ zones }, a, { mode: 1 }), [[0, SLICE_KEY, 100]], 1)
    const second = run(samp({ zones }, a, { mode: 1 }), [[0, SLICE_KEY + 1, 100]], 1)
    expect(freqOf(first.L, 2400, 20000)).toBeCloseTo(300, 0)
    expect(freqOf(second.L, 2400, 20000)).toBeCloseTo(900, 0)
    expect(peak(first.L, 0.55 * SR)).toBe(0)
    expect(peak(run(samp({ zones }, a), [[0, SLICE_KEY + 5, 100]], 0.2).L)).toBe(0)
  })
  it('is silent, not broken, with no audio loaded', () => {
    const dsp = make('sampler')
    dsp.data!({ zones: [zone()] }, pool({}))
    expect(peak(run(dsp, [[0, 60, 100]], 0.2).L)).toBe(0)
    const bare = make('sampler')
    expect(peak(run(bare, [[0, 60, 100]], 0.2).L)).toBe(0)
  })
  it('velocity and the filter change the sound', () => {
    const a = { a: sine(440, 1) }
    const soft = run(samp({ zones: [zone()] }, a, { vel: 1 }), [[0, 69, 30]], 0.3)
    const hard = run(samp({ zones: [zone()] }, a, { vel: 1 }), [[0, 69, 127]], 0.3)
    expect(rms(hard.L)).toBeGreaterThan(rms(soft.L) * 3)
    const open = run(samp({ zones: [zone()] }, a), [[0, 105, 100]], 0.1)
    const closed = run(samp({ zones: [zone()] }, a, { cutoff: 200 }), [[0, 105, 100]], 0.1)
    expect(rms(closed.L)).toBeLessThan(rms(open.L) * 0.2)
  })
})

describe('slicing', () => {
  it('cuts evenly and at given times, on keys from C1 up', () => {
    const z = newZone('a', 'Loop', 4)
    const even = sliceEven(z, 8)
    expect(even.length).toBe(8)
    expect(even[3].start).toBeCloseTo(1.5)
    expect(even[3].end).toBeCloseTo(2)
    expect(even[7].end).toBe(4)
    expect(even.map((s) => s.lo)).toEqual([36, 37, 38, 39, 40, 41, 42, 43])
    const at = sliceAt(z, [3, 1, 1.002, 9])
    expect(at.map((s) => [s.start, s.end])).toEqual([[0, 1], [1, 1.002], [1.002, 3], [3, 4]])
  })
  it('finds drum hits in a recording', () => {
    const sr = 48000
    const ch = new Float32Array(sr * 2)
    const at = [0.25, 0.75, 1.1, 1.6]
    for (const t of at) {
      const i0 = Math.round(t * sr)
      for (let i = 0; i < 6000; i++) ch[i0 + i] += Math.sin(i * 0.05) * Math.exp(-i / 1500) * 0.8
    }
    for (let i = 0; i < ch.length; i++) ch[i] += Math.sin(i * 1.7) * 0.003
    const hits = findHits(ch, sr)
    expect(hits.length).toBe(4)
    hits.forEach((h, i) => expect(Math.abs(h - at[i])).toBeLessThan(0.012))
  })
})
