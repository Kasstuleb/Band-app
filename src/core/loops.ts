/**
 * The loop library: short parts to build a song from. Nothing here is a
 * recording. Every loop is written as notes (or, for drums, as a setting of
 * the drummer), so it follows the song's tempo and key exactly, plays on any
 * sound, and can be opened and changed like anything you played yourself.
 *
 * Loops come in sets that share a chord progression, so the bass, chords and
 * tune of a set always fit together. Parts are written against the chords
 * ("the root", "the fifth", "the chord, strummed") rather than as fixed
 * pitches, which is what lets them move to any key.
 */
import { DRUMMER_DEFAULT, drummerPart, drummerStyle, meterSteps, patternMeter, type DrummerSettings, type Meter } from './drummer'
import { instTrack, midiClip, newPattern, note, patternClip } from './factory'
import { barBeats, DRUM_NOTES, MAX_SWING, STEP } from './time'
import type { ID, Project, Track } from './types'

export type LoopKind = 'drums' | 'bass' | 'chords' | 'melody'

/** The key of the song: root 0 = C ... 11 = B, and a scale; 'own' plays each loop in the scale it was written in. */
export type SongKey = NonNullable<Project['key']>
export const KEY_DEFAULT: SongKey = { root: 0, scale: 'own' }

export interface LoopNote {
  start: number
  len: number
  pitch: number
  vel: number
}

export interface Loop {
  id: string
  name: string
  /** loops of one set share their chords and are made to be played together */
  set: string
  kind: LoopKind
  genre: string
  bars: number
  /** the tempo it was written for; it plays at any */
  bpm: number
  minor: boolean
  inst: string
  preset: string
  /** what the track is called when the loop makes one */
  track: string
  desc: string
  swing: number
  drummer?: DrummerSettings
  part?: Part
  prog?: string
  sevenths?: boolean
}

interface Part {
  kind: LoopKind
  /** word added to the set's name: "Open Road" + "Bass" */
  label: string
  inst: string
  preset: string
  track: string
  desc: string
  /** how it is written: against the chords as a bass line or as chords, or as a tune in steps of the scale */
  as: 'bass' | 'chord' | 'tune'
  /** one bar is sixteen characters (bass, chord) or a run of scale steps (tune); bars repeat to fill the loop */
  pat: string
  /** lowest note the part reaches for */
  base?: number
  /** how much of each note's time it sounds for */
  gate?: number
  vel?: number
}

interface LoopSet {
  name: string
  genre: string
  bpm: number
  minor: boolean
  /** one chord a bar, as steps of the scale: "1 5 6 4" */
  prog: string
  sevenths?: boolean
  drums: { style: string; kit: string; complexity?: number; loudness?: number; fills?: number }
  parts: Part[]
}

const bass = (preset: string, track: string, desc: string, pat: string, more: Partial<Part> = {}): Part => ({ kind: 'bass', label: 'Bass', inst: 'pluck', preset, track, desc, as: 'bass', pat, ...more })
const chords = (label: string, inst: string, preset: string, track: string, desc: string, pat: string, more: Partial<Part> = {}): Part => ({ kind: 'chords', label, inst, preset, track, desc, as: 'chord', pat, ...more })
const tune = (label: string, inst: string, preset: string, track: string, desc: string, pat: string, more: Partial<Part> = {}): Part => ({ kind: 'melody', label, inst, preset, track, desc, as: 'tune', pat, ...more })

/*
 * How parts are written.
 *
 * Bass, one character a sixteenth note:
 *   r root   R root an octave up   5 fifth   3 third   7 seventh
 *   a a step below the next chord's root, leading into it
 *   . rest   _ hold the note before
 *
 * Chords, one character a sixteenth note:
 *   c the chord   C the chord, accented   x the chord with its root low in the left hand
 *   s strummed downwards, low string first   u a lighter strum back up
 *   l the root, low   h the chord without its lowest note
 *   1 2 3 4 5 one note of the chord, counted from the bottom
 *   . rest   _ hold
 *
 * Tunes, steps of the scale separated by spaces, bars by "|":
 *   1 is the key note, 8 the same note an octave up, 0 the note below 1
 *   . rest   _ hold   8 or 16 steps to a bar
 */
