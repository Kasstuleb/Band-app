/**
 * The drummer: writes drum parts so you do not have to. Pick a style, say how
 * busy and how loud, and it fills four patterns (the groove, a variation, a
 * fill, and the groove with a crash to land on) and the order to play them in.
 *
 * Each style is a grid of how much every hit matters: 9 is the backbone and is
 * always played, lower numbers only come in as "Complexity" goes up. That is
 * all a style is, so adding one is adding a few lines here.
 */
import { defaults } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { newPattern } from './factory'
import { STEP, uid } from './time'
import type { Pattern, Project, Track } from './types'

export interface DrummerSettings {
  style: string
  /** 0 = only the backbone, 1 = everything the style has */
  complexity: number
  /** 0 = brushed and quiet, 1 = hit hard */
  loudness: number
  /** 0 = none, up to 1 = a long fill every four bars */
  fills: number
  /** a different number gives a different take of the same settings */
  seed: number
  /** the kit the drummer last put on the track for a style: as long as that is still the kit, a new style may bring its own */
  kit?: string
  /** false once the player has said the kit is theirs to choose */
  autoKit?: boolean
}

/** The kinds of style, in the order they are offered. */
export const DRUMMER_GROUPS = ['Band', 'Quiet', 'Beats', 'World'] as const
export type DrummerGroup = (typeof DRUMMER_GROUPS)[number]

export const DRUMMER_DEFAULT: DrummerSettings = { style: 'rock', complexity: 0.45, loudness: 0.6, fills: 0.5, seed: 1 }

// lanes of a pattern, by the letters used below
const LANE: Record<string, number> = { k: 0, s: 1, c: 2, r: 3, h: 4, o: 5, l: 6, m: 7, t: 8, b: 9, y: 10, a: 11 }

export interface DrummerStyle {
  id: string
  name: string
  desc: string
  /** tempo it feels best at */
  bpm: number
  swing: number
  /** importance of each hit, per voice: k kick, s snare, c clap, r rim, h closed hat, o open hat, b cowbell, y cymbal, a shaker; g = quiet ghost notes on the snare */
  g: Record<string, string>
  /** played softly, the snare becomes a rim click */
  softRim?: boolean
  /** where it is found: a band's drummer, quiet playing, programmed beats, or rhythms from elsewhere */
  group: DrummerGroup
  /** steps to a beat, when that is not four: six where a beat falls into three (6/8) */
  beat?: number
  /** the kit it sounds right on (a preset of the drum machine); the drummer puts it on unless the player chose a kit */
  kit: string
}

