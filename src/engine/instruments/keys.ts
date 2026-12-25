/**
 * Keyboards: pianos, electric pianos, plucked keyboards and mallets, all
 * modelled, none sampled. Every note is a small set of decaying partials (the
 * modes of a string, a tine, a reed or a bar), each with its own pitch,
 * loudness and ring time, plus a short burst of noise for the hammer or
 * mallet and, for the electric pianos, the bend a pickup gives the wave.
 */
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'
import { SINE, SINE_SIZE } from '../dsp/dsp'

const MODELS = ['Grand piano', 'Upright piano', 'Tine electric piano', 'Reed electric piano', 'Electric clavichord', 'Harpsichord', 'Vibraphone', 'Marimba', 'Glockenspiel', 'Music box']
const M_GRAND = 0
const M_UPRIGHT = 1
const M_TINE = 2
const M_REED = 3
const M_CLAV = 4
const M_HARPSI = 5
const M_VIBES = 6
const M_MARIMBA = 7
const M_GLOCK = 8
const M_BOX = 9

const params: ParamDef[] = [
  E('model', 'Instrument', MODELS, 0, { group: 'Instrument' }),
  P('tone', 'Brightness', 0, 1, 0.5, { unit: '%', group: 'Instrument', macro: 'Brightness' }),
  P('decay', 'Ring', 0.2, 3, 1, { curve: 'exp', group: 'Instrument', macro: 'Ring' }),
  P('rel', 'Release', 0.03, 4, 0.22, { curve: 'exp', unit: 's', group: 'Instrument', macro: 'Release' }),
  E('ring', 'Key up', ['Damps the note', 'Lets it ring'], 0, { group: 'Instrument' }),
  P('hammer', 'Hammer', 0, 1, 0.4, { unit: '%', group: 'Touch', macro: 'Attack' }),
  P('vels', 'Touch', 0, 1, 0.7, { unit: '%', group: 'Touch' }),
  P('detune', 'Detune', 0, 1, 0.3, { unit: '%', group: 'Character' }),
  P('drive', 'Bark', 0, 1, 0.25, { unit: '%', group: 'Character', macro: 'Bark' }),
  P('trem', 'Tremolo', 0, 1, 0, { unit: '%', group: 'Tremolo', macro: 'Tremolo' }),
  P('tremr', 'Tremolo speed', 0.5, 10, 4.5, { curve: 'exp', unit: 'Hz', group: 'Tremolo' }),
  P('width', 'Width', 0, 1, 0.5, { unit: '%', group: 'Output' }),
  P('oct', 'Octave', -2, 2, 0, { int: true, group: 'Output' }),
  P('tune', 'Fine tune', -50, 50, 0, { unit: 'ct', group: 'Output' }),
  P('level', 'Level', 0, 1.5, 0.9, { group: 'Output' }),
]

const MAXV = 24
const MAXP = 16

class Keys extends Base implements PluginDSP {
  private sr: number
  // voices
  private st = new Uint8Array(MAXV) // 0 free, 1 held, 2 released
  private note = new Int16Array(MAXV)
  private born = new Float64Array(MAXV)
  private gain = new Float64Array(MAXV)
  private relC = new Float64Array(MAXV)
  private pL = new Float64Array(MAXV)
  private pR = new Float64Array(MAXV)
  private np = new Uint8Array(MAXV)
  private drv = new Float64Array(MAXV)
  private nz = new Float64Array(MAXV)
  private nzD = new Float64Array(MAXV)
  private nzC = new Float64Array(MAXV)
  private nzS = new Float64Array(MAXV)
  // partials, MAXP per voice
  private ph = new Float64Array(MAXV * MAXP)
  private inc = new Float64Array(MAXV * MAXP)
  private aF = new Float64Array(MAXV * MAXP)
  private dF = new Float64Array(MAXV * MAXP)
  private aS = new Float64Array(MAXV * MAXP)
  private dS = new Float64Array(MAXV * MAXP)
  // scratch
  private vb = new Float64Array(256)
  private fr = new Float64Array(MAXP)
  private am = new Float64Array(MAXP)
  private tS = new Float64Array(MAXP)
  private tF = new Float64Array(MAXP)
  private fF = new Float64Array(MAXP)
  private n = 0
  private clock = 0
  private seed = 22222
  private lfo = 0
  private dcL = 0
  private dcR = 0
  private dcXL = 0
  private dcXR = 0
  private active = 0

