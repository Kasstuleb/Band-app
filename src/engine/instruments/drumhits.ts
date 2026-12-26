/**
 * Drums that are not a drum machine: hand percussion, big drums, things found around the house, a game console,
 * digital bells, a mouth and glitches. Each one is a short recipe (what rings, what hisses, how often it is struck)
 * played by one voice, so a new kit is twelve lines of numbers and no recordings.
 */
import { DRUM_IDS } from '../../core/drumkit'
import { SVF, TAU } from '../dsp/dsp'

/** What rings: [times the pitch, level, seconds to fall to a third] */
type Partial3 = [ratio: number, level: number, decay: number]
/** What hisses: filter kind (0 low, 1 band, 2 high), its frequency and sharpness, level, decay, fade-in */
type Hiss = [kind: 0 | 1 | 2, hz: number, q: number, level: number, decay: number, attack?: number]

interface Recipe {
  /** loudness, set so that a drum sits where the same drum of the other kits does */
  g: number
  hz?: number
  /** starts this much higher (or lower), and settles in this many seconds */
  bend?: [amount: number, seconds: number]
  ring?: Partial3[]
  square?: boolean
  /** a second oscillator shaking the first one's phase: clangs and digital bells */
  fm?: [ratio: number, depth: number, decay: number]
  hiss?: Hiss[]
  /** struck again and again: how many times, seconds between, how much of the level is left each time */
  rep?: [times: number, gap: number, left: number]
  /** held samples and few levels, like an old game: [samples a second, levels] */
  crush?: [rate: number, levels: number]
  drive?: number
}

/** One kit character: twelve recipes in the order of DRUM_IDS. */
type Family = [Recipe, Recipe, Recipe, Recipe, Recipe, Recipe, Recipe, Recipe, Recipe, Recipe, Recipe, Recipe]

const HAND: Family = [
  { g: 1.04, hz: 74, bend: [0.5, 0.03], ring: [[1, 1, 0.11], [1.9, 0.35, 0.05], [3.4, 0.15, 0.02]], hiss: [[0, 500, 0.6, 0.9, 0.012]] },
  { g: 1.49, hz: 210, ring: [[1, 0.45, 0.035], [2.3, 0.35, 0.025]], hiss: [[1, 2600, 0.7, 1, 0.035], [2, 5000, 0.7, 0.35, 0.07]] },
  { g: 1.14, hiss: [[1, 1450, 1.4, 1.6, 0.02], [1, 3100, 1, 0.5, 0.012]], rep: [2, 0.007, 1.2] },
  { g: 1.17, hz: 2480, ring: [[1, 1, 0.022], [2.71, 0.15, 0.008]] },
  { g: 0.86, hiss: [[2, 6500, 0.8, 0.8, 0.014, 0.006]] },
  { g: 0.61, hiss: [[1, 3600, 2.5, 1.4, 0.007]], rep: [18, 0.014, 0.98] },
  { g: 0.94, hz: 112, bend: [0.12, 0.04], ring: [[1, 1, 0.16], [1.6, 0.3, 0.07], [2.3, 0.12, 0.04]], hiss: [[1, 900, 0.8, 0.5, 0.01]] },
  { g: 0.93, hz: 205, bend: [0.08, 0.03], ring: [[1, 1, 0.12], [1.56, 0.35, 0.05], [2.4, 0.2, 0.03]], hiss: [[1, 1600, 0.8, 0.6, 0.009]] },
  { g: 0.92, hz: 395, bend: [0.05, 0.02], ring: [[1, 1, 0.06], [1.62, 0.45, 0.03], [2.6, 0.2, 0.015]], hiss: [[1, 2600, 0.8, 0.7, 0.007]] },
  { g: 0.76, hz: 690, ring: [[1, 1, 0.1], [2.42, 0.5, 0.06], [3.9, 0.25, 0.03]] },
  { g: 1.16, hiss: [[2, 4200, 0.8, 0.5, 0.05], [1, 2800, 3, 0.7, 0.012]], rep: [34, 0.036, 0.94] },
  { g: 1.5, hiss: [[1, 5200, 1, 1, 0.032, 0.016], [1, 2400, 2, 0.5, 0.02]], rep: [2, 0.045, 0.6] },
]

