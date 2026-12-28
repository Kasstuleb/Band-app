/**
 * Audio that follows the tempo, and audio moved up or down in pitch. A region
 * that follows keeps its place and its length in beats; what the engine plays
 * for it is a copy of the audio, time-stretched and moved as the region asks,
 * with the region's seconds scaled to match.
 */
import { SAME } from './stretch'
import type { AudioClip, Clip, ID, Project, Track } from './types'

/** How much faster than recorded a region must play: 1 when it does not follow or the tempo is its own. */
export function stretchRatio(c: AudioClip, bpm: number): number {
  if (!c.follow || !c.bpm) return 1
  const r = Math.round((bpm / c.bpm) * 10000) / 10000
  return Math.abs(r - 1) < SAME ? 1 : Math.min(4, Math.max(0.25, r))
}

/** Id of the copy of an audio file that is stretched by this ratio and moved by this many half steps. */
export const stretchedId = (audioId: ID, ratio: number, semis = 0) => `${audioId}~${ratio.toFixed(4)}${semis ? `^${semis}` : ''}`
/** Is this the id of a stretched copy? */
export const isStretched = (id: ID) => id.includes('~')

/** The region as the engine must play it at this tempo. The same object comes back when nothing changes. */
export function playClip<T extends Clip | null>(c: T, bpm: number): T {
  if (!c || c.kind !== 'audio') return c
  const r = stretchRatio(c, bpm)
  const semis = c.semis ?? 0
  if (r === 1 && !semis) return c
  // the copy is in real seconds at the song's tempo, like any region that does not follow
  return { ...c, follow: false, semis: 0, audioId: stretchedId(c.audioId, r, semis), offset: c.offset / r, len: c.len / r, loop: c.loop / r, ...(c.phase ? { phase: c.phase / r } : {}), fadeIn: c.fadeIn / r, fadeOut: c.fadeOut / r }
}

const memo = new WeakMap<Track, { bpm: number; out: Track }>()

/** The track as the engine must play it. The same object comes back when no region on it is stretched. */
export function playTrack(t: Track, bpm: number): Track {
  const m = memo.get(t)
  if (m && m.bpm === bpm) return m.out
  let changed = false
  const clips = t.clips.map((c) => {
    const d = playClip(c, bpm)
    if (d !== c) changed = true
    return d
  })
  const slots = t.slots.map((c) => {
    const d = playClip(c, bpm)
    if (d !== c) changed = true
    return d
  })
  const out = changed ? { ...t, clips, slots } : t
  memo.set(t, { bpm, out })
  return out
}

/** The song as the engine must play it. */
export function playProject(p: Project): Project {
  let changed = false
  const tracks = p.tracks.map((t) => {
    const d = playTrack(t, p.bpm)
    if (d !== t) changed = true
    return d
  })
  return changed ? { ...p, tracks } : p
}

/** Does anything on this track follow the tempo? */
export const follows = (t: Track) => t.clips.some((c) => c.kind === 'audio' && c.follow && c.bpm) || t.slots.some((c) => c && c.kind === 'audio' && c.follow && c.bpm)

/** The copies a song needs at its tempo: id of the copy -> what to make it from. */
export function stretchesNeeded(p: Project): Map<ID, { audioId: ID; ratio: number; semis: number }> {
  const need = new Map<ID, { audioId: ID; ratio: number; semis: number }>()
  const see = (c: Clip | null) => {
    if (!c || c.kind !== 'audio') return
    const r = stretchRatio(c, p.bpm)
    const semis = c.semis ?? 0
    if (r !== 1 || semis) need.set(stretchedId(c.audioId, r, semis), { audioId: c.audioId, ratio: r, semis })
  }
  for (const t of p.tracks) {
    t.clips.forEach(see)
    t.slots.forEach(see)
  }
  return need
}

/** Switch following on or off. A region that has no tempo of its own yet takes the song's: it is in time as it stands. */
export function setFollow(c: AudioClip, on: boolean, songBpm: number) {
  if (on && !c.bpm) c.bpm = songBpm
  c.follow = on
}

/** Say that the played part of the audio is this many beats long, which gives its tempo, and follow the song. */
export function fitToBeats(c: AudioClip, beats: number) {
  const sec = c.loop > 0 ? Math.min(c.loop, c.len) : c.len
  if (sec <= 0 || beats <= 0) return
  c.bpm = Math.min(400, Math.max(20, Math.round(((beats * 60) / sec) * 1000) / 1000))
  c.follow = true
}
