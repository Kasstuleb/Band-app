/** Edit operations. Each one mutates a draft project inside store.update(). */
import { cutTakes } from './takes'
import { newPattern, newPlugin, patternClip } from './factory'
import { barBeats, beatsToSec, clipBeats, clipTempo, DRUM_NOTES, loopPhase, patternBeats, secToBeats, STEP, stepBeat, uid } from './time'
import type { AudioClip, Clip, ID, MidiClip, Note, Pattern, PatternClip, PluginState, Project, Track } from './types'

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

/** Write the rounds of a repeating region of notes out in full. It sounds the same, and each round can be changed by itself. */
export function unroll(c: MidiClip) {
  const loop = c.loop
  if (loop <= 0) return
  const out = (from: Note[]) => {
    const notes: Note[] = []
    for (let k = 0; k * loop < c.len; k++) for (const n of from) if (n.start < loop && n.start + k * loop < c.len) notes.push({ ...n, id: uid(), start: n.start + k * loop, len: Math.min(n.len, loop - n.start) })
    return notes
  }
  c.notes = out(c.notes)
  if (c.takes) c.takes = c.takes.map(out)
  c.loop = 0
}

/** Let a region of patterns begin this many beats into the round of its patterns: with the one that plays there, and as far into it. */
function enterChain(c: PatternClip, patterns: Pattern[], beats: number) {
  const chain = c.chain.length ? c.chain : [0]
  const long = (i: number) => (patterns[i] ? patternBeats(patterns[i]) : 0)
  const cycle = chain.reduce((a, i) => a + long(i), 0)
  if (cycle <= 0) return
  let t = ((beats % cycle) + cycle) % cycle
  if (cycle - t < 1e-6) t = 0
  let k = 0
  while (k < chain.length - 1 && t >= long(chain[k]) - 1e-6) t -= long(chain[k++])
  c.chain = [...chain.slice(k), ...chain.slice(0, k)]
  if (t > 1e-6) c.phase = t
  else delete c.phase
}

/**
 * Let what a region plays begin this many seconds later (or earlier): further into the file, or into the rounds when it
 * repeats. The rounds are counted on, not folded into the first, so that how far the start went can still be told.
 */
export function enterAudio(c: { offset: number; loop?: number; phase?: number }, sec: number) {
  if (c.loop) c.phase = (c.phase ?? 0) + sec
  else c.offset += sec
}

/** Switch the repeating of a region on (all of it repeats when it is drawn out longer) or off (it plays on from where it begins). */
export function setRepeat(c: MidiClip | AudioClip, on: boolean) {
  if (c.kind === 'audio') {
    if (!on) {
      const into = loopPhase(c)
      // the whole rounds that were trimmed away are no longer counted: neither in the take that plays, or it would seem to have been moved
      const k = c.take === undefined ? undefined : c.takes?.[c.take]
      if (k) k.phase = (k.phase ?? 0) - ((c.phase ?? 0) - into)
      c.offset += into
    }
    delete c.phase
  }
  c.loop = on ? c.len : 0
}

/** Move the start of a recording to a beat, from where it was in `was`: later cuts from its front, earlier brings back what lies before it. */
export function trimStart(c: AudioClip, was: AudioClip, to: number, bpm: number) {
  const tempo = clipTempo(was, bpm)
  let sec = beatsToSec(to - was.start, tempo)
  // there is nothing before the beginning of the file
  if (!was.loop) sec = Math.max(sec, -was.offset)
  c.start = was.start + secToBeats(sec, tempo)
  c.len = was.len - sec
  c.offset = was.offset
  c.phase = was.phase
  enterAudio(c, sec)
  if (!c.phase) delete c.phase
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
    // with the repeats written out both halves keep sounding the same
    unroll(c)
    right.loop = 0
    const before = (ns: Note[]) => ns.filter((n) => n.start < at - 1e-6).map((n) => ({ ...n, len: Math.min(n.len, at - n.start) }))
    const after = (ns: Note[]) => ns.filter((n) => n.start >= at - 1e-6).map((n) => ({ ...n, id: uid(), start: n.start - at }))
    right.notes = after(c.notes)
    c.notes = before(c.notes)
    if (c.takes) {
      right.takes = c.takes.map(after)
      c.takes = c.takes.map(before)
    }
    right.len = len - at
    c.len = at
  } else if (c.kind === 'pattern' && right.kind === 'pattern') {
    enterChain(right, f.track.patterns, (c.phase ?? 0) + at)
    right.len = len - at
    c.len = at
  } else if (c.kind === 'audio' && right.kind === 'audio') {
    const was = JSON.parse(JSON.stringify(c)) as AudioClip
    const sec = beatsToSec(at, clipTempo(c, p.bpm))
    enterAudio(right, sec)
    right.len = c.len - sec
    right.fadeIn = 0.005
    c.len = sec
    c.fadeOut = 0.005
    // each half keeps its own half of every take, so the best of each can be picked
    cutTakes(was, c, right, beat, p.bpm)
  }
  f.track.clips.push(right)
  return right.id
}

