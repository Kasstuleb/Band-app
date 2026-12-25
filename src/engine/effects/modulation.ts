/** Chorus, flanger, phaser, tremolo, doubler. */
import { Delay, G_OCTAVES, G_STEPS, makeGTable } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const RATE = { curve: 'exp' as const, unit: 'Hz' }
const PCT = { unit: '%' }

// LFO shape used below: a parabolic sine, 4x(1 - |x|) for x = 2 * phase - 1.

// ---------------------------------------------------------------- chorus and flanger

const chorusParams: ParamDef[] = [
  P('rate', 'Rate', 0.05, 8, 0.8, { ...RATE, macro: 'Speed' }),
  P('depth', 'Depth', 0, 1, 0.5, { ...PCT, macro: 'Depth' }),
  P('delay', 'Delay', 2, 30, 12, { unit: 'ms' }),
  P('feedback', 'Feedback', 0, 0.7, 0, PCT),
  P('mix', 'Mix', 0, 1, 0.5, { ...PCT, macro: 'Mix' }),
]
const flangerParams: ParamDef[] = [
  P('rate', 'Rate', 0.05, 5, 0.25, { ...RATE, macro: 'Speed' }),
  P('depth', 'Depth', 0, 1, 0.7, { ...PCT, macro: 'Depth' }),
  P('delay', 'Delay', 0.2, 8, 1.5, { unit: 'ms' }),
  P('feedback', 'Feedback', -0.95, 0.95, 0.6, { macro: 'Sharpness' }),
  P('mix', 'Mix', 0, 1, 0.5, { ...PCT, macro: 'Mix' }),
]

/** Modulated delay with feedback; the right channel's LFO runs a quarter cycle apart. Chorus adds a second tap. */
class ModDelay extends Base implements PluginDSP {
  private sr: number
  private dl: Delay
  private dr: Delay
  private two: boolean
  /** [lfo inc, base, depth, feedback, mix] and state [5] phase, [6] last wet L, [7] last wet R */
  private c = new Float64Array(8)
  constructor(sr: number, params: ParamDef[], two: boolean) {
    super(params)
    this.sr = sr
    this.two = two
    this.dl = new Delay(sr * 0.1)
    this.dr = new Delay(sr * 0.1)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      c[0] = p.rate / this.sr
      c[1] = (p.delay / 1000) * this.sr
      const maxDepth = this.two ? 0.004 * this.sr : c[1] * 0.9
      c[2] = Math.max(0, Math.min(c[1] - 1, maxDepth * p.depth))
      c[3] = p.feedback
      c[4] = p.mix
    }
    const inc = c[0], base = c[1] + 2, depth = c[2], fb = c[3], mix = c[4]
    const two = this.two
    const bl = this.dl.buf
    const br = this.dr.buf
    const mask = this.dl.mask
    const size = mask + 1
    let w = this.dl.w
    let ph = c[5]
    let fl = c[6]
    let fr = c[7]
    for (let i = from; i < to; i++) {
      ph += inc
      if (ph >= 1) ph -= 1
      let x = 2 * ph - 1
      const lfoL = 4 * x * (1 - (x < 0 ? -x : x))
      let q = ph + 0.25
      if (q >= 1) q -= 1
      x = 2 * q - 1
      const lfoR = 4 * x * (1 - (x < 0 ? -x : x))
      const l = L[i]
      const r = R[i]
      bl[w] = l + fl * fb
      br[w] = r + fr * fb
      let pos = w + size - (base + depth * lfoL)
      let k = pos | 0
      let a = bl[k & mask]
      let wl = a + (bl[(k + 1) & mask] - a) * (pos - k)
      pos = w + size - (base + depth * lfoR)
      k = pos | 0
      a = br[k & mask]
      let wr = a + (br[(k + 1) & mask] - a) * (pos - k)
      if (two) {
        // second voice: longer delay, opposite phase
        pos = w + size - (base * 1.37 - depth * lfoR)
        k = pos | 0
        a = bl[k & mask]
        wl = (wl + a + (bl[(k + 1) & mask] - a) * (pos - k)) * 0.7
        pos = w + size - (base * 1.37 - depth * lfoL)
        k = pos | 0
        a = br[k & mask]
        wr = (wr + a + (br[(k + 1) & mask] - a) * (pos - k)) * 0.7
      }
      fl = wl
      fr = wr
      L[i] = l + (wl - l * 0.3) * mix
      R[i] = r + (wr - r * 0.3) * mix
      w = (w + 1) & mask
    }
    this.dl.w = w
    c[5] = ph
    c[6] = fl < 1e-20 && fl > -1e-20 ? 0 : fl
    c[7] = fr < 1e-20 && fr > -1e-20 ? 0 : fr
  }
}

