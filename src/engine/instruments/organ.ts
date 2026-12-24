/**
 * Drawbar organ in the electromechanical tonewheel style: 91 free-running sine
 * generators shared by every key, nine drawbars, percussion, key click,
 * vibrato/chorus and a rotating-speaker simulation. Cost does not depend on
 * how many keys are held.
 */
import { SINE, SINE_SIZE, mtof, onePole } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const NW = 91
const CTRL = 32
/** Drawbar pitches in semitones from the key: 16', 5 1/3', 8', 4', 2 2/3', 2', 1 3/5', 1 1/3', 1' */
const DRAW = [-12, 7, 0, 12, 19, 24, 28, 31, 36]
const FEET = ["16'", "5 1/3'", "8'", "4'", "2 2/3'", "2'", "1 3/5'", "1 1/3'", "1'"]

const D = { group: 'Drawbars' }
const params: ParamDef[] = [
  ...DRAW.map((_, i) => P(`d${i + 1}`, FEET[i], 0, 8, i < 3 ? 8 : 0, { int: true, ...D })),
  P('tone', 'Brightness', -1, 1, 0, { group: 'Tone', macro: 'Brightness' }),
  P('click', 'Key click', 0, 1, 0.4, { unit: '%', group: 'Tone', macro: 'Key click' }),
  P('drive', 'Drive', 0, 1, 0.15, { unit: '%', group: 'Tone', macro: 'Drive' }),
  E('perc', 'Percussion', ['Off', '2nd harmonic', '3rd harmonic'], 0, { group: 'Percussion', macro: 'Percussion' }),
  P('percl', 'Level', 0, 1, 0.6, { unit: '%', group: 'Percussion' }),
  P('percd', 'Decay', 0.05, 1.5, 0.25, { curve: 'exp', unit: 's', group: 'Percussion' }),
  E('vib', 'Vibrato / chorus', ['Off', 'Vibrato', 'Chorus'], 0, { group: 'Vibrato' }),
  P('vibd', 'Depth', 0, 1, 0.5, { unit: '%', group: 'Vibrato' }),
  E('rot', 'Rotating speaker', ['Off', 'Slow', 'Fast'], 1, { group: 'Speaker', macro: 'Speaker' }),
  P('rotd', 'Depth', 0, 1, 0.7, { unit: '%', group: 'Speaker' }),
  P('width', 'Stereo width', 0, 1, 0.8, { unit: '%', group: 'Speaker' }),
  P('oct', 'Octave', -2, 2, 0, { int: true, group: 'Tone' }),
  P('vol', 'Volume', 0, 1, 0.7, { unit: '%', group: 'Tone', macro: 'Volume' }),
]

// scalar state (typed array, see the style note in dsp.ts)
const S_PE = 0 // percussion envelope
const S_VPH = 1 // vibrato phase
const S_HPH = 2 // horn angle 0..1
const S_DPH = 3 // drum angle 0..1
const S_HSP = 4 // horn speed, Hz
const S_DSP = 5 // drum speed, Hz
const S_LP = 6 // crossover state
const S_RMIX = 7 // rotary amount, smoothed
const S_DC = 8 // dc blocker state
const S_N = 12