/** Split every region that a beat falls inside: on the given tracks, or on every track. Returns the new right-hand parts. */
export function splitAt(p: Project, beat: number, trackIds?: ID[]): ID[] {
  const out: ID[] = []
  for (const t of p.tracks) {
    if (trackIds && !trackIds.includes(t.id)) continue
    for (const c of [...t.clips]) {
      const r = splitClip(p, c.id, beat)
      if (r) out.push(r)
    }
  }
  return out
}

/**
 * Cut a region back to a beat inside it: 'start' drops what comes before the beat, 'end' what comes after.
 * Returns the id of the part that is kept (a new id when the start was dropped), or null when the beat is not inside.
 */
export function trimClip(p: Project, clipId: ID, beat: number, side: 'start' | 'end'): ID | null {
  const right = splitClip(p, clipId, beat)
  if (!right) return null
  deleteClip(p, side === 'start' ? clipId : right)
  return side === 'start' ? right : clipId
}

/** Remove a region and close the gap: everything later on its track moves left by the region's length. */
export function rippleDelete(p: Project, clipId: ID): boolean {
  const f = findClip(p, clipId)
  if (!f) return false
  const len = clipBeats(f.clip, p.bpm)
  const from = f.clip.start
  f.track.clips.splice(f.index, 1)
  for (const c of f.track.clips) if (c.start >= from + len - 1e-6) c.start = Math.max(0, c.start - len)
  return true
}

/** Slide a region along its track. */
export function nudgeClip(p: Project, clipId: ID, beats: number): boolean {
  const f = findClip(p, clipId)
  if (!f) return false
  const to = Math.max(0, f.clip.start + beats)
  if (to === f.clip.start) return false
  f.clip.start = to
  return true
}

/** Move a region to the nearest track above or below that can hold it. */
export function shiftClipTrack(p: Project, clipId: ID, dir: -1 | 1): ID | null {
  const f = findClip(p, clipId)
  if (!f) return null
  for (let i = p.tracks.indexOf(f.track) + dir; i >= 0 && i < p.tracks.length; i += dir) {
    const to = p.tracks[i]
    if (!compatible(f.clip, to)) continue
    f.track.clips.splice(f.index, 1)
    to.clips.push(f.clip)
    return to.id
  }
  return null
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
  if (c.kind === 'audio') c.len = beatsToSec(beats, clipTempo(c, bpm))
  else c.len = beats
}

/** Keep audio regions the same length in seconds when the tempo changes (they are stored in seconds already). */
export function audioBeats(c: Clip, bpm: number) {
  return c.kind === 'audio' ? secToBeats(c.len, clipTempo(c, bpm)) : c.len
}

/** Can this region live on this track? */
export function compatible(clip: Clip, t: Track): boolean {
  if (clip.kind === 'audio') return t.kind === 'audio'
  if (clip.kind === 'pattern') return t.kind === 'inst' && t.patterns.length > 0
  return t.kind === 'inst'
}

/** A copy of a track with fresh ids everywhere, automation re-pointed at the copied plugins. */
export function cloneTrack(t: Track): Track {
  const copy = JSON.parse(JSON.stringify(t)) as Track
  copy.id = uid()
  const ids = new Map<string, string>()
  for (const pl of [copy.inst, ...copy.fx]) {
    if (!pl) continue
    const nid = uid()
    ids.set(pl.id, nid)
    pl.id = nid
  }
  const fresh = (c: Clip | null) => {
    if (!c) return
    c.id = uid()
    if (c.kind === 'midi') for (const n of c.notes) n.id = uid()
  }
  copy.clips.forEach(fresh)
  copy.slots.forEach(fresh)
  for (const lane of copy.auto) {
    lane.id = uid()
    const sep = lane.target.indexOf(':')
    const who = lane.target.slice(0, sep)
    if (ids.has(who)) lane.target = ids.get(who)! + lane.target.slice(sep)
  }
  copy.arm = false
  copy.solo = false
  return copy
}

/** Insert a copy of a track right after it. Returns the copy's id. */
export function duplicateTrack(p: Project, id: ID): ID | null {
  const i = p.tracks.findIndex((t) => t.id === id)
  if (i < 0) return null
  const copy = cloneTrack(p.tracks[i])
  copy.name = /\bcopy( \d+)?$/.test(copy.name) ? copy.name : copy.name + ' copy'
  p.tracks.splice(i + 1, 0, copy)
  return copy.id
}

