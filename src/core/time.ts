import type { Clip, Pattern, Project } from './types'

let counter = 0
export function uid(): string {
  counter = (counter + 1) % 1679616
  return Date.now().toString(36).slice(-6) + counter.toString(36).padStart(2, '0') + Math.random().toString(36).slice(2, 6)
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** Beats (quarter notes) in one bar. */
export const barBeats = (p: { sigNum: number; sigDen: number }) => (p.sigNum * 4) / p.sigDen
/** Beats in one metronome click. */
export const clickBeats = (p: { sigDen: number }) => 4 / p.sigDen
export const samplesPerBeat = (sr: number, bpm: number) => (sr * 60) / bpm
export const beatsToSec = (b: number, bpm: number) => (b * 60) / bpm
export const secToBeats = (s: number, bpm: number) => (s * bpm) / 60

export const snapTo = (beat: number, grid: number) => (grid > 0 ? Math.round(beat / grid) * grid : beat)
export const floorTo = (beat: number, grid: number) => (grid > 0 ? Math.floor(beat / grid + 1e-9) * grid : beat)

/**
 * The tempo that turns an audio region's seconds into beats: the song's, or the
 * region's own when it follows the song (it then keeps its length in beats
 * whatever the song's tempo is).
 */
export const clipTempo = (c: Clip, bpm: number) => (c.kind === 'audio' && c.follow && c.bpm ? c.bpm : bpm)

/** How far into its repeating stretch a recording begins, in seconds: from 0 up to the length of the stretch. */
export function loopPhase(c: { loop?: number; phase?: number }): number {
  if (!c.loop || !c.phase) return 0
  const ph = ((c.phase % c.loop) + c.loop) % c.loop
  return c.loop - ph < 1e-6 ? 0 : ph
}

/** Clip length in beats (audio clips are stored in seconds). */
export const clipBeats = (c: Clip, bpm: number) => (c.kind === 'audio' ? secToBeats(c.len, clipTempo(c, bpm)) : c.len)
export const clipEnd = (c: Clip, bpm: number) => c.start + clipBeats(c, bpm)

/** "bar.beat.sixteenth" display, 1-based. */
export function formatPos(beat: number, p: { sigNum: number; sigDen: number }): string {
  const bb = barBeats(p)
  const cb = clickBeats(p)
  const bar = Math.floor(beat / bb + 1e-9)
  const inBar = beat - bar * bb
  const b = Math.floor(inBar / cb + 1e-9)
  const six = Math.floor((inBar - b * cb) / 0.25 + 1e-9)
  return `${bar + 1}.${b + 1}.${six + 1}`
}

/** One step of a drum pattern is a 16th note. */
export const STEP = 0.25
/** Largest delay applied to off-beat 16ths at swing = 1 (dotted feel). */
export const MAX_SWING = 0.125
/** Beat offset of a step inside its pattern, including swing. */
export const stepBeat = (step: number, swing: number) => step * STEP + (step & 1 ? swing * MAX_SWING : 0)
export const patternBeats = (p: Pattern) => p.steps * STEP

/** Names and MIDI notes of the drum machine voices; a pattern lane index is an index into these. */
export const DRUM_VOICES = ['Kick', 'Snare', 'Clap', 'Rim', 'Closed Hat', 'Open Hat', 'Low Tom', 'Mid Tom', 'High Tom', 'Cowbell', 'Cymbal', 'Shaker']
export const DRUM_NOTES = [36, 38, 39, 37, 42, 46, 41, 45, 48, 56, 49, 70]

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const noteName = (n: number) => NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1)

/** End of the last clip, in beats. */
export function songEnd(p: Project): number {
  let end = 0
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c, p.bpm))
  return end
}

/** Fader position (0..1) <-> linear gain. 0.75 is unity, top is +6 dB. */
export const faderToGain = (pos: number) => (pos <= 0 ? 0 : Math.pow(10, ((pos - 0.75) * (pos < 0.75 ? 64 : 24)) / 20))
export const gainToFader = (g: number) => {
  if (g <= 0.0007) return 0
  const db = 20 * Math.log10(g)
  return clamp(db < 0 ? 0.75 + db / 64 : 0.75 + db / 24, 0, 1)
}
export const gainToDb = (g: number) => (g <= 0.00001 ? -100 : 20 * Math.log10(g))

/** A number as it was typed: the keypad of an iPhone or iPad set to a language with a decimal comma has no point on it. */
export const typedNumber = (s: string) => Number(s.trim().replace(',', '.'))