const SETS: LoopSet[] = [
  {
    name: 'Open Road',
    genre: 'Pop rock',
    bpm: 120,
    minor: false,
    prog: '1 5 6 4',
    drums: { style: 'rock', kit: 'Rehearsal Room Kit', complexity: 0.5, loudness: 0.7 },
    parts: [
      bass('Picked Bass', 'Picked Bass', 'Driving eighth notes on the root.', 'r_r_r_r_r_r_r_r_ r_r_r_r_r_r_5_a_', { gate: 0.82 }),
      chords('Piano', 'keys', 'Bright Pop Piano', 'Piano', 'Steady eighth-note chords.', 'x_c_c_c_C_c_c_c_', { gate: 0.8, vel: 84 }),
      chords('Strum', 'pluck', 'Steel-String Acoustic', 'Acoustic Guitar', 'A campfire strum: down, down-up, up-down-up.', 's___s_u___u_s_u_', { base: 52, vel: 88 }),
      tune('Lead', 'pluck', 'Clean Electric, Bridge', 'Lead Guitar', 'A ringing guitar line that climbs each chord.', '3 _ 5 _ 8 _ 5 3 | 2 _ 5 _ 7 _ 5 2 | 1 _ 3 _ 6 _ 3 1 | 1 _ 4 _ 6 5 4 _', { base: 64 }),
    ],
  },
  {
    name: 'Sunday Soul',
    genre: 'Soul',
    bpm: 92,
    minor: false,
    prog: '1 6 2 5',
    sevenths: true,
    drums: { style: 'motown', kit: 'Dead Seventies Kit', complexity: 0.4, loudness: 0.55 },
    parts: [
      bass('Old Flatwound Bass', 'Soul Bass', 'Round and melodic, walking up into each chord.', 'r__r__5_r___3_a_', { gate: 0.9 }),
      chords('Electric Piano', 'keys', 'Classic Tine Electric Piano', 'Electric Piano', 'Warm seventh chords on every beat.', 'x___c___c___c_c_', { gate: 0.85, vel: 80 }),
      chords('Organ', 'organ', 'Full Gospel', 'Organ', 'Held organ chords underneath.', 'c_______________', { gate: 0.98, vel: 74 }),
      tune('Vibes', 'keys', 'Vibraphone, Motor On', 'Vibraphone', 'A relaxed answer phrase in each bar.', '. 5 7 8 _ 7 5 _ | . 3 5 6 _ 5 3 _ | . 4 6 8 _ 6 4 _ | . 2 4 5 _ 4 2 _', { base: 67 }),
    ],
  },
  {
    name: 'Night Drive',
    genre: 'Synthwave',
    bpm: 104,
    minor: true,
    prog: '1 6 3 7',
    drums: { style: 'pop', kit: 'Vintage Rhythm Box', complexity: 0.35, loudness: 0.7, fills: 0.3 },
    parts: [
      bass('Synthwave Bass', 'Synth Bass', 'Pumping sixteenth notes.', 'rrrrrrrrrrrrrrrr rrrrrrrrrrrrRrRr', { inst: 'polysynth', gate: 0.55, vel: 96 }),
      chords('Pad', 'polysynth', 'Warm Analog Pad', 'Pad', 'One slow chord a bar.', 'c_______________', { gate: 1, vel: 76 }),
      tune('Arpeggio', 'polysynth', 'Pluck Keys', 'Arpeggio', 'A sixteenth-note arpeggio that follows the chords.', '1234543212345432', { as: 'chord', base: 60, gate: 0.7, vel: 82 }),
      tune('Lead', 'polysynth', 'Classic Saw Lead', 'Lead', 'A wide, slow lead that outlines each chord.', '5 _ _ 3 5 _ 8 _ | 8 _ _ 6 8 _ 10 _ | 10 _ _ 7 10 _ 12 _ | 11 _ _ 9 11 _ 9 7', { base: 60 }),
    ],
  },
  {
    name: 'Pocket',
    genre: 'Funk',
    bpm: 100,
    minor: true,
    prog: '1 4 1 4',
    sevenths: true,
    drums: { style: 'funk', kit: 'Club Punch Kit', complexity: 0.6, loudness: 0.65 },
    parts: [
      bass('Fingered Bass', 'Funk Bass', 'Syncopated, with octave pops.', 'r__r..R...r.R.5. r__r..R..r.r.7a.', { gate: 0.7, vel: 100 }),
      chords('Clav', 'keys', 'Funk Clavichord', 'Clavichord', 'Choppy sixteenth-note stabs.', 'C..c.c..C.c..c.c', { gate: 0.6, vel: 88 }),
      chords('Guitar', 'pluck', 'Clean Electric, Bridge', 'Rhythm Guitar', 'Tight chord chops high on the neck.', '..h.h..h..h.h.h.', { base: 60, gate: 0.5, vel: 80 }),
      tune('Organ Lick', 'organ', 'Jazz Trio', 'Organ', 'A bluesy lick that answers itself.', '1 . . 3 . 4 . . 5 . 4 3 . 1 . . | 4 . . 6 . 8 . . 6 . 4 . . . 3 4 | 1 . . 3 . 4 . . 5 . 7 . 8 . . . | 8 . 6 . 4 . . 3 4 . . . . . . .', { base: 65, gate: 0.8 }),
    ],
  },
  {
    name: 'Dusty Tape',
    genre: 'Lo-fi',
    bpm: 78,
    minor: false,
    prog: '2 5 1 6',
    sevenths: true,
    drums: { style: 'lofi', kit: 'Dusty Lo-Fi Kit', complexity: 0.45, loudness: 0.45, fills: 0.2 },
    parts: [
      bass('Upright Bass', 'Upright Bass', 'Lazy and behind the beat.', 'r_____r___5_____ r_____3___a_____', { gate: 0.92, vel: 92 }),
      chords('Keys', 'keys', 'Dream Tines', 'Electric Piano', 'Jazzy seventh chords, played late.', 'x_____c___c_____', { gate: 0.95, vel: 72 }),
      tune('Music Box', 'keys', 'Music Box', 'Music Box', 'A small falling tune.', '6 _ 4 _ . 8 6 _ | 5 _ 7 _ . 9 7 _ | 5 _ 3 _ . 7 5 _ | 3 _ 1 _ . 3 5 _', { base: 72, vel: 78 }),
      chords('Guitar', 'pluck', 'Jazz Box', 'Jazz Guitar', 'Soft chords on beats two and four.', '....c_......c_..', { base: 55, gate: 0.8, vel: 70 }),
    ],
  },
  {
    name: 'Skyline',
    genre: 'Trap',
    bpm: 140,
    minor: true,
    prog: '1 6 4 5',
    drums: { style: 'trap', kit: 'Long Boom Kit', complexity: 0.6, loudness: 0.7, fills: 0.3 },
    parts: [
      bass('Sub Bass', 'Sub Bass', 'Long, low notes that slide under the kick.', 'r_________r_r___ r_____r_________', { inst: 'polysynth', gate: 0.95, vel: 104, base: 24 }),
      tune('Bells', 'fm', 'Crystal Bells', 'Bells', 'Sparse bell notes, high up.', '8 _ . 5 . 8 . 10 | 8 _ . 6 . 8 . 10 | 8 _ . 6 . 4 . 6 | 9 _ . 7 . 5 . 7', { base: 72, vel: 84 }),
      chords('Piano', 'keys', 'Soft Felt Piano', 'Felt Piano', 'Two dark chords a bar.', 'x_______c_______', { gate: 0.95, vel: 70 }),
      chords('Pad', 'polysynth', 'Dark Drone Pad', 'Pad', 'A low drone under everything.', 'c_______________', { base: 48, gate: 1, vel: 66 }),
    ],
  },
  {
    name: 'Warehouse',
    genre: 'House',
    bpm: 124,
    minor: true,
    prog: '1 3 7 6',
    sevenths: true,
    drums: { style: 'house', kit: 'Tight Dance Kit', complexity: 0.5, loudness: 0.7, fills: 0.2 },
    parts: [
      bass('Round Analog Bass', 'Synth Bass', 'Off-beat notes that bounce against the kick.', '..r_..r_..r_..R_', { inst: 'polysynth', gate: 0.75, vel: 100 }),
      chords('Piano', 'keys', 'Bright Pop Piano', 'House Piano', 'The classic pushed piano stabs.', 'C..c..c...c..c..', { gate: 0.75, vel: 92 }),
      chords('Strings', 'strings', 'Disco Strings', 'Strings', 'High strings holding each chord.', 'c_______________', { base: 62, gate: 1, vel: 70 }),
      tune('Pluck', 'polysynth', 'Pluck Keys', 'Pluck', 'A bright plucked pattern through the chord.', '1.3.5.3.1.3.5.4.', { as: 'chord', base: 67, gate: 0.9, vel: 84 }),
    ],
  },
  {
    name: 'One Drop',
    genre: 'Reggae',
    bpm: 76,
    minor: false,
    prog: '1 4 5 4',
    drums: { style: 'reggae', kit: 'Deep Analog Kit', complexity: 0.4, loudness: 0.5, fills: 0.3 },
    parts: [
      bass('Old Flatwound Bass', 'Reggae Bass', 'Heavy and tuneful, leaving beat one open.', '..r_r_..3_5_r___ ..r_r_..5_3_r_a_', { gate: 0.85, vel: 104 }),
      chords('Skank', 'pluck', 'Clean Electric, Bridge', 'Skank Guitar', 'Short chops on every off-beat.', '..c...c...c...c.', { base: 57, gate: 0.6, vel: 84 }),
      chords('Organ', 'organ', 'Reggae Bubble', 'Organ', 'The organ bubble between the chops.', 'c.cc..cc..cc..cc', { base: 55, gate: 0.5, vel: 68 }),
      tune('Melodica', 'fm', 'Reed Harmonica', 'Reed', 'A simple reedy tune, late in each bar.', '. . 5 _ 3 _ 1 _ | . . 6 _ 4 _ 6 _ | . . 7 _ 5 _ 9 _ | . . 8 _ 6 _ 4 _', { base: 67 }),
    ],
  },
  {
    name: 'Rio Evening',
    genre: 'Bossa',
    bpm: 130,
    minor: false,
    prog: '1 2 5 1',
    sevenths: true,
    drums: { style: 'bossa', kit: 'Vintage Rhythm Box', complexity: 0.5, loudness: 0.3, fills: 0 },
    parts: [
      bass('Upright Bass', 'Upright Bass', 'Root and fifth, the bossa heartbeat.', 'r_____5_5_____r_', { gate: 0.9, vel: 90 }),
      chords('Guitar', 'pluck', 'Nylon Guitar', 'Nylon Guitar', 'Soft syncopated chords on nylon strings.', 'c..c..c...c..c..', { base: 55, gate: 0.85, vel: 74 }),
      tune('Vibes', 'keys', 'Vibraphone, Motor Off', 'Vibraphone', 'An easy tune that leans across the bar.', '5 _ . 7 _ 5 _ 3 | 4 _ . 6 _ 4 _ 2 | 4 _ . 7 _ 5 _ 2 | 3 _ _ _ . . 5 _', { base: 67, vel: 80 }),
    ],
  },
  {
    name: 'Slow Dance',
    genre: 'Ballad',
    bpm: 70,
    minor: false,
    prog: '6 4 1 5',
    drums: { style: 'ballad', kit: 'Rehearsal Room Kit', complexity: 0.35, loudness: 0.45, fills: 0.3 },
    parts: [
      bass('Fingered Bass', 'Bass', 'One long note a bar, with a step up at the end.', 'r___________r_a_', { gate: 0.97, vel: 88 }),
      chords('Piano', 'keys', 'Ballad Piano, Long Ring', 'Piano', 'A rolling broken chord.', 'l___2_3_4___3_2_', { gate: 1.6, vel: 78 }),
      chords('Strings', 'strings', 'Slow Swell', 'Strings', 'Strings that swell into each chord.', 'c_______________', { base: 55, gate: 1, vel: 70 }),
      tune('Violins', 'strings', 'High Violins', 'Violins', 'A long singing line.', '10 _ _ _ 8 _ 6 _ | 6 _ _ _ 8 _ 6 _ | 5 _ _ _ 8 _ 10 _ | 9 _ _ _ 7 _ 5 _', { base: 67, gate: 1, vel: 76 }),
    ],
  },
  {
    name: 'Rush Hour',
    genre: 'Drum and bass',
    bpm: 172,
    minor: true,
    prog: '1 1 6 7',
    drums: { style: 'dnb', kit: 'Tight Dance Kit', complexity: 0.55, loudness: 0.75 },
    parts: [
      bass('Detuned Growl Bass', 'Reese Bass', 'A growling bass that moves once or twice a bar.', 'r_________r___5_ r_______________', { inst: 'polysynth', gate: 0.98, vel: 100, base: 26 }),
      chords('Stabs', 'fm', '80s Electric Piano', 'Electric Piano', 'Two glassy chords a bar.', 'c_____c_________', { gate: 0.9, vel: 80, base: 58 }),
      chords('Pad', 'polysynth', 'Glass Pad', 'Pad', 'A cold pad holding the chord.', 'c_______________', { gate: 1, vel: 66, base: 60 }),
    ],
  },
  {
    name: 'Glitterball',
    genre: 'Disco',
    bpm: 118,
    minor: true,
    prog: '1 4 7 3',
    sevenths: true,
    drums: { style: 'disco', kit: 'Tight Dance Kit', complexity: 0.55, loudness: 0.7 },
    parts: [
      bass('Picked Bass', 'Disco Bass', 'Octaves bouncing on every eighth note.', 'r_R_r_R_r_R_r_R_ r_R_r_R_r_R_5_a_', { gate: 0.7, vel: 100 }),
      chords('Guitar', 'pluck', 'Clean Electric, Bridge', 'Rhythm Guitar', 'Scratchy sixteenth-note chords.', 'h.hh.h.hh.h.hh.h', { base: 62, gate: 0.5, vel: 76 }),
      chords('Electric Piano', 'keys', 'Classic Tine Electric Piano', 'Electric Piano', 'Chords pushed ahead of beats two and four.', 'x__c__c___c__c__', { gate: 0.8, vel: 80 }),
      tune('Strings', 'strings', 'Disco Strings', 'Strings', 'A soaring string line.', '8 _ _ 7 8 _ 10 _ | 11 _ _ 10 11 _ 13 _ | 11 _ _ 9 11 _ 14 _ | 12 _ _ _ 10 _ 12 _', { base: 62, gate: 1, vel: 82 }),
    ],
  },
]

