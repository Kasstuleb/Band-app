/** Effects made with drums in mind: stutters in time with the song, a room that slams shut, and drums that ring in a key. */
import { Biquad, mtof, Noise, tanhFast } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const PCT = { unit: '%' }
const HZ = { curve: 'exp' as const, unit: 'Hz' }

function line(samples: number): Float32Array {
  let n = 16
  while (n < samples + 4) n <<= 1
  return new Float32Array(n)
}

// ---------------------------------------------------------------- stutter

const EVERY = ['1/2 bar', '1 bar', '2 bars', '4 bars', '8 bars']
const EVERY_BEATS = [2, 4, 8, 16, 32]
const BURST = ['1/4', '1/2', '1 bar', '2 bars']
const BURST_BEATS = [1, 2, 4, 8]
const SLICE = ['1/8', '1/8 triplet', '1/16', '1/16 triplet', '1/32', '1/64']
const SLICE_BEATS = [0.5, 1 / 3, 0.25, 1 / 6, 0.125, 0.0625]
const stutterParams: ParamDef[] = [
  E('every', 'Once every', EVERY, 2, { macro: 'Once every' }),
  E('burst', 'For the last', BURST, 0, { macro: 'For the last' }),
  E('slice', 'Repeat', SLICE, 2, { macro: 'Repeat' }),
  E('build', 'Faster and faster', ['No', 'Yes'], 0, { macro: 'Faster and faster' }),
  P('bend', 'Pitch each time', -5, 5, 0, { unit: 'st', macro: 'Pitch each time' }),
  P('fade', 'Fade away', 0, 1, 0.15, { ...PCT }),
  E('back', 'Play', ['Forwards', 'Backwards', 'There and back'], 0, {}),
  P('mix', 'Mix', 0, 1, 1, { ...PCT }),
]

/**
 * At the end of every so many bars it catches the drum that is being played and
 * repeats it: a roll, a stutter, a fill made of whatever was there. It takes its
 * place from the song; with the song stopped it keeps time by itself.
 */
class Stutter extends Base implements PluginDSP {
  private sr: number
  private bpm = 120
  private pos = -1
  private capL: Float32Array
  private capR: Float32Array
  /** [beat inside the cycle, how much of the repeats is heard, frames since the burst began (-1 = none running), was the last frame inside the burst] */
  private st = new Float64Array(4)
  constructor(sr: number) {
    super(stutterParams)
    this.sr = sr
    this.capL = line(sr * 1.6)
    this.capR = line(sr * 1.6)
    this.st[2] = -1
  }
  tempo(bpm: number) {
    this.bpm = bpm
  }
  beat(pos: number) {
    this.pos = pos
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const st = this.st
    const sr = this.sr
    const every = EVERY_BEATS[Math.round(p.every)]
    const burst = Math.min(every / 2, BURST_BEATS[Math.round(p.burst)])
    const inc = this.bpm / 60 / sr
    if (this.pos >= 0) st[0] = this.pos % every
    this.pos = -1
    const cap = Math.min(this.capL.length - 1, Math.max(32, Math.floor(SLICE_BEATS[Math.round(p.slice)] / inc)))
    const total = burst / inc
    const start = every - burst
    const build = p.build > 0.5
    const back = Math.round(p.back)
    const bend = p.bend
    const keep = 1 - p.fade * 0.45
    const mix = p.mix
    const edge = Math.max(8, Math.round(sr * 0.0015))
    const slew = 1 - Math.exp(-1 / (0.0012 * sr))
    const cl = this.capL
    const cr = this.capR
    let ph = st[0], w = st[1], n = st[2], was = st[3]
    for (let i = from; i < to; i++) {
      const inside = ph >= start - 1e-7
      if (!inside) n = -1
      // only from the very start of the burst: dropped into the middle of one, there is nothing caught to repeat
      else if (n < 0 && !was && ph - start < 0.05) n = 0
      was = inside ? 1 : 0
      let yl = 0
      let yr = 0
      let on = 0
      if (n >= 0) {
        if (n < cap) {
          cl[n] = L[i]
          cr[n] = R[i]
        }
        // the slice gets shorter half way through, and again near the end
        const len = build ? (n > total * 0.75 ? cap >> 2 : n > total * 0.5 ? cap >> 1 : cap) : cap
        if (n >= cap) {
          const k = (n / len) | 0
          const x = n - k * len
          const nth = n / cap
          const turn = back === 1 || (back === 2 && (k & 1) === 1)
          const rate = bend === 0 ? 1 : Math.pow(2, (bend * (nth | 0)) / 12)
          const at = (turn ? len - 1 - x : x) * rate
          if (at >= 0 && at < cap - 1) {
            const q = at | 0
            const f = at - q
            const e = x < edge ? x / edge : len - x < edge ? (len - x) / edge : 1
            const g = e * Math.pow(keep, nth | 0)
            yl = (cl[q] + (cl[q + 1] - cl[q]) * f) * g
            yr = (cr[q] + (cr[q + 1] - cr[q]) * f) * g
          }
          on = mix
        }
        n++
      }
      w += (on - w) * slew
      L[i] = L[i] * (1 - w) + yl * w
      R[i] = R[i] * (1 - w) + yr * w
      ph += inc
      if (ph >= every) ph -= every
    }
    st[0] = ph
    st[1] = w < 1e-9 ? 0 : w
    st[2] = n
    st[3] = was
  }
}

