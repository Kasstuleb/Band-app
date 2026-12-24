/** Recording knob and fader moves into an automation lane. */
import type { AutoPoint } from './types'

/** Value of a list of points at a beat: linear between points, held outside. */
export function pointsAt(pts: AutoPoint[], beat: number): number {
  if (!pts.length) return 0.5
  if (beat <= pts[0].t) return pts[0].v
  const last = pts[pts.length - 1]
  if (beat >= last.t) return last.v
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].t > beat) {
      const a = pts[i - 1]
      const b = pts[i]
      return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (beat - a.t)) / (b.t - a.t)
    }
  }
  return last.v
}

/** Shortest gap between two points, in beats: room for a step without two points on one spot. */
export const STEP = 1 / 128

/**
 * Write the value `v` at beat `now` into a lane, as one step of a move that is
 * being recorded while the song plays.
 *
 * `from` is the beat of the previous write of the same move, or null when the
 * move begins here. Whatever the lane held between the two writes is replaced.
 * The value is then held for `ahead` beats, so that playback, which is already
 * reading the lane, hears the knob and not the old curve until the next write
 * arrives; after that stretch the old curve carries on untouched.
 */
export function writePoint(pts: AutoPoint[], from: number | null, now: number, v: number, ahead: number): AutoPoint[] {
  v = Math.min(1, Math.max(0, v))
  now = Math.max(0, now)
  const end = now + Math.max(ahead, 4 * STEP)
  const resume = pointsAt(pts, end)
  const out: AutoPoint[] = []
  if (from === null || from > now) {
    // the move begins: keep the old curve right up to this beat, then step to the new value
    const lead = now - STEP
    const before = pointsAt(pts, lead)
    for (const p of pts) if (p.t < lead) out.push(p)
    if (lead > 0 && Math.abs(before - v) > 1e-4) out.push({ t: lead, v: before })
  } else {
    for (const p of pts) if (p.t <= from) out.push(p)
    // A knob held still draws one flat line, and a steady turn one slope, not a row of points:
    // the last point goes when it sits on the line from the one before it to the new one.
    const n = out.length
    if (n >= 2 && out[n - 1].t === from && now > from) {
      const a = out[n - 2]
      const b = out[n - 1]
      const flat = Math.abs(b.v - v) < 1e-4 && Math.abs(a.v - v) < 1e-4
      const onLine = Math.abs(a.v + ((v - a.v) * (b.t - a.t)) / (now - a.t) - b.v) < 0.002
      if (flat || (onLine && b.t - a.t < 0.5 && b.t - a.t > 2 * STEP)) out.pop()
    }
  }
  while (out.length && out[out.length - 1].t >= now) out.pop()
  out.push({ t: now, v })
  if (Math.abs(resume - v) > 1e-4) {
    out.push({ t: end - STEP, v })
    out.push({ t: end, v: resume })
  }
  for (const p of pts) if (p.t > end) out.push(p)
  return out
}