/** Drum loops that are not part of a set: one for each style the drummer knows that no set uses, and a few plainer or busier takes. */
const DRUM_EXTRAS: { name: string; genre: string; style: string; kit: string; complexity: number; loudness: number; fills: number }[] = [
  { name: 'Half-Time Stomp', genre: 'Rock', style: 'halftime', kit: 'Big Room Rock Kit', complexity: 0.5, loudness: 0.8, fills: 0.5 },
  { name: 'Boom Bap Break', genre: 'Hip-hop', style: 'boombap', kit: 'Dusty Lo-Fi Kit', complexity: 0.5, loudness: 0.65, fills: 0.2 },
  { name: 'Machine Room', genre: 'Techno', style: 'techno', kit: 'Tight Dance Kit', complexity: 0.6, loudness: 0.75, fills: 0.1 },
  { name: 'Two-Step Shuffle', genre: 'Garage', style: 'garage', kit: 'Tight Dance Kit', complexity: 0.55, loudness: 0.65, fills: 0.2 },
  { name: 'Simple Rock Beat', genre: 'Pop rock', style: 'rock', kit: 'Garage Kit', complexity: 0.1, loudness: 0.55, fills: 0 },
  { name: 'Busy Rock Beat', genre: 'Pop rock', style: 'rock', kit: 'Club Punch Kit', complexity: 0.9, loudness: 0.85, fills: 0.8 },
  { name: 'Soft Pop Beat', genre: 'Pop', style: 'pop', kit: 'Deep Analog Kit', complexity: 0.3, loudness: 0.4, fills: 0.2 },
  { name: 'Big Pop Beat', genre: 'Pop', style: 'pop', kit: 'Club Punch Kit', complexity: 0.8, loudness: 0.8, fills: 0.6 },
  { name: 'Bare House Kick', genre: 'House', style: 'house', kit: 'Tight Dance Kit', complexity: 0, loudness: 0.7, fills: 0 },
  { name: 'Street Corner Congas', genre: 'Latin', style: 'bossa', kit: 'Street Percussion Kit', complexity: 0.7, loudness: 0.6, fills: 0.4 },
  { name: 'Rumba After Dark', genre: 'Latin', style: 'garage', kit: 'Rumba Night Kit', complexity: 0.6, loudness: 0.55, fills: 0.3 },
  { name: 'Taiko Procession', genre: 'Cinematic', style: 'halftime', kit: 'Taiko Temple Kit', complexity: 0.7, loudness: 0.85, fills: 0.7 },
  { name: 'Marching to War', genre: 'Cinematic', style: 'motown', kit: 'War March Kit', complexity: 0.4, loudness: 0.8, fills: 0.6 },
  { name: 'Kitchen Table Groove', genre: 'Found sounds', style: 'lofi', kit: 'Kitchen Table Kit', complexity: 0.7, loudness: 0.6, fills: 0.4 },
  { name: 'Junkyard Stomp', genre: 'Found sounds', style: 'funk', kit: 'Junkyard Kit', complexity: 0.5, loudness: 0.8, fills: 0.6 },
  { name: 'Mouth Beat', genre: 'Hip-hop', style: 'boombap', kit: 'Beatbox Kit', complexity: 0.6, loudness: 0.7, fills: 0.4 },
  { name: 'Level One', genre: 'Game', style: 'disco', kit: 'Handheld Game Kit', complexity: 0.5, loudness: 0.7, fills: 0.4 },
  { name: 'Boss Fight', genre: 'Game', style: 'dnb', kit: 'Boss Fight Kit', complexity: 0.7, loudness: 0.85, fills: 0.6 },
  { name: 'Glass Machine', genre: 'Techno', style: 'techno', kit: 'Digital Glass Kit', complexity: 0.6, loudness: 0.7, fills: 0.3 },
  { name: 'Clicks and Pings', genre: 'House', style: 'house', kit: 'Static and Pings Kit', complexity: 0.7, loudness: 0.6, fills: 0.2 },
  { name: 'Full Funk Kit', genre: 'Funk', style: 'funk', kit: 'Deep Analog Kit', complexity: 0.9, loudness: 0.7, fills: 0.6 },
]

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function build(): Loop[] {
  const out: Loop[] = []
  for (const s of SETS) {
    const style = drummerStyle(s.drums.style)
    const swing = style.swing
    const d: DrummerSettings = { ...DRUMMER_DEFAULT, style: s.drums.style, complexity: s.drums.complexity ?? 0.5, loudness: s.drums.loudness ?? 0.6, fills: s.drums.fills ?? 0.4, seed: 1 }
    out.push({ id: slug(`${s.name} drums`), name: `${s.name} Drums`, set: s.name, kind: 'drums', genre: s.genre, bars: 4, bpm: s.bpm, minor: s.minor, inst: 'drums', preset: s.drums.kit, track: 'Drums', desc: style.desc, swing, drummer: d })
    for (const part of s.parts) {
      out.push({ id: slug(`${s.name} ${part.label}`), name: `${s.name} ${part.label}`, set: s.name, kind: part.kind, genre: s.genre, bars: 4, bpm: s.bpm, minor: s.minor, inst: part.inst, preset: part.preset, track: part.track, desc: part.desc, swing, part, prog: s.prog, sevenths: s.sevenths })
    }
  }
  for (const x of DRUM_EXTRAS) {
    const style = drummerStyle(x.style)
    out.push({ id: slug(x.name), name: x.name, set: '', kind: 'drums', genre: x.genre, bars: 4, bpm: style.bpm, minor: false, inst: 'drums', preset: x.kit, track: 'Drums', desc: style.desc, swing: style.swing, drummer: { ...DRUMMER_DEFAULT, style: x.style, complexity: x.complexity, loudness: x.loudness, fills: x.fills, seed: 1 } })
  }
  return out
}

