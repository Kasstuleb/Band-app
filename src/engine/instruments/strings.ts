/**
 * String machine in the style of the 1970s ensemble keyboards: every key plays
 * sawtooth voices in three octave registers, the sum goes through a tone
 * filter and then the part that makes the sound: a three-phase ensemble
 * chorus. A slow phaser can be added on top.
 */
import { EXP2_FRAC, EXP2_INT, SINE, SINE_SIZE, mtof, onePole } from '../dsp/dsp'
import { Base, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const CTRL = 32
const MAXV = 32

const T = { curve: 'exp' as const, unit: 's' }
const params: ParamDef[] = [
  P('bass', "Bass 16'", 0, 1, 0, { unit: '%', group: 'Registers' }),
  P('cello', "Cello 8'", 0, 1, 0.8, { unit: '%', group: 'Registers' }),
  P('violin', "Violin 4'", 0, 1, 0.7, { unit: '%', group: 'Registers' }),
  P('tone', 'Brightness', 300, 14000, 4200, { curve: 'exp', unit: 'Hz', group: 'Tone', macro: 'Brightness' }),
  P('lowcut', 'Low cut', 20, 900, 120, { curve: 'exp', unit: 'Hz', group: 'Tone' }),
  P('atk', 'Attack', 0.004, 3, 0.12, { ...T, group: 'Envelope', macro: 'Attack' }),
  P('rel', 'Release', 0.02, 6, 0.6, { ...T, group: 'Envelope', macro: 'Release' }),
  P('ens', 'Ensemble', 0, 1, 0.85, { unit: '%', group: 'Ensemble', macro: 'Ensemble' }),
  P('ensd', 'Depth', 0, 1, 0.6, { unit: '%', group: 'Ensemble' }),
  P('ensr', 'Speed', 0.25, 3, 1, { curve: 'exp', group: 'Ensemble' }),
  P('phaser', 'Phaser', 0, 1, 0, { unit: '%', group: 'Phaser', macro: 'Phaser' }),
  P('phr', 'Phaser rate', 0.05, 4, 0.3, { curve: 'exp', unit: 'Hz', group: 'Phaser' }),
  P('vib', 'Vibrato', 0, 1, 0, { unit: 'st', group: 'Tone' }),
  P('vibr', 'Vibrato rate', 2, 9, 5.5, { unit: 'Hz', group: 'Tone' }),
  P('width', 'Stereo width', 0, 1, 0.9, { unit: '%', group: 'Ensemble' }),
  P('oct', 'Octave', -2, 2, 0, { int: true, group: 'Tone' }),
  P('vol', 'Volume', 0, 1, 0.7, { unit: '%', group: 'Tone', macro: 'Volume' }),
]

// per voice: three phases, base increment, envelope
const V_P16 = 0, V_P8 = 1, V_P4 = 2, V_INC = 3, V_ENV = 4, V_N = 5

// scalar state
const S_LP1 = 0, S_LP2 = 1, S_HP = 2, S_SLOW = 3, S_FAST = 4, S_VIB = 5, S_PH = 6, S_FBL = 7, S_FBR = 8, S_N = 10

class Strings extends Base implements PluginDSP {
  private sr: number
  private v = new Float64Array(MAXV * V_N)
  private note = new Int16Array(MAXV).fill(-1)
  private held = new Uint8Array(MAXV)
  private age = new Float64Array(MAXV)
  /** how hard each key is pressed (1 = as played), and where the loudness has got to on its way there */
  private press = new Float64Array(MAXV).fill(1)
  private pressNow = new Float64Array(MAXV).fill(1)
  private ages = 0
  private s = new Float64Array(S_N)
  private m = new Float64Array(CTRL)
  private ctrl = 0
  /** samples since the last voice ended, so the delay lines can empty before processing stops */
  private quiet = 1e9
  private d0: Float32Array
  private d1: Float32Array
  private d2: Float32Array
  private mask: number
  private w = 0
  /** phaser all-pass states: 4 stages x 2 channels */
  private ap = new Float64Array(8)
  /** derived: [g16, g8, g4, lp coef, hp coef, attack/ctrl, release/ctrl, ens mix, slow depth, fast depth, slow inc, fast inc, phaser mix, phaser inc, vib depth (octaves... as ratio), vib inc, width, vol, base delay] */
  private q = new Float64Array(20)
  constructor(sr: number) {
    super(params)
    this.sr = sr
    let n = 256
    while (n < sr * 0.02) n <<= 1
    this.d0 = new Float32Array(n)
    this.d1 = new Float32Array(n)
    this.d2 = new Float32Array(n)
    this.mask = n - 1
  }
  private update() {
    const p = this.p
    const q = this.q
    const sr = this.sr
    this.dirty = false
    q[0] = p.bass * 0.9
    q[1] = p.cello * 0.8
    q[2] = p.violin * 0.6
    q[3] = onePole(1 / (2 * Math.PI * p.tone), sr)
    q[4] = onePole(1 / (2 * Math.PI * p.lowcut), sr)
    const chunk = CTRL / sr
    q[5] = 1 - Math.exp(-chunk / (p.atk * 0.4))
    q[6] = 1 - Math.exp(-chunk / (p.rel * 0.3))
    q[7] = p.ens
    q[8] = p.ensd * 0.0016 * sr
    q[9] = p.ensd * 0.00022 * sr
    q[10] = (0.62 * p.ensr) / sr
    q[11] = (5.9 * p.ensr) / sr
    q[12] = p.phaser * 0.6
    q[13] = p.phr / sr
    q[14] = p.vib * 0.0595 // pitch ratio per unit of the vibrato LFO (1 = a semitone)
    q[15] = (p.vibr * CTRL) / sr
    q[16] = p.width
    q[17] = p.vol * p.vol * 0.55
    q[18] = 0.0058 * sr
  }
  noteOn(note: number) {
    if (this.dirty) this.update()
    let pick = -1
    let oldest = -1
    for (let k = 0; k < MAXV; k++) {
      if (this.note[k] === note) {
        pick = k
        break
      }
    }
    if (pick < 0) {
      for (let k = 0; k < MAXV; k++) {
        if (this.note[k] < 0) {
          pick = k
          break
        }
        if (oldest < 0 || (!this.held[k] && this.held[oldest]) || (this.held[k] === this.held[oldest] && this.age[k] < this.age[oldest])) oldest = k
      }
    }
    const k = pick >= 0 ? pick : oldest
    const b = k * V_N
    if (this.note[k] !== note) {
      this.v[b + V_P16] = 0
      this.v[b + V_P8] = 0
      this.v[b + V_P4] = 0
      this.v[b + V_ENV] = 0
    }
    this.note[k] = note
    this.held[k] = 1
    this.age[k] = ++this.ages
    this.press[k] = 1
    this.pressNow[k] = 1
    this.v[b + V_INC] = mtof(note + 12 * Math.round(this.p.oct) - 12) / this.sr
  }
  /** A finger slides along the string (the pitch follows) or a pen leans into it (it swells and sinks). */
  touch(note: number, bend: number, press: number) {
    for (let k = 0; k < MAXV; k++) {
      if (this.note[k] !== note || !this.held[k]) continue
      this.v[k * V_N + V_INC] = mtof(note + 12 * Math.round(this.p.oct) - 12 + bend) / this.sr
      this.press[k] = press < 0 ? 0 : press > 1 ? 1 : press
    }
  }
  noteOff(note: number) {
    for (let k = 0; k < MAXV; k++) if (this.note[k] === note) this.held[k] = 0
  }
  allOff() {
    this.note.fill(-1)
    this.held.fill(0)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    const q = this.q
    const s = this.s
    const m = this.m
    const v = this.v
    const g16 = q[0]
    const g8 = q[1]
    const g4 = q[2]
    let i = from
    while (i < to) {
      const left = CTRL - this.ctrl
      const n = left < to - i ? left : to - i
      const frac = n / CTRL
      // vibrato LFO, once per control block
      let vib = 1
      if (q[14] > 0) {
        let vp = s[S_VIB] + q[15] * frac
        if (vp >= 1) vp -= 1
        s[S_VIB] = vp
        vib = 1 + SINE[(vp * SINE_SIZE) | 0] * q[14]
      }
      for (let k = 0; k < n; k++) m[k] = 0
      let any = false
      for (let k = 0; k < MAXV; k++) {
        if (this.note[k] < 0) continue
        const b = k * V_N
        const e0 = v[b + V_ENV]
        const e1 = this.held[k] ? e0 + (1 - e0) * q[5] * frac : e0 - e0 * q[6] * frac
        if (!this.held[k] && e1 < 2e-4) {
          this.note[k] = -1
          v[b + V_ENV] = 0
          continue
        }
        any = true
        v[b + V_ENV] = e1
        const inc = v[b + V_INC] * vib
        // pressure moves the loudness a step at a time, small enough not to be heard as steps
        const pr = (this.pressNow[k] += (this.press[k] - this.pressNow[k]) * 0.12 * frac)
        const de = (e1 - e0) / n
        let e = e0
        // three sawtooth registers an octave apart, each band-limited at its step
        for (let r = 0; r < 3; r++) {
          const g = (r === 0 ? g16 : r === 1 ? g8 : g4) * pr
          let ph = v[b + r]
          const dt = inc * (1 << r)
          if (g <= 0 || dt >= 0.45) {
            ph += dt * n
            v[b + r] = ph - (ph | 0)
            continue
          }
          e = e0
          for (let j = 0; j < n; j++) {
            ph += dt
            if (ph >= 1) ph -= 1
            let y = 2 * ph - 1
            if (ph < dt) {
              const t = ph / dt
              y -= t + t - t * t - 1
            } else if (ph > 1 - dt) {
              const t = (ph - 1) / dt
              y -= t * t + t + t + 1
            }
            e += de
            m[j] += y * g * e
          }
          v[b + r] = ph
        }
      }
      // tone filter, ensemble and phaser on the sum
      const lpA = q[3]
      const hpA = q[4]
      let l1 = s[S_LP1]
      let l2 = s[S_LP2]
      let hp = s[S_HP]
      const mix = q[7]
      const sd = q[8]
      const fd = q[9]
      const base = q[18]
      let sp = s[S_SLOW]
      let fp = s[S_FAST]
      const si = q[10]
      const fi = q[11]
      const pmix = q[12]
      let pp = s[S_PH]
      const pinc = q[13]
      const width = q[16]
      const vol = q[17]
      const d0 = this.d0
      const d1 = this.d1
      const d2 = this.d2
      const mask = this.mask
      let w = this.w
      const ap = this.ap
      this.quiet = any ? 0 : this.quiet + n
      if (this.quiet < this.sr * 0.25) {
        // phaser sweep, once per run
        let ac = 0
        if (pmix > 0) {
          pp += pinc * n
          if (pp >= 1) pp -= 1
          // 300 Hz to 4 kHz, 3.75 octaves, from the power-of-two tables
          const t = ((0.5 + 0.5 * SINE[(pp * SINE_SIZE) | 0]) * 3.75 + 32) * 256
          const ti = t | 0
          const tn = (Math.PI * 300 * EXP2_FRAC[ti & 255] * EXP2_INT[ti >> 8]) / this.sr
          ac = (tn - 1) / (tn + 1)
        }
        for (let j = 0; j < n; j++) {
          let x = m[j]
          l1 += (x - l1) * lpA
          l2 += (l1 - l2) * lpA
          hp += (l2 - hp) * hpA
          x = l2 - hp
          d0[w] = x
          d1[w] = x
          d2[w] = x
          sp += si
          if (sp >= 1) sp -= 1
          fp += fi
          if (fp >= 1) fp -= 1
          // three delay lines swept 120 degrees apart by a slow and a fast LFO
          const a = sp * SINE_SIZE
          const c = fp * SINE_SIZE
          const t0 = base + SINE[a | 0] * sd + SINE[c | 0] * fd
          const t1 = base + SINE[((a | 0) + 1365) & (SINE_SIZE - 1)] * sd + SINE[((c | 0) + 1365) & (SINE_SIZE - 1)] * fd
          const t2 = base + SINE[((a | 0) + 2731) & (SINE_SIZE - 1)] * sd + SINE[((c | 0) + 2731) & (SINE_SIZE - 1)] * fd
          const i0 = t0 | 0
          const i1 = t1 | 0
          const i2 = t2 | 0
          const a0 = d0[(w - i0) & mask]
          const a1 = d1[(w - i1) & mask]
          const a2 = d2[(w - i2) & mask]
          const y0 = a0 + (d0[(w - i0 - 1) & mask] - a0) * (t0 - i0)
          const y1 = a1 + (d1[(w - i1 - 1) & mask] - a1) * (t1 - i1)
          const y2 = a2 + (d2[(w - i2 - 1) & mask] - a2) * (t2 - i2)
          const wetL = (y0 + y1 * 0.6) * 0.72
          const wetR = (y2 + y1 * 0.6) * 0.72
          const wm = (wetL + wetR) * 0.5
          let l = x + (wm + (wetL - wm) * width - x) * mix
          let r = x + (wm + (wetR - wm) * width - x) * mix
          if (pmix > 0) {
            // four first-order all-pass stages per side, with a little feedback
            let yl = l + s[S_FBL] * 0.35
            let yr = r + s[S_FBR] * 0.35
            for (let st = 0; st < 4; st++) {
              const zl = ap[st]
              const ol = ac * yl + zl
              ap[st] = yl - ac * ol
              yl = ol
              const zr = ap[4 + st]
              const or = ac * yr + zr
              ap[4 + st] = yr - ac * or
              yr = or
            }
            s[S_FBL] = yl
            s[S_FBR] = yr
            l += yl * pmix
            r += yr * pmix
          }
          L[i + j] += l * vol
          R[i + j] += r * vol
          w = (w + 1) & mask
        }
        if (pmix <= 0 && s[S_FBL] !== 0) {
          s[S_FBL] = 0
          s[S_FBR] = 0
          ap.fill(0)
        }
      } else {
        sp += si * n
        sp -= sp | 0
        fp += fi * n
        fp -= fp | 0
      }
      s[S_LP1] = l1 < 1e-20 && l1 > -1e-20 ? 0 : l1
      s[S_LP2] = l2 < 1e-20 && l2 > -1e-20 ? 0 : l2
      s[S_HP] = hp < 1e-20 && hp > -1e-20 ? 0 : hp
      s[S_SLOW] = sp
      s[S_FAST] = fp
      s[S_PH] = pp
      this.w = w
      this.ctrl = (this.ctrl + n) % CTRL
      i += n
    }
  }
}

const presets: Preset[] = [
  { name: 'Classic String Ensemble', cat: 'Strings', params: { cello: 0.8, violin: 0.7, tone: 4200, atk: 0.12, rel: 0.6, ens: 0.9 } },
  { name: 'Slow Swell', cat: 'Strings', params: { cello: 0.9, violin: 0.5, tone: 3000, atk: 1.2, rel: 1.8, ens: 0.9 } },
  { name: 'High Violins', cat: 'Strings', params: { cello: 0.2, violin: 1, tone: 7000, lowcut: 300, atk: 0.2, rel: 0.8, ens: 0.85 } },
  { name: 'Cello Section', cat: 'Strings', params: { bass: 0.4, cello: 1, violin: 0.1, tone: 2200, atk: 0.18, rel: 0.5, ens: 0.7, oct: -1 } },
  { name: 'Full Orchestra Machine', cat: 'Strings', params: { bass: 0.7, cello: 0.9, violin: 0.8, tone: 5200, atk: 0.25, rel: 1, ens: 1, ensd: 0.7 } },
  { name: 'Disco Strings', cat: 'Strings', params: { cello: 0.5, violin: 1, tone: 9000, lowcut: 250, atk: 0.03, rel: 0.25, ens: 0.8, oct: 1 } },
  { name: 'Phased Seventies', cat: 'Phased', params: { cello: 0.9, violin: 0.7, tone: 5000, atk: 0.2, rel: 1.2, ens: 0.85, phaser: 0.8, phr: 0.22 } },
  { name: 'Slow Phase Pad', cat: 'Phased', params: { bass: 0.5, cello: 0.9, violin: 0.4, tone: 2600, atk: 0.9, rel: 2.5, ens: 0.9, phaser: 1, phr: 0.09 } },
  { name: 'Dark Low Strings', cat: 'Strings', params: { bass: 1, cello: 0.7, violin: 0, tone: 1200, atk: 0.4, rel: 1.4, ens: 0.8, ensd: 0.5 } },
  { name: 'Glassy Top Line', cat: 'Strings', params: { cello: 0, violin: 1, tone: 12000, lowcut: 500, atk: 0.06, rel: 0.9, ens: 0.7, oct: 1, vib: 0.3 } },
  { name: 'Plain Sawtooth Keys', cat: 'Other', params: { cello: 1, violin: 0.3, tone: 6000, atk: 0.005, rel: 0.15, ens: 0 } },
  { name: 'Wobbly Tape Strings', cat: 'Other', params: { cello: 0.8, violin: 0.8, tone: 3400, atk: 0.1, rel: 0.7, ens: 1, ensd: 1, ensr: 1.6, vib: 0.25, vibr: 4.5 } },
]

export const strings: PluginDef = {
  id: 'strings',
  name: 'String Machine',
  kind: 'inst',
  cat: 'Keys',
  desc: 'Seventies string ensemble: three registers through a lush three-phase chorus, with a phaser when you want it.',
  params,
  presets,
  create: (sr) => new Strings(sr),
}
