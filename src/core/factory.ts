import { defaults } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { chain } from './chains'
import { starterZone } from './sampler'
import { barBeats, DRUM_VOICES, uid } from './time'
import { PROJECT_VERSION, type AudioClip, type MidiClip, type Note, type Pattern, type PatternClip, type PluginState, type Project, type Track } from './types'

/** Track colours: eight inks taken from Siri's palettes. In the same order as the sets they replace, so old songs map across. */
export const COLORS = ['#d8503c', '#c9ae4a', '#b9cfb8', '#cfa9c0', '#3f55c9', '#8f2f63', '#d56a8c', '#dd7440']
/** Where a track is a mix of others (a bus) its colour opens into the whole run of the palette it comes from. */
const MIX: Record<string, string> = {
  '#d8503c': '#4a1522, #b8382f, #d8503c, #d6c6ab, #b9cfb8',
  '#c9ae4a': '#4a1522, #23405a, #d8503c, #d9763f, #c9ae4a',
  '#b9cfb8': '#22332f, #a8572f, #dd7440, #e592a8, #e3a5dc, #b9cfb8',
  '#cfa9c0': '#544847, #c45b82, #dd7440, #dd8a62, #cfa9c0',
  '#3f55c9': '#1d2466, #3f55c9, #8589bd, #ddcda8, #f5eddc',
  '#8f2f63': '#d8503c, #a52a4d, #8f2f63, #5e2a22, #22332f',
  '#d56a8c': '#dd7440, #d56a8c, #d3a1ba, #eadf9c',
  '#dd7440': '#6a2a20, #dd7440, #e88c95, #e59cc6, #c7b49c',
}
/** The colour stops of a mix track, for a CSS gradient. */
export const mixColors = (c: string) => MIX[c.toLowerCase()] ?? `${c}, ${c}`
const OLD_COLORS = [
  ...['#f82524', '#ccb02b', '#c3dbc3', '#d7afc7', '#0f2cec', '#9d015d', '#e44b81', '#f05807'],
  ...['#f2a391', '#ecd58a', '#b7d6bf', '#d9b6cd', '#a9b6f0', '#c9a0dc', '#f0a9bf', '#f4bd8b'],
  // the first MUSI drafts
  ...['#e2391c', '#eb9a0a', '#0c7a58', '#0e6c8a', '#1c3fd6', '#5a3bd2', '#cf3f8c', '#7d1f2c'],
  ...['#ff5831', '#ffd93b', '#31db92', '#96deea', '#1569ff', '#9292ff', '#ff7bdd', '#ff8b0d'],
  ...['#f0431f', '#f5a31a', '#12a47f', '#3a9bd9', '#2b4ee6', '#7d55f2', '#e85fb4', '#a8323f'],
  '#ff7a59', '#ffc53d', '#7ddc6e', '#3fd0e0', '#6f9bff', '#b88cff', '#ff7fb6', '#c8b46a']
/** The colour a track made before the MUSI look has now. */
export const freshColor = (c: string) => (OLD_COLORS.includes(c.toLowerCase()) ? COLORS[OLD_COLORS.indexOf(c.toLowerCase()) % 8] : c)

/** A plugin instance with default parameters, optionally with a factory preset applied. */
export function newPlugin(type: string, preset?: string): PluginState {
  const def = getPlugin(type)
  if (!def) throw new Error('Unknown plugin: ' + type)
  const pre = (preset ? def.presets.find((p) => p.name === preset) : undefined) ?? def.presets[0]
  return {
    id: uid(),
    type,
    params: { ...defaults(def), ...(pre?.params ?? {}) },
    bypass: false,
    preset: pre?.name ?? '',
    adv: false,
    // a sampler starts with a sound in it: without one every key would be silent
    data: pre?.data ?? (type === 'sampler' ? { zones: [starterZone()] } : undefined),
  }
}

export function newPattern(name: string, steps = 16): Pattern {
  return { id: uid(), name, steps, lanes: DRUM_VOICES.map(() => new Array(steps).fill(0)) }
}

/** Build a pattern from strings: x = hit, X = accent, o = ghost, anything else = rest. */
export function drawPattern(name: string, rows: Record<string, string>, steps = 16): Pattern {
  const pat = newPattern(name, steps)
  const key: Record<string, number> = { kick: 0, snare: 1, clap: 2, rim: 3, chat: 4, ohat: 5, ltom: 6, mtom: 7, htom: 8, bell: 9, cym: 10, shk: 11 }
  for (const [k, row] of Object.entries(rows)) {
    const lane = key[k]
    if (lane === undefined) continue
    for (let s = 0; s < steps && s < row.length; s++) pat.lanes[lane][s] = row[s] === 'X' ? 124 : row[s] === 'x' ? 100 : row[s] === 'o' ? 58 : 0
  }
  return pat
}

