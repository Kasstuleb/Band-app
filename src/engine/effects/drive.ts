/** Overdrive, fuzz, bitcrusher, and the guitar/bass amp with cabinet. */
import { Biquad, OnePole, Oversampler4 } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const PCT = { unit: '%' }

/** Arguments for shape(): [gain, bias, output gain]. */
export const W = new Float64Array(3)
const FOUR_THIRDS = 4 / 3
/** The antiderivative of the soft curve where it reaches full level (x = 3). */
const F3 = 0.5 + FOUR_THIRDS * Math.log(12)

/**
 * State of one wave shaper: the oversampling filters and the last sample seen
 * (st[0] = its input, st[1] = the antiderivative there).
 */
export class Shaper {
  os = new Oversampler4()
  st = new Float64Array(2)
  /** nothing has passed through yet: the first sample has no "last sample" to average from */
  fresh = true
}

/**
 * Wave-shape a buffer in place without the aliasing a plain shaper makes.
 * Two things work together: the curve runs at four times the sample rate, and
 * instead of reading the curve at each sample it takes the average of the
 * curve between this sample and the last (antiderivative anti-aliasing), which
 * is what keeps a hard-driven, nearly square wave clean.
 * mode 0: soft, tube-like saturation. mode 1: hard clip with a cubic knee.
 */
export function shape(buf: Float32Array, from: number, to: number, sh: Shaper, mode: number) {
  for (let a = from; a < to; a += 128) shapeRun(buf, a, a + 128 < to ? a + 128 : to, sh, mode)
}

function shapeRun(buf: Float32Array, from: number, to: number, sh: Shaper, mode: number) {
  const g = W[0]
  const bias = W[1]
  const out = W[2]
  const os = sh.os
  const st = sh.st
  // output for zero input, so the bias adds no DC
  let z = bias
  z = mode === 0 ? (z < -3 ? -1 : z > 3 ? 1 : (z * (27 + z * z)) / (27 + 9 * z * z)) : z < -1 ? -1 : z > 1 ? 1 : 1.5 * z - 0.5 * z * z * z
  os.up(buf, from, to)
  const x = os.x
  const n = (to - from) * 4
  if (sh.fresh) {
    // start as if silence had been playing, or the first sample comes out as a loud click
    sh.fresh = false
    st[0] = bias
    const ab = bias < 0 ? -bias : bias
    st[1] = mode === 0 ? (ab > 3 ? F3 + (ab - 3) : (bias * bias) / 18 + FOUR_THIRDS * Math.log(bias * bias + 3)) : ab > 1 ? ab - 0.375 : 0.75 * bias * bias - 0.125 * bias * bias * bias * bias
  }
  let x0 = st[0]
  let F0 = st[1]
  for (let i = 0; i < n; i++) {
    const x1 = x[i] * g + bias
    const ax = x1 < 0 ? -x1 : x1
    // F: the antiderivative of the curve at x1
    let F1: number
    if (mode === 0) F1 = ax > 3 ? F3 + (ax - 3) : (x1 * x1) / 18 + FOUR_THIRDS * Math.log(x1 * x1 + 3)
    else F1 = ax > 1 ? ax - 0.375 : 0.75 * x1 * x1 - 0.125 * x1 * x1 * x1 * x1
    const dx = x1 - x0
    let y: number
    if (dx > 1e-5 || dx < -1e-5) y = (F1 - F0) / dx
    else {
      // the two samples are (almost) the same: read the curve itself
      const m = 0.5 * (x1 + x0)
      y = mode === 0 ? (m < -3 ? -1 : m > 3 ? 1 : (m * (27 + m * m)) / (27 + 9 * m * m)) : m < -1 ? -1 : m > 1 ? 1 : 1.5 * m - 0.5 * m * m * m
    }
    x0 = x1
    F0 = F1
    x[i] = (y - z) * out
  }
  st[0] = x0
  st[1] = F0
  os.down(buf, from, to)
}

// ---------------------------------------------------------------- overdrive and fuzz

