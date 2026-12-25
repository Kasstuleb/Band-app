/** Pedals for guitar and bass: distortion, octaver and a clean delay. */
import { Biquad, OnePole } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'
import { shape, Shaper, W } from './drive'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const PCT = { unit: '%' }

function line(samples: number): Float32Array {
  let n = 16
  while (n < samples + 4) n <<= 1
  return new Float32Array(n)
}

// ---------------------------------------------------------------- distortion

const DIST_VOICES = ['Classic', 'Scooped and heavy', 'Warm and thick', 'Bass, lows kept clean']
const distParams: ParamDef[] = [
  E('voice', 'Kind', DIST_VOICES, 0, { macro: 'Kind' }),
  P('drive', 'Distortion', 0, 1, 0.55, { ...PCT, macro: 'Distortion' }),
  P('tone', 'Tone', 0, 1, 0.55, { ...PCT, macro: 'Tone' }),
  P('blend', 'Clean blend', 0, 1, 0, { ...PCT, macro: 'Clean' }),
  P('level', 'Level', 0, 1, 0.5, { ...PCT, macro: 'Level' }),
]

/**
 * A distortion pedal: harder and tighter than the overdrive. The signal is
 * thinned before it is clipped (so chords stay clear), clipped hard without
 * aliasing, then voiced. On the bass kind the lows go round the clipping.
 */
class Distortion extends Base implements PluginDSP {
  private sr: number
  private sh = [new Shaper(), new Shaper()]
  private pre = [new Biquad(), new Biquad()]
  private pre2 = [new Biquad(), new Biquad()]
  private mid = [new Biquad(), new Biquad()]
  private top = [new OnePole(), new OnePole()]
  private low = [new OnePole(), new OnePole()]
  private dry = [new Float32Array(128), new Float32Array(128)]
  private lows = [new Float32Array(128), new Float32Array(128)]
  /** [gain, output, blend, bass kind] */
  private c = new Float64Array(4)
  constructor(sr: number) {
    super(distParams)
    this.sr = sr
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      const p = this.p
      const sr = this.sr
      this.dirty = false
      const v = Math.round(p.voice)
      const g = 4 + p.drive * p.drive * [220, 420, 160, 180][v]
      c[0] = g
      c[1] = p.level * p.level * 2.2 * [0.5, 0.42, 0.5, 0.55][v]
      c[2] = p.blend
      c[3] = v === 3 ? 1 : 0
      for (let k = 0; k < 2; k++) {
        this.pre[k].set('hp', [140, 190, 70, 220][v], 0.707, 0, sr)
        this.pre2[k].set('hp', 220, 0.707, 0, sr)
        // the heavy kind scoops the middle out after clipping; the warm kind fills it in
        this.mid[k].set('peak', [900, 650, 450, 900][v], 0.8, [3, -10, 4, 2][v], sr)
        this.top[k].setFreq(1400 + p.tone * p.tone * [7000, 8500, 4500, 6000][v], sr)
        this.low[k].setFreq(200, sr)
      }
    }
    const n = to - from
    const bass = c[3] > 0
    for (let ch = 0; ch < 2; ch++) {
      const buf = ch ? R : L
      const dry = this.dry[ch]
      const lows = this.lows[ch]
      for (let i = 0; i < n; i++) {
        dry[i] = buf[from + i]
        lows[i] = buf[from + i]
      }
      if (bass) this.low[ch].lp(lows, 0, n)
      this.pre[ch].run(buf, from, to)
      // on a bass the lows must not reach the clipping at all, or they come out as a buzz against the clean lows
      if (bass) this.pre2[ch].run(buf, from, to)
      W[0] = c[0]
      W[1] = 0.02
      W[2] = 1
      shape(buf, from, to, this.sh[ch], 1)
      this.mid[ch].run(buf, from, to)
      this.top[ch].lp(buf, from, to)
      const out = c[1]
      const blend = c[2]
      for (let i = 0; i < n; i++) buf[from + i] = buf[from + i] * out * (1 - blend * 0.6) + dry[i] * blend + (bass ? lows[i] : 0)
    }
  }
}