export const DRUMMER_STYLES: DrummerStyle[] = [
  // --- a band's drummer, on a kit of real drums
  { id: 'rock', name: 'Rock', group: 'Band', kit: 'Rehearsal Room Kit', desc: 'Straight eighths, snare on two and four.', bpm: 120, swing: 0, g: { k: '9.....5.9.5....3', s: '....9.......9...', g: '.......3.3....2.', h: '9.9.9.9.9.9.9.9.', o: '..............4.' } },
  { id: 'pop', name: 'Pop', group: 'Band', kit: 'Rehearsal Room Kit', desc: 'A tidy backbeat with claps.', bpm: 110, swing: 0, g: { k: '9.....7.5.7.....', s: '....9.......9...', c: '....6.......6...', h: '9.9.9.9.9.9.9.9.', o: '..............5.', a: '3.3.3.3.3.3.3.3.' } },
  { id: 'halftime', name: 'Half-time', group: 'Band', kit: 'Big Room Rock Kit', desc: 'Heavy and slow: the snare lands once a bar.', bpm: 140, swing: 0, g: { k: '9.....6...5..4..', s: '........9.......', g: '..............3.', h: '9.9.9.9.9.9.9.9.', o: '......5.........', y: '4...............' } },
  { id: 'funk', name: 'Funk', group: 'Band', kit: 'Dead Seventies Kit', desc: 'Sixteenths on the hat, a kick that dodges the beat, quiet ghost notes.', bpm: 100, swing: 0.15, g: { k: '9..6......8..5..', s: '....9.......9...', g: '..3....5.5....4.', h: '9797979797979797', o: '......5.......5.' } },
  { id: 'disco', name: 'Disco', group: 'Band', kit: 'Dead Seventies Kit', desc: 'Four on the floor with open hats on every off-beat.', bpm: 118, swing: 0, g: { k: '9...9...9...9...', s: '....9.......9...', c: '....5.......5...', o: '..9...9...9...9.', h: '9..69..69..69..6' } },
  { id: 'motown', name: 'Soul stomp', group: 'Band', kit: 'Dead Seventies Kit', desc: 'Snare on all four beats, tambourine-like shaker.', bpm: 126, swing: 0, g: { k: '9.....6.9.6.....', s: '9...9...9...9...', h: '9.9.9.9.9.9.9.9.', a: '6.6.6.6.6.6.6.6.' } },
  { id: 'shuffle', name: 'Shuffle', group: 'Band', kit: 'Rehearsal Room Kit', desc: 'A rolling blues shuffle: every beat leans into the next.', bpm: 104, swing: 0.6, g: { k: '9......59......5', s: '....9.......9...', g: '.......3.......3', h: '9..99..99..99..9', o: '..............3.' } },
  { id: 'train', name: 'Train beat', group: 'Band', kit: 'Rehearsal Room Kit', desc: 'Country: the snare chugs along in sixteenths, with a push on two and four.', bpm: 108, swing: 0, g: { k: '9.......9.....5.', s: '....9.......9...', g: '9999999999999999', h: '....6.......6...', o: '......3.......4.', y: '4...............' } },
  { id: 'motorik', name: 'Motorik', group: 'Band', kit: 'Garage Kit', desc: 'Steady and driving, on and on: made for long roads.', bpm: 148, swing: 0, g: { k: '9...9.7.9...9.7.', s: '....9.......9...', g: '...3.......3....', h: '9.9.9.9.9.9.9.9.', o: '..............4.' } },
  { id: 'punk', name: 'Punk', group: 'Band', kit: 'Garage Kit', desc: 'Fast and loud, open hats, no time to think.', bpm: 176, swing: 0, g: { k: '9.9...7.9.9...7.', s: '....9.......9...', g: '.......4.......4', o: '9.9.9.9.9.9.9.9.', y: '5...............' } },
  // --- quiet playing: brushes, rim clicks and shakers, with room for a voice
  { id: 'ballad', name: 'Ballad', group: 'Quiet', kit: 'Quiet Brushes Kit', desc: 'Slow and open, with room for a voice.', bpm: 70, swing: 0, softRim: true, g: { k: '9.........6.....', s: '........9.......', h: '9.9.9.9.9.9.9.9.', o: '..............3.', y: '3...............' } },
  { id: 'brushes', name: 'Brushes', group: 'Quiet', kit: 'Brushes Kit', desc: 'Jazz with brushes: the ride keeps time, the snare whispers and stirs.', bpm: 124, swing: 0.45, g: { b: '9...9..79...9..7', h: '....9.......9...', a: '7.......7.......', k: '6.......4.....3.', s: '..........5.....', g: '......4......3.4' } },
  { id: 'lounge', name: 'Late lounge', group: 'Quiet', kit: 'Quiet Brushes Kit', desc: 'Half asleep: a brushed snare stirred in circles, a soft kick now and then.', bpm: 76, swing: 0.4, softRim: true, g: { a: '9...9...9...9...', k: '9.........5.....', s: '........7.......', h: '....7.......7...', b: '..4...4...4...4.', g: '...............3' } },
  { id: 'folk', name: 'Campfire', group: 'Quiet', kit: 'Quiet Brushes Kit', desc: 'A soft kick, a rim click and a shaker: just enough for a guitar and a song.', bpm: 96, swing: 0, softRim: true, g: { k: '9.......9.6.....', r: '....9.......9...', a: '9.7.9.7.9.7.9.7.', g: '......3......2..', h: '..............3.' } },
  { id: 'softpop', name: 'Soft pop', group: 'Quiet', kit: 'Quiet Brushes Kit', desc: 'A gentle backbeat that stays out of the way.', bpm: 100, swing: 0, softRim: true, g: { k: '9.....6.9.......', s: '....9.......9...', h: '9.9.9.9.9.9.9.9.', o: '..............3.', a: '....5.......5...' } },
  { id: 'toms', name: 'Low toms', group: 'Quiet', kit: 'Brushes Kit', desc: 'A slow roll round the toms instead of hats: dark and patient.', bpm: 88, swing: 0, softRim: true, g: { k: '9.......9.......', l: '..9.9.....9.9...', m: '......7.......7.', t: '...............3', s: '............9...', a: '5.5.5.5.5.5.5.5.' } },
  { id: 'pulse', name: 'Heartbeat', group: 'Quiet', kit: 'Quiet Brushes Kit', desc: 'Almost nothing: a pulse on the kick and a tick now and then.', bpm: 84, swing: 0, softRim: true, g: { k: '9.....7.9.....5.', h: '..9...5...9...5.', r: '............6...', a: '....4.......3...' } },
  // --- programmed beats, on drum machines
  { id: 'boombap', name: 'Boom bap', group: 'Beats', kit: 'Boom Bap Kit', desc: 'Swung hip-hop: fat kick, cracking snare.', bpm: 90, swing: 0.55, g: { k: '9......5..8..3..', s: '....9.......9...', g: '...............2', h: '9.9.9.9.9.9.9.9.', o: '......4.........' } },
  { id: 'lofi', name: 'Lo-fi', group: 'Beats', kit: 'Dusty Lo-Fi Kit', desc: 'Dusty, lazy and soft.', bpm: 78, swing: 0.6, softRim: true, g: { k: '9......6..7.....', s: '....9.......9...', h: '9.9.9.9.9.9.9.9.', a: '.4.4.4.4.4.4.4.4', o: '..............3.' } },
  { id: 'trap', name: 'Trap', group: 'Beats', kit: 'Sub Trap Kit', desc: 'Slow snare on three, busy hats, long low kicks.', bpm: 140, swing: 0, g: { k: '9......6..7....4', s: '........9.......', c: '........9.......', h: '9797979797979797', o: '..............5.', r: '...3......3.....' } },
  { id: 'house', name: 'House', group: 'Beats', kit: 'House Classic Kit', desc: 'Four on the floor, clap on two and four, open hat between.', bpm: 124, swing: 0, g: { k: '9...9...9...9...', c: '....9.......9...', o: '..9...9...9...9.', h: '8..58..58..58..5', a: '4444444444444444', r: '.......3......3.' } },
  { id: 'techno', name: 'Techno', group: 'Beats', kit: 'Techno Thump Kit', desc: 'Relentless kick, ticking hats, rim shots off the beat.', bpm: 130, swing: 0, g: { k: '9...9...9...9...', o: '..9...9...9...9.', h: '7777777777777777', r: '...6..6...6..6..', c: '....6.......6...' } },
  { id: 'garage', name: 'Two-step', group: 'Beats', kit: 'Tight Dance Kit', desc: 'Skipping kick, swung hats, snare on two and four.', bpm: 132, swing: 0.5, g: { k: '9.........9..4..', s: '....9.......9...', h: '9.99.99.9.99.99.', o: '......5.........', r: '.......4......3.' } },
  { id: 'dnb', name: 'Drum and bass', group: 'Beats', kit: 'Club Punch Kit', desc: 'Fast breakbeat: kick, snare, kick-kick, snare.', bpm: 172, swing: 0, g: { k: '9.4.......9...3.', s: '....9.......9...', g: '.......4.4....3.', h: '9.9.9.9.9.9.9.9.', o: '..............4.' } },
  // --- rhythms from elsewhere, on hand drums as much as on a kit
  { id: 'reggae', name: 'One drop', group: 'World', kit: 'Half-Time Dub Kit', desc: 'Kick and rim together on three, nothing on one.', bpm: 76, swing: 0.4, softRim: true, g: { k: '3.......9.......', r: '........9.......', s: '..............2.', h: '9.9.9.9.9.9.9.9.', o: '..............4.' } },
  { id: 'bossa', name: 'Bossa', group: 'World', kit: 'Quiet Brushes Kit', desc: 'Gentle Latin: rim clicks, a soft two-note kick, shaker.', bpm: 130, swing: 0, softRim: true, g: { k: '9..9....9..9....', r: '9..9..9...9.9...', h: '9.9.9.9.9.9.9.9.', a: '5555555555555555' } },
  { id: 'afro', name: 'Afrobeat', group: 'World', kit: 'Rehearsal Room Kit', desc: 'A kick that talks, a snare that answers late, hats that never stop.', bpm: 104, swing: 0.1, g: { k: '9..7..9...7.9...', s: '....9..5....9.5.', h: '9.979.979.979.97', a: '5555555555555555', o: '..............4.' } },
  { id: 'samba', name: 'Samba', group: 'World', kit: 'Rumba Night Kit', desc: 'A heartbeat on the low drum under a shaker that runs and a click that dances.', bpm: 100, swing: 0, g: { k: '9..99..99..99..9', a: '9797979797979797', r: '9.9.99.9.9.99.9.', t: '......5.......5.', b: '....6.......6...' } },
  { id: 'cumbia', name: 'Cumbia', group: 'World', kit: 'Street Percussion Kit', desc: 'A lazy gallop: the scraper goes chk, chk-chk and the low drum walks.', bpm: 92, swing: 0, g: { k: '9...9...9...9...', o: '9.999.999.999.99', r: '....9.......9...', m: '..7...7...7...7.', b: '9.......6.......' } },
  { id: 'march', name: 'Slow march', group: 'World', kit: 'Taiko Temple Kit', desc: 'Big drums far apart, for something that is coming.', bpm: 72, swing: 0, g: { k: '9.......9.....6.', l: '....9.......9.9.', s: '..........5.....', h: '..6...6...6...6.', y: '3...............' } },
]