export function newTrack(kind: Track['kind'], name: string, index = 0, inst?: PluginState): Track {
  return {
    id: uid(),
    name,
    kind,
    color: COLORS[index % COLORS.length],
    inst: kind === 'inst' ? (inst ?? newPlugin('polysynth')) : null,
    fx: [],
    clips: [],
    patterns: [],
    swing: 0,
    vol: 1,
    pan: 0,
    mute: false,
    solo: false,
    arm: false,
    monitor: false,
    input: 0,
    sends: [],
    out: null,
    auto: [],
    slots: [],
  }
}

/** An instrument track for a plugin type; drum machines get four empty patterns. */
export function instTrack(type: string, preset: string | undefined, name: string, index: number): Track {
  const t = newTrack('inst', name, index, newPlugin(type, preset))
  if (type === 'drums') t.patterns = ['A', 'B', 'C', 'D'].map((n) => newPattern(n))
  return t
}

export const note = (start: number, len: number, pitch: number, vel = 100): Note => ({ id: uid(), start, len, pitch, vel })
export const midiClip = (start: number, len: number, notes: Note[] = [], name = 'Region'): MidiClip => ({ id: uid(), kind: 'midi', name, start, len, notes, loop: 0 })
export const patternClip = (start: number, len: number, chain: number[] = [0], name = 'Beat'): PatternClip => ({ id: uid(), kind: 'pattern', name, start, len, chain })
export const audioClip = (start: number, audioId: string, len: number, name = 'Audio'): AudioClip => ({
  id: uid(),
  kind: 'audio',
  name,
  start,
  audioId,
  len,
  offset: 0,
  gain: 1,
  fadeIn: 0.005,
  fadeOut: 0.005,
  loop: 0,
})

export function newProject(name = 'Untitled song'): Project {
  const now = Date.now()
  return {
    id: uid(),
    name,
    v: PROJECT_VERSION,
    bpm: 120,
    sigNum: 4,
    sigDen: 4,
    loop: { on: false, start: 0, end: 16 },
    metro: false,
    countIn: true,
    tracks: [],
    master: { vol: 1, fx: [], limiter: true },
    scenes: 6,
    midiMap: {},
    created: now,
    modified: now,
  }
}

/** Fill in fields added in later versions so old files keep loading. */
export function migrate(p: Project): Project {
  const base = newProject(p.name)
  const out: Project = { ...base, ...p, master: { ...base.master, ...p.master }, loop: { ...base.loop, ...p.loop } }
  out.tracks = (p.tracks ?? []).map((t, i) => {
    const d = newTrack(t.kind, t.name, i)
    return { ...d, ...t, color: freshColor(t.color ?? d.color), inst: t.kind === 'inst' ? (t.inst ?? d.inst) : null }
  })
  out.v = PROJECT_VERSION
  return out
}

// ---------------------------------------------------------------- templates

const chord = (start: number, len: number, pitches: number[], vel = 90) => pitches.map((p) => note(start, len, p, vel))

export interface Template {
  id: string
  name: string
  desc: string
  build(): Project
}

function withLoop(p: Project, bars: number): Project {
  p.loop = { on: true, start: 0, end: bars * barBeats(p) }
  return p
}

