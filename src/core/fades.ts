/**
 * A region's own volume, its fade in and fade out, and crossfades between two
 * regions that overlap. Audio regions keep their fades in seconds of audio,
 * note and beat regions in beats; everything here speaks beats.
 */
import { beatsToSec, clipBeats, clipTempo, secToBeats } from './time'
import type { Clip, ID, Project, Track } from './types'

export const clipGain = (c: Clip) => (c.kind === 'audio' ? c.gain : (c.gain ?? 1))

export function setClipGain(c: Clip, gain: number) {
  const g = Math.max(0, Math.min(4, gain))
  if (c.kind === 'audio') c.gain = g
  else if (Math.abs(g - 1) < 1e-4) delete c.gain
  else c.gain = g
}

/** A region's fades in beats. */
export function clipFades(c: Clip, bpm: number): { in: number; out: number } {
  if (c.kind === 'audio') {
    const t = clipTempo(c, bpm)
    // the few milliseconds every audio region has against clicks are not a fade anyone asked for
    return { in: c.fadeIn > 0.011 ? secToBeats(c.fadeIn, t) : 0, out: c.fadeOut > 0.011 ? secToBeats(c.fadeOut, t) : 0 }
  }
  return { in: c.fadeIn ?? 0, out: c.fadeOut ?? 0 }
}

/** Set one fade of a region, in beats. The two fades together never take more than the region. */
export function setClipFade(c: Clip, which: 'in' | 'out', beats: number, bpm: number) {
  const len = clipBeats(c, bpm)
  const other = clipFades(c, bpm)[which === 'in' ? 'out' : 'in']
  const b = Math.max(0, Math.min(beats, len - other))
  if (c.kind === 'audio') {
    const sec = Math.max(0.005, beatsToSec(b, clipTempo(c, bpm)))
    if (which === 'in') c.fadeIn = sec
    else c.fadeOut = sec
    return
  }
  const key = which === 'in' ? 'fadeIn' : 'fadeOut'
  if (b < 1e-4) delete c[key]
  else c[key] = b
}

export interface Blend {
  /** the region that is heard first and fades out */
  a: Clip
  ta: Track
  /** the region that fades in over it */
  b: Clip
  tb: Track
  /** how long they overlap, in beats */
  overlap: number
}

/**
 * The region a given region can be blended with: one that overlaps it in
 * time, where one of the two starts first and ends inside the other. A region
 * on the same track is preferred, then the nearest track, then the longest
 * overlap. Two note regions on one track cannot be blended: one instrument
 * plays them both.
 */
export function blendPartner(p: Project, clipId: ID | null): Blend | null {
  let st: Track | undefined
  let s: Clip | undefined
  let si = -1
  p.tracks.forEach((t, i) => {
    const c = t.clips.find((x) => x.id === clipId)
    if (c) {
      st = t
      s = c
      si = i
    }
  })
  if (!s || !st) return null
  const s0 = s.start
  const s1 = s0 + clipBeats(s, p.bpm)
  let best: Blend | null = null
  let bestScore = -Infinity
  p.tracks.forEach((t, i) => {
    if (t.kind === 'bus') return
    for (const c of t.clips) {
      if (c === s) continue
      if (t === st && c.kind !== 'audio') continue
      const c0 = c.start
      const c1 = c0 + clipBeats(c, p.bpm)
      const overlap = Math.min(s1, c1) - Math.max(s0, c0)
      if (overlap < 0.02) continue
      // one must lead and the other outlast it; a region wholly inside another has no "across"
      const sFirst = s0 < c0 - 1e-6 && s1 < c1 - 1e-6
      const cFirst = c0 < s0 - 1e-6 && c1 < s1 - 1e-6
      if (!sFirst && !cFirst) continue
      const score = (t === st ? 1000 : 0) - Math.abs(i - si) * 10 + Math.min(overlap, 9)
      if (score > bestScore) {
        bestScore = score
        best = sFirst ? { a: s!, ta: st!, b: c, tb: t, overlap } : { a: c, ta: t, b: s!, tb: st!, overlap }
      }
    }
  })
  return best
}

/** Blend a region with the one that overlaps it: the first fades out and the second in, over exactly the overlap. */
export function crossfade(p: Project, clipId: ID | null): Blend | null {
  const x = blendPartner(p, clipId)
  if (!x) return null
  // clear the other fade first if it would not leave room
  const fit = (c: Clip, which: 'in' | 'out') => {
    const f = clipFades(c, p.bpm)
    const len = clipBeats(c, p.bpm)
    if (f[which === 'in' ? 'out' : 'in'] > len - x.overlap) setClipFade(c, which === 'in' ? 'out' : 'in', Math.max(0, len - x.overlap), p.bpm)
    setClipFade(c, which, x.overlap, p.bpm)
  }
  fit(x.a, 'out')
  fit(x.b, 'in')
  return x
}

/** Decibels for people: "+2.5 dB", "-6 dB", "silent". */
export function gainText(g: number): string {
  if (g <= 0.0011) return 'silent'
  const db = 20 * Math.log10(g)
  const r = Math.round(db * 10) / 10
  return `${r > 0 ? '+' : ''}${r === 0 ? 0 : r} dB`
}