export const drummerStyle = (id: string) => DRUMMER_STYLES.find((s) => s.id === id) ?? DRUMMER_STYLES[0]

/** The bar the drummer writes in. */
export interface Meter {
  num: number
  den: number
}

const COMMON: Meter = { num: 4, den: 4 }

/** Counted in beats that fall into three, as 6/8 is in two of them. */
export const inThrees = (m: Meter) => m.den >= 8 && m.num >= 6 && m.num % 3 === 0

/** Steps in a bar: whole ones, whatever time signature a file has brought. */
export const meterSteps = (m: Meter) => Math.max(1, Math.round((m.num * 16) / m.den))

/**
 * The meter that one pattern holds in a song: a bar of it, or, where a bar is too short for a groove or longer than a
 * pattern can be, a few bars together or an even part of one. So the patterns always come round with the bars.
 */
export function patternMeter(p: { sigNum: number; sigDen: number }): Meter {
  let num = p.sigNum
  const odd = () => ((num * 16) / p.sigDen) % 1 !== 0
  for (let k = 2; (meterSteps({ num, den: p.sigDen }) < 8 || odd()) && k <= 64; k++) num = p.sigNum * k
  for (let k = 2; meterSteps({ num, den: p.sigDen }) > 32 && k <= p.sigNum; k++) if (p.sigNum % k === 0) num = p.sigNum / k
  return { num, den: p.sigDen }
}

