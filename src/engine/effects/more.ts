/** Hall reverb, filter and wah, pump, stereo tool, tape machine and transient shaper. */
import { Biquad, Noise, OnePole } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'
import { shape, Shaper, W } from './drive'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const PCT = { unit: '%' }
const HZ = { curve: 'exp' as const, unit: 'Hz' }

function line(samples: number): Float32Array {
  let n = 16
  while (n < samples + 4) n <<= 1
  return new Float32Array(n)
}

// ---------------------------------------------------------------- hall reverb

const hallParams: ParamDef[] = [
  P('decay', 'Decay', 0.3, 12, 2.4, { curve: 'exp', unit: 's', macro: 'Length' }),
  P('size', 'Room size', 0.4, 1.6, 1, { group: 'Room', macro: 'Size' }),
  P('damping', 'High damping', 1200, 16000, 6000, { ...HZ, group: 'Room', macro: 'Brightness' }),
  P('predelay', 'Pre-delay', 0, 150, 18, { unit: 'ms', group: 'Room' }),
  P('early', 'Early reflections', 0, 1, 0.4, { ...PCT, group: 'Room' }),
  P('lowcut', 'Low cut', 20, 600, 120, { ...HZ, group: 'Tone' }),
  P('width', 'Width', 0, 1, 1, { ...PCT, group: 'Tone' }),
  P('mix', 'Mix', 0, 1, 0.25, { ...PCT, macro: 'Amount' }),
]

/** Line lengths in milliseconds at size 1: spread out, with no simple ratios between them. */
const HALL_MS = [31.7, 37.9, 43.3, 49.1, 55.7, 61.3, 67.9, 73.1]
/** Early reflections: [milliseconds, level] for the left and the right ear. */
const EARLY_L = [7.1, 0.7, 13.3, 0.55, 21.7, 0.45, 33.1, 0.32, 47.9, 0.22]
const EARLY_R = [8.9, 0.68, 15.7, 0.5, 24.1, 0.42, 36.7, 0.3, 51.1, 0.2]

/**
 * A hall: early reflections, then eight delay lines that feed one another
 * through a mixing matrix that loses no energy (so the decay time is exactly
 * what the knob says), each with its own damping. Two of the lines drift a
 * little, which keeps a long tail from ringing.
 */