/** Automation of an effect that is no longer on the track moves nothing: it goes with the effect. */
export function dropLanes(t: Track) {
  const here = new Set(['mix', t.inst?.id, ...t.fx.map((f) => f.id)])
  if (t.auto.some((l) => !here.has(l.target.split(':')[0]))) t.auto = t.auto.filter((l) => here.has(l.target.split(':')[0]))
}

/** Move a track one place up or down. Buses stay below the other tracks. */
export function moveTrack(p: Project, id: ID, dir: -1 | 1): boolean {
  const i = p.tracks.findIndex((t) => t.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= p.tracks.length) return false
  if ((p.tracks[i].kind === 'bus') !== (p.tracks[j].kind === 'bus')) return false
  const [t] = p.tracks.splice(i, 1)
  p.tracks.splice(j, 0, t)
  return true
}

/** Put a copied region on a track at a beat. Returns the new region's id, or null if it does not fit there. */
export function pasteClip(p: Project, clip: Clip, trackId: ID, at: number): ID | null {
  const t = p.tracks.find((x) => x.id === trackId)
  if (!t || !compatible(clip, t)) return null
  const c = cloneClip(clip)
  c.start = Math.max(0, at)
  if (c.kind === 'pattern') c.chain = c.chain.map((i) => Math.min(i, t.patterns.length - 1))
  t.clips.push(c)
  return c.id
}

/**
 * The first beat on a drum track goes onto the timeline by itself: four bars
 * from the start, so that pressing play plays it. When it is the first thing
 * in the whole song, the loop is set round it, so it keeps going while it is
 * being built. Returns the new region's id, or null when the track already
 * has a beat region or something is in the way.
 */
export function placeFirstBeat(p: Project, t: Track, pattern: number): ID | null {
  if (t.kind !== 'inst' || !t.patterns.length || t.clips.some((c) => c.kind === 'pattern')) return null
  const len = barBeats(p) * 4
  if (t.clips.some((c) => c.start < len - 1e-6)) return null
  const first = !p.tracks.some((x) => x.clips.length > 0)
  const c = patternClip(0, len, [Math.min(Math.max(0, pattern), t.patterns.length - 1)])
  t.clips.push(c)
  if (first) p.loop = { on: true, start: 0, end: len }
  return c.id
}

/** Remove one of a track's drum patterns; regions and clips that played it play what is left. */
export function deletePattern(t: Track, index: number) {
  if (t.patterns.length < 2 || !t.patterns[index]) return
  t.patterns.splice(index, 1)
  const fix = (c: Clip | null) => {
    if (!c || c.kind !== 'pattern') return
    const chain = c.chain.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i))
    c.chain = chain.length ? chain : [0]
  }
  t.clips.forEach(fix)
  t.slots.forEach(fix)
}

/** A beat region as an ordinary region: every hit of its patterns becomes a note. */
export function patternToMidi(t: Track, c: Clip): Clip {
  if (c.kind !== 'pattern') return c
  const notes: Note[] = []
  const chain = c.chain.length ? c.chain : [0]
  let at = -(c.phase ?? 0)
  for (let k = 0; at < c.len - 1e-6 && k < 4096; k++) {
    const pat = t.patterns[chain[k % chain.length]]
    if (!pat) break
    for (let v = 0; v < pat.lanes.length; v++) {
      for (let s = 0; s < pat.steps; s++) {
        const vel = pat.lanes[v][s]
        const b = at + stepBeat(s, t.swing)
        if (vel > 0 && b > -1e-6 && b < c.len - 1e-6) notes.push({ id: uid(), start: b, len: STEP * 0.5, pitch: DRUM_NOTES[v] ?? 36, vel })
      }
    }
    at += patternBeats(pat)
  }
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  return { id: c.id, kind: 'midi', name: c.name, start: c.start, len: c.len, notes, loop: 0 }
}

/**
 * Give a track another instrument and keep its music. Notes stay notes. When a
 * drum machine becomes something else, its beat regions become ordinary regions
 * with the same hits as notes; when something becomes a drum machine it gets
 * empty patterns to fill. Automation of the old instrument's own knobs goes,
 * since those knobs are gone. Returns false when nothing changed.
 */
export function changeInstrument(t: Track, type: string, preset?: string): boolean {
  if (t.kind !== 'inst' || !t.inst || t.inst.type === type) return false
  const old = t.inst
  t.inst = newPlugin(type, preset)
  t.auto = t.auto.filter((l) => !l.target.startsWith(old.id + ':'))
  if (type === 'drums') {
    if (!t.patterns.length) t.patterns = ['A', 'B', 'C', 'D'].map((n) => newPattern(n))
  } else if (old.type === 'drums') {
    t.clips = t.clips.map((c) => patternToMidi(t, c))
    t.slots = t.slots.map((c) => (c ? patternToMidi(t, c) : c))
    t.patterns = []
    t.swing = 0
  }
  return true
}