export const stutter: PluginDef = {
  id: 'stutter',
  name: 'Stutter',
  kind: 'fx',
  cat: 'Drums',
  desc: 'Catches a drum at the end of every few bars and repeats it: instant rolls and fills, in time with the song.',
  params: stutterParams,
  presets: [
    pr('Little fill, every 2 bars', {}),
    pr('Roll that speeds up', { every: 3, burst: 2, slice: 0, build: 1, fade: 0 }),
    pr('Falling down the stairs', { every: 2, burst: 1, slice: 2, bend: -2.5, fade: 0.2 }),
    pr('Rising to the drop', { every: 3, burst: 2, slice: 2, build: 1, bend: 1, fade: 0 }),
    pr('Machine gun', { every: 1, burst: 0, slice: 4, fade: 0.05 }),
    pr('Triplet tumble', { every: 2, burst: 1, slice: 3, fade: 0.25, back: 2 }),
    pr('Tape pulled back', { every: 2, burst: 1, slice: 0, back: 1, fade: 0 }),
    pr('Buzz', { every: 2, burst: 0, slice: 5, bend: 0.5, fade: 0.1 }),
  ],
  create: (sr) => new Stutter(sr),
}

// ---------------------------------------------------------------- slam room

const slamParams: ParamDef[] = [
  P('time', 'Length', 60, 900, 320, { curve: 'exp', unit: 'ms', macro: 'Length' }),
  E('shape', 'Ends', ['Slams shut', 'Fades away', 'Swells backwards'], 0, { macro: 'Ends' }),
  P('tone', 'Brightness', 1000, 16000, 7500, { ...HZ, macro: 'Brightness' }),
  P('lowcut', 'Leave the lows dry', 20, 1000, 220, { ...HZ, macro: 'Leave the lows dry' }),
  P('width', 'Width', 0, 1, 1, { ...PCT }),
  P('mix', 'Mix', 0, 1, 0.4, { ...PCT, macro: 'Amount' }),
]

const TAPS = 80

/**
 * The huge drum room that stops dead. The room is a cloud of echoes at uneven
 * moments, eighty for each ear, after two smearing stages that fill the gaps.
 * Because it is a fixed cloud and not a loop it can have any outline: level to
 * the end and then nothing, dying away, or growing.
 */