const odParams: ParamDef[] = [
  P('drive', 'Drive', 0, 1, 0.5, { ...PCT, macro: 'Drive' }),
  P('tone', 'Tone', 0, 1, 0.5, { ...PCT, macro: 'Tone' }),
  P('level', 'Level', 0, 1, 0.7, { ...PCT, macro: 'Level' }),
]
const fuzzParams: ParamDef[] = [
  P('drive', 'Fuzz', 0, 1, 0.7, { ...PCT, macro: 'Fuzz' }),
  P('bias', 'Sputter', 0, 1, 0.15, { ...PCT, macro: 'Sputter' }),
  P('tone', 'Tone', 0, 1, 0.5, { ...PCT, macro: 'Tone' }),
  P('level', 'Level', 0, 1, 0.6, { ...PCT, macro: 'Level' }),
]

class Drive extends Base implements PluginDSP {
  private sr: number
  private fuzz: boolean
  private hpL = new Biquad()
  private hpR = new Biquad()
  private lpL = new OnePole()
  private lpR = new OnePole()
  private dcL = new OnePole()
  private dcR = new OnePole()
  private shL = new Shaper()
  private shR = new Shaper()
  /** [gain, bias, output] */
  private c = new Float64Array(3)
  constructor(sr: number, fuzz: boolean) {
    super(fuzz ? fuzzParams : odParams)
    this.sr = sr
    this.fuzz = fuzz
    this.dcL.setFreq(25, sr)
    this.dcR.setFreq(25, sr)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      const p = this.p
      const sr = this.sr
      this.dirty = false
      const d = p.drive
      if (this.fuzz) {
        c[0] = 8 + d * d * 380
        c[1] = -p.bias * 0.75
        c[2] = p.level * p.level * 0.55
        this.hpL.set('hp', 60, 0.707, 0, sr)
        this.hpR.set('hp', 60, 0.707, 0, sr)
      } else {
        c[0] = 1.5 + d * d * 70
        c[1] = 0.12
        c[2] = (p.level * p.level * 1.1) / (1 + d * 0.6)
        this.hpL.set('hp', 180, 0.6, 0, sr)
        this.hpR.set('hp', 180, 0.6, 0, sr)
      }
      const f = 900 * Math.pow(10, p.tone)
      this.lpL.setFreq(f, sr)
      this.lpR.setFreq(f, sr)
    }
    this.hpL.run(L, from, to)
    this.hpR.run(R, from, to)
    const mode = this.fuzz ? 1 : 0
    W[0] = c[0]
    W[1] = c[1]
    W[2] = c[2]
    shape(L, from, to, this.shL, mode)
    shape(R, from, to, this.shR, mode)
    this.lpL.lp(L, from, to)
    this.lpR.lp(R, from, to)
    this.dcL.hp(L, from, to)
    this.dcR.hp(R, from, to)
  }
}

export const overdrive: PluginDef = {
  id: 'overdrive',
  name: 'Overdrive',
  kind: 'fx',
  cat: 'Drive',
  desc: 'Smooth, tube-like breakup that keeps the mids.',
  params: odParams,
  presets: [pr('Warm push', { drive: 0.25, tone: 0.45 }), pr('Classic drive', {}), pr('Hot lead', { drive: 0.85, tone: 0.6, level: 0.6 }), pr('Dark and thick', { drive: 0.6, tone: 0.2 })],
  create: (sr) => new Drive(sr, false),
}

export const fuzz: PluginDef = {
  id: 'fuzz',
  name: 'Fuzz',
  kind: 'fx',
  cat: 'Drive',
  desc: 'Square, buzzing sixties-style distortion. Turn up Sputter for a dying-battery gate.',
  params: fuzzParams,
  presets: [pr('Classic fuzz', {}), pr('Velcro', { drive: 0.9, bias: 0.7, tone: 0.6 }), pr('Woolly', { drive: 0.6, bias: 0.05, tone: 0.15 }), pr('Buzz saw', { drive: 1, bias: 0.3, tone: 0.9, level: 0.5 })],
  create: (sr) => new Drive(sr, true),
}