export const chorus: PluginDef = {
  id: 'chorus',
  name: 'Chorus',
  kind: 'fx',
  cat: 'Modulation',
  desc: 'Thickens a sound with slowly drifting copies.',
  params: chorusParams,
  presets: [pr('Classic', {}), pr('Slow and wide', { rate: 0.3, depth: 0.8, delay: 18, mix: 0.5 }), pr('Shimmer', { rate: 2.5, depth: 0.25, delay: 7, mix: 0.4 }), pr('Seasick', { rate: 4.5, depth: 0.9, delay: 10, mix: 0.6 })],
  create: (sr) => new ModDelay(sr, chorusParams, true),
}

export const flanger: PluginDef = {
  id: 'flanger',
  name: 'Flanger',
  kind: 'fx',
  cat: 'Modulation',
  desc: 'A sweeping jet-plane whoosh.',
  params: flangerParams,
  presets: [pr('Jet', {}), pr('Slow sweep', { rate: 0.1, depth: 0.9, feedback: 0.75 }), pr('Hollow', { rate: 0.4, feedback: -0.7, delay: 2.5 }), pr('Metallic', { rate: 0.8, depth: 0.4, delay: 4, feedback: 0.9 })],
  create: (sr) => new ModDelay(sr, flangerParams, false),
}

// ---------------------------------------------------------------- doubler

const doublerParams: ParamDef[] = [
  P('delay', 'Delay', 5, 60, 22, { unit: 'ms', macro: 'Delay' }),
  P('detune', 'Detune', 0, 1, 0.4, { ...PCT, macro: 'Detune' }),
  P('width', 'Width', 0, 1, 1, { ...PCT, macro: 'Width' }),
  P('mix', 'Mix', 0, 1, 0.4, { ...PCT, macro: 'Mix' }),
]

/** Two delayed, slightly detuned copies of the mono signal, one each side: the sound of a doubled take. */
class Doubler extends Base implements PluginDSP {
  private sr: number
  private d: Delay
  /** [delay A, delay B, depth, mix, width] and phases [5], [6] */
  private c = new Float64Array(8)
  constructor(sr: number) {
    super(doublerParams)
    this.sr = sr
    this.d = new Delay(sr * 0.12)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    const sr = this.sr
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      c[0] = (p.delay / 1000) * sr + 2
      c[1] = (p.delay / 1000) * sr * 1.31 + 2
      c[2] = p.detune * 0.0016 * sr
      c[3] = p.mix
      c[4] = 0.5 + 0.5 * p.width
    }
    const dA = c[0], dB = c[1], depth = c[2], mix = c[3], wide = c[4]
    const incA = 0.31 / sr
    const incB = 0.47 / sr
    const buf = this.d.buf
    const mask = this.d.mask
    const size = mask + 1
    let w = this.d.w
    let pa = c[5]
    let pb = c[6]
    for (let i = from; i < to; i++) {
      pa += incA
      if (pa >= 1) pa -= 1
      pb += incB
      if (pb >= 1) pb -= 1
      let x = 2 * pa - 1
      const la = 4 * x * (1 - (x < 0 ? -x : x))
      x = 2 * pb - 1
      const lb = 4 * x * (1 - (x < 0 ? -x : x))
      const l = L[i]
      const r = R[i]
      buf[w] = (l + r) * 0.5
      let pos = w + size - (dA + depth * (1 + la))
      let k = pos | 0
      let a = buf[k & mask]
      const A = a + (buf[(k + 1) & mask] - a) * (pos - k)
      pos = w + size - (dB + depth * (1 + lb))
      k = pos | 0
      a = buf[k & mask]
      const B = a + (buf[(k + 1) & mask] - a) * (pos - k)
      L[i] = l + (A * wide + B * (1 - wide)) * mix
      R[i] = r + (B * wide + A * (1 - wide)) * mix
      w = (w + 1) & mask
    }
    this.d.w = w
    c[5] = pa
    c[6] = pb
  }
}

