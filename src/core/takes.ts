/**
 * Takes: the passes of a recording made while the song was looping, and recordings made one after another over the
 * same stretch of a track. Nothing here touches sound: it decides what a new recording does to what lay there.
 */
import { splitClip, unroll } from './ops'
import { beatsToSec, clipBeats, clipTempo, secToBeats, uid } from './time'
import { AUDIO_REACH } from './transpose'
import type { AudioClip, MidiClip, Note, Project, Take, Track } from './types'

/**
 * What a new recording does to a recording it lands on.
 *   takes    both are kept as takes of one region; the new one plays, the others are a tap away
 *   replace  the new one takes the place of what lay under it
 *   layer    notes are added to the notes that were there; sound is laid over sound (as a tape would not, but a looper does)
 */
export type RecOver = 'takes' | 'replace' | 'layer'
export const REC_OVER: RecOver[] = ['takes', 'replace', 'layer']
/** With the loop on: go round and round, or stop by itself where the loop ends. */
export type RecLoop = 'round' | 'once'

/** The song jumped from one beat to another while it was being recorded: once for every time the loop came round. */
export interface Wrap {
  from: number
  to: number
}

/**
 * Cut one continuous recording into takes, one for each pass through the loop.
 *
 * total     seconds recorded
 * lat       seconds by which the recording lags what was heard (latency)
 * recBeat   beat at which the first recorded sample was played
 * wraps     every time the loop came round while it ran
 *
 * Returns an empty list when the recording never came round the loop.
 */
export function splitTakes(total: number, lat: number, recBeat: number, wraps: Wrap[], bpm: number): Take[] {
  const takes: Take[] = []
  let start = recBeat
  let o = lat
  for (const w of wraps) {
    const len = beatsToSec(w.from - start, bpm)
    if (len > 0) takes.push({ start, offset: o, len })
    o += len
    start = w.to
  }
  // less than a quarter of a second into the second pass is a late stop, not a take
  if (!takes.length || (takes.length === 1 && total - o < 0.25)) return []
  if (o < total - 0.05) takes.push({ start, offset: o, len: total - o })
  return takes
}

/** The take to hear first: the last one that ran at least half the loop, since the very last pass is usually cut short by Stop. */
export function pickTake(takes: Take[], pass: number): number {
  for (let i = takes.length - 1; i >= 0; i--) if (takes[i].len >= pass * 0.5) return i
  let best = 0
  for (let i = 1; i < takes.length; i++) if (takes[i].len > takes[best].len) best = i
  return best
}

/**
 * Write down in the takes of a region what has become of it since the last one was picked: where it was moved to,
 * how the one that plays was trimmed, its level, its tempo and its pitch. A trim moves the start too, but not the
 * sound; only what moved the sound moves the other takes.
 */
function settle(c: AudioClip, songBpm: number) {
  const takes = c.takes
  // no take has been picked yet: the region says nothing about any of them
  const cur = c.take === undefined ? undefined : takes?.[c.take]
  if (!takes || !cur) return
  const moved = c.start - cur.start - secToBeats(c.offset - cur.offset, clipTempo(c, songBpm))
  if (Math.abs(moved) > 1e-6) for (const k of takes) k.start += moved
  cur.start = c.start
  cur.offset = c.offset
  cur.len = c.len
  if (c.loop > 0) cur.loop = c.loop
  else delete cur.loop
  if (cur.gain !== undefined) cur.gain = c.gain
  if (cur.bpm !== undefined) cur.bpm = c.bpm
  // following the tempo, and a move up or down, were asked of the region: they hold for all its takes
  const semis = (c.semis ?? 0) - (cur.semis ?? 0)
  for (const k of takes) {
    if (k.semis !== undefined && cur.semis !== undefined && k !== cur) k.semis = Math.max(-AUDIO_REACH, Math.min(AUDIO_REACH, k.semis + semis))
    if (k.follow !== undefined) k.follow = !!c.follow
  }
  if (cur.semis !== undefined) cur.semis = c.semis ?? 0
}

/** Switch a region to another of its takes. A region that was moved on the timeline stays moved. */
export function setTake(c: AudioClip, i: number, songBpm: number) {
  const k = c.takes?.[i]
  if (!k) return
  settle(c, songBpm)
  c.take = i
  c.start = k.start
  c.offset = k.offset
  c.len = k.len
  c.loop = k.loop ?? 0
  // a take recorded at another time has a file, a level, a tempo and a pitch of its own
  if (k.audioId) c.audioId = k.audioId
  if (k.gain !== undefined) c.gain = k.gain
  if (k.bpm !== undefined) c.bpm = k.bpm
  if (k.follow !== undefined) c.follow = k.follow
  if (k.semis) c.semis = k.semis
  else if (k.semis === 0) delete c.semis
  if (c.start < 0) {
    // the region was moved so far to the left that this take would begin before the song: that much of it is left out
    const tempo = clipTempo(c, songBpm)
    const cut = beatsToSec(-c.start, tempo)
    if (!c.loop && cut < c.len - 0.05) {
      c.offset += cut
      c.len -= cut
    }
    c.start = 0
  }
}

const endOf = (c: AudioClip, bpm: number) => c.start + clipBeats(c, bpm)