  constructor(sr: number) {
    super(params)
    this.sr = sr
  }

  private add(ratio: number, a: number, slow: number, fast = 0, fastPart = 0) {
    if (this.n >= MAXP || a <= 0) return
    const i = this.n++
    this.fr[i] = ratio
    this.am[i] = a
    this.tS[i] = slow
    this.tF[i] = fast > 0 ? fast : slow
    this.fF[i] = fast > 0 ? fastPart : 0
  }

  /** Fill the scratch arrays with the partials of one note. Returns [noise level, noise seconds, noise cutoff Hz, pickup bend]. */
  private build(model: number, note: number, v: number): [number, number, number, number] {
    const p = this.p
    const b = Math.min(1.2, Math.max(0, 0.22 + 0.55 * p.tone + 0.5 * (v - 0.6)))
    const dec = p.decay
    const det = p.detune
    const cents = (c: number) => Math.pow(2, c / 1200)
    this.n = 0
    let noise = 0
    let nSec = 0.01
    let nHz = 2000
    let bend = 0
    if (model === M_GRAND || model === M_UPRIGHT) {
      const up = model === M_UPRIGHT
      const B = Math.min(0.012, (up ? 2.4 : 1) * 0.00009 * Math.pow(2, (note - 45) / 10))
      // seconds for the note to fall away completely: half a minute at the bottom of the keyboard, a couple of seconds at the top
      const T = Math.min(45, Math.max(1.5, 60 * Math.pow(2, -(note - 21) / 18))) * dec * (up ? 0.6 : 1)
      const slope = 1.95 - 1.05 * b
      const strings = det > 0.01 ? 2 : 1
      const spread = (0.7 + 2.6 * det) * (up ? 2.4 : 1)
      for (let k = 1; k <= 12; k++) {
        let a = Math.abs(Math.sin(Math.PI * k * 0.127)) / Math.pow(k, slope)
        if (k === 1 && note < 40) a *= 0.4 + (0.6 * Math.max(0, note - 21)) / 19
        const ratio = k * Math.sqrt(1 + B * k * k)
        const slow = T / (1 + 0.25 * (k - 1))
        const fast = (T * 0.12) / (1 + 0.4 * (k - 1))
        if (k <= 3 && strings === 2) {
          this.add(ratio, a * 0.6, slow, fast, k === 1 ? 0.5 : 0.65)
          this.add(ratio * cents(spread * (k === 2 ? -1 : 1)), a * 0.6, slow * 0.9, fast, k === 1 ? 0.5 : 0.65)
        } else this.add(ratio, a, slow, fast, 0.65)
      }
      noise = p.hammer * (0.25 + 0.55 * v) * (up ? 1.5 : 1)
      nSec = 0.012 + 0.03 * Math.max(0, (60 - note) / 40)
      nHz = 350 + 3200 * b
    } else if (model === M_TINE) {
      const T = Math.min(14, Math.max(2, 12 * Math.pow(2, -(note - 40) / 24))) * dec
      this.add(1, 0.7, T)
      if (det > 0.01) this.add(cents(1 + 3 * det), 0.35, T * 0.95)
      this.add(2, 0.05 + 0.1 * b, T * 0.5)
      // the tine itself: a high, out-of-tune ping that is gone in a moment
      this.add(7.07, 0.5 * v * v * (0.45 + b), 0.09 + 0.22 * (1 - v))
      this.add(13.3, 0.16 * v * v * b, 0.045)
      noise = 0.06 * p.hammer
      nSec = 0.005
      nHz = 3000
      bend = p.drive * (0.4 + 1.3 * v)
    } else if (model === M_REED) {
      const T = Math.min(6, Math.max(1.2, 5 * Math.pow(2, -(note - 40) / 30))) * dec
      const h = [1, 0.28, 0.42, 0.1, 0.16, 0.05, 0.07, 0.03]
      for (let k = 1; k <= 8; k++) this.add(k, h[k - 1] * (k > 1 ? 0.45 + 0.95 * b : 1), T / (1 + 0.5 * (k - 1)), T / 8, 0.3)
      noise = 0.08 * p.hammer
      nSec = 0.006
      nHz = 2500
      bend = p.drive * (0.8 + 1.6 * v)
    } else if (model === M_CLAV) {
      const T = Math.min(2.5, Math.max(0.4, 2.2 * Math.pow(2, -(note - 36) / 20))) * dec
      for (let k = 1; k <= 16; k++) this.add(k, ((Math.abs(Math.sin(Math.PI * k * 0.11)) * (Math.abs(Math.cos(Math.PI * k * 0.21)) + 0.15)) / Math.pow(k, 0.95 - 0.6 * b)) * 1.2, T / (1 + 0.12 * (k - 1)))
      noise = 0.12 * p.hammer
      nSec = 0.004
      nHz = 4000
      bend = p.drive * 0.6
    } else if (model === M_HARPSI) {
      const T = Math.min(4.5, Math.max(0.8, 4 * Math.pow(2, -(note - 36) / 22))) * dec
      for (let k = 1; k <= 12; k++) this.add(k, Math.abs(Math.sin(Math.PI * k * 0.09)) / Math.pow(k, 0.75 - 0.4 * b), T / (1 + 0.1 * (k - 1)))
      // the second set of strings, an octave up
      this.add(2 * cents(2 + 4 * det), 0.2, T * 0.6)
      this.add(4 * cents(-3 - 4 * det), 0.1, T * 0.4)
      noise = 0.16 * p.hammer
      nSec = 0.004
      nHz = 5000
    } else if (model === M_VIBES) {
      const T = Math.min(9, Math.max(2, 7 * Math.pow(2, -(note - 53) / 24))) * dec
      this.add(1, 1, T)
      this.add(3.98, 0.2 + 0.3 * b * v, T * 0.22)
      this.add(9.8, 0.09 * b * v, T * 0.06)
      noise = 0.15 * p.hammer * v
      nSec = 0.008
      nHz = 1500 + 3000 * b
    } else if (model === M_MARIMBA) {
      const T = Math.min(2.2, Math.max(0.25, 1.6 * Math.pow(2, -(note - 45) / 20))) * dec
      this.add(1, 1, T)
      this.add(3.9, 0.28 * (0.4 + b), T * 0.3)
      this.add(9.2, 0.07 * b, T * 0.12)
      noise = 0.35 * p.hammer * v
      nSec = 0.01
      nHz = 800 + 2500 * b
    } else if (model === M_GLOCK) {
      const T = Math.min(5, Math.max(0.8, 3.5 * Math.pow(2, -(note - 72) / 18))) * dec
      this.add(1, 1, T)
      this.add(2.756, 0.4 * (0.5 + b), T * 0.5)
      this.add(5.404, 0.2 * b, T * 0.25)
      this.add(8.933, 0.08 * b, T * 0.12)
      noise = 0.1 * p.hammer * v
      nSec = 0.003
      nHz = 6000
    } else {
      const T = Math.min(3.5, Math.max(0.7, 2.8 * Math.pow(2, -(note - 72) / 20))) * dec
      this.add(1, 0.8, T)
      if (det > 0.01) this.add(cents(2 + 6 * det), 0.3, T * 0.9)
      this.add(2, 0.1, T * 0.6)
      this.add(6.27, 0.18 * (0.4 + b), T * 0.2)
      this.add(17.55, 0.04 * b, T * 0.06)
      noise = 0.05 * p.hammer
      nSec = 0.002
      nHz = 7000
    }
    return [noise, nSec, nHz, bend]
  }