export const doubler: PluginDef = {
  id: 'doubler',
  name: 'Doubler',
  kind: 'fx',
  cat: 'Modulation',
  desc: 'Makes one take sound like two, spread left and right.',
  params: doublerParams,
  presets: [pr('Vocal double', {}), pr('Tight', { delay: 12, detune: 0.25, mix: 0.3 }), pr('Wide stack', { delay: 30, detune: 0.7, mix: 0.6 })],
  create: (sr) => new Doubler(sr),
}

// ---------------------------------------------------------------- phaser

const phaserParams: ParamDef[] = [
  P('rate', 'Rate', 0.05, 8, 0.4, { ...RATE, macro: 'Speed' }),
  P('depth', 'Depth', 0, 1, 0.7, { ...PCT, macro: 'Depth' }),
  P('freq', 'Centre', 200, 4000, 800, { curve: 'exp', unit: 'Hz' }),
  E('stages', 'Stages', ['4', '6', '8'], 0),
  P('feedback', 'Feedback', -0.9, 0.9, 0.5, { macro: 'Sharpness' }),
  P('mix', 'Mix', 0, 1, 0.5, { ...PCT, macro: 'Mix' }),
]

const PH_CTRL = 16

class Phaser extends Base implements PluginDSP {
  private sr: number
  private gTable: Float64Array
  private zl = new Float64Array(8)
  private zr = new Float64Array(8)
  /** [lfo inc per control step, centre octave, depth octaves, feedback, mix] and state [5] phase, [6] fb L, [7] fb R, [8] coef L, [9] coef R */
  private c = new Float64Array(10)
  private n = 4
  private ctrl = 0
  constructor(sr: number) {
    super(phaserParams)
    this.sr = sr
    this.gTable = makeGTable(sr)
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      c[0] = (p.rate * PH_CTRL) / this.sr
      c[1] = Math.log2(p.freq / 16)
      c[2] = p.depth * 2
      c[3] = p.feedback
      c[4] = p.mix
      this.n = 4 + Math.round(p.stages) * 2
    }
    const fb = c[3], mix = c[4]
    const n = this.n
    const zl = this.zl
    const zr = this.zr
    const gt = this.gTable
    let fl = c[6]
    let fr = c[7]
    let aL = c[8]
    let aR = c[9]
    let ctrl = this.ctrl
    for (let i = from; i < to; i++) {
      if (ctrl === 0) {
        // sweep the all-pass corner along the pre-warp table
        let ph = c[5] + c[0]
        if (ph >= 1) ph -= 1
        c[5] = ph
        let x = 2 * ph - 1
        let lfo = 4 * x * (1 - (x < 0 ? -x : x))
        let o = c[1] + lfo * c[2]
        o = o < 0.5 ? 0.5 : o > G_OCTAVES - 0.5 ? G_OCTAVES - 0.5 : o
        let g = gt[(o * G_STEPS) | 0]
        aL = (g - 1) / (g + 1)
        let q = ph + 0.25
        if (q >= 1) q -= 1
        x = 2 * q - 1
        lfo = 4 * x * (1 - (x < 0 ? -x : x))
        o = c[1] + lfo * c[2]
        o = o < 0.5 ? 0.5 : o > G_OCTAVES - 0.5 ? G_OCTAVES - 0.5 : o
        g = gt[(o * G_STEPS) | 0]
        aR = (g - 1) / (g + 1)
      }
      ctrl = (ctrl + 1) % PH_CTRL
      const l = L[i]
      const r = R[i]
      let yl = l + fl * fb
      let yr = r + fr * fb
      for (let k = 0; k < n; k++) {
        let y = aL * yl + zl[k]
        zl[k] = yl - aL * y
        yl = y
        y = aR * yr + zr[k]
        zr[k] = yr - aR * y
        yr = y
      }
      fl = yl
      fr = yr
      L[i] = l + (yl - l) * mix
      R[i] = r + (yr - r) * mix
    }
    c[6] = fl < 1e-20 && fl > -1e-20 ? 0 : fl
    c[7] = fr < 1e-20 && fr > -1e-20 ? 0 : fr
    c[8] = aL
    c[9] = aR
    this.ctrl = ctrl
  }
}

export const phaser: PluginDef = {
  id: 'phaser',
  name: 'Phaser',
  kind: 'fx',
  cat: 'Modulation',
  desc: 'A slow, swirling notch sweep.',
  params: phaserParams,
  presets: [pr('Slow swirl', {}), pr('Deep space', { rate: 0.12, depth: 1, stages: 2, feedback: 0.75 }), pr('Funky', { rate: 1.6, depth: 0.5, freq: 1200, feedback: 0.6 }), pr('Subtle', { rate: 0.25, depth: 0.4, feedback: 0.2, mix: 0.35 })],
  create: (sr) => new Phaser(sr),
}

