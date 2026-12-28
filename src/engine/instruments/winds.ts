/**
 * Woodwinds and brass, played the way a player plays them. Nothing here is a recording: each note is built from the
 * harmonics a real horn gives off, and what makes it sound blown rather than switched on is how those change in time.
 *
 *  - Breath. One number per note, 0 to 1, that follows the player: it sets the loudness and, more important, the
 *    colour. A trumpet blown softly is nearly a pure tone; blown hard, its upper harmonics tear in. Every instrument
 *    has its own curve for this (see VOICES), with fixed resonances of the body on top (formants, mutes).
 *  - The start. Tongued, breathed in softly, accented, scooped up from below or ripped: each is a shape of breath and
 *    pitch over the first tenth of a second, with the small burst of air a tongue lets go.
 *  - The middle. Vibrato that comes in late, as jazz players use it; a pitch that is never quite still; growl and
 *    flutter-tongue as fast tremors of the breath; air noise that rides on the tone.
 *  - The end. Stopped with the tongue, let go, faded on the breath, or bent away in a fall or a doit.
 *  - Slurs. A note that starts while another is held is not tongued again: the pitch moves over and the breath goes on.
 *
 * Each player is one voice; a section is several players on the same notes, each a little different.
 */
import { E_DOIT, E_FADE, E_FALL, E_SHORT, ENDS, END_DOIT, END_FALL, HORNS, MUTES, STARTS, S_ACCENT, S_AUTO, S_RIP, S_SCOOP, S_SOFT, S_TONGUE, TONES, breathOf } from '../../core/winds'
import { EXP2_FRAC, EXP2_INT, SINE, SINE_SIZE } from '../dsp/dsp'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'

const CTRL = 32
const MAXV = 8
const MAXH = 80
const STACK = 24

/** How one instrument sounds: the numbers its harmonics are built from. */
interface Voicing {
  /** where its spectrum turns over, in Hz, and how far that follows the note played (0 a fixed body, 1 moves with the note) */
  peak: number
  track: number
  /** slope below the turning point, in 6 dB an octave, blown softly and blown hard (negative = already falling) */
  pS: number
  pL: number
  /** slope above it, the same way: how fast the upper harmonics die away */
  qS: number
  qL: number
  /** resonances of the body: Hz, dB, width in octaves */
  formants: [number, number, number][]
  /** even harmonics low down, as a share of the odd ones (a clarinet has next to none) */
  even: number
  /** air noise beside the tone, the burst of a tongued start, and where the air noise sits in Hz */
  air: number
  chiff: number
  airHz: number
  /** how long a tongued start and a slur between two notes take, in seconds */
  atk: number
  slur: number
  /** full vibrato: cents of pitch, and share of loudness */
  vibP: number
  vibA: number
  /** how much sharper it plays when blown hard, in cents */
  sharp: number
  /** louder or softer than the rest at the same breath */
  gain: number
}

const V = (peak: number, track: number, pS: number, pL: number, qS: number, qL: number, formants: [number, number, number][], more: Partial<Voicing>): Voicing => ({
  peak,
  track,
  pS,
  pL,
  qS,
  qL,
  formants,
  even: 1,
  air: 0.05,
  chiff: 0.2,
  airHz: 2500,
  atk: 0.016,
  slur: 0.016,
  vibP: 25,
  vibA: 0.08,
  sharp: 4,
  gain: 1,
  ...more,
})

/** In the order of HORNS. */
const VOICES: Voicing[] = [
  // trumpet: the bell lets go of everything above about 1.2 kHz; soft is round, loud is brass
  V(1150, 0.12, -0.6, 1.2, 4.7, 1.35, [[2400, 3, 0.5]], { air: 0.022, chiff: 0.22, airHz: 2800, atk: 0.013, slur: 0.013, vibP: 22, vibA: 0.06 }),
  // flugelhorn: a wider, darker bell
  V(760, 0.12, -1.2, 0.5, 6, 2.5, [[900, 2, 0.6]], { air: 0.04, chiff: 0.14, airHz: 1800, atk: 0.018, slur: 0.015, vibP: 22, vibA: 0.07 }),
  // trombone: the same family an octave down, and the one that really slides between notes
  V(520, 0.1, -0.8, 1.15, 5, 1.35, [[1300, 2, 0.6]], { air: 0.025, chiff: 0.2, airHz: 1600, atk: 0.018, slur: 0.045, vibP: 24, vibA: 0.05 }),
  // French horn: bell away from the listener, round and far
  V(390, 0.1, -1, 0.9, 5.6, 2.1, [[340, 3, 0.6]], { air: 0.025, chiff: 0.12, airHz: 1200, atk: 0.024, slur: 0.02, vibP: 10, vibA: 0.04 }),
  // soprano sax
  V(900, 0.15, -0.5, 0.4, 4.2, 1.7, [[1300, 4, 0.5], [3200, 4, 0.5]], { air: 0.07, chiff: 0.16, airHz: 4200, atk: 0.016, slur: 0.014, vibP: 28, vibA: 0.1, sharp: 6 }),
  // alto sax
  V(650, 0.15, -0.5, 0.4, 4, 1.55, [[850, 4, 0.5], [2500, 5, 0.55], [4000, 2, 0.5]], { air: 0.085, chiff: 0.18, airHz: 3600, atk: 0.017, slur: 0.016, vibP: 32, vibA: 0.1, sharp: 6 }),
  // tenor sax
  V(480, 0.15, -0.6, 0.4, 3.9, 1.5, [[600, 4, 0.5], [1900, 5, 0.6], [3200, 3, 0.5]], { air: 0.1, chiff: 0.2, airHz: 3000, atk: 0.018, slur: 0.018, vibP: 34, vibA: 0.1, sharp: 6 }),
  // baritone sax
  V(330, 0.15, -0.6, 0.5, 3.6, 1.4, [[420, 4, 0.5], [1400, 5, 0.6], [2600, 3, 0.5]], { air: 0.1, chiff: 0.24, airHz: 2400, atk: 0.022, slur: 0.022, vibP: 28, vibA: 0.08, sharp: 5 }),
  // flute: little more than the note itself and the air across the hole; its vibrato is in the breath
  V(620, 0.86, 0, 0, 4.7, 1.9, [[900, 3, 0.7]], { air: 0.32, chiff: 0.7, airHz: 5200, atk: 0.03, slur: 0.014, vibP: 9, vibA: 0.22, sharp: 12, gain: 0.72 }),
  // clarinet: a closed tube, so the even harmonics are missing low down
  V(1500, 0.05, -0.75, -0.35, 4.4, 2.2, [[1250, 2, 0.5], [3000, 3, 0.6]], { even: 0.045, air: 0.05, chiff: 0.1, airHz: 3800, atk: 0.026, slur: 0.012, vibP: 12, vibA: 0.05, sharp: -5 }),
  // oboe: a narrow double reed; thin fundamental low down, two strong resonances
  V(1100, 0.05, 0.85, 0.95, 2.7, 1.9, [[1100, 3, 0.4], [2900, 7, 0.45], [4400, 2, 0.4]], { air: 0.022, chiff: 0.12, airHz: 4000, atk: 0.014, slur: 0.012, vibP: 18, vibA: 0.07, sharp: 3 }),
  // bassoon
  V(470, 0.05, 0.9, 1, 3.1, 2, [[480, 4, 0.4], [1150, 4, 0.4], [2000, 2, 0.4]], { air: 0.03, chiff: 0.16, airHz: 2200, atk: 0.02, slur: 0.016, vibP: 16, vibA: 0.06, sharp: 3 }),
]

