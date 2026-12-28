/**
 * Wind instruments: which ones there are, what each can reach, and the numbers behind the view they are played on
 * (which valves or keys are down for a note, where a trombone's slide is, how a finger's height becomes breath).
 * The sound itself is in engine/instruments/winds.ts, the drawing and the touches in ui/Winds.tsx.
 */
import type { PluginState } from './types'

export type Family = 'trumpet' | 'trombone' | 'horn' | 'sax' | 'flute' | 'clarinet' | 'oboe'

export interface Horn {
  /** as it is called in the list of instruments */
  name: string
  /** short, for the switch above the playing view */
  short: string
  /** how it is drawn and fingered */
  family: Family
  /** the lowest and highest note it sounds (MIDI), as a good player reaches them */
  lo: number
  hi: number
  /** how many semitones the written note lies above the sounding one (a B flat trumpet reads a tone higher) */
  written: number
}

const H = (name: string, short: string, family: Family, lo: number, hi: number, written: number): Horn => ({ name, short, family, lo, hi, written })

/** In the order of the Instrument parameter. New ones go at the end: songs store the number. */
export const HORNS: Horn[] = [
  H('Trumpet', 'Trumpet', 'trumpet', 52, 86, 2),
  H('Flugelhorn', 'Flugelhorn', 'trumpet', 52, 80, 2),
  H('Trombone', 'Trombone', 'trombone', 40, 74, 0),
  H('French horn', 'Horn', 'horn', 36, 77, 7),
  H('Soprano sax', 'Soprano', 'sax', 56, 87, 2),
  H('Alto sax', 'Alto sax', 'sax', 49, 80, 9),
  H('Tenor sax', 'Tenor sax', 'sax', 44, 76, 14),
  H('Baritone sax', 'Bari sax', 'sax', 36, 69, 21),
  H('Flute', 'Flute', 'flute', 60, 96, 0),
  H('Clarinet', 'Clarinet', 'clarinet', 50, 91, 2),
  H('Oboe', 'Oboe', 'oboe', 58, 91, 0),
  H('Bassoon', 'Bassoon', 'oboe', 34, 72, 0),
]

export const M_TRUMPET = 0, M_FLUGEL = 1, M_TROMBONE = 2, M_HORN = 3, M_SOPRANO = 4, M_ALTO = 5, M_TENOR = 6, M_BARI = 7, M_FLUTE = 8, M_CLARINET = 9, M_OBOE = 10, M_BASSOON = 11

/** How a note begins, ends and is coloured: the options of the instrument's parameters, in their order. */
export const STARTS = ['As played', 'Soft', 'Tongued', 'Accent', 'Scoop', 'Rip']
export const ENDS = ['Natural', 'Short', 'Fall', 'Doit', 'Fade']
export const TONES = ['Clean', 'Breathy', 'Growl', 'Flutter']
export const MUTES = ['Open', 'Harmon', 'Cup', 'Straight']
export const S_AUTO = 0, S_SOFT = 1, S_TONGUE = 2, S_ACCENT = 3, S_SCOOP = 4, S_RIP = 5
export const E_NATURAL = 0, E_SHORT = 1, E_FALL = 2, E_DOIT = 3, E_FADE = 4

/** What each choice does, said to the player. */
export const START_HINTS = ['Soft keys start softly, hard ones with an accent', 'Breathed in gently, with no tongue', 'A clean "ta"', 'A hard "TA" that settles back', 'Slides up into the note from below', 'Tears up into the note from well below']
export const END_HINTS = ['Simply stops', 'Cut off with the tongue', 'Drops away downwards as it fades', 'Lifts upwards as it fades', 'Dies away on the breath']
export const TONE_HINTS = ['The plain sound', 'Soft and airy, more breath than tone', 'A rasp, sung into the horn', 'A rolled R through the note']
export const MUTE_HINTS = ['No mute', 'The thin, close, metallic mute of cool jazz ballads', 'Soft and covered', 'Bright and nasal']

/** The wind instrument a track plays, or null when it is something else. */
export function hornOf(inst: PluginState | null | undefined): Horn | null {
  if (inst?.type !== 'winds') return null
  return HORNS[Math.round(inst.params.model ?? 0)] ?? HORNS[0]
}