const BIG: Family = [
  { g: 0.81, hz: 57, bend: [0.35, 0.06], ring: [[1, 1, 0.48], [1.59, 0.5, 0.28], [2.14, 0.35, 0.2], [2.65, 0.2, 0.12]], hiss: [[0, 700, 0.6, 1.3, 0.03]], drive: 1.6 },
  { g: 0.49, hz: 165, bend: [0.1, 0.02], ring: [[1, 0.7, 0.09], [1.6, 0.4, 0.06]], hiss: [[1, 2100, 0.5, 1.1, 0.17]], rep: [3, 0.028, 1.5] },
  { g: 0.91, hz: 1250, ring: [[1, 0.5, 0.012], [2.3, 0.3, 0.008]], hiss: [[1, 2100, 2, 1, 0.014]], rep: [6, 0.011, 0.85] },
  { g: 0.83, hz: 620, ring: [[1, 1, 0.035], [2.4, 0.6, 0.02], [4.1, 0.3, 0.01]], hiss: [[1, 3000, 0.8, 0.4, 0.006]] },
  { g: 0.52, hz: 2900, ring: [[1, 0.4, 0.035], [1.34, 0.4, 0.03], [1.77, 0.35, 0.026], [2.23, 0.3, 0.02]], hiss: [[2, 5000, 0.7, 0.3, 0.02]] },
  { g: 0.4, hz: 2300, ring: [[1, 0.4, 0.5], [1.34, 0.4, 0.42], [1.77, 0.35, 0.36], [2.23, 0.3, 0.3], [2.9, 0.25, 0.2]], hiss: [[2, 5000, 0.7, 0.35, 0.12]] },
  { g: 0.76, hz: 43, bend: [0.2, 0.08], ring: [[1, 1, 0.75], [1.59, 0.7, 0.45], [2.3, 0.35, 0.25]], hiss: [[0, 420, 0.6, 1.2, 0.05]], drive: 1.4 },
  { g: 0.74, hz: 80, bend: [0.15, 0.05], ring: [[1, 1, 0.36], [1.59, 0.5, 0.2], [2.14, 0.3, 0.14]], hiss: [[0, 900, 0.6, 1, 0.025]] },
  { g: 0.83, hz: 330, bend: [0.06, 0.02], ring: [[1, 1, 0.075], [1.7, 0.6, 0.05], [2.7, 0.3, 0.03]], hiss: [[1, 2400, 0.8, 0.8, 0.012]] },
  { g: 0.58, hz: 870, ring: [[1, 0.6, 0.3], [1.98, 0.7, 0.36], [2.81, 0.6, 0.25], [4.3, 0.4, 0.16], [5.7, 0.3, 0.1]], hiss: [[2, 4000, 0.7, 0.6, 0.004]] },
  { g: 0.38, hz: 98, bend: [-0.04, 0.3], ring: [[1, 0.8, 0.85], [1.47, 0.6, 0.8], [2.09, 0.6, 0.7], [2.56, 0.5, 0.55], [3.42, 0.45, 0.45], [4.91, 0.4, 0.3]], hiss: [[1, 1400, 0.5, 0.25, 0.5, 0.08]] },
  { g: 0.76, hz: 4100, ring: [[1, 0.5, 0.05], [1.13, 0.5, 0.045], [1.41, 0.4, 0.04], [1.83, 0.3, 0.03]], rep: [4, 0.034, 0.75] },
]