/**
 * A new recording `c` is ready to go onto track `t` (it is not on it yet). Puts it there the way `over` says, and
 * returns the id of the region that now plays it, and how many takes that region has (1 when it stands alone).
 */
export function landAudio(p: Project, t: Track, c: AudioClip, over: RecOver): { id: string; takes: number } {
  const s = c.start
  const e = endOf(c, p.bpm)
  const under = t.clips.filter((o): o is AudioClip => o.kind === 'audio' && o.start < e - 0.05 && endOf(o, p.bpm) > s + 0.05)
  if (over === 'takes' && under.length) {
    // a take of the region it lies on most: it has to cover half of it, or half of itself, to be the same stretch
    let best = under[0]
    let most = 0
    for (const o of under) {
      const lap = Math.min(e, endOf(o, p.bpm)) - Math.max(s, o.start)
      if (lap > most) {
        most = lap
        best = o
      }
    }
    if (most >= 0.5 * Math.min(e - s, endOf(best, p.bpm) - best.start)) {
      const mine = (x: AudioClip, k: Take): Take => ({ ...k, audioId: k.audioId ?? x.audioId, gain: k.gain ?? x.gain, bpm: k.bpm ?? x.bpm, follow: k.follow ?? !!x.follow, semis: k.semis ?? x.semis ?? 0 })
      if (!best.takes?.length) {
        best.takes = [{ start: best.start, offset: best.offset, len: best.len }]
        best.take = 0
      }
      best.takes = best.takes.map((k) => mine(best, k))
      settle(best, p.bpm)
      const first = best.takes.length
      const more = c.takes?.length ? c.takes.map((k) => mine(c, k)) : [mine(c, { start: c.start, offset: c.offset, len: c.len })]
      best.takes.push(...more)
      setTake(best, first + (c.takes?.length ? (c.take ?? 0) : 0), p.bpm)
      return { id: best.id, takes: best.takes.length }
    }
  }
  if (over === 'replace') {
    // cut what lies under it at both ends, and take the piece between away
    for (const o of under) {
      let mid = o.id
      // (one that begins a hair before it has nothing to leave, and goes whole)
      if (o.start < s - 1e-6) mid = splitClip(p, o.id, s) ?? o.id
      const m = t.clips.find((x) => x.id === mid)
      if (m && m.kind === 'audio' && endOf(m, p.bpm) > e + 1e-6) splitClip(p, mid, e)
      const i = t.clips.findIndex((x) => x.id === mid)
      if (i >= 0) t.clips.splice(i, 1)
    }
  }
  t.clips.push(c)
  return { id: c.id, takes: c.takes?.length ?? 1 }
}

/** The notes of a region without those in a stretch of it. One that begins before the stretch and rings into it ends where the stretch begins. */
function without(notes: Note[], a: number, b: number): Note[] {
  const out: Note[] = []
  for (const n of notes) {
    if (n.start >= b - 1e-6 || n.start + n.len <= a + 1e-6) out.push(n)
    else if (a - n.start >= 0.1) out.push({ ...n, len: a - n.start })
  }
  return out
}

/** Take away what a region of notes plays between two beats of the song. */
export function eraseNotes(c: MidiClip, from: number, to: number) {
  if (to - c.start > c.loop) unroll(c)
  c.notes = without(c.notes, from - c.start, to - c.start)
}

/**
 * Notes that were just played, between `from` and `to` (beats in the song), go into region `c` the way `over` says.
 * `notes` are timed from the start of the region. Returns how many takes the region has now.
 */
export function landNotes(c: MidiClip, notes: Note[], from: number, to: number, over: RecOver): number {
  // a region that repeats plays only its first round: notes played over a later one need that round to be there
  if (c.loop > 0 && notes.some((n) => n.start >= c.loop - 1e-6)) unroll(c)
  const a = from - c.start
  const b = to - c.start
  const sort = (ns: Note[]) => ns.sort((x, y) => x.start - y.start)
  if (over === 'layer' || !c.notes.some((n) => n.start < b - 1e-6 && n.start + n.len > a + 1e-6)) {
    c.notes.push(...notes)
    sort(c.notes)
    return c.takes?.length ?? 1
  }
  const rest = without(c.notes, a, b)
  if (over === 'takes') {
    // the region as it was is a take; the region with the new notes in place of the old is another, and plays
    if (!c.takes?.length) c.takes = [c.notes.map((n) => ({ ...n }))]
    else c.takes[c.take ?? c.takes.length - 1] = c.notes.map((n) => ({ ...n }))
    c.notes = sort([...rest, ...notes])
    c.takes.push(c.notes.map((n) => ({ ...n })))
    if (c.takes.length > 8) c.takes.splice(0, c.takes.length - 8)
    c.take = c.takes.length - 1
    return c.takes.length
  }
  c.notes = sort([...rest, ...notes])
  return c.takes?.length ?? 1
}

/** Switch a region of notes to another of its takes. What was changed by hand in the one that plays is kept with it. */
export function setNoteTake(c: MidiClip, i: number) {
  if (!c.takes || !c.takes[i]) return
  const cur = c.take ?? c.takes.length - 1
  if (c.takes[cur]) c.takes[cur] = c.notes.map((n) => ({ ...n }))
  c.take = i
  c.notes = c.takes[i].map((n) => ({ ...n, id: uid() }))
}