  noteOn(n: number, vel: number) {
    const p = this.p
    const model = Math.round(p.model)
    const note = n + 12 * Math.round(p.oct)
    const f0 = 440 * Math.pow(2, (note - 69 + p.tune / 100) / 12)
    if (f0 < 12 || f0 > this.sr * 0.4) return
    const v = Math.min(1, Math.max(1 / 127, vel / 127))
    // a key struck again: the old note is damped, the new one starts
    for (let i = 0; i < MAXV; i++) {
      if (this.st[i] && this.note[i] === n) {
        this.st[i] = 2
        this.relC[i] = Math.exp(-1 / (0.03 * this.sr))
      }
    }
    let vi = -1
    let oldest = Infinity
    for (let i = 0; i < MAXV; i++) {
      if (!this.st[i]) {
        vi = i
        break
      }
    }
    if (vi < 0) {
      for (let i = 0; i < MAXV; i++) {
        const age = this.born[i] - (this.st[i] === 2 ? 1e12 : 0)
        if (age < oldest) {
          oldest = age
          vi = i
        }
      }
    }
    const [noise, nSec, nHz, bend] = this.build(model, note, v)
    const o = vi * MAXP
    let sum = 0
    let np = 0
    const sr = this.sr
    for (let i = 0; i < this.n; i++) {
      const f = f0 * this.fr[i]
      if (f > sr * 0.45) continue
      const a = this.am[i]
      sum += a
      const k = o + np++
      this.ph[k] = 0
      this.inc[k] = f / sr
      this.aF[k] = a * this.fF[i]
      this.aS[k] = a * (1 - this.fF[i])
      this.dF[k] = Math.exp(-1 / (Math.max(0.01, this.tF[i]) * sr * 0.1448)) // seconds to fall 60 dB
      this.dS[k] = Math.exp(-1 / (Math.max(0.01, this.tS[i]) * sr * 0.1448))
    }
    if (!np) return
    const amp = (Math.pow(v, 0.4 + 1.6 * p.vels) * 0.34) / (0.5 + 0.5 * sum)
    for (let k = o; k < o + np; k++) {
      this.aF[k] *= amp
      this.aS[k] *= amp
    }
    this.np[vi] = np
    this.st[vi] = 1
    this.note[vi] = n
    this.born[vi] = this.clock++
    this.gain[vi] = 1
    this.relC[vi] = 1
    this.drv[vi] = bend
    this.nz[vi] = noise * amp * 2.2
    this.nzD[vi] = Math.exp(-1 / (nSec * sr * 0.1448))
    this.nzC[vi] = 1 - Math.exp((-2 * Math.PI * nHz) / sr)
    this.nzS[vi] = 0
    const pan = Math.max(-1, Math.min(1, ((note - 60) / 40) * p.width))
    this.pL[vi] = Math.cos((pan + 1) * 0.25 * Math.PI) * 1.2
    this.pR[vi] = Math.sin((pan + 1) * 0.25 * Math.PI) * 1.2
    this.active++
  }

