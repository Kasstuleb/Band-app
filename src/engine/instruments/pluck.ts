/**
 * Guitars and basses: plucked strings, modelled. Each note is a real little
 * string: a loop of delay as long as one cycle of the note, set ringing by a
 * burst of noise shaped like a pluck, and losing a little brightness and
 * loudness every time round. Where it is plucked, how hard, how fast it dies
 * and the body it sits in make it a nylon guitar, a steel one, an electric
 * guitar waiting for an amp, a bass, a harp or a banjo.
 */
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const MODELS = ['Nylon guitar', 'Steel-string guitar', 'Electric guitar', 'Muted electric guitar', 'Electric bass, fingers', 'Electric bass, pick', 'Upright bass', 'Harp', 'Banjo']
const M_NYLON = 0
const M_STEEL = 1
const M_ELEC = 2
const M_MUTE = 3
const M_BASS = 4
const M_PICKB = 5
const M_UPRIGHT = 6
const M_HARP = 7
const M_BANJO = 8

/** For each model: brightness of the string, seconds of ring at middle C, softness of the pluck, body size (0 none), body pitch in Hz. */
const SHAPE: [number, number, number, number, number][] = [
  [0.5, 4.5, 0.55, 0.5, 105], // nylon
  [0.78, 7, 0.3, 0.45, 98], // steel
  [0.7, 9, 0.35, 0, 0], // electric
  [0.22, 0.5, 0.5, 0, 0], // muted electric
  [0.4, 6, 0.7, 0, 0], // bass, fingers
  [0.68, 5, 0.3, 0, 0], // bass, pick
  [0.3, 2.2, 0.8, 0.6, 62], // upright bass
  [0.55, 6, 0.6, 0.3, 140], // harp
  [0.9, 1.1, 0.15, 0.55, 330], // banjo
]

const params: ParamDef[] = [
  E('model', 'Instrument', MODELS, 1, { group: 'Instrument' }),
  P('tone', 'Brightness', 0, 1, 0.5, { unit: '%', group: 'Instrument', macro: 'Brightness' }),
  P('decay', 'Ring', 0.2, 3, 1, { curve: 'exp', group: 'Instrument', macro: 'Ring' }),
  P('pos', 'Pluck position', 0.04, 0.5, 0.18, { group: 'Instrument', macro: 'Pluck' }),
  P('body', 'Body', 0, 1, 0.6, { unit: '%', group: 'Instrument', macro: 'Body' }),
  E('double', 'Strings', ['Single', 'Pairs in unison', 'Pairs an octave apart'], 0, { group: 'Instrument' }),
  P('rel', 'Release', 0.03, 3, 0.18, { curve: 'exp', unit: 's', group: 'Touch' }),
  E('ring', 'Key up', ['Damps the string', 'Lets it ring'], 0, { group: 'Touch' }),
  P('vels', 'Touch', 0, 1, 0.7, { unit: '%', group: 'Touch' }),
  P('width', 'Width', 0, 1, 0.3, { unit: '%', group: 'Output' }),
  P('oct', 'Octave', -2, 2, 0, { int: true, group: 'Output' }),
  P('tune', 'Fine tune', -50, 50, 0, { unit: 'ct', group: 'Output' }),
  P('level', 'Level', 0, 1.5, 0.9, { group: 'Output' }),
]

const MAXV = 16

class Pluck extends Base implements PluginDSP {
  private sr: number
  private size: number
  private mask: number
  private buf: Float32Array
  private st = new Uint8Array(MAXV)
  private note = new Int16Array(MAXV)
  private born = new Float64Array(MAXV)
  private w = new Int32Array(MAXV)
  private len = new Int32Array(MAXV)
  private apC = new Float64Array(MAXV)
  private apX = new Float64Array(MAXV)
  private apY = new Float64Array(MAXV)
  private lp = new Float64Array(MAXV)
  private lpC = new Float64Array(MAXV)
  private g = new Float64Array(MAXV)
  private gRel = new Float64Array(MAXV)
  private cRel = new Float64Array(MAXV)
  private pL = new Float64Array(MAXV)
  private pR = new Float64Array(MAXV)
  private quiet = new Uint8Array(MAXV)
  /** as plucked: one cycle of the string in samples, and its seconds of ring; a slide works from these */
  private per = new Float64Array(MAXV)
  private ringT = new Float64Array(MAXV)
  private clock = 0
  private seed = 987654321
  private active = 0
  private exc: Float32Array
  // the body: two resonances, as a guitar's top and the air inside it
  private b1 = new Float64Array(4)
  private b2 = new Float64Array(4)
  private mono = new Float64Array(256)