class Slam extends Base implements PluginDSP {
  private sr: number
  private bufL: Float32Array
  private bufR: Float32Array
  private ap: Float32Array[] = []
  private an = new Int32Array(4)
  /** where each echo falls (0..1 of the length) and its sign, for the left ear then the right */
  private when = new Float64Array(TAPS * 2)
  private sign = new Float64Array(TAPS * 2)
  private at = new Int32Array(TAPS * 2)
  private amp = new Float64Array(TAPS * 2)
  private a = new Float32Array(128)
  private b = new Float32Array(128)
  private hpL = new Biquad()
  private hpR = new Biquad()
  private lpL = new Biquad()
  private lpR = new Biquad()
  private t = 0
  constructor(sr: number) {
    super(slamParams)
    this.sr = sr
    this.bufL = line(sr * 0.95)
    this.bufR = line(sr * 0.95)
    const ms = [5.3, 8.9, 6.1, 9.7]
    for (let i = 0; i < 4; i++) {
      this.an[i] = Math.round((ms[i] / 1000) * sr)
      this.ap.push(line(this.an[i]))
    }
    const rnd = new Noise(0x3c6ef35)
    for (let i = 0; i < TAPS * 2; i++) {
      this.when[i] = ((i % TAPS) + 0.5 + rnd.next() * 0.5) / TAPS
      this.sign[i] = rnd.next() < 0 ? -1 : 1
    }
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const sr = this.sr
    const p = this.p
    const at = this.at
    const amp = this.amp
    if (this.dirty) {
      this.dirty = false
      const shape = Math.round(p.shape)
      let sum = 0
      for (let i = 0; i < TAPS * 2; i++) {
        const x = this.when[i]
        at[i] = 1 + Math.round(((x * p.time) / 1000) * sr)
        amp[i] = this.sign[i] * (shape === 0 ? 1 - 0.35 * x : shape === 1 ? Math.exp(-4.5 * x) : 0.04 + x * x * x)
        sum += amp[i] * amp[i]
      }
      // as loud whatever the outline
      const g = 1.5 / Math.sqrt(sum / 2)
      for (let i = 0; i < TAPS * 2; i++) amp[i] *= g
      this.hpL.set('hp', p.lowcut, 0.707, 0, sr)
      this.hpR.set('hp', p.lowcut, 0.707, 0, sr)
      this.lpL.set('lp', p.tone, 0.707, 0, sr)
      this.lpR.set('lp', p.tone, 0.707, 0, sr)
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
    const bl = this.bufL, br = this.bufR
    const M = bl.length - 1
    const d0 = this.ap[0], d1 = this.ap[1], d2 = this.ap[2], d3 = this.ap[3]
    const m0 = d0.length - 1, m1 = d1.length - 1, m2 = d2.length - 1, m3 = d3.length - 1
    const n0 = this.an[0], n1 = this.an[1], n2 = this.an[2], n3 = this.an[3]
    const t0 = this.t
    for (let i = 0; i < n; i++) {
      const t = t0 + i
      // a little of each side in the other, so that a drum panned to one side still fills the room
      let x = a[i] * 0.8 + b[i] * 0.2
      let z = d0[(t - n0) & m0]
      let v = x - 0.62 * z
      d0[t & m0] = v
      x = z + 0.62 * v
      z = d1[(t - n1) & m1]
      v = x - 0.62 * z
      d1[t & m1] = v
      bl[t & M] = z + 0.62 * v
      x = b[i] * 0.8 + a[i] * 0.2
      z = d2[(t - n2) & m2]
      v = x - 0.62 * z
      d2[t & m2] = v
      x = z + 0.62 * v
      z = d3[(t - n3) & m3]
      v = x - 0.62 * z
      d3[t & m3] = v
      br[t & M] = z + 0.62 * v
      a[i] = 0
      b[i] = 0
    }
    for (let k = 0; k < TAPS; k++) {
      const gl = amp[k], gr = amp[k + TAPS]
      const ol = t0 - at[k], or = t0 - at[k + TAPS]
      for (let i = 0; i < n; i++) {
        a[i] += bl[(ol + i) & M] * gl
        b[i] += br[(or + i) & M] * gr
      }
    }
    this.lpL.run(a, 0, n)
    this.lpR.run(b, 0, n)
    this.t = (t0 + n) & 0x3fffffff
    const mix = p.mix
    const dry = mix <= 0.5 ? 1 : 2 - 2 * mix
    const width = p.width
    for (let i = 0; i < n; i++) {
      const mid = (a[i] + b[i]) * 0.5
      const side = (a[i] - b[i]) * 0.5 * width
      L[from + i] = L[from + i] * dry + (mid + side) * mix
      R[from + i] = R[from + i] * dry + (mid - side) * mix
    }
  }
}

export const slam: PluginDef = {
  id: 'slam',
  name: 'Slam Room',
  kind: 'fx',
  cat: 'Drums',
  desc: 'A huge room round every hit that slams shut, fades, or swells backwards. The kick can stay dry underneath.',
  params: slamParams,
  presets: [
    pr('Stadium snare', {}),
    pr('Short and hard', { time: 140, tone: 9000, mix: 0.45 }),
    pr('Concrete hall', { time: 620, shape: 1, tone: 5000, lowcut: 120, mix: 0.4 }),
    pr('Sucked backwards', { time: 480, shape: 2, tone: 6000, lowcut: 300, mix: 0.45 }),
    pr('Trailer hits', { time: 850, shape: 1, tone: 3800, lowcut: 45, mix: 0.5 }),
    pr('Dark cellar', { time: 260, tone: 2000, lowcut: 90, mix: 0.45 }),
    pr('Send (all wet)', { mix: 1 }),
  ],
  create: (sr) => new Slam(sr),
}

// ---------------------------------------------------------------- tuned ring

export const RING_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const RING_CHORDS = ['One note', 'With the fifth', 'Minor', 'Major', 'Minor seventh', 'Octaves']
const RING_STEPS = [
  [0, 0, 0, 0],
  [0, 7, 12, 19],
  [0, 7, 15, 24],
  [0, 7, 16, 24],
  [0, 10, 15, 19],
  [-12, 0, 12, 24],
]
/** voices of "One note" are a few hundredths of a half step apart, so that it shimmers */
const RING_DETUNE = [-0.05, 0.04, -0.02, 0.06]
const ringParams: ParamDef[] = [
  E('key', 'Note', RING_NOTES, 0, { macro: 'Note' }),
  E('chord', 'Chord', RING_CHORDS, 2, { macro: 'Chord' }),
  P('oct', 'Octave', 1, 5, 3, { int: true, macro: 'Octave' }),
  P('ring', 'Rings for', 0.05, 4, 0.9, { curve: 'exp', unit: 's', macro: 'Rings for' }),
  P('tone', 'Brightness', 0, 1, 0.55, { ...PCT, macro: 'Brightness' }),
  P('lowcut', 'Leave the lows dry', 20, 1000, 90, { ...HZ }),
  P('spread', 'Spread', 0, 1, 0.7, { ...PCT }),
  P('mix', 'Mix', 0, 1, 0.35, { ...PCT, macro: 'Amount' }),
]

/** Four tuned strings that the drums set ringing: a beat with a chord inside it. */
class Ring extends Base implements PluginDSP {
  private sr: number
  private buf: Float32Array[] = []
  /** per string: delay in frames (whole and part), feedback, level left, level right, damping state */
  private v = new Float64Array(4 * 6)
  private hp = new Biquad()
  private x = new Float32Array(128)
  private l = new Float32Array(128)
  private r = new Float32Array(128)
  private t = 0
  constructor(sr: number) {
    super(ringParams)
    this.sr = sr
    for (let k = 0; k < 4; k++) this.buf.push(line(sr / 14))
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const v = this.v
    const damp = 0.12 + 0.86 * p.tone
    if (this.dirty) {
      this.dirty = false
      const chord = Math.round(p.chord)
      const root = 12 * (Math.round(p.oct) + 1) + Math.round(p.key)
      for (let k = 0; k < 4; k++) {
        const hz = mtof(root + RING_STEPS[chord][k] + (chord === 0 ? RING_DETUNE[k] : 0))
        const w = (2 * Math.PI * hz) / this.sr
        // the damping filter holds the wave back a little too: that much less in the line keeps the string in tune
        const late = Math.atan2((1 - damp) * Math.sin(w), 1 - (1 - damp) * Math.cos(w)) / w
        const d = this.sr / hz - late
        const o = k * 6
        v[o] = Math.floor(d)
        v[o + 1] = d - v[o]
        v[o + 2] = Math.pow(10, -3 / (hz * p.ring))
        const pan = (k === 0 ? 0 : k === 1 ? -0.8 : k === 2 ? 0.8 : 0.3) * p.spread
        const g = Math.pow(1 - v[o + 2], 0.35) * 0.95
        v[o + 3] = g * Math.cos(((pan + 1) * Math.PI) / 4)
        v[o + 4] = g * Math.sin(((pan + 1) * Math.PI) / 4)
      }
      this.hp.set('hp', p.lowcut, 0.707, 0, this.sr)
    }
    const n = to - from
    const x = this.x, l = this.l, r = this.r
    for (let i = 0; i < n; i++) {
      x[i] = (L[from + i] + R[from + i]) * 0.5
      l[i] = 0
      r[i] = 0
    }
    this.hp.run(x, 0, n)
    const t0 = this.t
    for (let k = 0; k < 4; k++) {
      const o = k * 6
      const b = this.buf[k]
      const M = b.length - 1
      const d = v[o], f = v[o + 1], fb = v[o + 2], gl = v[o + 3], gr = v[o + 4]
      let s = v[o + 5]
      for (let i = 0; i < n; i++) {
        const t = t0 + i
        const y0 = b[(t - d) & M]
        const y = y0 + (b[(t - d - 1) & M] - y0) * f
        s += (y - s) * damp
        b[t & M] = x[i] + s * fb
        l[i] += y * gl
        r[i] += y * gr
      }
      v[o + 5] = s < 1e-20 && s > -1e-20 ? 0 : s
    }
    this.t = (t0 + n) & 0x3fffffff
    const mix = p.mix
    const dry = mix <= 0.5 ? 1 : 2 - 2 * mix
    for (let i = 0; i < n; i++) {
      L[from + i] = L[from + i] * dry + tanhFast(l[i]) * mix * 1.4
      R[from + i] = R[from + i] * dry + tanhFast(r[i]) * mix * 1.4
    }
  }
}

export const ring: PluginDef = {
  id: 'ring',
  name: 'Tuned Ring',
  kind: 'fx',
  cat: 'Drums',
  desc: 'Makes drums ring like strings, in the key of the song: a beat with a chord inside it.',
  params: ringParams,
  presets: [
    pr('Chord in the beat', {}),
    pr('Long and glassy', { oct: 4, ring: 2.8, tone: 0.8, lowcut: 300, mix: 0.3 }),
    pr('Low and heavy', { chord: 1, oct: 1, ring: 1.4, tone: 0.35, lowcut: 30, mix: 0.4 }),
    pr('Short, like a marimba', { chord: 1, oct: 3, ring: 0.18, tone: 0.5, mix: 0.45 }),
    pr('Metal pipe', { chord: 0, oct: 3, ring: 0.6, tone: 0.9, mix: 0.4 }),
    pr('Late-night seventh', { chord: 4, oct: 3, ring: 1.8, tone: 0.4, mix: 0.35 }),
  ],
  create: (sr) => new Ring(sr),
}
