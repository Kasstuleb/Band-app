import { ADSR, Delay, ENV_V, EXP2_FRAC, EXP2_INT, G_OCTAVES, G_STEPS, Noise, TAU, makeGTable, mtof } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const WAVES = ['Saw', 'Square', 'Triangle', 'Sine']
const T = { curve: 'exp' as const, unit: 's' }
const O1 = { group: 'Oscillator 1' }
const O2 = { group: 'Oscillator 2' }
const MX = { group: 'Sub and noise' }
const UN = { group: 'Unison' }
const FL = { group: 'Filter' }
const AE = { group: 'Volume envelope' }
const FE = { group: 'Filter envelope' }
const LF = { group: 'LFO' }
const VC = { group: 'Voice' }

const params: ParamDef[] = [
  E('o1wave', 'Wave', WAVES, 0, O1),
  P('o1oct', 'Octave', -2, 2, 0, { int: true, ...O1 }),
  P('o1semi', 'Semitone', -12, 12, 0, { int: true, unit: 'st', ...O1 }),
  P('o1fine', 'Fine', -50, 50, 0, { unit: 'ct', ...O1 }),
  P('o1pw', 'Pulse width', 0.05, 0.95, 0.5, { unit: '%', ...O1 }),
  P('o1lvl', 'Level', 0, 1, 0.8, { unit: '%', ...O1 }),
  E('o2wave', 'Wave', WAVES, 0, O2),
  P('o2oct', 'Octave', -2, 2, 0, { int: true, ...O2 }),
  P('o2semi', 'Semitone', -12, 12, 0, { int: true, unit: 'st', ...O2 }),
  P('o2fine', 'Fine', -50, 50, 0, { unit: 'ct', ...O2 }),
  P('o2pw', 'Pulse width', 0.05, 0.95, 0.5, { unit: '%', ...O2 }),
  P('o2lvl', 'Level', 0, 1, 0, { unit: '%', ...O2 }),
  E('subwave', 'Sub wave', ['Square', 'Sine'], 0, MX),
  P('sublvl', 'Sub level', 0, 1, 0, { unit: '%', ...MX }),
  P('noiselvl', 'Noise level', 0, 1, 0, { unit: '%', ...MX }),
  P('univ', 'Voices', 1, 7, 1, { int: true, ...UN }),
  P('unidet', 'Detune', 0, 60, 15, { unit: 'ct', ...UN, macro: 'Thickness' }),
  P('unispread', 'Spread', 0, 1, 0.7, { unit: '%', ...UN }),
  E('ftype', 'Type', ['Low-pass 12', 'Low-pass 24', 'Band-pass', 'High-pass'], 1, FL),
  P('cutoff', 'Cutoff', 20, 20000, 8000, { curve: 'exp', unit: 'Hz', ...FL, macro: 'Brightness' }),
  P('res', 'Resonance', 0, 1, 0.15, { unit: '%', ...FL, macro: 'Bite' }),
  P('fenv', 'Env amount', -1, 1, 0.3, { ...FL, macro: 'Sweep' }),
  P('fkey', 'Key follow', 0, 1, 0.3, { unit: '%', ...FL }),
  P('fvel', 'Velocity', 0, 1, 0.2, { unit: '%', ...FL }),
  P('drive', 'Drive', 0, 1, 0, { unit: '%', ...FL, macro: 'Grit' }),
  P('aA', 'Attack', 0.001, 8, 0.005, { ...T, ...AE, macro: 'Attack' }),
  P('aD', 'Decay', 0.005, 8, 0.3, { ...T, ...AE }),
  P('aS', 'Sustain', 0, 1, 0.8, { unit: '%', ...AE }),
  P('aR', 'Release', 0.005, 8, 0.25, { ...T, ...AE, macro: 'Release' }),
  P('fA', 'Attack', 0.001, 8, 0.005, { ...T, ...FE }),
  P('fD', 'Decay', 0.005, 8, 0.4, { ...T, ...FE }),
  P('fS', 'Sustain', 0, 1, 0.3, { unit: '%', ...FE }),
  P('fR', 'Release', 0.005, 8, 0.3, { ...T, ...FE }),
  P('lforate', 'Rate', 0.05, 30, 4, { curve: 'exp', unit: 'Hz', ...LF }),
  E('lfowave', 'Shape', ['Sine', 'Triangle', 'Saw', 'Square', 'Random'], 0, LF),
  P('lfopitch', 'To pitch', 0, 12, 0, { unit: 'st', ...LF, macro: 'Vibrato' }),
  P('lfofilter', 'To filter', -1, 1, 0, LF),
  P('lfopw', 'To width', 0, 0.45, 0, LF),
  P('lfoamp', 'To volume', 0, 1, 0, { unit: '%', ...LF }),
  P('lfodelay', 'Fade in', 0, 3, 0, { unit: 's', ...LF }),
  E('mode', 'Mode', ['Poly', 'Mono', 'Legato'], 0, VC),
  P('voices', 'Polyphony', 1, 16, 8, { int: true, ...VC }),
  P('glide', 'Glide', 0, 2, 0, { unit: 's', ...VC, macro: 'Glide' }),
  P('penv', 'Pitch env', -24, 24, 0, { unit: 'st', ...VC }),
  P('vel', 'Velocity', 0, 1, 0.6, { unit: '%', ...VC }),
  E('chorus', 'Chorus', ['Off', 'I', 'II', 'I+II'], 0, { ...VC, macro: 'Chorus' }),
  P('vol', 'Volume', 0, 1, 0.7, { unit: '%', ...VC, macro: 'Volume' }),
]

