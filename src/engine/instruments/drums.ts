import { DRUM_CHARS, DRUM_IDS, kitOf } from '../../core/drumkit'
import { DRUM_NOTES, DRUM_VOICES } from '../../core/time'
import { SVF, TAU } from '../dsp/dsp'
import { Base, E, P, type AudioPool, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'
import { HIT, makeHits, type Hit } from './drumhits'

export { DRUM_IDS }
/** the first three characters are drum-machine circuits (the classes below); the rest are in drumhits.ts */
const CIRCUITS = 3

const MACROS: Record<string, string> = {
  kick_tune: 'Kick tune',
  kick_decay: 'Kick length',
  snare_tone: 'Snare snap',
  snare_decay: 'Snare length',
  chat_decay: 'Hat length',
  ohat_decay: 'Open hat length',
}

const params: ParamDef[] = [
  E('char', 'Character', DRUM_CHARS, 0, { group: 'Kit', macro: 'Character' }),
  P('drive', 'Drive', 0, 1, 0, { unit: '%', group: 'Kit', macro: 'Drive' }),
  P('vol', 'Volume', 0, 1, 0.8, { unit: '%', group: 'Kit', macro: 'Volume' }),
]
DRUM_IDS.forEach((id, i) => {
  const group = DRUM_VOICES[i]
  const m = (k: string) => (MACROS[`${id}_${k}`] ? { macro: MACROS[`${id}_${k}`] } : {})
  params.push(
    E(`${id}_src`, 'Sound', ['As the kit', ...DRUM_CHARS], 0, { group }),
    P(`${id}_lvl`, 'Level', 0, 1, 0.8, { unit: '%', group }),
    P(`${id}_tune`, 'Tune', -12, 12, 0, { unit: 'st', group, ...m('tune') }),
    P(`${id}_decay`, 'Decay', 0, 1, 0.5, { unit: '%', group, ...m('decay') }),
    P(`${id}_tone`, 'Tone', 0, 1, 0.5, { unit: '%', group, ...m('tone') }),
    P(`${id}_pan`, 'Pan', -1, 1, 0, { group }),
  )
})

const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800]
const dec = (seconds: number, sr: number) => Math.exp(-1 / (seconds * sr))

// Scratch buffers shared by all voices (one voice renders at a time).
const D = new Float64Array(128) // the voice's output for this run
const N = new Float64Array(128)
const N2 = new Float64Array(128)
const SEED = new Int32Array([0x7a5c11])

/** Fill buf[0..n) with white noise. */
function noise(buf: Float64Array, n: number) {
  let s = SEED[0]
  for (let i = 0; i < n; i++) {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    buf[i] = s / 2147483648
  }
  SEED[0] = s
}

/** A drum voice renders n samples into D. State lives in `st` (see dsp.ts for why). */
abstract class DV {
  active = false
  sr: number
  st = new Float64Array(12)
  constructor(sr: number) {
    this.sr = sr
  }
  /** vel 0..1, tr = tuning ratio, decay/tone 0..1, c = kit character 0..2 */
  abstract trig(vel: number, tr: number, decay: number, tone: number, c: number): void
  abstract run(n: number): void
  choke() {}
}

class Kick extends DV {
  // st: 0 phase, 1 base inc, 2 sweep inc, 3 sweep decay, 4 amp, 5 amp decay, 6 click, 7 click decay, 8 drive
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    const f0 = [48, 55, 62][c] * tr
    st[0] = 0
    st[1] = f0 / sr
    st[2] = (f0 * [2.2, 5.5, 3][c] * (0.5 + tone)) / sr
    st[3] = dec([0.045, 0.022, 0.03][c], sr)
    st[4] = vel
    st[5] = dec([0.25, 0.14, 0.1][c] + decay * [1.1, 0.45, 0.3][c], sr)
    st[6] = vel * tone * [0.25, 0.6, 0.35][c]
    st[7] = dec(0.0015, sr)
    st[8] = [1.2, 2.2, 1][c]
    this.active = true
  }
  run(n: number) {
    const st = this.st
    let ph = st[0], sweep = st[2], amp = st[4], click = st[6]
    const inc = st[1], sDec = st[3], aDec = st[5], cDec = st[7], drive = st[8]
    noise(N, n)
    for (let i = 0; i < n; i++) {
      ph += inc + sweep
      sweep *= sDec
      if (ph >= 1) ph -= 1
      let x = (Math.sin(TAU * ph) * amp + click * N[i]) * drive
      click *= cDec
      amp *= aDec
      x = x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x)
      D[i] = x
    }
    st[0] = ph
    st[2] = sweep
    st[4] = amp
    st[6] = click
    if (amp < 0.0004) this.active = false
  }
}

class Snare extends DV {
  // st: 0 p1, 1 p2, 2 i1, 3 i2, 4 body, 5 body decay, 6 noise amp, 7 noise decay, 8 sweep, 9 sweep decay, 10 noise gain
  f = new SVF()
  mode = 2
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    const f1 = [185, 200, 240][c] * tr
    st[0] = st[1] = 0
    st[2] = f1 / sr
    st[3] = (f1 * [1.78, 1.6, 1.5][c]) / sr
    st[4] = vel * (1 - tone * 0.55) * 0.7
    st[5] = dec([0.09, 0.07, 0.05][c], sr)
    st[6] = vel * (0.35 + tone * 0.75)
    st[7] = dec(0.05 + decay * [0.3, 0.25, 0.15][c], sr)
    st[8] = c === 1 ? 0.7 : 0.25
    st[9] = dec(0.012, sr)
    st[10] = c === 2 ? 1.6 : 1
    this.mode = c === 2 ? 1 : 2
    this.f.set([1800, 2600, 3200][c] * (0.8 + tone * 0.5), c === 2 ? 0.9 : 0.6, sr)
    this.active = true
  }
  run(n: number) {
    const st = this.st
    noise(N, n)
    this.f.run(N, 0, n, this.mode)
    let p1 = st[0], p2 = st[1], body = st[4], nz = st[6], sweep = st[8]
    const i1 = st[2], i2 = st[3], bDec = st[5], nDec = st[7], sDec = st[9], ng = st[10]
    for (let i = 0; i < n; i++) {
      const m = 1 + sweep
      sweep *= sDec
      p1 += i1 * m
      if (p1 >= 1) p1 -= 1
      p2 += i2 * m
      if (p2 >= 1) p2 -= 1
      let x = ((Math.sin(TAU * p1) + 0.6 * Math.sin(TAU * p2)) * body + N[i] * ng * nz) * 1.4
      body *= bDec
      nz *= nDec
      x = x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x)
      D[i] = x
    }
    st[0] = p1
    st[1] = p2
    st[4] = body
    st[6] = nz
    st[8] = sweep
    if (body < 0.0004 && nz < 0.0004) this.active = false
  }
}