class Organ extends Base implements PluginDSP {
  private sr: number
  private held = new Uint8Array(128)
  private nHeld = 0
  /** per wheel: phase, increment, gain now, gain wanted, percussion weight now, percussion weight wanted */
  private ph = new Float64Array(NW)
  private inc = new Float64Array(NW)
  private cur = new Float64Array(NW)
  private tgt = new Float64Array(NW)
  private pcur = new Float64Array(NW)
  private ptgt = new Float64Array(NW)
  private bar = new Float64Array(9)
  private s = new Float64Array(S_N)
  private m = new Float64Array(CTRL)
  private ctrl = 0
  private keysDirty = true
  // vibrato scanner and speaker delay lines
  private vbuf = new Float32Array(512)
  private hbuf = new Float32Array(512)
  private dbuf = new Float32Array(512)
  private w = 0
  /** derived settings: [smooth, perc decay/ctrl, perc level, drive, drive norm, vib depth (samples), vib mix, vol, rot depth, xover coef, width] */
  private q = new Float64Array(16)
  /** samples since the last wheel fell silent */
  private quiet = 1e9
  constructor(sr: number) {
    super(params)
    this.sr = sr
    for (let w = 0; w < NW; w++) {
      this.inc[w] = mtof(24 + w) / sr
      this.ph[w] = (w * 0.6180339887) % 1
    }
  }
  private update() {
    const p = this.p
    const q = this.q
    this.dirty = false
    for (let i = 0; i < 9; i++) {
      const lvl = Math.round(p[`d${i + 1}`])
      // 3 dB per drawbar step, tilted by the brightness control
      this.bar[i] = lvl <= 0 ? 0 : Math.pow(10, (-(8 - lvl) * 3 + p.tone * (i - 3) * 2.4) / 20)
    }
    const chunk = CTRL / this.sr
    q[0] = 1 - Math.exp(-chunk / (0.0004 + (1 - p.click) * (1 - p.click) * 0.012))
    q[1] = Math.exp(-chunk / (p.percd * 0.45))
    q[2] = Math.round(p.perc) > 0 ? p.percl * 1.6 : 0
    // gain into the soft clipper, and make-up so that a single key stays about as loud at any drive
    q[3] = 0.1 * (1 + p.drive * p.drive * 14)
    q[4] = 0.25 / Math.tanh(2.5 * q[3])
    const vm = Math.round(p.vib)
    q[5] = vm > 0 ? p.vibd * 0.0009 * this.sr : 0
    q[6] = vm === 2 ? 0.5 : vm === 1 ? 1 : 0
    q[7] = p.vol * p.vol * 2
    q[8] = p.rotd
    q[9] = onePole(1 / (2 * Math.PI * 800), this.sr)
    q[10] = p.width
    // how far the speaker rotors and the on/off blend move per control block
    q[11] = 1 - Math.exp(-chunk / 0.7)
    q[12] = 1 - Math.exp(-chunk / 1.1)
    q[13] = 1 - Math.exp(-chunk / 3.5)
    q[14] = 1 - Math.exp(-chunk / 4.5)
    q[15] = 1 - Math.exp(-chunk / 0.15)
    this.keysDirty = true
  }
  /** Work out how loud every wheel should be from the keys held and the drawbars. */
  private keys() {
    this.keysDirty = false
    const tgt = this.tgt
    const ptgt = this.ptgt
    tgt.fill(0)
    ptgt.fill(0)
    const oct = 12 * Math.round(this.p.oct)
    const perc = Math.round(this.p.perc)
    const pOff = perc === 1 ? 12 : 19
    for (let n = 0; n < 128; n++) {
      if (!this.held[n]) continue
      for (let d = 0; d < 9; d++) {
        const g = this.bar[d]
        if (g <= 0) continue
        let w = n + oct + DRAW[d] - 24
        while (w >= NW) w -= 12
        while (w < 0) w += 12
        tgt[w] += g
      }
      if (perc > 0) {
        let w = n + oct + pOff - 24
        while (w >= NW) w -= 12
        while (w < 0) w += 12
        ptgt[w] += 1
      }
    }
  }
  noteOn(note: number) {
    if (this.dirty) this.update()
    if (!this.held[note]) {
      // the percussion fires only when playing detached: no other key is down
      if (this.nHeld === 0) this.s[S_PE] = 1
      this.held[note] = 1
      this.nHeld++
      this.keysDirty = true
    }
  }
  noteOff(note: number) {
    if (this.held[note]) {
      this.held[note] = 0
      this.nHeld--
      this.keysDirty = true
    }
  }
  allOff() {
    this.held.fill(0)
    this.nHeld = 0
    this.keysDirty = true
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    const s = this.s
    const q = this.q
    const m = this.m
    const sr = this.sr
    const rotT = Math.round(this.p.rot)
    let i = from
    while (i < to) {
      const left = CTRL - this.ctrl
      const n = left < to - i ? left : to - i
      if (this.ctrl === 0 && this.keysDirty) this.keys()
      // ---- tone wheels
      for (let k = 0; k < n; k++) m[k] = 0
      const frac = n / CTRL
      const smooth = q[0] * frac
      const pe0 = s[S_PE]
      const pe1 = pe0 * (1 - (1 - q[1]) * frac)
      s[S_PE] = pe1 < 1e-4 ? 0 : pe1
      const pl = q[2]
      let any = false
      for (let w = 0; w < NW; w++) {
        const c0 = this.cur[w]
        const t = this.tgt[w]
        const p0 = this.pcur[w]
        const pt = this.ptgt[w]
        let ph = this.ph[w]
        const inc = this.inc[w]
        if (c0 < 1e-5 && t === 0 && p0 < 1e-5 && pt === 0) {
          // silent wheel: it keeps turning
          ph += inc * n
          this.ph[w] = ph - (ph | 0)
          this.cur[w] = 0
          this.pcur[w] = 0
          continue
        }
        any = true
        const c1 = c0 + (t - c0) * smooth
        const p1 = p0 + (pt - p0) * smooth
        let g = c0 + p0 * pe0 * pl
        const dg = (c1 + p1 * pe1 * pl - g) / n
        for (let k = 0; k < n; k++) {
          ph += inc
          if (ph >= 1) ph -= 1
          const x = ph * SINE_SIZE
          const xi = x | 0
          const sv = SINE[xi] + (SINE[xi + 1] - SINE[xi]) * (x - xi)
          g += dg
          m[k] += sv * g
        }
        this.ph[w] = ph
        this.cur[w] = c1
        this.pcur[w] = p1
      }
      // ---- vibrato / chorus, drive, speaker
      const depth = q[5]
      const vmix = q[6]
      const drive = q[3]
      const norm = q[4]
      const vol = q[7]
      let vph = s[S_VPH]
      const vinc = 6.9 / sr
      // speaker speeds glide to their targets: the horn quickly, the heavy drum slowly
      const hT = rotT === 2 ? 6.8 : rotT === 1 ? 0.8 : 0
      const dT = rotT === 2 ? 5.9 : rotT === 1 ? 0.68 : 0
      s[S_HSP] += (hT - s[S_HSP]) * (hT > s[S_HSP] ? q[11] : q[12]) * frac
      s[S_DSP] += (dT - s[S_DSP]) * (dT > s[S_DSP] ? q[13] : q[14]) * frac
      s[S_RMIX] += ((rotT > 0 ? 1 : 0) - s[S_RMIX]) * q[15] * frac
      const rmix = s[S_RMIX]
      let hph = s[S_HPH]
      let dph = s[S_DPH]
      const hinc = s[S_HSP] / sr
      const dinc = s[S_DSP] / sr
      const rd = q[8]
      const xa = q[9]
      const width = q[10]
      let lp = s[S_LP]
      let dc = s[S_DC]
      let wp = this.w
      const vbuf = this.vbuf
      const hbuf = this.hbuf
      const dbuf = this.dbuf
      this.quiet = any ? 0 : this.quiet + n
      if (this.quiet < 1200) {
        for (let k = 0; k < n; k++) {
          let x = m[k]
          // scanner vibrato: a short delay swept by a triangle
          vbuf[wp] = x
          if (depth > 0) {
            vph += vinc
            if (vph >= 1) vph -= 1
            const tri = vph < 0.5 ? vph * 2 : 2 - vph * 2
            const d = 1 + tri * depth
            const di = d | 0
            const a = vbuf[(wp - di) & 511]
            const v = a + (vbuf[(wp - di - 1) & 511] - a) * (d - di)
            x = x * (1 - vmix) + v * vmix
          }
          // valve-style soft clipping, then remove any offset
          x *= drive
          x = (x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x)) * norm
          dc += (x - dc) * 0.0006
          x -= dc
          // rotating speaker: split into drum (lows) and horn (highs)
          lp += (x - lp) * xa
          const hi = x - lp
          hbuf[wp] = hi
          dbuf[wp] = lp
          hph += hinc
          if (hph >= 1) hph -= 1
          dph += dinc
          if (dph >= 1) dph -= 1
          const hs = SINE[(hph * SINE_SIZE) | 0]
          const hc = SINE[((hph + 0.25) * SINE_SIZE) & (SINE_SIZE - 1)]
          const ds = SINE[(dph * SINE_SIZE) | 0]
          // horn: Doppler shift (moving delay) and loudness, heard by two microphones
          const d1 = 14 + hs * 11 * rd
          const d2 = 14 - hs * 11 * rd
          const i1 = d1 | 0
          const i2 = d2 | 0
          const a1 = hbuf[(wp - i1) & 511]
          const a2 = hbuf[(wp - i2) & 511]
          const h1 = (a1 + (hbuf[(wp - i1 - 1) & 511] - a1) * (d1 - i1)) * (1 - rd * 0.45 * (1 + hc))
          const h2 = (a2 + (hbuf[(wp - i2 - 1) & 511] - a2) * (d2 - i2)) * (1 - rd * 0.45 * (1 - hc))
          // drum: mostly loudness
          const b1 = dbuf[(wp - 8) & 511] * (1 - rd * 0.25 * (1 + ds))
          const b2 = dbuf[(wp - 8) & 511] * (1 - rd * 0.25 * (1 - ds))
          const wl = h1 + b1
          const wr = h2 + b2
          const mid = (wl + wr) * 0.5
          const l = mid + (wl - mid) * width
          const r = mid + (wr - mid) * width
          L[i + k] += (x + (l * 1.25 - x) * rmix) * vol
          R[i + k] += (x + (r * 1.25 - x) * rmix) * vol
          wp = (wp + 1) & 511
        }
      } else {
        // nothing sounding: keep the rotors and the scanner turning
        hph += hinc * n
        hph -= hph | 0
        dph += dinc * n
        dph -= dph | 0
        vph += vinc * n
        vph -= vph | 0
      }
      s[S_VPH] = vph
      s[S_HPH] = hph
      s[S_DPH] = dph
      s[S_LP] = lp < 1e-20 && lp > -1e-20 ? 0 : lp
      s[S_DC] = dc < 1e-20 && dc > -1e-20 ? 0 : dc
      this.w = wp
      this.ctrl = (this.ctrl + n) % CTRL
      i += n
    }
  }
}

