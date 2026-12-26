/**
 * The strings view: an instrument laid out as strings and frets, played by touch or with a pen.
 * Only numbers here (which string is tuned to what, what a slide, a strum or a pen's pressure and lean come to);
 * the drawing and the touches are in ui/Strings.tsx.
 */
import type { PluginState } from './types'

/** What a string is made of, which is how it is drawn. */
export type Material = 'steel' | 'nickel' | 'bronze' | 'silver' | 'nylon' | 'flat' | 'gut' | 'light'

export interface Board {
  /** which instrument this is strung as; the look of the board goes by it */
  kind: 'nylon' | 'steel' | 'twelve' | 'mandolin' | 'electric' | 'bass' | 'upright' | 'harp' | 'banjo' | 'violin' | 'cello' | 'synth'
  /** said in the line under the strings */
  name: string
  /** the open strings as MIDI notes, from the bottom of the screen up (the low string first, as a player sees a guitar) */
  open: number[]
  /** what each string is made of and how thick it is drawn, in pixels */
  strings: [Material, number][]
  /** no frets: a smooth fingerboard, as on a violin or an upright bass */
  fretless?: boolean
  /** each string is a pair, as on a mandolin or a twelve-string guitar */
  pairs?: boolean
  /** a string that begins part of the way up the neck (a banjo's fifth): which one, and at which fret */
  short?: { string: number; from: number }
}

const B = (kind: Board['kind'], name: string, open: number[], strings: [Material, number][], more: Partial<Board> = {}): Board => ({ kind, name, open, strings, ...more })

const GUITAR = [40, 45, 50, 55, 59, 64]
const BOARDS = {
  nylon: B('nylon', 'Nylon guitar', GUITAR, [['silver', 4.4], ['silver', 3.7], ['silver', 3.1], ['nylon', 3.3], ['nylon', 2.9], ['nylon', 2.5]]),
  steel: B('steel', 'Steel-string guitar', GUITAR, [['bronze', 4.6], ['bronze', 3.8], ['bronze', 3.1], ['bronze', 2.5], ['steel', 1.8], ['steel', 1.4]]),
  twelve: B('twelve', 'Twelve-string guitar', GUITAR, [['bronze', 4.2], ['bronze', 3.5], ['bronze', 2.9], ['bronze', 2.4], ['steel', 1.7], ['steel', 1.4]], { pairs: true }),
  // written a fifth apart from G2: the mandolin sound itself plays an octave up
  mandolin: B('mandolin', 'Mandolin', [43, 50, 57, 64], [['bronze', 2.8], ['bronze', 2.2], ['steel', 1.6], ['steel', 1.3]], { pairs: true }),
  electric: B('electric', 'Electric guitar', GUITAR, [['nickel', 4], ['nickel', 3.3], ['nickel', 2.7], ['steel', 2], ['steel', 1.6], ['steel', 1.3]]),
  // written like a guitar's four low strings; the bass sounds themselves play an octave down
  bass: B('bass', 'Bass guitar', [40, 45, 50, 55], [['flat', 8], ['flat', 6.8], ['flat', 5.6], ['flat', 4.6]]),
  upright: B('upright', 'Upright bass', [40, 45, 50, 55], [['gut', 9], ['gut', 7.6], ['gut', 6.2], ['gut', 5]], { fretless: true }),
  // a harp has a string for every note of its scale and no frets at all: see harpNotes
  harp: B('harp', 'Harp', [], []),
  // the short fifth string, a high G that starts at the fifth fret, lies nearest the player's thumb
  banjo: B('banjo', 'Banjo', [67, 50, 55, 59, 62], [['steel', 1.4], ['bronze', 2.6], ['steel', 2], ['steel', 1.7], ['steel', 1.4]], { short: { string: 0, from: 5 } }),
  violin: B('violin', 'Violin', [55, 62, 69, 76], [['silver', 3.2], ['silver', 2.6], ['steel', 2], ['steel', 1.4]], { fretless: true }),
  // written an octave above where a cello sounds: the cello presets play an octave down
  cello: B('cello', 'Cello', [48, 55, 62, 69], [['silver', 4.8], ['silver', 4], ['silver', 3.2], ['silver', 2.5]], { fretless: true }),
  synth: B('synth', 'Synth strings', GUITAR, [['light', 2], ['light', 2], ['light', 2], ['light', 2], ['light', 2], ['light', 2]]),
} satisfies Record<Board['kind'], Board>

/** The models of the plucked instrument, in the order of engine/instruments/pluck.ts. */
const PLUCKED: Board['kind'][] = ['nylon', 'steel', 'electric', 'electric', 'bass', 'bass', 'upright', 'harp', 'banjo']

/**
 * How an instrument is strung, going by the sound it has now: each guitar, the basses, the harp and the banjo have
 * strings of their own, bowed strings are a violin or a cello, and everything else gets six strings of light.
 */
export function boardFor(inst: PluginState | null | undefined): Board {
  if (inst?.type === 'strings') return (inst.params.oct ?? 0) < 0 ? BOARDS.cello : BOARDS.violin
  if (inst?.type !== 'pluck') return BOARDS.synth
  const kind = PLUCKED[Math.round(inst.params.model ?? 1)] ?? 'steel'
  if (kind === 'steel' && (inst.params.double ?? 0) >= 0.5) return /mandolin/i.test(inst.preset) ? BOARDS.mandolin : BOARDS.twelve
  return BOARDS[kind]
}