  constructor(sr: number) {
    super(params)
    this.sr = sr
    let size = 1024
    while (size < sr / 24) size *= 2
    this.size = size
    this.mask = size - 1
    this.buf = new Float32Array(size * MAXV)
    this.exc = new Float32Array(size)
  }

  private start(n: number, note: number, v: number, detuneCents: number, gain: number) {
    const p = this.p
    const sr = this.sr
    const model = Math.round(p.model)
    const sh = SHAPE[model] ?? SHAPE[1]
    const f0 = 440 * Math.pow(2, (note - 69 + (p.tune + detuneCents) / 100) / 12)
    const period = sr / f0
    if (period < 4 || period > this.size - 4) return
    let vi = -1
    for (let i = 0; i < MAXV; i++) {
      if (!this.st[i]) {
        vi = i
        break
      }
    }
    if (vi < 0) {
      let oldest = Infinity
      for (let i = 0; i < MAXV; i++) {
        const age = this.born[i] - (this.st[i] === 2 ? 1e12 : 0)
        if (age < oldest) {
          oldest = age
          vi = i
        }
      }
      this.active--
    }
    // how much brightness the string keeps each time round: more for a bright string and a hard pluck
    const bright = Math.min(1, Math.max(0.02, sh[0] * (0.45 + 1.1 * p.tone) + 0.25 * (v - 0.6)))
    const c = Math.min(0.9, 0.1 + 0.75 * bright)
    const lpDelay = (1 - c) / c
    let len = Math.floor(period - lpDelay - 0.1)
    if (len < 2) len = 2
    let frac = period - lpDelay - len
    if (frac < 0.1) frac = 0.1
    const T = Math.min(14, Math.max(0.15, sh[1] * Math.pow(2, -(note - 60) / 30))) * p.decay
    this.per[vi] = period
    this.ringT[vi] = T
    this.len[vi] = len
    this.apC[vi] = (1 - frac) / (1 + frac)
    this.apX[vi] = 0
    this.apY[vi] = 0
    this.lp[vi] = 0
    this.lpC[vi] = c
    this.g[vi] = Math.exp((-6.908 * period) / (sr * T))
    this.gRel[vi] = Math.exp((-6.908 * period) / (sr * Math.max(0.02, p.rel)))
    this.cRel[vi] = Math.max(0.1, c * 0.5)
    // the pluck: one cycle of noise, smoothed by the softness of the finger or pick, with the notches that the plucking point leaves
    // a gentle pluck with the flesh of a finger is dull, a hard one with a pick is bright
    const fc = (500 + 9000 * (0.25 + 0.75 * p.tone) * (1 - sh[2] * 0.85)) * (0.15 + 1.6 * Math.pow(v, 1.5))
    const soft = Math.exp((-2 * Math.PI * Math.min(fc, sr * 0.45)) / sr)
    // The string is pulled aside at one point and let go. What travels along it is a step up before that point and a
    // step down after it; that shape carries the hollow notes of the plucking position. A little noise makes no two
    // plucks quite alike, and the softness of the finger or pick rounds the corners.
    const e = this.exc
    const off = Math.max(1, Math.min(len - 1, Math.round(p.pos * len)))
    const hi = 1 - off / len
    const lo = -off / len
    let seed = this.seed
    let s1 = 0
    let s2 = 0
    const a = 1 - soft
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < len; i++) {
        let x = i < off ? hi : lo
        if (pass === 1) {
          seed = (seed * 1664525 + 1013904223) | 0
          x += (seed / 2147483648) * 0.14
        }
        s1 += a * (x - s1)
        s2 += a * (s1 - s2)
        e[i] = s2
      }
    }
    this.seed = seed
    let mean = 0
    for (let i = 0; i < len; i++) mean += e[i]
    mean /= len
    const o = vi * this.size
    const b = this.buf
    let pk = 1e-9
    for (let i = 0; i < len; i++) {
      const x = e[i] - mean
      b[o + i] = x
      if (x > pk) pk = x
      else if (-x > pk) pk = -x
    }
    const amp = (Math.pow(v, 0.4 + 1.6 * p.vels) * 0.55 * gain) / pk
    for (let i = 0; i < len; i++) b[o + i] *= amp
    this.w[vi] = len
    this.st[vi] = 1
    this.note[vi] = n
    this.born[vi] = this.clock++
    this.quiet[vi] = 0
    const pan = Math.max(-1, Math.min(1, ((note - 55) / 36) * p.width + (detuneCents ? 0.15 : 0)))
    this.pL[vi] = Math.cos((pan + 1) * 0.25 * Math.PI) * 1.2
    this.pR[vi] = Math.sin((pan + 1) * 0.25 * Math.PI) * 1.2
    this.active++
  }

  noteOn(n: number, vel: number) {
    const p = this.p
    const note = n + 12 * Math.round(p.oct)
    const v = Math.min(1, Math.max(1 / 127, vel / 127))
    // the same string plucked again stops what it was doing
    for (let i = 0; i < MAXV; i++) if (this.st[i] && this.note[i] === n) this.st[i] = 3
    const dbl = Math.round(p.double)
    if (dbl === 0) this.start(n, note, v, 0, 1)
    else {
      this.start(n, note, v, -4, 0.75)
      this.start(n, note + (dbl === 2 && note < 67 ? 12 : 0), v * 0.9, 5, 0.6)
    }
  }

  noteOff(n: number) {
    if (this.p.ring >= 0.5) return
    for (let i = 0; i < MAXV; i++) if (this.st[i] === 1 && this.note[i] === n) this.st[i] = 2
  }

  /** A finger slides along the string: it gets shorter or longer while it rings on. Pressing harder changes nothing once it is plucked. */
  touch(n: number, bend: number) {
    const sr = this.sr
    const ratio = Math.pow(2, -bend / 12)
    for (let i = 0; i < MAXV; i++) {
      if ((this.st[i] !== 1 && this.st[i] !== 2) || this.note[i] !== n) continue
      const period = Math.min(this.size - 4, Math.max(4, this.per[i] * ratio))
      const c = this.lpC[i]
      const lpDelay = (1 - c) / c
      let len = Math.floor(period - lpDelay - 0.1)
      if (len < 2) len = 2
      let frac = period - lpDelay - len
      if (frac < 0.1) frac = 0.1
      this.len[i] = len
      this.apC[i] = (1 - frac) / (1 + frac)
      // the same seconds of ring, however many times a second the string now goes round
      this.g[i] = Math.exp((-6.908 * period) / (sr * this.ringT[i]))
      this.gRel[i] = Math.exp((-6.908 * period) / (sr * Math.max(0.02, this.p.rel)))
    }
  }

  allOff() {
    this.st.fill(0)
    this.active = 0
    this.buf.fill(0)
  }

  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const n = to - from
    if (n <= 0) return
    if (n > 256) {
      for (let a = from; a < to; a += 256) this.process(L, R, a, Math.min(to, a + 256))
      return
    }
    const p = this.p
    const model = Math.round(p.model)
    const sh = SHAPE[model] ?? SHAPE[1]
    const body = sh[3] * p.body
    const mono = this.mono
    const level = p.level
    if (this.active <= 0 && (!body || Math.abs(this.b1[1]) + Math.abs(this.b2[1]) < 1e-7)) return
    for (let i = 0; i < n; i++) mono[i] = 0
    if (this.active > 0) {
      const b = this.buf
      const mask = this.mask
      for (let v = 0; v < MAXV; v++) {
        const st = this.st[v]
        if (!st) continue
        const o = v * this.size
        const len = this.len[v]
        let w = this.w[v]
        const ac = this.apC[v]
        let ax = this.apX[v]
        let ay = this.apY[v]
        let lp = this.lp[v]
        // released: the hand comes down on the string. Plucked again: it is stopped almost at once.
        const c = st === 1 ? this.lpC[v] : this.cRel[v]
        const g = st === 1 ? this.g[v] : st === 2 ? this.g[v] * this.gRel[v] : this.g[v] * 0.9
        const gl = this.pL[v] * level
        const gr = this.pR[v] * level
        let pk = 0
        for (let i = 0; i < n; i++) {
          const r = b[o + ((w - len) & mask)]
          lp += c * (r - lp)
          const y = ac * lp + ax - ac * ay
          ax = lp
          ay = y
          b[o + (w & mask)] = y * g
          w++
          if (r > pk) pk = r
          else if (-r > pk) pk = -r
          L[from + i] += r * gl
          R[from + i] += r * gr
          mono[i] += r
        }
        this.w[v] = w & mask
        this.apX[v] = ax
        this.apY[v] = Math.abs(ay) < 1e-20 ? 0 : ay
        this.lp[v] = Math.abs(lp) < 1e-20 ? 0 : lp
        if (pk < 1.5e-4) {
          if (++this.quiet[v] > 3) {
            this.st[v] = 0
            this.active--
            b.fill(0, o, o + this.size)
          }
        } else this.quiet[v] = 0
      }
    }
    if (body > 0.001) {
      // the wooden box: it sings along at two pitches of its own
      const f1 = sh[4]
      const k1 = 2 * Math.sin((Math.PI * f1) / this.sr)
      const k2 = 2 * Math.sin((Math.PI * f1 * 2.05) / this.sr)
      const b1 = this.b1
      const b2 = this.b2
      let l1 = b1[0]
      let d1 = b1[1]
      let l2 = b2[0]
      let d2 = b2[1]
      const mix = body * 0.55 * level
      for (let i = 0; i < n; i++) {
        const x = mono[i]
        l1 += k1 * d1
        d1 += k1 * (x - l1 - 0.12 * d1)
        l2 += k2 * d2
        d2 += k2 * (x - l2 - 0.18 * d2)
        const y = (d1 * 0.9 + d2 * 0.6) * mix
        L[from + i] += y
        R[from + i] += y
      }
      b1[0] = Math.abs(l1) < 1e-20 ? 0 : l1
      b1[1] = Math.abs(d1) < 1e-20 ? 0 : d1
      b2[0] = Math.abs(l2) < 1e-20 ? 0 : l2
      b2[1] = Math.abs(d2) < 1e-20 ? 0 : d2
    }
  }
}