export const isBrass = (h: Horn) => h.family === 'trumpet' || h.family === 'trombone' || h.family === 'horn'

/**
 * Breath: how hard a note is blown, 0 to 1, from how hard its key was struck (1..127). Used by the sound and by the
 * playing view, which turns a finger's height into both.
 */
export function breathOf(vel: number): number {
  const v = Math.min(1, Math.max(0, vel / 127))
  return 0.16 + 0.84 * Math.pow(v, 1.15)
}

/** The velocity (1..127) for a finger at height `h` on a note strip: 0 at the bottom (a whisper), 1 at the top (full). */
export function heightVelocity(h: number): number {
  const x = Math.min(1, Math.max(0, h))
  return Math.max(1, Math.min(127, Math.round(14 + 113 * x)))
}

/** Breath from a pen's pressure (0..1) as a velocity; a Pencil rarely reports more than two thirds. */
export function penBreath(pressure: number): number {
  return heightVelocity(Math.pow(Math.min(1, Math.max(0, pressure) * 1.5), 0.8))
}

/** What to tell the sound when breath changes while a note is held: its breath now, as a share of what it began with. */
export function pressFor(velNow: number, velStart: number): number {
  return breathOf(velNow) / breathOf(velStart)
}

/** Sent as the `press` of a touch to end a note in a way of its own, whatever the instrument is set to. */
export const END_FALL = -1
export const END_DOIT = -2

/**
 * A finger that leaves a note with a flick: downwards for a fall, upwards for a doit. `vyDown` is its speed down the
 * screen over its last moments, in pixels a millisecond (half a pixel a millisecond is a quick, deliberate flick).
 */
export function flickEnd(vyDown: number): number | null {
  if (vyDown > 0.5) return END_FALL
  if (vyDown < -0.5) return END_DOIT
  return null
}

// ---------------------------------------------------------------- fingerings

/** Valves pressed for each semitone above the written F sharp below middle C (trumpet, flugelhorn), as bits 1, 2, 4. */
const VALVES = [7, 5, 6, 3, 1, 2, 0, 7, 5, 6, 3, 1, 2, 0, 6, 3, 1, 2, 0, 3, 1, 2, 0, 1, 2, 0, 6, 3, 1, 2, 0, 3, 1, 2, 0, 1, 2, 0]

/** Which of a trumpet's three valves are down for a sounding note. */
export function valves(h: Horn, note: number): [boolean, boolean, boolean] {
  const i = note + h.written - 54
  const v = VALVES[Math.max(0, Math.min(VALVES.length - 1, i))]
  return [!!(v & 1), !!(v & 2), !!(v & 4)]
}

/** French horn in F, the usual fingering of its F side, for each written semitone from the C below middle C. */
const HORN_VALVES = [0, 7, 5, 6, 3, 1, 2, 0, 6, 3, 1, 2, 0, 3, 1, 2, 0, 1, 2, 0, 6, 3, 1, 2, 0]
export function hornValves(h: Horn, note: number): [boolean, boolean, boolean] {
  const i = (((note + h.written - 48) % 24) + 24) % 24
  const v = HORN_VALVES[i]
  return [!!(v & 1), !!(v & 2), !!(v & 4)]
}

/** Slide positions (1 = right in, 7 = right out) for each semitone from the E two octaves below middle C upwards. */
const SLIDE = [7, 6, 5, 4, 3, 2, 1, 7, 6, 5, 4, 3, 2, 1, 5, 4, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 3, 2, 3, 2, 1, 2, 1, 2, 1]

/**
 * Where a trombone's slide is for a note: 1 to 7, and between whole positions while a note is sliding.
 * A semitone lower is one position further out.
 */
export function slidePosition(note: number): number {
  const lowE = 40
  const f = Math.max(0, Math.min(SLIDE.length - 1, note - lowE))
  const i = Math.floor(f)
  const part = f - i
  if (part < 1e-6) return SLIDE[i]
  // between two notes: on from the lower one's position if the next lies further in, else back from the upper one's
  const up = SLIDE[Math.min(SLIDE.length - 1, i + 1)]
  return up < SLIDE[i] ? SLIDE[i] - part : Math.max(1, up + (1 - part))
}

