/** Plate and spring reverbs. */
import { Biquad } from '../dsp/dsp'
import { Base, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const PCT = { unit: '%' }

function line(samples: number): Float32Array {
  let n = 16
  while (n < samples + 8) n <<= 1
  return new Float32Array(n)
}

// ---------------------------------------------------------------- plate

const plateParams: ParamDef[] = [
  P('decay', 'Length', 0, 1, 0.55, { ...PCT, macro: 'Length' }),
  P('damping', 'Darkness', 0, 1, 0.35, { ...PCT, macro: 'Darkness' }),
  P('predelay', 'Pre-delay', 0, 200, 12, { unit: 'ms' }),
  P('lowcut', 'Low cut', 20, 600, 120, { curve: 'exp', unit: 'Hz' }),
  P('width', 'Width', 0, 1, 1, PCT),
  P('mix', 'Mix', 0, 1, 0.25, { ...PCT, macro: 'Mix' }),
]

/**
 * Plate reverb after Jon Dattorro's published figure-of-eight tank
 * ("Effect Design, Part 1", 1997): input diffusion, then two cross-coupled
 * halves with modulated all-passes; the output is a sum of taps.
 */
class Plate extends Base implements PluginDSP {
  private sr: number
  private k: number
  private pre: Float32Array
  private ap: Float32Array[] = []
  private len = new Int32Array(16)
  private hp = new Biquad()
  private in = new Float32Array(128)
  private t = 0
  /** [decay, damping, pre-delay samples, mix, width] and state [5] bandwidth lp, [6] damp A, [7] damp B, [8] tank A out, [9] tank B out, [10] lfo phase */
  private c = new Float64Array(12)
  constructor(sr: number) {
    super(plateParams)
    this.sr = sr
    const k = (this.k = sr / 29761)
    this.pre = line(sr * 0.21)
    // 0-3 input diffusers, 4 mod all-pass A, 5 delay A1, 6 all-pass A2, 7 delay A2, 8 mod all-pass B, 9 delay B1, 10 all-pass B2, 11 delay B2
    const lens = [142, 107, 379, 277, 672, 4453, 1800, 3720, 908, 4217, 2656, 3163]
    lens.forEach((n, i) => {
      this.len[i] = Math.round(n * k)
      this.ap.push(line(this.len[i] + 40 * k))
    })
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    const sr = this.sr
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      c[0] = 0.3 + 0.56 * p.decay
      c[1] = p.damping * 0.85
      c[2] = Math.round((p.predelay / 1000) * sr)
      c[3] = p.mix
      c[4] = p.width
      this.hp.set('hp', p.lowcut, 0.707, 0, sr)
    }
    const n = to - from
    const inp = this.in
    for (let i = 0; i < n; i++) inp[i] = (L[from + i] + R[from + i]) * 0.5
    this.hp.run(inp, 0, n)
    const decay = c[0], damp = c[1], preN = c[2], mix = c[3], width = c[4]
    // dry stays at full level up to half way, then fades out: at 100 % the effect is all wet (for use on a send bus)
    const dry = mix <= 0.5 ? 1 : 2 - 2 * mix
    const wet = mix * 0.7
    const k = this.k
    const len = this.len
    const pre = this.pre
    const preM = pre.length - 1
    const b0 = this.ap[0], b1 = this.ap[1], b2 = this.ap[2], b3 = this.ap[3]
    const mA = this.ap[4], dA1 = this.ap[5], aA2 = this.ap[6], dA2 = this.ap[7]
    const mB = this.ap[8], dB1 = this.ap[9], aB2 = this.ap[10], dB2 = this.ap[11]
    const M0 = b0.length - 1, M1 = b1.length - 1, M2 = b2.length - 1, M3 = b3.length - 1
    const MmA = mA.length - 1, MdA1 = dA1.length - 1, MaA2 = aA2.length - 1, MdA2 = dA2.length - 1
    const MmB = mB.length - 1, MdB1 = dB1.length - 1, MaB2 = aB2.length - 1, MdB2 = dB2.length - 1
    const n0 = len[0], n1 = len[1], n2 = len[2], n3 = len[3]
    const nmA = len[4], ndA1 = len[5], naA2 = len[6], ndA2 = len[7]
    const nmB = len[8], ndB1 = len[9], naB2 = len[10], ndB2 = len[11]
    // output taps, scaled to the sample rate
    const t1 = (266 * k) | 0, t2 = (2974 * k) | 0, t3 = (1913 * k) | 0, t4 = (1996 * k) | 0, t5 = (1990 * k) | 0, t6 = (187 * k) | 0, t7 = (1066 * k) | 0
    const u1 = (353 * k) | 0, u2 = (3627 * k) | 0, u3 = (1228 * k) | 0, u4 = (2673 * k) | 0, u5 = (2111 * k) | 0, u6 = (335 * k) | 0, u7 = (121 * k) | 0
    const exc = 8 * k
    const lfoInc = 0.9 / sr
    let t = this.t
    let bw = c[5], lpA = c[6], lpB = c[7], outA = c[8], outB = c[9], ph = c[10]
    for (let i = 0; i < n; i++) {
      pre[t & preM] = inp[i]
      let x = pre[(t - preN) & preM]
      bw += (x - bw) * 0.9995
      x = bw
      // input diffusion
      let z = b0[(t - n0) & M0]
      let v = x - 0.75 * z
      b0[t & M0] = v
      x = z + 0.75 * v
      z = b1[(t - n1) & M1]
      v = x - 0.75 * z
      b1[t & M1] = v
      x = z + 0.75 * v
      z = b2[(t - n2) & M2]
      v = x - 0.625 * z
      b2[t & M2] = v
      x = z + 0.625 * v
      z = b3[(t - n3) & M3]
      v = x - 0.625 * z
      b3[t & M3] = v
      x = z + 0.625 * v
      // slow modulation of the two tank all-passes
      ph += lfoInc
      if (ph >= 1) ph -= 1
      const q = 2 * ph - 1
      const lfo = 4 * q * (1 - (q < 0 ? -q : q))
      // half A
      let pos = t + MmA + 1 - (nmA + exc * lfo)
      let ip = pos | 0
      let a = mA[ip & MmA]
      z = a + (mA[(ip + 1) & MmA] - a) * (pos - ip)
      v = x + outB * decay + 0.7 * z
      mA[t & MmA] = v
      let y = z - 0.7 * v
      z = dA1[(t - ndA1) & MdA1]
      dA1[t & MdA1] = y
      lpA += (z - lpA) * (1 - damp)
      y = lpA * decay
      z = aA2[(t - naA2) & MaA2]
      v = y - 0.5 * z
      aA2[t & MaA2] = v
      y = z + 0.5 * v
      const nextA = dA2[(t - ndA2) & MdA2]
      dA2[t & MdA2] = y
      // half B
      pos = t + MmB + 1 - (nmB - exc * lfo)
      ip = pos | 0
      a = mB[ip & MmB]
      z = a + (mB[(ip + 1) & MmB] - a) * (pos - ip)
      v = x + outA * decay + 0.7 * z
      mB[t & MmB] = v
      y = z - 0.7 * v
      z = dB1[(t - ndB1) & MdB1]
      dB1[t & MdB1] = y
      lpB += (z - lpB) * (1 - damp)
      y = lpB * decay
      z = aB2[(t - naB2) & MaB2]
      v = y - 0.5 * z
      aB2[t & MaB2] = v
      y = z + 0.5 * v
      const nextB = dB2[(t - ndB2) & MdB2]
      dB2[t & MdB2] = y
      outA = nextA
      outB = nextB
      // output taps
      const wl = dB1[(t - t1) & MdB1] + dB1[(t - t2) & MdB1] - aB2[(t - t3) & MaB2] + dB2[(t - t4) & MdB2] - dA1[(t - t5) & MdA1] - aA2[(t - t6) & MaA2] - dA2[(t - t7) & MdA2]
      const wr = dA1[(t - u1) & MdA1] + dA1[(t - u2) & MdA1] - aA2[(t - u3) & MaA2] + dA2[(t - u4) & MdA2] - dB1[(t - u5) & MdB1] - aB2[(t - u6) & MaB2] - dB2[(t - u7) & MdB2]
      const mid = (wl + wr) * 0.5
      const side = (wl - wr) * 0.5 * width
      L[from + i] = L[from + i] * dry + (mid + side) * wet
      R[from + i] = R[from + i] * dry + (mid - side) * wet
      t = (t + 1) | 0
    }
    this.t = t & 0x3fffffff
    c[5] = bw < 1e-20 && bw > -1e-20 ? 0 : bw
    c[6] = lpA < 1e-20 && lpA > -1e-20 ? 0 : lpA
    c[7] = lpB < 1e-20 && lpB > -1e-20 ? 0 : lpB
    c[8] = outA < 1e-20 && outA > -1e-20 ? 0 : outA
    c[9] = outB < 1e-20 && outB > -1e-20 ? 0 : outB
    c[10] = ph
  }
}