  noteOff(n: number) {
    if (this.p.ring >= 0.5) return
    const c = Math.exp(-1 / (this.p.rel * this.sr * 0.1448))
    for (let i = 0; i < MAXV; i++) {
      if (this.st[i] === 1 && this.note[i] === n) {
        this.st[i] = 2
        this.relC[i] = c
      }
    }
  }

  allOff() {
    this.st.fill(0)
    this.active = 0
  }

  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const n = to - from
    if (n <= 0) return
    if (n > 256) {
      // longer than the scratch buffer: do it in pieces
      for (let a = from; a < to; a += 256) this.process(L, R, a, Math.min(to, a + 256))
      return
    }
    const p = this.p
    const level = p.level
    const trem = p.trem
    const stereoTrem = Math.round(p.model) === M_TINE
    const lfoInc = p.tremr / this.sr
    const lfo0 = this.lfo
    if (this.active > 0) {
      const vb = this.vb
      const ph = this.ph
      const inc = this.inc
      const aF = this.aF
      const dF = this.dF
      const aS = this.aS
      const dS = this.dS
      let seed = this.seed
      for (let v = 0; v < MAXV; v++) {
        if (!this.st[v]) continue
        for (let i = 0; i < n; i++) vb[i] = 0
        const o = v * MAXP
        const np = this.np[v]
        let left = 0
        for (let k = o; k < o + np; k++) {
          let x = ph[k]
          const d = inc[k]
          let af = aF[k]
          let as = aS[k]
          const df = dF[k]
          const ds = dS[k]
          for (let i = 0; i < n; i++) {
            vb[i] += SINE[(x * SINE_SIZE) | 0] * (af + as)
            af *= df
            as *= ds
            x += d
            if (x >= 1) x -= 1
          }
          ph[k] = x
          aF[k] = af < 1e-9 ? 0 : af
          aS[k] = as < 1e-9 ? 0 : as
          left += af + as
        }
        // the hammer or mallet: a short thud of noise
        let nz = this.nz[v]
        if (nz > 1e-6) {
          const nd = this.nzD[v]
          const nc = this.nzC[v]
          let s = this.nzS[v]
          for (let i = 0; i < n; i++) {
            seed = (seed * 1664525 + 1013904223) | 0
            s += nc * ((seed / 2147483648) * nz - s)
            vb[i] += s
            nz *= nd
          }
          this.nz[v] = nz
          this.nzS[v] = s
          left += nz
        } else this.nz[v] = 0
        const bend = this.drv[v]
        let g = this.gain[v]
        const rc = this.st[v] === 2 ? this.relC[v] : 1
        const gl = this.pL[v] * level
        const gr = this.pR[v] * level
        if (bend > 0.001) {
          // a pickup hears the tine more on one side of its swing than the other: that lopsidedness is the bark
          const k = bend * 2.2
          for (let i = 0; i < n; i++) {
            let x = vb[i] * 3
            x = (x + k * x * x) / (1 + k * 0.35) / 3
            g *= rc
            L[from + i] += x * g * gl
            R[from + i] += x * g * gr
          }
        } else {
          for (let i = 0; i < n; i++) {
            g *= rc
            const x = vb[i] * g
            L[from + i] += x * gl
            R[from + i] += x * gr
          }
        }
        this.gain[v] = g
        if (left * g < 2e-5) {
          this.st[v] = 0
          this.active--
        }
      }
      this.seed = seed
      // tremolo (a motor on a vibraphone, the amplifier of an electric piano) and a filter that keeps the bark's offset out
      let l = lfo0
      let dl = this.dcL
      let dr = this.dcR
      let xl = this.dcXL
      let xr = this.dcXR
      for (let i = from; i < to; i++) {
        let a = L[i]
        let b = R[i]
        if (trem > 0.001) {
          const s = SINE[(l * SINE_SIZE) | 0]
          if (stereoTrem) {
            a *= 1 - trem * (0.5 + 0.5 * s)
            b *= 1 - trem * (0.5 - 0.5 * s)
          } else {
            const m = 1 - trem * (0.5 + 0.5 * s)
            a *= m
            b *= m
          }
          l += lfoInc
          if (l >= 1) l -= 1
        }
        dl = a - xl + 0.9985 * dl
        xl = a
        dr = b - xr + 0.9985 * dr
        xr = b
        L[i] = dl
        R[i] = dr
      }
      this.dcL = Math.abs(dl) < 1e-20 ? 0 : dl
      this.dcR = Math.abs(dr) < 1e-20 ? 0 : dr
      this.dcXL = xl
      this.dcXR = xr
      this.lfo = l
    } else {
      this.lfo = (lfo0 + lfoInc * n) % 1
      this.dcL = this.dcR = this.dcXL = this.dcXR = 0
    }
  }
}