const params: ParamDef[] = [
  E('model', 'Instrument', HORNS.map((h) => h.name), 0, { group: 'Instrument' }),
  E('mute', 'Mute (brass)', MUTES, 0, { group: 'Instrument' }),
  E('players', 'Players', ['One', 'Two', 'Three', 'Four'], 0, { group: 'Instrument' }),
  E('poly', 'Plays', ['One note at a time, slurred', 'Chords'], 0, { group: 'Instrument' }),
  E('start', 'Notes start', STARTS, 0, { group: 'Notes' }),
  E('end', 'Notes end', ENDS, 0, { group: 'Notes' }),
  E('tone', 'Tone', TONES, 0, { group: 'Notes' }),
  P('slur', 'Slide between notes', 0, 1, 0.3, { unit: '%', group: 'Notes' }),
  P('bright', 'Brightness', 0, 1, 0.5, { unit: '%', group: 'Sound', macro: 'Brightness' }),
  P('air', 'Breath noise', 0, 1, 0.5, { unit: '%', group: 'Sound', macro: 'Breath' }),
  P('vib', 'Vibrato', 0, 1, 0.4, { unit: '%', group: 'Vibrato', macro: 'Vibrato' }),
  P('vibr', 'Vibrato speed', 3.5, 7.5, 5.2, { unit: 'Hz', group: 'Vibrato' }),
  P('vibd', 'Vibrato comes in after', 0, 1.5, 0.35, { unit: 's', group: 'Vibrato' }),
  P('human', 'Unsteadiness', 0, 1, 0.5, { unit: '%', group: 'Sound', macro: 'Human' }),
  P('room', 'Room', 0, 1, 0.22, { unit: '%', group: 'Sound', macro: 'Room' }),
  P('oct', 'Octave', -2, 2, 0, { int: true, group: 'Sound' }),
  P('vol', 'Volume', 0, 1, 0.75, { unit: '%', group: 'Sound', macro: 'Volume' }),
]

// the colour tables: slope by breath and by distance from the turning point, body by frequency
const XS = 12
const X0 = 6 * XS
const XN = 13 * XS + 2
const BR = 24
const BMAX = 1.25
const FS = 24
const FLO = 20
const FN = 10 * FS + 2
const KNEE = 3

const L2A = Math.log2(440)
const L2FLO = Math.log2(FLO)
const LOG2K = new Float64Array(MAXH + 2)
for (let k = 1; k < LOG2K.length; k++) LOG2K[k] = Math.log2(k)

/** e^-u for u from 0 to 8, in steps of 1/128: read straight from the table on the audio thread, where a call costs. */
const EXPN = new Float64Array(1026)
for (let i = 0; i < 1025; i++) EXPN[i] = Math.exp(-i / 128)
EXPN[1024] = 0

// voice states
const FREE = 0, WAIT = 1, HELD = 2, GONE = 3

// per voice numbers
const PH = 0, PITCH = 1, TARGET = 2, BR_NOW = 3, SUS = 4, PRESS = 5, PRESS_NOW = 6, BEND = 7, BEND_NOW = 8, T = 9, TS = 10, TR = 11, VPH = 12, J1 = 13, J1T = 14, J2 = 15, GPH = 16
const INC = 17, DELAY = 18, DET = 19, PAN = 20, F1A = 21, F1B = 22, F2A = 23, F2B = 24, AGE = 25, VRATE = 26, LEVEL = 27, NZ = 28, HARD = 29, OVER = 30, GWOB = 31, SWELL = 32, VN = 34

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))

class Winds extends Base implements PluginDSP {
  private sr: number
  private v = new Float64Array(MAXV * VN)
  private st = new Uint8Array(MAXV)
  private key = new Int16Array(MAXV).fill(-1)
  /** how each voice starts and (when the player's hand says so) ends: a style, or -1 for what the instrument is set to */
  private startAs = new Int8Array(MAXV)
  private endAs = new Int8Array(MAXV).fill(-1)
  /** harmonics that were sounding in the last stretch, per voice */
  private nh = new Uint8Array(MAXV)
  private amp: Float64Array[] = []
  private step = new Float64Array(MAXH)
  private seed = new Int32Array(MAXV + 1)
  private shim = new Float64Array(MAXV * 8)
  private stack = new Int16Array(STACK)
  private stackN = 0
  private ages = 0
  /** colour tables, rebuilt when the instrument or its tone changes */
  private slope = new Float32Array((BR + 2) * XN)
  private body = new Float32Array(FN)
  private bodyEven = new Float32Array(FN)
  private voicing = VOICES[0]
  private lpeak = 0
  /** the air band's filter, worked out when the instrument changes */
  private airG = 0.2
  private mL = new Float64Array(CTRL)
  private mR = new Float64Array(CTRL)
  // the room: a handful of early echoes and a short tail
  private rb: Float32Array
  private rmask: number
  private rw = 0
  private tail: Float32Array[] = []
  private tlen = new Int32Array(4)
  private tpos = new Int32Array(4)
  private tdamp = new Float64Array(4)
  private taps = new Int32Array(8)
  private quiet = 1e9
  constructor(sr: number) {
    super(params)
    this.sr = sr
    for (let k = 0; k < MAXV; k++) {
      this.amp.push(new Float64Array(MAXH))
      this.seed[k] = (0x9e3779b1 * (k + 3)) | 1
    }
    this.seed[MAXV] = 0x51ed27
    let n = 256
    while (n < sr * 0.09) n <<= 1
    this.rb = new Float32Array(n)
    this.rmask = n - 1
    const ms = [11.3, 23.9, 37.1, 52.7, 13.1, 19.7, 41.3, 58.9]
    for (let i = 0; i < 8; i++) this.taps[i] = Math.round((ms[i] / 1000) * sr)
    const tl = [31.7, 37.9, 44.3, 51.1]
    for (let i = 0; i < 4; i++) {
      this.tlen[i] = Math.round((tl[i] / 1000) * sr)
      this.tail.push(new Float32Array(this.tlen[i]))
    }
  }

