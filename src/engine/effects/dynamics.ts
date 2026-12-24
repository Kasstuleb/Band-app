/** Equalizer, compressor, gate, limiter, de-esser. */
import { Biquad, EXP2_FRAC, EXP2_INT, Limiter, dbToGain } from '../dsp/dsp'
import { Base, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const HZ = { curve: 'exp' as const, unit: 'Hz' }
const DB = { unit: 'dB' }
const MS = { curve: 'exp' as const, unit: 'ms' }

// Fast log2 through the bits of a float32 (no Math.log in the sample loop).
const F = new Float32Array(1)
const I = new Int32Array(F.buffer)
const LOG2_TO_DB = 6.020599913279624

// ---------------------------------------------------------------- equalizer

const eqParams: ParamDef[] = [
  P('hp', 'Low cut', 20, 1000, 20, { ...HZ, group: 'Cut', macro: 'Low cut' }),
  P('lp', 'High cut', 1000, 20000, 20000, { ...HZ, group: 'Cut' }),
  P('lsG', 'Gain', -15, 15, 0, { ...DB, group: 'Bass', macro: 'Bass' }),
  P('lsF', 'Frequency', 40, 600, 120, { ...HZ, group: 'Bass' }),
  P('m1G', 'Gain', -15, 15, 0, { ...DB, group: 'Low mid', macro: 'Low mid' }),
  P('m1F', 'Frequency', 100, 4000, 400, { ...HZ, group: 'Low mid' }),
  P('m1Q', 'Width', 0.3, 8, 1, { curve: 'exp', group: 'Low mid' }),
  P('m2G', 'Gain', -15, 15, 0, { ...DB, group: 'High mid', macro: 'High mid' }),
  P('m2F', 'Frequency', 500, 12000, 2500, { ...HZ, group: 'High mid' }),
  P('m2Q', 'Width', 0.3, 8, 1, { curve: 'exp', group: 'High mid' }),
  P('hsG', 'Gain', -15, 15, 0, { ...DB, group: 'Treble', macro: 'Treble' }),
  P('hsF', 'Frequency', 2000, 16000, 8000, { ...HZ, group: 'Treble' }),
  P('out', 'Output', -12, 12, 0, { ...DB, group: 'Output', macro: 'Output' }),
]

class EQ extends Base implements PluginDSP {
  private sr: number
  private bands: Biquad[] = []
  private on = [false, false, false, false, false, false]
  private g = new Float64Array([1])
  constructor(sr: number) {
    super(eqParams)
    this.sr = sr
    for (let i = 0; i < 12; i++) this.bands.push(new Biquad())
  }
  private update() {
    const p = this.p
    const sr = this.sr
    this.dirty = false
    const set = (i: number, type: Parameters<Biquad['set']>[0], f: number, q: number, g: number, on: boolean) => {
      this.bands[i * 2].set(type, f, q, g, sr)
      this.bands[i * 2 + 1].set(type, f, q, g, sr)
      this.on[i] = on
    }
    set(0, 'hp', p.hp, 0.707, 0, p.hp > 21)
    set(1, 'ls', p.lsF, 0.707, p.lsG, Math.abs(p.lsG) > 0.05)
    set(2, 'peak', p.m1F, p.m1Q, p.m1G, Math.abs(p.m1G) > 0.05)
    set(3, 'peak', p.m2F, p.m2Q, p.m2G, Math.abs(p.m2G) > 0.05)
    set(4, 'hs', p.hsF, 0.707, p.hsG, Math.abs(p.hsG) > 0.05)
    set(5, 'lp', p.lp, 0.707, 0, p.lp < 19900)
    this.g[0] = dbToGain(p.out)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    for (let b = 0; b < 6; b++) {
      if (!this.on[b]) continue
      this.bands[b * 2].run(L, from, to)
      this.bands[b * 2 + 1].run(R, from, to)
    }
    const g = this.g[0]
    if (g !== 1) {
      for (let i = from; i < to; i++) {
        L[i] *= g
        R[i] *= g
      }
    }
  }
}

export const eq: PluginDef = {
  id: 'eq',
  name: 'Equalizer',
  kind: 'fx',
  cat: 'Tone',
  desc: 'Low and high cut, bass and treble shelves, two sweepable mid bands.',
  params: eqParams,
  presets: [
    pr('Flat', {}),
    pr('Low cut 90 Hz', { hp: 90 }),
    pr('Vocal clarity', { hp: 90, m1F: 280, m1G: -3, m1Q: 1.2, m2F: 3500, m2G: 3, hsG: 2 }),
    pr('Warm bass', { lsF: 100, lsG: 4, m1F: 300, m1G: -2, hsG: -2 }),
    pr('Bright air', { hsF: 10000, hsG: 5, m2F: 5000, m2G: 1.5 }),
    pr('Kick punch', { hp: 30, lsF: 70, lsG: 4, m1F: 350, m1G: -5, m2F: 4000, m2G: 3 }),
    pr('Small radio', { hp: 400, lp: 3400, m2F: 1800, m2G: 5, m2Q: 1 }),
    pr('Mud remover', { m1F: 250, m1G: -5, m1Q: 1.4 }),
  ],
  create: (sr) => new EQ(sr),
}

// ---------------------------------------------------------------- compressor

const compParams: ParamDef[] = [
  P('thresh', 'Threshold', -60, 0, -18, { ...DB, macro: 'Threshold' }),
  P('ratio', 'Ratio', 1, 20, 4, { curve: 'exp', macro: 'Ratio' }),
  P('attack', 'Attack', 0.1, 100, 10, MS),
  P('release', 'Release', 10, 1000, 120, MS),
  P('knee', 'Knee', 0, 24, 6, DB),
  P('makeup', 'Make-up gain', 0, 24, 0, { ...DB, macro: 'Gain' }),
  P('mix', 'Mix', 0, 1, 1, { unit: '%', macro: 'Mix' }),
]

class Compressor extends Base implements PluginDSP {
  private sr: number
  /** [threshold, slope, knee, attack, release, make-up, mix] in log2 units where it applies; [7] = gain reduction state */
  private c = new Float64Array(8)
  constructor(sr: number) {
    super(compParams)
    this.sr = sr
  }
  private update() {
    const p = this.p
    const c = this.c
    this.dirty = false
    c[0] = p.thresh / LOG2_TO_DB
    c[1] = 1 - 1 / p.ratio
    c[2] = Math.max(0.01, p.knee) / LOG2_TO_DB
    c[3] = 1 - Math.exp(-1 / ((p.attack / 1000) * this.sr))
    c[4] = 1 - Math.exp(-1 / ((p.release / 1000) * this.sr))
    c[5] = p.makeup / LOG2_TO_DB
    c[6] = p.mix
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    const c = this.c
    const thr = c[0], slope = c[1], knee = c[2], att = c[3], rel = c[4], makeup = c[5], mix = c[6]
    const half = knee / 2
    let gr = c[7]
    for (let i = from; i < to; i++) {
      const l = L[i]
      const r = R[i]
      const al = l < 0 ? -l : l
      const ar = r < 0 ? -r : r
      F[0] = al > ar ? al : ar
      const bits = I[0]
      const m = (bits & 0x7fffff) * 1.1920928955078125e-7
      const lg = bits === 0 ? -60 : (bits >> 23) - 127 + m * (1.3466 - 0.3466 * m)
      const over = lg - thr
      let want = 0
      if (over > half) want = over * slope
      else if (over > -half) {
        const t = over + half
        want = (slope * t * t) / (2 * knee)
      }
      gr += (want - gr) * (want > gr ? att : rel)
      const t = (makeup - gr + 32) * 256
      const ti = t | 0
      const lo = EXP2_FRAC[ti & 255]
      const g = 1 - mix + mix * (lo + (EXP2_FRAC[(ti & 255) + 1] - lo) * (t - ti)) * EXP2_INT[ti >> 8]
      L[i] = l * g
      R[i] = r * g
    }
    c[7] = gr < 1e-12 ? 0 : gr
  }
}

export const compressor: PluginDef = {
  id: 'compressor',
  name: 'Compressor',
  kind: 'fx',
  cat: 'Dynamics',
  desc: 'Evens out loud and quiet. Soft knee, parallel mix.',
  params: compParams,
  presets: [
    pr('Gentle glue', { thresh: -16, ratio: 2, attack: 20, release: 200, knee: 10, makeup: 2 }),
    pr('Vocal leveler', { thresh: -22, ratio: 3.5, attack: 8, release: 120, knee: 8, makeup: 5 }),
    pr('Drum smash', { thresh: -28, ratio: 10, attack: 3, release: 80, knee: 4, makeup: 9, mix: 0.6 }),
    pr('Bass tighten', { thresh: -20, ratio: 5, attack: 15, release: 160, makeup: 4 }),
    pr('Hard catch', { thresh: -10, ratio: 20, attack: 0.5, release: 60, knee: 2, makeup: 2 }),
  ],
  create: (sr) => new Compressor(sr),
}

// ---------------------------------------------------------------- gate

const gateParams: ParamDef[] = [
  P('thresh', 'Threshold', -80, 0, -45, { ...DB, macro: 'Threshold' }),
  P('range', 'Reduction', -80, 0, -80, { ...DB, macro: 'Reduction' }),
  P('attack', 'Attack', 0.1, 50, 1, MS),
  P('hold', 'Hold', 0, 500, 50, { unit: 'ms' }),
  P('release', 'Release', 5, 1000, 120, { ...MS, macro: 'Release' }),
]

class Gate extends Base implements PluginDSP {
  private sr: number
  /** [open threshold, close threshold, detector release, attack, release, closed gain, detector, gain] */
  private c = new Float64Array(8)
  private hold = 0
  private holdN = 0
  private open = false
  constructor(sr: number) {
    super(gateParams)
    this.sr = sr
    this.c[7] = 1
  }
  private update() {
    const p = this.p
    const c = this.c
    const sr = this.sr
    this.dirty = false
    c[0] = dbToGain(p.thresh)
    c[1] = c[0] * 0.7
    c[2] = Math.exp(-1 / (0.01 * sr))
    c[3] = 1 - Math.exp(-1 / ((p.attack / 1000) * sr))
    c[4] = 1 - Math.exp(-1 / ((p.release / 1000) * sr))
    c[5] = p.range <= -79.5 ? 0 : dbToGain(p.range)
    this.holdN = Math.round((p.hold / 1000) * sr)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    const c = this.c
    const thrO = c[0], thrC = c[1], dRel = c[2], att = c[3], rel = c[4], closed = c[5]
    let env = c[6]
    let gain = c[7]
    let hold = this.hold
    let open = this.open
    const holdN = this.holdN
    for (let i = from; i < to; i++) {
      const l = L[i]
      const r = R[i]
      const al = l < 0 ? -l : l
      const ar = r < 0 ? -r : r
      const pk = al > ar ? al : ar
      env = pk > env ? pk : env * dRel
      if (env > thrO) {
        open = true
        hold = holdN
      } else if (env < thrC) {
        if (hold > 0) hold--
        else open = false
      }
      const target = open ? 1 : closed
      gain += (target - gain) * (target > gain ? att : rel)
      L[i] = l * gain
      R[i] = r * gain
    }
    c[6] = env < 1e-20 ? 0 : env
    c[7] = gain
    this.hold = hold
    this.open = open
  }
}

export const gate: PluginDef = {
  id: 'gate',
  name: 'Noise Gate',
  kind: 'fx',
  cat: 'Dynamics',
  desc: 'Mutes hum and hiss between notes.',
  params: gateParams,
  presets: [pr('Guitar hum', { thresh: -48, release: 150 }), pr('Tight drums', { thresh: -30, hold: 20, release: 60 }), pr('Soft vocal', { thresh: -52, range: -18, release: 250 })],
  create: (sr) => new Gate(sr),
}

// ---------------------------------------------------------------- limiter

const limParams: ParamDef[] = [
  P('gain', 'Input gain', 0, 24, 0, { ...DB, macro: 'Loudness' }),
  P('ceiling', 'Ceiling', -12, 0, -0.3, { ...DB, macro: 'Ceiling' }),
  P('release', 'Release', 10, 500, 100, { ...MS, macro: 'Release' }),
]

class LimiterFx extends Base implements PluginDSP {
  private sr: number
  private lim: Limiter
  private g = new Float64Array([1])
  constructor(sr: number) {
    super(limParams)
    this.sr = sr
    this.lim = new Limiter(sr)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) {
      this.dirty = false
      this.g[0] = dbToGain(this.p.gain)
      this.lim.ceiling = dbToGain(this.p.ceiling)
      this.lim.setRelease(this.p.release, this.sr)
    }
    const g = this.g[0]
    if (g !== 1) {
      for (let i = from; i < to; i++) {
        L[i] *= g
        R[i] *= g
      }
    }
    this.lim.process(L, R, from, to)
  }
}