class Hall extends Base implements PluginDSP {
  private sr: number
  private pre: Float32Array[]
  private ln: Float32Array[] = []
  private dif: Float32Array[] = []
  private n = new Float64Array(8)
  private g = new Float64Array(8)
  private lp = new Float64Array(8)
  private y = new Float64Array(8)
  private hpL = new Biquad()
  private hpR = new Biquad()
  private a = new Float32Array(128)
  private b = new Float32Array(128)
  private t = 0
  /** [damping coefficient, pre-delay samples, mix, width, early level, lfo phase] */
  private c = new Float64Array(6)
  private eL = new Int32Array(5)
  private eR = new Int32Array(5)
  private dn = new Int32Array(4)
  constructor(sr: number) {
    super(hallParams)
    this.sr = sr
    this.pre = [line(sr * 0.22), line(sr * 0.22)]
    for (let i = 0; i < 8; i++) this.ln.push(line((HALL_MS[i] / 1000) * sr * 1.6 + 64))
    // input diffusion: two all-passes a side
    const dms = [4.7, 3.5, 7.3, 5.9]
    for (let i = 0; i < 4; i++) {
      this.dn[i] = Math.round((dms[i] / 1000) * sr)
      this.dif.push(line(this.dn[i]))
    }
    for (let i = 0; i < 5; i++) {
      this.eL[i] = Math.round((EARLY_L[i * 2] / 1000) * sr)
      this.eR[i] = Math.round((EARLY_R[i * 2] / 1000) * sr)
    }
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const sr = this.sr
    const c = this.c
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      for (let i = 0; i < 8; i++) {
        this.n[i] = (HALL_MS[i] / 1000) * sr * p.size
        // each line loses just enough on a trip round for the whole tail to fall 60 dB in `decay` seconds
        this.g[i] = Math.pow(10, (-3 * this.n[i]) / (p.decay * sr))
      }
      c[0] = 1 - Math.exp((-2 * Math.PI * p.damping) / sr)
      c[1] = Math.round((p.predelay / 1000) * sr)
      c[2] = p.mix
      c[3] = p.width
      c[4] = p.early
      this.hpL.set('hp', p.lowcut, 0.707, 0, sr)
      this.hpR.set('hp', p.lowcut, 0.707, 0, sr)
    }
    const n = to - from
    const a = this.a
    const b = this.b
    for (let i = 0; i < n; i++) {
      a[i] = L[from + i]
      b[i] = R[from + i]
    }
    this.hpL.run(a, 0, n)
    this.hpR.run(b, 0, n)
    const damp = c[0], preN = c[1], mix = c[2], width = c[3], early = c[4]
    const dry = mix <= 0.5 ? 1 : 2 - 2 * mix
    const wet = mix
    const pL = this.pre[0], pR = this.pre[1]
    const pM = pL.length - 1
    const eL = this.eL, eR = this.eR
    const d0 = this.dif[0], d1 = this.dif[1], d2 = this.dif[2], d3 = this.dif[3]
    const D0 = d0.length - 1, D1 = d1.length - 1, D2 = d2.length - 1, D3 = d3.length - 1
    const dn = this.dn
    const ln = this.ln
    const len = this.n
    const g = this.g
    const lp = this.lp
    const y = this.y
    const lfoInc = 0.37 / sr
    const exc = sr * 0.0004
    let ph = c[5]
    let t = this.t
    for (let i = 0; i < n; i++) {
      pL[t & pM] = a[i]
      pR[t & pM] = b[i]
      let xl = pL[(t - preN) & pM]
      let xr = pR[(t - preN) & pM]
      // early reflections, straight from the pre-delay line
      let el = 0
      let er = 0
      for (let k = 0; k < 5; k++) {
        el += pL[(t - preN - eL[k]) & pM] * EARLY_L[k * 2 + 1]
        er += pR[(t - preN - eR[k]) & pM] * EARLY_R[k * 2 + 1]
      }
      // smear the input before it enters the tank
      let z = d0[(t - dn[0]) & D0]
      let v = xl - 0.6 * z
      d0[t & D0] = v
      xl = z + 0.6 * v
      z = d1[(t - dn[1]) & D1]
      v = xl - 0.6 * z
      d1[t & D1] = v
      xl = z + 0.6 * v
      z = d2[(t - dn[2]) & D2]
      v = xr - 0.6 * z
      d2[t & D2] = v
      xr = z + 0.6 * v
      z = d3[(t - dn[3]) & D3]
      v = xr - 0.6 * z
      d3[t & D3] = v
      xr = z + 0.6 * v
      ph += lfoInc
      if (ph >= 1) ph -= 1
      const q = 2 * ph - 1
      const lfo = 4 * q * (1 - (q < 0 ? -q : q)) * exc
      // read the eight lines (two of them at a drifting point), damp, and sum
      let sum = 0
      for (let k = 0; k < 8; k++) {
        const buf = ln[k]
        const M = buf.length - 1
        let out: number
        if (k === 0 || k === 5) {
          const pos = t + M + 1 - len[k] + (k === 0 ? lfo : -lfo)
          const ip = pos | 0
          const s0 = buf[ip & M]
          out = s0 + (buf[(ip + 1) & M] - s0) * (pos - ip)
        } else out = buf[(t - (len[k] | 0)) & M]
        let s = lp[k]
        s += (out - s) * damp
        lp[k] = s
        y[k] = s
        sum += s
      }
      sum *= 0.25
      // each line is fed with what all the lines gave, turned so that nothing is gained or lost
      for (let k = 0; k < 8; k++) ln[k][t & (ln[k].length - 1)] = (k & 1 ? xr : xl) * 0.5 + (y[k] - sum) * g[k]
      const wl = (y[0] - y[2] + y[4] - y[6]) * 0.6 + el * early
      const wr = (y[1] - y[3] + y[5] - y[7]) * 0.6 + er * early
      const mid = (wl + wr) * 0.5
      const side = (wl - wr) * 0.5 * width
      L[from + i] = L[from + i] * dry + (mid + side) * wet
      R[from + i] = R[from + i] * dry + (mid - side) * wet
      t = (t + 1) | 0
    }
    this.t = t & 0x3fffffff
    c[5] = ph
    for (let k = 0; k < 8; k++) if (lp[k] < 1e-20 && lp[k] > -1e-20) lp[k] = 0
  }
}