/** Where the four steps of a beat fall when the beat has six: long and short, as in a shuffle. */
const THREES = [0, 2, 4, 5]

/** A beat of four steps played as one of six. A voice that keeps time (hats, shaker, cymbals: `time`), with the beat and the "and" both played, plays every eighth, or every step. */
function toThrees(cell: string, time: boolean): string {
  const out = ['.', '.', '.', '.', '.', '.']
  for (let i = 0; i < 4; i++) if (cell[i] !== '.') out[THREES[i]] = cell[i]
  if (time && cell[0] !== '.' && cell[2] !== '.') {
    if (out[2] === '.') out[2] = cell[2]
    if (cell[1] !== '.' && cell[3] !== '.') out[1] = out[3] = cell[1] < cell[3] ? cell[1] : cell[3]
  }
  return out.join('')
}

/**
 * A style in another meter. The styles are written in four; cutting that short after three beats, or after a beat and
 * a half, left a bar that did not count as three-four or six-eight. So whole beats are chosen instead: the first, the
 * ones with the snare, and the last, which leads on. `answer` takes the second half of the bar where that is the same
 * groove with other kicks, for the variation. Meters it has no better idea for repeat the bar of four, as they did.
 */
export function styleIn(style: DrummerStyle, m: Meter, answer = false): DrummerStyle {
  const threes = inThrees(m)
  if (!threes && !(m.num === 3 && m.den === 4)) return style
  const cell = (row: string, i: number) => row.slice(i * 4, i * 4 + 4)
  // how strongly the snare (or what stands in for it) comes on a beat
  const back = (i: number) => {
    const at = (row: string | undefined) => (row && row[i * 4] !== '.' ? Number(row[i * 4]) : 0)
    return Math.max(at(style.g.s), at(style.g.c)) || at(style.g.r) / 2
  }
  let beats: number[]
  if (!threes) beats = back(2) > Math.max(back(1), back(3)) ? [0, 1, 2] : [0, 1, 3]
  else {
    const hit = [1, 2, 3].reduce((a, i) => (back(i) > back(a) ? i : a), 1)
    const two = answer && hit === 1 && back(3) >= back(1) && style.g.k?.[8] === '9' ? [2, 3] : [0, hit]
    const n = m.num / 3
    beats = n === 2 ? two : n === 3 ? [0, 1, 3] : Array.from({ length: n }, (_, i) => i % 4)
  }
  const g: Record<string, string> = {}
  for (const [k, row] of Object.entries(style.g)) g[k] = beats.map((i) => (threes ? toThrees(cell(row, i), 'hoabyg'.includes(k)) : cell(row, i))).join('')
  // three to a beat is a swing already
  return { ...style, g, ...(threes ? { swing: 0, beat: 6 } : {}) }
}