export const distortion: PluginDef = {
  id: 'distortion',
  name: 'Distortion',
  kind: 'fx',
  cat: 'Drive',
  desc: 'Harder and tighter than overdrive: rock rhythm, heavy riffs, or a bass that growls with its low end intact.',
  params: distParams,
  presets: [
    pr('Rock rhythm', {}),
    pr('Light crunch', { drive: 0.25, tone: 0.6 }),
    pr('Lead, singing', { drive: 0.8, tone: 0.5, level: 0.45 }),
    pr('Heavy and scooped', { voice: 1, drive: 0.75, tone: 0.6, level: 0.45 }),
    pr('Wall of sound', { voice: 1, drive: 1, tone: 0.5, level: 0.4 }),
    pr('Thick and woolly', { voice: 2, drive: 0.7, tone: 0.35 }),
    pr('Bass growl', { voice: 3, drive: 0.55, tone: 0.5, blend: 0.3 }),
    pr('Bass, just some hair', { voice: 3, drive: 0.25, tone: 0.6, blend: 0.5 }),
  ],
  create: (sr) => new Distortion(sr),
}

// ---------------------------------------------------------------- octaver

const octParams: ParamDef[] = [
  P('sub', 'Octave below', 0, 1, 0.7, { ...PCT, macro: 'Octave below' }),
  P('sub2', 'Two below', 0, 1, 0, { ...PCT, macro: 'Two below' }),
  P('up', 'Octave above', 0, 1, 0, { ...PCT, macro: 'Octave above' }),
  P('dry', 'Your sound', 0, 1, 1, { ...PCT, macro: 'Your sound' }),
  P('tone', 'Tone of the low notes', 150, 1500, 500, { curve: 'exp', unit: 'Hz' }),
]

/**
 * Adds a note an octave below what is played (and two below, and one above),
 * the way the classic pedals do it: the low notes come from dividing the
 * pitch of the string by two, the high one from folding the wave over.
 * It follows one note at a time; chords confuse it, as they do the pedals.
 */
class Octaver extends Base implements PluginDSP {
  private sr: number
  private track = new Biquad()
  private track2 = new Biquad()
  private subLp = new Biquad()
  private upHp = new Biquad()
  private upHp2 = new Biquad()
  private upLp = new OnePole()
  private m = new Float32Array(128)
  private f = new Float32Array(128)
  private s = new Float32Array(128)
  private u = new Float32Array(128)
  /** [trigger state, flip 1, flip 2, envelope] */
  private st = new Float64Array(4)
  constructor(sr: number) {
    super(octParams)
    this.sr = sr
    this.track.set('lp', 420, 0.7, 0, sr)
    this.track2.set('lp', 420, 0.7, 0, sr)
    this.upHp.set('hp', 120, 0.707, 0, sr)
    this.upHp2.set('hp', 120, 0.707, 0, sr)
    this.upLp.setFreq(5000, sr)
    this.st[1] = this.st[2] = 1
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    if (this.dirty) {
      this.dirty = false
      this.subLp.set('lp', p.tone, 0.7, 0, this.sr)
    }
    const n = to - from
    const m = this.m, f = this.f, s = this.s, u = this.u
    for (let i = 0; i < n; i++) {
      m[i] = (L[from + i] + R[from + i]) * 0.5
      f[i] = m[i]
      u[i] = m[i]
    }
    // what is left after two low-passes is close to the plain note, which is what can be counted
    this.track.run(f, 0, n)
    this.track2.run(f, 0, n)
    const st = this.st
    let trig = st[0], a = st[1], b = st[2], env = st[3]
    const rel = 1 - Math.exp(-1 / (0.05 * this.sr))
    const s1 = p.sub, s2 = p.sub2
    for (let i = 0; i < n; i++) {
      const x = f[i]
      const ax = x < 0 ? -x : x
      env += (ax - env) * (ax > env ? 0.01 : rel)
      // a trigger with some give, scaled to how loud the note is, so that noise does not make it chatter
      const th = env * 0.3 + 1e-5
      if (trig <= 0 && x > th) {
        trig = 1
        a = -a
        if (a > 0) b = -b
      } else if (trig > 0 && x < -th) trig = 0
      // the note itself, turned over every cycle (and every second cycle): its pitch halved, its loudness kept
      s[i] = x * (a * s1 * 1.6 + b * s2 * 1.6)
    }
    st[0] = trig
    st[1] = a
    st[2] = b
    st[3] = env < 1e-20 ? 0 : env
    this.subLp.run(s, 0, n)
    // folding the wave over doubles its pitch; the high-pass takes away the constant part that leaves
    this.upHp.run(u, 0, n)
    for (let i = 0; i < n; i++) u[i] = u[i] < 0 ? -u[i] : u[i]
    this.upHp2.run(u, 0, n)
    this.upLp.lp(u, 0, n)
    const dry = p.dry, up = p.up * 1.6
    for (let i = 0; i < n; i++) {
      const add = s[i] + u[i] * up
      L[from + i] = L[from + i] * dry + add
      R[from + i] = R[from + i] * dry + add
    }
  }
}

