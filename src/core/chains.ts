import { defaults } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { uid } from './time'
import type { PluginState, Project } from './types'

const fx = (type: string, preset?: string, over?: Record<string, number>): PluginState => {
  const def = getPlugin(type)
  if (!def) throw new Error('Unknown plugin: ' + type)
  const pre = (preset ? def.presets.find((p) => p.name === preset) : undefined) ?? def.presets[0]
  return { id: uid(), type, params: { ...defaults(def), ...(pre?.params ?? {}), ...(over ?? {}) }, bypass: false, preset: pre?.name ?? '', adv: false }
}

/** Effects that follow a key (Harmony, Tuned Ring) are set to the song's key as they are added. A song with no key set counts as C major. */
export function tuneToSong<T extends PluginState[]>(fx: T, key: Project['key']): T {
  for (const f of fx) {
    if ((f.type !== 'harmony' && f.type !== 'ring') || !key) continue
    f.params.key = key.root
    if (key.scale === 'own') continue
    // a minor chord in a major song is the one thing that would clash; fifths and octaves fit either
    if (f.type === 'ring') f.params.chord = f.params.chord === 2 || f.params.chord === 3 ? (key.scale === 'minor' ? 2 : 3) : f.params.chord
    else f.params.scale = key.scale === 'minor' ? 1 : 0
  }
  return fx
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
  {
    name: 'Vocal: airy pop',
    desc: 'Tight and bright with air on top, a slap of echo and a short plate. Sits on top of a busy beat.',
    build: () => [
      fx('eq', 'Low cut 90 Hz', { hp: 100 }),
      fx('deesser', 'Normal'),
      fx('compressor', 'Vocal leveler', { thresh: -24, ratio: 4, makeup: 6 }),
      fx('eq', 'Bright air'),
      fx('delay', 'Slap', { mix: 0.1 }),
      fx('plate', 'Vocal plate', { mix: 0.14 }),
    ],
  },
  {
    name: 'Vocal: harmonies added',
    desc: 'The lead, cleaned up, with a third above and a fifth above sung along in the song’s key.',
    build: () => [
      fx('eq', 'Low cut 90 Hz'),
      fx('deesser', 'Normal'),
      fx('compressor', 'Vocal leveler'),
      fx('harmony', 'Third and fifth above', { level: 0.4 }),
      fx('plate', 'Vocal plate', { mix: 0.18 }),
    ],
  },
  {
    name: 'Vocal: backing, tucked behind',
    desc: 'For doubles and backing takes: thinner, softer on top, wide and further back, so they blend under the lead.',
    build: () => [
      fx('eq', 'Low cut 90 Hz', { hp: 160 }),
      fx('deesser', 'Strong'),
      fx('compressor', 'Vocal leveler', { thresh: -28, ratio: 5, makeup: 5 }),
      fx('eq', 'Flat', { m2F: 3000, m2G: -3, hsG: -2 }),
      fx('doubler', 'Wide stack', { mix: 0.45 }),
      fx('hall', 'Vocal hall', { mix: 0.3 }),
    ],
  },
  {
    name: 'Blend: glue for a group',
    desc: 'For a bus that several tracks play into (all the vocals, the whole beat): gentle compression and tape so they move as one.',
    build: () => [fx('eq', 'Flat', { hp: 30 }), fx('compressor', 'Gentle glue'), fx('tape', 'Warm glue')],
  },
  {
    name: 'Blend: room for the voice',
    desc: 'For the beat or the instruments under a singer: a dip where the voice lives and a little less top, so the voice comes through without turning it up.',
    build: () => [fx('eq', 'Flat', { m2F: 2800, m2G: -3.5, hsG: -1 }), fx('compressor', 'Gentle glue')],
  },
  {
    name: 'Blend: beat, punch and glue',
    desc: 'Drums and bass together: snap on the hits, glue, the low end in the middle.',
    build: () => [fx('punch', 'Snap'), fx('compressor', 'Gentle glue'), fx('stereo', 'Bass in the middle'), fx('limiter', 'Safety')],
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
  { name: 'Guitar: tweed blues', desc: 'A small tweed amp on the edge, with spring reverb.', build: () => [fx('amp', 'Tweed blues'), fx('spring', 'Amp spring', { mix: 0.2 })] },
  { name: 'Guitar: jangle', desc: 'Compressor, the chiming amp, a little chorus and a room.', build: () => [fx('compressor', 'Gentle glue'), fx('amp', 'Jangle'), fx('chorus', 'Classic', { mix: 0.2 }), fx('hall', 'Small room')] },
  { name: 'Guitar: modern heavy', desc: 'Gate, a tightening overdrive, the modern high-gain amp, a short room.', build: () => [fx('gate', 'Guitar hum'), fx('overdrive', 'Warm push'), fx('amp', 'Modern rhythm, scooped'), fx('hall', 'Small room', { mix: 0.1 })] },
  { name: 'Guitar: funk wah', desc: 'Auto-wah into a clean amp.', build: () => [fx('compressor', 'Gentle glue'), fx('filter', 'Funk quack'), fx('amp', 'Clean chime')] },
  { name: 'Guitar: jazz', desc: 'A warm clean combo and a small room.', build: () => [fx('amp', 'Jazz, warm and round'), fx('hall', 'Small room', { mix: 0.14 })] },
  { name: 'Guitar: seventies rock', desc: 'A loud stack, with a slap of delay.', build: () => [fx('gate', 'Guitar hum'), fx('amp', 'Seventies rock rhythm'), fx('delay', 'Slap', { mix: 0.15 })] },
  { name: 'Guitar: heavy riffs', desc: 'Gate, distortion pedal into a clean loud amp, big cabinet.', build: () => [fx('gate', 'Guitar hum'), fx('distortion', 'Heavy and scooped'), fx('amp', 'Clean chime', { cab: 2 })] },
  { name: 'Guitar: rhythm delay', desc: 'Compressor, clean amp and dotted-eighth repeats in time with the song.', build: () => [fx('compressor', 'Gentle glue'), fx('amp', 'Jangle'), fx('delay', 'Dotted eighth, for rhythms')] },
  { name: 'Guitar: solo', desc: 'Lead amp, echo that stays out of the way while you play, and a hall.', build: () => [fx('gate', 'Guitar hum'), fx('amp', 'Modern lead'), fx('delay', 'Solo echo, out of the way'), fx('hall', 'Concert hall', { mix: 0.15 })] },
  { name: 'Guitar: octave riff', desc: 'An octave below, into a crunchy amp.', build: () => [fx('octaver', 'Octave below'), fx('amp', 'Crunch rhythm')] },
  { name: 'Bass: rock grind', desc: 'Compression into a driven tube stack and an eight-by-ten.', build: () => [fx('compressor', 'Bass tighten'), fx('amp', 'Bass, rock grind')] },
  { name: 'Bass: distorted, lows kept', desc: 'Distortion on the top of the note only, clean amp.', build: () => [fx('compressor', 'Bass tighten'), fx('distortion', 'Bass growl'), fx('amp', 'Bass, clean and punchy')] },
  { name: 'Bass: sub octave', desc: 'A note an octave below for weight, modern amp.', build: () => [fx('octaver', 'Sub under the bass'), fx('compressor', 'Bass tighten'), fx('amp', 'Bass, modern and clear')] },
  { name: 'Bass: funk filter', desc: 'An envelope filter that opens as you dig in.', build: () => [fx('compressor', 'Bass tighten'), fx('filter', 'Funk quack', { cutoff: 250 }), fx('amp', 'Bass, clean and punchy')] },
  { name: 'Bass: clean and punchy', desc: 'Compression, the solid-state bass amp and a four-by-ten.', build: () => [fx('compressor', 'Bass tighten'), fx('amp', 'Bass, clean and punchy'), fx('stereo', 'Mono')] },
  { name: 'Drums: snap and room', desc: 'Transient shaper for the hit, a drum room around it.', build: () => [fx('punch', 'Snap'), fx('eq', 'Kick punch', { hp: 20 }), fx('hall', 'Drum room', { mix: 0.15 }), fx('limiter', 'Safety')] },
  { name: 'Drums: stadium', desc: 'A huge room that slams shut after every hit, the kick left dry.', build: () => [fx('punch', 'Snap'), fx('slam', 'Stadium snare'), fx('limiter', 'Safety')] },
  { name: 'Drums: film trailer', desc: 'Slow, dark and enormous. Made for the Film Trailer kit.', build: () => [fx('slam', 'Trailer hits'), fx('hall', 'Cathedral', { mix: 0.14 }), fx('limiter', 'Safety')] },
  { name: 'Drums: a chord inside', desc: 'Every hit rings in the key of the song.', build: () => [fx('ring', 'Chord in the beat'), fx('hall', 'Small room', { mix: 0.12 }), fx('limiter', 'Safety')] },
  { name: 'Drums: stutter fills', desc: 'A little roll at the end of every two bars.', build: () => [fx('stutter', 'Little fill, every 2 bars'), fx('hall', 'Drum room', { mix: 0.12 })] },
  { name: 'Drums: build to the drop', desc: 'Every fourth bar turns into a roll that rises and speeds up.', build: () => [fx('stutter', 'Rising to the drop'), fx('slam', 'Short and hard', { mix: 0.3 }), fx('limiter', 'Safety')] },
  { name: 'Drums: backwards', desc: 'The room swells up after each hit instead of dying away.', build: () => [fx('slam', 'Sucked backwards'), fx('limiter', 'Safety')] },
  { name: 'Drums: underwater', desc: 'Muffled and drifting, in a wide hall.', build: () => [fx('filter', 'Muffled, next room', { cutoff: 900 }), fx('chorus', 'Slow and wide', { mix: 0.35 }), fx('hall', 'Chamber', { mix: 0.3 })] },
  { name: 'Drums: dub echoes', desc: 'Dotted repeats that wander off, and a splash of spring.', build: () => [fx('tapedelay', 'Dotted eighth', { mix: 0.28, feedback: 0.55 }), fx('spring', 'Short and dark', { mix: 0.22 }), fx('limiter', 'Safety')] },
  { name: 'Drums: broken machine', desc: 'Crushed, clipped and stuttering.', build: () => [fx('distortion', 'Light crunch', { level: 0.45 }), fx('bitcrusher', 'Lo-fi dust', { mix: 0.5 }), fx('stutter', 'Falling down the stairs'), fx('limiter', 'Safety')] },
  { name: 'Keys: cassette', desc: 'A piano or electric piano as if off a worn tape.', build: () => [fx('tape', 'Lo-fi keys'), fx('eq', 'Flat', { hp: 90, lp: 8000 }), fx('hall', 'Small room', { mix: 0.12 })] },
  { name: 'Pad: pumping', desc: 'Breathes on every beat, wide, in a long hall.', build: () => [fx('pump', 'Four on the floor'), fx('stereo', 'Wide top, tight bottom'), fx('hall', 'Concert hall', { mix: 0.3 })] },
  { name: 'Synth: filter sweep', desc: 'A two-bar low-pass sweep in time with the song, and echo.', build: () => [fx('filter', 'Dance floor sweep, 2 bars'), fx('tapedelay', 'Dotted eighth', { mix: 0.2 })] },
  { name: 'Vocal: big hall', desc: 'Leveled and bright, in a long hall that starts a moment after the voice.', build: () => [fx('eq', 'Low cut 90 Hz'), fx('deesser', 'Normal'), fx('compressor', 'Vocal leveler'), fx('eq', 'Bright air'), fx('hall', 'Vocal hall', { mix: 0.25 })] },
  { name: 'Master: warm tape', desc: 'Tape warmth, bass kept in the middle, a safety limiter.', build: () => [fx('tape', 'Warm glue'), fx('stereo', 'Bass in the middle'), fx('limiter', 'Louder', { gain: 2 })] },
  { name: 'Master: loud and wide', desc: 'Glue, a little more width up top, and a firm limiter.', build: () => [fx('eq', 'Flat', { hp: 28, hsG: 1.5 }), fx('compressor', 'Gentle glue'), fx('stereo', 'Wide top, tight bottom', { width: 1.25 }), fx('limiter', 'Loud and tight')] },
  { name: 'Master: gentle polish', desc: 'A little glue and a safety limiter for the whole song.', build: () => [fx('eq', 'Flat', { hp: 28, hsG: 1 }), fx('compressor', 'Gentle glue'), fx('limiter', 'Louder', { gain: 3 })] },
]
