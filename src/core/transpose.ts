/**
 * Moving music up and down: one region, everything on a track, a stretch of the song on every track, or the whole
 * song. Notes move by half steps, or by steps of a key; recordings are played higher or lower (see follow.ts).
 * Drums stay as they are: on a drum track another key is another drum, not a higher note.
 */
import { anyClip, splitAt } from './ops'
import { funBoard, padZones } from './playable'
import { clipEnd, NOTE_NAMES } from './time'
import type { Clip, ID, Note, Project, Track } from './types'

/** A recording can go this many half steps either way. */
export const AUDIO_REACH = 12

/** What is moved: the selected region, its whole track, everything between the loop's ends, or the song. */
export type Scope = 'region' | 'track' | 'loop' | 'song'

export interface Key {
  /** 0 = C ... 11 = B */
  root: number
  minor: boolean
}

/** Can the music on this track be moved up and down at all? Drums and one-sound-per-key samplers cannot. */
export const movable = (t: Track) => t.kind === 'audio' || (t.kind === 'inst' && t.inst?.type !== 'drums' && !padZones(t.inst) && !funBoard(t.inst))

const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]

/** The note so many steps of the key away. A note outside the key stays as far from its neighbour below as it was. */
export function stepInKey(pitch: number, steps: number, key: Key): number {
  const scale = key.minor ? MINOR : MAJOR
  const rel = pitch - key.root
  const oct = Math.floor(rel / 12)
  const pc = rel - oct * 12
  let d = 0
  while (d < 6 && scale[d + 1] <= pc) d++
  const to = oct * 7 + d + steps
  const o = Math.floor(to / 7)
  return key.root + o * 12 + scale[to - o * 7] + (pc - scale[d])
}

export const keyName = (k: Key) => `${NOTE_NAMES[k.root]} ${k.minor ? 'minor' : 'major'}`

// how much each note of the scale is heard in a major and in a minor key (Krumhansl and Kessler's measurements)
const HEARD_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const HEARD_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

/** The key some notes are most likely in: the one whose notes they use most, the long ones counting for more. */
export function guessKey(notes: Pick<Note, 'pitch' | 'len'>[]): Key {
  const used = new Array<number>(12).fill(0)
  for (const n of notes) used[n.pitch % 12] += Math.min(4, Math.max(0.1, n.len))
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / 12
  const mu = mean(used)
  let best: Key = { root: 0, minor: false }
  let top = -Infinity
  for (const minor of [false, true]) {
    const heard = minor ? HEARD_MINOR : HEARD_MAJOR
    const mh = mean(heard)
    for (let root = 0; root < 12; root++) {
      let dot = 0
      for (let i = 0; i < 12; i++) dot += (used[(root + i) % 12] - mu) * (heard[i] - mh)
      if (dot > top + 1e-9) {
        top = dot
        best = { root, minor }
      }
    }
  }
  return best
}

/** The regions a scope covers. With 'loop', only those that touch the stretch between the loop's ends. */
export function clipsIn(p: Project, scope: Scope, clipKey: string | null, trackId: ID | null): { track: Track; clip: Clip }[] {
  if (scope === 'region') {
    const f = anyClip(p, clipKey)
    return f && movable(f.track) ? [{ track: f.track, clip: f.clip }] : []
  }
  const out: { track: Track; clip: Clip }[] = []
  for (const track of p.tracks) {
    if (!movable(track) || (scope === 'track' && track.id !== trackId)) continue
    for (const clip of track.clips) {
      if (scope === 'loop' && (clip.start >= p.loop.end - 1e-6 || clipEnd(clip, p.bpm) <= p.loop.start + 1e-6)) continue
      out.push({ track, clip })
    }
    // clips in the launcher belong to the track and the song, but to no place on the timeline
    if (scope !== 'loop') for (const clip of track.slots) if (clip) out.push({ track, clip })
  }
  return out
}

export type Move = { semis: number } | { steps: number; key: Key }

/** Why a move cannot be made: nothing there to move, a note or a recording would go out of reach, or a recording asked to move in a key. */
export type Refusal = 'nothing' | 'reach' | 'audio'

/**
 * Move everything in a scope. It is all or nothing: if one note would fall off the end of the keyboard nothing
 * moves, so chords and tunes always keep their shape. Returns null when it was done, or why it was not.
 */
export function transpose(p: Project, scope: Scope, clipKey: string | null, trackId: ID | null, move: Move): Refusal | null {
  const found = clipsIn(p, scope, clipKey, trackId).filter(({ clip }) => clip.kind === 'audio' || (clip.kind === 'midi' && clip.notes.length > 0))
  if (!found.length) return 'nothing'
  const to = (pitch: number) => ('semis' in move ? pitch + move.semis : stepInKey(pitch, move.steps, move.key))
  for (const { clip } of found) {
    if (clip.kind === 'audio') {
      if (!('semis' in move)) return 'audio'
      if (Math.abs((clip.semis ?? 0) + move.semis) > AUDIO_REACH) return 'reach'
    } else if (clip.kind === 'midi' && clip.notes.some((n) => to(n.pitch) < 0 || to(n.pitch) > 127)) return 'reach'
  }
  let clips = found
  if (scope === 'loop') {
    // a region that sticks out of the stretch is cut at its edge, so that only what is inside moves
    const ids = [...new Set(found.map((f) => f.track.id))]
    splitAt(p, p.loop.start, ids)
    splitAt(p, p.loop.end, ids)
    clips = clipsIn(p, scope, clipKey, trackId)
  }
  for (const { clip } of clips) {
    if (clip.kind === 'midi') {
      for (const n of clip.notes) n.pitch = to(n.pitch)
      // the takes that are not playing go along; a note of theirs that would leave the keyboard stays at its end
      for (const take of clip.takes ?? []) for (const n of take) n.pitch = Math.max(0, Math.min(127, to(n.pitch)))
    }
    else if (clip.kind === 'audio' && 'semis' in move) {
      const s = (clip.semis ?? 0) + move.semis
      if (s) clip.semis = s
      else delete clip.semis
    }
  }
  // the whole song in another key: what follows the song's key goes with it
  if (scope === 'song' && 'semis' in move) {
    const turn = (root: number) => (((Math.round(root) + move.semis) % 12) + 12) % 12
    if (p.key) p.key.root = turn(p.key.root)
    for (const fx of [...p.tracks.map((t) => t.fx), p.master.fx]) for (const f of fx) if (f.type === 'harmony' || f.type === 'ring') f.params.key = turn(f.params.key ?? 0)
  }
  return null
}
