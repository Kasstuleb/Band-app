/**
 * Takes: the passes of a recording made while the song was looping, and recordings made one after another over the
 * same stretch of a track. Nothing here touches sound: it decides what a new recording does to what lay there.
 */
import { splitClip } from './ops'
import { beatsToSec, clipBeats, uid } from './time'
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
  // the level given to the take that is playing is kept with it
  if (cur && cur.gain !== undefined) cur.gain = c.gain
  c.take = i
  c.start = Math.max(0, takes[i].start + shift)
  c.offset = takes[i].offset
  c.len = takes[i].len
  c.loop = 0
  // a take recorded at another time has a file, a level and a tempo of its own
  if (takes[i].audioId) c.audioId = takes[i].audioId
  if (takes[i].gain !== undefined) c.gain = takes[i].gain
  if (takes[i].bpm !== undefined) c.bpm = takes[i].bpm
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
      const mine = (x: AudioClip, k: Take): Take => ({ ...k, audioId: k.audioId ?? x.audioId, gain: k.gain ?? x.gain, bpm: k.bpm ?? x.bpm })
      if (!best.takes?.length) {
        best.takes = [mine(best, { start: best.start, offset: best.offset, len: best.len })]
        best.take = 0
      } else best.takes = best.takes.map((k) => mine(best, k))
      const first = best.takes.length
      const more = c.takes?.length ? c.takes.map((k) => mine(c, k)) : [mine(c, { start: c.start, offset: c.offset, len: c.len })]
      best.takes.push(...more)
      setTake(best, first + (c.takes?.length ? (c.take ?? 0) : 0))
      return { id: best.id, takes: best.takes.length }
    }
  }
  if (over === 'replace') {
    // cut what lies under it at both ends, and take the piece between away
    for (const o of under) {
      let mid = o.id
      if (o.start < s - 1e-6) mid = splitClip(p, o.id, s) ?? ''
      if (!mid) continue
      const m = t.clips.find((x) => x.id === mid)
      if (m && m.kind === 'audio' && endOf(m, p.bpm) > e + 1e-6) splitClip(p, mid, e)
      const i = t.clips.findIndex((x) => x.id === mid)
      if (i >= 0) t.clips.splice(i, 1)
    }
  }
  t.clips.push(c)
  return { id: c.id, takes: c.takes?.length ?? 1 }
}

/**
 * Notes that were just played, between `from` and `to` (beats in the song), go into region `c` the way `over` says.
 * `notes` are timed from the start of the region. Returns how many takes the region has now.
 */
export function landNotes(c: MidiClip, notes: Note[], from: number, to: number, over: RecOver): number {
  const a = from - c.start
  const b = to - c.start
  const inSpan = (n: Note) => n.start < b - 1e-6 && n.start + n.len > a + 1e-6
  const sort = (ns: Note[]) => ns.sort((x, y) => x.start - y.start)
  if (over === 'layer' || !c.notes.some(inSpan)) {
    c.notes.push(...notes)
    sort(c.notes)
    return c.takes?.length ?? 1
  }
  const rest = c.notes.filter((n) => !inSpan(n))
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
