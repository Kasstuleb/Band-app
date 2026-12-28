/**
 * The one internal plugin interface. Every instrument and effect is a PluginDef:
 * a descriptor (parameters, presets) plus a DSP factory. The descriptor is plain
 * data so the UI can be generated from it; the DSP runs on the audio thread.
 */

import type { PackGet } from '../core/pack'

export interface ParamDef {
  id: string
  name: string
  min: number
  max: number
  def: number
  /** knob taper; 'exp' needs min > 0 */
  curve?: 'lin' | 'exp'
  unit?: string
  /** enumerated values (min 0, max opts.length - 1) */
  opts?: string[]
  int?: boolean
  /** section heading in the Advanced view */
  group?: string
  /** friendly label: the parameter is shown as a big knob in the Simple view */
  macro?: string
}

export interface Preset {
  name: string
  cat?: string
  params: Record<string, number>
  data?: unknown
}

export interface AudioData {
  ch: Float32Array[]
  sr: number
}
export interface AudioPool {
  get(id: string): AudioData | undefined
}

export interface PluginDSP {
  set(id: string, v: number): void
  /** Instruments add into L/R (pre-zeroed); effects process L/R in place. Frames [from, to). */
  process(L: Float32Array, R: Float32Array, from: number, to: number): void
  noteOn?(note: number, vel: number): void
  noteOff?(note: number): void
  allOff?(): void
  /**
   * A note that is sounding is being shaped by the hand that plays it: `bend` moves its pitch by that many semitones
   * (a finger sliding along a string), `press` is how hard it is pressed, 0 to 1 (1 = as it was played). The next
   * noteOn of the same note starts afresh.
   */
  touch?(note: number, bend: number, press: number): void
  tempo?(bpm: number): void
  /** While the song plays: the beat (in quarter notes from the start of the song) at the first frame of the next process call. */
  beat?(pos: number): void
  data?(d: unknown, pool: AudioPool): void
  /**
   * The recordings of the instrument's pack, when this device has it: `data` is what the pack says about them, `get`
   * gives one by its key once it is loaded. Called again each time more have arrived, with the earlier ones still there
   * as long as the instrument needs them.
   */
  pack?(data: unknown, get: PackGet): void
}

export interface PluginDef {
  id: string
  name: string
  kind: 'inst' | 'fx'
  /** short description by character, shown in the browser */
  desc: string
  cat: string
  params: ParamDef[]
  presets: Preset[]
  /**
   * Recordings the player can bring in for it (core/pack.ts). `need` picks the ones a setting of the instrument plays,
   * and is asked again when a setting changes; without it all of them are loaded.
   */
  pack?: { id: string; need?(params: Record<string, number>, data: unknown): string[] }
  create(sr: number): PluginDSP
}

/** Shorthand for parameter definitions. */
export function P(id: string, name: string, min: number, max: number, def: number, extra?: Partial<ParamDef>): ParamDef {
  return { id, name, min, max, def, ...extra }
}
/** Enumerated parameter. */
export function E(id: string, name: string, opts: string[], def = 0, extra?: Partial<ParamDef>): ParamDef {
  return { id, name, min: 0, max: opts.length - 1, def, opts, int: true, ...extra }
}

export function toNorm(d: ParamDef, v: number): number {
  if (d.max === d.min) return 0
  if (d.curve === 'exp' && d.min > 0) return Math.log(v / d.min) / Math.log(d.max / d.min)
  return (v - d.min) / (d.max - d.min)
}
export function fromNorm(d: ParamDef, n: number): number {
  n = n < 0 ? 0 : n > 1 ? 1 : n
  let v = d.curve === 'exp' && d.min > 0 ? d.min * Math.pow(d.max / d.min, n) : d.min + n * (d.max - d.min)
  if (d.int || d.opts) v = Math.round(v)
  return v
}

export function formatParam(d: ParamDef, v: number): string {
  if (d.opts) return d.opts[Math.round(v)] ?? ''
  const u = d.unit ?? ''
  if (u === 'Hz') return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : v.toFixed(v < 10 ? 2 : 0) + ' Hz'
  if (u === 's') return v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s'
  if (u === 'ms') return v.toFixed(v < 10 ? 1 : 0) + ' ms'
  if (u === '%') return Math.round(v * 100) + '%'
  if (u === 'dB') return (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'
  if (u === 'st') return (v > 0 ? '+' : '') + (d.int ? v : v.toFixed(1)) + ' st'
  if (u === 'ct') return (v > 0 ? '+' : '') + Math.round(v) + ' ct'
  if (d.int) return String(Math.round(v))
  return v.toFixed(2) + (u ? ' ' + u : '')
}

/** Default parameter values of a plugin. */
export function defaults(def: PluginDef): Record<string, number> {
  const o: Record<string, number> = {}
  for (const p of def.params) o[p.id] = p.def
  return o
}

/** Base class: keeps parameter values in `p` and raises `dirty` when one changes. */
export class Base {
  p: Record<string, number> = {}
  dirty = true
  constructor(params: ParamDef[]) {
    for (const d of params) this.p[d.id] = d.def
  }
  set(id: string, v: number) {
    if (this.p[id] !== v) {
      this.p[id] = v
      this.dirty = true
    }
  }
}