class Clap extends DV {
  // st: 0 burst env, 1 burst decay, 2 tail, 3 tail decay, 4 amp, 5 highs
  t = 0
  burst = 0
  f = new SVF()
  h = new SVF()
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    this.f.set([1100, 1300, 900][c] * tr, 1.6, sr)
    this.h.set(3000, 0.7, sr)
    this.burst = Math.round(0.0105 * sr)
    st[0] = 1
    st[1] = dec(0.0035, sr)
    st[2] = 1
    st[3] = dec(0.05 + decay * 0.4, sr)
    st[4] = vel
    st[5] = tone * 0.6
    this.t = 0
    this.active = true
  }
  run(n: number) {
    const st = this.st
    noise(N, n)
    for (let i = 0; i < n; i++) N2[i] = N[i]
    this.f.run(N, 0, n, 1)
    this.h.run(N2, 0, n, 2)
    let be = st[0], tail = st[2], t = this.t
    const bDec = st[1], tDec = st[3], amp = st[4], hi = st[5], burst = this.burst
    const end = burst * 3
    for (let i = 0; i < n; i++) {
      let env: number
      if (t < end) {
        if (t % burst === 0) be = 1
        env = be
        be *= bDec
      } else {
        env = tail * 0.8
        tail *= tDec
      }
      t++
      D[i] = (N[i] * 2.2 + N2[i] * hi) * env * amp
    }
    st[0] = be
    st[2] = tail
    this.t = t
    if (tail < 0.0004) this.active = false
  }
}

class Rim extends DV {
  // st: 0 p1, 1 p2, 2 i1, 3 i2, 4 amp, 5 amp decay, 6 click, 7 click decay, 8 hi, 9 lo
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    st[0] = st[1] = 0
    st[2] = ([1667, 1800, 820][c] * tr) / sr
    st[3] = ([455, 520, 410][c] * tr) / sr
    st[4] = vel
    st[5] = dec(0.006 + decay * 0.035, sr)
    st[6] = vel * 0.5
    st[7] = dec(0.0008, sr)
    st[8] = 0.4 + tone * 0.8
    st[9] = 1.1 - tone * 0.6
    this.active = true
  }
  run(n: number) {
    const st = this.st
    noise(N, n)
    let p1 = st[0], p2 = st[1], amp = st[4], click = st[6]
    const i1 = st[2], i2 = st[3], aDec = st[5], cDec = st[7], hi = st[8], lo = st[9]
    for (let i = 0; i < n; i++) {
      p1 += i1
      if (p1 >= 1) p1 -= 1
      p2 += i2
      if (p2 >= 1) p2 -= 1
      let x = ((Math.sin(TAU * p1) * hi + Math.sin(TAU * p2) * lo) * amp + click * N[i]) * 1.8
      amp *= aDec
      click *= cDec
      x = x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x)
      D[i] = x * 0.8
    }
    st[0] = p1
    st[1] = p2
    st[4] = amp
    st[6] = click
    if (amp < 0.0004) this.active = false
  }
}

/** Six detuned squares (the classic metallic cluster) plus noise, high-passed. Used for hats and cymbal. */
class Metal extends DV {
  // st: 0 amp, 1 amp decay, 2 metal mix, 3 noise mix, 4 burst, 5 burst decay
  ph = new Float64Array(6)
  inc = new Float64Array(6)
  f = new SVF()
  open: boolean
  cym: boolean
  constructor(sr: number, open: boolean, cym = false) {
    super(sr)
    this.open = open
    this.cym = cym
  }
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    const k = tr * [1, 1.12, 0.92][c] * (this.cym ? 0.82 : 1)
    for (let i = 0; i < 6; i++) this.inc[i] = Math.min(0.45, (METAL[i] * k * (this.cym && i % 2 ? 1.5 : 1)) / sr)
    st[2] = [1, 0.5, 0.25][c] / 6
    st[3] = [0.15, 0.7, 0.9][c]
    this.f.set((this.cym ? 3500 : 6000) + tone * 4500, 0.9, sr)
    st[0] = vel
    const t = this.cym ? 0.25 + decay * 1.1 : this.open ? 0.12 + decay * 0.9 : 0.015 + decay * 0.11
    st[1] = dec(t * [1, 0.8, 0.6][c], sr)
    st[4] = this.cym ? vel * 0.6 : 0
    st[5] = dec(0.03, sr)
    this.active = true
  }
  choke() {
    if (this.active) this.st[1] = dec(0.004, this.sr)
  }
  run(n: number) {
    const st = this.st
    const ph = this.ph
    const inc = this.inc
    const mm = st[2], nm = st[3]
    noise(N, n)
    for (let i = 0; i < n; i++) N[i] *= nm
    for (let k = 0; k < 6; k++) {
      let p = ph[k]
      const d = inc[k]
      for (let i = 0; i < n; i++) {
        p += d
        if (p >= 1) p -= 1
        N[i] += p < 0.5 ? mm : -mm
      }
      ph[k] = p
    }
    this.f.run(N, 0, n, 2)
    let amp = st[0], burst = st[4]
    const aDec = st[1], bDec = st[5]
    for (let i = 0; i < n; i++) {
      D[i] = N[i] * (amp + burst) * 0.9
      amp *= aDec
      burst *= bDec
    }
    st[0] = amp
    st[4] = burst
    if (amp < 0.0003) this.active = false
  }
}

