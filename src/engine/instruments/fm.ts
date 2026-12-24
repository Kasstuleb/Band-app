/** Six-operator FM synth in the style of the digital keyboards of the 1980s. */
import { ADSR, ENV_V, EXP2_FRAC, EXP2_INT, SINE, SINE_SIZE } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const NOP = 6
const CTRL = 32
const MAXV = 12

/** Routing: which operators modulate each operator, and which ones are heard. Operator 6 can feed back into itself. */
const ALGOS: { name: string; mods: number[][]; car: number[] }[] = [
  { name: '2>1 and 6>5>4>3', mods: [[1], [], [3], [4], [5], []], car: [0, 2] },
  { name: 'Three pairs', mods: [[1], [], [3], [], [5], []], car: [0, 2, 4] },
  { name: 'Two stacks of three', mods: [[1], [2], [], [4], [5], []], car: [0, 3] },
  { name: 'Three branches into 1', mods: [[1, 2, 4], [], [3], [], [5], []], car: [0] },
  { name: '3>2>1, 6>4 and 6>5', mods: [[1], [2], [], [5], [5], []], car: [0, 3, 4] },
  { name: '2>1, 6>3, 4 and 5', mods: [[1], [], [5], [5], [5], []], car: [0, 2, 3, 4] },
  { name: 'Five carriers, 6>5', mods: [[], [], [], [], [5], []], car: [0, 1, 2, 3, 4] },
  { name: 'Six carriers', mods: [[], [], [], [], [], []], car: [0, 1, 2, 3, 4, 5] },
]

const G = { group: 'Sound' }
const T = { curve: 'exp' as const, unit: 's' }
const params: ParamDef[] = [
  E('algo', 'Routing', ALGOS.map((a) => a.name), 1, G),
  P('fb', 'Feedback', 0, 1, 0.2, { unit: '%', ...G, macro: 'Edge' }),
  P('bright', 'Brightness', -1, 1, 0, { ...G, macro: 'Brightness' }),
  P('atk', 'Attack', 0.25, 16, 1, { curve: 'exp', ...G, macro: 'Attack' }),
  P('rel', 'Release', 0.25, 8, 1, { curve: 'exp', ...G, macro: 'Release' }),
  P('kscale', 'Key scaling', 0, 1, 0.3, { unit: '%', ...G }),
  P('lfo', 'LFO rate', 0.1, 12, 5, { curve: 'exp', unit: 'Hz', ...G }),
  P('vib', 'Vibrato', 0, 1, 0, { unit: 'st', ...G, macro: 'Vibrato' }),
  P('trem', 'Tremolo', 0, 1, 0, { unit: '%', ...G, macro: 'Tremolo' }),
  P('oct', 'Octave', -2, 2, 0, { int: true, ...G }),
  P('spread', 'Key spread', 0, 1, 0.3, { unit: '%', ...G }),
  P('vol', 'Volume', 0, 1, 0.7, { unit: '%', ...G, macro: 'Volume' }),
]
for (let k = 1; k <= NOP; k++) {
  const group = `Operator ${k}`
  params.push(
    P(`o${k}ratio`, 'Ratio', 0.25, 20, 1, { curve: 'exp', group }),
    P(`o${k}fine`, 'Fine', -30, 30, 0, { unit: 'ct', group }),
    P(`o${k}lvl`, 'Level', 0, 1, k === 1 ? 1 : 0, { unit: '%', group }),
    P(`o${k}a`, 'Attack', 0.001, 5, 0.002, { ...T, group }),
    P(`o${k}d`, 'Decay', 0.005, 10, 1, { ...T, group }),
    P(`o${k}s`, 'Sustain', 0, 1, 0.7, { unit: '%', group }),
    P(`o${k}r`, 'Release', 0.005, 8, 0.3, { ...T, group }),
    P(`o${k}vel`, 'Velocity', 0, 1, 0.3, { unit: '%', group }),
  )
}

// Voice numbers: [freq, velocity, pan L, pan R, fb1, fb2] then per operator: phase, increment, gain, amp, amp step
const V_FREQ = 0, V_VEL = 1, V_PL = 2, V_PR = 3, V_F1 = 4, V_F2 = 5, V_OPS = 6
const O_PH = 0, O_INC = 1, O_GAIN = 2, O_AMP = 3, O_DAMP = 4, O_N = 5

