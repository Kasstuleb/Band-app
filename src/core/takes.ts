/**
 * Takes: the passes of a recording made while the song was looping, and recordings made one after another over the
 * same stretch of a track. Nothing here touches sound: it decides what a new recording does to what lay there.
 */
import { midiClip } from './factory'
import { cutHand } from './hand'
import { enterAudio, splitClip, unroll } from './ops'
import { beatsToSec, clipBeats, clipTempo, floorTo, secToBeats, uid } from './time'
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

/** The few milliseconds every region begins and ends with, so that it never clicks. */
const FADE = 0.005

/**
 * Write down in the takes of a region what has become of it since the last one was picked: where it was moved to,
 * how the one that plays was trimmed and faded, its level, its tempo and its pitch. A trim moves the start too, but not the
 * sound; only what moved the sound moves the other takes.
 */
function settle(c: AudioClip, songBpm: number) {
  const takes = c.takes
  // no take has been picked yet: the region says nothing about any of them
  const cur = c.take === undefined ? undefined : takes?.[c.take]
  if (!takes || !cur) return
  const moved = c.start - cur.start - secToBeats(c.offset + (c.phase ?? 0) - cur.offset - (cur.phase ?? 0), clipTempo(c, songBpm))
  if (Math.abs(moved) > 1e-6) for (const k of takes) k.start += moved
  cur.start = c.start
  cur.offset = c.offset
  cur.len = c.len
  if (c.loop > 0) cur.loop = c.loop
  else delete cur.loop
  if (c.phase) cur.phase = c.phase
  else delete cur.phase
  cur.fadeIn = c.fadeIn
  cur.fadeOut = c.fadeOut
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
  if (k.phase) c.phase = k.phase
  else delete c.phase
  c.fadeIn = k.fadeIn ?? FADE
  c.fadeOut = k.fadeOut ?? FADE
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
    if (cut < c.len - 0.05) {
      enterAudio(c, cut)
      c.len -= cut
    }
    c.start = 0
  }
}

/**
 * A region is being cut in two at a beat: `was` is the region as it was, `left` and `right` what becomes of it. Every
 * take is cut there too, so that each side has its own part of each of them and the best of both can be picked. One
 * that never reached a side is not a take of that side.
 */
export function cutTakes(was: AudioClip, left: AudioClip, right: AudioClip, beat: number, songBpm: number) {
  for (const c of [left, right]) {
    delete c.takes
    delete c.take
  }
  if (!was.takes || was.take === undefined || !was.takes[was.take]) return
  settle(was, songBpm)
  const a: Take[] = []
  const b: Take[] = []
  let ia = 0
  let ib = 0
  was.takes.forEach((k, i) => {
    const plays = i === was.take
    const sec = beatsToSec(beat - k.start, clipTempo({ ...was, bpm: k.bpm ?? was.bpm, follow: k.follow ?? was.follow }, songBpm))
    const inA = plays || sec > 0.05
    const inB = plays || sec < k.len - 0.05
    if (plays) {
      ia = a.length
      ib = b.length
    }
    if (inA) a.push(inB ? { ...k, len: sec, fadeOut: FADE } : { ...k })
    if (inB) {
      const r: Take = { ...k }
      if (inA) {
        enterAudio(r, sec)
        r.start = beat
        r.len = k.len - sec
        r.fadeIn = FADE
      }
      b.push(r)
    }
  })
  if (a.length > 1) {
    left.takes = a
    left.take = ia
  }
  if (b.length > 1) {
    right.takes = b
    right.take = ib
  }
}

const endOf = (c: AudioClip, bpm: number) => c.start + clipBeats(c, bpm)

/** How far (in beats) two recordings may begin or end apart and still count as the same stretch: nobody presses Record twice at the same instant. */
const NEAR = 0.5