class Tom extends DV {
  // st: 0 phase, 1 base inc, 2 sweep inc, 3 sweep decay, 4 amp, 5 amp decay, 6 noise, 7 noise decay
  base: number
  constructor(sr: number, base: number) {
    super(sr)
    this.base = base
  }
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    const f0 = this.base * tr * [1, 1.1, 1.25][c]
    st[0] = 0
    st[1] = f0 / sr
    st[2] = (f0 * (0.4 + tone * 1.2)) / sr
    st[3] = dec(0.05, sr)
    st[4] = vel
    st[5] = dec(0.12 + decay * [0.7, 0.45, 0.3][c], sr)
    st[6] = vel * [0.04, 0.2, 0.1][c]
    st[7] = dec(0.02, sr)
    this.active = true
  }
  run(n: number) {
    const st = this.st
    noise(N, n)
    let ph = st[0], sweep = st[2], amp = st[4], nz = st[6]
    const inc = st[1], sDec = st[3], aDec = st[5], nDec = st[7]
    for (let i = 0; i < n; i++) {
      ph += inc + sweep
      sweep *= sDec
      if (ph >= 1) ph -= 1
      D[i] = Math.sin(TAU * ph) * amp + N[i] * nz
      amp *= aDec
      nz *= nDec
    }
    st[0] = ph
    st[2] = sweep
    st[4] = amp
    st[6] = nz
    if (amp < 0.0004) this.active = false
  }
}

class Bell extends DV {
  // st: 0 p1, 1 p2, 2 i1, 3 i2, 4 fast, 5 fast decay, 6 slow, 7 slow decay
  f = new SVF()
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    st[2] = ([540, 560, 587][c] * tr) / sr
    st[3] = ([800, 845, 845][c] * tr) / sr
    this.f.set(1100 * tr * (0.7 + tone * 0.9), 1.8, sr)
    st[4] = vel * 0.6
    st[6] = vel * 0.4
    st[5] = dec(0.012, sr)
    st[7] = dec(0.05 + decay * 0.4, sr)
    this.active = true
  }
  run(n: number) {
    const st = this.st
    let p1 = st[0], p2 = st[1]
    const i1 = st[2], i2 = st[3]
    for (let i = 0; i < n; i++) {
      p1 += i1
      if (p1 >= 1) p1 -= 1
      p2 += i2
      if (p2 >= 1) p2 -= 1
      const raw = (p1 < 0.5 ? 0.5 : -0.5) + (p2 < 0.5 ? 0.5 : -0.5)
      N[i] = raw
      N2[i] = raw
    }
    st[0] = p1
    st[1] = p2
    this.f.run(N, 0, n, 1)
    let fast = st[4], slow = st[6]
    const fDec = st[5], sDec = st[7]
    for (let i = 0; i < n; i++) {
      D[i] = (N[i] * 1.3 + N2[i] * 0.15) * (fast + slow)
      fast *= fDec
      slow *= sDec
    }
    st[4] = fast
    st[6] = slow
    if (slow < 0.0004) this.active = false
  }
}

class Shaker extends DV {
  // st: 0 amp, 1 amp decay, 2 jingle level, 3 jingle phase, 4 jingle inc
  t = 0
  att = 1
  f = new SVF()
  b = new SVF()
  trig(vel: number, tr: number, decay: number, tone: number, c: number) {
    const sr = this.sr
    const st = this.st
    const fc = (4500 + tone * 5000) * tr
    this.f.set(fc, 1.2, sr)
    this.b.set(fc, 1.2, sr)
    this.att = Math.max(1, Math.round([0.004, 0.008, 0.002][c] * sr))
    st[0] = vel
    st[1] = dec(0.02 + decay * 0.14, sr)
    st[2] = c === 2 ? 0.35 : 0
    st[4] = (7300 * tr) / sr
    this.t = 0
    this.active = true
  }
  run(n: number) {
    const st = this.st
    noise(N, n)
    const jing = st[2]
    if (jing > 0) {
      let p = st[3]
      const d = st[4]
      for (let i = 0; i < n; i++) {
        p += d
        if (p >= 1) p -= 1
        N[i] += p < 0.5 ? jing : -jing
      }
      st[3] = p
    }
    for (let i = 0; i < n; i++) N2[i] = N[i]
    this.f.run(N, 0, n, 2)
    this.b.run(N2, 0, n, 1)
    let amp = st[0], t = this.t
    const aDec = st[1], att = this.att
    for (let i = 0; i < n; i++) {
      let env = amp
      if (t < att) env *= t / att
      else amp *= aDec
      t++
      D[i] = (N[i] + N2[i]) * 0.6 * env
    }
    st[0] = amp
    this.t = t
    if (amp < 0.0004) this.active = false
  }
}

/**
 * A drum that is a recording. Tune plays it faster or slower, Decay below the middle cuts it short (at the middle
 * and above it rings as recorded), Tone below the middle takes the top off.
 */
class SampleV {
  active = false
  ch: Float32Array | null = null
  /** file rate / engine rate */
  ratio = 1
  gain = 1
  private pos = 0
  private inc = 1
  private amp = 0
  private dec = 1
  private hold = 0
  private lp = 0
  private lpa = 1
  private sr: number
  constructor(sr: number) {
    this.sr = sr
  }
  trig(vel: number, tr: number, decay: number, tone: number) {
    if (!this.ch) return
    this.pos = 0
    this.inc = this.ratio * tr
    this.amp = vel * this.gain
    this.dec = decay >= 0.49 ? 1 : dec(0.03 + Math.pow(decay / 0.49, 2) * 1.1, this.sr)
    this.hold = Math.round(this.sr * 0.012)
    this.lpa = tone >= 0.49 ? 1 : 1 - Math.exp((-TAU * 500 * Math.pow(36, tone / 0.49)) / this.sr)
    this.lp = 0
    this.active = true
  }
  /** Stop quickly without a click (a closed hat ends the open one). */
  choke() {
    if (this.active) {
      this.dec = Math.min(this.dec, dec(0.012, this.sr))
      this.hold = 0
    }
  }
  run(n: number) {
    const ch = this.ch
    if (!ch) {
      this.active = false
      for (let i = 0; i < n; i++) D[i] = 0
      return
    }
    const last = ch.length - 1
    let pos = this.pos, amp = this.amp, hold = this.hold, lp = this.lp
    const inc = this.inc, d = this.dec, a = this.lpa
    for (let i = 0; i < n; i++) {
      if (pos >= last) {
        D[i] = 0
        continue
      }
      const k = pos | 0
      const x = (ch[k] + (ch[k + 1] - ch[k]) * (pos - k)) * amp
      pos += inc
      if (hold > 0) hold--
      else amp *= d
      lp += a * (x - lp)
      D[i] = lp
    }
    this.pos = pos
    this.amp = amp
    this.hold = hold
    this.lp = lp
    if (pos >= last || amp < 0.0004) this.active = false
  }
}