  set(id: string, v: number) {
    const was = this.p[id]
    super.set(id, v)
    // another number of players, or chords instead of one line: the voices are dealt out differently
    if ((id === 'players' || id === 'poly') && Math.round(was) !== Math.round(v)) this.allOff()
  }

  private rnd(k: number): number {
    let s = this.seed[k]
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.seed[k] = s
    return s / 2147483648
  }

  private update() {
    this.dirty = false
    const p = this.p
    const model = Math.max(0, Math.min(VOICES.length - 1, Math.round(p.model)))
    const h = VOICES[model]
    this.voicing = h
    const fam = HORNS[model].family
    const brass = fam === 'trumpet' || fam === 'trombone' || fam === 'horn'
    const mute = brass ? Math.round(p.mute) : 0
    const tone = Math.round(p.tone)
    const bo = p.bright - 0.5
    this.lpeak = Math.log2(h.peak)
    this.airG = Math.tan((Math.PI * Math.min(h.airHz, this.sr * 0.36)) / this.sr)
    for (let r = 0; r <= BR + 1; r++) {
      const b = Math.min(BMAX, (r / BR) * BMAX)
      const bb = Math.max(0, Math.min(1.2, b + bo * 0.45))
      let pp = h.pS + (h.pL - h.pS) * Math.min(1, bb)
      let qq = h.qS + (h.qL - h.qS) * Math.min(1.12, bb) - bo * 1.1
      if (tone === 1) {
        // breathy: the tone under the air is soft and round
        qq += 0.85
        pp -= 0.5
      } else if (tone === 2) qq -= 0.35
      if (mute === 1) qq = qq * 0.6 + 0.5
      if (mute === 2) qq += 0.6
      if (qq < 0.9) qq = 0.9
      const row = r * XN
      for (let i = 0; i < XN; i++) {
        const x = (i - X0) / XS
        this.slope[row + i] = Math.pow(2, pp * x - ((pp + qq) * Math.log2(1 + Math.pow(2, KNEE * x))) / KNEE)
      }
    }
    for (let i = 0; i < FN; i++) {
      const f = FLO * Math.pow(2, i / FS)
      let db = 0
      const bump = (hz: number, g: number, w: number) => {
        const d = Math.log2(f / hz) / w
        db += g * Math.exp(-d * d)
      }
      for (const [hz, g, w] of h.formants) bump(hz, g, w)
      if (mute === 1) {
        // Harmon mute, stem out: the low end is shut in, what comes out is a thin buzz with metal in it
        if (f < 1300) db -= Math.log2(1300 / f) * 15
        bump(1750, 9, 0.3)
        bump(2900, 6, 0.3)
        bump(4600, 5, 0.35)
        bump(7000, 3, 0.4)
      } else if (mute === 2) {
        // cup mute: covered, a little boxy
        if (f > 1400) db -= Math.log2(f / 1400) * 8
        bump(900, 4, 0.5)
        bump(2300, -5, 0.4)
      } else if (mute === 3) {
        // straight mute: bright and nasal
        if (f < 1000) db -= Math.log2(1000 / f) * 10
        bump(2200, 6, 0.5)
        bump(4000, 4, 0.5)
      }
      // air and distance take the very top
      if (f > 9000) db -= Math.log2(f / 9000) * 14
      const g = Math.pow(10, db / 20)
      this.body[i] = g
      // even harmonics come back above about 1 kHz
      this.bodyEven[i] = g * (h.even + (1 - h.even) * smooth((f - 900) / 1900))
    }
  }

  private begin(k: number, note: number, vel: number, player: number, players: number) {
    const b = k * VN
    const v = this.v
    const fresh = this.st[k] === FREE
    if (fresh) {
      v[b + BR_NOW] = 0
      v[b + PH] = 0.5 + 0.5 * this.rnd(k)
      v[b + VPH] = 0.5 + 0.5 * this.rnd(k)
      v[b + F1A] = v[b + F1B] = v[b + F2A] = v[b + F2B] = 0
      v[b + J1] = v[b + J2] = 0
      v[b + INC] = 0
      this.nh[k] = 0
      this.amp[k].fill(0)
    }
    const human = this.p.human
    v[b + PITCH] = note
    v[b + TARGET] = note
    const hard = Math.min(1, Math.max(0, (vel - 28) / 92))
    v[b + HARD] = hard
    v[b + SUS] = breathOf(vel) * (players > 1 ? 1 + 0.12 * this.rnd(k) : 1)
    v[b + PRESS] = 1
    v[b + PRESS_NOW] = 1
    v[b + BEND] = 0
    v[b + BEND_NOW] = 0
    v[b + T] = 0
    v[b + TS] = 9
    v[b + TR] = 0
    v[b + AGE] = ++this.ages
    // players of a section: never quite together, never quite in tune, spread a little across the room
    const spread = [0, 7, -9, 4][player] * (0.6 + 0.5 * Math.abs(this.rnd(k)))
    v[b + DET] = players > 1 ? spread + 3 * this.rnd(k) : 0
    v[b + PAN] = players > 1 ? [0.12, -0.55, 0.6, -0.25][player] : 0
    v[b + DELAY] = player > 0 ? (0.004 + 0.02 * Math.abs(this.rnd(k))) * (0.5 + human) : 0
    v[b + VRATE] = 1 + (players > 1 ? 0.09 : 0.03) * this.rnd(k)
    // chords leave room for their other notes
    v[b + LEVEL] = (Math.round(this.p.poly) === 1 ? 0.5 : 1) / Math.sqrt(players)
    v[b + J1T] = this.rnd(k)
    v[b + SWELL] = this.rnd(k)
    let start = Math.round(this.p.start)
    let over = 0
    if (start === S_AUTO) over = hard > 0.78 ? (hard - 0.78) * 2.4 : 0
    else if (start === S_TONGUE) over = 0.12
    else if (start === S_ACCENT) over = 0.45
    else if (start === S_RIP) over = 0.3
    if (start < 0 || start > S_RIP) start = S_AUTO
    v[b + OVER] = over
    this.startAs[k] = start
    this.endAs[k] = -1
    this.key[k] = note
    this.st[k] = v[b + DELAY] > 0 && fresh ? WAIT : HELD
  }

