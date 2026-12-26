/**
 * The strings view: an instrument laid out as strings and frets, played by touch or with a pen.
 * Only numbers here (which string is tuned to what, what a slide, a strum or a pen's pressure and lean come to);
 * the drawing and the touches are in ui/Strings.tsx.
 */
import type { PluginState } from './types'

export interface Tuning {
  /** what the board is strung as, said in the hint under it */
  name: string
  /** the open strings as MIDI notes, lowest first */
  open: number[]
}

const GUITAR: Tuning = { name: 'Guitar', open: [40, 45, 50, 55, 59, 64] }
/** Written like a guitar's four low strings; the bass sounds themselves play an octave down. */
const BASS: Tuning = { name: 'Bass', open: [40, 45, 50, 55] }
const VIOLIN: Tuning = { name: 'Violin', open: [55, 62, 69, 76] }

/** The models of the plucked instrument that are basses (see engine/instruments/pluck.ts). */
const BASS_MODELS = [4, 5, 6]

/** How an instrument is strung: a bass has four strings in fourths, bowed strings four in fifths, the rest a guitar's six. */
export function tuningFor(inst: PluginState | null | undefined): Tuning {
  if (inst?.type === 'pluck' && BASS_MODELS.includes(Math.round(inst.params.model ?? 1))) return BASS
  if (inst?.type === 'strings') return VIOLIN
  return GUITAR
}

/** Instruments whose notes can slide in pitch under a finger; on the others a slide steps from fret to fret. */
export const SLIDES = new Set(['pluck', 'strings', 'sampler', 'polysynth'])
/** Instruments whose held notes get louder and softer with the pressure of a pen. */
export const SWELLS = new Set(['strings', 'sampler'])

/** The open strings moved by whole octaves (octave 3 is where they are written), kept inside what MIDI can name. */
export function openStrings(t: Tuning, octave: number, frets: number): number[] {
  let shift = (octave - 3) * 12
  while (shift > 0 && t.open[t.open.length - 1] + shift + frets > 127) shift -= 12
  while (shift < 0 && t.open[0] + shift < 0) shift += 12
  return t.open.map((n) => n + shift)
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
