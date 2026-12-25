/**
 * Finding the pitch of a single note in a stretch of sound, for the tuner.
 * The sound is compared with itself shifted along; the shift at which it
 * matches best is one cycle of the note. Low notes need a long stretch:
 * a bass's low E is 41 Hz, 24 ms a cycle.
 */
import { NOTE_NAMES } from './time'

/** The pitch in Hz of the note in `buf`, or 0 when there is no clear note. Looks between 30 Hz and 1200 Hz. */
export function detectPitch(buf: Float32Array, sr: number): number {
  const n = buf.length
  let energy = 0
  for (let i = 0; i < n; i++) energy += buf[i] * buf[i]
  if (energy / n < 1e-6) return 0
  const minLag = Math.floor(sr / 1200)
  const maxLag = Math.min(Math.floor(sr / 30), (n >> 1) - 1)
  const w = n - maxLag
  // the difference between the sound and itself, shifted by each lag (as in the YIN method), each divided by the running average so far
  const d = new Float32Array(maxLag + 1)
  let run = 0
  let best = -1
  d[0] = 1
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0
    for (let i = 0; i < w; i += 2) {
      const x = buf[i] - buf[i + lag]
      sum += x * x
    }
    run += sum
    d[lag] = run > 0 ? (sum * lag) / run : 1
  }
  // the first dip that is deep enough, followed down to its bottom: later, deeper dips are the same note counted twice
  for (let lag = minLag; lag < maxLag; lag++) {
    if (d[lag] < 0.15) {
      while (lag + 1 < maxLag && d[lag + 1] < d[lag]) lag++
      best = lag
      break
    }
  }
  if (best < 0) return 0
  // between whole samples: fit a curve through the bottom and its neighbours
  const a = d[best - 1], b = d[best], c = d[best + 1]
  const denom = a - 2 * b + c
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0
  return sr / (best + (shift > -1 && shift < 1 ? shift : 0))
}

/** The nearest note to a pitch, and how far off it is in cents (hundredths of a semitone; minus is flat). */
export function nearestNote(hz: number): { name: string; octave: number; cents: number; midi: number } {
  const exact = 69 + 12 * Math.log2(hz / 440)
  const midi = Math.round(exact)
  return { name: NOTE_NAMES[((midi % 12) + 12) % 12], octave: Math.floor(midi / 12) - 1, cents: Math.round((exact - midi) * 100), midi }
}