export const hall: PluginDef = {
  id: 'hall',
  name: 'Hall Reverb',
  kind: 'fx',
  cat: 'Space',
  desc: 'Rooms and halls with early reflections, from a small booth to a cathedral.',
  params: hallParams,
  presets: [
    pr('Concert hall', {}),
    pr('Small room', { decay: 0.6, size: 0.5, damping: 7000, predelay: 4, early: 0.7, mix: 0.2 }),
    pr('Drum room', { decay: 0.9, size: 0.7, damping: 9000, predelay: 2, early: 0.8, lowcut: 180, mix: 0.22 }),
    pr('Studio live room', { decay: 1.3, size: 0.85, damping: 8000, predelay: 10, early: 0.6, mix: 0.2 }),
    pr('Chamber', { decay: 1.8, size: 0.9, damping: 5000, predelay: 12, early: 0.5, mix: 0.24 }),
    pr('Vocal hall', { decay: 2.8, size: 1.1, damping: 5500, predelay: 45, early: 0.3, lowcut: 200, mix: 0.22 }),
    pr('Cathedral', { decay: 7, size: 1.5, damping: 3800, predelay: 40, early: 0.25, mix: 0.35 }),
    pr('Endless wash', { decay: 12, size: 1.6, damping: 3000, predelay: 0, early: 0, lowcut: 250, mix: 0.5 }),
    pr('Send (all wet)', { decay: 2.4, mix: 1 }),
  ],
  create: (sr) => new Hall(sr),
}

// ---------------------------------------------------------------- filter and wah

const F_TYPES = ['Low-pass', 'High-pass', 'Band-pass', 'Wah']
const F_SYNC = ['Free', '2 bars', '1 bar', '1/2', '1/4', '1/8', '1/16']
const F_SYNC_BEATS = [0, 8, 4, 2, 1, 0.5, 0.25]
const filterParams: ParamDef[] = [
  E('type', 'Type', F_TYPES, 0, { macro: 'Type' }),
  P('cutoff', 'Cutoff', 40, 16000, 1200, { ...HZ, macro: 'Cutoff' }),
  P('res', 'Resonance', 0, 1, 0.3, { ...PCT, macro: 'Resonance' }),
  P('env', 'Follow the playing', -1, 1, 0, { group: 'Touch', macro: 'Touch' }),
  P('sens', 'Sensitivity', 0, 1, 0.5, { ...PCT, group: 'Touch' }),
  P('release', 'Fall time', 30, 600, 160, { curve: 'exp', unit: 'ms', group: 'Touch' }),
  P('depth', 'Sweep depth', 0, 1, 0, { ...PCT, group: 'Sweep', macro: 'Sweep' }),
  P('rate', 'Sweep rate', 0.05, 12, 0.5, { curve: 'exp', unit: 'Hz', group: 'Sweep' }),
  E('sync', 'Follow tempo', F_SYNC, 0, { group: 'Sweep' }),
  P('drive', 'Drive', 0, 1, 0, { ...PCT, group: 'Output' }),
  P('mix', 'Mix', 0, 1, 1, { ...PCT, group: 'Output' }),
]

const F_CTRL = 16

/**
 * One resonant filter that can be moved three ways: by hand (or by automation),
 * by how hard you play (an envelope follower: the auto-wah), and by a slow
 * sweep that can follow the tempo. The filter is a zero-delay state-variable
 * filter, which stays stable while it is being swept fast.
 */