const FOUND: Family = [
  { g: 1.06, hz: 92, bend: [0.3, 0.015], ring: [[1, 1, 0.045], [1.7, 0.5, 0.03], [2.9, 0.3, 0.02]], hiss: [[0, 900, 0.6, 1.2, 0.022]] },
  { g: 1.37, hiss: [[2, 2300, 0.6, 0.9, 0.045], [1, 900, 1, 0.5, 0.02]], rep: [4, 0.013, 0.8] },
  { g: 0.88, hz: 128, ring: [[1, 0.6, 0.03], [2.2, 0.3, 0.02]], hiss: [[0, 1900, 0.7, 1.8, 0.018]] },
  { g: 1.33, hz: 1150, ring: [[1, 1, 0.008], [2.9, 0.5, 0.004]] },
  { g: 0.83, hiss: [[2, 8500, 0.7, 0.9, 0.018, 0.003]] },
  { g: 0.66, hiss: [[1, 8000, 0.8, 1.2, 0.17, 0.03], [1, 4200, 3, 0.3, 0.12, 0.02]] },
  { g: 0.6, hz: 96, ring: [[1, 1, 0.3], [1.51, 0.7, 0.25], [2.27, 0.6, 0.3], [3.4, 0.4, 0.2], [5.3, 0.3, 0.12]], hiss: [[1, 1300, 0.7, 0.6, 0.012]] },
  { g: 0.86, hz: 238, ring: [[1, 1, 0.045], [1.87, 0.6, 0.035], [2.93, 0.4, 0.03], [4.4, 0.25, 0.015]], hiss: [[1, 1900, 0.8, 0.6, 0.012]] },
  { g: 0.87, hz: 610, bend: [0.03, 0.02], ring: [[1, 1, 0.13], [3.3, 0.3, 0.03]], hiss: [[1, 1200, 2, 0.7, 0.03, 0.004]] },
  { g: 0.69, hz: 2093, ring: [[1, 1, 0.32], [2.32, 0.5, 0.2], [4.25, 0.3, 0.1]] },
  { g: 0.44, hz: 410, ring: [[1, 0.5, 0.6], [1.73, 0.6, 0.55], [2.61, 0.5, 0.42], [3.9, 0.5, 0.35], [5.22, 0.4, 0.26], [6.7, 0.35, 0.2]], hiss: [[2, 5000, 0.7, 0.5, 0.02]] },
  { g: 0.84, hz: 4300, ring: [[1, 0.5, 0.022], [1.27, 0.5, 0.018], [1.62, 0.4, 0.024], [2.08, 0.3, 0.014]], hiss: [[2, 7000, 0.7, 0.2, 0.012]], rep: [7, 0.026, 0.9] },
]

const CHIP: Family = [
  { g: 1.41, hz: 52, bend: [6, 0.03], ring: [[1, 1, 0.12]], square: true, crush: [11000, 12] },
  { g: 1.53, hz: 190, bend: [1.2, 0.02], ring: [[1, 0.4, 0.05]], square: true, hiss: [[0, 9000, 0.6, 1, 0.09]], crush: [9000, 8] },
  { g: 1.41, hiss: [[1, 2600, 0.6, 1.8, 0.03]], rep: [3, 0.03, 1], crush: [6500, 6] },
  { g: 1.67, hz: 1320, ring: [[1, 1, 0.012]], square: true, crush: [22000, 8] },
  { g: 0.81, hiss: [[2, 5000, 0.7, 1, 0.012]], crush: [16000, 6] },
  { g: 0.48, hiss: [[2, 4000, 0.7, 1, 0.12]], crush: [13000, 5] },
  { g: 1.29, hz: 98, bend: [2.2, 0.07], ring: [[1, 1, 0.14]], square: true, crush: [8000, 10] },
  { g: 1.32, hz: 165, bend: [2.2, 0.06], ring: [[1, 1, 0.11]], square: true, crush: [10000, 10] },
  { g: 1.35, hz: 262, bend: [2.2, 0.05], ring: [[1, 1, 0.09]], square: true, crush: [13000, 10] },
  { g: 1.19, hz: 1319, bend: [-0.25, 0.035], ring: [[1, 1, 0.14]], square: true, crush: [24000, 16] },
  { g: 0.97, hiss: [[0, 3800, 0.7, 1.4, 0.4]], crush: [3600, 5] },
  { g: 1.9, hiss: [[1, 3200, 1.5, 1.4, 0.014]], rep: [2, 0.05, 0.7], crush: [7000, 4] },
]

const FM: Family = [
  { g: 0.98, hz: 50, bend: [2.2, 0.018], ring: [[1, 1, 0.17]], fm: [1.41, 4, 0.02], drive: 1.6 },
  { g: 0.89, hz: 196, ring: [[1, 0.8, 0.075], [1.51, 0.5, 0.06]], fm: [2.73, 7, 0.07], hiss: [[2, 3000, 0.7, 0.35, 0.05]] },
  { g: 0.65, hz: 830, ring: [[1, 1, 0.03]], fm: [3.17, 9, 0.05], rep: [3, 0.012, 1.1] },
  { g: 1.35, hz: 1050, ring: [[1, 1, 0.016]], fm: [1.73, 3, 0.01] },
  { g: 0.63, hz: 5200, ring: [[1, 0.7, 0.018], [1.37, 0.5, 0.016]], fm: [1.414, 5, 0.03] },
  { g: 0.48, hz: 4300, ring: [[1, 0.7, 0.2], [1.37, 0.5, 0.17]], fm: [1.414, 5, 0.4] },
  { g: 1.02, hz: 87, bend: [0.8, 0.05], ring: [[1, 1, 0.24]], fm: [1.5, 3, 0.06] },
  { g: 1.05, hz: 147, bend: [0.8, 0.04], ring: [[1, 1, 0.2]], fm: [1.5, 3, 0.05] },
  { g: 1.11, hz: 247, bend: [0.8, 0.035], ring: [[1, 1, 0.16]], fm: [1.5, 3, 0.05] },
  { g: 0.82, hz: 784, ring: [[1, 1, 0.42], [2, 0.3, 0.2]], fm: [3.5, 2.4, 0.18] },
  { g: 0.66, hz: 1730, ring: [[1, 0.6, 0.6], [1.483, 0.5, 0.5], [2.21, 0.4, 0.35]], fm: [2.37, 6, 0.9] },
  { g: 1.04, hz: 3520, ring: [[1, 0.8, 0.02], [1.5, 0.5, 0.02]], fm: [0.71, 4, 0.05], rep: [2, 0.055, 0.7] },
]

