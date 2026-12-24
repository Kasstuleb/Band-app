/**
 * Catching a clip-launcher performance on the timeline: while recording, every
 * stretch of time a launched clip played for becomes a region there, so that it
 * can be edited, mixed down and exported like anything else.
 */
import { cloneClip, setClipBeats, splitClip } from './ops'
import { clipBeats } from './time'
import type { ID, Project, Track } from './types'

/** A launched clip that played from one beat to another. */
export interface Played {
  id: ID
  slot: number
  from: number
  to: number
}

/** Keeps track of which launched clips are playing while a recording runs. */
export class Capture {
  private open = new Map<ID, { slot: number; from: number }>()
  private done: Played[] = []

  clear() {
    this.open.clear()
    this.done = []
  }
  /** A track switched to a clip (slot >= 0) or stopped its clip (slot < 0) at a beat. */
  launched(id: ID, slot: number, beat: number) {
    const o = this.open.get(id)
    if (o) {
      this.done.push({ id, slot: o.slot, from: o.from, to: beat })
      this.open.delete(id)
    }
    if (slot >= 0) this.open.set(id, { slot, from: beat })
  }
  /** The song's loop jumped back: what is playing goes on from the loop's start. */
  wrapped(from: number, to: number) {
    for (const [id, o] of this.open) {
      this.done.push({ id, slot: o.slot, from: o.from, to: from })
      o.from = to
    }
  }
  /** The recording ended at this beat. Returns everything that played, in the order it happened. */
  finish(beat: number): Played[] {
    for (const [id, o] of this.open) this.done.push({ id, slot: o.slot, from: o.from, to: beat })
    const all = this.done.filter((s) => s.to - s.from > 0.05)
    this.clear()
    return all
  }
}

/** Empty a stretch of a track's timeline: regions inside go, regions that reach in are cut at the edge. */
export function clearRange(p: Project, t: Track, from: number, to: number) {
  for (const c of [...t.clips]) {
    const a = c.start
    const b = c.start + clipBeats(c, p.bpm)
    if (b <= from + 0.011 || a >= to - 0.011) continue
    let id = c.id
    if (a < from - 0.011) id = splitClip(p, id, from) ?? id
    if (b > to + 0.011) splitClip(p, id, to)
    const i = t.clips.findIndex((x) => x.id === id)
    if (i >= 0) t.clips.splice(i, 1)
  }
}

/**
 * Write what was played onto the timeline. A later stretch replaces an earlier
 * one where they overlap (the last pass round a loop is the one that stays).
 * Returns the number of regions made.
 */
export function writePlayed(p: Project, played: Played[]): number {
  let made = 0
  for (const s of played) {
    const t = p.tracks.find((x) => x.id === s.id)
    const src = t?.slots[s.slot]
    if (!t || !src) continue
    const beats = s.to - s.from
    clearRange(p, t, s.from, s.to)
    const c = cloneClip(src)
    c.start = s.from
    // a launched clip goes round and round: on the timeline that is a region that loops
    const once = clipBeats(src, p.bpm)
    if (c.kind === 'midi' && src.kind === 'midi') {
      c.loop = beats > once + 1e-6 ? src.len : 0
      c.len = beats
    } else if (c.kind === 'audio' && src.kind === 'audio') {
      c.loop = beats > once + 1e-6 ? src.len : 0
      delete c.takes
      delete c.take
      setClipBeats(c, beats, p.bpm)
    } else c.len = beats
    t.clips.push(c)
    made++
  }
  return made
}