class FilterFx extends Base implements PluginDSP {
  private sr: number
  private bpm = 120
  /** state: [0,1] left ic1/ic2, [2,3] right, [4] envelope, [5] lfo phase, [6] smoothed pitch (octaves from the cutoff) */
  private s = new Float64Array(7)
  /** [attack, release, sens gain, lfo inc] */
  private k = new Float64Array(4)
  private pos = -1
  constructor(sr: number) {
    super(filterParams)
    this.sr = sr
  }
  tempo(bpm: number) {
    this.bpm = bpm
    this.dirty = true
  }
  beat(pos: number) {
    this.pos = pos
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const sr = this.sr
    const k = this.k
    const s = this.s
    const sync = Math.round(p.sync)
    if (this.dirty) {
      this.dirty = false
      k[0] = 1 - Math.exp(-1 / (0.004 * sr))
      k[1] = 1 - Math.exp(-1 / ((p.release / 1000) * sr))
      k[2] = 1 + p.sens * p.sens * 40
      k[3] = (sync > 0 ? this.bpm / 60 / F_SYNC_BEATS[sync] : p.rate) / sr
    }
    // with the song playing a tempo sweep takes its place in the bar from the song, so it always falls the same way
    if (sync > 0 && this.pos >= 0) {
      const cyc = this.pos / F_SYNC_BEATS[sync]
      s[5] = cyc - Math.floor(cyc)
    }
    this.pos = -1
    const type = Math.round(p.type)
    const att = k[0], rel = k[1], sens = k[2], lfoInc = k[3]
    const envAmt = p.env * 4
    const depth = p.depth * 3
    const q = type === 3 ? 2 + p.res * 10 : 0.6 + p.res * p.res * 14
    const kq = 1 / q
    const drive = 1 + p.drive * p.drive * 12
    const comp = 1 / Math.sqrt(drive)
    const mix = p.mix
    const base = Math.log2(p.cutoff)
    let l1 = s[0], l2 = s[1], r1 = s[2], r2 = s[3], env = s[4], ph = s[5], oct = s[6]
    for (let a = from; a < to; a += F_CTRL) {
      const b = a + F_CTRL < to ? a + F_CTRL : to
      // how hard is it being played, just now
      for (let i = a; i < b; i++) {
        const m = (L[i] < 0 ? -L[i] : L[i]) + (R[i] < 0 ? -R[i] : R[i])
        env += (m * 0.5 - env) * (m * 0.5 > env ? att : rel)
      }
      ph += lfoInc * (b - a)
      if (ph >= 1) ph -= Math.floor(ph)
      const x = 2 * ph - 1
      const lfo = 2 * (x < 0 ? -x : x) - 1 // triangle: 1 at the start of the cycle, -1 half way
      let e = env * sens
      if (e > 1) e = 1
      const target = e * envAmt + lfo * depth
      oct += (target - oct) * 0.35
      let fc = Math.pow(2, base + oct)
      if (fc < 30) fc = 30
      else if (fc > sr * 0.45) fc = sr * 0.45
      const g = Math.tan((Math.PI * fc) / sr)
      const a1 = 1 / (1 + g * (g + kq))
      const a2 = g * a1
      const a3 = g * a2
      for (let i = a; i < b; i++) {
        let xin = L[i] * drive
        if (drive > 1) xin = xin / (1 + (xin < 0 ? -xin : xin)) // a soft ceiling before the filter
        let v3 = xin - l2
        let v1 = a1 * l1 + a2 * v3
        let v2 = l2 + a2 * l1 + a3 * v3
        l1 = 2 * v1 - l1
        l2 = 2 * v2 - l2
        let y = type === 0 ? v2 : type === 1 ? xin - kq * v1 - v2 : type === 2 ? v1 * kq * 2 : v1 * 1.4 + v2 * 0.35
        L[i] = L[i] * (1 - mix) + y * comp * mix
        xin = R[i] * drive
        if (drive > 1) xin = xin / (1 + (xin < 0 ? -xin : xin))
        v3 = xin - r2
        v1 = a1 * r1 + a2 * v3
        v2 = r2 + a2 * r1 + a3 * v3
        r1 = 2 * v1 - r1
        r2 = 2 * v2 - r2
        y = type === 0 ? v2 : type === 1 ? xin - kq * v1 - v2 : type === 2 ? v1 * kq * 2 : v1 * 1.4 + v2 * 0.35
        R[i] = R[i] * (1 - mix) + y * comp * mix
      }
    }
    const z = (v: number) => (v < 1e-20 && v > -1e-20 ? 0 : v)
    s[0] = z(l1)
    s[1] = z(l2)
    s[2] = z(r1)
    s[3] = z(r2)
    s[4] = z(env)
    s[5] = ph
    s[6] = oct
  }
}

export const filter: PluginDef = {
  id: 'filter',
  name: 'Filter and Wah',
  kind: 'fx',
  cat: 'Filter',
  desc: 'A sweepable filter: by hand, by how hard you play (auto-wah), or in time with the song.',
  params: filterParams,
  presets: [
    pr('Open low-pass', { cutoff: 6000, res: 0.2 }),
    pr('Auto-wah', { type: 3, cutoff: 350, res: 0.55, env: 0.75, sens: 0.6, release: 140 }),
    pr('Funk quack', { type: 3, cutoff: 500, res: 0.8, env: 0.6, sens: 0.75, release: 80 }),
    pr('Reverse wah', { type: 3, cutoff: 2200, res: 0.6, env: -0.6, sens: 0.6, release: 180 }),
    pr('Wah pedal (move Cutoff)', { type: 3, cutoff: 800, res: 0.6 }),
    pr('Slow wah sweep', { type: 3, cutoff: 700, res: 0.5, depth: 0.5, rate: 0.4 }),
    pr('Dance floor sweep, 2 bars', { type: 0, cutoff: 900, res: 0.45, depth: 0.8, sync: 1 }),
    pr('Wobble 1/8', { type: 0, cutoff: 500, res: 0.5, depth: 0.7, sync: 5, drive: 0.3 }),
    pr('Muffled, next room', { type: 0, cutoff: 420, res: 0.1 }),
    pr('Thin, high-pass', { type: 1, cutoff: 600, res: 0.2 }),
    pr('Telephone', { type: 2, cutoff: 1400, res: 0.35 }),
    pr('Acid squelch', { type: 0, cutoff: 260, res: 0.85, env: 0.7, sens: 0.7, release: 90, drive: 0.4 }),
  ],
  create: (sr) => new FilterFx(sr),
}