/** Preset from a drawbar registration such as "888000000". */
const reg = (name: string, cat: string, bars: string, extra: Record<string, number> = {}): Preset => {
  const params: Record<string, number> = { ...extra }
  for (let i = 0; i < 9; i++) params[`d${i + 1}`] = Number(bars[i])
  return { name, cat, params }
}

const presets: Preset[] = [
  reg('Jazz Trio', 'Jazz', '888000000', { perc: 2, percl: 0.7, percd: 0.2, rot: 1, click: 0.5, vib: 2, vibd: 0.5 }),
  reg('Smoky Ballad', 'Jazz', '808000000', { rot: 1, click: 0.2, vib: 2, vibd: 0.6, tone: -0.2 }),
  reg('Walking Bass Pedals', 'Jazz', '808000000', { rot: 0, click: 0.25, oct: -1, drive: 0.05, tone: -0.3 }),
  reg('Full Gospel', 'Gospel', '888888888', { rot: 2, drive: 0.35, click: 0.5, vib: 2, vibd: 0.4 }),
  reg('Gospel Shout', 'Gospel', '888808008', { rot: 2, drive: 0.45, click: 0.6, perc: 2, percl: 0.5 }),
  reg('Sunday Morning', 'Gospel', '868600004', { rot: 1, drive: 0.15, vib: 2, vibd: 0.5 }),
  reg('Rock Crunch', 'Rock', '888800000', { rot: 2, drive: 0.8, click: 0.7, rotd: 0.8 }),
  reg('Overdriven Stack', 'Rock', '888888000', { rot: 1, drive: 1, click: 0.8, tone: 0.2 }),
  reg('Prog Lead', 'Rock', '888000008', { rot: 2, drive: 0.6, perc: 1, percl: 0.6, percd: 0.3, click: 0.6 }),
  reg('Reggae Bubble', 'Pop', '008800000', { rot: 1, click: 0.8, percd: 0.12, drive: 0.1, tone: 0.1 }),
  reg('Soft Pop Pad', 'Pop', '006860400', { rot: 1, click: 0.05, vib: 2, vibd: 0.7, rotd: 0.5 }),
  reg('Sixties Combo', 'Pop', '080808080', { rot: 0, vib: 1, vibd: 0.8, click: 0.6, tone: 0.4, drive: 0.2 }),
  reg('Whistle', 'Pop', '800000008', { rot: 1, click: 0.3, vib: 2, vibd: 0.4 }),
  reg('Theatre Flutes', 'Classic', '008060300', { rot: 1, vib: 1, vibd: 0.9, click: 0, rotd: 0.5 }),
  reg('Chapel Principal', 'Classic', '004686430', { rot: 0, click: 0, drive: 0, tone: 0.1 }),
  reg('Cathedral Full', 'Classic', '846888667', { rot: 0, click: 0, drive: 0.05, oct: 0 }),
]

export const organ: PluginDef = {
  id: 'organ',
  name: 'Drawbar Organ',
  kind: 'inst',
  cat: 'Keys',
  desc: 'Tonewheel-style organ with nine drawbars, percussion, key click and a rotating speaker. Jazz, gospel and rock.',
  params,
  presets,
  create: (sr) => new Organ(sr),
}