class Voice {
  note = 60
  active = false
  held = false
  age = 0
  s = new Float64Array(V_OPS + NOP * O_N)
  env: ADSR[] = []
  constructor() {
    for (let i = 0; i < NOP; i++) this.env.push(new ADSR())
  }
}

/** Operator outputs for the run being rendered: O[op * CTRL + i]. */
const O = new Float64Array(NOP * CTRL)

/**
 * Render one operator for n samples: a sine whose phase is pushed around by up
 * to three other operators (and, for operator 6, by its own recent output).
 */
function opRun(s: Float64Array, op: number, n: number, nm: number, m0: number, m1: number, m2: number, fb: number) {
  const b = V_OPS + op * O_N
  let ph = s[b + O_PH]
  const inc = s[b + O_INC]
  let amp = s[b + O_AMP]
  const dAmp = s[b + O_DAMP]
  const o = op * CTRL
  const a0 = m0 * CTRL
  const a1 = m1 * CTRL
  const a2 = m2 * CTRL
  let f1 = s[V_F1]
  let f2 = s[V_F2]
  for (let i = 0; i < n; i++) {
    ph += inc
    if (ph >= 1) ph -= 1
    let x = ph + 64
    if (nm > 0) x += O[a0 + i]
    if (nm > 1) x += O[a1 + i]
    if (nm > 2) x += O[a2 + i]
    if (fb > 0) x += (f1 + f2) * fb
    const t = x * SINE_SIZE
    const ti = t | 0
    const k = ti & (SINE_SIZE - 1)
    const sv = SINE[k] + (SINE[k + 1] - SINE[k]) * (t - ti)
    amp += dAmp
    const y = sv * amp
    O[o + i] = y
    if (fb > 0) {
      f2 = f1
      f1 = y
    }
  }
  s[b + O_PH] = ph
  s[b + O_AMP] = amp < 0 ? 0 : amp
  if (fb > 0) {
    s[V_F1] = f1
    s[V_F2] = f2
  }
}