const NOTE_MAP: Record<number, number> = { 35: 0, 40: 1, 44: 4, 43: 6, 47: 7, 50: 8, 51: 10, 57: 10, 54: 11, 69: 11, 82: 11 }
DRUM_NOTES.forEach((n, i) => (NOTE_MAP[n] = i))
/** Every key that has a drum on it. */
export const DRUM_KEYS_USED = Object.keys(NOTE_MAP).map(Number)

class Drums extends Base implements PluginDSP {
  private sr: number
  private voices: DV[]
  private gl = new Float64Array(12)
  private gr = new Float64Array(12)
  /** the recorded version of each drum; one with no recording (ch null) is synthesized */
  private rec: SampleV[] = []
  /** the version of each drum that is not a drum-machine circuit */
  private hits: Hit[]
  constructor(sr: number) {
    super(params)
    this.sr = sr
    this.hits = makeHits(sr)
    for (let i = 0; i < 12; i++) this.rec.push(new SampleV(sr))
    this.voices = [
      new Kick(sr), new Snare(sr), new Clap(sr), new Rim(sr),
      new Metal(sr, false), new Metal(sr, true),
      new Tom(sr, 82), new Tom(sr, 122), new Tom(sr, 172),
      new Bell(sr), new Metal(sr, true, true), new Shaker(sr),
    ]
  }
  noteOn(note: number, vel: number) {
    const i = NOTE_MAP[note]
    if (i === undefined) return
    const id = DRUM_IDS[i]
    const p = this.p
    const v = vel / 127
    const lvl = p[id + '_lvl']
    const pan = ((p[id + '_pan'] + 1) * Math.PI) / 4
    this.gl[i] = Math.cos(pan) * Math.SQRT2 * lvl * lvl
    this.gr[i] = Math.sin(pan) * Math.SQRT2 * lvl * lvl
    if (i === 4) {
      this.voices[5].choke()
      this.rec[5].choke()
      this.hits[5].choke()
    }
    const r = this.rec[i]
    const tr = Math.pow(2, p[id + '_tune'] / 12)
    const decay = p[id + '_decay']
    const tone = p[id + '_tone']
    // one drum, one sound at a time: whatever it last played as gives way
    this.voices[i].active = false
    this.hits[i].active = false
    if (r.ch) return r.trig(v * v * 0.7 + v * 0.3, tr, decay, tone)
    r.active = false
    const own = Math.round(p[id + '_src'])
    const c = own > 0 ? own - 1 : Math.round(p.char)
    const amp = v * v * 0.6 + v * 0.4
    if (c >= CIRCUITS) this.hits[i].trig(amp, tr, decay, tone, c - CIRCUITS)
    else this.voices[i].trig(amp, tr, decay, tone, c)
  }
  noteOff() {}
  allOff() {
    for (const v of this.voices) v.active = false
    for (const v of this.rec) v.active = false
    for (const v of this.hits) v.active = false
  }
  data(d: unknown, pool: AudioPool) {
    const samples = kitOf(d).samples ?? {}
    for (let i = 0; i < 12; i++) {
      const r = this.rec[i]
      const s = samples[DRUM_IDS[i]]
      const a = s ? pool.get(s.audioId) : undefined
      if (!a || !a.ch.length || a.ch[0].length < 2) {
        r.ch = null
        r.active = false
        continue
      }
      let ch = a.ch[0]
      if (a.ch.length > 1) {
        // one drum, one place in the stereo picture: the two sides are mixed, Pan puts it where it belongs
        const b = a.ch[1]
        ch = new Float32Array(ch.length)
        for (let k = 0; k < ch.length; k++) ch[k] = (a.ch[0][k] + b[k]) * 0.5
      }
      // a hit that is sounding may point at audio that has just been replaced
      r.active = false
      r.ch = ch
      r.ratio = a.sr / this.sr
      r.gain = s?.gain ?? 1
    }
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const n = to - from
    let any = false
    for (let j = 0; j < 36; j++) {
      const k = j % 12
      const v = j < 12 ? this.voices[k] : j < 24 ? this.rec[k] : this.hits[k]
      const out = j < 24 ? D : HIT
      if (!v.active) continue
      any = true
      v.run(n)
      const gl = this.gl[k]
      const gr = this.gr[k]
      for (let i = 0; i < n; i++) {
        const x = out[i]
        L[from + i] += x * gl
        R[from + i] += x * gr
      }
    }
    if (!any) return
    const p = this.p
    const vg = p.vol * p.vol * 0.9
    if (p.drive > 0) {
      const dg = 1 + p.drive * 5
      const post = vg / Math.sqrt(dg)
      for (let i = from; i < to; i++) {
        let x = L[i] * dg
        x = x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x)
        L[i] = x * post
        x = R[i] * dg
        x = x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x)
        R[i] = x * post
      }
    } else {
      for (let i = from; i < to; i++) {
        L[i] *= vg
        R[i] *= vg
      }
    }
  }
}

const kit = (name: string, o: Record<string, number>): Preset => ({ name, cat: 'Kit', params: o, data: {} })

/** A kit in one of the characters of drumhits.ts: each drum as designed unless the kit says otherwise. `char` counts from 0. */
const family = (name: string, cat: string, char: number, o: Record<string, number>): Preset => ({ name, cat, params: { char, ...o }, data: {} })