// ---------------------------------------------------------------- pump

const PUMP_RATES = ['1 bar', '1/2', '1/4', '1/8', '1/16']
const PUMP_BEATS = [4, 2, 1, 0.5, 0.25]
const pumpParams: ParamDef[] = [
  E('rate', 'Every', PUMP_RATES, 2, { macro: 'Every' }),
  P('depth', 'Depth', 0, 1, 0.7, { ...PCT, macro: 'Depth' }),
  P('curve', 'Come back', 0, 1, 0.5, { ...PCT, macro: 'Come back' }),
  P('hold', 'Hold down', 0, 0.5, 0.05, { ...PCT }),
  P('offset', 'Shift', 0, 1, 0, { ...PCT }),
]

/**
 * Ducks the sound on every beat and lets it swell back, the way a compressor
 * keyed from the kick drum does, but with no routing: it takes its place in
 * the bar from the song. With the song stopped it keeps time by itself.
 */
class Pump extends Base implements PluginDSP {
  private sr: number
  private bpm = 120
  private pos = -1
  private ph = 0
  private gSm = 1
  constructor(sr: number) {
    super(pumpParams)
    this.sr = sr
  }
  tempo(bpm: number) {
    this.bpm = bpm
  }
  beat(pos: number) {
    this.pos = pos
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const beats = PUMP_BEATS[Math.round(p.rate)] ?? 1
    if (this.pos >= 0) {
      const cyc = this.pos / beats + p.offset
      this.ph = cyc - Math.floor(cyc)
    }
    this.pos = -1
    const inc = this.bpm / 60 / beats / this.sr
    const depth = p.depth
    const hold = p.hold
    // "come back" low: slow swell; high: back almost at once
    const power = 0.35 + (1 - p.curve) * 2.6
    let ph = this.ph
    let g = this.gSm
    for (let i = from; i < to; i++) {
      // 0 right on the beat, rising to 1 before the next
      const x = ph <= hold ? 0 : (ph - hold) / (1 - hold)
      const up = 1 - Math.pow(1 - x, power)
      const target = 1 - depth * (1 - up)
      // the drop itself takes a few milliseconds, so it never clicks
      g += (target - g) * 0.01
      L[i] *= g
      R[i] *= g
      ph += inc
      if (ph >= 1) ph -= 1
    }
    this.ph = ph
    this.gSm = g
  }
}

export const pump: PluginDef = {
  id: 'pump',
  name: 'Pump',
  kind: 'fx',
  cat: 'Dynamics',
  desc: 'Ducks on every beat and swells back, in time with the song: the dance-music breathing effect.',
  params: pumpParams,
  presets: [
    pr('Four on the floor', {}),
    pr('Gentle breath', { depth: 0.35, curve: 0.4 }),
    pr('Hard sidechain', { depth: 0.95, curve: 0.3, hold: 0.1 }),
    pr('Eighth-note pulse', { rate: 3, depth: 0.6, curve: 0.6 }),
    pr('Off-beat swell', { rate: 2, depth: 0.9, curve: 0.2, offset: 0.5 }),
    pr('Slow tide, one bar', { rate: 0, depth: 0.6, curve: 0.15 }),
    pr('Sixteenth gate', { rate: 4, depth: 1, curve: 0.9, hold: 0.3 }),
  ],
  create: (sr) => new Pump(sr),
}

// ---------------------------------------------------------------- stereo tool

const stereoParams: ParamDef[] = [
  P('width', 'Width', 0, 2, 1, { macro: 'Width' }),
  P('monobass', 'Mono below', 20, 400, 20, { ...HZ, macro: 'Mono bass' }),
  P('balance', 'Balance', -1, 1, 0, { macro: 'Balance' }),
  P('gain', 'Gain', -24, 12, 0, { unit: 'dB', macro: 'Gain' }),
  E('swap', 'Swap left and right', ['Off', 'On'], 0),
  E('flip', 'Flip polarity', ['Off', 'Left', 'Right', 'Both'], 0),
]