const MOUTH: Family = [
  { g: 1.08, hz: 82, bend: [1.3, 0.022], ring: [[1, 1, 0.07], [2, 0.35, 0.03]], hiss: [[0, 420, 0.8, 1.6, 0.02], [1, 2800, 1, 0.25, 0.006]] },
  { g: 1.37, hz: 230, ring: [[1, 0.2, 0.03]], hiss: [[1, 1750, 2.4, 1.6, 0.022], [1, 4300, 1.2, 0.7, 0.07, 0.008]] },
  { g: 0.6, hz: 1900, ring: [[1, 0.35, 0.006]], hiss: [[1, 2250, 5, 2.4, 0.013]] },
  { g: 1.23, hz: 1150, bend: [0.9, 0.012], ring: [[1, 1, 0.012], [2.1, 0.3, 0.006]] },
  { g: 0.62, hiss: [[2, 7200, 1.2, 0.9, 0.015], [1, 3900, 3, 0.4, 0.004]] },
  { g: 0.58, hiss: [[2, 6200, 1.2, 0.8, 0.11, 0.012]] },
  { g: 1.03, hz: 104, bend: [0.15, 0.02], ring: [[1, 1, 0.055], [2.1, 0.4, 0.03]], hiss: [[0, 1300, 0.7, 1, 0.012]] },
  { g: 0.8, hz: 176, bend: [-0.12, 0.05], ring: [[1, 0.9, 0.1], [2, 0.55, 0.08], [3, 0.5, 0.07], [4, 0.25, 0.05], [5, 0.12, 0.04]] },
  { g: 0.94, hz: 262, bend: [-0.12, 0.04], ring: [[1, 0.7, 0.09], [2, 0.6, 0.08], [3, 0.35, 0.06], [4, 0.3, 0.05]] },
  { g: 1.28, hz: 900, bend: [-0.6, 0.02], ring: [[1, 1, 0.03]] },
  { g: 1.23, hiss: [[1, 1800, 1.5, 1.3, 0.025], [1, 3700, 1, 1, 0.33, 0.03]] },
  { g: 1.11, hiss: [[1, 2900, 1.6, 1.3, 0.05, 0.035]] },
]

const GLITCH: Family = [
  { g: 1.2, hz: 44, bend: [14, 0.004], ring: [[1, 1, 0.13]] },
  { g: 1.72, hz: 320, ring: [[1, 0.4, 0.01]], hiss: [[1, 5200, 0.6, 1.4, 0.03]], crush: [15000, 3], rep: [2, 0.021, 0.8] },
  { g: 1.4, hz: 740, ring: [[1, 0.7, 0.004]], hiss: [[1, 2400, 1, 1, 0.003]], rep: [9, 0.0125, 0.9] },
  { g: 1.49, hz: 3300, ring: [[1, 1, 0.0025]] },
  { g: 0.83, hz: 9200, ring: [[1, 0.7, 0.003]], hiss: [[2, 9000, 0.7, 1, 0.003]] },
  { g: 0.49, hiss: [[1, 6400, 3, 1.6, 0.0035]], rep: [26, 0.0085, 0.95] },
  { g: 1.15, hz: 131, ring: [[1, 1, 0.1]], fm: [0.5, 1.2, 0.2] },
  { g: 1.25, hz: 523, ring: [[1, 1, 0.05]] },
  { g: 1.27, hz: 1046, bend: [1, 0.006], ring: [[1, 1, 0.045]] },
  { g: 0.63, hz: 3136, ring: [[1, 1, 0.24], [1.007, 0.8, 0.24]] },
  { g: 1.09, hz: 220, ring: [[1, 0.15, 0.3]], hiss: [[1, 2600, 0.8, 1.6, 0.16, 0.42]] },
  { g: 1.76, hiss: [[1, 1900, 2, 1.2, 0.002], [2, 6000, 0.7, 0.6, 0.0012]], rep: [14, 0.019, 0.93] },
]