export const octaver: PluginDef = {
  id: 'octaver',
  name: 'Octaver',
  kind: 'fx',
  cat: 'Pitch',
  desc: 'Adds a note an octave below (or above) the one you play. One note at a time: for bass lines, riffs and leads.',
  params: octParams,
  presets: [
    pr('Octave below', {}),
    pr('Bass from a guitar', { sub: 1, dry: 0.15, tone: 350 }),
    pr('Organ-like, two below', { sub: 0.7, sub2: 0.6, dry: 0.8 }),
    pr('Sub under the bass', { sub: 0.6, dry: 1, tone: 250 }),
    pr('Octave above', { sub: 0, up: 0.8, dry: 0.9 }),
    pr('All three', { sub: 0.6, up: 0.5, dry: 0.8 }),
  ],
  create: (sr) => new Octaver(sr),
}

// ---------------------------------------------------------------- clean delay

const D_SYNC = ['Free', '1/2', '1/4 dotted', '1/4', '1/8 dotted', '1/8', '1/8 triplet', '1/16']
const D_BEATS = [0, 2, 1.5, 1, 0.75, 0.5, 1 / 3, 0.25]
const D_MODES = ['Straight', 'Ping-pong', 'Wide']
const delayParams: ParamDef[] = [
  P('time', 'Time', 20, 2000, 380, { curve: 'exp', unit: 'ms', macro: 'Time' }),
  E('sync', 'Follow tempo', D_SYNC, 0, { macro: 'Tempo' }),
  P('feedback', 'Repeats', 0, 0.95, 0.35, { ...PCT, macro: 'Repeats' }),
  E('mode', 'Left and right', D_MODES, 0, { group: 'Sound' }),
  P('dark', 'Darker repeats', 0, 1, 0.3, { ...PCT, group: 'Sound' }),
  P('duck', 'Stay out of the way', 0, 1, 0, { ...PCT, group: 'Sound' }),
  P('mix', 'Mix', 0, 1, 0.3, { ...PCT, macro: 'Amount' }),
]

/**
 * A clean delay: every repeat is a copy of what was played, a little darker
 * each time if asked. It can bounce between left and right, follow the tempo,
 * and duck its repeats while you are playing so they only fill the gaps.
 */