/** A repeatable random number in 0..1 from a few integers. */
function rnd(seed: number, a: number, b: number, c = 0): number {
  let x = (Math.imul(seed | 0, 374761393) + Math.imul(a | 0, 668265263) + Math.imul(b | 0, 2246822519) + Math.imul(c | 0, 3266489917)) | 0
  x = Math.imul(x ^ (x >>> 13), 1274126177)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/** How hard the main hits land with Loudness at nothing (of 127). */
const SOFTEST = 34

const clampVel = (v: number) => Math.max(1, Math.min(127, Math.round(v)))

/**
 * One bar of a style. `take` picks which of the hits that are on the edge of
 * being played come in, so two bars differ a little, as two bars from a
 * drummer do.
 *
 * The seed is "Another take": each one moves a couple of the hits nearest the
 * edge (one that was just left out comes in, one that was just in drops out),
 * so that every new take is heard, whatever the style and wherever the pad
 * is. The backbone of the style is never touched.
 */
export function drummerBar(style: DrummerStyle, s: DrummerSettings, steps: number, take: number): number[][] {
  const lanes: number[][] = Array.from({ length: 12 }, () => new Array<number>(steps).fill(0))
  // from a whisper to a full hit: softly played is properly soft, not only a little less loud
  const base = SOFTEST + (124 - SOFTEST) * s.loudness
  const rim = !!style.softRim && s.loudness < 0.35
  // how much each place in the bar matters (0 = always played, 1 = only at full complexity), and whether it is a ghost note
  const need: (number | undefined)[][] = Array.from({ length: 12 }, () => new Array<number | undefined>(steps).fill(undefined))
  const ghosts: boolean[][] = Array.from({ length: 12 }, () => new Array<boolean>(steps).fill(false))
  for (const [key, row] of Object.entries(style.g)) {
    const ghost = key === 'g'
    let lane = LANE[ghost ? 's' : key]
    if (lane === undefined) continue
    if (lane === 1 && rim) lane = 3
    for (let i = 0; i < steps; i++) {
      const ch = row[i % row.length]
      if (ch === '.' || ch === undefined) continue
      const n = (9 - Number(ch)) / 8 // 9 -> 0 (always) ... 1 -> 1 (only at full complexity)
      const was = need[lane][i]
      if (was === undefined || n < was) {
        need[lane][i] = n
        ghosts[lane][i] = ghost
      }
    }
  }
  // which hits are played: the backbone always, the rest as complexity allows
  const on: boolean[][] = need.map((row, lane) =>
    row.map((n, i) => {
      if (n === undefined) return false
      // hits near the edge come and go from bar to bar
      const edge = n > 0 ? (rnd(1, take, lane, i) - 0.5) * 0.14 : 0
      return s.complexity + edge >= n
    }),
  )
  // another take: turn round two of the hits nearest the edge
  const k = Math.round(s.seed) - 1
  if (k !== 0) {
    const near: { lane: number; i: number; d: number }[] = []
    for (let lane = 0; lane < 12; lane++)
      for (let i = 0; i < steps; i++) {
        const n = need[lane][i]
        if (n === undefined || n === 0) continue
        // a closed hat under an open one is not heard, so moving it would change nothing
        if (lane === 4 && need[5][i] !== undefined) continue
        near.push({ lane, i, d: Math.abs(n - s.complexity) })
      }
    near.sort((x, y) => x.d - y.d || x.i - y.i || x.lane - y.lane)
    const pool = near.slice(0, 6)
    const pairs: [number, number][] = []
    for (let x = 0; x < pool.length; x++) for (let y = x + 1; y < pool.length; y++) pairs.push([x, y])
    const pick = pairs.length ? pairs[(((Math.abs(k) - 1) % pairs.length) + pairs.length) % pairs.length] : pool.length && Math.abs(k) % 2 ? [0] : []
    for (const x of pick) on[pool[x].lane][pool[x].i] = !on[pool[x].lane][pool[x].i]
  }
  for (let lane = 0; lane < 12; lane++)
    for (let i = 0; i < steps; i++) {
      if (!on[lane][i]) continue
      const n = need[lane][i] ?? 0
      const beat = i % (style.beat ?? 4) === 0
      const eighth = !beat && i % 2 === 0
      let vel: number
      if (ghosts[lane][i]) vel = 18 + 34 * s.loudness
      else if (lane === 4 || lane === 11) vel = base * (beat ? 0.86 : eighth ? 0.66 : 0.5) // hats and shaker lean on the beat
      else if (lane === 5) vel = base * 0.8
      else vel = base * (n === 0 ? 1 : 0.84)
      vel += (rnd(s.seed + 7, take, lane, i) - 0.5) * 12 // no two hits quite alike
      lanes[lane][i] = clampVel(vel)
    }
  // an open hat chokes the closed one on the same step
  for (let i = 0; i < steps; i++) if (lanes[5][i]) lanes[4][i] = 0
  return lanes
}

/** Replace the end of a bar with a fill: a run round the snare and toms that grows towards the next bar. */
export function drummerFill(lanes: number[][], s: DrummerSettings, steps: number, beat = 4): number[][] {
  const out = lanes.map((l) => l.slice())
  const len = Math.min(steps, s.fills > 0.7 ? (steps < beat * 3 ? Math.max(6, beat) : beat * 2) : s.complexity < 0.25 ? 2 : beat)
  const from = steps - len
  const base = SOFTEST + 8 + (127 - SOFTEST - 8) * s.loudness
  for (let i = from; i < steps; i++) for (const lane of [1, 2, 3, 4, 5, 6, 7, 8, 11]) out[lane][i] = 0
  for (let k = 0; k < len; k++) {
    const i = from + k
    const where = k / len // 0 at the start of the fill, towards 1 at its end
    // busier fills play every step, plainer ones every other
    const dense = s.complexity > 0.55 || rnd(s.seed, 99, k) < s.complexity
    if (!dense && k % 2 === 1 && k !== len - 1) continue
    // down the drums: snare, high tom, mid tom, low tom
    const lane = len <= 2 ? 1 : where < 0.34 ? 1 : where < 0.56 ? 8 : where < 0.78 ? 7 : 6
    out[lane][i] = clampVel(base * (0.7 + 0.3 * where) + (rnd(s.seed, 55, k) - 0.5) * 8)
    if (i % beat === 0) out[0][i] = clampVel(base * 0.9)
  }
  return out
}

/**
 * The order the four patterns play in, one a bar, over a region of so many
 * bars: the groove comes back with a crash, a variation now and then, and a
 * fill to end each phrase. A phrase is eight bars, or four with fills turned
 * well up; a shorter region is one phrase, so that its fill is still played.
 */
export function drummerChain(bars: number, fills: number): number[] {
  const n = Math.max(1, Math.round(bars))
  if (n === 1) return [0]
  const phrase = Math.min(n, fills > 0.7 ? 4 : 8)
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const k = i % phrase
    // the last phrase may be cut short by the end of the region
    const len = Math.min(phrase, n - (i - k))
    if (k === 0) out.push(len > 1 ? 3 : 0)
    else if (k === len - 1) out.push(fills > 0.05 ? 2 : 1)
    else if (k % 4 === 3 || (len >= 4 && k === len - 2)) out.push(1)
    else out.push(0)
  }
  return out
}