  private players() {
    return 1 + Math.max(0, Math.min(3, Math.round(this.p.players)))
  }

  noteOn(note: number, vel: number) {
    if (this.dirty) this.update()
    const n = this.players()
    if (Math.round(this.p.poly) === 0) {
      // one line: the note joins those held, and if the horn is sounding it slurs over without a new start
      let w = 0
      for (let i = 0; i < this.stackN; i++) if (this.stack[i] !== note) this.stack[w++] = this.stack[i]
      if (w === STACK) {
        this.stack.copyWithin(0, 1)
        w--
      }
      this.stack[w++] = note
      this.stackN = w
      let sounding = false
      for (let k = 0; k < n; k++) if (this.st[k] === HELD || this.st[k] === WAIT) sounding = true
      for (let k = 0; k < n; k++) {
        if (sounding && (this.st[k] === HELD || this.st[k] === WAIT)) {
          const b = k * VN
          this.v[b + TARGET] = note
          this.v[b + TS] = 0
          // the breath goes on from where it is to what the new key asks for
          const now = this.v[b + SUS] * this.v[b + PRESS_NOW]
          const next = breathOf(vel)
          this.v[b + SUS] = next
          this.v[b + PRESS_NOW] = now / next
          this.v[b + PRESS] = 1
          this.v[b + BEND] = 0
          this.key[k] = note
        } else this.begin(k, note, vel, k, n)
      }
      return
    }
    for (let pl = 0; pl < n; pl++) {
      // a free voice, else one that is dying away, else the one held longest
      let pick = -1
      for (let k = 0; k < MAXV; k++) {
        if (this.st[k] === FREE) {
          pick = k
          break
        }
      }
      if (pick < 0) {
        for (let k = 0; k < MAXV; k++) {
          if (pick < 0) pick = k
          else {
            const a = this.st[k] === GONE ? 0 : 1
            const c = this.st[pick] === GONE ? 0 : 1
            if (a < c || (a === c && this.v[k * VN + AGE] < this.v[pick * VN + AGE])) pick = k
          }
        }
      }
      this.begin(pick, note, vel, pl, n)
    }
  }

  private letGo(k: number) {
    if (this.st[k] === WAIT) {
      this.st[k] = FREE
      this.key[k] = -1
    } else if (this.st[k] === HELD) {
      this.st[k] = GONE
      this.v[k * VN + TR] = 0
    }
  }

  noteOff(note: number) {
    if (Math.round(this.p.poly) === 0) {
      let w = 0
      for (let i = 0; i < this.stackN; i++) if (this.stack[i] !== note) this.stack[w++] = this.stack[i]
      this.stackN = w
      const n = this.players()
      for (let k = 0; k < MAXV; k++) {
        if (this.st[k] !== HELD && this.st[k] !== WAIT) continue
        if (k >= n || w === 0) this.letGo(k)
        else if (this.key[k] === note) {
          // the note under it is still held: slur back down (or up) to it
          const back = this.stack[w - 1]
          this.v[k * VN + TARGET] = back
          this.v[k * VN + TS] = 0
          this.key[k] = back
        }
      }
      return
    }
    for (let k = 0; k < MAXV; k++) if (this.key[k] === note) this.letGo(k)
  }

  allOff() {
    this.st.fill(FREE)
    this.key.fill(-1)
    this.stackN = 0
    this.nh.fill(0)
    for (const a of this.amp) a.fill(0)
  }