// ---------------------------------------------------------------- bitcrusher

const crushParams: ParamDef[] = [
  P('bits', 'Bits', 1, 16, 8, { int: true, macro: 'Bits' }),
  P('rate', 'Sample rate', 500, 48000, 12000, { curve: 'exp', unit: 'Hz', macro: 'Sample rate' }),
  P('mix', 'Mix', 0, 1, 1, { ...PCT, macro: 'Mix' }),
]

class Crusher extends Base implements PluginDSP {
  private sr: number
  /** [inc, levels, mix] and state [3] phase, [4] held L, [5] held R */
  private c = new Float64Array(6)
  constructor(sr: number) {
    super(crushParams)
    this.sr = sr
    this.c[3] = 1
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      this.dirty = false
      c[0] = Math.min(1, this.p.rate / this.sr)
      c[1] = Math.pow(2, Math.round(this.p.bits) - 1)
      c[2] = this.p.mix
    }
    const inc = c[0], lv = c[1], mix = c[2]
    let ph = c[3], hl = c[4], hr = c[5]
    for (let i = from; i < to; i++) {
      ph += inc
      if (ph >= 1) {
        ph -= 1
        const a = L[i] * lv
        const b = R[i] * lv
        hl = ((a + (a < 0 ? -0.5 : 0.5)) | 0) / lv
        hr = ((b + (b < 0 ? -0.5 : 0.5)) | 0) / lv
      }
      L[i] += (hl - L[i]) * mix
      R[i] += (hr - R[i]) * mix
    }
    c[3] = ph
    c[4] = hl
    c[5] = hr
  }
}

export const bitcrusher: PluginDef = {
  id: 'bitcrusher',
  name: 'Bitcrusher',
  kind: 'fx',
  cat: 'Drive',
  desc: 'Fewer bits and a lower sample rate: early samplers, game consoles, broken radios.',
  params: crushParams,
  presets: [pr('Early sampler', { bits: 12, rate: 22000 }), pr('8-bit console', { bits: 8, rate: 11000 }), pr('Lo-fi dust', { bits: 10, rate: 8000, mix: 0.6 }), pr('Destroyed', { bits: 3, rate: 3500 })],
  create: (sr) => new Crusher(sr),
}

// ---------------------------------------------------------------- amp and cabinet

// new amps and cabinets go on the end: songs store the place in the list
const MODELS = ['Clean sparkle', 'Crunch', 'Lead stack', 'Bass tube', 'Small tweed combo', 'Chiming top boost', 'Modern high gain', 'Clean bass, solid state', 'Jazz combo', 'Seventies stack', 'Bass, driven tube stack', 'Bass, modern and bright']
const CABS = ['1x12 open', '2x12', '4x12 closed', 'Bass 1x15', 'Direct (no cabinet)', '1x8 practice amp', '4x10 bass', '2x12 bright', '1x15 jazz', '8x10 bass']
/** What each amp is like, in a few words, for choosing one by ear before hearing it. Same order as the amps. */
export const AMP_NOTES = [
  'Bright and clean. Stays clean until Gain is high.',
  'Rhythm crunch that cleans up when you play softly.',
  'Thick, singing lead with long sustain.',
  'Round, warm bass with a soft edge.',
  'Small and thick. Breaks up early, great for blues.',
  'Chiming and glassy, with bite when pushed.',
  'Tight, heavy and scooped, for modern riffs.',
  'Clean, punchy bass that stays clear.',
  'Warm and dark, with the top taken off. For jazz chords.',
  'Loud and open, the big rock stack.',
  'Bass that grinds in the middle. For rock.',
  'Bright, hi-fi bass for slap and modern styles.',
]
/** Which amps are meant for a bass. */
export const AMP_BASS = [false, false, false, true, false, false, false, true, false, false, true, true]
export const AMP_MODELS = MODELS
export const AMP_CABS = CABS
/** Which filter curve each cabinet uses; -1 is no cabinet. */
const CAB_OF = [0, 1, 2, 3, -1, 4, 5, 6, 7, 8]
const ampParams: ParamDef[] = [
  E('model', 'Amp', MODELS, 1, { group: 'Amp', macro: 'Amp' }),
  P('gain', 'Gain', 0, 1, 0.5, { ...PCT, group: 'Amp', macro: 'Gain' }),
  P('bass', 'Bass', 0, 1, 0.5, { ...PCT, group: 'Tone', macro: 'Bass' }),
  P('mid', 'Middle', 0, 1, 0.5, { ...PCT, group: 'Tone', macro: 'Middle' }),
  P('treble', 'Treble', 0, 1, 0.5, { ...PCT, group: 'Tone', macro: 'Treble' }),
  P('presence', 'Presence', 0, 1, 0.4, { ...PCT, group: 'Tone' }),
  E('cab', 'Cabinet', CABS, 1, { group: 'Cabinet', macro: 'Cabinet' }),
  P('master', 'Volume', 0, 1, 0.6, { ...PCT, group: 'Amp', macro: 'Volume' }),
]

