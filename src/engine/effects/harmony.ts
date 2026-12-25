/** Harmony: sings along with a voice (or any one-note line) at an interval that stays inside the song's key. */
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const PCT = { unit: '%' }

export const HARMONY_KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
/** The intervals a voice can sing, as steps of the scale away from the note sung. 0 is off. */
const STEPS = [0, -7, -5, -4, -3, -2, 2, 3, 4, 5, 7]
const STEP_NAMES = ['Off', 'Octave below', 'Sixth below', 'Fifth below', 'Fourth below', 'Third below', 'Third above', 'Fourth above', 'Fifth above', 'Sixth above', 'Octave above']
/** The same intervals in semitones, for when no key is followed. */
const FIXED = [0, -12, -9, -7, -5, -4, 4, 5, 7, 9, 12]
const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]

const params: ParamDef[] = [
  E('v1', 'Voice 1', STEP_NAMES, 6, { macro: 'Voice 1' }),
  E('v2', 'Voice 2', STEP_NAMES, 0, { macro: 'Voice 2' }),
  E('key', 'Key', HARMONY_KEYS, 0, { macro: 'Key' }),
  E('scale', 'Scale', ['Major', 'Minor', 'No key: exact intervals'], 0, { macro: 'Scale' }),
  P('level', 'Harmony level', 0, 1, 0.6, { ...PCT, macro: 'Level' }),
  P('dry', 'Lead level', 0, 1, 1, PCT),
  P('spread', 'Spread', 0, 1, 0.7, { ...PCT, macro: 'Spread' }),
  P('human', 'Loose', 0, 1, 0.4, PCT),
  P('tone', 'Tone', 1500, 16000, 7000, { curve: 'exp', unit: 'Hz' }),
]

/** How many semitones away the harmony for a note is: `steps` of the scale from where the note sits in the key. */
export function harmonySemis(note: number, steps: number, key: number, scale: number[]): number {
  const pc = (((note - key) % 12) + 12) % 12
  // a note outside the scale is treated as the scale note just below it
  let d = 0
  for (let i = 0; i < 7; i++) if (scale[i] <= pc) d = i
  const to = d + steps
  const oct = Math.floor(to / 7)
  return scale[((to % 7) + 7) % 7] + 12 * oct - scale[d]
}

const WIN = 0.045
const HOP = 512
const DEC = 4

class Harmony extends Base implements PluginDSP {
  private sr: number
  private buf: Float32Array
  private mask: number
  private w = 0
  /** grain length in samples */
  private W: number
  /** per voice: grain phase, the ratio now, the ratio aimed at, low-pass state */
  private ph = new Float64Array(2)
  private ratio = new Float64Array([1, 1])
  private want = new Float64Array([1, 1])
  private lp = new Float64Array(2)
  /** the input thinned out for the pitch finder */
  private dec: Float32Array
  private dw = 0
  private acc = 0
  private accN = 0
  private since = 0
  private diff: Float32Array
  /** the note heard, the one waiting to be believed, and for how many looks */
  private note = -1
  /** the length of one cycle of the note heard, in samples */
  private period = 0
  private cand = -1
  private candN = 0
  private c = new Float64Array(8)

  constructor(sr: number) {
    super(params)
    this.sr = sr
    let n = 1
    while (n < sr * 0.25) n <<= 1
    this.buf = new Float32Array(n)
    this.mask = n - 1
    this.W = Math.round(sr * WIN)
    this.dec = new Float32Array(1024)
    this.diff = new Float32Array(Math.ceil(sr / DEC / 70) + 2)
    this.ph[1] = 0.37
  }

  /** The note in the last moments of the input, as a MIDI number, or -1 when there is no clear one. */
  private listen(): number {
    const sr = this.sr / DEC
    const d = this.dec
    const N = d.length
    const maxLag = Math.min(this.diff.length - 1, Math.floor(sr / 70))
    const minLag = Math.max(2, Math.floor(sr / 1100))
    const n = Math.min(512, N - maxLag)
    // the newest sample is at dw - 1: read the last n + maxLag of them, in order
    const s = this.dw + (N - n - maxLag)
    let energy = 0
    for (let i = 0; i < n; i++) {
      const x = d[(s + i) & (N - 1)]
      energy += x * x
    }
    if (energy / n < 1e-6) return -1
    const df = this.diff
    let run = 0
    let best = -1
    df[0] = 1
    for (let lag = 1; lag <= maxLag; lag++) {
      let sum = 0
      for (let i = 0; i < n; i++) {
        const x = d[(s + i) & (N - 1)] - d[(s + i + lag) & (N - 1)]
        sum += x * x
      }
      run += sum
      df[lag] = run > 0 ? (sum * lag) / run : 1
    }
    // the first clear dip is the period
    for (let lag = minLag; lag < maxLag; lag++) {
      if (df[lag] < 0.15 && df[lag] <= df[lag + 1]) {
        best = lag
        break
      }
    }
    if (best < 0) return -1
    const a = df[best - 1], b = df[best], c2 = df[best + 1]
    const den = a - 2 * b + c2
    const lag = best + (den !== 0 ? (0.5 * (a - c2)) / den : 0)
    this.period = lag * DEC
    return Math.round(69 + 12 * Math.log2(sr / lag / 440))
  }

