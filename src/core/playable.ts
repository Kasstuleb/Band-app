/** Which key an instrument really plays when a key is pressed, so that no key of a keyboard is dead. */
import { DRUM_KEYS_USED } from '../engine/instruments/drums'
import { FUN_KEYS_USED, funOne, funPads } from '../engine/instruments/fun'
import { zonesOf } from './sampler'
import type { PluginState, SamplerZone } from './types'

/** The sounds of a sampler that is played from pads: each on one key of its own. Null when it is played as a keyboard. */
export function padZones(inst: PluginState | null | undefined): SamplerZone[] | null {
  const z = inst?.type === 'sampler' ? zonesOf(inst.data) : []
  return z.length && z.every((x) => x.lo === x.hi) ? z : null
}

/** The pads of a Fun instrument when each of its sounds has a key of its own. Null when it plays one sound as a tune, or is not one. */
export function funBoard(inst: PluginState | null | undefined): ReturnType<typeof funPads> | null {
  return inst?.type === 'fun' && funOne(inst.params) < 0 ? funPads() : null
}

/**
 * Drums and sampler pads sit on a few keys only. A key outside them plays the same key of the nearest octave
 * that has a sound, or failing that the pads one after another. Every other instrument plays the key itself.
 */
export function playableNote(inst: PluginState | null | undefined, note: number): number {
  const keys = inst?.type === 'drums' ? DRUM_KEYS_USED : funBoard(inst) ? FUN_KEYS_USED : padZones(inst)?.map((z) => z.lo)
  if (!keys || keys.includes(note)) return note
  for (let o = 12; o < 128; o += 12) {
    if (keys.includes(note - o)) return note - o
    if (keys.includes(note + o)) return note + o
  }
  return keys[note % keys.length]
}

/** The typing keys in the order they go through a sampler's pads: the home row, then the row above. */
const PAD_KEYS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'", 'w', 'e', 't', 'y', 'u', 'o', 'p']

/** The note a typing key plays on a sampler's pads, or on the pads of the group of Fun sounds that is showing; null when there are fewer pads than that; undefined when it has no pads. */
export function typingNote(inst: PluginState | null | undefined, key: string, group?: string): number | null | undefined {
  // the Fun box shows one group of sounds at a time: the typing keys play the pads that are on the screen
  const fun = funBoard(inst)
  if (fun) return fun.filter((p) => p.cat === (group ?? fun[0].cat))[PAD_KEYS.indexOf(key)]?.note ?? null
  const pads = padZones(inst)
  return pads ? (pads[PAD_KEYS.indexOf(key)]?.lo ?? null) : undefined
}