/** Cabinets as filter curves: [type, frequency, Q, gain dB] per band. */
const CAB_CURVES: [Parameters<Biquad['set']>[0], number, number, number][][] = [
  [['hp', 75, 0.7, 0], ['peak', 110, 1.5, 3], ['peak', 450, 1, -2.5], ['peak', 2800, 1.4, 5], ['lp', 5200, 0.8, 0], ['lp', 6500, 0.7, 0]],
  [['hp', 85, 0.7, 0], ['peak', 120, 1.6, 4], ['peak', 500, 1, -3], ['peak', 3200, 1.3, 4.5], ['lp', 5000, 0.9, 0], ['lp', 6000, 0.7, 0]],
  [['hp', 95, 0.9, 0], ['peak', 125, 1.8, 6], ['peak', 420, 1, -4], ['peak', 2500, 1.5, 5], ['lp', 4500, 1, 0], ['lp', 5500, 0.7, 0]],
  [['hp', 40, 0.8, 0], ['peak', 80, 1.2, 4], ['peak', 300, 0.8, -2], ['peak', 1800, 1, 3], ['lp', 3500, 0.8, 0], ['lp', 4500, 0.7, 0]],
  // a small boxy speaker: no lows, a honk in the middle
  [['hp', 160, 0.8, 0], ['peak', 260, 1.4, 3], ['peak', 900, 1.2, 4], ['peak', 2400, 1.6, 4], ['lp', 4200, 0.9, 0], ['lp', 5000, 0.7, 0]],
  // four tens for bass: tighter and clearer than the fifteen
  [['hp', 45, 0.8, 0], ['peak', 100, 1.2, 3], ['peak', 350, 0.9, -3], ['peak', 2600, 1.1, 5], ['lp', 5000, 0.8, 0], ['lp', 6000, 0.7, 0]],
  // two twelves with a bright cone
  [['hp', 80, 0.7, 0], ['peak', 115, 1.5, 3], ['peak', 600, 1, -2], ['peak', 3800, 1.2, 6], ['lp', 6200, 0.9, 0], ['lp', 7500, 0.7, 0]],
  // one fifteen in a closed box: round and dark, for jazz
  [['hp', 65, 0.7, 0], ['peak', 140, 1.2, 4], ['peak', 800, 0.8, -2], ['peak', 2000, 1.2, 2], ['lp', 3600, 0.8, 0], ['lp', 4800, 0.7, 0]],
  // eight tens for bass: huge and tight
  [['hp', 38, 0.9, 0], ['peak', 70, 1.4, 5], ['peak', 250, 0.9, -3], ['peak', 2200, 1, 4], ['lp', 4200, 0.8, 0], ['lp', 5200, 0.7, 0]],
]

/** Take over everything a chain of filters remembers from another one just like it. */
function copyState(to: object, from: object) {
  const a = to as Record<string, unknown>
  const b = from as Record<string, unknown>
  for (const k of Object.keys(b)) {
    const v = b[k]
    if (v instanceof Float64Array || v instanceof Float32Array) (a[k] as Float64Array).set(v)
    else if (v && typeof v === 'object') copyState(a[k] as object, v)
    else a[k] = v
  }
}