export const TEMPLATES: Template[] = [
  {
    id: 'empty',
    name: 'Empty song',
    desc: 'One synth and one drum machine, nothing recorded.',
    build() {
      const p = newProject()
      const synth = instTrack('keys', 'Concert Grand', 'Piano', 0)
      const dr = instTrack('drums', 'Deep Analog Kit', 'Drums', 1)
      p.tracks = [synth, dr]
      return p
    },
  },
  {
    id: 'synthpop',
    name: 'Synth pop',
    desc: 'Punchy drums, driving bass, a warm pad and a lead waiting to be played.',
    build() {
      const p = newProject('Synth pop')
      p.bpm = 112
      const dr = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
      dr.patterns = [
        drawPattern('A', { kick: 'X...x...x...x...', snare: '....X.......X...', chat: 'x.o.x.o.x.o.x.o.', ohat: '..............x.' }),
        drawPattern('B', { kick: 'X...x...x..xx...', snare: '....X.......X.xx', chat: 'x.o.x.o.x.o.x...', clap: '............x...', htom: '.............x..', ltom: '...............x' }),
        newPattern('C'),
        newPattern('D'),
      ]
      dr.clips = [patternClip(0, 16, [0, 0, 0, 1])]
      const bass = instTrack('polysynth', 'Synthwave Bass', 'Bass', 1)
      const roots = [45, 41, 36, 43]
      const bn: Note[] = []
      roots.forEach((r, bar) => {
        for (let i = 0; i < 8; i++) bn.push(note(bar * 4 + i * 0.5, 0.42, i === 6 ? r + 12 : r, i % 2 ? 84 : 104))
      })
      bass.clips = [midiClip(0, 16, bn, 'Bass line')]
      const pad = instTrack('polysynth', 'Warm Analog Pad', 'Pad', 2)
      pad.vol = 0.8
      pad.clips = [midiClip(0, 16, [...chord(0, 4, [57, 60, 64]), ...chord(4, 4, [57, 60, 65]), ...chord(8, 4, [55, 60, 64]), ...chord(12, 4, [55, 59, 62])], 'Chords')]
      const lead = instTrack('polysynth', 'Classic Saw Lead', 'Lead', 3)
      lead.vol = 0.8
      p.tracks = [dr, bass, pad, lead]
      return withLoop(p, 4)
    },
  },
  {
    id: 'lofi',
    name: 'Lo-fi beat',
    desc: 'Dusty swung drums, electric keys and a round bass.',
    build() {
      const p = newProject('Lo-fi beat')
      p.bpm = 82
      const dr = instTrack('drums', 'Dusty Lo-Fi Kit', 'Drums', 0)
      dr.swing = 0.55
      dr.patterns = [
        drawPattern('A', { kick: 'X.....x...x.....', snare: '....x.......x...', chat: 'x.o.x.o.x.o.x.oo', rim: '.......o........' }),
        drawPattern('B', { kick: 'X.....x..xx.....', snare: '....x.......x..o', chat: 'x.o.x.o.x.o.x.o.', shk: '..x...x...x...x.' }),
        newPattern('C'),
        newPattern('D'),
      ]
      dr.clips = [patternClip(0, 16, [0, 1])]
      const keys = instTrack('polysynth', 'Chorused Electric Keys', 'Keys', 1)
      keys.clips = [
        midiClip(0, 16, [...chord(0, 3.5, [62, 65, 69, 72], 78), ...chord(4, 3.5, [59, 62, 65, 67], 74), ...chord(8, 3.5, [60, 64, 67, 71], 78), ...chord(12, 3.5, [57, 60, 64, 67], 72)], 'Chords'),
      ]
      const bass = instTrack('polysynth', 'Round Analog Bass', 'Bass', 2)
      const bn: Note[] = []
      ;[38, 43, 36, 45].forEach((r, bar) => {
        bn.push(note(bar * 4, 1.4, r, 104), note(bar * 4 + 1.5, 0.4, r, 80), note(bar * 4 + 2.5, 1, r + (bar % 2 ? 7 : 12), 90))
      })
      bass.clips = [midiClip(0, 16, bn, 'Bass line')]
      p.tracks = [dr, keys, bass]
      return withLoop(p, 4)
    },
  },
  {
    id: 'electro',
    name: 'Electro groove',
    desc: 'Four-on-the-floor kick, squelchy bass line and plucked stabs.',
    build() {
      const p = newProject('Electro groove')
      p.bpm = 124
      const dr = instTrack('drums', 'Deep Analog Kit', 'Drums', 0)
      dr.patterns = [
        drawPattern('A', { kick: 'X...X...X...X...', clap: '....x.......x...', chat: 'x.x.xx.x.x.x.xx.', ohat: '..x...x...x...x.' }),
        drawPattern('B', { kick: 'X...X...X...X.x.', clap: '....x.......x...', chat: 'x.x.xx.x.x.x.xx.', ohat: '..x...x...x...x.', bell: '..........x..x..' }),
        newPattern('C'),
        newPattern('D'),
      ]
      dr.clips = [patternClip(0, 16, [0, 0, 0, 1])]
      const bass = instTrack('polysynth', 'Acid Squelch Bass', 'Bass', 1)
      const line = [45, 45, 57, 45, 48, 45, 57, 43, 45, 45, 57, 45, 50, 48, 45, 43]
      const bn: Note[] = []
      for (let bar = 0; bar < 4; bar++) line.forEach((n, i) => bn.push(note(bar * 4 + i * 0.25, i % 4 === 2 ? 0.3 : 0.2, n + (bar === 3 && i > 11 ? 2 : 0), i % 4 === 0 ? 118 : i % 2 ? 70 : 96)))
      bass.clips = [midiClip(0, 16, bn, 'Bass line')]
      const stab = instTrack('polysynth', 'Pluck Keys', 'Stabs', 2)
      const sn: Note[] = []
      for (let bar = 0; bar < 4; bar++) {
        const c = bar < 2 ? [57, 60, 64] : [55, 59, 62]
        sn.push(...chord(bar * 4 + 0.75, 0.3, c, 96), ...chord(bar * 4 + 2.5, 0.3, c, 88))
      }
      stab.clips = [midiClip(0, 16, sn, 'Stabs')]
      stab.vol = 0.85
      p.tracks = [dr, bass, stab]
      return withLoop(p, 4)
    },
  },
  {
    id: 'songwriter',
    name: 'Singer-songwriter',
    desc: 'A vocal track and a guitar track with their effects ready, a shared reverb, and a soft beat to play along to.',
    build() {
      const p = newProject('New song')
      p.bpm = 96
      const reverb = newTrack('bus', 'Reverb', 5)
      reverb.fx = [newPlugin('plate', 'Send (all wet)')]
      const vocal = newTrack('audio', 'Vocal', 6)
      vocal.fx = chain('Vocal: clear and present')
      vocal.sends = [{ bus: reverb.id, level: 0.2 }]
      const guitar = newTrack('audio', 'Guitar', 2)
      guitar.fx = chain('Guitar: clean chime')
      guitar.sends = [{ bus: reverb.id, level: 0.15 }]
      const dr = instTrack('drums', 'Vintage Rhythm Box', 'Drums', 0)
      dr.vol = 0.7
      dr.patterns = [drawPattern('A', { kick: 'x.....x.x.......', rim: '....x.......x...', shk: 'x.x.x.x.x.x.x.x.' }), newPattern('B'), newPattern('C'), newPattern('D')]
      dr.clips = [patternClip(0, 16, [0])]
      const keys = instTrack('polysynth', 'Soft Analog Keys', 'Keys', 1)
      p.tracks = [vocal, guitar, keys, dr, reverb]
      p.metro = true
      return withLoop(p, 4)
    },
  },
  {
    id: 'band',
    name: 'Band recording',
    desc: 'Crunch guitar, bass through an amp, a vocal chain and a drum machine. Plug in and press record.',
    build() {
      const p = newProject('New song')
      p.bpm = 120
      const reverb = newTrack('bus', 'Reverb', 5)
      reverb.fx = [newPlugin('plate', 'Send (all wet)')]
      const guitar = newTrack('audio', 'Guitar', 0)
      guitar.fx = chain('Guitar: crunch rhythm')
      const lead = newTrack('audio', 'Lead guitar', 1)
      lead.fx = chain('Guitar: singing lead')
      const bass = newTrack('audio', 'Bass', 2)
      bass.fx = chain('Bass: tight and round')
      const vocal = newTrack('audio', 'Vocal', 6)
      vocal.fx = chain('Vocal: clear and present')
      vocal.sends = [{ bus: reverb.id, level: 0.2 }]
      const dr = instTrack('drums', 'Rehearsal Room Kit', 'Drums', 3)
      dr.patterns = [
        drawPattern('A', { kick: 'X.....x.x.x.....', snare: '....X.......X...', chat: 'x.x.x.x.x.x.x.x.' }),
        drawPattern('B', { kick: 'X.....x.x.x.....', snare: '....X.......X.xx', chat: 'x.x.x.x.x.x.x...', cym: '................' }),
        newPattern('C'),
        newPattern('D'),
      ]
      dr.clips = [patternClip(0, 16, [0, 0, 0, 1])]
      dr.fx = chain('Drums: punchy')
      p.tracks = [guitar, lead, bass, vocal, dr, reverb]
      return withLoop(p, 4)
    },
  },
  {
    id: 'ambient',
    name: 'Ambient drift',
    desc: 'Slow glassy chords over a dark drone. No drums.',
    build() {
      const p = newProject('Ambient drift')
      p.bpm = 70
      const pad = instTrack('polysynth', 'Glass Pad', 'Glass', 0)
      pad.clips = [midiClip(0, 32, [...chord(0, 8, [60, 64, 67, 71], 70), ...chord(8, 8, [57, 60, 64, 67], 66), ...chord(16, 8, [53, 57, 60, 64], 70), ...chord(24, 8, [55, 59, 62, 64], 66)], 'Chords')]
      const drone = instTrack('polysynth', 'Dark Drone Pad', 'Drone', 1)
      drone.vol = 0.7
      drone.clips = [midiClip(0, 32, [note(0, 16, 36, 80), note(16, 8, 41, 80), note(24, 8, 43, 80)], 'Drone')]
      const lead = instTrack('polysynth', 'Soft Sine Lead', 'Melody', 2)
      p.tracks = [pad, drone, lead]
      return withLoop(p, 8)
    },
  },
]