export const LOOPS: Loop[] = build()
export const LOOP_GENRES: string[] = [...new Set(LOOPS.map((l) => l.genre))]
export const LOOP_SETS: string[] = SETS.map((s) => s.name)
export const loopById = (id: string) => LOOPS.find((l) => l.id === id)
export const loopBeats = (l: Loop) => l.bars * 4

// ------------------------------------------------------------------ from the written part to notes

const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]

/** Semitones above the key note of a step of the scale: 1 is the key note, 8 the octave, 0 the note below. */
export function degree(scale: number[], d: number): number {
  const i = d - 1
  const o = Math.floor(i / 7)
  return scale[i - o * 7] + 12 * o
}

/** Is the loop played in a minor scale, in this key? */
export const loopMinor = (l: Loop, key: SongKey) => (key.scale === 'own' ? l.minor : key.scale === 'minor')

/** The lowest pitch at or above `lo` that is `semis` above some key note. */
const fit = (lo: number, root: number, semis: number) => lo + ((((root + semis - lo) % 12) + 12) % 12)

interface Chord {
  /** semitones above the key note: root, third, fifth and seventh */
  tones: number[]
}

function progression(l: Loop, scale: number[]): Chord[] {
  const steps = (l.prog ?? '1').trim().split(/\s+/).map(Number)
  return steps.map((d) => ({ tones: [0, 2, 4, 6].map((k) => degree(scale, d + k)) }))
}