/** Everything one side of the amp remembers. */
class AmpSide {
  hp = new Biquad()
  voice = new Biquad()
  dc1 = new OnePole()
  dc2 = new OnePole()
  tone = [new Biquad(), new Biquad(), new Biquad(), new Biquad()]
  cab = [new Biquad(), new Biquad(), new Biquad(), new Biquad(), new Biquad(), new Biquad()]
  top = new OnePole()
  sh = [new Shaper(), new Shaper(), new Shaper()]
  constructor(sr: number) {
    this.dc1.setFreq(35, sr)
    this.dc2.setFreq(35, sr)
  }
}

/**
 * Amp: tight high-pass, a voicing filter, one or two saturating gain stages,
 * a bass / middle / treble / presence tone stack, a soft power stage, then
 * the cabinet. A stereo sound goes through a pair of the same amp, one for
 * each side; the same sound on both sides (a guitar, a microphone) needs only
 * the one, and costs half.
 */
class Amp extends Base implements PluginDSP {
  private sr: number
  private left: AmpSide
  private right: AmpSide
  /** both sides are running: from the first difference between them until they have been the same for a second */
  private stereo = false
  private same = 0
  /** [gain 1, bias 1, gain 2, bias 2, output] */
  private c = new Float64Array(5)
  private two = false
  private cabOn = true
  constructor(sr: number) {
    super(ampParams)
    this.sr = sr
    this.left = new AmpSide(sr)
    this.right = new AmpSide(sr)
  }
  private update() {
    this.tune(this.left)
    this.tune(this.right)
  }
  private tune(s: AmpSide) {
    const p = this.p
    const sr = this.sr
    const c = this.c
    this.dirty = false
    const model = Math.round(p.model)
    const g = p.gain
    s.hp.set('hp', [70, 100, 130, 35, 90, 85, 150, 30, 60, 110, 40, 32][model] ?? 80, 0.707, 0, sr)
    // what each amp does to the guitar before it is overdriven: this is most of its character
    if (model === 0) s.voice.set('hs', 3000, 0.7, 3, sr)
    else if (model === 1) s.voice.set('peak', 800, 0.7, 5, sr)
    else if (model === 2) s.voice.set('peak', 750, 0.8, 9, sr)
    else if (model === 3) s.voice.set('ls', 90, 0.7, 3, sr)
    else if (model === 4) s.voice.set('peak', 500, 0.6, 6, sr) // tweed: thick low mids, breaks up early
    else if (model === 5) s.voice.set('hs', 2200, 0.7, 7, sr) // top boost: bright and glassy
    else if (model === 6) s.voice.set('peak', 1100, 0.9, 10, sr) // modern: a tight, hard upper middle
    else if (model === 7) s.voice.set('peak', 250, 0.7, -2, sr) // solid-state bass: flat and clean
    else if (model === 8) s.voice.set('hs', 2500, 0.7, -4, sr) // jazz combo: the top taken off, nothing added
    else if (model === 9) s.voice.set('peak', 1500, 0.6, 6, sr) // seventies stack: an open, shouting upper middle
    else if (model === 10) s.voice.set('peak', 700, 0.8, 6, sr) // driven bass stack: grind in the middle
    else s.voice.set('hs', 2800, 0.7, 5, sr) // modern bass: bright and clear
    const bassAmp = model === 3 || model === 7 || model === 10 || model === 11
    c[0] = [1 + g * 6, 2 + g * g * 40, 4 + g * g * 150, 1 + g * g * 14, 1.5 + g * g * 26, 1.5 + g * g * 22, 6 + g * g * 260, 1 + g * 3, 1 + g * 3, 2 + g * g * 70, 2 + g * g * 45, 1 + g * 4][model] ?? 1
    c[1] = [0.05, 0.12, 0.1, 0.08, 0.2, 0.06, 0.05, 0, 0.03, 0.15, 0.12, 0][model] ?? 0
    c[2] = [1, 1.5 + g * 3, 3 + g * 8, 1, 1, 1.2 + g * 1.5, 4 + g * 14, 1, 1, 1.5 + g * 4, 1.2 + g * 2, 1][model] ?? 1
    c[3] = [0, -0.1, -0.2, 0, 0, -0.05, -0.15, 0, 0, -0.12, -0.08, 0][model] ?? 0
    this.two = model === 1 || model === 2 || model === 5 || model === 6 || model === 9 || model === 10
    const comp = [1.6 / (1 + g * 1.5), 0.9 / (1 + g), 0.7 / (1 + g * 0.6), 1.5 / (1 + g * 1.5), 1.2 / (1 + g * 1.4), 1.0 / (1 + g), 0.6 / (1 + g * 0.5), 1.7 / (1 + g), 1.9 / (1 + g), 0.75 / (1 + g * 0.7), 0.9 / (1 + g), 1.7 / (1 + g)][model] ?? 1
    c[4] = p.master * p.master * 1.6 * comp
    s.tone[0].set('ls', bassAmp ? 90 : model === 6 ? 110 : 130, 0.7, (p.bass - 0.5) * 24, sr)
    // the modern amp's middle control sits lower and cuts deeper: the scooped sound
    s.tone[1].set('peak', bassAmp ? 500 : model === 6 ? 550 : 650, model === 6 ? 1 : 0.7, (p.mid - 0.5) * (model === 6 ? 28 : 20), sr)
    s.tone[2].set('hs', 3200, 0.7, (p.treble - 0.5) * 24, sr)
    s.tone[3].set('peak', 4200, 0.9, p.presence * 8, sr)
    s.top.setFreq(model === 2 || model === 6 ? 6500 : model === 4 ? 7000 : model === 8 ? 5000 : 9000, sr)
    const cab = CAB_OF[Math.round(p.cab)] ?? -1
    this.cabOn = cab >= 0
    if (this.cabOn) CAB_CURVES[cab].forEach((b, i) => s.cab[i].set(b[0], b[1], b[2], b[3], sr))
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    let i = from
    while (i < to && L[i] === R[i]) i++
    if (i < to) {
      // until now one side stood for both: the other goes on from where it is
      if (!this.stereo) copyState(this.right, this.left)
      this.stereo = true
      this.same = 0
    } else if (this.stereo && (this.same += to - from) > this.sr) this.stereo = false
    this.run(this.left, L, from, to)
    if (this.stereo) this.run(this.right, R, from, to)
    else for (i = from; i < to; i++) R[i] = L[i]
  }
  private run(s: AmpSide, m: Float32Array, from: number, to: number) {
    const c = this.c
    s.hp.run(m, from, to)
    s.voice.run(m, from, to)
    W[0] = c[0]
    W[1] = c[1]
    W[2] = 1
    shape(m, from, to, s.sh[0], 0)
    s.dc1.hp(m, from, to)
    if (this.two) {
      W[0] = c[2]
      W[1] = c[3]
      shape(m, from, to, s.sh[1], 0)
      s.dc2.hp(m, from, to)
    }
    for (let k = 0; k < 4; k++) if (!s.tone[k].flat) s.tone[k].run(m, from, to)
    // power stage: a little more squash
    W[0] = 1.3
    W[1] = 0
    W[2] = 0.85
    shape(m, from, to, s.sh[2], 0)
    s.top.lp(m, from, to)
    if (this.cabOn) for (let k = 0; k < 6; k++) s.cab[k].run(m, from, to)
    const out = c[4]
    for (let i = from; i < to; i++) m[i] *= out
  }
}