const presets: Preset[] = [
  { name: 'Concert Grand', cat: 'Piano', params: { model: M_GRAND, tone: 0.5, decay: 1, rel: 0.22, hammer: 0.4, detune: 0.25, width: 0.6 } },
  { name: 'Soft Felt Piano', cat: 'Piano', params: { model: M_GRAND, tone: 0.18, decay: 0.8, rel: 0.3, hammer: 0.7, detune: 0.2, vels: 0.5, width: 0.4 } },
  { name: 'Bright Pop Piano', cat: 'Piano', params: { model: M_GRAND, tone: 0.85, decay: 0.9, rel: 0.18, hammer: 0.5, detune: 0.3, width: 0.7 } },
  { name: 'Ballad Piano, Long Ring', cat: 'Piano', params: { model: M_GRAND, tone: 0.4, decay: 1.6, rel: 0.6, hammer: 0.3, detune: 0.35, width: 0.7 } },
  { name: 'Living Room Upright', cat: 'Piano', params: { model: M_UPRIGHT, tone: 0.45, decay: 1, rel: 0.2, hammer: 0.6, detune: 0.3, width: 0.3 } },
  { name: 'Honky-Tonk Upright', cat: 'Piano', params: { model: M_UPRIGHT, tone: 0.7, decay: 0.9, rel: 0.18, hammer: 0.6, detune: 1, width: 0.3 } },
  { name: 'Classic Tine Electric Piano', cat: 'Electric piano', params: { model: M_TINE, tone: 0.45, decay: 1, rel: 0.25, drive: 0.3, detune: 0.2, hammer: 0.3, width: 0.3 } },
  { name: 'Tremolo Tine Piano', cat: 'Electric piano', params: { model: M_TINE, tone: 0.4, decay: 1.1, rel: 0.3, drive: 0.25, detune: 0.3, trem: 0.7, tremr: 4.2, width: 0.2 } },
  { name: 'Barking Tine Piano', cat: 'Electric piano', params: { model: M_TINE, tone: 0.75, decay: 0.9, rel: 0.2, drive: 0.85, detune: 0.1, vels: 0.9, width: 0.3 } },
  { name: 'Dream Tines', cat: 'Electric piano', params: { model: M_TINE, tone: 0.3, decay: 1.8, rel: 1.5, drive: 0.1, detune: 0.7, trem: 0.4, tremr: 1.6, width: 0.5 } },
  { name: 'Reed Electric Piano', cat: 'Electric piano', params: { model: M_REED, tone: 0.5, decay: 1, rel: 0.15, drive: 0.4, trem: 0.25, tremr: 5.6, width: 0.2 } },
  { name: 'Overdriven Reed Piano', cat: 'Electric piano', params: { model: M_REED, tone: 0.75, decay: 0.9, rel: 0.12, drive: 1, vels: 0.85, width: 0.2 } },
  { name: 'Funk Clavichord', cat: 'Plucked keys', params: { model: M_CLAV, tone: 0.7, decay: 1, rel: 0.06, drive: 0.5, hammer: 0.5, width: 0.2 } },
  { name: 'Muted Clavichord', cat: 'Plucked keys', params: { model: M_CLAV, tone: 0.3, decay: 0.5, rel: 0.05, drive: 0.2, hammer: 0.3, width: 0.2 } },
  { name: 'Harpsichord', cat: 'Plucked keys', params: { model: M_HARPSI, tone: 0.6, decay: 1, rel: 0.1, hammer: 0.5, detune: 0.3, vels: 0.15, width: 0.4 } },
  { name: 'Vibraphone, Motor On', cat: 'Mallets', params: { model: M_VIBES, tone: 0.5, decay: 1, rel: 0.5, hammer: 0.5, trem: 0.45, tremr: 5, width: 0.6 } },
  { name: 'Vibraphone, Motor Off', cat: 'Mallets', params: { model: M_VIBES, tone: 0.45, decay: 1.2, rel: 0.6, hammer: 0.4, width: 0.6 } },
  { name: 'Marimba', cat: 'Mallets', params: { model: M_MARIMBA, tone: 0.5, decay: 1, hammer: 0.6, ring: 1, width: 0.7 } },
  { name: 'Soft Bass Marimba', cat: 'Mallets', params: { model: M_MARIMBA, tone: 0.2, decay: 1.5, hammer: 0.3, ring: 1, oct: -1, width: 0.5 } },
  { name: 'Glockenspiel', cat: 'Mallets', params: { model: M_GLOCK, tone: 0.7, decay: 1, hammer: 0.5, ring: 1, oct: 1, width: 0.6 } },
  { name: 'Celesta', cat: 'Mallets', params: { model: M_GLOCK, tone: 0.25, decay: 0.7, rel: 0.5, hammer: 0.2, width: 0.5 } },
  { name: 'Music Box', cat: 'Mallets', params: { model: M_BOX, tone: 0.5, decay: 1, hammer: 0.4, detune: 0.3, ring: 1, oct: 1, width: 0.5 } },
  { name: 'Toy Piano', cat: 'Mallets', params: { model: M_BOX, tone: 0.9, decay: 0.45, hammer: 1, detune: 0.8, ring: 1, width: 0.2 } },
]

export const keys: PluginDef = {
  id: 'keys',
  name: 'Keyboards',
  kind: 'inst',
  cat: 'Keys',
  desc: 'Modelled pianos, tine and reed electric pianos, harpsichord, vibraphone, marimba and bells. Nothing sampled.',
  params,
  presets,
  create: (sr) => new Keys(sr),
}