const FAMILIES = [HAND, BIG, FOUND, CHIP, FM, MOUTH, GLITCH]

/** A drum's last hit renders here, 128 samples at most (one voice at a time). */
export const HIT = new Float64Array(128)
const A = new Float64Array(128)
const RINGS = 6
const HISSES = 2
const SEED = new Int32Array([0x51f1c3])

const fall = (seconds: number, sr: number) => Math.exp(-1 / (seconds * sr))
const soft = (x: number) => (x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x))

export class Hit {
  active = false
  /** which of the twelve drums this voice is */
  private slot: number
  private sr: number
  private r: Recipe | null = null
  /** per partial: phase, step, level, fall, level at the strike */
  private ring = new Float64Array(RINGS * 5)
  /** per hiss: level, fall, level at the strike, fade-in reached, fade-in step */
  private hiss = new Float64Array(HISSES * 5)
  private f = [new SVF(), new SVF()]
  /** 0 bend, 1 its fall, 2 fm phase, 3 fm step, 4 fm depth, 5 its fall, 6 held sample, 7 hold phase, 8 hold step, 9 strike level, 10 choke, 11 its fall */
  private st = new Float64Array(12)
  private rings = 0
  private hisses = 0
  private left = 0
  private gap = 0
  private wait = 0

  constructor(sr: number, slot: number) {
    this.sr = sr
    this.slot = slot
  }

