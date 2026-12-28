/** The project data model. Everything here is plain JSON. Time is in beats (quarter notes) unless noted. */

export type ID = string

export interface Note {
  id: ID
  /** start, relative to the clip start */
  start: number
  len: number
  pitch: number
  /** 1..127 */
  vel: number
  /** slides, swells and bends made while it was played: [beats from its start, semitones, pressure, ...] (core/hand.ts) */
  hand?: number[]
}

interface ClipBase {
  id: ID
  name: string
  /** position on the timeline in beats (ignored for launcher slots) */
  start: number
}

export interface MidiClip extends ClipBase {
  kind: 'midi'
  /** length in beats */
  len: number
  notes: Note[]
  /** when > 0 the first `loop` beats repeat until `len` */
  loop: number
  /** volume of this region alone (linear, 1 when left out), and its fades in beats */
  gain?: number
  fadeIn?: number
  fadeOut?: number
  /** earlier and later recordings of this region, each a whole set of notes; `take` is the one that is in `notes` */
  takes?: Note[][]
  take?: number
}

export interface PatternClip extends ClipBase {
  kind: 'pattern'
  len: number
  /** indices into track.patterns, played in order and repeated */
  chain: number[]
  /** how far into the first of them the region begins, in beats: a region that was cut in the middle of a bar */
  phase?: number
  /** volume of this region alone (linear, 1 when left out), and its fades in beats */
  gain?: number
  fadeIn?: number
  fadeOut?: number
}

export interface AudioClip extends ClipBase {
  kind: 'audio'
  audioId: ID
  /** played length in seconds */
  len: number
  /** start offset into the audio file, seconds */
  offset: number
  /** linear gain */
  gain: number
  fadeIn: number
  fadeOut: number
  /** when > 0 the first `loop` seconds (from offset) repeat until `len` */
  loop: number
  /** how far into the repeating stretch the region begins, in seconds: a repeating region that was cut in the middle of a round (loopPhase in time.ts) */
  phase?: number
  /** the tempo the audio was played at, when that is known (recordings know it) */
  bpm?: number
  /** follow the song's tempo: the audio is stretched to stay in time, with offset, len, loop and fades kept in the audio's own seconds */
  follow?: boolean
  /** played this many half steps higher (or lower, when negative) than recorded, at the same speed */
  semis?: number
  /** passes of a loop recording, all in the one audio file; `take` is the one that plays */
  takes?: Take[]
  take?: number
}

/** One take of a recording: a pass of a loop recording, or an earlier or later recording of the same stretch. */
export interface Take {
  /** beat on the timeline where this pass began */
  start: number
  /** seconds into the audio file */
  offset: number
  /** seconds */
  len: number
  /** when > 0 the first `loop` seconds repeat until `len`, as in a region, beginning `phase` seconds into them */
  loop?: number
  phase?: number
  /** its own fades, in seconds; without them the few milliseconds every region has */
  fadeIn?: number
  fadeOut?: number
  /** the audio file it is in, when that is not the region's own: a take recorded at another time; with its own level, tempo and pitch */
  audioId?: ID
  gain?: number
  bpm?: number
  follow?: boolean
  semis?: number
}

export type Clip = MidiClip | PatternClip | AudioClip

/** A drum pattern: lanes[voice][step] = velocity (0 = off). One step is a 16th note. */
export interface Pattern {
  id: ID
  name: string
  steps: number
  lanes: number[][]
}

export interface PluginState {
  id: ID
  type: string
  params: Record<string, number>
  bypass: boolean
  /** name of the preset last loaded (display only) */
  preset: string
  /** advanced view open */
  adv: boolean
  /** non-numeric state, e.g. sampler zones */
  data?: unknown
}

/** One sample mapped to a range of keys in the sampler. Times are seconds into the audio file. */
export interface SamplerZone {
  id: ID
  name: string
  audioId: ID
  /** key that plays the sample at its recorded pitch */
  root: number
  lo: number
  hi: number
  start: number
  end: number
  loop: boolean
  loopStart: number
  loopEnd: number
  /** linear gain */
  gain: number
  /** cents */
  tune: number
}
/** Sampler state kept in PluginState.data */
export interface SamplerData {
  zones: SamplerZone[]
}

export interface Send {
  bus: ID
  level: number
}

export interface AutoPoint {
  /** beats */
  t: number
  /** normalized 0..1 */
  v: number
}

export interface AutoLane {
  id: ID
  /** 'mix:vol' | 'mix:pan' | `${pluginId}:${paramId}` */
  target: string
  points: AutoPoint[]
  on: boolean
}

export interface Track {
  id: ID
  name: string
  kind: 'inst' | 'audio' | 'bus'
  color: string
  inst: PluginState | null
  fx: PluginState[]
  clips: Clip[]
  patterns: Pattern[]
  /** 0..1 swing for pattern clips */
  swing: number
  /** the settings of the drummer, when it wrote this track's patterns */
  drummer?: { style: string; complexity: number; loudness: number; fills: number; seed: number; kit?: string; autoKit?: boolean }
  /** linear gain, 1 = 0 dB */
  vol: number
  /** -1..1 */
  pan: number
  mute: boolean
  solo: boolean
  arm: boolean
  monitor: boolean
  /** 0 = inputs 1+2 summed, 1 = input 1, 2 = input 2, 3 = stereo */
  input: number
  sends: Send[]
  /** bus id, or null for master */
  out: ID | null
  auto: AutoLane[]
  /** clip-launcher slots */
  slots: (Clip | null)[]
}

export interface Project {
  id: ID
  name: string
  v: number
  bpm: number
  sigNum: number
  sigDen: number
  loop: { on: boolean; start: number; end: number }
  metro: boolean
  countIn: boolean
  tracks: Track[]
  master: { vol: number; fx: PluginState[]; limiter: boolean }
  scenes: number
  /** MIDI learn map: "cc74" -> "trackId|pluginId|paramId" (pluginId 'mix' for vol/pan) */
  midiMap: Record<string, string>
  /** the key loops are added in: root 0 = C ... 11 = B; 'own' plays each loop in the scale it was written in */
  key?: { root: number; scale: 'own' | 'major' | 'minor' }
  created: number
  modified: number
}

export const PROJECT_VERSION = 1
