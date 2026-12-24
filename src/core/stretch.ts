/**
 * Time-stretching: play audio faster or slower without changing its pitch.
 *
 * The method is WSOLA (waveform-similarity overlap-add). The sound is cut into
 * short overlapping grains which are laid down closer together or further apart.
 * Each grain is taken from near where it should come from, at the spot where it
 * lines up best with the grain before it, so that the waves join without a
 * flutter. A sharp hit can land up to about fifteen thousandths of a second
 * from its exact place, and the result sounds best within a third of the
 * original speed.
 */

/** Speeds this far from 1 are played as they are. */
export const SAME = 0.0005

/**
 * @param ch     the channels of the sound, all the same length
 * @param speed  2 = twice as fast (half as long), 0.5 = half as fast
 * @returns new channels of length ceil(length / speed)
 */
export function stretch(ch: Float32Array[], speed: number, sr: number): Float32Array[] {
  const n = ch[0]?.length ?? 0
  speed = Math.min(4, Math.max(0.25, speed))
  if (n === 0 || Math.abs(speed - 1) < SAME) return ch.map((c) => c.slice())
  const hop = Math.max(64, Math.round(sr * 0.021)) // grains start this far apart in the result
  const N = hop * 2 // grain length
  const reach = Math.max(32, Math.round(sr * 0.011)) // how far from its place a grain may be taken
  const Q = 4 // the search runs on a quarter-rate copy first
  const outLen = Math.ceil(n / speed)
  const frames = Math.ceil(outLen / hop) + 1
  const pad = N + reach + Q * 2
  // one channel to compare on, with silence around it so that no grain reads outside
  const mono = new Float32Array(n + 2 * pad)
  for (const c of ch) for (let i = 0; i < n; i++) mono[pad + i] += c[i]
  const low = new Float32Array(Math.ceil(mono.length / Q))
  for (let i = 0; i < low.length; i++) {
    const j = i * Q
    low[i] = (mono[j] + (mono[j + 1] ?? 0) + (mono[j + 2] ?? 0) + (mono[j + 3] ?? 0)) * 0.25
  }
  const win = new Float32Array(N)
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)
  const out = ch.map(() => new Float32Array(outLen + N))
  const cl = hop / Q // samples of the quarter-rate copy that are compared
  let prev = 0 // where the grain before this one was taken from (index into the sound, may be negative)
  for (let k = 0; k < frames; k++) {
    // This grain is centred on time k * hop in the result, so its middle should come from k * hop * speed in the sound.
    const ideal = Math.round(k * hop * speed) - hop
    let pos = ideal
    if (k > 0) {
      const want = prev + hop // the stretch of sound that would follow the last grain without a seam
      if (Math.abs(want - ideal) <= Q) pos = want
      else {
        // coarse: best match on the quarter-rate copy
        const t0 = Math.floor((want + pad) / Q)
        let best = -Infinity
        let bestD = 0
        for (let d = -reach; d <= reach; d += Q) {
          const c0 = Math.floor((ideal + d + pad) / Q)
          if (c0 < 0 || c0 + cl >= low.length || t0 < 0 || t0 + cl >= low.length) continue
          let dot = 0
          let en = 1e-9
          for (let i = 0; i < cl; i++) {
            const y = low[c0 + i]
            dot += low[t0 + i] * y
            en += y * y
          }
          const score = dot / Math.sqrt(en)
          if (score > best) {
            best = score
            bestD = d
          }
        }
        // fine: the same around that spot, on the sound itself
        let fine = -Infinity
        let fineD = bestD
        const t1 = want + pad
        for (let d = bestD - Q + 1; d <= bestD + Q - 1; d++) {
          const c1 = ideal + d + pad
          if (c1 < 0 || c1 + hop >= mono.length || t1 < 0 || t1 + hop >= mono.length) continue
          let dot = 0
          let en = 1e-9
          for (let i = 0; i < hop; i += 2) {
            const y = mono[c1 + i]
            dot += mono[t1 + i] * y
            en += y * y
          }
          const score = dot / Math.sqrt(en)
          if (score > fine) {
            fine = score
            fineD = d
          }
        }
        pos = ideal + fineD
      }
    }
    prev = pos
    // lay the grain down; the windows of neighbouring grains add up to one
    const o0 = (k - 1) * hop
    for (let c = 0; c < ch.length; c++) {
      const src = ch[c]
      const dst = out[c]
      for (let i = 0; i < N; i++) {
        const o = o0 + i
        const s = pos + i
        if (o < 0 || s < 0 || s >= n) continue
        dst[o] += src[s] * win[i]
      }
    }
  }
  return out.map((c) => c.subarray(0, outLen))
}
