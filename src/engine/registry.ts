import { cartoon } from './effects/cartoon'
import { tapedelay } from './effects/delay'
import { amp, bitcrusher, fuzz, overdrive } from './effects/drive'
import { compressor, deesser, eq, gate, limiter } from './effects/dynamics'
import { ring, slam, stutter } from './effects/drumfx'
import { chorus, doubler, flanger, phaser, tremolo, vibrato } from './effects/modulation'
import { delay, distortion, octaver } from './effects/guitar'
import { harmony } from './effects/harmony'
import { filter, hall, pump, punch, stereo, tape } from './effects/more'
import { plate, spring } from './effects/reverb'
import { drums } from './instruments/drums'
import { fm } from './instruments/fm'
import { fun } from './instruments/fun'
import { keys } from './instruments/keys'
import { organ } from './instruments/organ'
import { pluck } from './instruments/pluck'
import { sampler } from './instruments/sampler'
import { strings } from './instruments/strings'
import { polysynth } from './instruments/polysynth'
import { winds } from './instruments/winds'
import type { PluginDef } from './plugin'

/** Every instrument and effect. Add a module here and it appears in the app. */
export const PLUGINS: PluginDef[] = [
  keys,
  pluck,
  polysynth,
  drums,
  fm,
  organ,
  strings,
  winds,
  sampler,
  fun,
  eq,
  compressor,
  gate,
  limiter,
  deesser,
  punch,
  pump,
  stereo,
  filter,
  chorus,
  phaser,
  flanger,
  tremolo,
  vibrato,
  doubler,
  tapedelay,
  delay,
  plate,
  spring,
  hall,
  overdrive,
  distortion,
  fuzz,
  octaver,
  harmony,
  cartoon,
  bitcrusher,
  tape,
  amp,
  stutter,
  slam,
  ring,
]

const byId = new Map<string, PluginDef>()
for (const p of PLUGINS) byId.set(p.id, p)

export const getPlugin = (id: string) => byId.get(id)
export const instruments = () => PLUGINS.filter((p) => p.kind === 'inst')
export const effects = () => PLUGINS.filter((p) => p.kind === 'fx')

/** Used by tests to add probe plugins. */
export function registerPlugin(def: PluginDef) {
  if (!byId.has(def.id)) PLUGINS.push(def)
  byId.set(def.id, def)
}