  private aim() {
    const p = this.p
    const fixed = p.scale >= 2
    const scale = p.scale === 1 ? MINOR : MAJOR
    for (let v = 0; v < 2; v++) {
      const sel = Math.round(v === 0 ? p.v1 : p.v2)
      let semis = 0
      if (sel > 0) semis = fixed || this.note < 0 ? FIXED[sel] : harmonySemis(this.note, STEPS[sel], Math.round(p.key), scale)
      // the two voices are never quite in tune with each other, like two singers
      const cents = sel > 0 ? (v === 0 ? 7 : -9) * p.human : 0
      this.want[v] = Math.pow(2, (semis + cents / 100) / 12)
    }
  }

  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    const p = this.p
    const sr = this.sr
    if (this.dirty) {
      this.dirty = false
      c[0] = p.level
      c[1] = p.dry
      c[2] = 0.5 + 0.5 * p.spread
      c[3] = 1 - Math.exp((-2 * Math.PI * p.tone) / sr)
      c[4] = Math.round(p.v1) > 0 ? 1 : 0
      c[5] = Math.round(p.v2) > 0 ? 1 : 0
      // each voice comes in a little after the lead
      c[6] = (0.008 + 0.014 * p.human) * sr
      c[7] = (0.012 + 0.022 * p.human) * sr
      this.aim()
    }
    const level = c[0], dry = c[1], wide = c[2], k = c[3]
    const on0 = c[4], on1 = c[5]
    const buf = this.buf, mask = this.mask, size = mask + 1
    let W = this.W
    const glide = 1 - Math.exp(-1 / (0.02 * sr))
    let w = this.w
    let ph0 = this.ph[0], ph1 = this.ph[1]
    let r0 = this.ratio[0], r1 = this.ratio[1]
    let lp0 = this.lp[0], lp1 = this.lp[1]
    const dec = this.dec, dmask = dec.length - 1
    for (let i = from; i < to; i++) {
      const l = L[i], r = R[i]
      const x = (l + r) * 0.5
      buf[w] = x
      // the pitch finder hears every fourth sample, averaged
      this.acc += x
      if (++this.accN === DEC) {
        dec[this.dw] = this.acc / DEC
        this.dw = (this.dw + 1) & dmask
        this.acc = 0
        this.accN = 0
      }
      if (++this.since >= HOP) {
        this.since = 0
        const n = this.listen()
        if (n >= 0 && n !== this.note) {
          // a new note is believed once it has been heard twice running
          if (n === this.cand) this.candN++
          else {
            this.cand = n
            this.candN = 1
          }
          if (this.candN >= 2) {
            this.note = n
            // grains a whole number of cycles apart line up with each other: the harmony holds steady and does not flutter
            const half = Math.max(1, Math.round((sr * WIN) / 2 / this.period)) * this.period
            this.W = Math.min(sr * 0.09, 2 * half)
            this.aim()
          }
        } else if (n >= 0) this.cand = n
      }
      W = this.W
      r0 += (this.want[0] - r0) * glide
      r1 += (this.want[1] - r1) * glide
      let a = 0
      let b = 0
      if (on0) {
        ph0 += (1 - r0) / W
        ph0 -= Math.floor(ph0)
        const g = Math.sin(Math.PI * ph0)
        let pos = w + size - (c[6] + ph0 * W)
        let j = pos | 0
        let y = buf[j & mask]
        const A = y + (buf[(j + 1) & mask] - y) * (pos - j)
        let q = ph0 + 0.5
        if (q >= 1) q -= 1
        pos = w + size - (c[6] + q * W)
        j = pos | 0
        y = buf[j & mask]
        const B = y + (buf[(j + 1) & mask] - y) * (pos - j)
        lp0 += (A * g * g + B * (1 - g * g) - lp0) * k
        a = lp0
      }
      if (on1) {
        ph1 += (1 - r1) / W
        ph1 -= Math.floor(ph1)
        const g = Math.sin(Math.PI * ph1)
        let pos = w + size - (c[7] + ph1 * W)
        let j = pos | 0
        let y = buf[j & mask]
        const A = y + (buf[(j + 1) & mask] - y) * (pos - j)
        let q = ph1 + 0.5
        if (q >= 1) q -= 1
        pos = w + size - (c[7] + q * W)
        j = pos | 0
        y = buf[j & mask]
        const B = y + (buf[(j + 1) & mask] - y) * (pos - j)
        lp1 += (A * g * g + B * (1 - g * g) - lp1) * k
        b = lp1
      }
      L[i] = l * dry + (a * wide + b * (1 - wide)) * level
      R[i] = r * dry + (b * wide + a * (1 - wide)) * level
      w = (w + 1) & mask
    }
    this.w = w
    this.ph[0] = ph0
    this.ph[1] = ph1
    this.ratio[0] = r0
    this.ratio[1] = r1
    this.lp[0] = lp0 < 1e-20 && lp0 > -1e-20 ? 0 : lp0
    this.lp[1] = lp1 < 1e-20 && lp1 > -1e-20 ? 0 : lp1
  }
}

export const harmony: PluginDef = {
  id: 'harmony',
  name: 'Harmony',
  kind: 'fx',
  cat: 'Pitch',
  desc: 'Adds one or two voices that sing along at a third, a fifth or an octave, staying inside the key you set. For one voice or one-note line at a time: a lead vocal, a bass line, a synth lead.',
  params,
  presets: [
    pr('Third above', {}),
    pr('Third below', { v1: 5 }),
    pr('Third and fifth above', { v2: 8, level: 0.5 }),
    pr('Third above, fifth below', { v2: 3, level: 0.5 }),
    pr('Sixth above', { v1: 9 }),
    pr('Octave above, airy', { v1: 10, level: 0.35, tone: 12000 }),
    pr('Octave below, weight', { v1: 1, level: 0.5, tone: 4000, spread: 0 }),
    pr('Choir: third, fifth, wide and loose', { v2: 8, level: 0.7, spread: 1, human: 1 }),
    pr('Power fifth, no key', { v1: 8, scale: 2, level: 0.5 }),
  ],
  create: (sr) => new Harmony(sr),
}