/** The mixing desk's small tools in one: width, bass in the middle, balance, gain, swap and polarity. */
class StereoTool extends Base implements PluginDSP {
  private sr: number
  private hp = new Biquad()
  private side = new Float32Array(128)
  private g = new Float64Array(3)
  constructor(sr: number) {
    super(stereoParams)
    this.sr = sr
    this.g[0] = -1
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    if (this.dirty) {
      this.dirty = false
      this.hp.set('hp', p.monobass, 0.707, 0, this.sr)
    }
    const n = to - from
    const side = this.side
    const swap = p.swap >= 0.5
    const flip = Math.round(p.flip)
    const fl = flip === 1 || flip === 3 ? -1 : 1
    const fr = flip === 2 || flip === 3 ? -1 : 1
    for (let i = 0; i < n; i++) {
      const l = (swap ? R[from + i] : L[from + i]) * fl
      const r = (swap ? L[from + i] : R[from + i]) * fr
      L[from + i] = (l + r) * 0.5
      side[i] = (l - r) * 0.5
    }
    // take the lows out of the sides: what is left of them sits in the middle
    if (p.monobass > 21) this.hp.run(side, 0, n)
    const gain = Math.pow(10, p.gain / 20)
    const tl = gain * (p.balance > 0 ? 1 - p.balance : 1)
    const tr = gain * (p.balance < 0 ? 1 + p.balance : 1)
    const tw = p.width
    const g = this.g
    if (g[0] < 0) {
      g[0] = tl
      g[1] = tr
      g[2] = tw
    }
    let gl = g[0], gr = g[1], w = g[2]
    const dl = (tl - gl) / n, dr = (tr - gr) / n, dw = (tw - w) / n
    for (let i = 0; i < n; i++) {
      gl += dl
      gr += dr
      w += dw
      const m = L[from + i]
      const sd = side[i] * w
      L[from + i] = (m + sd) * gl
      R[from + i] = (m - sd) * gr
    }
    g[0] = tl
    g[1] = tr
    g[2] = tw
  }
}

export const stereo: PluginDef = {
  id: 'stereo',
  name: 'Stereo Tool',
  kind: 'fx',
  cat: 'Mixing',
  desc: 'Width, bass in the middle, balance and gain: the small jobs of a mix.',
  params: stereoParams,
  presets: [
    pr('As it is', {}),
    pr('Wider', { width: 1.5 }),
    pr('Much wider', { width: 2 }),
    pr('Narrower', { width: 0.5 }),
    pr('Mono', { width: 0 }),
    pr('Bass in the middle', { monobass: 140 }),
    pr('Wide top, tight bottom', { width: 1.5, monobass: 180 }),
    pr('Quieter, 6 dB', { gain: -6 }),
    pr('Louder, 6 dB', { gain: 6 }),
  ],
  create: (sr) => new StereoTool(sr),
}

// ---------------------------------------------------------------- tape machine

const tapeParams: ParamDef[] = [
  P('drive', 'Level into the tape', 0, 1, 0.35, { ...PCT, macro: 'Warmth' }),
  P('wow', 'Wow', 0, 1, 0.15, { ...PCT, group: 'Wobble', macro: 'Wobble' }),
  P('flutter', 'Flutter', 0, 1, 0.1, { ...PCT, group: 'Wobble' }),
  P('tone', 'Top end', 2500, 18000, 11000, { ...HZ, group: 'Tone', macro: 'Top end' }),
  P('bump', 'Low bump', 0, 6, 1.5, { unit: 'dB', group: 'Tone' }),
  P('hiss', 'Hiss', 0, 1, 0, { ...PCT, group: 'Tone', macro: 'Hiss' }),
  P('out', 'Output', -12, 12, 0, { unit: 'dB' }),
]

/**
 * A tape recorder: the signal is pushed into soft saturation, the speed
 * wanders (slowly: wow; quickly: flutter), the top end is rolled off and the
 * lows get the small bump of a playback head. Hiss is there only while
 * something plays, so silence stays silent.
 */
