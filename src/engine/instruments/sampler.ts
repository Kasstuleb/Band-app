/**
 * Sampler: plays audio files from the project across the keyboard. Each zone
 * maps part of a file to a range of keys; a sliced loop is simply one zone per
 * slice. Zones live in the plugin's `data`, the audio in the engine's pool.
 */
import type { SamplerData, SamplerZone } from '../../core/types'
import { ADSR, ENV_V, makeGTable, G_STEPS } from '../dsp/dsp'
import { Base, E, P, type AudioPool, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const CTRL = 32
const MAXV = 24
const T = { curve: 'exp' as const, unit: 's' }

const params: ParamDef[] = [
  E('mode', 'Notes', ['Play while held', 'Play to the end'], 0, { group: 'Playback' }),
  E('poly', 'Voices', ['Many', 'One at a time'], 0, { group: 'Playback' }),
  P('tune', 'Tune', -24, 24, 0, { int: true, unit: 'st', group: 'Playback', macro: 'Tune' }),
  P('fine', 'Fine tune', -100, 100, 0, { unit: 'ct', group: 'Playback' }),
  P('vel', 'Velocity', 0, 1, 0.7, { unit: '%', group: 'Playback' }),
  P('atk', 'Attack', 0.001, 4, 0.001, { ...T, group: 'Envelope', macro: 'Attack' }),
  P('dec', 'Decay', 0.005, 8, 0.4, { ...T, group: 'Envelope' }),
  P('sus', 'Sustain', 0, 1, 1, { unit: '%', group: 'Envelope' }),
  P('rel', 'Release', 0.005, 8, 0.08, { ...T, group: 'Envelope', macro: 'Release' }),
  P('cutoff', 'Filter', 60, 20000, 20000, { curve: 'exp', unit: 'Hz', group: 'Filter', macro: 'Tone' }),
  P('reso', 'Resonance', 0, 1, 0.1, { unit: '%', group: 'Filter' }),
  P('vol', 'Volume', 0, 1, 0.8, { unit: '%', group: 'Playback', macro: 'Volume' }),
]

/** A zone made ready for playback: frames instead of seconds, channels resolved. */
interface RZone {
  lo: number
  hi: number
  root: number
  tune: number
  gain: number
  ch0: Float32Array
  ch1: Float32Array
  /** file rate / engine rate */
  ratio: number
  start: number
  end: number
  loop: boolean
  ls: number
  le: number
  xf: number
}

const V_POS = 0, V_RATE = 1, V_AMP = 2, V_DAMP = 3, V_GAIN = 4, V_1L = 5, V_2L = 6, V_1R = 7, V_2R = 8, V_N = 9

class Voice {
  s = new Float64Array(V_N)
  env = new ADSR()
  z: RZone | null = null
  note = 0
  held = false
  cut = false
  age = 0
  /** loudness as played, before any pressure */
  g0 = 1
}

const A = new Float64Array(CTRL)
const B = new Float64Array(CTRL)

class Sampler extends Base implements PluginDSP {
  private sr: number
  private zones: RZone[] = []
  private v: Voice[] = []
  private ctrl = 0
  private ages = 0
  private gt: Float64Array
  /** [filter g, filter k, filter on, volume, one-shot, mono, velocity amount, tune in cents, instant attack] */
  private q = new Float64Array(10)
  constructor(sr: number) {
    super(params)
    this.sr = sr
    this.gt = makeGTable(sr)
    for (let i = 0; i < MAXV; i++) this.v.push(new Voice())
  }
  data(d: unknown, pool: AudioPool) {
    const zs = ((d as SamplerData | undefined)?.zones ?? []) as SamplerZone[]
    const out: RZone[] = []
    for (const z of zs) {
      const a = pool.get(z.audioId)
      if (!a || !a.ch.length) continue
      const len = a.ch[0].length
      const start = Math.max(0, Math.min(len - 2, Math.round(z.start * a.sr)))
      const end = Math.max(start + 1, Math.min(len - 1, Math.round(z.end * a.sr)))
      let ls = Math.max(start, Math.min(end - 2, Math.round(z.loopStart * a.sr)))
      let le = Math.max(ls + 2, Math.min(end, Math.round(z.loopEnd * a.sr)))
      const loop = z.loop && le - ls >= 16
      if (!loop) {
        ls = start
        le = end
      }
      out.push({
        lo: z.lo,
        hi: z.hi,
        root: z.root,
        tune: z.tune,
        gain: z.gain,
        ch0: a.ch[0],
        ch1: a.ch[1] ?? a.ch[0],
        ratio: a.sr / this.sr,
        start,
        end,
        loop,
        ls,
        le,
        // crossfade the loop point where there is room before the loop start
        xf: Math.max(0, Math.min(Math.round(a.sr * 0.006), ls - start, (le - ls) >> 1)),
      })
    }
    this.zones = out
    // voices may point at audio that has just been replaced
    for (const v of this.v) v.z = null
  }
  private update() {
    const p = this.p
    const q = this.q
    this.dirty = false
    const on = p.cutoff < 19000
    const oct = Math.log2(Math.max(16, p.cutoff) / 16)
    q[0] = this.gt[Math.min(this.gt.length - 1, Math.round(oct * G_STEPS))]
    q[1] = 2 - 1.9 * p.reso
    q[2] = on ? 1 : 0
    q[3] = p.vol * p.vol * 1.2
    q[4] = Math.round(p.mode)
    q[5] = Math.round(p.poly)
    q[6] = p.vel
    q[7] = Math.round(p.tune) * 100 + p.fine
    q[8] = p.atk < 0.002 ? 1 : 0
    for (const v of this.v) v.env.set(p.atk, p.dec, p.sus, p.rel, this.sr, CTRL)
  }
  noteOn(note: number, vel: number) {
    if (this.dirty) this.update()
    const q = this.q
    for (const z of this.zones) {
      if (note < z.lo || note > z.hi) continue
      if (q[5] === 1) for (const o of this.v) if (o.z) o.cut = true
      let pick: Voice | null = null
      let oldest: Voice | null = null
      for (const v of this.v) {
        if (!v.z) {
          pick = v
          break
        }
        if (!oldest || (!v.held && oldest.held) || (v.held === oldest.held && v.age < oldest.age)) oldest = v
      }
      const v = pick ?? oldest!
      const s = v.s
      v.z = z
      v.note = note
      v.held = true
      v.cut = false
      v.age = ++this.ages
      s[V_POS] = z.start
      s[V_RATE] = Math.pow(2, ((note - z.root) * 100 + z.tune + q[7]) / 1200) * z.ratio
      const vn = vel / 127
      s[V_GAIN] = v.g0 = z.gain * (1 - q[6] + q[6] * vn * vn)
      s[V_1L] = s[V_2L] = s[V_1R] = s[V_2R] = 0
      v.env.kill()
      v.env.gate(true)
      if (q[8] === 1) {
        // no attack: the first sample is at full level, so drum hits keep their snap
        v.env.st[ENV_V] = 1
        v.env.stage = 2
        s[V_AMP] = s[V_GAIN]
      } else s[V_AMP] = 0
      s[V_DAMP] = 0
    }
  }
  noteOff(note: number) {
    if (this.q[4] === 1) return
    for (const v of this.v) {
      if (v.z && v.held && v.note === note) {
        v.held = false
        v.env.gate(false)
      }
    }
  }
  /** A finger slides (the sample plays faster or slower) or a pen leans in (louder, softer). */
  touch(note: number, bend: number, press: number) {
    for (const v of this.v) {
      const z = v.z
      if (!z || !v.held || v.note !== note) continue
      v.s[V_RATE] = Math.pow(2, ((note - z.root + bend) * 100 + z.tune + this.q[7]) / 1200) * z.ratio
      v.s[V_GAIN] = v.g0 * (press < 0 ? 0 : press > 1 ? 1 : press)
    }
  }
  allOff() {
    for (const v of this.v) {
      v.z = null
      v.held = false
    }
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    const q = this.q
    const g = q[0]
    const k = q[1]
    const filt = q[2] === 1
    const vol = q[3]
    const oneShot = q[4] === 1
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const a3 = g * a2
    let i = from
    while (i < to) {
      const left = CTRL - this.ctrl
      const n = left < to - i ? left : to - i
      for (let vi = 0; vi < MAXV; vi++) {
        const v = this.v[vi]
        const z = v.z
        if (!z) continue
        const s = v.s
        if (this.ctrl === 0) {
          v.env.tickBlock()
          const target = v.cut ? 0 : v.env.st[ENV_V] * s[V_GAIN]
          s[V_DAMP] = (target - s[V_AMP]) / CTRL
          if ((v.env.stage === 0 || v.cut) && s[V_AMP] < 1e-5) {
            v.z = null
            continue
          }
        }
        let pos = s[V_POS]
        const rate = s[V_RATE]
        let amp = s[V_AMP]
        const dAmp = s[V_DAMP]
        const ch0 = z.ch0
        const ch1 = z.ch1
        const end = z.end
        const looping = z.loop && !oneShot
        const le = z.le
        const len = z.le - z.ls
        const xf = z.xf
        const xs = le - xf
        // fade out over the last few milliseconds of a sample that is cut short
        const fade = 96 * (rate > 1 ? rate : 1)
        let done = false
        let m = 0
        for (; m < n; m++) {
          if (pos >= end) {
            done = true
            break
          }
          const ip = pos | 0
          const fr = pos - ip
          let a = ch0[ip]
          a += (ch0[ip + 1] - a) * fr
          let b = ch1[ip]
          b += (ch1[ip + 1] - b) * fr
          if (looping) {
            if (xf > 0 && pos > xs) {
              // blend into the audio just before the loop start so the jump is smooth
              const t = (pos - xs) / xf
              const p2 = pos - len
              const i2 = p2 | 0
              const f2 = p2 - i2
              const a2x = ch0[i2] + (ch0[i2 + 1] - ch0[i2]) * f2
              const b2x = ch1[i2] + (ch1[i2 + 1] - ch1[i2]) * f2
              a += (a2x - a) * t
              b += (b2x - b) * t
            }
          } else {
            const rem = end - pos
            if (rem < fade) {
              a *= rem / fade
              b *= rem / fade
            }
          }
          amp += dAmp
          A[m] = a * amp
          B[m] = b * amp
          pos += rate
          if (looping && pos >= le) pos -= len
        }
        if (filt) {
          // state-variable low-pass, one per side
          let l1 = s[V_1L]
          let l2 = s[V_2L]
          let r1 = s[V_1R]
          let r2 = s[V_2R]
          for (let j = 0; j < m; j++) {
            const v3 = A[j] - l2
            const v1 = a1 * l1 + a2 * v3
            const v2 = l2 + a2 * l1 + a3 * v3
            l1 = 2 * v1 - l1
            l2 = 2 * v2 - l2
            A[j] = v2
            const w3 = B[j] - r2
            const w1 = a1 * r1 + a2 * w3
            const w2 = r2 + a2 * r1 + a3 * w3
            r1 = 2 * w1 - r1
            r2 = 2 * w2 - r2
            B[j] = w2
          }
          s[V_1L] = l1 < 1e-20 && l1 > -1e-20 ? 0 : l1
          s[V_2L] = l2 < 1e-20 && l2 > -1e-20 ? 0 : l2
          s[V_1R] = r1 < 1e-20 && r1 > -1e-20 ? 0 : r1
          s[V_2R] = r2 < 1e-20 && r2 > -1e-20 ? 0 : r2
        }
        for (let j = 0; j < m; j++) {
          L[i + j] += A[j] * vol
          R[i + j] += B[j] * vol
        }
        s[V_POS] = pos
        s[V_AMP] = amp < 0 ? 0 : amp
        if (done) v.z = null
      }
      this.ctrl = (this.ctrl + n) % CTRL
      i += n
    }
  }
}

const presets: Preset[] = [
  { name: 'Plain', cat: 'Basic', params: {} },
  { name: 'Drum hits and slices', cat: 'Basic', params: { mode: 1, atk: 0.001, rel: 0.05, vel: 0.8 } },
  { name: 'One voice, cut by the next', cat: 'Basic', params: { mode: 1, poly: 1, atk: 0.001 } },
  { name: 'Soft pad', cat: 'Shaped', params: { atk: 0.5, dec: 2, sus: 0.8, rel: 1.4, cutoff: 5000 } },
  { name: 'Plucked', cat: 'Shaped', params: { atk: 0.001, dec: 0.5, sus: 0, rel: 0.3 } },
  { name: 'Dark and dusty', cat: 'Shaped', params: { cutoff: 1800, reso: 0.25, tune: -5 } },
  { name: 'Chopped an octave down', cat: 'Shaped', params: { mode: 1, tune: -12, cutoff: 6000 } },
]

export const sampler: PluginDef = {
  id: 'sampler',
  name: 'Sampler',
  kind: 'inst',
  cat: 'Sampler',
  desc: 'Play your own recordings and audio files from the keys. Slice a loop across the pads or stretch one sound over the keyboard.',
  params,
  presets,
  create: (sr) => new Sampler(sr),
}