/** Make a recording (with all its passes, if it went round a loop) a take of a region. It is the one that plays. */
function addTake(o: AudioClip, c: AudioClip, bpm: number) {
  const mine = (x: AudioClip, k: Take): Take => ({ ...k, audioId: k.audioId ?? x.audioId, gain: k.gain ?? x.gain, bpm: k.bpm ?? x.bpm, follow: k.follow ?? !!x.follow, semis: k.semis ?? x.semis ?? 0 })
  if (!o.takes?.length) {
    o.takes = [{ start: o.start, offset: o.offset, len: o.len }]
    o.take = 0
  }
  o.takes = o.takes.map((k) => mine(o, k))
  settle(o, bpm)
  const first = o.takes.length
  const more = c.takes?.length ? c.takes.map((k) => mine(c, k)) : [mine(c, { start: c.start, offset: c.offset, len: c.len })]
  o.takes.push(...more)
  setTake(o, first + (c.takes?.length ? (c.take ?? 0) : 0), bpm)
}

/**
 * Put a recording onto a track as takes of the regions it was made over (`under`, in the order they lie). Where the next
 * region begins it is cut, so each has its own part of it. Where it began or ended well inside a region, that region is
 * cut, so what was there before and after is still heard.
 */
function stack(p: Project, t: Track, c: AudioClip, under: AudioClip[]): { id: string; takes: number } {
  const get = (id: string | null) => t.clips.find((x): x is AudioClip => x.id === id && x.kind === 'audio')
  t.clips.push(c)
  let piece = c.id
  let id = c.id
  let most = 0
  let takes = 1
  for (let i = 0; i < under.length; i++) {
    const next = i + 1 < under.length ? splitClip(p, piece, under[i + 1].start) : null
    const mine = get(piece)!
    const s = mine.start
    const e = endOf(mine, p.bpm)
    let o = under[i]
    const long = endOf(o, p.bpm) - o.start
    const inside = s > o.start + NEAR
    if (inside) o = get(splitClip(p, o.id, s)) ?? o
    // one that began with the region and covers most of it is another go at the whole of it, let go early
    const again = i === 0 && Math.abs(s - under[i].start) <= NEAR && e - s >= long / 2
    // (where the next region begins before this one is over, the two are crossfaded: there is no rest to keep)
    if (endOf(o, p.bpm) > e + NEAR && !again && !next) splitClip(p, o.id, e)
    const lap = Math.min(e, endOf(o, p.bpm)) - Math.max(s, o.start)
    addTake(o, mine, p.bpm)
    t.clips.splice(t.clips.findIndex((x) => x.id === piece), 1)
    if (lap > most) {
      most = lap
      id = o.id
    }
    takes = Math.max(takes, o.takes!.length)
    if (!next) break
    piece = next
  }
  return { id, takes }
}

/**
 * A new recording `c` is ready to go onto track `t` (it is not on it yet). Puts it there the way `over` says, and
 * returns the id of the region that now plays it (most of it), and how many takes that has (1 when it stands alone).
 */
export function landAudio(p: Project, t: Track, c: AudioClip, over: RecOver): { id: string; takes: number } {
  const s = c.start
  const e = endOf(c, p.bpm)
  const under = t.clips.filter((o): o is AudioClip => o.kind === 'audio' && o.start < e - 0.05 && endOf(o, p.bpm) > s + 0.05)
  if (over === 'takes') {
    // one that is only brushed is left alone; of regions laid over one another it is a take of the one it covers most of
    const lap = (o: AudioClip) => Math.min(e, endOf(o, p.bpm)) - Math.max(s, o.start)
    const rows: AudioClip[] = []
    for (const o of under.sort((x, y) => x.start - y.start)) {
      if (lap(o) < Math.min(NEAR, 0.5 * Math.min(e - s, endOf(o, p.bpm) - o.start))) continue
      const last = rows[rows.length - 1]
      // a crossfade is not one laid over the other
      const over = last ? Math.min(endOf(last, p.bpm), endOf(o, p.bpm)) - o.start : 0
      if (!last || over <= Math.max(NEAR, 0.5 * Math.min(endOf(last, p.bpm) - last.start, endOf(o, p.bpm) - o.start))) rows.push(o)
      else if (lap(o) > lap(last)) rows[rows.length - 1] = o
    }
    if (rows.length) return stack(p, t, c, rows)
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
    c.take = c.takes.length - 1
    return c.takes.length
  }
  c.notes = sort([...rest, ...notes])
  return c.takes?.length ?? 1
}

