import { defaults } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

export const SR = 48000
const N = 32768

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k)
        const wi = Math.sin(ang * k)
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
}

/**
 * Play a sine through a plugin and split the output's energy into the part
 * that sits on the sine's harmonics and the part that does not. A wave shaper
 * can only make harmonics; anything else between 100 Hz and 16 kHz is aliasing.
 * Returns that part in dB relative to the harmonic part.
 */
export function aliasDb(id: string, params: Record<string, number>, hz: number): number {
  const def = getPlugin(id)!
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  const total = N + 24000
  const L = new Float32Array(128)
  const R = new Float32Array(128)
  const out = new Float64Array(N)
  for (let at = 0; at < total; at += 128) {
    for (let j = 0; j < 128; j++) L[j] = R[j] = Math.sin((2 * Math.PI * hz * (at + j)) / SR) * 0.5
    dsp.process(L, R, 0, 128)
    for (let j = 0; j < 128; j++) if (at + j >= 24000 && at + j < total) out[at + j - 24000] = L[j]
  }
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  // Blackman-Harris window: its side lobes are 92 dB down, so a strong harmonic does not smear into the bins beside it
  for (let i = 0; i < N; i++) {
    const t = (2 * Math.PI * i) / N
    re[i] = out[i] * (0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t))
  }
  fft(re, im)
  let harm = 0
  let other = 0
  const binHz = SR / N
  for (let b = Math.ceil(100 / binHz); b < 16000 / binHz; b++) {
    const f = b * binHz
    const e = re[b] * re[b] + im[b] * im[b]
    const k = Math.round(f / hz)
    if (k >= 1 && Math.abs(f - k * hz) < 8 * binHz) harm += e
    else other += e
  }
  return 10 * Math.log10(other / harm)
}

