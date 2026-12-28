/**
 * Cartoon Voice: turns a voice into a chipmunk, a duck, a giant or a monster. The voice is played back faster or
 * slower without changing its length, which moves its pitch and the size of its throat together, the way a
 * sped-up tape does. A rasp and a nose make the duck.
 */
import { TAU } from '../dsp/dsp'
import { Base, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const pr = (name: string, params: Record<string, number>): Preset => ({ name, params })
const PCT = { unit: '%' }

const params: ParamDef[] = [
  P('pitch', 'Size', -12, 12, 9, { unit: 'st', macro: 'Small or big' }),
  P('rasp', 'Rasp', 0, 1, 0, { ...PCT, macro: 'Rasp' }),
  P('nose', 'Nose', 0, 1, 0, { ...PCT, macro: 'Nose' }),
  P('wobble', 'Wobble', 0, 1, 0, { ...PCT, macro: 'Wobble' }),
  P('mix', 'Mix', 0, 1, 1, { ...PCT, macro: 'Mix' }),
]

/** seconds of voice each of the two overlapping pieces holds */
const GRAIN = 0.04

class Cartoon extends Base implements PluginDSP {
  private sr: number
  private bl: Float32Array
  private br: Float32Array
  private mask: number
  private w = 0
  /** [piece phase, rasp phase, wobble phase, nose L s1, s2, nose R s1, s2] */
  private s = new Float64Array(7)
  constructor(sr: number) {
    super(params)
    this.sr = sr
    let n = 1
    while (n < sr * GRAIN * 2 + 8) n <<= 1
    this.bl = new Float32Array(n)
    this.br = new Float32Array(n)
    this.mask = n - 1
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const p = this.p
    const sr = this.sr
    const s = this.s
    const bl = this.bl, br = this.br, mask = this.mask
    const W = GRAIN * sr
    const ratio = Math.pow(2, p.pitch / 12)
    const rasp = p.rasp, nose = p.nose, mix = p.mix
    const wob = p.wobble * 0.06
    const raspInc = 68 / sr
    const wobInc = 5.5 / sr
    // the nose: a narrow band around 1.6 kHz
    const g = Math.tan((Math.PI * 1600) / sr)
    const k = 1 / 2.2
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2
    let w = this.w
    let ph = s[0], rph = s[1], wph = s[2]
    let l1 = s[3], l2 = s[4], r1 = s[5], r2 = s[6]
    for (let i = from; i < to; i++) {
      const xl = L[i], xr = R[i]
      bl[w] = xl
      br[w] = xr
      wph += wobInc
      if (wph >= 1) wph -= 1
      const r = ratio * (1 + wob * Math.sin(TAU * wph))
      ph += (1 - r) / W
      ph -= Math.floor(ph)
      let yl = 0, yr = 0
      for (let t = 0; t < 2; t++) {
        let q = ph + t * 0.5
        if (q >= 1) q -= 1
        const d = q * W + 2
        const win = 0.5 - 0.5 * Math.cos(TAU * q)
        const pos = w - d
        const i0 = Math.floor(pos)
        const fr = pos - i0
        const j0 = i0 & mask, j1 = (i0 + 1) & mask
        yl += (bl[j0] + (bl[j1] - bl[j0]) * fr) * win
        yr += (br[j0] + (br[j1] - br[j0]) * fr) * win
      }
      w = (w + 1) & mask
      if (rasp > 0) {
        // the throat of a duck opens and shuts some seventy times a second
        rph += raspInc
        if (rph >= 1) rph -= 1
        const m = 1 - rasp * 0.85 * (rph < 0.55 ? 0 : 1)
        yl *= m
        yr *= m
      }
      if (nose > 0) {
        let v3 = yl - l2
        let v1 = a1 * l1 + a2 * v3
        let v2 = l2 + a2 * l1 + a3 * v3
        l1 = 2 * v1 - l1
        l2 = 2 * v2 - l2
        yl += (v1 * 1.6 - yl) * nose
        v3 = yr - r2
        v1 = a1 * r1 + a2 * v3
        v2 = r2 + a2 * r1 + a3 * v3
        r1 = 2 * v1 - r1
        r2 = 2 * v2 - r2
        yr += (v1 * 1.6 - yr) * nose
      }
      L[i] = xl + (yl - xl) * mix
      R[i] = xr + (yr - xr) * mix
    }
    this.w = w
    s[0] = ph
    s[1] = rph
    s[2] = wph
    s[3] = l1 < 1e-20 && l1 > -1e-20 ? 0 : l1
    s[4] = l2 < 1e-20 && l2 > -1e-20 ? 0 : l2
    s[5] = r1 < 1e-20 && r1 > -1e-20 ? 0 : r1
    s[6] = r2 < 1e-20 && r2 > -1e-20 ? 0 : r2
  }
}

export const cartoon: PluginDef = {
  id: 'cartoon',
  name: 'Cartoon Voice',
  kind: 'fx',
  cat: 'Voice',
  desc: 'Chipmunk, duck, giant, monster: makes a voice (or anything) smaller or bigger without changing its speed, with a rasp and a nose for the duck.',
  params,
  presets: [
    pr('Chipmunk', { pitch: 9, rasp: 0, nose: 0, wobble: 0, mix: 1 }),
    pr('Squeaky Mouse', { pitch: 12, rasp: 0, nose: 0.3, wobble: 0.2, mix: 1 }),
    pr('Duck', { pitch: 5, rasp: 0.8, nose: 0.8, wobble: 0, mix: 1 }),
    pr('Helium', { pitch: 5, rasp: 0, nose: 0, wobble: 0, mix: 1 }),
    pr('Cartoon Sidekick', { pitch: 3, rasp: 0, nose: 0.6, wobble: 0.5, mix: 1 }),
    pr('Giant', { pitch: -7, rasp: 0, nose: 0, wobble: 0, mix: 1 }),
    pr('Monster', { pitch: -10, rasp: 0.45, nose: 0, wobble: 0.3, mix: 1 }),
    pr('Old Wizard', { pitch: -4, rasp: 0, nose: 0.3, wobble: 0.8, mix: 1 }),
  ],
  create: (sr) => new Cartoon(sr),
}