export const limiter: PluginDef = {
  id: 'limiter',
  name: 'Limiter',
  kind: 'fx',
  cat: 'Dynamics',
  desc: 'A ceiling the signal cannot pass. Push the input for loudness.',
  params: limParams,
  presets: [pr('Safety', {}), pr('Louder', { gain: 6 }), pr('Loud and tight', { gain: 10, release: 60 })],
  create: (sr) => new LimiterFx(sr),
}

// ---------------------------------------------------------------- de-esser

const deParams: ParamDef[] = [
  P('freq', 'Frequency', 3000, 10000, 6000, { ...HZ, macro: 'Frequency' }),
  P('thresh', 'Threshold', -60, 0, -32, { ...DB, macro: 'Threshold' }),
  P('amount', 'Amount', 0, 1, 0.6, { unit: '%', macro: 'Amount' }),
]

class DeEsser extends Base implements PluginDSP {
  private sr: number
  private lpL = new Biquad()
  private lpR = new Biquad()
  private loL = new Float32Array(128)
  private loR = new Float32Array(128)
  /** [threshold, floor gain, attack, release, detector, gain] */
  private c = new Float64Array(6)
  constructor(sr: number) {
    super(deParams)
    this.sr = sr
    this.c[5] = 1
  }
  private update() {
    const p = this.p
    const c = this.c
    this.dirty = false
    this.lpL.set('lp', p.freq, 0.707, 0, this.sr)
    this.lpR.set('lp', p.freq, 0.707, 0, this.sr)
    c[0] = dbToGain(p.thresh)
    c[1] = dbToGain(-18 * p.amount)
    c[2] = 1 - Math.exp(-1 / (0.0005 * this.sr))
    c[3] = 1 - Math.exp(-1 / (0.05 * this.sr))
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    const n = to - from
    const loL = this.loL
    const loR = this.loR
    for (let i = 0; i < n; i++) {
      loL[i] = L[from + i]
      loR[i] = R[from + i]
    }
    this.lpL.run(loL, 0, n)
    this.lpR.run(loR, 0, n)
    const c = this.c
    const thr = c[0], floor = c[1], att = c[2], rel = c[3]
    let env = c[4]
    let gain = c[5]
    for (let i = 0; i < n; i++) {
      const hl = L[from + i] - loL[i]
      const hr = R[from + i] - loR[i]
      const al = hl < 0 ? -hl : hl
      const ar = hr < 0 ? -hr : hr
      const pk = al > ar ? al : ar
      env += (pk - env) * (pk > env ? att : rel)
      let want = env > thr ? thr / env : 1
      if (want < floor) want = floor
      gain += (want - gain) * (want < gain ? att : rel)
      L[from + i] = loL[i] + hl * gain
      R[from + i] = loR[i] + hr * gain
    }
    c[4] = env < 1e-20 ? 0 : env
    c[5] = gain
  }
}

export const deesser: PluginDef = {
  id: 'deesser',
  name: 'De-esser',
  kind: 'fx',
  cat: 'Dynamics',
  desc: 'Tames harsh "s" and "t" sounds in a voice.',
  params: deParams,
  presets: [pr('Gentle', { thresh: -28, amount: 0.4 }), pr('Normal', {}), pr('Strong', { thresh: -38, amount: 0.9, freq: 5500 })],
  create: (sr) => new DeEsser(sr),
}