class Tape extends Base implements PluginDSP {
  private sr: number
  private shL = new Shaper()
  private shR = new Shaper()
  private dl: Float32Array
  private dr: Float32Array
  private t = 0
  private lpL = new OnePole()
  private lpR = new OnePole()
  private lp2L = new OnePole()
  private lp2R = new OnePole()
  private bumpL = new Biquad()
  private bumpR = new Biquad()
  private noise = new Noise(0x51f3a7)
  /** [wow phase, flutter phase, signal level, hiss tone] */
  private s = new Float64Array(4)
  constructor(sr: number) {
    super(tapeParams)
    this.sr = sr
    this.dl = line(sr * 0.03)
    this.dr = line(sr * 0.03)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const sr = this.sr
    if (this.dirty) {
      this.dirty = false
      this.lpL.setFreq(p.tone, sr)
      this.lpR.setFreq(p.tone, sr)
      this.lp2L.setFreq(p.tone * 1.6, sr)
      this.lp2R.setFreq(p.tone * 1.6, sr)
      this.bumpL.set('peak', 75, 0.8, p.bump, sr)
      this.bumpR.set('peak', 75, 0.8, p.bump, sr)
    }
    const g = 1 + p.drive * p.drive * 9
    W[0] = g
    W[1] = 0.04
    W[2] = 1.5 / Math.pow(g, 0.6)
    shape(L, from, to, this.shL, 0)
    W[0] = g
    W[1] = 0.04
    W[2] = 1.5 / Math.pow(g, 0.6)
    shape(R, from, to, this.shR, 0)
    const s = this.s
    const wobble = p.wow > 0.001 || p.flutter > 0.001
    if (wobble) {
      const dl = this.dl, dr = this.dr
      const M = dl.length - 1
      const base = sr * 0.006
      const wowD = p.wow * p.wow * sr * 0.004
      const fluD = p.flutter * p.flutter * sr * 0.0005
      const wInc = 0.55 / sr, fInc = 7.3 / sr
      let wp = s[0], fp = s[1]
      let t = this.t
      for (let i = from; i < to; i++) {
        wp += wInc
        if (wp >= 1) wp -= 1
        fp += fInc
        if (fp >= 1) fp -= 1
        let q = 2 * wp - 1
        const wow = 4 * q * (1 - (q < 0 ? -q : q))
        q = 2 * fp - 1
        const flu = 4 * q * (1 - (q < 0 ? -q : q))
        dl[t & M] = L[i]
        dr[t & M] = R[i]
        const pos = t + M + 1 - (base + wow * wowD + flu * fluD)
        const ip = pos | 0
        const fr = pos - ip
        let a = dl[ip & M]
        L[i] = a + (dl[(ip + 1) & M] - a) * fr
        a = dr[ip & M]
        R[i] = a + (dr[(ip + 1) & M] - a) * fr
        t = (t + 1) | 0
      }
      this.t = t & 0x3fffffff
      s[0] = wp
      s[1] = fp
    }
    this.lpL.lp(L, from, to)
    this.lpR.lp(R, from, to)
    this.lp2L.lp(L, from, to)
    this.lp2R.lp(R, from, to)
    if (!this.bumpL.flat) {
      this.bumpL.run(L, from, to)
      this.bumpR.run(R, from, to)
    }
    const out = Math.pow(10, p.out / 20)
    const hiss = p.hiss * p.hiss * 0.02
    let lvl = s[2]
    let ht = s[3]
    const noise = this.noise
    for (let i = from; i < to; i++) {
      const m = (L[i] < 0 ? -L[i] : L[i]) + (R[i] < 0 ? -R[i] : R[i])
      // is anything playing: up fast, away again over a second or so
      const on = m > 0.0005 ? 1 : 0
      lvl += (on - lvl) * (on > lvl ? 0.01 : 0.00003)
      let hl = 0
      let hr = 0
      if (hiss > 0 && lvl > 0.001) {
        const nz = noise.next()
        ht += (nz - ht) * 0.3
        hl = (nz - ht) * hiss * lvl
        hr = (noise.next() - ht) * hiss * lvl
      }
      L[i] = (L[i] + hl) * out
      R[i] = (R[i] + hr) * out
    }
    s[2] = lvl < 1e-9 ? 0 : lvl
    s[3] = ht
  }
}