const presets: Preset[] = [
  { name: 'Steel-String Acoustic', cat: 'Acoustic guitar', params: { model: M_STEEL, tone: 0.55, decay: 1, pos: 0.16, body: 0.6, width: 0.3 } },
  { name: 'Bright Strummer', cat: 'Acoustic guitar', params: { model: M_STEEL, tone: 0.85, decay: 0.8, pos: 0.1, body: 0.5, ring: 1, width: 0.5 } },
  { name: 'Nylon Guitar', cat: 'Acoustic guitar', params: { model: M_NYLON, tone: 0.5, decay: 1, pos: 0.22, body: 0.7, width: 0.3 } },
  { name: 'Warm Fingerstyle Nylon', cat: 'Acoustic guitar', params: { model: M_NYLON, tone: 0.3, decay: 1.2, pos: 0.32, body: 0.8, width: 0.3 } },
  { name: 'Twelve-String', cat: 'Acoustic guitar', params: { model: M_STEEL, tone: 0.7, decay: 1, pos: 0.14, body: 0.55, double: 2, ring: 1, width: 0.6 } },
  { name: 'Mandolin', cat: 'Acoustic guitar', params: { model: M_STEEL, tone: 0.8, decay: 0.35, pos: 0.12, body: 0.5, double: 1, oct: 1, width: 0.3 } },
  { name: 'Clean Electric, Neck', cat: 'Electric guitar', params: { model: M_ELEC, tone: 0.4, decay: 1, pos: 0.28, width: 0.2 } },
  { name: 'Clean Electric, Bridge', cat: 'Electric guitar', params: { model: M_ELEC, tone: 0.8, decay: 1, pos: 0.09, width: 0.2 } },
  { name: 'Jazz Box', cat: 'Electric guitar', params: { model: M_ELEC, tone: 0.18, decay: 0.7, pos: 0.36, width: 0.2 } },
  { name: 'Palm Mute', cat: 'Electric guitar', params: { model: M_MUTE, tone: 0.55, decay: 1, pos: 0.1, rel: 0.05, width: 0.2 } },
  { name: 'Fingered Bass', cat: 'Bass', params: { model: M_BASS, tone: 0.5, decay: 1, pos: 0.25, oct: -1, width: 0 } },
  { name: 'Picked Bass', cat: 'Bass', params: { model: M_PICKB, tone: 0.65, decay: 0.9, pos: 0.12, oct: -1, width: 0 } },
  { name: 'Old Flatwound Bass', cat: 'Bass', params: { model: M_BASS, tone: 0.15, decay: 0.45, pos: 0.3, oct: -1, width: 0 } },
  { name: 'Upright Bass', cat: 'Bass', params: { model: M_UPRIGHT, tone: 0.5, decay: 1, pos: 0.3, body: 0.8, oct: -1, width: 0 } },
  { name: 'Concert Harp', cat: 'Other strings', params: { model: M_HARP, tone: 0.5, decay: 1.1, pos: 0.4, body: 0.5, ring: 1, width: 0.8 } },
  { name: 'Banjo', cat: 'Other strings', params: { model: M_BANJO, tone: 0.6, decay: 1, pos: 0.08, body: 0.7, width: 0.3 } },
]

export const pluck: PluginDef = {
  id: 'pluck',
  name: 'Guitars and Basses',
  kind: 'inst',
  cat: 'Strings',
  desc: 'Modelled plucked strings: nylon, steel and electric guitars, electric and upright bass, harp and banjo. Put the amp after the electric ones.',
  params,
  presets,
  create: (sr) => new Pluck(sr),
}