export const plate: PluginDef = {
  id: 'plate',
  name: 'Plate Reverb',
  kind: 'fx',
  cat: 'Space',
  desc: 'A smooth, dense studio plate. Good on voices and snares.',
  params: plateParams,
  presets: [
    pr('Vocal plate', {}),
    pr('Small room', { decay: 0.2, damping: 0.5, predelay: 4, mix: 0.2 }),
    pr('Bright snare', { decay: 0.4, damping: 0.1, predelay: 0, mix: 0.3 }),
    pr('Long hall', { decay: 0.85, damping: 0.45, predelay: 30, mix: 0.3 }),
    pr('Dark cloud', { decay: 0.95, damping: 0.8, predelay: 40, mix: 0.45 }),
    pr('Send (all wet)', { mix: 1, decay: 0.6 }),
  ],
  create: (sr) => new Plate(sr),
}

// ---------------------------------------------------------------- spring

const springParams: ParamDef[] = [
  P('decay', 'Length', 0, 1, 0.55, { ...PCT, macro: 'Length' }),
  P('tone', 'Tone', 0, 1, 0.5, { ...PCT, macro: 'Tone' }),
  P('drip', 'Drip', 0, 1, 0.6, { ...PCT, macro: 'Drip' }),
  P('mix', 'Mix', 0, 1, 0.3, { ...PCT, macro: 'Mix' }),
]