  /**
   * The hand on a sounding note: `bend` in semitones, `press` its breath as a share of what it began with.
   * A negative press ends the note in a way of its own (END_FALL, END_DOIT), whichever of the two arrives first:
   * this or the note being let go.
   */
  touch(note: number, bend: number, press: number) {
    const mono = Math.round(this.p.poly) === 0
    for (let k = 0; k < MAXV; k++) {
      if (this.st[k] === FREE) continue
      const b = k * VN
      if (press < 0) {
        // also a note let go a moment ago, when the two arrive the other way round
        const late = this.st[k] === GONE && this.v[b + TR] < 0.03
        if ((mono ? this.st[k] !== GONE : this.key[k] === note && this.st[k] !== GONE) || (late && (mono || this.key[k] === note))) this.endAs[k] = press === END_DOIT ? E_DOIT : press === END_FALL ? E_FALL : -1
        continue
      }
      if (this.st[k] === GONE || (!mono && this.key[k] !== note)) continue
      this.v[b + BEND] = bend < -12 ? -12 : bend > 12 ? 12 : bend
      this.v[b + PRESS] = press > 3 ? 3 : press
    }
  }

  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    if (this.dirty) this.update()
    let i = from
    while (i < to) {
      const n = to - i < CTRL ? to - i : CTRL
      this.chunk(L, R, i, n)
      i += n
    }
  }

  private chunk(L: Float32Array, R: Float32Array, at: number, n: number) {
    const p = this.p
    const v = this.v
    const sr = this.sr
    const h = this.voicing
    const dt = n / sr
    const mL = this.mL
    const mR = this.mR
    for (let j = 0; j < n; j++) {
      mL[j] = 0
      mR[j] = 0
    }
    let active = 0
    for (let k = 0; k < MAXV; k++) if (this.st[k] !== FREE) active++
    const cap = active <= 2 ? MAXH : active <= 4 ? 56 : 36
    const tone = Math.round(p.tone)
    const endSet = Math.round(p.end)
    const human = p.human
    const oct = 12 * Math.round(p.oct)
    const slurTc = h.slur * (0.35 + 2.2 * p.slur)
    const airAmt = h.air * (0.25 + 1.5 * p.air) * (tone === 1 ? 2.4 : 1)
    const step = this.step
    const slope = this.slope
    const nyq = sr * 0.45
    // how far each thing that follows another gets in this stretch
    // (1 - e^-x for a small x, without a call: on the audio thread each one costs a little memory)
    let x = dt / 0.02
    const kPress = x / (1 + x * (0.5 + x / 12))
    x = dt / 0.012
    const kBend = x / (1 + x * (0.5 + x / 12))
    x = dt / slurTc
    const kSlur = x / (1 + x * (0.5 + x / 12))
    x = dt / 0.25
    const kDrift = x / (1 + x * (0.5 + x / 12))
    x = dt / 0.03
    const kShake = x / (1 + x * (0.5 + x / 12))
    const g2 = this.airG
    const lpeak = this.lpeak
    const track = h.track
    const vibA6 = h.vibA * 0.6
    // a growl is brighter as well as rougher
    const rough = tone === 2 ? 0.1 : 0
    const k2 = 1.3
    const a21 = 1 / (1 + g2 * (g2 + k2))
    const a22 = g2 * a21
    const a23 = g2 * a22

    for (let k = 0; k < MAXV; k++) {
      const st = this.st[k]
      if (st === FREE) continue
      const b = k * VN
      if (st === WAIT) {
        v[b + DELAY] -= dt
        if (v[b + DELAY] > 0) continue
        this.st[k] = HELD
        v[b + T] = 0
      }
      let seed = this.seed[k]
      const t = (v[b + T] += dt)
      const ts = (v[b + TS] += dt)
      const hard = v[b + HARD]
      const start = this.startAs[k]
      // ---- breath
      const press = (v[b + PRESS_NOW] += (v[b + PRESS] - v[b + PRESS_NOW]) * kPress)
      let sus = v[b + SUS] * press
      if (sus > 1.15) sus = 1.15
      // a held note is never level: it leans a little, each time differently
      sus *= 1 + 0.05 * human * v[b + SWELL] * SINE[((t < 3 ? t : 3) * 0.2 * SINE_SIZE) | 0]
      let br = v[b + BR_NOW]
      let off = 0
      let done = false
      if (this.st[k] === HELD) {
        let tc = h.atk
        if (start === S_AUTO) tc = h.atk * (2.8 - 2.1 * hard)
        else if (start === S_SOFT) tc = 0.085 + h.atk
        else if (start === S_ACCENT) tc = h.atk * 0.6
        else if (start === S_SCOOP) tc = h.atk * 1.8
        else if (start === S_RIP) tc = 0.045
        let target = t < 0.68 && v[b + OVER] > 0 ? sus * (1 + v[b + OVER] * EXPN[(t * 1505.9) | 0]) : sus
        if (target > 1.2) target = 1.2
        // a slur: the breath gives a little as the fingers move
        if (ts < 0.2) target *= 1 - 0.16 * EXPN[(ts * 4571.4) | 0]
        // 1 - e^-x for a small x, without the call
        const xa = dt / tc
        br += (target - br) * (xa < 0.5 ? xa / (1 + xa * (0.5 + xa / 12)) : 0.4)
        if (start === S_SCOOP && t < 0.19) {
          const x = 1 - t / 0.19
          off -= (1.1 + 0.9 * hard) * x * x
        } else if (start === S_RIP && t < 0.13) {
          const x = 1 - t / 0.13
          off -= 6.5 * x * x
        } else if (start === S_AUTO && t < 0.06 && hard > 0.25) {
          // players come at a note from a shade under it
          const x = 1 - t / 0.06
          off -= 0.28 * human * hard * x * x
        }
      } else {
        const tr = (v[b + TR] += dt)
        const end = this.endAs[k] >= 0 ? this.endAs[k] : endSet
        let tc = 0.03 + h.atk
        if (end === E_SHORT) tc = 0.009
        else if (end === E_FALL) {
          tc = 0.2
          const x = tr < 0.6 ? tr / 0.6 : 1
          off -= 9.5 * x * Math.sqrt(x)
        } else if (end === E_DOIT) {
          tc = 0.15
          const x = tr < 0.45 ? tr / 0.45 : 1
          off += 7 * x * Math.sqrt(Math.sqrt(x))
        } else if (end === E_FADE) {
          tc = 0.3
          off -= 0.25 * (tr < 1 ? tr : 1)
        }
        const xr = dt / tc
        br -= br * (xr < 0.5 ? xr / (1 + xr * (0.5 + xr / 12)) : 0.4)
        if (br < 2e-4) done = true
      }
      v[b + BR_NOW] = br

      // ---- pitch
      const pitchNow = (v[b + PITCH] += (v[b + TARGET] - v[b + PITCH]) * kSlur)
      const bend = (v[b + BEND_NOW] += (v[b + BEND] - v[b + BEND_NOW]) * kBend)
      // never quite still: a slow drift and a faster tremble
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      if (seed / 2147483648 > 1 - dt * 5) {
        seed ^= seed << 13
        seed ^= seed >>> 17
        seed ^= seed << 5
        v[b + J1T] = seed / 2147483648
      }
      const j1 = (v[b + J1] += (v[b + J1T] - v[b + J1]) * kDrift)
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      const j2 = (v[b + J2] += (seed / 2147483648 - v[b + J2]) * kShake)
      let vph = v[b + VPH] + p.vibr * v[b + VRATE] * (1 + 0.08 * j1) * dt
      vph -= vph | 0
      v[b + VPH] = vph
      // (worked out here rather than in a function: a number handed back from one costs memory on the audio thread)
      let vx = (t - p.vibd) * 2
      vx = vx <= 0 ? 0 : vx >= 1 ? 1 : vx * vx * (3 - 2 * vx)
      const vibIn = p.vib * vx
      const vibS = SINE[(vph * SINE_SIZE) | 0]
      const cents = v[b + DET] + h.vibP * vibIn * vibS + human * (7 * j1 + 2.5 * j2) + h.sharp * (br - 0.6)
      // the frequency from the power-of-two tables: no call to Math.pow on the audio thread
      let lf = L2A + (pitchNow + off + bend + oct - 69 + cents / 100) / 12
      if (lf < 4) lf = 4
      else if (lf > 14.2) lf = 14.2
      const li = (lf * 256) | 0
      const lr = lf * 256 - li
      const f = EXP2_INT[(li >> 8) + 32] * (EXP2_FRAC[li & 255] + (EXP2_FRAC[(li & 255) + 1] - EXP2_FRAC[li & 255]) * lr)

      // ---- growl and flutter: tremors of the breath
      let am = 1.0
      if (tone >= 2) {
        seed ^= seed << 13
        seed ^= seed >>> 17
        seed ^= seed << 5
        if (seed / 2147483648 > 1 - dt * 30) {
          seed ^= seed << 13
          seed ^= seed >>> 17
          seed ^= seed << 5
          v[b + GWOB] = seed / 2147483648
        }
        let g = v[b + GPH] + (tone === 2 ? 82 + 14 * v[b + GWOB] : 24 + 2.5 * v[b + GWOB]) * dt
        g -= g | 0
        v[b + GPH] = g
        const s = 0.5 + 0.5 * SINE[(g * SINE_SIZE) | 0]
        am = tone === 2 ? 1 - 0.55 * s : 1 - 0.8 * s * s
      }

      // ---- the harmonics for this breath
      let bb = br * (1 + vibA6 * vibIn * vibS) + rough
      if (bb < 0) bb = 0
      if (bb > BMAX) bb = BMAX
      const rr = (bb / BMAX) * BR
      const r0 = rr | 0
      const rf = rr - r0
      const row0 = r0 * XN
      const row1 = row0 + XN
      const lpk = lpeak + track * (lf - lpeak)
      const x0 = (lf - lpk) * XS + X0
      const f0i = (lf - L2FLO) * FS
      let count = (nyq / f) | 0
      if (count > cap) count = cap
      if (count < 1) count = 1
      // a clarinet's upper registers have their even harmonics back
      let evenUp = 1
      if (h.even < 1) {
        const ex = (f - 330) / 420
        evenUp = ex <= 0 ? 0 : ex >= 1 ? 0.45 : ex * ex * (3 - 2 * ex) * 0.45
      }
      const a = this.amp[k]
      const body = this.body
      const bodyE = this.bodyEven
      const sh = this.shim
      // each harmonic wavers a little on its own
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      if (seed / 2147483648 > 1 - dt * 40) {
        seed ^= seed << 13
        seed ^= seed >>> 17
        seed ^= seed << 5
        const which = (seed >>> 8) & 7
        seed ^= seed << 13
        seed ^= seed >>> 17
        seed ^= seed << 5
        sh[k * 8 + which] = (0.07 * human * seed) / 2147483648
      }
      let sum = 0
      for (let m = 1; m <= count; m++) {
        let x = x0 + LOG2K[m] * XS
        if (x < 0) x = 0
        else if (x > XN - 2) x = XN - 2
        const xi = x | 0
        const xf = x - xi
        const s0 = slope[row0 + xi] + (slope[row0 + xi + 1] - slope[row0 + xi]) * xf
        const s1 = slope[row1 + xi] + (slope[row1 + xi + 1] - slope[row1 + xi]) * xf
        let y = f0i + LOG2K[m] * FS
        if (y < 0) y = 0
        else if (y > FN - 2) y = FN - 2
        const yi = y | 0
        const yf = y - yi
        let g = body[yi] + (body[yi + 1] - body[yi]) * yf
        if ((m & 1) === 0 && h.even < 1) {
          const ge = bodyE[yi] + (bodyE[yi + 1] - bodyE[yi]) * yf
          g = ge + (g - ge) * evenUp
        }
        const val = (s0 + (s1 - s0) * rf) * g * (1 + sh[k * 8 + (m & 7)])
        step[m - 1] = val
        sum += val * val
      }
      // loudness goes with breath; the colour above is scaled to it
      const loud = done ? 0 : 0.26 * h.gain * br * Math.sqrt(br) * Math.sqrt(Math.sqrt(br)) * am * (1 + h.vibA * vibIn * vibS) * v[b + LEVEL]
      const norm = sum > 1e-30 ? loud / Math.sqrt(sum) : 0
      // the top of what is heard: harmonics too faint to matter are left out
      let top = 0
      for (let m = count; m >= 1; m--) {
        if (step[m - 1] * norm > 2e-5) {
          top = m
          break
        }
      }
      const was = this.nh[k]
      const span = top > was ? top : was
      const inv = 1 / n
      for (let m = 0; m < span; m++) step[m] = ((m < top ? step[m] * norm : 0) - a[m]) * inv
      this.nh[k] = top

      // ---- air: a hiss that follows the note, and the burst of the tongue
      let chiff = 0
      if (start !== S_SOFT && t < 0.12 && ts > 0.2) chiff = 0.4 * h.chiff * (start === S_ACCENT ? 1.5 : start === S_AUTO ? 0.25 + 1.1 * hard : 0.9) * EXPN[((t / (0.008 + h.atk * 0.6)) * 128) | 0] * v[b + SUS]
      const nz1 = done ? 0 : h.gain * (airAmt * Math.sqrt(br) * Math.sqrt(Math.sqrt(br)) * (0.6 + 0.4 * am) + chiff) * 0.25 * v[b + LEVEL]
      const nz0 = v[b + NZ]
      v[b + NZ] = nz1
      const dnz = (nz1 - nz0) * inv
      // one band that rides just above the note, one where the instrument's air sits
      let w1 = (Math.PI * f * 2.2) / sr
      if (w1 > 0.66) w1 = 0.66
      const w2 = w1 * w1
      // tan, near enough this far below the top
      const g1 = w1 * (1 + w2 * (1 / 3 + w2 * (2 / 15 + (w2 * 17) / 315)))
      const k1 = 0.9
      const a11 = 1 / (1 + g1 * (g1 + k1))
      const a12 = g1 * a11
      const a13 = g1 * a12
      let c1a = v[b + F1A]
      let c1b = v[b + F1B]
      let c2a = v[b + F2A]
      let c2b = v[b + F2B]

      // ---- the sound itself
      const inc1 = f / sr
      const inc0 = v[b + INC] > 0 ? v[b + INC] : inc1
      const dinc = (inc1 - inc0) * inv
      v[b + INC] = inc1
      let inc = inc0
      let ph = v[b + PH]
      let nz = nz0
      const pan = v[b + PAN]
      const gl = pan > 0 ? 1 - pan : 1
      const gr = pan < 0 ? 1 + pan : 1
      const QUARTER = SINE_SIZE >> 2
      const MASK = SINE_SIZE - 1
      const noisy = nz0 > 1e-7 || nz1 > 1e-7
      for (let j = 0; j < n; j++) {
        inc += dinc
        ph += inc
        if (ph >= 1) ph -= 1
        const tp = ph * SINE_SIZE
        const i0 = tp | 0
        const fr = tp - i0
        const s1 = SINE[i0] + (SINE[i0 + 1] - SINE[i0]) * fr
        const i1 = (i0 + QUARTER) & MASK
        const c2 = 2 * (SINE[i1] + (SINE[i1 + 1] - SINE[i1]) * fr)
        // every harmonic from the one before: sin(m x) = 2 cos(x) sin((m-1) x) - sin((m-2) x)
        let sp = 0
        let sc = s1
        let acc = 0
        for (let m = 0; m < span; m++) {
          const am2 = (a[m] += step[m])
          acc += am2 * sc
          const sn = c2 * sc - sp
          sp = sc
          sc = sn
        }
        if (noisy) {
          seed ^= seed << 13
          seed ^= seed >>> 17
          seed ^= seed << 5
          // the air is let through in time with the reed or the lips, which is what ties it to the note
          const x = (seed / 2147483648) * (1 + 0.6 * s1)
          nz += dnz
          let v3 = x - c1b
          let v1 = a11 * c1a + a12 * v3
          let v2 = c1b + a12 * c1a + a13 * v3
          c1a = 2 * v1 - c1a
          c1b = 2 * v2 - c1b
          let y = v1 * 1.6
          v3 = x - c2b
          v1 = a21 * c2a + a22 * v3
          v2 = c2b + a22 * c2a + a23 * v3
          c2a = 2 * v1 - c2a
          c2b = 2 * v2 - c2b
          y += v1 * 2.2
          acc += y * nz
        }
        mL[j] += acc * gl
        mR[j] += acc * gr
      }
      v[b + PH] = ph
      v[b + F1A] = c1a
      v[b + F1B] = c1b
      v[b + F2A] = c2a
      v[b + F2B] = c2b
      this.seed[k] = seed
      if (done) {
        this.st[k] = FREE
        this.key[k] = -1
        this.nh[k] = 0
        a.fill(0)
      }
    }

    // ---- the room, and out
    const vol = p.vol * p.vol * 1.75
    const room = p.room
    this.quiet = active ? 0 : this.quiet + n
    if (room <= 0 || this.quiet > sr * 2.5) {
      for (let j = 0; j < n; j++) {
        L[at + j] += mL[j] * vol
        R[at + j] += mR[j] * vol
      }
      return
    }
    const rb = this.rb
    const mask = this.rmask
    const taps = this.taps
    const tail = this.tail
    const tlen = this.tlen
    const tpos = this.tpos
    const td = this.tdamp
    const t0 = tail[0], t1 = tail[1], t2 = tail[2], t3 = tail[3]
    let w = this.rw
    let p0 = tpos[0], p1 = tpos[1], p2 = tpos[2], p3 = tpos[3]
    let d0 = td[0], d1 = td[1], d2 = td[2], d3 = td[3]
    const fb = 0.52 + 0.2 * room
    const damp = 0.45
    const wet = room * 1.1
    for (let j = 0; j < n; j++) {
      const x = (mL[j] + mR[j]) * 0.5
      rb[w] = x
      const el = rb[(w - taps[0]) & mask] * 0.5 + rb[(w - taps[1]) & mask] * 0.36 - rb[(w - taps[2]) & mask] * 0.26 + rb[(w - taps[3]) & mask] * 0.17
      const er = rb[(w - taps[4]) & mask] * 0.5 - rb[(w - taps[5]) & mask] * 0.36 + rb[(w - taps[6]) & mask] * 0.26 + rb[(w - taps[7]) & mask] * 0.17
      // four delays that feed each other, losing their top as they go round
      d0 += (t0[p0] - d0) * damp
      d1 += (t1[p1] - d1) * damp
      d2 += (t2[p2] - d2) * damp
      d3 += (t3[p3] - d3) * damp
      const half = (d0 + d1 + d2 + d3) * 0.5
      const feed = (el + er) * 0.35
      t0[p0] = feed + (d0 - half) * fb
      t1[p1] = feed + (d1 - half) * fb
      t2[p2] = feed + (d2 - half) * fb
      t3[p3] = feed + (d3 - half) * fb
      if (++p0 >= tlen[0]) p0 = 0
      if (++p1 >= tlen[1]) p1 = 0
      if (++p2 >= tlen[2]) p2 = 0
      if (++p3 >= tlen[3]) p3 = 0
      L[at + j] += (mL[j] + (el + (d0 - d2) * 0.8) * wet) * vol
      R[at + j] += (mR[j] + (er + (d1 - d3) * 0.8) * wet) * vol
      w = (w + 1) & mask
    }
    this.rw = w
    tpos[0] = p0
    tpos[1] = p1
    tpos[2] = p2
    tpos[3] = p3
    td[0] = d0 > 1e-20 || d0 < -1e-20 ? d0 : 0
    td[1] = d1 > 1e-20 || d1 < -1e-20 ? d1 : 0
    td[2] = d2 > 1e-20 || d2 < -1e-20 ? d2 : 0
    td[3] = d3 > 1e-20 || d3 < -1e-20 ? d3 : 0
  }
}