// ---------------------------------------------------------------- tremolo

const SYNC = ['Free', '1/4', '1/8', '1/8 triplet', '1/16']
const SYNC_BEATS = [0, 1, 0.5, 1 / 3, 0.25]
const tremParams: ParamDef[] = [
  P('rate', 'Rate', 0.1, 20, 5, { ...RATE, macro: 'Speed' }),
  E('sync', 'Follow tempo', SYNC, 0),
  P('depth', 'Depth', 0, 1, 0.6, { ...PCT, macro: 'Depth' }),
  E('shape', 'Shape', ['Smooth', 'Triangle', 'Chop'], 0, { macro: 'Shape' }),
  P('stereo', 'Left-right', 0, 1, 0, { ...PCT, macro: 'Left-right' }),
]

class Tremolo extends Base implements PluginDSP {
  private sr: number
  private bpm = 120
  /** [inc, depth, phase offset] and state [3] phase, [4] gain L, [5] gain R */
  private c = new Float64Array(6)
  private shape = 0
  constructor(sr: number) {
    super(tremParams)
    this.sr = sr
    this.c[4] = this.c[5] = 1
  }
  tempo(bpm: number) {
    this.bpm = bpm
    this.dirty = true
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      const sync = Math.round(p.sync)
      const hz = sync > 0 ? this.bpm / 60 / SYNC_BEATS[sync] : p.rate
      c[0] = hz / this.sr
      c[1] = p.depth
      c[2] = p.stereo * 0.5
      this.shape = Math.round(p.shape)
    }
    const inc = c[0], depth = c[1], offs = c[2]
    const shape = this.shape
    let ph = c[3]
    let gl = c[4]
    let gr = c[5]
    for (let i = from; i < to; i++) {
      ph += inc
      if (ph >= 1) ph -= 1
      let q = ph + offs
      if (q >= 1) q -= 1
      let a: number
      let b: number
      if (shape === 0) {
        let x = 2 * ph - 1
        a = 4 * x * (1 - (x < 0 ? -x : x))
        x = 2 * q - 1
        b = 4 * x * (1 - (x < 0 ? -x : x))
      } else if (shape === 1) {
        a = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph
        b = q < 0.5 ? 4 * q - 1 : 3 - 4 * q
      } else {
        a = ph < 0.5 ? 1 : -1
        b = q < 0.5 ? 1 : -1
      }
      // a short slew keeps the chopped shape from clicking
      gl += (1 - depth * (0.5 - 0.5 * a) - gl) * 0.02
      gr += (1 - depth * (0.5 - 0.5 * b) - gr) * 0.02
      L[i] *= gl
      R[i] *= gr
    }
    c[3] = ph
    c[4] = gl
    c[5] = gr
  }
}

export const tremolo: PluginDef = {
  id: 'tremolo',
  name: 'Tremolo',
  kind: 'fx',
  cat: 'Modulation',
  desc: 'Pulses the volume. Spread it left-right for auto-pan.',
  params: tremParams,
  presets: [pr('Vintage amp', {}), pr('Slow pulse', { rate: 2, depth: 0.8 }), pr('Auto-pan', { rate: 0.6, depth: 0.9, stereo: 1 }), pr('Chopper 1/16', { sync: 4, depth: 1, shape: 2 }), pr('Throb 1/8', { sync: 2, depth: 0.8 })],
  create: (sr) => new Tremolo(sr),
}

// ---------------------------------------------------------------- vibrato

const VIB_SYNC = ['Free', '1/4', '1/8', '1/8 triplet', '1/16']
const vibParams: ParamDef[] = [
  P('rate', 'Speed', 0.5, 12, 5.5, { ...RATE, macro: 'Speed' }),
  E('sync', 'Follow tempo', VIB_SYNC, 0),
  P('depth', 'Depth', 0, 100, 25, { unit: 'ct', macro: 'Depth' }),
  P('onset', 'Starts after', 0, 1.5, 0.25, { unit: 's', macro: 'Starts after' }),
  E('shape', 'Shape', ['Smooth', 'Triangle'], 0),
  P('mix', 'Mix', 0, 1, 1, PCT),
]

