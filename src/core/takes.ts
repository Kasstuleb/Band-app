/** Takes: the passes of a recording made while the song was looping. */
import { beatsToSec } from './time'
import type { AudioClip, Take } from './types'

/**
 * Cut one continuous recording into takes, one for each pass through the loop.
 *
 * total     seconds recorded
 * lat       seconds by which the recording lags what was heard (latency)
 * recBeat   beat at which the first recorded sample was played
 * loop      the loop that was running
 *
 * Returns an empty list when the recording never came round the loop.
 */
export function splitTakes(total: number, lat: number, recBeat: number, loop: { start: number; end: number }, bpm: number): Take[] {
  if (recBeat >= loop.end - 1e-6 || loop.end <= loop.start) return []
  const first = beatsToSec(loop.end - recBeat, bpm)
  const pass = beatsToSec(loop.end - loop.start, bpm)
  // less than a quarter of a second into the second pass is a late stop, not a take
  if (total - lat < first + 0.25) return []
  const takes: Take[] = [{ start: recBeat, offset: lat, len: first }]
  for (let o = lat + first; o < total - 0.05; o += pass) takes.push({ start: loop.start, offset: o, len: Math.min(pass, total - o) })
  return takes
}

/** The take to hear first: the last one that ran at least half the loop, since the very last pass is usually cut short by Stop. */
export function pickTake(takes: Take[], pass: number): number {
  for (let i = takes.length - 1; i >= 0; i--) if (takes[i].len >= pass * 0.5) return i
  let best = 0
  for (let i = 1; i < takes.length; i++) if (takes[i].len > takes[best].len) best = i
  return best
}

/** Switch a region to another of its takes. A region that was moved on the timeline stays moved. */
export function setTake(c: AudioClip, i: number) {
  const takes = c.takes
  if (!takes || !takes[i]) return
  const cur = takes[c.take ?? 0]
  const shift = cur ? c.start - cur.start : 0
  c.take = i
  c.start = Math.max(0, takes[i].start + shift)
  c.offset = takes[i].offset
  c.len = takes[i].len
  c.loop = 0
}