export const amp: PluginDef = {
  id: 'amp',
  name: 'Guitar and Bass Amp',
  kind: 'fx',
  cat: 'Drive',
  desc: 'Twelve amps, from jazz clean to modern high gain and four for bass, with a tone stack and nine speaker cabinets.',
  params: ampParams,
  presets: [
    pr('Clean chime', { model: 0, gain: 0.35, mid: 0.45, treble: 0.6, presence: 0.5, cab: 0 }),
    pr('Edge of breakup', { model: 0, gain: 0.85, treble: 0.55, cab: 0 }),
    pr('Crunch rhythm', { model: 1, gain: 0.5, cab: 1 }),
    pr('Classic rock', { model: 1, gain: 0.75, mid: 0.6, cab: 2 }),
    pr('Lead stack', { model: 2, gain: 0.6, mid: 0.55, cab: 2 }),
    pr('Heavy', { model: 2, gain: 0.9, bass: 0.6, mid: 0.35, treble: 0.6, cab: 2 }),
    pr('Bass round', { model: 3, gain: 0.3, bass: 0.55, cab: 3 }),
    pr('Bass growl', { model: 3, gain: 0.8, mid: 0.6, cab: 3 }),
    pr('Direct crunch', { model: 1, gain: 0.5, cab: 4 }),
    pr('Tweed blues', { model: 4, gain: 0.55, bass: 0.45, mid: 0.6, treble: 0.55, cab: 0 }),
    pr('Tweed, turned right up', { model: 4, gain: 0.95, bass: 0.4, mid: 0.65, treble: 0.5, cab: 0, master: 0.5 }),
    pr('Small amp, big sound', { model: 4, gain: 0.8, mid: 0.6, cab: 5 }),
    pr('Jangle', { model: 5, gain: 0.3, bass: 0.45, treble: 0.65, presence: 0.6, cab: 7 }),
    pr('Chime with bite', { model: 5, gain: 0.65, mid: 0.55, treble: 0.6, cab: 7 }),
    pr('Sixties beat group', { model: 5, gain: 0.5, bass: 0.4, mid: 0.6, treble: 0.7, cab: 1 }),
    pr('Modern rhythm, scooped', { model: 6, gain: 0.6, bass: 0.65, mid: 0.25, treble: 0.6, presence: 0.5, cab: 2 }),
    pr('Modern lead', { model: 6, gain: 0.8, bass: 0.5, mid: 0.6, treble: 0.55, presence: 0.45, cab: 2 }),
    pr('Tight and percussive', { model: 6, gain: 0.45, bass: 0.55, mid: 0.4, treble: 0.65, cab: 2 }),
    pr('Bass, clean and punchy', { model: 7, gain: 0.4, bass: 0.6, mid: 0.5, treble: 0.55, cab: 6 }),
    pr('Bass, bright slap', { model: 7, gain: 0.5, bass: 0.6, mid: 0.35, treble: 0.75, presence: 0.6, cab: 6 }),
    pr('Bass, old and woolly', { model: 3, gain: 0.5, bass: 0.7, mid: 0.45, treble: 0.3, cab: 3 }),
    pr('Practice amp in a bedroom', { model: 1, gain: 0.6, cab: 5 }),
    pr('Jazz, warm and round', { model: 8, gain: 0.35, bass: 0.55, mid: 0.55, treble: 0.35, presence: 0.15, cab: 8 }),
    pr('Jazz, a touch of bite', { model: 8, gain: 0.8, bass: 0.5, mid: 0.6, treble: 0.5, cab: 8 }),
    pr('Seventies rock rhythm', { model: 9, gain: 0.5, bass: 0.5, mid: 0.65, treble: 0.6, cab: 2 }),
    pr('Seventies stack, everything up', { model: 9, gain: 0.9, bass: 0.55, mid: 0.7, treble: 0.6, presence: 0.5, cab: 2, master: 0.5 }),
    pr('Bass, rock grind', { model: 10, gain: 0.55, bass: 0.6, mid: 0.6, treble: 0.5, cab: 9 }),
    pr('Bass, fuzzy and huge', { model: 10, gain: 0.9, bass: 0.65, mid: 0.5, treble: 0.45, cab: 9, master: 0.5 }),
    pr('Bass, modern and clear', { model: 11, gain: 0.4, bass: 0.6, mid: 0.4, treble: 0.65, presence: 0.5, cab: 6 }),
    pr('Bass, straight to the desk', { model: 7, gain: 0.3, cab: 4 }),
  ],
  create: (sr) => new Amp(sr),
}