const SECTIONS = 32

/**
 * Spring tank: two springs, each a loop of a delay and a long chain of
 * stretched all-pass filters. The chain makes high frequencies arrive later
 * than low ones, more so on every trip round the loop: the springy "drip".
 */
class Spring extends Base implements PluginDSP {
  private sr: number
  private D: number
  private sa: Float64Array
  private sb: Float64Array
  private da: Float32Array
  private db: Float32Array
  private na: number
  private nb: number
  private hp = new Biquad()
  private in = new Float32Array(128)
  private t = 0
  private r = 0
  /** [feedback, lp coef, all-pass coef, mix] and state [4] lp A, [5] lp B */
  private c = new Float64Array(6)
  constructor(sr: number) {
    super(springParams)
    this.sr = sr
    this.D = Math.max(2, Math.round(sr / 12000))
    this.sa = new Float64Array(SECTIONS * this.D)
    this.sb = new Float64Array(SECTIONS * this.D)
    this.na = Math.round(0.033 * sr)
    this.nb = Math.round(0.041 * sr)
    this.da = line(this.na)
    this.db = line(this.nb)
    this.hp.set('hp', 160, 0.707, 0, sr)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      c[0] = 0.45 + 0.47 * p.decay
      c[1] = 1 - Math.exp((-2 * Math.PI * (1800 + p.tone * 4200)) / this.sr)
      c[2] = 0.35 + 0.4 * p.drip
      c[3] = p.mix
    }
    const n = to - from
    const inp = this.in
    for (let i = 0; i < n; i++) inp[i] = (L[from + i] + R[from + i]) * 0.5
    this.hp.run(inp, 0, n)
    const fb = c[0], lpC = c[1], a = c[2], mix = c[3]
    const dry = mix <= 0.5 ? 1 : 2 - 2 * mix
    const wet = mix * 0.8
    const D = this.D
    const sa = this.sa
    const sb = this.sb
    const da = this.da
    const db = this.db
    const ma = da.length - 1
    const mb = db.length - 1
    const na = this.na
    const nb = this.nb
    let t = this.t
    let r = this.r
    let lpA = c[4]
    let lpB = c[5]
    for (let i = 0; i < n; i++) {
      const x = inp[i]
      let ya = x + da[(t - na) & ma] * fb
      let yb = x - db[(t - nb) & mb] * fb
      for (let k = r; k < SECTIONS * D; k += D) {
        let z = sa[k]
        let v = ya - a * z
        sa[k] = v
        ya = z + a * v
        z = sb[k]
        v = yb - a * z
        sb[k] = v
        yb = z + a * v
      }
      r = r + 1 === D ? 0 : r + 1
      lpA += (ya - lpA) * lpC
      lpB += (yb - lpB) * lpC
      da[t & ma] = lpA
      db[t & mb] = lpB
      t = (t + 1) | 0
      L[from + i] = L[from + i] * dry + (lpA * 0.8 + lpB * 0.25) * wet
      R[from + i] = R[from + i] * dry + (lpB * 0.8 + lpA * 0.25) * wet
    }
    this.t = t & 0x3fffffff
    this.r = r
    c[4] = lpA < 1e-20 && lpA > -1e-20 ? 0 : lpA
    c[5] = lpB < 1e-20 && lpB > -1e-20 ? 0 : lpB
  }
}

export const spring: PluginDef = {
  id: 'spring',
  name: 'Spring Reverb',
  kind: 'fx',
  cat: 'Space',
  desc: 'The splashy, boingy reverb of a guitar amp.',
  params: springParams,
  presets: [pr('Amp spring', {}), pr('Surf', { decay: 0.8, drip: 0.9, tone: 0.65, mix: 0.45 }), pr('Short and dark', { decay: 0.3, tone: 0.2, drip: 0.4, mix: 0.25 }), pr('Send (all wet)', { mix: 1 })],
  create: (sr) => new Spring(sr),
}