const CTRL = 32
const MAXU = 7
const MAXV = 16
const K2 = 1.414

// Per-voice numbers live in a Float64Array (see the note in dsp.ts on why).
const FREQ = 0, TARGET = 1, SUBINC = 2, G = 3, DG = 4, AMP = 5, DAMP = 6, VELG = 7, PWM = 8, VEL = 9
// Synth-wide numbers.
const LFO_PH = 0, LFO_VAL = 1, LFO_RAND = 2, LAST_FREQ = 3, CH1 = 4, CH2 = 5

class Voice {
  note = 60
  active = false
  held = false
  age = 0
  sinceOn = 0
  /** [freq, target freq, sub increment, filter g, g step, gain, gain step, velocity gain, pulse-width mod, velocity] */
  s = new Float64Array(10)
  p1 = new Float64Array(MAXU)
  p2 = new Float64Array(MAXU)
  i1 = new Float64Array(MAXU)
  i2 = new Float64Array(MAXU)
  ps = new Float64Array(1)
  aenv = new ADSR()
  fenv = new ADSR()
  /** filter state: two stages per channel */
  f = new Float64Array(8)
}

// Scratch buffers for one voice, and number arguments for the helpers below
// (fractional values are handed over in this array, not as parameters).
const sL = new Float64Array(CTRL)
const sR = new Float64Array(CTRL)
const A = new Float64Array(8)
const INC = 0, PW = 1, GL = 2, GR = 3, RES = 4, G0 = 5, G1 = 6

/** Add n samples of a band-limited oscillator to the scratch buffers. wave: 0 saw, 1 pulse, 2 triangle, 3 sine. */
function oscAdd(wave: number, phs: Float64Array, u: number, n: number, stereo: boolean) {
  const inc = A[INC]
  const pw = A[PW]
  const gL = A[GL]
  const gR = A[GR]
  let ph = phs[u]
  if (wave === 0) {
    for (let i = 0; i < n; i++) {
      ph += inc
      if (ph >= 1) ph -= 1
      let o = 2 * ph - 1
      if (ph < inc) {
        const t = ph / inc
        o -= t + t - t * t - 1
      } else if (ph > 1 - inc) {
        const t = (ph - 1) / inc
        o -= t * t + t + t + 1
      }
      sL[i] += o * gL
      if (stereo) sR[i] += o * gR
    }
  } else if (wave === 1) {
    for (let i = 0; i < n; i++) {
      ph += inc
      if (ph >= 1) ph -= 1
      let o = ph < pw ? 1 : -1
      if (ph < inc) {
        const t = ph / inc
        o += t + t - t * t - 1
      } else if (ph > 1 - inc) {
        const t = (ph - 1) / inc
        o += t * t + t + t + 1
      }
      let q = ph + 1 - pw
      if (q >= 1) q -= 1
      if (q < inc) {
        const t = q / inc
        o -= t + t - t * t - 1
      } else if (q > 1 - inc) {
        const t = (q - 1) / inc
        o -= t * t + t + t + 1
      }
      sL[i] += o * gL
      if (stereo) sR[i] += o * gR
    }
  } else if (wave === 2) {
    for (let i = 0; i < n; i++) {
      ph += inc
      if (ph >= 1) ph -= 1
      const o = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph
      sL[i] += o * gL
      if (stereo) sR[i] += o * gR
    }
  } else {
    for (let i = 0; i < n; i++) {
      ph += inc
      if (ph >= 1) ph -= 1
      const o = Math.sin(TAU * ph)
      sL[i] += o * gL
      if (stereo) sR[i] += o * gR
    }
  }
  phs[u] = ph
}

/**
 * Run a zero-delay state-variable filter over a buffer in place. The cutoff
 * coefficient moves linearly from A[G0] to A[G1] across the run, with the
 * derived coefficients interpolated so the loop has no divisions.
 * type: 0 low-pass, 2 band-pass, 3 high-pass.
 */
function svfRun(buf: Float64Array, f: Float64Array, o: number, n: number, type: number) {
  const k = A[RES]
  const g0 = A[G0]
  const g1 = A[G1]
  let a1 = 1 / (1 + g0 * (g0 + k))
  let a2 = g0 * a1
  let a3 = g0 * a2
  const e1 = 1 / (1 + g1 * (g1 + k))
  const inv = 1 / n
  const d1 = (e1 - a1) * inv
  const d2 = (g1 * e1 - a2) * inv
  const d3 = (g1 * g1 * e1 - a3) * inv
  let ic1 = f[o]
  let ic2 = f[o + 1]
  for (let i = 0; i < n; i++) {
    const x = buf[i]
    const v3 = x - ic2
    const v1 = a1 * ic1 + a2 * v3
    const v2 = ic2 + a2 * ic1 + a3 * v3
    ic1 = 2 * v1 - ic1
    ic2 = 2 * v2 - ic2
    buf[i] = type === 0 ? v2 : type === 2 ? v1 : x - k * v1 - v2
    a1 += d1
    a2 += d2
    a3 += d3
  }
  f[o] = ic1 < 1e-20 && ic1 > -1e-20 ? 0 : ic1
  f[o + 1] = ic2 < 1e-20 && ic2 > -1e-20 ? 0 : ic2
}