class FM extends Base implements PluginDSP {
  private sr: number
  private v: Voice[] = []
  private ctrl = 0
  private ages = 0
  /** [lfo phase, lfo value, lfo inc, vibrato depth (octaves), tremolo, feedback, volume] */
  private m = new Float64Array(8)
  private algo = ALGOS[1]
  /** frequency ratio of each operator, including fine tuning */
  private ratio = new Float64Array(NOP).fill(1)
  /** per operator: level, velocity sensitivity, 1 if it is heard directly */
  private lvl = new Float64Array(NOP)
  private vel = new Float64Array(NOP)
  private car = new Uint8Array(NOP)
  /** [octave shift in semitones, key spread, brightness offset, key scaling per semitone] */
  private kv = new Float64Array(4)
  constructor(sr: number) {
    super(params)
    this.sr = sr
    for (let i = 0; i < MAXV; i++) this.v.push(new Voice())
  }
  private update() {
    const p = this.p
    const m = this.m
    this.dirty = false
    this.algo = ALGOS[Math.round(p.algo)] ?? ALGOS[0]
    m[2] = (p.lfo * CTRL) / this.sr
    m[3] = p.vib / 12
    m[4] = p.trem
    // feedback in cycles per unit of output; a carrier's output is 2.09 times smaller than a modulator's
    m[5] = p.fb * p.fb * 0.3 * (this.algo.car.includes(NOP - 1) ? 2.09 : 1)
    // routings with more carriers are turned down so that they are not louder
    m[6] = (p.vol * p.vol * 0.8) / Math.sqrt(this.algo.car.length)
    for (let k = 0; k < NOP; k++) {
      this.ratio[k] = p[`o${k + 1}ratio`] * Math.pow(2, p[`o${k + 1}fine`] / 1200)
      this.lvl[k] = p[`o${k + 1}lvl`]
      this.vel[k] = p[`o${k + 1}vel`]
      this.car[k] = this.algo.car.includes(k) ? 1 : 0
    }
    this.kv[0] = Math.round(p.oct) * 12
    this.kv[1] = p.spread
    this.kv[2] = p.bright * 0.25
    this.kv[3] = (p.kscale * 0.08) / 12
    for (const v of this.v) for (let k = 0; k < NOP; k++) v.env[k].set(p[`o${k + 1}a`] * p.atk, p[`o${k + 1}d`], p[`o${k + 1}s`], p[`o${k + 1}r`] * p.rel, this.sr, CTRL)
  }
  noteOn(note: number, vel: number) {
    if (this.dirty) this.update()
    let pick: Voice | null = null
    let oldest: Voice | null = null
    for (const v of this.v) {
      if (!v.active) {
        pick = v
        break
      }
      if (!oldest || (!v.held && oldest.held) || (v.held === oldest.held && v.age < oldest.age)) oldest = v
    }
    const v = pick ?? oldest!
    const s = v.s
    const fresh = !v.active
    v.note = note
    v.held = true
    v.active = true
    v.age = ++this.ages
    const velN = vel / 127
    const kv = this.kv
    const key = note + kv[0]
    // 440 * 2^((key - 69) / 12) from the tables
    const t = ((key - 69) / 12 + 32) * 256
    const ti = t | 0
    s[V_FREQ] = 440 * (EXP2_FRAC[ti & 255] + (EXP2_FRAC[(ti & 255) + 1] - EXP2_FRAC[ti & 255]) * (t - ti)) * EXP2_INT[ti >> 8]
    s[V_VEL] = velN
    let pan = ((note - 60) / 36) * kv[1]
    pan = pan < -1 ? -1 : pan > 1 ? 1 : pan
    // equal-power pan from the sine table: angle (pan + 1) / 8 of a turn
    s[V_PL] = SINE[(((pan + 1) / 8 + 0.25) * SINE_SIZE) | 0] * Math.SQRT2
    s[V_PR] = SINE[(((pan + 1) / 8) * SINE_SIZE) | 0] * Math.SQRT2
    const up = note > 60 ? note - 60 : 0
    for (let k = 0; k < NOP; k++) {
      const b = V_OPS + k * O_N
      const carrier = this.car[k] === 1
      let lvl = this.lvl[k]
      let g = 0
      if (lvl > 0.004) {
        lvl -= this.vel[k] * (1 - velN) * 0.35
        if (!carrier) lvl += kv[2] - kv[3] * up
        if (lvl > 1) lvl = 1
        if (lvl > 0.004) {
          // 0.75 dB per percent: 2^(-(1 - lvl) * 12.375)
          const e = (-(1 - lvl) * 12.375 + 32) * 256
          const ei = e | 0
          g = EXP2_FRAC[ei & 255] * EXP2_INT[ei >> 8]
        }
      }
      // modulators: gain is phase deviation in cycles (about 2 cycles at full level)
      s[b + O_GAIN] = g * (carrier ? 1 : 2.09)
      if (fresh) {
        s[b + O_PH] = 0
        s[b + O_AMP] = 0
        v.env[k].st[ENV_V] = 0
      }
      v.env[k].gate(true)
    }
    if (fresh) s[V_F1] = s[V_F2] = 0
    this.ctrlVoice(v)
  }
  noteOff(note: number) {
    for (const v of this.v) {
      if (v.active && v.held && v.note === note) {
        v.held = false
        for (const e of v.env) e.gate(false)
      }
    }
  }
  allOff() {
    for (const v of this.v) {
      v.active = false
      v.held = false
      for (const e of v.env) e.kill()
    }
  }
  private ctrlVoice(v: Voice) {
    const m = this.m
    const s = v.s
    // pitch with vibrato: 2^(octaves) from the tables
    let f = s[V_FREQ] / this.sr
    if (m[3] > 0) {
      const t = (m[1] * m[3] + 32) * 256
      const ti = t | 0
      const lo = EXP2_FRAC[ti & 255]
      f *= (lo + (EXP2_FRAC[(ti & 255) + 1] - lo) * (t - ti)) * EXP2_INT[ti >> 8]
    }
    const trem = 1 - m[4] * (0.5 - 0.5 * m[1])
    let alive = false
    for (let k = 0; k < NOP; k++) {
      const b = V_OPS + k * O_N
      const e = v.env[k]
      e.tickBlock()
      const inc = f * this.ratio[k]
      s[b + O_INC] = inc < 0.49 ? inc : 0.49
      const target = e.st[ENV_V] * s[b + O_GAIN] * trem
      s[b + O_DAMP] = (target - s[b + O_AMP]) / CTRL
      if (this.car[k] === 1 && s[b + O_GAIN] > 0 && (e.stage === 1 || e.st[ENV_V] > 1e-4 || s[b + O_AMP] > 1e-5)) alive = true
    }
    if (!alive) v.active = false
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    const m = this.m
    const algo = this.algo
    const vol = m[6]
    const fb = m[5]
    let i = from
    while (i < to) {
      if (this.ctrl === 0) {
        let ph = m[0] + m[2]
        if (ph >= 1) ph -= 1
        m[0] = ph
        const x = 2 * ph - 1
        m[1] = 4 * x * (1 - (x < 0 ? -x : x))
        for (let k = 0; k < MAXV; k++) if (this.v[k].active) this.ctrlVoice(this.v[k])
      }
      const left = CTRL - this.ctrl
      const n = left < to - i ? left : to - i
      for (let k = 0; k < MAXV; k++) {
        const v = this.v[k]
        if (!v.active) continue
        const s = v.s
        for (let op = NOP - 1; op >= 0; op--) {
          const md = algo.mods[op]
          opRun(s, op, n, md.length, md.length > 0 ? md[0] : 0, md.length > 1 ? md[1] : 0, md.length > 2 ? md[2] : 0, op === NOP - 1 ? fb : 0)
        }
        const gl = s[V_PL] * vol
        const gr = s[V_PR] * vol
        const car = algo.car
        for (let c = 0; c < car.length; c++) {
          const o = car[c] * CTRL
          for (let j = 0; j < n; j++) {
            const y = O[o + j]
            L[i + j] += y * gl
            R[i + j] += y * gr
          }
        }
      }
      this.ctrl = (this.ctrl + n) % CTRL
      i += n
    }
  }
}