  /** `c` is the family, counted from the first one in this file. Decay and tone at 0.5 are the drum as designed. */
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const r = FAMILIES[c][this.slot]
    const st = this.st
    const long = Math.pow(2, (decay - 0.5) * 3)
    const bright = Math.pow(2, (tone - 0.5) * 2)
    this.r = r
    const level = vel * r.g
    const hz = (r.hz ?? 0) * tr
    this.rings = r.ring ? r.ring.length : 0
    for (let k = 0; k < this.rings; k++) {
      const [ratio, amp, d] = r.ring![k]
      const o = k * 5
      this.ring[o] = 0
      // nothing above what can be played back: a partial up there would fold down as a wrong note
      const step = (hz * ratio) / sr
      this.ring[o + 1] = step
      this.ring[o + 4] = step > 0.42 ? 0 : amp * level * (k ? bright : 1)
      this.ring[o + 2] = this.ring[o + 4]
      this.ring[o + 3] = fall(d * long, sr)
    }
    this.hisses = r.hiss ? r.hiss.length : 0
    for (let k = 0; k < this.hisses; k++) {
      const [, fc, q, amp, d, att] = r.hiss![k]
      const o = k * 5
      this.f[k].reset()
      this.f[k].set(fc * tr * bright, q, sr)
      this.hiss[o] = this.hiss[o + 2] = amp * level
      this.hiss[o + 1] = fall(d * long, sr)
      this.hiss[o + 3] = att ? 0 : 1
      this.hiss[o + 4] = att ? 1 / (att * sr) : 0
    }
    st[0] = r.bend ? r.bend[0] : 0
    st[1] = r.bend ? fall(r.bend[1], sr) : 0
    st[2] = 0
    st[3] = r.fm ? (hz * r.fm[0]) / sr : 0
    st[4] = r.fm ? r.fm[1] * bright : 0
    st[5] = r.fm ? fall(r.fm[2] * long, sr) : 0
    st[6] = 0
    st[7] = 1
    st[8] = r.crush ? Math.min(1, (r.crush[0] * bright) / sr) : 1
    st[9] = 1
    st[10] = 1
    st[11] = 1
    this.left = r.rep ? r.rep[0] - 1 : 0
    this.gap = r.rep ? Math.max(1, Math.round(r.rep[1] * sr)) : 0
    this.wait = this.gap
    this.active = true
  }

  /** End quickly, without a click. */
  choke() {
    if (this.active) this.st[11] = fall(0.004, this.sr)
  }

  private strikeAgain() {
    const st = this.st
    st[9] *= this.r!.rep![2]
    for (let k = 0; k < this.rings; k++) this.ring[k * 5 + 2] = this.ring[k * 5 + 4] * st[9]
    for (let k = 0; k < this.hisses; k++) this.hiss[k * 5] = this.hiss[k * 5 + 2] * st[9]
    this.left--
    // a hand is never quite even: up to a fifth early or late
    let s = SEED[0]
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    SEED[0] = s
    this.wait = Math.max(1, Math.round(this.gap * (1 + (s / 2147483648) * 0.2)))
  }

  /** Render n samples (128 at most) into HIT. */
  run(n: number) {
    for (let i = 0; i < n; i++) HIT[i] = 0
    // strikes fall inside a block: render up to the next one, strike, go on
    let from = 0
    while (from < n) {
      const to = this.left > 0 ? Math.min(n, from + this.wait) : n
      this.part(from, to)
      if (this.left > 0) {
        this.wait -= to - from
        if (this.wait <= 0) this.strikeAgain()
      }
      from = to
    }
    const st = this.st
    const r = this.r!
    if (r.crush) {
      const levels = r.crush[1]
      let held = st[6], ph = st[7]
      const step = st[8]
      for (let i = 0; i < n; i++) {
        ph += step
        if (ph >= 1) {
          ph -= 1
          held = Math.round(HIT[i] * levels) / levels
        }
        HIT[i] = held
      }
      st[6] = held
      st[7] = ph
    }
    const drive = r.drive ?? 0
    let ch = st[10]
    const cd = st[11]
    for (let i = 0; i < n; i++) {
      HIT[i] = (drive ? soft(HIT[i] * drive) : HIT[i]) * ch
      ch *= cd
    }
    st[10] = ch
    if (this.left > 0 && ch > 0.0004) return
    let most = 0
    for (let k = 0; k < this.rings; k++) most = Math.max(most, this.ring[k * 5 + 2])
    for (let k = 0; k < this.hisses; k++) most = Math.max(most, this.hiss[k * 5])
    if (most * ch < 0.0004) this.active = false
  }

  private part(from: number, to: number) {
    const st = this.st
    if (this.rings) {
      const square = !!this.r!.square
      const bDec = st[1], mStep = st[3], mDec = st[5]
      const bend0 = st[0], mPh0 = st[2], depth0 = st[4]
      let bend = bend0, mPh = mPh0, depth = depth0
      for (let k = 0; k < this.rings; k++) {
        const o = k * 5
        let ph = this.ring[o], amp = this.ring[o + 2]
        const step = this.ring[o + 1], d = this.ring[o + 3]
        // every partial goes through the same bend and the same shake
        bend = bend0
        mPh = mPh0
        depth = depth0
        for (let i = from; i < to; i++) {
          ph += step * (1 + bend)
          ph -= Math.floor(ph)
          bend *= bDec
          let x: number
          if (square) x = ph < 0.5 ? 0.7 : -0.7
          else if (mStep) {
            x = Math.sin(TAU * ph + Math.sin(TAU * mPh) * depth)
            mPh += mStep
            if (mPh >= 1) mPh -= Math.floor(mPh)
            depth *= mDec
          } else x = Math.sin(TAU * ph)
          HIT[i] += x * amp
          amp *= d
        }
        this.ring[o] = ph
        this.ring[o + 2] = amp
      }
      st[0] = bend
      st[2] = mPh
      st[4] = depth
    }
    for (let k = 0; k < this.hisses; k++) {
      let s = SEED[0]
      for (let i = from; i < to; i++) {
        s ^= s << 13
        s ^= s >>> 17
        s ^= s << 5
        A[i] = s / 2147483648
      }
      SEED[0] = s
      this.f[k].run(A, from, to, this.r!.hiss![k][0])
      const o = k * 5
      let amp = this.hiss[o], up = this.hiss[o + 3]
      const d = this.hiss[o + 1], rise = this.hiss[o + 4]
      for (let i = from; i < to; i++) {
        HIT[i] += A[i] * amp * up
        if (up < 1) up = Math.min(1, up + rise)
        else amp *= d
      }
      this.hiss[o] = amp
      this.hiss[o + 3] = up
    }
  }
}

/** One voice for each of the twelve drums. */
export const makeHits = (sr: number): Hit[] => DRUM_IDS.map((_, i) => new Hit(sr, i))