// Parameters and derived values the audio path reads, copied into one
// Float64Array by update(). (Reading them from typed arrays keeps every access
// in the hot code monomorphic and allocation-free, whatever the preset.)
const Q_L1 = 0, Q_L2 = 1, Q_PW1 = 2, Q_PW2 = 3, Q_SUB = 4, Q_NOISE = 5, Q_DRIVE = 6, Q_DPOST = 7, Q_RESK = 8
const Q_LFODELAY = 9, Q_LFOPITCH = 10, Q_PENV = 11, Q_LFOPW = 12, Q_FENV = 13, Q_LFOFILT = 14, Q_FKEY = 15, Q_FVEL = 16
const Q_LFOAMP = 17, Q_VOL = 18, Q_LFOINC = 19, Q_R1 = 20, Q_R2 = 21, Q_GLIDE = 22, Q_CUT = 23, Q_VELAMT = 24

class PolySynth extends Base implements PluginDSP {
  private sr: number
  private v: Voice[] = []
  private ns = new Int32Array([0x51a3c7])
  private rnd = new Noise(0x9e3779b)
  private ctrl = 0
  /** [lfo phase, lfo value, lfo random, last note frequency, chorus phase 1, chorus phase 2] */
  private m = new Float64Array(6)
  private q = new Float64Array(32)
  private ages = 0
  private stack: number[] = []
  private det = new Float64Array(MAXU).fill(1)
  private gl = new Float64Array(MAXU).fill(1)
  private gr = new Float64Array(MAXU).fill(1)
  private cd: Delay
  private gTable: Float64Array
  // integer settings derived in update()
  private U = 1
  private w1 = 0
  private w2 = 0
  private subWave = 1
  private ftype = 1
  private lfoWave = 0
  private chorus = 0
  private mode = 0
  private maxVoices = 8
  private stereo = false
  private glideOn = false

  constructor(sr: number) {
    super(params)
    this.sr = sr
    this.gTable = makeGTable(sr)
    for (let i = 0; i < MAXV; i++) this.v.push(new Voice())
    this.cd = new Delay(sr * 0.02)
    this.m[CH2] = 0.3
  }

  private update() {
    const p = this.p
    const q = this.q
    const sr = this.sr
    this.dirty = false
    const U = (this.U = Math.round(p.univ))
    for (let u = 0; u < U; u++) {
      const x = U === 1 ? 0 : (u / (U - 1)) * 2 - 1
      this.det[u] = Math.pow(2, (x * p.unidet) / 1200)
      const pan = ((x * p.unispread + 1) * Math.PI) / 4
      const norm = Math.SQRT2 / Math.sqrt(U)
      this.gl[u] = Math.cos(pan) * norm
      this.gr[u] = Math.sin(pan) * norm
    }
    this.w1 = Math.round(p.o1wave)
    this.w2 = Math.round(p.o2wave)
    this.subWave = Math.round(p.subwave) === 0 ? 1 : 3
    this.ftype = Math.round(p.ftype)
    this.lfoWave = Math.round(p.lfowave)
    this.chorus = Math.round(p.chorus)
    this.mode = Math.round(p.mode)
    this.maxVoices = Math.round(p.voices)
    this.stereo = U > 1 && p.unispread > 0
    this.glideOn = p.glide > 0.001
    q[Q_L1] = p.o1lvl
    q[Q_L2] = p.o2lvl
    q[Q_PW1] = p.o1pw
    q[Q_PW2] = p.o2pw
    q[Q_SUB] = p.sublvl
    q[Q_NOISE] = p.noiselvl / 2147483648
    q[Q_DRIVE] = p.drive > 0 ? 1 + p.drive * 6 : 0
    q[Q_DPOST] = 1 / Math.sqrt(1 + p.drive * 6)
    q[Q_RESK] = 2 - 1.94 * p.res
    q[Q_LFODELAY] = p.lfodelay * sr
    q[Q_LFOPITCH] = p.lfopitch / 12
    q[Q_PENV] = p.penv / 12
    q[Q_LFOPW] = p.lfopw
    q[Q_FENV] = p.fenv * 9
    q[Q_LFOFILT] = p.lfofilter * 4
    q[Q_FKEY] = p.fkey / 12
    q[Q_FVEL] = p.fvel * 4
    q[Q_LFOAMP] = p.lfoamp
    q[Q_VOL] = p.vol * p.vol * 0.42
    q[Q_LFOINC] = (p.lforate * CTRL) / sr
    q[Q_R1] = Math.pow(2, p.o1oct + (p.o1semi + p.o1fine / 100) / 12) / sr
    q[Q_R2] = Math.pow(2, p.o2oct + (p.o2semi + p.o2fine / 100) / 12) / sr
    q[Q_GLIDE] = this.glideOn ? 1 - Math.exp(-CTRL / (p.glide * sr * 0.3)) : 1
    q[Q_CUT] = Math.log2(p.cutoff / 16)
    q[Q_VELAMT] = p.vel
    for (const v of this.v) {
      v.aenv.set(p.aA, p.aD, p.aS, p.aR, sr, CTRL)
      v.fenv.set(p.fA, p.fD, p.fS, p.fR, sr, CTRL)
    }
  }

