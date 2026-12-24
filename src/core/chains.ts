import { defaults } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { uid } from './time'
import type { PluginState } from './types'

const fx = (type: string, preset?: string, over?: Record<string, number>): PluginState => {
  const def = getPlugin(type)
  if (!def) throw new Error('Unknown plugin: ' + type)
  const pre = (preset ? def.presets.find((p) => p.name === preset) : undefined) ?? def.presets[0]
  return { id: uid(), type, params: { ...defaults(def), ...(pre?.params ?? {}), ...(over ?? {}) }, bypass: false, preset: pre?.name ?? '', adv: false }
}

/** Build a ready-made chain by name. */
export function chain(name: string): PluginState[] {
  return CHAIN_PRESETS.find((c) => c.name === name)?.build() ?? []
}

/** Ready-made effect chains: one click loads the whole chain. */
export const CHAIN_PRESETS: { name: string; desc: string; build(): PluginState[] }[] = [
  {
    name: 'Vocal: clear and present',
    desc: 'High-pass, de-esser, compression, EQ, a touch of doubling, plate reverb.',
    build: () => [
      fx('eq', 'Low cut 90 Hz'),
      fx('deesser', 'Normal'),
      fx('compressor', 'Vocal leveler'),
      fx('eq', 'Vocal clarity', { hp: 20 }),
      fx('doubler', 'Tight', { mix: 0.15 }),
      fx('plate', 'Vocal plate', { mix: 0.16 }),
    ],
  },
  {
    name: 'Vocal: warm and close',
    desc: 'Gentler control and a small, dark room.',
    build: () => [
      fx('eq', 'Low cut 90 Hz', { hp: 75 }),
      fx('deesser', 'Gentle'),
      fx('compressor', 'Gentle glue', { thresh: -20, ratio: 3, makeup: 4 }),
      fx('eq', 'Flat', { lsF: 180, lsG: 2, m2F: 5000, m2G: 1.5 }),
      fx('doubler', 'Tight', { mix: 0.08 }),
      fx('plate', 'Small room', { mix: 0.12 }),
    ],
  },
  {
    name: 'Vocal: big chorus double',
    desc: 'Heavy compression, wide doubling and a long plate for stacked choruses.',
    build: () => [
      fx('eq', 'Low cut 90 Hz', { hp: 110 }),
      fx('deesser', 'Strong'),
      fx('compressor', 'Vocal leveler', { thresh: -26, ratio: 5, makeup: 7 }),
      fx('eq', 'Bright air'),
      fx('doubler', 'Wide stack', { mix: 0.5 }),
      fx('plate', 'Long hall', { mix: 0.28 }),
    ],
  },
  {
    name: 'Vocal: old radio',
    desc: 'Narrow band, some grit, spring reverb.',
    build: () => [fx('eq', 'Small radio'), fx('deesser', 'Gentle'), fx('compressor', 'Hard catch', { makeup: 4 }), fx('overdrive', 'Warm push'), fx('spring', 'Short and dark')],
  },
  { name: 'Guitar: clean chime', desc: 'Clean amp, chorus and plate.', build: () => [fx('compressor', 'Gentle glue'), fx('amp', 'Clean chime'), fx('chorus', 'Classic', { mix: 0.3 }), fx('plate', 'Small room')] },
  { name: 'Guitar: crunch rhythm', desc: 'Gate, crunch amp, spring.', build: () => [fx('gate', 'Guitar hum'), fx('amp', 'Crunch rhythm'), fx('spring', 'Amp spring', { mix: 0.18 })] },
  {
    name: 'Guitar: singing lead',
    desc: 'Gate, overdrive into the lead stack, tape echo and plate.',
    build: () => [fx('gate', 'Guitar hum'), fx('overdrive', 'Warm push'), fx('amp', 'Lead stack'), fx('tapedelay', 'Warm echo', { mix: 0.22 }), fx('plate', 'Vocal plate', { mix: 0.15 })],
  },
  { name: 'Guitar: surf', desc: 'Clean amp, tremolo and a deep spring.', build: () => [fx('amp', 'Clean chime'), fx('tremolo', 'Vintage amp'), fx('spring', 'Surf')] },
  { name: 'Bass: tight and round', desc: 'Compression into the bass amp.', build: () => [fx('compressor', 'Bass tighten'), fx('amp', 'Bass round')] },
  { name: 'Bass: growl', desc: 'Driven bass amp with the lows kept.', build: () => [fx('compressor', 'Bass tighten'), fx('amp', 'Bass growl'), fx('eq', 'Flat', { lsF: 80, lsG: 3 })] },
  { name: 'Drums: punchy', desc: 'EQ, parallel smash, safety limiter.', build: () => [fx('eq', 'Kick punch', { hp: 20 }), fx('compressor', 'Drum smash'), fx('limiter', 'Safety')] },
  { name: 'Keys: dreamy', desc: 'Chorus, tape echo, long plate.', build: () => [fx('chorus', 'Slow and wide'), fx('tapedelay', 'Dotted eighth', { mix: 0.25 }), fx('plate', 'Long hall')] },
  { name: 'Lo-fi tape', desc: 'Worn, wobbly and dusty.', build: () => [fx('bitcrusher', 'Lo-fi dust'), fx('eq', 'Flat', { hp: 120, lp: 7000 }), fx('tapedelay', 'Worn tape', { mix: 0.18 }), fx('compressor', 'Gentle glue')] },
  { name: 'Master: gentle polish', desc: 'A little glue and a safety limiter for the whole song.', build: () => [fx('eq', 'Flat', { hp: 28, hsG: 1 }), fx('compressor', 'Gentle glue'), fx('limiter', 'Louder', { gain: 3 })] },
]