const M = { tpt: 0, flg: 1, tbn: 2, hrn: 3, sop: 4, alto: 5, ten: 6, bari: 7, fl: 8, cl: 9, ob: 10, bsn: 11 }

const presets: Preset[] = [
  { name: 'Trumpet, Open', cat: 'Trumpet', params: { model: M.tpt, vib: 0.3, vibd: 0.5, bright: 0.5, air: 0.45, room: 0.25 } },
  { name: 'Harmon Mute, Close and Cool', cat: 'Trumpet', params: { model: M.tpt, mute: 1, vib: 0.08, vibd: 0.9, bright: 0.45, air: 0.8, human: 0.65, room: 0.3, start: S_SOFT, end: E_FADE, vol: 0.85 } },
  { name: 'Cup Mute Ballad', cat: 'Trumpet', params: { model: M.tpt, mute: 2, vib: 0.35, vibd: 0.45, bright: 0.4, air: 0.6, room: 0.3, vol: 0.8 } },
  { name: 'Lead Trumpet, Bright', cat: 'Trumpet', params: { model: M.tpt, vib: 0.45, vibd: 0.3, vibr: 5.8, bright: 0.72, air: 0.3, start: S_ACCENT, room: 0.2 } },
  { name: 'Trumpet, Scoops and Falls', cat: 'Trumpet', params: { model: M.tpt, vib: 0.3, bright: 0.55, start: S_SCOOP, end: E_FALL } },
  { name: 'Plunger-Style Growl Trumpet', cat: 'Trumpet', params: { model: M.tpt, mute: 3, tone: 2, vib: 0.4, bright: 0.5, start: S_SCOOP, end: E_FALL } },
  { name: 'Flugelhorn, Warm', cat: 'Trumpet', params: { model: M.flg, vib: 0.3, vibd: 0.5, bright: 0.45, air: 0.6, start: S_SOFT, room: 0.3 } },
  { name: 'Tenor Sax, Full', cat: 'Saxophone', params: { model: M.ten, vib: 0.45, vibd: 0.4, bright: 0.5, air: 0.5 } },
  { name: 'Tenor Sax, Smoky Subtone', cat: 'Saxophone', params: { model: M.ten, tone: 1, vib: 0.55, vibd: 0.3, vibr: 4.8, bright: 0.4, air: 0.7, start: S_SOFT, end: E_FADE, room: 0.3, vol: 0.85 } },
  { name: 'Tenor Sax, Growl', cat: 'Saxophone', params: { model: M.ten, tone: 2, vib: 0.4, bright: 0.62, air: 0.6, start: S_SCOOP, end: E_FALL } },
  { name: 'Alto Sax, Bright Bop', cat: 'Saxophone', params: { model: M.alto, vib: 0.3, vibd: 0.45, bright: 0.62, air: 0.4, start: S_TONGUE } },
  { name: 'Alto Sax, Sweet Ballad', cat: 'Saxophone', params: { model: M.alto, vib: 0.6, vibd: 0.25, vibr: 5.4, bright: 0.42, air: 0.55, start: S_SOFT, room: 0.3 } },
  { name: 'Soprano Sax', cat: 'Saxophone', params: { model: M.sop, vib: 0.4, vibd: 0.4, bright: 0.48, air: 0.45 } },
  { name: 'Baritone Sax, Honk', cat: 'Saxophone', params: { model: M.bari, vib: 0.25, bright: 0.6, air: 0.5, start: S_ACCENT, end: E_SHORT } },
  { name: 'Flute', cat: 'Woodwind', params: { model: M.fl, vib: 0.5, vibd: 0.3, bright: 0.5, air: 0.4, room: 0.3 } },
  { name: 'Flute, Breathy Jazz', cat: 'Woodwind', params: { model: M.fl, tone: 1, vib: 0.4, vibd: 0.4, bright: 0.55, air: 0.6, start: S_TONGUE, room: 0.25 } },
  { name: 'Flutter Flute', cat: 'Woodwind', params: { model: M.fl, tone: 3, vib: 0.1, bright: 0.55, air: 0.5 } },
  { name: 'Clarinet, Woody Low Register', cat: 'Woodwind', params: { model: M.cl, vib: 0.1, bright: 0.42, air: 0.5, start: S_SOFT, room: 0.3 } },
  { name: 'Clarinet, Swing', cat: 'Woodwind', params: { model: M.cl, vib: 0.4, vibd: 0.3, vibr: 5.8, bright: 0.58, air: 0.4, start: S_SCOOP } },
  { name: 'Oboe', cat: 'Woodwind', params: { model: M.ob, vib: 0.4, vibd: 0.35, bright: 0.5, air: 0.4, room: 0.3 } },
  { name: 'Bassoon', cat: 'Woodwind', params: { model: M.bsn, vib: 0.25, vibd: 0.4, bright: 0.5, air: 0.4, room: 0.3 } },
  { name: 'Trombone, Smooth', cat: 'Low brass', params: { model: M.tbn, vib: 0.3, vibd: 0.4, bright: 0.45, air: 0.4, start: S_SOFT, slur: 0.4 } },
  { name: 'Trombone, Tailgate Slides', cat: 'Low brass', params: { model: M.tbn, vib: 0.2, bright: 0.6, slur: 1, start: S_SCOOP, end: E_FALL } },
  { name: 'French Horn', cat: 'Low brass', params: { model: M.hrn, vib: 0.1, bright: 0.45, air: 0.4, start: S_SOFT, room: 0.45 } },
  { name: 'Sax Section', cat: 'Sections', params: { model: M.ten, players: 2, poly: 1, vib: 0.3, bright: 0.5, room: 0.3, vol: 0.7 } },
  { name: 'Trumpet Section', cat: 'Sections', params: { model: M.tpt, players: 2, poly: 1, vib: 0.3, bright: 0.6, room: 0.3, vol: 0.7 } },
  { name: 'Horn Stabs', cat: 'Sections', params: { model: M.tpt, players: 1, poly: 1, vib: 0.1, bright: 0.72, start: S_ACCENT, end: E_SHORT, room: 0.25, vol: 0.7 } },
  { name: 'Big Band Falls', cat: 'Sections', params: { model: M.tpt, players: 1, poly: 1, vib: 0.2, bright: 0.68, start: S_ACCENT, end: E_FALL, room: 0.3, vol: 0.7 } },
  { name: 'Trombones in Unison', cat: 'Sections', params: { model: M.tbn, players: 2, vib: 0.2, bright: 0.55, slur: 0.5, room: 0.35, vol: 0.75 } },
  { name: 'Two Flutes', cat: 'Sections', params: { model: M.fl, players: 1, poly: 1, vib: 0.45, room: 0.35, vol: 0.75 } },
  { name: 'Clarinet Choir', cat: 'Sections', params: { model: M.cl, players: 1, poly: 1, vib: 0.15, bright: 0.45, start: S_SOFT, room: 0.4, vol: 0.7 } },
]

export const winds: PluginDef = {
  id: 'winds',
  name: 'Winds & Brass',
  kind: 'inst',
  cat: 'Winds',
  desc: 'Trumpet, saxes, flute, clarinet, oboe, trombone: blown, not switched on. You choose how each note starts and ends, and the breath is yours.',
  params,
  presets,
  create: (sr) => new Winds(sr),
}
