/** Edit operations. Each one mutates a draft project inside store.update(). */
import { barBeats, beatsToSec, clipBeats, patternBeats, secToBeats, uid } from './time'
import type { Clip, ID, Note, PluginState, Project, Track } from './types'

export function findClip(p: Project, clipId: ID | null): { track: Track; clip: Clip; index: number } | null {
  if (!clipId) return null
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId)
    if (index >= 0) return { track, clip: track.clips[index], index }
  }
  return null
}

/** A launcher slot clip, addressed as "slot:trackId:index". */
export function findSlot(p: Project, key: string | null): { track: Track; clip: Clip; index: number } | null {
  if (!key || !key.startsWith('slot:')) return null
  const [, trackId, idx] = key.split(':')
  const track = p.tracks.find((t) => t.id === trackId)
  const clip = track?.slots[Number(idx)]
  return track && clip ? { track, clip, index: Number(idx) } : null
}

/** Clip on the timeline or in a launcher slot. */
export function anyClip(p: Project, key: string | null) {
  return findClip(p, key) ?? findSlot(p, key)
}

export function findPlugin(p: Project, trackId: ID, pluginId: ID): PluginState | null {
  if (trackId === 'master') return p.master.fx.find((f) => f.id === pluginId) ?? null
  const t = p.tracks.find((x) => x.id === trackId)
  if (!t) return null
  if (t.inst && t.inst.id === pluginId) return t.inst
  return t.fx.find((f) => f.id === pluginId) ?? null
}

export function fxList(p: Project, trackId: ID): PluginState[] | null {
  if (trackId === 'master') return p.master.fx
  return p.tracks.find((x) => x.id === trackId)?.fx ?? null
}

export function removeTrack(p: Project, id: ID) {
  p.tracks = p.tracks.filter((t) => t.id !== id)
  for (const t of p.tracks) {
    t.sends = t.sends.filter((s) => s.bus !== id)
    if (t.out === id) t.out = null
  }
}

/** Fresh ids for a copied clip and its notes. */
export function cloneClip<T extends Clip>(c: T): T {
  const copy = JSON.parse(JSON.stringify(c)) as T
  copy.id = uid()
  if (copy.kind === 'midi') for (const n of copy.notes) n.id = uid()
  return copy
}

export function duplicateClip(p: Project, clipId: ID): ID | null {
  const f = findClip(p, clipId)
  if (!f) return null
  const copy = cloneClip(f.clip)
  copy.start = f.clip.start + clipBeats(f.clip, p.bpm)
  f.track.clips.push(copy)
  return copy.id
}

export function deleteClip(p: Project, clipId: ID) {
  const f = findClip(p, clipId)
  if (f) f.track.clips.splice(f.index, 1)
}

/** Split a region at a beat. Returns the id of the right-hand part. */
export function splitClip(p: Project, clipId: ID, beat: number): ID | null {
  const f = findClip(p, clipId)
  if (!f) return null
  const c = f.clip
  const len = clipBeats(c, p.bpm)
  const at = beat - c.start
  if (at <= 0.01 || at >= len - 0.01) return null
  const right = cloneClip(c)
  right.start = beat
  if (c.kind === 'midi' && right.kind === 'midi') {
    if (c.loop > 0) {
      // bake the repeats so both halves keep sounding the same
      const notes: Note[] = []
      for (let k = 0; k * c.loop < c.len; k++) for (const n of c.notes) if (n.start < c.loop && n.start + k * c.loop < c.len) notes.push({ ...n, id: uid(), start: n.start + k * c.loop, len: Math.min(n.len, c.loop - n.start) })
      c.notes = notes
      c.loop = 0
      right.loop = 0
    }
    right.notes = c.notes.filter((n) => n.start >= at - 1e-6).map((n) => ({ ...n, id: uid(), start: n.start - at }))
    c.notes = c.notes.filter((n) => n.start < at - 1e-6).map((n) => ({ ...n, len: Math.min(n.len, at - n.start) }))
    right.len = len - at
    c.len = at
  } else if (c.kind === 'pattern' && right.kind === 'pattern') {
    // rotate the chain so the right half continues where the left stopped
    const chain = c.chain.length ? c.chain : [0]
    let cycle = 0
    for (const ci of chain) cycle += f.track.patterns[ci] ? patternBeats(f.track.patterns[ci]) : 0
    if (cycle > 0) {
      let t = at % cycle
      let k = 0
      while (k < chain.length) {
        const pl = f.track.patterns[chain[k]] ? patternBeats(f.track.patterns[chain[k]]) : 0
        if (t < pl - 1e-6) break
        t -= pl
        k++
      }
      right.chain = [...chain.slice(k % chain.length), ...chain.slice(0, k % chain.length)]
    }
    right.len = len - at
    c.len = at
  } else if (c.kind === 'audio' && right.kind === 'audio') {
    const sec = beatsToSec(at, p.bpm)
    right.offset = c.offset + (c.loop > 0 ? sec % c.loop : sec)
    right.len = c.len - sec
    right.fadeIn = 0.005
    c.len = sec
    c.fadeOut = 0.005
  }
  f.track.clips.push(right)
  return right.id
}

/** Move note starts (and optionally ends) onto a grid. */
export function quantizeNotes(notes: Note[], grid: number, ids: Set<ID> | null, strength = 1) {
  if (grid <= 0) return
  for (const n of notes) {
    if (ids && ids.size && !ids.has(n.id)) continue
    const q = Math.round(n.start / grid) * grid
    n.start = Math.max(0, n.start + (q - n.start) * strength)
  }
  notes.sort((a, b) => a.start - b.start)
}

/** Length of the audible content of the project in beats, rounded up to a bar, at least `min` bars. */
export function timelineBeats(p: Project, minBars = 32): number {
  let end = 0
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + clipBeats(c, p.bpm))
  const bar = barBeats(p)
  return Math.max(minBars * bar, (Math.ceil(end / bar) + 8) * bar)
}

/** Set a region's length from beats, whatever its kind. */
export function setClipBeats(c: Clip, beats: number, bpm: number) {
  if (c.kind === 'audio') c.len = beatsToSec(beats, bpm)
  else c.len = beats
}

/** Keep audio regions the same length in seconds when the tempo changes (they are stored in seconds already). */
export function audioBeats(c: Clip, bpm: number) {
  return c.kind === 'audio' ? secToBeats(c.len, bpm) : c.len
}