/** The four patterns of a drummer part and the order they play in over a region of `bars` bars. */
export function drummerPart(s: DrummerSettings, meter: Meter = COMMON, bars = 8): { patterns: number[][][]; chain: number[]; swing: number } {
  const steps = meterSteps(meter)
  const style = styleIn(drummerStyle(s.style), meter)
  const main = drummerBar(style, s, steps, 1)
  const alt = drummerBar(styleIn(drummerStyle(s.style), meter, true), { ...s, complexity: Math.min(1, s.complexity + 0.12) }, steps, 2)
  // the variation leans into the next bar: a kick just before it
  if (s.complexity > 0.4 && !alt[0][steps - 1] && !alt[0][steps - 2]) alt[0][steps - 1] = clampVel((SOFTEST + (124 - SOFTEST) * s.loudness) * 0.8)
  const fill = s.fills > 0.05 ? drummerFill(alt, s, steps, style.beat) : alt.map((l) => l.slice())
  const land = main.map((l) => l.slice())
  if (s.fills > 0.05 && s.loudness > 0.25) {
    // after a fill the groove comes back with a crash
    land[10][0] = clampVel(52 + 73 * s.loudness)
    land[4][0] = 0
  }
  return { patterns: [main, alt, fill, land], chain: drummerChain(bars, s.fills), swing: style.swing }
}