  noteOn(note: number, vel: number) {
    if (this.dirty) this.update()
    if (this.mode !== 0) {
      const i = this.stack.indexOf(note)
      if (i >= 0) this.stack.splice(i, 1)
      this.stack.push(note)
      const v = this.v[0]
      this.start(v, note, vel, !(this.mode === 2 && v.active && v.held))
      return
    }
    let pick: Voice | null = null
    let oldest: Voice | null = null
    let oldestRel: Voice | null = null
    for (let i = 0; i < this.maxVoices; i++) {
      const v = this.v[i]
      if (!v.active) {
        pick = v
        break
      }
      if (!oldest || v.age < oldest.age) oldest = v
      if (!v.held && (!oldestRel || v.age < oldestRel.age)) oldestRel = v
    }
    this.start(pick ?? oldestRel ?? oldest!, note, vel, true)
  }

  private start(v: Voice, note: number, vel: number, retrig: boolean) {
    const s = v.s
    const m = this.m
    const amt = this.q[Q_VELAMT]
    v.note = note
    s[TARGET] = mtof(note)
    if (!this.glideOn || m[LAST_FREQ] === 0) s[FREQ] = s[TARGET]
    else if (!v.active || this.mode === 0) s[FREQ] = m[LAST_FREQ]
    m[LAST_FREQ] = s[TARGET]
    s[VEL] = vel / 127
    s[VELG] = 1 - amt + amt * s[VEL] * s[VEL]
    v.held = true
    v.age = ++this.ages
    const fresh = !v.active
    if (retrig) {
      if (fresh) {
        for (let u = 0; u < MAXU; u++) {
          v.p1[u] = this.U > 1 ? Math.abs(this.rnd.next()) : 0
          v.p2[u] = this.U > 1 ? Math.abs(this.rnd.next()) : 0.25
        }
        v.ps[0] = 0
        v.f.fill(0)
        v.aenv.st[ENV_V] = 0
        v.fenv.st[ENV_V] = 0
        s[AMP] = 0
      }
      v.aenv.gate(true)
      v.fenv.gate(true)
      v.sinceOn = 0
    }
    v.active = true
    this.ctrlVoice(v, fresh && retrig)
  }

  noteOff(note: number) {
    if (this.dirty) this.update()
    if (this.mode !== 0) {
      const i = this.stack.indexOf(note)
      if (i >= 0) this.stack.splice(i, 1)
      const v = this.v[0]
      if (v.note !== note || !v.held) return
      if (this.stack.length) this.start(v, this.stack[this.stack.length - 1], Math.round(v.s[VEL] * 127), false)
      else {
        v.held = false
        v.aenv.gate(false)
        v.fenv.gate(false)
      }
      return
    }
    for (const v of this.v) {
      if (v.active && v.held && v.note === note) {
        v.held = false
        v.aenv.gate(false)
        v.fenv.gate(false)
      }
    }
  }

  /** A finger slides along the string: the note's pitch follows it (through the glide, when there is one). */
  touch(note: number, bend: number) {
    for (const v of this.v) if (v.active && v.held && v.note === note) v.s[TARGET] = mtof(note + bend)
  }

  allOff() {
    this.stack.length = 0
    for (const v of this.v) {
      v.active = false
      v.held = false
      v.s[AMP] = 0
      v.aenv.kill()
      v.fenv.kill()
    }
  }

  private control() {
    const m = this.m
    let ph = m[LFO_PH] + this.q[Q_LFOINC]
    if (ph >= 1) {
      ph -= 1
      // new random step for the sample-and-hold shape
      let ns = this.ns[0]
      ns ^= ns << 13
      ns ^= ns >>> 17
      ns ^= ns << 5
      this.ns[0] = ns
      m[LFO_RAND] = ns / 2147483648
    }
    m[LFO_PH] = ph
    const w = this.lfoWave
    m[LFO_VAL] = w === 0 ? Math.sin(TAU * ph) : w === 1 ? (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph) : w === 2 ? 1 - 2 * ph : w === 3 ? (ph < 0.5 ? 1 : -1) : m[LFO_RAND]
    for (let i = 0; i < MAXV; i++) {
      const v = this.v[i]
      if (v.active) this.ctrlVoice(v, false)
    }
  }