/**
 * Pitch vibrato for anything: a short delay whose length swings, which bends the pitch of whatever goes through it.
 * It waits for each new note (a jump in level) and then fades in, the way a player or singer brings vibrato on.
 */
class Vibrato extends Base implements PluginDSP {
  private sr: number
  private bpm = 120
  private dl: Delay
  private dr: Delay
  /** [inc, swing in samples, onset step per sample, mix] and state [4] phase, [5] fade, [6] fast level, [7] slow level, [8] smoothed swing */
  private c = new Float64Array(9)
  private shape = 0
  constructor(sr: number) {
    super(vibParams)
    this.sr = sr
    this.dl = new Delay(sr * 0.06)
    this.dr = new Delay(sr * 0.06)
    this.c[5] = 1
  }
  tempo(bpm: number) {
    this.bpm = bpm
    this.dirty = true
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      const sync = Math.round(p.sync)
      const hz = sync > 0 ? this.bpm / 60 / SYNC_BEATS[sync] : p.rate
      c[0] = hz / this.sr
      // a delay that swings bends the pitch by how fast its length changes; cents to a ratio is ln2/1200
      const ratio = (p.depth * Math.LN2) / 1200
      this.shape = Math.round(p.shape)
      // the steepest part of the wave sets the bend: 8 a cycle for the smooth shape here, 4 for the triangle
      c[1] = Math.min(this.sr * 0.025, (ratio / ((this.shape === 0 ? 8 : 4) * hz)) * this.sr)
      c[2] = p.onset > 0.005 ? 1 / (p.onset * this.sr) : 1
      c[3] = p.mix
    }
    const inc = c[0], target = c[1], step = c[2], mix = c[3]
    const shape = this.shape
    const bl = this.dl.buf
    const br = this.dr.buf
    const mask = this.dl.mask
    const size = mask + 1
    let w = this.dl.w
    let ph = c[4], fade = c[5], fast = c[6], slow = c[7], swing = c[8]
    for (let i = from; i < to; i++) {
      const l = L[i]
      const r = R[i]
      // a new note: the level jumps well above where it has been
      const a = l < 0 ? -l : l
      fast += (a - fast) * (a > fast ? 0.05 : 0.002)
      slow += (fast - slow) * 0.0002
      if (step < 1 && fast > slow * 2.5 + 0.004 && fade > 0.3) {
        fade = 0
        slow = fast
      }
      if (fade < 1) fade += step
      swing += (target - swing) * 0.001
      ph += inc
      if (ph >= 1) ph -= 1
      let lfo: number
      if (shape === 0) {
        const x = 2 * ph - 1
        lfo = 4 * x * (1 - (x < 0 ? -x : x))
      } else lfo = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph
      // the fade is eased so that the vibrato creeps in
      const f = fade >= 1 ? 1 : fade * fade
      bl[w] = l
      br[w] = r
      const pos = w + size - (swing + 2 + swing * f * lfo)
      const k = pos | 0
      const fr = pos - k
      const wl = bl[k & mask] + (bl[(k + 1) & mask] - bl[k & mask]) * fr
      const wr = br[k & mask] + (br[(k + 1) & mask] - br[k & mask]) * fr
      L[i] = l + (wl - l) * mix
      R[i] = r + (wr - r) * mix
      w = (w + 1) & mask
    }
    this.dl.w = this.dr.w = w
    c[4] = ph
    c[5] = fade
    c[6] = fast
    c[7] = slow
    c[8] = swing
  }
}

export const vibrato: PluginDef = {
  id: 'vibrato',
  name: 'Vibrato',
  kind: 'fx',
  cat: 'Modulation',
  desc: 'Wavers the pitch of anything: keys, synths, a recorded bass or a voice. It waits for each note, then comes in.',
  params: vibParams,
  presets: [
    pr('Gentle', {}),
    pr('Singing', { rate: 5.8, depth: 40, onset: 0.35 }),
    pr('Bass, slow and deep', { rate: 4.2, depth: 35, onset: 0.3 }),
    pr('Wide', { rate: 6, depth: 70, onset: 0.15 }),
    pr('Nervous', { rate: 8.5, depth: 30, onset: 0 }),
    pr('Slow wobble', { rate: 1.6, depth: 60, onset: 0 }),
    pr('In time, 1/8', { sync: 2, depth: 45, onset: 0 }),
  ],
  create: (sr) => new Vibrato(sr),
}