/** The kit a new drum machine comes with. */
const FIRST_KIT = 'Deep Analog Kit'

/** A track still has the kit it came with, or the one the drummer put on, just as it was: not one the player picked, and not one they turned a knob of. */
export function kitIsDrummers(t: Track): boolean {
  const def = getPlugin('drums')
  const kit = def?.presets.find((k) => k.name === (t.drummer?.kit ?? FIRST_KIT))
  if (!def || !kit || t.inst?.type !== 'drums' || t.inst.preset !== kit.name) return false
  const base: Record<string, number> = { ...defaults(def), ...kit.params }
  const now = t.inst.params
  return Object.keys(base).every((k) => Math.abs((now[k] ?? base[k]) - base[k]) < 1e-6) && JSON.stringify(t.inst.data ?? null) === JSON.stringify(kit.data ?? null)
}

/**
 * Write a drummer part onto a drum track: patterns A to D, the swing, and a
 * region that plays them. An existing beat region is given the new order; with
 * none on the track, an eight-bar region is made at the start. Returns the id
 * of the region that plays the part.
 */
export function applyDrummer(p: Project, t: Track, s: DrummerSettings, regionId?: string | null): string | null {
  if (t.kind !== 'inst' || t.inst?.type !== 'drums') return null
  const meter = patternMeter(p)
  const steps = meterSteps(meter)
  const bar = steps * STEP
  const had = t.clips.find((c) => c.id === regionId && c.kind === 'pattern') ?? t.clips.find((c) => c.kind === 'pattern')
  // the order is written for the region it will play in, so a four-bar beat gets its fill too
  const part = drummerPart(s, meter, had ? Math.max(1, Math.round(had.len / bar)) : 8)
  const names = ['A', 'B', 'C', 'D']
  for (let i = 0; i < 4; i++) {
    let pat: Pattern | undefined = t.patterns[i]
    if (!pat) {
      pat = newPattern(names[i], steps)
      t.patterns[i] = pat
    }
    pat.steps = steps
    pat.lanes = part.patterns[i]
  }
  t.swing = part.swing
  t.drummer = { ...s }
  let clip = had
  if (!clip) {
    if (t.clips.some((c) => c.start < bar * 8 - 1e-6)) return null
    const first = !p.tracks.some((x) => x.clips.length > 0)
    clip = { id: uid(), kind: 'pattern', name: 'Drummer', start: 0, len: bar * 8, chain: part.chain }
    t.clips.push(clip)
    if (first) p.loop = { on: true, start: 0, end: bar * 8 }
  } else if (clip.kind === 'pattern') clip.chain = part.chain
  return clip.id
}