/** Preset helper: op(k, ratio, level, decay, sustain, extra) */
const op = (k: number, ratio: number, lvl: number, d: number, s: number, x: { a?: number; r?: number; vel?: number; fine?: number } = {}): Record<string, number> => ({
  [`o${k}ratio`]: ratio,
  [`o${k}lvl`]: lvl,
  [`o${k}d`]: d,
  [`o${k}s`]: s,
  [`o${k}a`]: x.a ?? 0.002,
  [`o${k}r`]: x.r ?? 0.3,
  [`o${k}vel`]: x.vel ?? 0.3,
  [`o${k}fine`]: x.fine ?? 0,
})
const pr = (name: string, cat: string, base: Record<string, number>, ...ops: Record<string, number>[]): Preset => ({ name, cat, params: Object.assign({}, base, ...ops) })

const presets: Preset[] = [
  pr('80s Electric Piano', 'Keys', { algo: 1, fb: 0.61, kscale: 0.4 },
    op(1, 1, 1, 6, 0, { r: 0.3 }), op(2, 14, 0.6, 0.22, 0, { vel: 0.8, r: 0.2 }),
    op(3, 1, 1, 7, 0, { r: 0.35 }), op(4, 1, 0.86, 2.6, 0, { vel: 0.9 }),
    op(5, 1, 0.93, 7, 0, { fine: 3, r: 0.35 }), op(6, 1, 0.78, 3, 0, { vel: 0.6, fine: -3 })),
  pr('Bright Tine Piano', 'Keys', { algo: 1, fb: 0.87, bright: 0.3, kscale: 0.5 },
    op(1, 1, 1, 5, 0, { r: 0.25 }), op(2, 9, 0.66, 0.18, 0, { vel: 0.9 }),
    op(3, 1, 0.97, 5.5, 0), op(4, 2, 0.8, 1.6, 0, { vel: 0.8 }),
    op(5, 1, 0.9, 5.5, 0, { fine: 4 }), op(6, 1, 0.8, 2.2, 0, { vel: 0.7, fine: -4 })),
  pr('Soft Ballad Piano', 'Keys', { algo: 1, fb: 0.26, bright: -0.3, trem: 0.25, lfo: 4.6 },
    op(1, 1, 1, 7, 0, { r: 0.5 }), op(2, 14, 0.5, 0.3, 0, { vel: 0.9 }),
    op(3, 1, 1, 8, 0, { r: 0.5 }), op(4, 1, 0.78, 3, 0, { vel: 0.9 }),
    op(5, 1, 0.9, 8, 0, { fine: 5, r: 0.5 }), op(6, 1, 0.7, 3.5, 0, { fine: -5 })),
  pr('Crystal Bells', 'Bells', { algo: 1, fb: 0.17, kscale: 0.2, spread: 0.6 },
    op(1, 1, 1, 3.5, 0, { r: 2.5 }), op(2, 3.5, 0.8, 2.5, 0, { r: 2, vel: 0.5 }),
    op(3, 1, 0.92, 4, 0, { r: 3, fine: 6 }), op(4, 7, 0.72, 1.4, 0, { r: 1.2, vel: 0.6 }),
    op(5, 2, 0.8, 2.2, 0, { r: 2 }), op(6, 11, 0.64, 0.6, 0, { r: 0.6, vel: 0.7 })),
  pr('Tubular Bell', 'Bells', { algo: 1, fb: 0.09, kscale: 0.15 },
    op(1, 1, 1, 5, 0, { r: 3.5 }), op(2, 3.5, 0.84, 4, 0, { r: 3 }),
    op(3, 1, 0.9, 5, 0, { r: 3.5, fine: -7 }), op(4, 3.5, 0.82, 3.5, 0, { r: 3 }),
    op(5, 0.5, 0.75, 3, 0, { r: 2 }), op(6, 2, 0.7, 0.5, 0)),
  pr('Glockenspiel', 'Bells', { algo: 1, fb: 0, oct: 1, kscale: 0.1 },
    op(1, 1, 1, 1.4, 0, { r: 1.2 }), op(2, 5, 0.7, 0.5, 0, { vel: 0.6 }),
    op(3, 1, 0.8, 1.6, 0, { r: 1.2, fine: 4 }), op(4, 11, 0.6, 0.12, 0, { vel: 0.8 }),
    op(5, 4, 0.5, 0.6, 0, { r: 0.6 }), op(6, 1, 0, 1, 0)),
  pr('Marimba', 'Bells', { algo: 1, fb: 0, kscale: 0.3 },
    op(1, 1, 1, 0.55, 0, { r: 0.4 }), op(2, 4, 0.74, 0.07, 0, { vel: 0.7 }),
    op(3, 1, 0.9, 0.7, 0, { r: 0.5 }), op(4, 10, 0.58, 0.03, 0, { vel: 0.9 }),
    op(5, 0.5, 0.7, 0.4, 0, { r: 0.3 }), op(6, 1, 0, 1, 0)),
  pr('Rubber FM Bass', 'Bass', { algo: 2, fb: 0.52, oct: -1, kscale: 0.2 },
    op(1, 1, 1, 1.2, 0.35, { r: 0.12 }), op(2, 1, 0.86, 0.3, 0.2, { vel: 0.7, r: 0.1 }), op(3, 2, 0.72, 0.12, 0, { vel: 0.8 }),
    op(4, 0.5, 0.92, 1.5, 0.4, { r: 0.12 }), op(5, 1, 0.74, 0.5, 0.1, { vel: 0.5 }), op(6, 1, 0.6, 0.2, 0)),
  pr('Slap FM Bass', 'Bass', { algo: 2, fb: 0.95, oct: -1, bright: 0.2 },
    op(1, 1, 1, 0.8, 0.2, { r: 0.1 }), op(2, 1, 0.9, 0.18, 0.1, { vel: 0.9 }), op(3, 3, 0.8, 0.07, 0, { vel: 0.9 }),
    op(4, 1, 0.85, 0.6, 0.15, { r: 0.1, fine: 4 }), op(5, 2, 0.8, 0.1, 0, { vel: 0.8 }), op(6, 5, 0.66, 0.05, 0, { vel: 0.9 })),
  pr('Deep Sine Bass', 'Bass', { algo: 1, fb: 0, oct: -1 },
    op(1, 1, 1, 2, 0.8, { r: 0.15 }), op(2, 1, 0.62, 0.4, 0.3, { vel: 0.6 }),
    op(3, 0.5, 0.9, 2, 0.8, { r: 0.15 }), op(4, 1, 0, 1, 0), op(5, 1, 0, 1, 0), op(6, 1, 0, 1, 0)),
  pr('FM Brass Section', 'Brass', { algo: 2, fb: 0.87, bright: 0.1 },
    op(1, 1, 1, 1, 0.9, { a: 0.04, r: 0.2 }), op(2, 1, 0.84, 0.5, 0.7, { a: 0.06, vel: 0.7 }), op(3, 1, 0.7, 0.4, 0.5, { a: 0.08, vel: 0.6 }),
    op(4, 1, 0.95, 1, 0.9, { a: 0.05, r: 0.2, fine: 6 }), op(5, 1, 0.82, 0.5, 0.7, { a: 0.07, vel: 0.7 }), op(6, 2, 0.6, 0.3, 0.4, { a: 0.05 })),
  pr('Digital Clav', 'Keys', { algo: 0, fb: 1, bright: 0.2 },
    op(1, 1, 1, 3, 0, { r: 0.1 }), op(2, 3, 0.86, 0.8, 0, { vel: 0.8 }),
    op(3, 1, 0.9, 2.4, 0, { r: 0.1 }), op(4, 2, 0.8, 0.6, 0, { vel: 0.7 }), op(5, 4, 0.72, 0.12, 0, { vel: 0.8 }), op(6, 6, 0.64, 0.06, 0, { vel: 0.9 })),
  pr('Additive FM Organ', 'Organ', { algo: 7, fb: 0.35, vib: 0.08, lfo: 6.2, kscale: 0 },
    op(1, 0.5, 0.95, 1, 1, { r: 0.05, vel: 0 }), op(2, 1, 1, 1, 1, { r: 0.05, vel: 0 }), op(3, 2, 0.9, 1, 1, { r: 0.05, vel: 0 }),
    op(4, 3, 0.8, 1, 1, { r: 0.05, vel: 0 }), op(5, 4, 0.72, 1, 1, { r: 0.05, vel: 0 }), op(6, 6, 0.66, 0.4, 0.5, { r: 0.05, vel: 0 })),
  pr('Reed Harmonica', 'Lead', { algo: 1, fb: 1, vib: 0.2, lfo: 5.4 },
    op(1, 1, 1, 1, 0.9, { a: 0.03, r: 0.12 }), op(2, 1, 0.8, 1, 0.8, { a: 0.03, vel: 0.5 }),
    op(3, 2, 0.6, 1, 0.8, { a: 0.04, r: 0.12 }), op(4, 2, 0.7, 1, 0.7, { vel: 0.6 }),
    op(5, 1, 0, 1, 0), op(6, 3, 0.62, 1, 0.7, { a: 0.02 })),
  pr('Metallic Glass Pad', 'Pad', { algo: 2, fb: 0.35, atk: 1, rel: 2, spread: 0.7, vib: 0.05 },
    op(1, 1, 1, 3, 0.8, { a: 0.6, r: 1.5 }), op(2, 2, 0.7, 2, 0.6, { a: 0.9 }), op(3, 3.5, 0.62, 3, 0.4, { a: 1.2 }),
    op(4, 1, 0.95, 3, 0.8, { a: 0.7, r: 1.5, fine: 8 }), op(5, 1.41, 0.64, 2.5, 0.5, { a: 1 }), op(6, 7, 0.5, 2, 0.2, { a: 0.4 })),
  pr('Log Drum', 'Bells', { algo: 1, fb: 0.17, kscale: 0.2 },
    op(1, 1, 1, 0.45, 0, { r: 0.3 }), op(2, 1.5, 0.78, 0.1, 0, { vel: 0.8 }),
    op(3, 0.5, 0.85, 0.5, 0, { r: 0.3 }), op(4, 3, 0.6, 0.05, 0, { vel: 0.9 }), op(5, 1, 0, 1, 0), op(6, 1, 0, 1, 0)),
]

export const fm: PluginDef = {
  id: 'fm',
  name: 'FM Synth',
  kind: 'inst',
  cat: 'Synth',
  desc: 'Six operators, eight routings. Glassy electric pianos, bells, rubbery basses and brass in the 1980s digital style.',
  params,
  presets,
  create: (sr) => new FM(sr),
}
