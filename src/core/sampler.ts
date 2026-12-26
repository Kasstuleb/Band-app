/** Sampler zones: creating, slicing and finding the hits in a recording. */
import { uid } from './time'
import type { SamplerData, SamplerZone } from './types'

/** The lowest key slices are laid out from (C1, where drum pads start). */
export const SLICE_KEY = 36
export const MAX_SLICES = 64

/** One sample across the whole keyboard, at its recorded pitch on middle C. */
export function newZone(audioId: string, name: string, dur: number): SamplerZone {
  return { id: uid(), name, audioId, root: 60, lo: 0, hi: 127, start: 0, end: dur, loop: false, loopStart: 0, loopEnd: dur, gain: 1, tune: 0 }
}

/** The sound a new sampler starts with. scripts/make_starter.ts makes the file and says where its loop is. */
export const STARTER_ID = 'snd-soft-strings'
export const starterZone = (): SamplerZone => ({ ...newZone(STARTER_ID, 'Soft strings', 4), loop: true, loopStart: 1.5, loopEnd: 3.9 })

export const zonesOf = (d: unknown): SamplerZone[] => (d as SamplerData | undefined)?.zones ?? []

/** Cut the span [from, to] at the given times: one zone per piece, on consecutive keys, each at its recorded pitch. */
export function sliceAt(z: SamplerZone, cuts: number[], from = z.start, to = z.end, firstKey = SLICE_KEY): SamplerZone[] {
  const pts = [from, ...cuts.filter((c) => c > from + 0.005 && c < to - 0.005).sort((a, b) => a - b), to].slice(0, MAX_SLICES + 1)
  const out: SamplerZone[] = []
  for (let i = 0; i < pts.length - 1 && firstKey + i <= 127; i++) {
    const key = firstKey + i
    out.push({ ...z, id: uid(), name: `Slice ${i + 1}`, root: key, lo: key, hi: key, start: pts[i], end: i === pts.length - 2 ? to : pts[i + 1], loop: false, loopStart: pts[i], loopEnd: pts[i + 1], tune: 0 })
  }
  return out
}

/** Cut into n equal pieces. */
export function sliceEven(z: SamplerZone, n: number, from = z.start, to = z.end, firstKey = SLICE_KEY): SamplerZone[] {
  const cuts: number[] = []
  for (let i = 1; i < n; i++) cuts.push(from + ((to - from) * i) / n)
  return sliceAt(z, cuts, from, to, firstKey)
}

/**
 * Find where sounds start (drum hits, plucked notes): moments where the level
 * jumps well above what it was just before. Returns times in seconds.
 * `sens` 0..1: higher finds more.
 */
export function findHits(ch: Float32Array, sr: number, from = 0, to = ch.length / sr, sens = 0.5, max = MAX_SLICES - 1): number[] {
  const hop = Math.max(1, Math.round(sr * 0.004))
  const i0 = Math.max(0, Math.round(from * sr))
  const i1 = Math.min(ch.length, Math.round(to * sr))
  const n = Math.floor((i1 - i0) / hop)
  if (n < 4) return []
  const env = new Float32Array(n)
  let top = 0
  for (let k = 0; k < n; k++) {
    let pk = 0
    const b = i0 + k * hop
    for (let i = b; i < b + hop; i++) {
      const v = ch[i] < 0 ? -ch[i] : ch[i]
      if (v > pk) pk = v
    }
    env[k] = pk
    if (pk > top) top = pk
  }
  if (top <= 0) return []
  const ratio = 4 - sens * 2.6 // how many times louder than the level before
  const floor = top * (0.2 - sens * 0.17)
  const gap = Math.round(0.07 / (hop / sr)) // at least 70 ms between hits
  const hits: number[] = []
  let slow = env[0]
  let last = -gap
  for (let k = 1; k < n; k++) {
    const v = env[k]
    if (v > floor && v > slow * ratio && k - last >= gap) {
      // step back to where the rise began
      let j = k
      while (j > 0 && j > k - 3 && env[j - 1] < env[j] * 0.5) j--
      hits.push((i0 + j * hop) / sr)
      last = k
      if (hits.length >= max) break
    }
    // the level "before": follows drops quickly, rises slowly
    slow = v < slow ? slow + (v - slow) * 0.35 : slow + (v - slow) * 0.08
  }
  return hits
}