/** The note a string plays at a fret (0 is the open string). A short string is open until the fret it begins at. */
export function stringNote(b: Board, open: number[], string: number, fret: number): number {
  const from = b.short && b.short.string === string ? b.short.from : 0
  return Math.min(127, open[string] + Math.max(0, fret - from))
}

const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] }

/**
 * The strings of a harp, lowest first: the notes of the song's key (C major when it has none) from the C, or the
 * key's own first note, of an octave. `mark` says which strings are coloured, as on a real harp, where every C is
 * red and every F dark: 'root' for the first note of the scale, 'fourth' for the fourth.
 */
export function harpNotes(count: number, octave: number, key?: { root: number; scale: string } | null): { note: number; mark: 'root' | 'fourth' | '' }[] {
  const scale = key?.scale === 'minor' ? SCALES.minor : SCALES.major
  const base = (octave + 1) * 12 + (key && key.scale !== 'own' ? key.root : 0)
  const out: { note: number; mark: 'root' | 'fourth' | '' }[] = []
  for (let i = 0; i < count; i++) {
    const note = base + 12 * Math.floor(i / 7) + scale[i % 7]
    if (note > 127) break
    out.push({ note, mark: i % 7 === 0 ? 'root' : i % 7 === 3 ? 'fourth' : '' })
  }
  return out
}

/** How many strings a harp gets across a width: one for every fingertip, five octaves at most. */
export function harpCount(width: number): number {
  return Math.max(8, Math.min(36, Math.floor(width / (width < 600 ? 31 : 40))))
}

/** Instruments whose notes can slide in pitch under a finger; on the others a slide steps from fret to fret. */
export const SLIDES = new Set(['pluck', 'strings', 'sampler', 'polysynth'])
/** Instruments whose held notes get louder and softer with the pressure of a pen. */
export const SWELLS = new Set(['strings', 'sampler'])

/** The open strings moved by whole octaves (octave 3 is where they are written), kept inside what MIDI can name. */
export function openStrings(b: Board, octave: number, frets: number): number[] {
  if (!b.open.length) return []
  let shift = (octave - 3) * 12
  while (shift > 0 && Math.max(...b.open) + shift + frets > 127) shift -= 12
  while (shift < 0 && Math.min(...b.open) + shift < 0) shift += 12
  return b.open.map((n) => n + shift)
}

/** How many frets fit beside the nut: wide enough each for a fingertip, twelve (an octave) at most. */
export function fretCount(width: number, nut: number): number {
  return Math.max(3, Math.min(12, Math.floor((width - nut) / 52)))
}

/** The fret under a point `x` pixels from the board's left edge: 0 is the open string (the nut). */
export function fretAt(x: number, nut: number, fretW: number, frets: number): number {
  if (x < nut) return 0
  return Math.max(1, Math.min(frets, 1 + Math.floor((x - nut) / fretW)))
}

/**
 * A slide of `d` frets along a string as a bend in semitones. A finger that rests near where it came down, or near
 * any whole fret from there, is in tune; between those the pitch moves smoothly.
 */
export function slideBend(d: number): number {
  const whole = Math.round(d)
  const part = d - whole
  const REST = 0.2
  const over = Math.abs(part) - REST
  return over <= 0 ? whole + 0 : whole + Math.sign(part) * (over / (0.5 - REST)) * 0.5
}

/** How hard a note is plucked (1..127) from a pen's pressure (0..1). A Pencil rarely reports more than two thirds. */
export function penVelocity(pressure: number): number {
  const p = Math.min(1, Math.max(0, pressure) * 1.6)
  return Math.max(1, Math.min(127, Math.round(24 + 103 * Math.pow(p, 0.8))))
}

/** How loud a held note is (0..1, 1 = as played) from a pen's pressure while it rests on the string. */
export function penSwell(pressure: number): number {
  return 0.25 + 0.75 * Math.min(1, Math.max(0, pressure) * 1.6)
}

/** How hard a string is plucked when a finger is drawn across it, from the finger's speed in pixels a millisecond. */
export function strumVelocity(speed: number): number {
  return Math.round(62 + 58 * Math.min(1, Math.max(0, speed) / 2.2))
}

/**
 * How far a pen is laid over, 0 (held as for writing, or more upright) to 1 (nearly flat), from the tilt a browser
 * reports in degrees along the screen's two directions. Held as for writing a pen leans about 35 to 45 degrees.
 */
export function penLean(tiltX: number, tiltY: number): number {
  const rad = Math.PI / 180
  const tx = Math.tan(Math.min(89, Math.abs(tiltX)) * rad)
  const ty = Math.tan(Math.min(89, Math.abs(tiltY)) * rad)
  // the angle between the pen and a line straight up from the screen
  const lean = Math.atan(Math.hypot(tx, ty)) / rad
  return Math.min(1, Math.max(0, (lean - 48) / 22))
}

/** The frets that carry a dot on a real fingerboard. */
export const INLAYS = [3, 5, 7, 9, 12]
