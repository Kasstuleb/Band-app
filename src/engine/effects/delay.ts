/** Tape delay. */
import { Delay } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const SYNC = ['Free', '1/4', '1/8 dotted', '1/8', '1/8 triplet', '1/16']
const SYNC_BEATS = [0, 1, 0.75, 0.5, 1 / 3, 0.25]

const params: ParamDef[] = [
  P('time', 'Time', 20, 1500, 350, { curve: 'exp', unit: 'ms', macro: 'Time' }),
  E('sync', 'Follow tempo', SYNC, 0),
  P('feedback', 'Repeats', 0, 0.95, 0.4, { unit: '%', macro: 'Repeats' }),
  P('tone', 'Tone', 0, 1, 0.5, { unit: '%', macro: 'Tone' }),
  P('wow', 'Wobble', 0, 1, 0.25, { unit: '%', macro: 'Wobble' }),
  P('drive', 'Tape drive', 0, 1, 0.3, { unit: '%' }),
  P('spread', 'Ping-pong', 0, 1, 0.5, { unit: '%' }),
  P('mix', 'Mix', 0, 1, 0.3, { unit: '%', macro: 'Mix' }),
]

/**
 * A delay that behaves like tape: changing the time bends the pitch, each
 * repeat is darker, thinner and a little more saturated, and the speed wobbles.
 */
class TapeDelay extends Base implements PluginDSP {
  private sr: number
  private bpm = 120
  private dl: Delay
  private dr: Delay
  /** [target delay, feedback, lp coef, hp coef, wow depth, drive, spread, mix] and state [8] delay, [9] lpL, [10] lpR, [11] hpL, [12] hpR, [13] wow phase, [14] flutter phase */
  private c = new Float64Array(16)
  constructor(sr: number) {
    super(params)
    this.sr = sr
    this.dl = new Delay(sr * 2.1)
    this.dr = new Delay(sr * 2.1)
    this.c[8] = 0.35 * sr
  }
  tempo(bpm: number) {
    this.bpm = bpm
    this.dirty = true
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const c = this.c
    const sr = this.sr
    if (this.dirty) {
      const p = this.p
      this.dirty = false
      const sync = Math.round(p.sync)
      const sec = sync > 0 ? (60 / this.bpm) * SYNC_BEATS[sync] : p.time / 1000
      c[0] = Math.min(2, Math.max(0.01, sec)) * sr
      c[1] = p.feedback
      c[2] = 1 - Math.exp((-2 * Math.PI * (900 * Math.pow(12, p.tone))) / sr)
      c[3] = 1 - Math.exp((-2 * Math.PI * 110) / sr)
      c[4] = p.wow * 0.0022
      c[5] = 1 + p.drive * 3
      c[6] = p.spread
      c[7] = p.mix
    }
    const target = c[0], fb = c[1], lpA = c[2], hpA = c[3], wow = c[4], drive = c[5], spread = c[6], mix = c[7]
    const post = 1 / drive
    const dry = mix <= 0.5 ? 1 : 2 - 2 * mix
    const slew = 1 / (0.08 * sr)
    const wInc = 0.7 / sr
    const fInc = 5.3 / sr
    const bl = this.dl.buf
    const br = this.dr.buf
    const mask = this.dl.mask
    const size = mask + 1
    let w = this.dl.w
    let d = c[8], lpL = c[9], lpR = c[10], hpL = c[11], hpR = c[12], wp = c[13], fp = c[14]
    for (let i = from; i < to; i++) {
      d += (target - d) * slew
      wp += wInc
      if (wp >= 1) wp -= 1
      fp += fInc
      if (fp >= 1) fp -= 1
      let x = 2 * wp - 1
      let mod = 4 * x * (1 - (x < 0 ? -x : x))
      x = 2 * fp - 1
      mod += x * (1 - (x < 0 ? -x : x))
      let pos = w + size - d * (1 + wow * mod) - 1
      let k = pos | 0
      let a = bl[k & mask]
      let yl = a + (bl[(k + 1) & mask] - a) * (pos - k)
      pos = w + size - d * (1 + wow * mod * 0.9) - 1
      k = pos | 0
      a = br[k & mask]
      let yr = a + (br[(k + 1) & mask] - a) * (pos - k)
      // each repeat loses highs and lows, and saturates a little
      lpL += (yl - lpL) * lpA
      lpR += (yr - lpR) * lpA
      hpL += (lpL - hpL) * hpA
      hpR += (lpR - hpR) * hpA
      yl = (lpL - hpL) * drive
      yr = (lpR - hpR) * drive
      yl = (yl < -3 ? -1 : yl > 3 ? 1 : (yl * (27 + yl * yl)) / (27 + 9 * yl * yl)) * post
      yr = (yr < -3 ? -1 : yr > 3 ? 1 : (yr * (27 + yr * yr)) / (27 + 9 * yr * yr)) * post
      const l = L[i]
      const r = R[i]
      bl[w] = l + (yl * (1 - spread) + yr * spread) * fb
      br[w] = r * (1 - spread * 0.5) + (yr * (1 - spread) + yl * spread) * fb
      w = (w + 1) & mask
      L[i] = l * dry + yl * mix
      R[i] = r * dry + yr * mix
    }
    this.dl.w = w
    c[8] = d
    c[9] = lpL < 1e-20 && lpL > -1e-20 ? 0 : lpL
    c[10] = lpR < 1e-20 && lpR > -1e-20 ? 0 : lpR
    c[11] = hpL < 1e-20 && hpL > -1e-20 ? 0 : hpL
    c[12] = hpR < 1e-20 && hpR > -1e-20 ? 0 : hpR
    c[13] = wp
    c[14] = fp
  }
}

export const tapedelay: PluginDef = {
  id: 'tapedelay',
  name: 'Tape Delay',
  kind: 'fx',
  cat: 'Space',
  desc: 'Warm, wobbly echoes that get darker as they repeat.',
  params,
  presets: [
    pr('Slapback', { time: 110, feedback: 0.12, mix: 0.35, wow: 0.15 }),
    pr('Warm echo', {}),
    pr('Dotted eighth', { sync: 2, feedback: 0.45, mix: 0.3 }),
    pr('Quarter note', { sync: 1, feedback: 0.4, mix: 0.25 }),
    pr('Dub repeats', { time: 420, feedback: 0.78, tone: 0.3, wow: 0.45, drive: 0.6, mix: 0.4 }),
    pr('Ping-pong', { time: 300, feedback: 0.5, spread: 1, tone: 0.65, mix: 0.35 }),
    pr('Worn tape', { time: 260, feedback: 0.5, tone: 0.2, wow: 0.9, drive: 0.7, mix: 0.4 }),
  ],
  create: (sr) => new TapeDelay(sr),
}