  /** Control-rate update of one voice: envelopes, pitch, filter target, gain ramp. */
  private ctrlVoice(v: Voice, jump: boolean) {
    const q = this.q
    const s = v.s
    if (v.aenv.stage === 0 && s[AMP] < 1e-5) {
      v.active = false
      return
    }
    if (s[FREQ] !== s[TARGET]) {
      s[FREQ] += (s[TARGET] - s[FREQ]) * q[Q_GLIDE]
      const d = s[FREQ] - s[TARGET]
      if (d < 0.02 && d > -0.02) s[FREQ] = s[TARGET]
    }
    let fade = 1
    if (q[Q_LFODELAY] > 0) {
      fade = v.sinceOn / q[Q_LFODELAY]
      if (fade > 1) fade = 1
    }
    v.sinceOn += CTRL
    const lfo = this.m[LFO_VAL] * fade
    const fe = v.fenv.st[ENV_V]
    v.fenv.tickBlock()
    // pitch: 2^(octaves) from the tables
    const pm = lfo * q[Q_LFOPITCH] + fe * q[Q_PENV]
    let f = s[FREQ]
    if (pm !== 0) {
      const t = (pm + 32) * 256
      const ti = t | 0
      const lo = EXP2_FRAC[ti & 255]
      f *= (lo + (EXP2_FRAC[(ti & 255) + 1] - lo) * (t - ti)) * EXP2_INT[ti >> 8]
    }
    const r1 = f * q[Q_R1]
    const r2 = f * q[Q_R2]
    const det = this.det
    const i1 = v.i1
    const i2 = v.i2
    for (let u = 0; u < this.U; u++) {
      const a = r1 * det[u]
      const b = r2 * det[u]
      i1[u] = a < 0.45 ? a : 0.45
      i2[u] = b < 0.45 ? b : 0.45
    }
    s[SUBINC] = (f * 0.5) / this.sr
    s[PWM] = lfo * q[Q_LFOPW]
    // filter: cutoff in octaves, pre-warped through the table
    let oct = q[Q_CUT] + q[Q_FENV] * fe + lfo * q[Q_LFOFILT] + q[Q_FKEY] * (v.note - 60) + q[Q_FVEL] * (s[VEL] - 0.6)
    oct = oct < 0.33 ? 0.33 : oct > G_OCTAVES - 0.01 ? G_OCTAVES - 0.01 : oct
    const gi = oct * G_STEPS
    const gk = gi | 0
    const gt = this.gTable
    const gT = gt[gk] + (gt[gk + 1] - gt[gk]) * (gi - gk)
    if (jump) s[G] = gT
    s[DG] = (gT - s[G]) / CTRL
    // gain ramps linearly to where the envelope will be one block from now
    v.aenv.tickBlock()
    const target = v.aenv.st[ENV_V] * s[VELG] * (1 - q[Q_LFOAMP] * (0.5 - 0.5 * lfo))
    s[DAMP] = (target - s[AMP]) / CTRL
  }

  private renderVoice(v: Voice, L: Float32Array, R: Float32Array, i0: number, i1: number) {
    const q = this.q
    const U = this.U
    const n = i1 - i0
    const s = v.s
    const stereo = this.stereo
    const l1 = q[Q_L1]
    const l2 = q[Q_L2]
    let pw1 = q[Q_PW1] + s[PWM]
    pw1 = pw1 < 0.05 ? 0.05 : pw1 > 0.95 ? 0.95 : pw1
    let pw2 = q[Q_PW2] + s[PWM]
    pw2 = pw2 < 0.05 ? 0.05 : pw2 > 0.95 ? 0.95 : pw2
    sL.fill(0, 0, n)
    if (stereo) sR.fill(0, 0, n)
    for (let u = 0; u < U; u++) {
      const gL = this.gl[u]
      const gR = this.gr[u]
      if (l1 > 0) {
        A[INC] = v.i1[u]
        A[PW] = pw1
        A[GL] = l1 * gL
        A[GR] = l1 * gR
        oscAdd(this.w1, v.p1, u, n, stereo)
      }
      if (l2 > 0) {
        A[INC] = v.i2[u]
        A[PW] = pw2
        A[GL] = l2 * gL
        A[GR] = l2 * gR
        oscAdd(this.w2, v.p2, u, n, stereo)
      }
    }
    if (q[Q_SUB] > 0) {
      A[INC] = s[SUBINC]
      A[PW] = 0.5
      A[GL] = A[GR] = q[Q_SUB]
      oscAdd(this.subWave, v.ps, 0, n, stereo)
    }
    if (q[Q_NOISE] > 0) {
      const nl = q[Q_NOISE]
      let ns = this.ns[0]
      for (let i = 0; i < n; i++) {
        ns ^= ns << 13
        ns ^= ns >>> 17
        ns ^= ns << 5
        const x = nl * ns
        sL[i] += x
        if (stereo) sR[i] += x
      }
      this.ns[0] = ns
    }
    if (q[Q_DRIVE] > 0) {
      const dg = q[Q_DRIVE]
      const dpost = q[Q_DPOST]
      for (let i = 0; i < n; i++) {
        let x = sL[i] * dg
        x = x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x)
        sL[i] = x * dpost
      }
      if (stereo) {
        for (let i = 0; i < n; i++) {
          let x = sR[i] * dg
          x = x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x)
          sR[i] = x * dpost
        }
      }
    }
    // filter: the cutoff glides from where it was to where the control step wants it
    const type = this.ftype
    A[RES] = q[Q_RESK]
    A[G0] = s[G]
    A[G1] = s[G] + s[DG] * n
    s[G] = A[G1]
    const f = v.f
    if (type === 1) {
      svfRun(sL, f, 0, n, 0)
      if (stereo) svfRun(sR, f, 4, n, 0)
      A[RES] = K2
      svfRun(sL, f, 2, n, 0)
      if (stereo) svfRun(sR, f, 6, n, 0)
    } else {
      svfRun(sL, f, 0, n, type)
      if (stereo) svfRun(sR, f, 4, n, type)
    }
    let amp = s[AMP]
    const dAmp = s[DAMP]
    if (stereo) {
      for (let i = 0; i < n; i++) {
        amp += dAmp
        L[i0 + i] += sL[i] * amp
        R[i0 + i] += sR[i] * amp
      }
    } else {
      for (let i = 0; i < n; i++) {
        amp += dAmp
        const x = sL[i] * amp
        L[i0 + i] += x
        R[i0 + i] += x
      }
    }
    s[AMP] = amp < 0 ? 0 : amp
  }

  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    let i = from
    while (i < to) {
      if (this.ctrl === 0) this.control()
      const left = CTRL - this.ctrl
      const n = left < to - i ? left : to - i
      for (let k = 0; k < MAXV; k++) {
        const v = this.v[k]
        if (v.active) this.renderVoice(v, L, R, i, i + n)
      }
      this.ctrl = (this.ctrl + n) % CTRL
      i += n
    }
    const ch = this.chorus
    const vg = this.q[Q_VOL]
    if (ch > 0) {
      // two-phase chorus on the mono sum, opposite modulation left and right
      const sr = this.sr
      const r1 = (ch === 2 ? 0.83 : 0.5) / sr
      const r2 = 0.83 / sr
      const base = 0.0035 * sr
      const depth = 0.0018 * sr
      const m = this.m
      const buf = this.cd.buf
      const mask = this.cd.mask
      let w = this.cd.w
      let c1 = m[CH1]
      let c2 = m[CH2]
      for (let j = from; j < to; j++) {
        buf[w] = (L[j] + R[j]) * 0.5
        w = (w + 1) & mask
        c1 += r1
        if (c1 >= 1) c1 -= 1
        let l = c1 < 0.5 ? 4 * c1 - 1 : 3 - 4 * c1
        if (ch === 3) {
          c2 += r2
          if (c2 >= 1) c2 -= 1
          l = l * 0.6 + (c2 < 0.5 ? 4 * c2 - 1 : 3 - 4 * c2) * 0.4
        }
        const pa = w + mask + 1 - (base + depth * l)
        const ia = pa | 0
        const fa = pa - ia
        const xa = buf[ia & mask]
        const wa = xa + (buf[(ia + 1) & mask] - xa) * fa
        const pb = w + mask + 1 - (base - depth * l)
        const ib = pb | 0
        const fb = pb - ib
        const xb = buf[ib & mask]
        const wb = xb + (buf[(ib + 1) & mask] - xb) * fb
        L[j] = (L[j] * 0.72 + wa * 0.6) * vg
        R[j] = (R[j] * 0.72 + wb * 0.6) * vg
      }
      this.cd.w = w
      m[CH1] = c1
      m[CH2] = c2
    } else {
      for (let j = from; j < to; j++) {
        L[j] *= vg
        R[j] *= vg
      }
    }
  }
}