/**
 * Notes that were just played on a track between `from` and `to` go into its regions of notes the way `over` says. Each
 * goes into the region it was played over. Those that run on past a region make it longer, as far as the next one; those
 * played where there is none get a new one. Returns the region most of them went to, and how many takes it has.
 */
export function landPlayed(t: Track, notes: Note[], from: number, to: number, over: RecOver, bar: number): { id: string; takes: number } | null {
  if (!notes.length) return null
  const there = t.clips.filter((c): c is MidiClip => c.kind === 'midi').sort((a, b) => a.start - b.start)
  const end = Math.max(to, ...notes.map((n) => n.start + n.len))
  const up = (beats: number) => Math.max(bar, Math.ceil(beats / bar - 1e-6) * bar)
  const holds = (c: MidiClip, b: number) => c.start <= b + 1e-6 && c.start + c.len > b
  const parts = new Map<MidiClip, Note[]>()
  const long = new Map(there.map((c) => [c, c.len]))
  let cur: MidiClip | null = null
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    // struck a hair before the region that starts here: it is the first note of that one
    const early = there.find((c) => c.start > n.start + 1e-6 && c.start - n.start < 0.1 && n.start + n.len > c.start + 0.1)
    if (early && (!cur || early.start >= cur.start + (long.get(cur) ?? 0) - 1e-6)) {
      cutHand(n, early.start - n.start)
      n.len -= early.start - n.start
      n.start = early.start
      cur = early
    } else if (!cur || !long.has(cur) || !(cur.start <= n.start + 1e-6 && cur.start + long.get(cur)! > n.start)) cur = there.find((c) => holds(c, n.start)) ?? cur
    if (!cur) {
      const at = floorTo(n.start, bar)
      cur = midiClip(at, 0, [], 'Take')
      t.clips.push(cur)
    }
    const list = parts.get(cur)
    if (list) list.push(n)
    else parts.set(cur, [n])
  }
  // where nothing new was played over a region, replacing still leaves nothing of the old
  if (over === 'replace') for (const c of there) if (!parts.has(c) && c.start < end && c.start + c.len > from) eraseNotes(c, from, end)
  let best = { id: '', takes: 1 }
  let most = 0
  for (const [c, ns] of parts) {
    const last = Math.max(...ns.map((n) => n.start + n.len))
    if (last > c.start + c.len + 1e-6) {
      const next = Math.min(Infinity, ...there.filter((o) => o !== c && o.start > c.start && o.start >= c.start + c.len - 1e-6 && o.start > ns[0].start).map((o) => o.start))
      c.len = Math.max(last - c.start, Math.min(up(last - c.start), next - c.start))
    }
    const takes = landNotes(c, ns.map((n) => ({ ...n, start: n.start - c.start })), from, end, over)
    if (ns.length > most) {
      most = ns.length
      best = { id: c.id, takes: best.takes }
    }
    best.takes = Math.max(best.takes, takes)
  }
  return best
}

/** Switch a region of notes to another of its takes. What was changed by hand in the one that plays is kept with it. */
export function setNoteTake(c: MidiClip, i: number) {
  if (!c.takes || !c.takes[i]) return
  const cur = c.take ?? c.takes.length - 1
  if (c.takes[cur]) c.takes[cur] = c.notes.map((n) => ({ ...n }))
  c.take = i
  c.notes = c.takes[i].map((n) => ({ ...n, id: uid() }))
}