class CleanDelay extends Base implements PluginDSP {
  private sr: number
  private bpm = 120
  private a: Float32Array
  private b: Float32Array
  private w = 0
  /** [smoothed delay in samples, low-pass state L, R, high-pass state L, R, input envelope] */
  private s = new Float64Array(6)
  constructor(sr: number) {
    super(delayParams)
    this.sr = sr
    this.a = line(sr * 2.6)
    this.b = line(sr * 2.6)
    this.s[0] = -1
  }
  tempo(bpm: number) {
    this.bpm = bpm
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const sr = this.sr
    const s = this.s
    const sync = Math.round(p.sync)
    let want = (sync > 0 ? (D_BEATS[sync] * 60) / this.bpm : p.time / 1000) * sr
    const max = this.a.length - 8
    if (want > max * 0.5) want = max * 0.5
    if (want < 16) want = 16
    if (s[0] < 0) s[0] = want
    const mode = Math.round(p.mode)
    const fb = p.feedback
    const lpC = 1 - Math.exp((-2 * Math.PI * (12000 - p.dark * 10500)) / sr)
    const hpC = 1 - Math.exp((-2 * Math.PI * (60 + p.dark * 240)) / sr)
    const mix = p.mix
    const duck = p.duck
    const dry = mix <= 0.5 ? 1 : 2 - 2 * mix
    const a = this.a, b = this.b
    const M = a.length - 1
    let w = this.w
    let d = s[0], lpL = s[1], lpR = s[2], hpL = s[3], hpR = s[4], env = s[5]
    const rel = 1 - Math.exp(-1 / (0.25 * sr))
    for (let i = from; i < to; i++) {
      // a change of time glides there, the way a tape would, instead of clicking
      d += (want - d) * 0.0004
      const inL = L[i], inR = R[i]
      const m = ((inL < 0 ? -inL : inL) + (inR < 0 ? -inR : inR)) * 0.5
      env += (m - env) * (m > env ? 0.02 : rel)
      // the right side: the same time, or (wide) three quarters of it
      const dR = mode === 2 ? d * 0.75 : d
      let pos = w + M + 1 - d
      let ip = pos | 0
      let x0 = a[ip & M]
      let outL = x0 + (a[(ip + 1) & M] - x0) * (pos - ip)
      pos = w + M + 1 - dR
      ip = pos | 0
      x0 = b[ip & M]
      let outR = x0 + (b[(ip + 1) & M] - x0) * (pos - ip)
      // what goes round again loses a little top and bottom each time
      lpL += (outL - lpL) * lpC
      lpR += (outR - lpR) * lpC
      hpL += (lpL - hpL) * hpC
      hpR += (lpR - hpR) * hpC
      const fL = (lpL - hpL) * fb
      const fR = (lpR - hpR) * fb
      if (mode === 1) {
        // ping-pong: everything goes in on the left, and each repeat crosses to the other side
        a[w & M] = (inL + inR) * 0.5 + fR
        b[w & M] = fL
      } else {
        a[w & M] = inL + fL
        b[w & M] = inR + fR
      }
      w = (w + 1) | 0
      let g = mix
      if (duck > 0) {
        const e = env * 6
        g *= 1 - duck * (e > 1 ? 1 : e)
      }
      if (mode === 1) {
        outL *= 1.4
        outR *= 1.4
      }
      L[i] = inL * dry + outL * g
      R[i] = inR * dry + outR * g
    }
    this.w = w & 0x3fffffff
    const z = (v: number) => (v < 1e-20 && v > -1e-20 ? 0 : v)
    s[0] = d
    s[1] = z(lpL)
    s[2] = z(lpR)
    s[3] = z(hpL)
    s[4] = z(hpR)
    s[5] = z(env)
  }
}

export const delay: PluginDef = {
  id: 'delay',
  name: 'Delay',
  kind: 'fx',
  cat: 'Space',
  desc: 'Clean repeats: a short slap, a rhythm in time with the song, or echoes bouncing from side to side.',
  params: delayParams,
  presets: [
    pr('Quarter-note echo', { sync: 3, feedback: 0.35, mix: 0.25 }),
    pr('Slap', { time: 110, feedback: 0.05, mix: 0.35 }),
    pr('Dotted eighth, for rhythms', { sync: 4, feedback: 0.4, mix: 0.4, dark: 0.2 }),
    pr('Ping-pong eighths', { sync: 5, mode: 1, feedback: 0.5, mix: 0.3 }),
    pr('Wide and soft', { time: 420, mode: 2, feedback: 0.4, dark: 0.6, mix: 0.25 }),
    pr('Solo echo, out of the way', { sync: 3, feedback: 0.45, duck: 0.8, mix: 0.4 }),
    pr('Long and dark', { time: 700, feedback: 0.6, dark: 0.8, mix: 0.3 }),
    pr('Doubling', { time: 35, feedback: 0, mix: 0.5 }),
  ],
  create: (sr) => new CleanDelay(sr),
}