export const tape: PluginDef = {
  id: 'tape',
  name: 'Tape Machine',
  kind: 'fx',
  cat: 'Drive',
  desc: 'Warm saturation, a wandering speed and a soft top end: makes clean parts sound recorded.',
  params: tapeParams,
  presets: [
    pr('Clean studio reel', {}),
    pr('Warm glue', { drive: 0.5, wow: 0.05, flutter: 0.05, tone: 14000, bump: 2 }),
    pr('Hot and crunchy', { drive: 0.85, wow: 0.1, flutter: 0.1, tone: 9000, bump: 2.5, out: -2 }),
    pr('Cassette', { drive: 0.55, wow: 0.4, flutter: 0.35, tone: 6500, bump: 1, hiss: 0.45 }),
    pr('Worn cassette', { drive: 0.6, wow: 0.75, flutter: 0.6, tone: 4200, bump: 0, hiss: 0.65 }),
    pr('Lo-fi keys', { drive: 0.45, wow: 0.6, flutter: 0.2, tone: 5200, bump: 2, hiss: 0.3 }),
    pr('Dark and thick', { drive: 0.7, wow: 0.1, flutter: 0.05, tone: 3600, bump: 4 }),
  ],
  create: (sr) => new Tape(sr),
}

// ---------------------------------------------------------------- transient shaper

const punchParams: ParamDef[] = [
  P('attack', 'Attack', -1, 1, 0.4, { macro: 'Attack' }),
  P('sustain', 'Sustain', -1, 1, 0, { macro: 'Sustain' }),
  P('out', 'Output', -12, 12, 0, { unit: 'dB', macro: 'Output' }),
]

/**
 * Makes the hit of a sound harder or softer, and its ring longer or shorter,
 * without caring how loud it is (a compressor needs a threshold; this does
 * not). It compares a quick and a slow reading of the level: where the quick
 * one is ahead there is an attack, where the slow one is ahead, a tail.
 */
class Punch extends Base implements PluginDSP {
  /** [fast, slow, long, short, gain] */
  private s = new Float64Array(5)
  /** [fast attack, slow attack, release 50 ms, release 400 ms, release 60 ms] */
  private k = new Float64Array(5)
  constructor(sr: number) {
    super(punchParams)
    const c = (sec: number) => 1 - Math.exp(-1 / (sec * sr))
    this.k[0] = c(0.0006)
    this.k[1] = c(0.018)
    this.k[2] = c(0.05)
    this.k[3] = c(0.4)
    this.k[4] = c(0.06)
    this.s[4] = 1
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const k = this.k
    const s = this.s
    const aF = k[0], aS = k[1], r50 = k[2], r400 = k[3], r60 = k[4]
    const att = p.attack * 14
    const sus = p.sustain * 14
    const out = Math.pow(10, p.out / 20)
    let fast = s[0], slow = s[1], long = s[2], short = s[3], g = s[4]
    for (let i = from; i < to; i++) {
      const l = L[i] < 0 ? -L[i] : L[i]
      const r = R[i] < 0 ? -R[i] : R[i]
      const x = l > r ? l : r
      fast += (x - fast) * (x > fast ? aF : r50)
      slow += (x - slow) * (x > slow ? aS : r50)
      long += (x - long) * (x > long ? aF : r400)
      short += (x - short) * (x > short ? aF : r60)
      const a = fast > 1e-6 ? (fast - slow) / fast : 0
      const t = long > 1e-6 ? (long - short) / long : 0
      let db = (a > 0 ? a : 0) * att + (t > 0 ? t : 0) * sus
      if (db > 18) db = 18
      else if (db < -24) db = -24
      // 10^(db/20) by way of a quick exponential
      const target = Math.exp(db * 0.1151292546)
      g += (target - g) * 0.2
      L[i] *= g * out
      R[i] *= g * out
    }
    const z = (v: number) => (v < 1e-20 ? 0 : v)
    s[0] = z(fast)
    s[1] = z(slow)
    s[2] = z(long)
    s[3] = z(short)
    s[4] = g
  }
}

export const punch: PluginDef = {
  id: 'punch',
  name: 'Transient Shaper',
  kind: 'fx',
  cat: 'Dynamics',
  desc: 'More or less hit, more or less ring. For drums, plucked strings and anything that needs to cut or sit back.',
  params: punchParams,
  presets: [
    pr('More punch', {}),
    pr('Snap', { attack: 0.8, sustain: -0.2 }),
    pr('Tighter, less ring', { attack: 0.2, sustain: -0.6 }),
    pr('Bigger room', { attack: 0, sustain: 0.6 }),
    pr('Soften the hit', { attack: -0.6, sustain: 0.1 }),
    pr('Push it back', { attack: -0.8, sustain: 0.4, out: -2 }),
  ],
  create: (sr) => new Punch(sr),
}