/**
 * The keys of a woodwind as they are drawn: three for the left hand, three for the right, the octave (or register)
 * key under the left thumb, and the little-finger keys for sharps and the lowest notes.
 */
export interface Fingering {
  /** the six main keys, top of the instrument first: true = closed */
  holes: boolean[]
  /** the octave or register key */
  octave: boolean
  /** a side or little-finger key helps this note (a sharp, a flat, or one of the lowest notes) */
  side: boolean
  low: boolean
}

/** For each semitone above the note with all six fingers down: which of them stay down, and whether a side key helps. */
const SIX: [string, boolean][] = [
  ['111111', false], // D
  ['111111', true], // E flat
  ['111110', false], // E
  ['111100', false], // F
  ['111010', false], // F sharp
  ['111000', false], // G
  ['111000', true], // G sharp
  ['110000', false], // A
  ['100000', true], // B flat
  ['100000', false], // B
  ['010000', false], // C
  ['000000', false], // C sharp
]

/**
 * A woodwind's fingering for a sounding note. Saxophones, flutes and oboes repeat their fingers an octave up with the
 * octave key (a flute by blowing harder); a clarinet repeats a twelfth up with its register key.
 */
export function fingering(h: Horn, note: number): Fingering {
  const w = note + h.written
  // the written note that takes all six fingers: D for sax, flute and oboe; G (low register) for a clarinet
  if (h.family === 'clarinet') {
    const six = 55
    let d = w - six
    let octave = false
    if (d >= 19) {
      // the clarion register: the same fingers a twelfth higher
      d -= 19
      octave = true
    }
    if (d >= 12) d = 11 // the throat notes, all fingers off
    if (d < 0) return { holes: [true, true, true, true, true, true], octave, side: true, low: true }
    const [bits, side] = SIX[Math.min(11, d)]
    return { holes: [...bits].map((c) => c === '1'), octave, side, low: false }
  }
  const six = h.family === 'oboe' && h.name === 'Bassoon' ? 43 : 62
  let d = w - six
  let octave = false
  while (d >= 12) {
    d -= 12
    octave = true
  }
  if (d < 0) return { holes: [true, true, true, true, true, true], octave: false, side: d < -1, low: true }
  const [bits, side] = SIX[d]
  // the open C sharp is the top of the first octave; above it the octave key is on
  return { holes: [...bits].map((c) => c === '1'), octave, side, low: false }
}

// ---------------------------------------------------------------- the notes of the playing view

const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] }

export interface Strip {
  note: number
  /** the first note of the song's key, a note of its scale, or one outside it */
  kind: 'root' | 'scale' | 'out'
  /** a black key of the piano */
  sharp: boolean
}

/** How many note strips fit across a width: each wide enough for a fingertip. */
export function stripCount(width: number): number {
  return Math.max(8, Math.min(30, Math.floor(width / (width < 600 ? 34 : 46))))
}

/**
 * The notes laid out across the playing view, low on the left: every semitone, or only the notes of the song's key,
 * starting from `from` and never past what the instrument reaches (`hi`).
 */
export function strips(count: number, from: number, hi: number, inKey: boolean, key?: { root: number; scale: string } | null): Strip[] {
  const root = key && key.scale !== 'own' ? key.root : 0
  const scale = key?.scale === 'minor' ? SCALES.minor : SCALES.major
  const out: Strip[] = []
  for (let note = Math.max(0, from); note <= Math.min(127, hi) && out.length < count; note++) {
    const deg = (((note - root) % 12) + 12) % 12
    const within = scale.includes(deg)
    if (inKey && !within) continue
    out.push({ note, kind: deg === 0 ? 'root' : within ? 'scale' : 'out', sharp: [1, 3, 6, 8, 10].includes(note % 12) })
  }
  return out
}

/** The lowest note shown for an octave setting (3 = the instrument's own low end), kept inside what it can play. */
export function firstNote(h: Horn, octave: number, shown: number, inKey: boolean): number {
  const span = inKey ? Math.ceil((shown * 12) / 7) : shown
  const top = Math.max(h.lo, h.hi - span + 1)
  return Math.max(h.lo, Math.min(top, h.lo + (octave - 3) * 12))
}