/** A kit of recordings: every drum plays as recorded (decay and tone in the middle) unless the kit says otherwise. */
const recorded = (name: string, files: Record<string, string>, o: Record<string, number>, names?: Record<string, string>): Preset => {
  const samples: Record<string, { audioId: string }> = {}
  for (const id of Object.keys(files)) samples[id] = { audioId: 'kit-' + files[id] }
  return { name, cat: 'Recorded', params: { ltom_pan: -0.3, htom_pan: 0.3, chat_pan: 0.18, ohat_pan: 0.18, cym_pan: -0.25, bell_pan: 0.3, ...o }, data: names ? { samples, names } : { samples } }
}

const presets: Preset[] = [
  kit('Deep Analog Kit', { char: 0, kick_decay: 0.55, kick_tone: 0.4, snare_tone: 0.5, snare_decay: 0.45, chat_decay: 0.3, ohat_decay: 0.5, clap_decay: 0.45, bell_lvl: 0.6, cym_lvl: 0.55, shk_lvl: 0.6, ltom_pan: -0.35, htom_pan: 0.35, chat_pan: 0.15, ohat_pan: 0.15 }),
  kit('Club Punch Kit', { char: 1, kick_decay: 0.45, kick_tone: 0.7, snare_tone: 0.65, snare_decay: 0.45, chat_decay: 0.25, chat_tone: 0.6, ohat_decay: 0.45, clap_decay: 0.35, clap_tone: 0.6, cym_lvl: 0.5, shk_lvl: 0.55, bell_lvl: 0.55, ltom_pan: -0.35, htom_pan: 0.35, chat_pan: 0.12, ohat_pan: 0.12 }),
  kit('Vintage Rhythm Box', { char: 2, kick_decay: 0.3, kick_tone: 0.35, snare_tone: 0.45, snare_decay: 0.3, chat_decay: 0.3, chat_tone: 0.35, ohat_decay: 0.35, clap_decay: 0.3, rim_tone: 0.4, bell_lvl: 0.55, cym_lvl: 0.45, cym_decay: 0.35, shk_lvl: 0.7, drive: 0.12 }),
  kit('Long Boom Kit', { char: 0, kick_tune: -3, kick_decay: 0.9, kick_tone: 0.3, snare_tune: -2, snare_decay: 0.6, chat_decay: 0.2, ohat_decay: 0.7, clap_decay: 0.65, cym_lvl: 0.5, shk_lvl: 0.5 }),
  kit('Tight Dance Kit', { char: 1, kick_tune: 1, kick_decay: 0.25, kick_tone: 0.85, snare_tune: 2, snare_decay: 0.3, snare_tone: 0.75, chat_decay: 0.12, chat_tone: 0.75, ohat_decay: 0.3, clap_decay: 0.25, drive: 0.2, cym_lvl: 0.45 }),
  kit('Dusty Lo-Fi Kit', { char: 2, kick_tune: -2, kick_decay: 0.45, snare_tune: -3, snare_decay: 0.4, snare_tone: 0.35, chat_tune: -4, chat_tone: 0.2, ohat_tune: -4, ohat_tone: 0.2, drive: 0.4, vol: 0.72, cym_lvl: 0.4, shk_lvl: 0.6 }),
  // --- showpieces: kits that sound like nothing else here (drumhits.ts)
  family('Film Trailer Kit', 'Showpieces', 10, { ltom_pan: -0.3, htom_pan: 0.3, chat_pan: 0.3, shk_pan: -0.35, rim_pan: -0.2 }),
  family('Last Stand Kit', 'Showpieces', 10, { kick_tune: 3, kick_decay: 0.35, snare_src: 5, snare_tune: -3, snare_decay: 0.7, clap_src: 14, rim_src: 5, chat_src: 5, ohat_src: 5, ltom_src: 5, mtom_src: 5, htom_src: 5, bell_src: 5, bell_tune: -4, shk_src: 5, drive: 0.25, vol: 0.88, ltom_pan: -0.35, htom_pan: 0.35 }),
  family('Rain Cave Kit', 'Showpieces', 11, { ltom_pan: -0.45, mtom_pan: 0.1, htom_pan: 0.45, chat_pan: 0.25, rim_pan: -0.35, shk_pan: 0.4, bell_pan: -0.25 }),
  family('Singing Metal Kit', 'Showpieces', 12, { ltom_pan: -0.3, htom_pan: 0.3, bell_pan: 0.2, clap_pan: -0.3, shk_pan: 0.45, chat_pan: 0.15 }),
  family('Steel Works Kit', 'Showpieces', 13, { ltom_pan: -0.35, htom_pan: 0.35, rim_pan: 0.3, shk_pan: -0.4, bell_pan: 0.25, chat_pan: 0.12 }),
  family('Raga Night Kit', 'Showpieces', 14, { ltom_pan: -0.25, htom_pan: 0.25, ohat_pan: 0.35, bell_pan: -0.3, shk_pan: 0.4 }),
  family('Moon Base Kit', 'Showpieces', 15, { ltom_pan: -0.45, mtom_pan: 0.15, htom_pan: 0.45, rim_pan: 0.4, clap_pan: -0.3, shk_pan: -0.4, bell_pan: 0.3 }),
  family('Monsoon Kit', 'Showpieces', 14, { clap_src: 12, rim_src: 12, chat_src: 12, ohat_src: 12, htom_src: 12, cym_src: 12, shk_src: 12, kick_tune: -3, kick_decay: 0.65, mtom_tune: -2, htom_pan: 0.4, rim_pan: -0.4, shk_pan: 0.35 }),
  family('Neon City Kit', 'Showpieces', 15, { kick_src: 2, kick_tune: -3, kick_decay: 0.55, kick_tone: 0.8, snare_src: 11, snare_tune: 3, snare_decay: 0.4, clap_src: 14, chat_src: 14, ohat_src: 14, mtom_src: 11, mtom_tune: 4, bell_src: 13, cym_src: 11, drive: 0.2, vol: 0.9, ltom_pan: -0.35, htom_pan: 0.35 }),
  family('Clock Tower Kit', 'Showpieces', 12, { kick_src: 11, kick_decay: 0.38, snare_src: 14, snare_tune: 2, clap_src: 11, clap_tune: 5, rim_src: 14, chat_src: 11, chat_tune: -3, ltom_tune: -5, mtom_tune: -5, htom_tune: -5, bell_tune: -7, bell_decay: 0.6, shk_src: 14, rim_pan: 0.35, chat_pan: -0.2, shk_pan: 0.4 }),
  // --- recordings of real drums (public domain: Karoryfer Samples, Versilian Studios, freesound.org CC0)
  recorded(
    'Rehearsal Room Kit',
    { kick: 'kick-24', snare: 'snare-pearl', clap: 'clap-hands', rim: 'rim-timbale', chat: 'hat-closed', ohat: 'hat-open', ltom: 'tom-18', mtom: 'tom-15', htom: 'tom-14', bell: 'ride-22', cym: 'crash-17', shk: 'jingles' },
    { kick_lvl: 0.95, snare_lvl: 0.95, chat_lvl: 0.7, ohat_lvl: 0.72, bell_lvl: 0.85, cym_lvl: 0.7, shk_lvl: 0.6, clap_lvl: 0.7, rim_lvl: 0.6, ltom_lvl: 0.75, mtom_lvl: 0.75, htom_lvl: 0.8 },
    { bell: 'Ride', cym: 'Crash', shk: 'Tambourine', ltom: 'Floor Tom' },
  ),
  recorded(
    'Garage Kit',
    { kick: 'kick-20', snare: 'snare-12', clap: 'clap-group', rim: 'rim-timbale', chat: 'hat-tight', ohat: 'hat-open', ltom: 'tom-22', mtom: 'tom-18', htom: 'tom-15', bell: 'cowbell', cym: 'crash-16', shk: 'jingles' },
    { kick_lvl: 0.95, snare_lvl: 0.95, chat_lvl: 0.72, ohat_lvl: 0.65, ohat_tune: 1, bell_lvl: 0.7, cym_lvl: 0.62, shk_lvl: 0.6, clap_lvl: 0.7, rim_lvl: 0.6, rim_tune: -2, ltom_lvl: 0.75, mtom_lvl: 0.75, htom_lvl: 0.75, drive: 0.12 },
    { cym: 'Crash', shk: 'Tambourine', ltom: 'Floor Tom' },
  ),
  recorded(
    'Dead Seventies Kit',
    { kick: 'kick-24', snare: 'snare-12', clap: 'clap-hands', rim: 'rim-timbale', chat: 'hat-tight', ohat: 'hat-open', ltom: 'tom-22', mtom: 'tom-18', htom: 'tom-15', bell: 'cowbell', cym: 'crash-17', shk: 'jingles' },
    { kick_lvl: 0.95, kick_decay: 0.3, kick_tone: 0.4, snare_tune: -3, snare_decay: 0.32, snare_tone: 0.42, chat_decay: 0.3, chat_tone: 0.42, ohat_decay: 0.4, ohat_tone: 0.44, ltom_decay: 0.36, mtom_decay: 0.36, htom_decay: 0.36, ltom_tune: -2, mtom_tune: -2, htom_tune: -2, cym_decay: 0.44, cym_lvl: 0.6, cym_tone: 0.45, bell_lvl: 0.65, shk_lvl: 0.55, clap_lvl: 0.65, rim_lvl: 0.6 },
    { cym: 'Crash', shk: 'Tambourine', ltom: 'Floor Tom' },
  ),
  recorded(
    'Big Room Rock Kit',
    { kick: 'kick-20', snare: 'snare-pearl', clap: 'clap-group', rim: 'rim-timbale', chat: 'hat-closed', ohat: 'hat-open', ltom: 'tom-22', mtom: 'tom-18', htom: 'tom-14', bell: 'ride-22', cym: 'crash-16', shk: 'jingles' },
    { kick_lvl: 1, kick_tune: -1, snare_lvl: 0.95, snare_tune: -1, chat_lvl: 0.68, ohat_lvl: 0.7, bell_lvl: 0.95, cym_lvl: 0.72, shk_lvl: 0.55, clap_lvl: 0.7, rim_lvl: 0.6, ltom_lvl: 0.85, mtom_lvl: 0.82, htom_lvl: 0.82, ltom_tune: -1, drive: 0.3, vol: 0.76 },
    { bell: 'Ride', cym: 'Crash', shk: 'Tambourine', ltom: 'Floor Tom' },
  ),
  // --- a jazz kit played with brushes, firmly and softly (public domain: Karoryfer Samples' Swirly Drums; scripts/make_brush_kits.py)
  recorded(
    'Brushes Kit',
    { kick: 'brush-kick', snare: 'brush-snare', clap: 'brush-hat-foot', rim: 'brush-edge', chat: 'brush-hat', ohat: 'brush-hat-open', ltom: 'brush-tom-floor', mtom: 'brush-tom-mid', htom: 'brush-tom-high', bell: 'brush-ride', cym: 'brush-crash', shk: 'brush-swirl' },
    { kick_lvl: 0.9, snare_lvl: 0.85, clap_lvl: 0.55, rim_lvl: 0.7, chat_lvl: 0.7, ohat_lvl: 0.7, bell_lvl: 0.85, cym_lvl: 0.7, shk_lvl: 0.75, ltom_lvl: 0.8, mtom_lvl: 0.8, htom_lvl: 0.8, vol: 0.8 },
    { clap: 'Hat Foot', rim: 'Snare Edge', bell: 'Ride', cym: 'Crash', shk: 'Brush Swirl', ltom: 'Floor Tom' },
  ),
  recorded(
    'Quiet Brushes Kit',
    { kick: 'hush-kick', snare: 'hush-snare', clap: 'brush-hat-foot', rim: 'hush-edge', chat: 'hush-hat', ohat: 'hush-hat-open', ltom: 'hush-tom-floor', mtom: 'hush-tom-mid', htom: 'hush-tom-high', bell: 'hush-ride', cym: 'brush-crash', shk: 'brush-swirl' },
    { kick_lvl: 0.9, snare_lvl: 0.8, clap_lvl: 0.4, rim_lvl: 0.75, chat_lvl: 0.7, ohat_lvl: 0.65, bell_lvl: 0.85, cym_lvl: 0.4, cym_tone: 0.4, shk_lvl: 0.5, ltom_lvl: 0.8, mtom_lvl: 0.8, htom_lvl: 0.8, vol: 0.74 },
    { clap: 'Hat Foot', rim: 'Snare Edge', bell: 'Ride', cym: 'Crash', shk: 'Brush Swirl', ltom: 'Floor Tom' },
  ),
  // the rehearsal room's kit, played with a light hand in a small room
  recorded(
    'Coffee House Kit',
    { kick: 'kick-24', snare: 'snare-12', clap: 'clap-hands', rim: 'rim-timbale', chat: 'hat-tight', ohat: 'hat-open', ltom: 'tom-18', mtom: 'tom-15', htom: 'tom-14', bell: 'ride-22', cym: 'crash-17', shk: 'jingles' },
    { kick_lvl: 0.8, kick_decay: 0.34, kick_tone: 0.3, snare_lvl: 0.62, snare_tune: -2, snare_decay: 0.36, snare_tone: 0.32, chat_lvl: 0.5, chat_decay: 0.3, chat_tone: 0.34, ohat_lvl: 0.45, ohat_decay: 0.4, ohat_tone: 0.36, rim_lvl: 0.6, rim_tune: -3, rim_tone: 0.4, clap_lvl: 0.5, bell_lvl: 0.7, bell_tone: 0.4, cym_lvl: 0.42, cym_decay: 0.45, cym_tone: 0.36, shk_lvl: 0.45, ltom_lvl: 0.6, mtom_lvl: 0.6, htom_lvl: 0.6, ltom_tone: 0.36, mtom_tone: 0.36, htom_tone: 0.36, vol: 0.7 },
    { bell: 'Ride', cym: 'Crash', shk: 'Tambourine', ltom: 'Floor Tom' },
  ),
  // --- kits that are not a drum machine (drumhits.ts)
  family('Street Percussion Kit', 'Percussion', 3, { ltom_pan: -0.35, htom_pan: 0.35, bell_pan: 0.4, shk_pan: -0.3, chat_pan: 0.2 }),
  family('Rumba Night Kit', 'Percussion', 3, { kick_tune: -4, kick_decay: 0.7, snare_src: 5, snare_tune: 4, snare_lvl: 0.6, clap_tune: 3, ltom_tune: -3, mtom_tune: -2, htom_tune: 3, ltom_decay: 0.65, mtom_decay: 0.65, bell_tune: 5, chat_tune: 3, ohat_decay: 0.6, ltom_pan: -0.45, htom_pan: 0.45 }),
  family('Taiko Temple Kit', 'Percussion', 4, { ltom_pan: -0.3, htom_pan: 0.35, chat_pan: 0.25, shk_pan: -0.35, cym_lvl: 0.75 }),
  family('War March Kit', 'Percussion', 4, { kick_tune: -4, kick_decay: 0.7, snare_tune: 2, snare_tone: 0.7, clap_tune: -4, bell_tune: -7, bell_decay: 0.65, cym_tune: -5, cym_decay: 0.6, drive: 0.35, vol: 0.96 }),
  family('Kitchen Table Kit', 'Found', 5, { bell_pan: 0.35, shk_pan: -0.35, chat_pan: 0.2, htom_pan: 0.3 }),
  family('Junkyard Kit', 'Found', 5, { kick_src: 5, kick_tune: 3, kick_decay: 0.3, snare_src: 5, snare_tone: 0.9, snare_tune: 5, rim_src: 5, ltom_tune: -3, ltom_decay: 0.7, mtom_src: 5, mtom_tune: 5, htom_tune: -5, bell_src: 5, bell_tune: -5, cym_tune: -4, cym_decay: 0.7, drive: 0.4, vol: 0.96 }),
  family('Beatbox Kit', 'Found', 8, { chat_pan: 0.12, ohat_pan: 0.12, ltom_pan: -0.25, htom_pan: 0.25 }),
  family('Handheld Game Kit', 'Digital', 6, { bell_pan: 0.25, rim_pan: -0.25, cym_lvl: 0.65 }),
  family('Boss Fight Kit', 'Digital', 6, { kick_tune: -5, kick_decay: 0.75, snare_tune: -4, snare_decay: 0.7, ltom_tune: -7, mtom_tune: -7, htom_tune: -7, ltom_decay: 0.75, mtom_decay: 0.75, bell_tune: -12, chat_tone: 0.3, ohat_tone: 0.3, drive: 0.45, vol: 0.96 }),
  family('Digital Glass Kit', 'Digital', 7, { bell_pan: 0.3, clap_pan: -0.2, chat_pan: 0.15, ohat_pan: 0.15, ltom_pan: -0.35, htom_pan: 0.35 }),
  family('Static and Pings Kit', 'Digital', 9, { chat_pan: 0.4, rim_pan: -0.45, bell_pan: 0.5, shk_pan: -0.4, htom_pan: 0.35, mtom_pan: -0.35 }),
  // one drum from here, one from there
  family('World Traveller Kit', 'Mixed', 3, { kick_src: 1, kick_tune: -2, kick_decay: 0.6, clap_src: 9, rim_src: 6, ohat_src: 5, ohat_lvl: 0.6, bell_src: 6, cym_src: 5, shk_src: 5 }),
  family('Broken Radio Kit', 'Mixed', 9, { kick_src: 3, kick_tune: -3, kick_decay: 0.5, snare_src: 7, snare_tune: -3, clap_src: 6, ohat_src: 9, ltom_src: 6, mtom_src: 8, bell_src: 7, drive: 0.3, vol: 0.96 }),
  // --- more from the drum machine itself
  kit('Sub Trap Kit', { char: 0, kick_tune: -5, kick_decay: 1, kick_tone: 0.55, snare_tune: 3, snare_decay: 0.28, snare_tone: 0.8, clap_decay: 0.3, clap_tone: 0.7, chat_tune: 3, chat_decay: 0.08, chat_tone: 0.8, ohat_tune: 3, ohat_decay: 0.35, rim_tune: 4, bell_lvl: 0.5, cym_lvl: 0.45, shk_lvl: 0.5, drive: 0.15 }),
  kit('Boom Bap Kit', { char: 2, kick_tune: -1, kick_decay: 0.5, kick_tone: 0.6, snare_tune: -1, snare_decay: 0.42, snare_tone: 0.6, chat_decay: 0.22, chat_tone: 0.3, ohat_decay: 0.4, ohat_tone: 0.3, clap_decay: 0.4, drive: 0.3, vol: 0.75, chat_pan: 0.1, ohat_pan: 0.1 }),
  kit('House Classic Kit', { char: 1, kick_decay: 0.38, kick_tone: 0.6, snare_decay: 0.35, snare_tone: 0.55, clap_decay: 0.42, clap_tone: 0.65, clap_lvl: 0.9, chat_decay: 0.18, chat_tone: 0.7, ohat_decay: 0.55, ohat_tone: 0.65, ohat_lvl: 0.85, bell_lvl: 0.5, cym_lvl: 0.5, shk_lvl: 0.65, chat_pan: -0.1, ohat_pan: 0.2, shk_pan: -0.25 }),
  kit('Techno Thump Kit', { char: 1, kick_tune: -2, kick_decay: 0.6, kick_tone: 0.9, snare_tune: 1, snare_decay: 0.22, snare_tone: 0.4, clap_decay: 0.3, chat_decay: 0.1, chat_tone: 0.85, ohat_decay: 0.38, ohat_tone: 0.8, rim_tune: 3, rim_tone: 0.7, ltom_tune: -3, mtom_tune: -3, htom_tune: -3, drive: 0.45, vol: 0.72 }),
  kit('Electro Zap Kit', { char: 2, kick_tune: 3, kick_decay: 0.35, kick_tone: 0.9, snare_tune: 4, snare_decay: 0.25, snare_tone: 0.7, clap_decay: 0.28, chat_tune: 5, chat_decay: 0.1, ohat_tune: 5, ohat_decay: 0.3, ltom_tune: 4, mtom_tune: 4, htom_tune: 4, ltom_decay: 0.3, mtom_decay: 0.3, htom_decay: 0.3, bell_tune: 5, bell_lvl: 0.6, drive: 0.2 }),
  kit('Soft Brushes Kit', { char: 0, kick_decay: 0.3, kick_tone: 0.15, kick_lvl: 0.7, snare_tune: -2, snare_decay: 0.6, snare_tone: 0.9, snare_lvl: 0.55, clap_lvl: 0.4, rim_lvl: 0.6, chat_decay: 0.35, chat_tone: 0.3, chat_lvl: 0.5, ohat_decay: 0.6, ohat_tone: 0.3, ohat_lvl: 0.5, cym_lvl: 0.45, cym_decay: 0.7, cym_tone: 0.3, shk_lvl: 0.55, ltom_lvl: 0.6, mtom_lvl: 0.6, htom_lvl: 0.6, vol: 0.7 }),
  kit('Arena Eighties Kit', { char: 1, kick_tune: -1, kick_decay: 0.55, kick_tone: 0.75, snare_tune: -3, snare_decay: 0.85, snare_tone: 0.7, snare_lvl: 0.95, clap_decay: 0.7, chat_decay: 0.2, ohat_decay: 0.6, ltom_decay: 0.8, mtom_decay: 0.8, htom_decay: 0.8, ltom_tune: -2, mtom_tune: -1, cym_decay: 0.8, cym_lvl: 0.55, drive: 0.1, ltom_pan: -0.5, htom_pan: 0.5 }),
  kit('Tiny Toy Kit', { char: 2, kick_tune: 8, kick_decay: 0.15, kick_tone: 0.6, snare_tune: 8, snare_decay: 0.15, snare_tone: 0.6, clap_tune: 6, clap_decay: 0.2, rim_tune: 7, chat_tune: 8, chat_decay: 0.08, ohat_tune: 8, ohat_decay: 0.2, ltom_tune: 9, mtom_tune: 9, htom_tune: 9, ltom_decay: 0.2, mtom_decay: 0.2, htom_decay: 0.2, bell_tune: 7, cym_tune: 6, cym_decay: 0.25, shk_tune: 5 }),
  kit('Industrial Crush Kit', { char: 1, kick_tune: -4, kick_decay: 0.5, kick_tone: 1, snare_tune: -5, snare_decay: 0.5, snare_tone: 0.9, clap_tune: -4, clap_decay: 0.5, rim_tune: -6, chat_tune: -6, chat_decay: 0.2, chat_tone: 0.9, ohat_tune: -6, ohat_decay: 0.5, ltom_tune: -7, mtom_tune: -7, htom_tune: -7, bell_tune: -8, cym_tune: -7, cym_decay: 0.6, drive: 0.85, vol: 0.62 }),
  kit('Half-Time Dub Kit', { char: 0, kick_tune: -4, kick_decay: 0.75, kick_tone: 0.2, snare_tune: -4, snare_decay: 0.5, snare_tone: 0.3, rim_tune: -2, rim_lvl: 0.9, rim_tone: 0.35, chat_tune: -3, chat_decay: 0.18, chat_tone: 0.25, ohat_tune: -3, ohat_decay: 0.45, ohat_tone: 0.25, clap_lvl: 0.5, cym_lvl: 0.4, shk_lvl: 0.5, ltom_tune: -3, mtom_tune: -3, htom_tune: -3, vol: 0.78 }),
]

export const drums: PluginDef = {
  id: 'drums',
  name: 'Drum Machine',
  kind: 'inst',
  cat: 'Drums',
  desc: 'Twelve drums. Drum machines, hand percussion, big drums, found sounds, 8-bit, digital, beatbox and glitch, film-trailer hits, water, singing metal, a factory, tabla and outer space, kits of recorded real drums, and kits made of your own sound files. Any drum can take its sound from another kit.',
  params,
  presets,
  create: (sr) => new Drums(sr),
}