const pr = (name: string, cat: string, o: Record<string, number>): Preset => ({ name, cat, params: o })
const MONO = 1
const LEG = 2

const presets: Preset[] = [
  pr('Init Saw', 'Basic', {}),
  // Bass
  pr('Sub Bass', 'Bass', { o1wave: 3, o1oct: -1, o1lvl: 0.9, sublvl: 0.35, subwave: 1, cutoff: 500, res: 0, fenv: 0, fkey: 0, aA: 0.003, aD: 0.2, aS: 0.9, aR: 0.12, mode: MONO, vol: 0.85 }),
  pr('Round Analog Bass', 'Bass', { o1oct: -1, o2wave: 1, o2oct: -1, o2lvl: 0.5, o2fine: 6, sublvl: 0.5, cutoff: 220, res: 0.2, fenv: 0.45, fD: 0.25, fS: 0.1, aD: 0.3, aS: 0.7, aR: 0.12, mode: MONO, glide: 0.03, vol: 0.78 }),
  pr('Acid Squelch Bass', 'Bass', { o1oct: -1, cutoff: 180, res: 0.78, fenv: 0.6, fA: 0.001, fD: 0.18, fS: 0, aD: 0.2, aS: 0.6, aR: 0.08, mode: LEG, glide: 0.06, drive: 0.45, fvel: 0.6, vol: 0.7 }),
  pr('Rubber Bass', 'Bass', { o1wave: 1, o1pw: 0.35, o1oct: -1, sublvl: 0.3, cutoff: 300, res: 0.35, fenv: 0.5, fD: 0.12, fS: 0.05, aA: 0.002, aD: 0.25, aS: 0.3, aR: 0.1, mode: MONO, vol: 0.78 }),
  pr('Detuned Growl Bass', 'Bass', { o1oct: -1, o1fine: -18, o2oct: -1, o2fine: 18, o2lvl: 0.8, univ: 2, unidet: 12, cutoff: 500, res: 0.1, fenv: 0.1, aS: 1, aR: 0.15, mode: MONO, lforate: 0.3, lfofilter: 0.15, vol: 0.66 }),
  pr('Pluck Bass', 'Bass', { o1oct: -1, o2oct: -1, o2fine: 8, o2lvl: 0.6, cutoff: 250, res: 0.25, fenv: 0.65, fD: 0.09, fS: 0, aD: 0.35, aS: 0, aR: 0.1, vol: 0.82 }),
  pr('Synthwave Bass', 'Bass', { o1oct: -1, o2oct: -1, o2lvl: 0.7, o2fine: -9, sublvl: 0.35, cutoff: 900, res: 0.15, fenv: 0.35, fD: 0.2, fS: 0.2, aD: 0.3, aS: 0.6, aR: 0.1, chorus: 1, vol: 0.72 }),
  pr('Fat Mono Bass', 'Bass', { o1wave: 1, o1oct: -1, o2oct: -1, o2fine: 7, o2lvl: 0.8, sublvl: 0.6, cutoff: 450, fenv: 0.3, fD: 0.3, fS: 0.3, drive: 0.3, mode: MONO, glide: 0.02, vol: 0.7 }),
  pr('Wobble Bass', 'Bass', { o1oct: -1, o2wave: 1, o2oct: -1, o2lvl: 0.7, cutoff: 300, res: 0.45, fenv: 0, lforate: 3, lfofilter: 0.55, mode: MONO, drive: 0.3, vol: 0.7 }),
  // Lead
  pr('Classic Saw Lead', 'Lead', { o2fine: 9, o2lvl: 0.7, cutoff: 3500, res: 0.2, fenv: 0.3, fD: 0.3, fS: 0.5, aA: 0.004, aS: 0.9, aR: 0.2, mode: LEG, glide: 0.05, lforate: 5.5, lfopitch: 0.15, lfodelay: 0.4 }),
  pr('Square Lead', 'Lead', { o1wave: 1, o2wave: 1, o2oct: 1, o2lvl: 0.3, cutoff: 2500, res: 0.25, fenv: 0.2, mode: MONO, glide: 0.03, lforate: 5.5, lfopitch: 0.12, lfodelay: 0.3 }),
  pr('Glide Solo Lead', 'Lead', { o2wave: 1, o2semi: 7, o2lvl: 0.35, cutoff: 1800, res: 0.35, fenv: 0.45, fD: 0.5, fS: 0.4, mode: LEG, glide: 0.15, lforate: 5.5, lfopitch: 0.2, lfodelay: 0.5, chorus: 1 }),
  pr('Wide Stack Lead', 'Lead', { o2oct: 1, o2lvl: 0.4, univ: 7, unidet: 22, unispread: 0.9, cutoff: 6000, res: 0.1, fenv: 0.2, aA: 0.005, aR: 0.3, vol: 0.62 }),
  pr('Soft Sine Lead', 'Lead', { o1wave: 3, o2wave: 2, o2oct: 1, o2lvl: 0.2, cutoff: 6000, aA: 0.02, aR: 0.3, lforate: 5, lfopitch: 0.1, lfodelay: 0.3, mode: MONO, glide: 0.04 }),
  pr('Whistle Lead', 'Lead', { o1wave: 3, noiselvl: 0.06, ftype: 2, cutoff: 1000, fkey: 1, res: 0.6, fenv: 0, aA: 0.05, aR: 0.2, lforate: 5.5, lfopitch: 0.25, lfodelay: 0.25, mode: MONO, glide: 0.06, vol: 0.85 }),
  pr('Hollow Pulse Lead', 'Lead', { o1wave: 1, o1pw: 0.3, lfopw: 0.25, lforate: 1.2, lfowave: 1, cutoff: 3000, res: 0.2, fenv: 0.25, mode: MONO, chorus: 1 }),
  pr('Bright Stack Lead', 'Lead', { o2oct: 1, o2fine: 5, o2lvl: 0.6, univ: 3, unidet: 14, cutoff: 9000, res: 0.2, drive: 0.25, aR: 0.25, vol: 0.62 }),
  // Pad
  pr('Warm Analog Pad', 'Pad', { o1fine: -8, o2fine: 12, o2lvl: 0.8, cutoff: 1200, res: 0.1, fenv: 0.25, fA: 1.2, fD: 2, fS: 0.6, fR: 1.5, aA: 0.6, aD: 1, aS: 0.9, aR: 1.4, chorus: 1, vol: 0.62, lforate: 0.25, lfofilter: 0.08 }),
  pr('Slow Sweep Pad', 'Pad', { o2wave: 1, o2pw: 0.4, o2lvl: 0.6, o2fine: 7, cutoff: 300, res: 0.35, fenv: 0.7, fA: 3.5, fD: 4, fS: 0.5, fR: 2.5, aA: 1.2, aS: 1, aR: 2.2, chorus: 2, univ: 2, unidet: 10, vol: 0.6 }),
  pr('Glass Pad', 'Pad', { o1wave: 2, o1oct: 1, o1lvl: 0.7, o2wave: 3, o2oct: 2, o2lvl: 0.35, noiselvl: 0.03, cutoff: 7000, aA: 0.25, aD: 2, aS: 0.6, aR: 2, chorus: 3, lforate: 0.4, lfopitch: 0.04 }),
  pr('Dark Drone Pad', 'Pad', { o1oct: -1, o2oct: -1, o2fine: 14, o2lvl: 0.9, sublvl: 0.4, cutoff: 260, res: 0.3, fenv: 0.15, fA: 4, lforate: 0.08, lfofilter: 0.3, aA: 2, aR: 3, chorus: 2, vol: 0.62 }),
  pr('Pulse Width Pad', 'Pad', { o1wave: 1, o2wave: 1, o2pw: 0.4, o2fine: 8, o2lvl: 0.8, lfopw: 0.35, lforate: 0.7, lfowave: 1, cutoff: 2800, aA: 0.35, aR: 0.9, chorus: 3, vol: 0.6 }),
  pr('Dream Chorus Pad', 'Pad', { o2wave: 2, o2oct: 1, o2lvl: 0.5, univ: 3, unidet: 16, cutoff: 2000, res: 0.2, fenv: 0.3, fA: 1.5, fD: 3, fS: 0.5, aA: 0.8, aR: 2.5, chorus: 3, vol: 0.55 }),
  pr('Airy Noise Pad', 'Pad', { o1wave: 2, o1lvl: 0.5, noiselvl: 0.35, ftype: 2, cutoff: 1800, res: 0.5, fkey: 0.8, fenv: 0, aA: 1, aR: 2, lforate: 0.15, lfofilter: 0.25, chorus: 2 }),
  // Keys
  pr('Soft Analog Keys', 'Keys', { o1wave: 2, o2lvl: 0.3, o2fine: 5, cutoff: 1500, fenv: 0.4, fD: 0.5, fS: 0.2, aA: 0.003, aD: 1.2, aS: 0.25, aR: 0.35, fvel: 0.5, chorus: 1 }),
  pr('Pluck Keys', 'Keys', { o2wave: 1, o2oct: 1, o2lvl: 0.3, cutoff: 700, res: 0.2, fenv: 0.6, fD: 0.16, fS: 0, aD: 0.5, aS: 0, aR: 0.3, fvel: 0.5 }),
  pr('Funky Pulse Keys', 'Keys', { o1wave: 1, o1pw: 0.2, o2wave: 1, o2pw: 0.3, o2lvl: 0.4, o2oct: 1, cutoff: 2500, res: 0.4, fenv: 0.5, fD: 0.1, fS: 0.1, aD: 0.4, aS: 0.15, aR: 0.08, drive: 0.2 }),
  pr('Bell Keys', 'Keys', { o1wave: 3, o1oct: 1, o1lvl: 0.7, o2wave: 3, o2oct: 2, o2semi: 4, o2lvl: 0.35, cutoff: 9000, fenv: 0, aA: 0.001, aD: 1.8, aS: 0, aR: 1.5, chorus: 1 }),
  pr('Chorused Electric Keys', 'Keys', { o1wave: 2, o2wave: 3, o2oct: 1, o2lvl: 0.35, sublvl: 0.15, subwave: 1, cutoff: 2400, fenv: 0.35, fD: 0.4, fS: 0.1, aA: 0.002, aD: 1.6, aS: 0.2, aR: 0.4, lforate: 4.5, lfoamp: 0.25, chorus: 2, fvel: 0.6 }),
  pr('Brass Stab Keys', 'Keys', { o2fine: 10, o2lvl: 0.8, cutoff: 600, res: 0.15, fenv: 0.6, fA: 0.03, fD: 0.25, fS: 0.35, aA: 0.01, aD: 0.4, aS: 0.7, aR: 0.15, univ: 2, unidet: 8 }),
  // Strings
  pr('Analog Strings', 'Strings', { o2oct: 1, o2fine: 7, o2lvl: 0.5, univ: 3, unidet: 14, cutoff: 3200, res: 0.05, fenv: 0.1, aA: 0.28, aD: 0.5, aS: 0.9, aR: 0.6, chorus: 3, lforate: 5.2, lfopitch: 0.06, lfodelay: 0.5, vol: 0.56 }),
  pr('Ensemble Strings', 'Strings', { o2wave: 1, o2pw: 0.45, o2oct: 1, o2lvl: 0.35, cutoff: 4200, fenv: 0.1, aA: 0.18, aR: 0.5, chorus: 3, lforate: 0.6, lfopw: 0.2 }),
  pr('Slow Strings', 'Strings', { o2oct: 1, o2fine: 7, o2lvl: 0.5, univ: 3, unidet: 14, cutoff: 2200, fenv: 0.25, fA: 1.5, fD: 2, fS: 0.7, aA: 1.1, aS: 0.9, aR: 1.6, chorus: 3, vol: 0.56 }),
  pr('Octave Strings', 'Strings', { o2oct: 1, o2lvl: 0.8, sublvl: 0.2, univ: 2, unidet: 10, cutoff: 3800, fenv: 0.1, aA: 0.22, aR: 0.7, chorus: 2, vol: 0.58 }),
  // Brass
  pr('Synth Brass', 'Brass', { o2fine: 8, o2lvl: 0.8, cutoff: 380, res: 0.1, fenv: 0.7, fA: 0.06, fD: 0.5, fS: 0.45, aA: 0.03, aS: 0.9, aR: 0.2, fvel: 0.5, lforate: 5, lfopitch: 0.08, lfodelay: 0.4 }),
  pr('Soft Horns', 'Brass', { o2wave: 2, o2lvl: 0.6, cutoff: 500, fenv: 0.45, fA: 0.12, fD: 0.8, fS: 0.5, aA: 0.08, aR: 0.3, chorus: 1 }),
  // FX
  pr('Sweep Riser', 'FX', { noiselvl: 0.5, univ: 5, unidet: 30, ftype: 2, cutoff: 200, res: 0.5, fenv: 1, fA: 6, fD: 1, fS: 1, aA: 3, aS: 1, aR: 1, penv: 12, vol: 0.6 }),
  pr('Arcade Zap', 'FX', { o1wave: 1, cutoff: 8000, fenv: 0, penv: 24, fA: 0.001, fD: 0.12, fS: 0, aD: 0.15, aS: 0, aR: 0.05 }),
  pr('Wind Noise', 'FX', { o1lvl: 0, noiselvl: 0.9, ftype: 2, cutoff: 800, res: 0.65, fenv: 0, fkey: 1, lforate: 0.12, lfofilter: 0.5, aA: 1.5, aR: 2 }),
  pr('Random Bleeps', 'FX', { o1wave: 1, cutoff: 900, res: 0.6, fenv: 0, lfowave: 4, lforate: 7, lfofilter: 0.6, aS: 1 }),
]

export const polysynth: PluginDef = {
  id: 'polysynth',
  name: 'Analog Polysynth',
  kind: 'inst',
  cat: 'Synth',
  desc: 'Two oscillators, sub and noise through a resonant filter. Basses, leads, pads, keys, strings.',
  params,
  presets,
  create: (sr) => new PolySynth(sr),
}