/** A small repeatable wobble, so no two notes are hit quite alike. */
function wobble(i: number, j: number): number {
  let x = (Math.imul(i + 1, 374761393) + Math.imul(j + 7, 668265263)) | 0
  x = Math.imul(x ^ (x >>> 13), 1274126177)
  return (((x ^ (x >>> 16)) >>> 0) / 4294967296 - 0.5) * 8
}

const vclamp = (v: number) => Math.max(1, Math.min(127, Math.round(v)))

/** The notes of a loop in a key. Starts are in beats from the start of the loop. Drum loops come out as the drum machine's notes. */
export function loopNotes(l: Loop, key: SongKey = KEY_DEFAULT): LoopNote[] {
  const out: LoopNote[] = []
  if (l.kind === 'drums' || !l.part) {
    const d = loopDrums(l)
    if (!d) return out
    d.chain.forEach((pi, bar) => {
      const lanes = d.patterns[pi]
      for (let v = 0; v < lanes.length; v++) {
        for (let i = 0; i < lanes[v].length; i++) {
          if (lanes[v][i] > 0) out.push({ start: bar * d.steps * STEP + i * STEP + (i & 1 ? d.swing * MAX_SWING : 0), len: 0.2, pitch: DRUM_NOTES[v], vel: lanes[v][i] })
        }
      }
    })
    return out.sort((a, b) => a.start - b.start)
  }
  const part = l.part
  const scale = loopMinor(l, key) ? MINOR : MAJOR
  const prog = progression(l, scale)
  const total = loopBeats(l)
  const per = total / prog.length
  const chordAt = (beat: number) => prog[Math.min(prog.length - 1, Math.floor(beat / per + 1e-6))]
  const nextChord = (beat: number) => prog[(Math.min(prog.length - 1, Math.floor(beat / per + 1e-6)) + 1) % prog.length]
  const gate = part.gate ?? 0.9
  const vel = part.vel ?? 92
  const swung = (beat: number) => {
    const six = Math.round(beat / STEP)
    return Math.abs(beat - six * STEP) < 1e-6 && six & 1 ? beat + l.swing * MAX_SWING : beat
  }
  const put = (start: number, len: number, pitch: number, v: number) => out.push({ start: swung(start), len: Math.max(0.05, len), pitch: Math.max(0, Math.min(127, pitch)), vel: vclamp(v) })

  if (part.as === 'tune') {
    const tonic = fit((part.base ?? 60) - 5, key.root, 0)
    const bars = part.pat.split('|').map((b) => b.trim().split(/\s+/))
    for (let bar = 0; bar < l.bars; bar++) {
      const toks = bars[bar % bars.length]
      const grid = 4 / toks.length
      for (let i = 0; i < toks.length; i++) {
        const tk = toks[i]
        if (tk === '.' || tk === '_') continue
        let hold = 1
        // a held note may run on into the next bar
        for (let j = i + 1; ; j++) {
          const b2 = bars[(bar + Math.floor(j / toks.length)) % bars.length]
          if (bar + Math.floor(j / toks.length) >= l.bars || b2[j % toks.length] !== '_') break
          hold++
        }
        const start = bar * 4 + i * grid
        const strong = Math.abs(start - Math.round(start)) < 1e-6
        put(start, hold * grid * gate, tonic + degree(scale, parseInt(tk, 10)), vel + (strong ? 6 : 0) + wobble(bar, i))
      }
    }
    return out.sort((a, b) => a.start - b.start)
  }

  const bars = part.pat.trim().split(/\s+/)
  const base = part.base ?? (part.as === 'bass' ? 28 : 55)
  for (let bar = 0; bar < l.bars; bar++) {
    const row = bars[bar % bars.length]
    for (let i = 0; i < 16; i++) {
      const ch = row[i]
      if (!ch || ch === '.' || ch === '_') continue
      let hold = 1
      while (i + hold < 16 && row[i + hold] === '_') hold++
      const start = bar * 4 + i * STEP
      const len = hold * STEP * gate
      const chord = chordAt(start)
      const strong = i % 4 === 0
      const v = vel + (strong ? 6 : i % 2 ? -8 : 0) + wobble(bar, i)
      if (part.as === 'bass') {
        const r = fit(base, key.root, chord.tones[0])
        const up = (k: number) => r + chord.tones[k] - chord.tones[0]
        if (ch === 'r') put(start, len, r, v)
        else if (ch === 'R') put(start, len, r + 12, v + 4)
        else if (ch === '3') put(start, len, up(1), v - 4)
        else if (ch === '5') put(start, len, up(2), v - 2)
        else if (ch === '7') put(start, len, up(3), v - 4)
        else if (ch === 'a') {
          // lead into the next chord from a step below its root, or from the fifth when the chord stays
          const nr = fit(base, key.root, nextChord(start).tones[0])
          put(start, len, nr === r ? r + 7 : nr - 1 < base - 2 ? nr + 1 : nr - 1, v - 6)
        }
        continue
      }
      // chords: the notes of the chord gathered into one octave, lowest first
      const n = l.sevenths ? 4 : 3
      const voiced = chord.tones.slice(0, n).map((t) => fit(base, key.root, t)).sort((a, b) => a - b)
      const low = fit(base - 19, key.root, chord.tones[0])
      const one = (k: number) => voiced[(k - 1) % n] + 12 * Math.floor((k - 1) / n)
      if (ch === 'c' || ch === 'C') for (const p of voiced) put(start, len, p, v + (ch === 'C' ? 14 : 0))
      else if (ch === 'x') {
        put(start, len, low, v + 4)
        for (const p of voiced) put(start, len, p, v)
      } else if (ch === 'h') for (const p of voiced.slice(1)) put(start, len, p, v)
      else if (ch === 'l' || ch === 'L') put(start, len, low, v + (ch === 'L' ? 14 : 4))
      else if (ch === 's' || ch === 'S') {
        // a downstroke: the low string first, the rest a moment after one another, and all left to ring
        const strings = [low + 12 < voiced[0] ? low + 12 : low, ...voiced, voiced[0] + 12]
        strings.forEach((p, k) => out.push({ start: start + k * 0.022, len: Math.max(0.2, hold * STEP * 1.5), pitch: p, vel: vclamp(v + (ch === 'S' ? 14 : 4) - k * 2) }))
      } else if (ch === 'u') {
        // an upstroke catches only the top strings, top one first, and lighter
        const strings = [voiced[0] + 12, ...voiced.slice(1).reverse()]
        strings.forEach((p, k) => out.push({ start: start + k * 0.018, len: Math.max(0.2, hold * STEP * 1.5), pitch: p, vel: vclamp(v - 14 - k * 3) }))
      } else if (ch >= '1' && ch <= '9') put(start, len, one(Number(ch)), v)
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** A drum loop as patterns for the step grid and the order they play in. */
export function loopDrums(l: Loop, meter?: Meter): { patterns: number[][][]; chain: number[]; swing: number; steps: number } | null {
  if (!l.drummer) return null
  const part = drummerPart(l.drummer, meter)
  // four bars that go round: the groove, a variation, the groove, and a bar that ends in a fill
  const chain = l.bars >= 4 ? [0, 1, 0, 2] : l.bars === 2 ? [0, 1] : [0]
  return { patterns: part.patterns, chain, swing: part.swing, steps: part.patterns[0][0].length }
}

// ------------------------------------------------------------------ into the song

const overlaps = (t: Track, at: number, len: number) => t.clips.some((c) => c.kind !== 'audio' && c.start < at + len - 1e-6 && c.start + c.len > at + 1e-6)

/** The first bar at or after `at` where a track has room for `len` beats. */
function roomAt(t: Track, at: number, len: number, bar: number): number {
  let a = at
  for (let guard = 0; guard < 512 && overlaps(t, a, len); guard++) a += bar
  return a
}

const TRACK_VOL: Record<LoopKind, number> = { drums: 0.85, bass: 0.8, chords: 0.5, melody: 0.6 }

/** The drummer was given the same things to play: which kit it is on does not matter. */
const samePart = (a: DrummerSettings, b: DrummerSettings) => a.style === b.style && a.complexity === b.complexity && a.loudness === b.loudness && a.fills === b.fills && a.seed === b.seed

const emptyBeat = (t: Track) => !t.clips.some((c) => c.kind === 'pattern') && t.patterns.every((p) => p.lanes.every((lane) => lane.every((v) => !v)))

export interface AddedLoop {
  track: ID
  clip: ID
  /** a track was made for it */
  newTrack: boolean
  /** the song had nothing in it, so it took the loop's tempo */
  tempo: number | null
  at: number
}

/**
 * Put a loop into the song at a beat. With no track named, it goes on a track
 * that already has the loop's sound if there is one, and otherwise on a new
 * track with that sound (always a new one when `fresh`). On a track that is
 * given, it keeps that track's sound. It never lands on top of a region: it
 * moves along to the first free bar.
 */
export function addLoop(p: Project, l: Loop, at: number, trackId?: ID | null, fresh = false): AddedLoop | null {
  const bar = barBeats(p)
  const len = loopBeats(l)
  const key = p.key ?? KEY_DEFAULT
  const first = !p.tracks.some((t) => t.clips.length > 0)
  let t = trackId ? p.tracks.find((x) => x.id === trackId) : undefined
  if (t && (t.kind !== 'inst' || (t.inst?.type === 'drums') !== (l.kind === 'drums'))) return null
  let made = false
  if (!t && !fresh) t = p.tracks.find((x) => x.kind === 'inst' && x.inst?.type === l.inst && x.inst.preset === l.preset && (l.kind !== 'drums' || emptyBeat(x) || x.drummer?.style === l.drummer?.style))
  // a drum machine that has not been used yet is the place for the first drum loop, whatever kit is on it
  if (!t && !fresh && l.kind === 'drums') t = p.tracks.find((x) => x.kind === 'inst' && x.inst?.type === 'drums' && x.clips.length === 0 && emptyBeat(x))
  if (!t) {
    t = instTrack(l.inst, l.preset, l.track, p.tracks.length)
    // a starting balance, so that a whole set added at once does not come out as a wall
    t.vol = TRACK_VOL[l.kind]
    const used = new Set(p.tracks.map((x) => x.name))
    if (used.has(t.name)) for (let n = 2; n < 99; n++) if (!used.has(`${l.track} ${n}`)) { t.name = `${l.track} ${n}`; break }
    const firstBus = p.tracks.findIndex((x) => x.kind === 'bus')
    if (firstBus >= 0) p.tracks.splice(firstBus, 0, t)
    else p.tracks.push(t)
    t = p.tracks.find((x) => x.id === t!.id)!
    made = true
  }
  const start = roomAt(t, Math.max(0, Math.floor(at / bar + 1e-6) * bar), len, bar)
  let clipId: ID
  if (l.kind === 'drums' && l.drummer && (emptyBeat(t) || (t.drummer && samePart(t.drummer, l.drummer)))) {
    // on a drum track with no beat of its own the loop becomes patterns, to be changed in the grid or by the drummer
    const meter = patternMeter(p)
    const steps = meterSteps(meter)
    const d = loopDrums(l, meter)!
    const names = ['A', 'B', 'C', 'D']
    for (let i = 0; i < 4; i++) {
      if (!t.patterns[i]) t.patterns[i] = newPattern(names[i], steps)
      t.patterns[i].steps = steps
      t.patterns[i].lanes = d.patterns[i]
    }
    t.swing = d.swing
    // the kit a loop brought is the drummer's: another style may bring its own, as long as nobody chose or changed it
    const kit = made ? l.preset : t.drummer?.kit
    t.drummer = { ...l.drummer, ...(kit ? { kit } : {}), ...(t.drummer?.autoKit === false ? { autoKit: false } : {}) }
    const c = patternClip(start, len, d.chain, l.name)
    t.clips.push(c)
    clipId = c.id
  } else {
    const notes = loopNotes(l, key).map((n) => note(n.start, n.len, n.pitch, n.vel))
    const c = midiClip(start, len, notes, l.name)
    t.clips.push(c)
    clipId = c.id
  }
  let tempo: number | null = null
  if (first) {
    if (Math.abs(p.bpm - l.bpm) > 0.5) {
      p.bpm = l.bpm
      tempo = l.bpm
    }
    p.loop = { on: true, start, end: start + len }
  }
  return { track: t.id, clip: clipId, newTrack: made, tempo, at: start }
}
