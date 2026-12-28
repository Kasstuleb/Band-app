/**
 * Fun: a box of sound effects. Horns, body noises, animals, party and cartoon sounds. Real recordings, once the player
 * has loaded the pack that holds them (scripts/make_fun_pack.py; they are not part of the app), with several takes of
 * most sounds. Without the pack, and for the few sounds nobody has recorded, every sound is built from a few voices
 * described in funsounds.ts (what buzzes or hisses, how its pitch and loudness move, what throat or horn it sounds
 * through). Either way no two hits come out quite the same.
 *
 * Each sound sits on a key of its own, from the lowest C up. Or one sound can be spread over the whole keyboard and
 * played as a tune ("Keys play").
 */
import { EXP2_FRAC, EXP2_INT, makeGTable, tanhFast, TAU } from '../dsp/dsp'
import type { PackGet, PackSound } from '../../core/pack'
import { Base, E, P, type ParamDef, type PluginDef, type PluginDSP, type Preset } from '../plugin'
import { FUN, type Curve, type Layer } from './funsounds'

/** The key of the first sound; the rest follow one key each. */
export const FUN_BASE = 12
/** In "Keys play" one sound: the key that plays it as it is. */
export const FUN_ROOT = 60
export const FUN_NAMES = FUN.map((s) => s.name)
export const FUN_CATS = [...new Set(FUN.map((s) => s.cat))]
/** The sounds a hand can hold: they last as long as the pad is down. */
export const FUN_HELD = FUN.map((s) => s.hold !== undefined)
/** The pads of the box: every sound with its key, in groups. */
export const funPads = () => FUN.map((s, i) => ({ note: FUN_BASE + i, label: s.name, cat: s.cat, held: s.hold !== undefined }))
/** Every key that has a sound on it when each sound has its own key. */
export const FUN_KEYS_USED = FUN.map((_, i) => FUN_BASE + i)
/** The sound a Fun instrument plays as a tune over the whole keyboard; -1 when every sound has its own key. */
export const funOne = (params: Record<string, number> | undefined) => Math.round(params?.one ?? 0) - 1

const params: ParamDef[] = [
  E('one', 'Keys play', ['Every sound', ...FUN_NAMES], 0, { group: 'Play' }),
  P('tune', 'Tune', -12, 12, 0, { unit: 'st', group: 'Sound', macro: 'Tune' }),
  P('speed', 'Speed', 0.5, 2, 1, { curve: 'exp', group: 'Sound', macro: 'Speed' }),
  P('wild', 'Surprise', 0, 1, 0.4, { unit: '%', group: 'Sound', macro: 'Surprise' }),
  P('room', 'Room', 0, 1, 0.2, { unit: '%', group: 'Sound', macro: 'Room' }),
  P('vol', 'Volume', 0, 1, 0.8, { unit: '%', group: 'Sound', macro: 'Volume' }),
]

// ---------------------------------------------------------------- recipes, made ready to play

const SRC = { saw: 0, pulse: 1, sine: 2, tri: 3, noise: 4, crackle: 5 } as const
const MAX_BP = 4
/** curve slots of a layer */
const C_HZ = 0, C_AMP = 1, C_FM = 2, C_DEN = 3, C_LP = 4, C_BP = 5
const SLOTS = C_BP + MAX_BP

const log2 = Math.log2
/** A curve as [t0, v0, t1, v1, ...]; `log` stores the values as octaves so that pitch moves evenly. */
function curve(c: Curve | undefined, log: boolean): Float64Array | null {
  if (c === undefined) return null
  const a = typeof c === 'number' ? [0, c] : c
  const out = new Float64Array(a.length)
  for (let i = 0; i < a.length; i += 2) {
    out[i] = a[i]
    out[i + 1] = log ? log2(Math.max(1, a[i + 1])) : a[i + 1]
  }
  return out
}

interface Ready {
  src: number
  c: (Float64Array | null)[]
  w: number
  jit: number
  shim: number
  driftHz: number
  driftAmt: number
  vibHz: number
  vibAmt: number
  vibDelay: number
  tremHz: number
  tremAmt: number
  tremSharp: boolean
  tremAt: number
  fdHz: number
  fdAmt: number
  adHz: number
  adAmt: number
  fmRatio: number
  air: number
  nbp: number
  bpK: Float64Array
  bpKG: Float64Array
  lpK: number
  hp: number
  tilt: number
  drive: number
  g: number
}

function ready(l: Layer): Ready {
  const c: (Float64Array | null)[] = new Array(SLOTS).fill(null)
  c[C_HZ] = curve(l.hz, true)
  c[C_AMP] = curve(l.a, false)
  c[C_FM] = l.fm ? curve(l.fm[1], false) : null
  c[C_DEN] = curve(l.den, false)
  c[C_LP] = curve(l.lp, true)
  const bp = l.bp ?? []
  const bpK = new Float64Array(MAX_BP)
  const bpKG = new Float64Array(MAX_BP)
  bp.slice(0, MAX_BP).forEach((b, i) => {
    c[C_BP + i] = curve(b[0], true)
    bpK[i] = 1 / b[1]
    bpKG[i] = (b[2] ?? 1) / b[1]
  })
  return {
    src: SRC[l.s],
    c,
    w: l.w ?? 0.5,
    jit: l.jit ?? 0,
    shim: l.shim ?? 0,
    driftHz: l.drift?.[0] ?? 0,
    driftAmt: (l.drift?.[1] ?? 0) / 12,
    vibHz: l.vib?.[0] ?? 0,
    vibAmt: (l.vib?.[1] ?? 0) / 12,
    vibDelay: l.vib?.[2] ?? 0,
    tremHz: l.trem?.[0] ?? 0,
    tremAmt: l.trem?.[1] ?? 0,
    tremSharp: !!l.trem?.[2],
    tremAt: l.trem?.[3] ?? -1,
    fdHz: l.fdrift?.[0] ?? 0,
    fdAmt: l.fdrift?.[1] ?? 0,
    adHz: l.adrift?.[0] ?? 0,
    adAmt: l.adrift?.[1] ?? 0,
    fmRatio: l.fm?.[0] ?? 0,
    air: l.air ?? 0,
    nbp: Math.min(MAX_BP, bp.length),
    bpK,
    bpKG,
    lpK: 1 / (l.lpq ?? 0.75),
    hp: l.hp ?? 0,
    tilt: l.tilt ?? 0,
    drive: l.drive ?? 0,
    g: l.g ?? 1,
  }
}

interface ReadySound {
  layers: Ready[]
  /** seconds until the last voice has faded */
  len: number
  hold: number
  g: number
  wild: number
}

const SOUNDS: ReadySound[] = FUN.map((s) => {
  let len = 0
  for (const l of s.L) len = Math.max(len, l.a[l.a.length - 2])
  return { layers: s.L.map(ready), len, hold: s.hold ?? -1, g: s.g, wild: s.wild ?? 1 }
})
/** the most voices any one sound is made of */
const MAX_LAYERS = Math.max(...SOUNDS.map((s) => s.layers.length))

// ---------------------------------------------------------------- playing

/** samples between two looks at the curves */
const CT = 16
const VOICES = 10

// per-layer state (Float64Array): see LayerState
const S_PH = 0, S_MPH = 1, S_JM = 2, S_SM = 3, S_A = 4, S_DA = 5, S_INC = 6, S_FMI = 7, S_DEN = 8, S_CENV = 9
const S_LPG = 10, S_LP1 = 11, S_LP2 = 12, S_HPZ = 13, S_TZ = 14, S_VIB = 15, S_TREM = 16, S_DRIFT = 17, S_DRIFT_TO = 18, S_DRIFT_PH = 19
const S_FD = 20, S_FD_TO = 21, S_FD_PH = 22, S_AD = 23, S_AD_TO = 24, S_AD_PH = 25
const S_BPG = 26 // g of each band
const S_BP1 = S_BPG + MAX_BP // state 1 of each band
const S_BP2 = S_BP1 + MAX_BP
// each band's filter worked out once a look, not once a sample
const S_BA1 = S_BP2 + MAX_BP
const S_BA2 = S_BA1 + MAX_BP
const S_BA3 = S_BA2 + MAX_BP
const S_SIZE = S_BA3 + MAX_BP

function exp2(x: number): number {
  const k = Math.floor(x)
  const f = (x - k) * 256
  const i = f | 0
  return EXP2_INT[k + 32] * (EXP2_FRAC[i] + (EXP2_FRAC[i + 1] - EXP2_FRAC[i]) * (f - i))
}

// ---------------------------------------------------------------- recordings

/** What the pack says about one recording: seconds, and how loud to play it. */
interface TakeInfo {
  k: string
  g: number
  /** the note it is on, when it has one */
  hz?: number
  /** goes round here for as long as the pad is down */
  loop?: [number, number]
  /** where it goes on when the pad is let go; or how long it then takes to fade */
  rel?: number
  fade?: number
}
interface Take {
  snd: PackSound
  g: number
  /** octaves that bring it to the nearest C, so that a tune played with it is in key */
  root: number
  /** in samples; 0 when it does not go round */
  loop0: number
  loop1: number
  rel: number
  fade: number
}
/** Brings the recordings, as the pack levels them, to the loudness of the built sounds. */
const TAKE_G = 1.9
const takesOf = (data: unknown): Record<string, TakeInfo[]> => (data as { sounds?: Record<string, TakeInfo[]> } | undefined)?.sounds ?? {}

/** The recordings a Fun instrument plays: every take of every sound, or one take of the sound that is on the keys. */
function need(params: Record<string, number>, data: unknown): string[] {
  const all = takesOf(data)
  const one = funOne(params)
  if (one >= 0) return (all[FUN_NAMES[one]] ?? []).slice(0, 1).map((t) => t.k)
  return FUN_NAMES.flatMap((n) => (all[n] ?? []).map((t) => t.k))
}

/** The sample at a place between two samples. */
function peek(x: Int16Array, pos: number): number {
  const i = Math.floor(pos)
  if (i < 1 || i > x.length - 3) return i >= 0 && i < x.length ? x[i] * (1 / 32768) : 0
  const f = pos - i
  const a = x[i - 1], b = x[i], c = x[i + 1], d = x[i + 2]
  const c1 = 0.5 * (c - a), c2 = a - 2.5 * b + 2 * c - 0.5 * d, c3 = 0.5 * (d - a) + 1.5 * (b - c)
  return (((c3 * f + c2) * f + c1) * f + b) * (1 / 32768)
}

/** Reads one recording: at any pitch, faster or slower without changing the pitch, round and round while it is held. */
class Player {
  take: Take | null = null
  private pos = 0
  /** samples of the recording for one sample of sound, and how much faster than that its time goes by */
  private rate = 1
  private speed = 1
  private gain = 0
  private released = false
  /** loudness after the pad is let go */
  private env = 1
  private denv = 0
  /** the place it was at before it jumped to its ending, while the two are blended */
  private old = 0
  private blend = 0
  /** slices, when the speed is not the recording's own: where the last two started, and how far into the newer one it is */
  private a = 0
  private b = 0
  private n = 0
  private half: number
  private jumpN: number
  constructor(sr: number) {
    this.half = Math.round(0.024 * sr)
    this.jumpN = Math.round(0.04 * sr)
  }
  start(take: Take, sr: number, octaves: number, speed: number, gain: number) {
    this.take = take
    this.rate = (take.snd.sr / sr) * exp2(octaves)
    this.speed = Math.abs(speed - 1) < 0.01 ? 1 : speed
    this.gain = gain * take.g * TAKE_G
    this.pos = 0
    this.released = false
    this.env = 1
    this.denv = 0
    this.blend = 0
    this.a = this.b = 0
    this.n = 0
  }
  /** Adds the recording to M[from..to). False once it is over. */
  run(M: Float32Array, from: number, to: number, held: boolean, sr: number): boolean {
    const t = this.take!
    const x = t.snd.pcm
    const half = this.half
    const plain = this.speed === 1
    const slice = 2 * half * this.rate
    const end = plain ? t.loop1 : Math.max(t.loop0 + 1, t.loop1 - slice)
    for (let i = from; i < to; i++) {
      // even a short tap lets the sound begin
      if (!held && !this.released && t.loop1 > 0 && this.pos >= Math.min(t.loop0, 0.1 * t.snd.sr)) {
        this.released = true
        if (t.fade > 0) this.denv = 1 / (t.fade * sr)
        else if (this.pos < t.rel) {
          this.old = this.pos
          this.blend = 1
          this.pos = t.rel
          this.a = this.b = t.rel
          this.n = half
        }
      }
      let y: number
      if (plain) {
        y = peek(x, this.pos)
        this.pos += this.rate
      } else {
        if (this.n >= half) {
          // the next slice starts near where time has got to, at the spot that carries on best from the last one
          this.n = 0
          this.a = this.b
          this.b = this.match(x, this.a + half * this.rate, this.pos)
        }
        const w = this.n / half
        const on = this.n * this.rate
        // the first slice has nothing before it
        y = this.a === this.b ? peek(x, this.b + on) : peek(x, this.a + half * this.rate + on) * (1 - w) + peek(x, this.b + on) * w
        this.n++
        this.pos += this.rate * this.speed
      }
      if (this.blend > 0) {
        const w = this.blend
        y = y * Math.sqrt(1 - w) + peek(x, this.old) * Math.sqrt(w)
        this.old += this.rate
        if (this.old >= t.loop1) this.old -= t.loop1 - t.loop0
        this.blend -= 1 / this.jumpN
      }
      if (t.loop1 > 0 && !(this.released && t.fade === 0) && this.pos >= end) this.pos -= Math.max(1, end - t.loop0)
      if (this.denv > 0) {
        this.env -= this.denv
        if (this.env <= 0) return false
      }
      M[i] += y * this.gain * this.env * this.env
      if (this.pos >= x.length) return false
    }
    return true
  }
  /** Of the places within a hundredth of a second of `near`, the one where the wave looks most like it does at `like`. */
  private match(x: Int16Array, like: number, near: number): number {
    const l = Math.round(like)
    const reach = 440
    const len = 384
    if (l + len >= x.length || near + reach + len >= x.length) return near
    let best = near
    let top = -Infinity
    let c = Math.max(0, Math.round(near) - reach)
    let to = Math.round(near) + reach
    for (let step = 8; ; step = 1) {
      for (let p = c; p <= to; p += step) {
        let s = 0
        let e = 1
        for (let k = 0; k < len; k += 6) {
          s += x[l + k] * x[p + k]
          e += x[p + k] * x[p + k]
        }
        const q = s / Math.sqrt(e)
        if (q > top) {
          top = q
          best = p
        }
      }
      if (step === 1) return best
      c = Math.max(0, best - 7)
      to = best + 7
    }
  }
}

class Voice {
  /** plays the recording, when there is one; the rest of the voice is for the sounds that are built */
  player: Player
  active = false
  note = -1
  held = false
  age = 0
  sound: ReadySound = SOUNDS[0]
  st: Float64Array[] = []
  cur: Int32Array[] = []
  /** [sound time, clock, pitch shift (octaves), throat shift (octaves), speed, gain, samples until the next look, hi-pass and tilt coefficients are per layer] */
  v = new Float64Array(8)
  constructor(sr: number) {
    this.player = new Player(sr)
    for (let i = 0; i < MAX_LAYERS; i++) {
      this.st.push(new Float64Array(S_SIZE))
      this.cur.push(new Int32Array(SLOTS))
    }
  }
}

/** A small room: four echoes going round, two smears, a little different on each side. */
class Room {
  private bufs: Float32Array[] = []
  private pos = new Int32Array(8)
  private lp = new Float64Array(4)
  constructor(sr: number) {
    for (const ms of [29.7, 37.1, 41.1, 43.7, 5.0, 1.7, 5.9, 2.3]) this.bufs.push(new Float32Array(Math.max(8, Math.round((ms / 1000) * sr))))
  }
  clear() {
    for (const b of this.bufs) b.fill(0)
    this.lp.fill(0)
  }
  /** Reads M[from..to) and adds the room to L and R. */
  run(M: Float32Array, L: Float32Array, R: Float32Array, from: number, to: number, wet: number, fb: number) {
    const b = this.bufs
    const pos = this.pos
    const lp = this.lp
    for (let i = from; i < to; i++) {
      const x = M[i] * 0.25
      let a = 0
      let c = 0
      for (let k = 0; k < 4; k++) {
        const buf = b[k]
        const p = pos[k]
        const y = buf[p]
        lp[k] += (y - lp[k]) * 0.45
        buf[p] = x + lp[k] * fb
        pos[k] = p + 1 === buf.length ? 0 : p + 1
        if (k & 1) c += y
        else a += y
      }
      let l = a + c * 0.4
      let r = c + a * 0.4
      for (let k = 4; k < 8; k++) {
        const buf = b[k]
        const p = pos[k]
        const d = buf[p]
        const inp = k < 6 ? l : r
        const y = d - inp * 0.5
        buf[p] = inp + y * 0.5
        pos[k] = p + 1 === buf.length ? 0 : p + 1
        if (k < 6) l = y
        else r = y
      }
      L[i] += l * wet
      R[i] += r * wet
    }
  }
}

class Fun extends Base implements PluginDSP {
  private sr: number
  private gt: Float64Array
  private voices: Voice[] = []
  private M = new Float32Array(1024)
  private room: Room
  /** samples the room still has to ring after the last voice */
  private tail = 0
  private seed = 0x51f15e
  private clock = 0
  /** the recordings of each sound that have arrived, by the number of the take */
  private takes: (Take | undefined)[][] = []
  private lastTake: number[] = []
  constructor(sr: number) {
    super(params)
    this.sr = sr
    this.gt = makeGTable(sr)
    this.room = new Room(sr)
    for (let i = 0; i < VOICES; i++) this.voices.push(new Voice(sr))
  }
  /** -1..1 */
  private rnd(): number {
    let s = this.seed
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.seed = s
    return s / 2147483648
  }
  pack(data: unknown, get: PackGet) {
    const all = takesOf(data)
    this.takes = FUN_NAMES.map((name) =>
      (all[name] ?? []).map((t) => {
        const snd = get(t.k)
        if (!snd) return undefined
        const oct = t.hz ? log2(261.6256 / t.hz) : 0
        const [l0, l1] = t.loop ?? [0, 0]
        const loop1 = Math.min(snd.pcm.length, Math.round(l1 * snd.sr))
        return { snd, g: t.g, root: oct - Math.round(oct), loop0: Math.round(l0 * snd.sr), loop1, rel: Math.round((t.rel ?? 0) * snd.sr), fade: t.rel === undefined ? (t.fade ?? 0.2) : 0 }
      }),
    )
  }
  /** A take of a sound: the first one for a tune or without Surprise, otherwise any but the one just heard. */
  private pick(idx: number, first: boolean): Take | undefined {
    const all = this.takes[idx]
    if (!all?.length) return undefined
    if (first || all.length === 1) return all[0]
    const r = Math.min(all.length - 1, Math.floor(Math.abs(this.rnd()) * all.length))
    for (let i = 0; i < all.length; i++) {
      const k = (r + i) % all.length
      if (all[k] && k !== this.lastTake[idx]) {
        this.lastTake[idx] = k
        return all[k]
      }
    }
    return all.find((t) => t)
  }
  noteOn(note: number, vel: number) {
    const p = this.p
    const one = Math.round(p.one) - 1
    const idx = one >= 0 ? one : note - FUN_BASE
    const s = SOUNDS[idx]
    if (!s) return
    // the voice that is free, or failing that the one that has sounded longest
    let v = this.voices[0]
    for (const x of this.voices) {
      if (!x.active) {
        v = x
        break
      }
      if (x.age < v.age) v = x
    }
    const wild = p.wild * s.wild
    const vv = vel / 127
    v.active = true
    v.note = note
    v.held = true
    v.age = ++this.clock
    v.sound = s
    const key = one >= 0 ? (note - FUN_ROOT) / 12 : 0
    const loud = vv * vv * 0.6 + vv * 0.4
    const take = this.pick(idx, one >= 0 || p.wild < 0.01)
    if (take) {
      // a tune stays close to its notes
      const off = wild * this.rnd() * (one >= 0 ? 0.02 : 0.1)
      v.player.start(take, this.sr, p.tune / 12 + key + (one >= 0 ? take.root : 0) + off, p.speed, loud * (1 + wild * this.rnd() * 0.12))
      return
    }
    v.player.take = null
    v.v[0] = 0
    v.v[1] = 0
    v.v[2] = p.tune / 12 + key + wild * this.rnd() * 0.12
    // a bigger or smaller creature: its throat moves a third as far as its voice
    v.v[3] = (p.tune / 12 + key) * 0.35 + wild * this.rnd() * 0.07
    v.v[4] = p.speed * exp2(wild * this.rnd() * 0.22 + key * 0.2)
    v.v[5] = loud * s.g * (1 + wild * this.rnd() * 0.12)
    v.v[6] = 0
    for (let i = 0; i < s.layers.length; i++) {
      const st = v.st[i]
      st.fill(0)
      st[S_PH] = Math.abs(this.rnd())
      st[S_JM] = 1
      st[S_SM] = 1
      st[S_TREM] = s.layers[i].tremAt >= 0 ? s.layers[i].tremAt : s.layers[i].tremSharp ? 0 : Math.abs(this.rnd())
      v.cur[i].fill(0)
    }
  }
  noteOff(note: number) {
    for (const v of this.voices) if (v.note === note) v.held = false
  }
  allOff() {
    for (const v of this.voices) v.active = false
    this.room.clear()
    this.tail = 0
  }
  /** The value of one curve of a layer at time t. */
  private at(c: Float64Array, cur: Int32Array, slot: number, t: number): number {
    let i = cur[slot]
    const last = c.length - 2
    while (i < last && t >= c[i + 2]) i += 2
    cur[slot] = i
    if (i >= last || t <= c[i]) return c[i + 1]
    const span = c[i + 2] - c[i]
    return span > 0 ? c[i + 1] + ((c[i + 3] - c[i + 1]) * (t - c[i])) / span : c[i + 3]
  }
  /** g of a filter at a frequency given in octaves */
  private g(oct: number): number {
    const gt = this.gt
    let x = (oct - 4) * 64
    if (x < 0) x = 0
    else if (x > gt.length - 2) x = gt.length - 2
    const i = x | 0
    return gt[i] + (gt[i + 1] - gt[i]) * (x - i)
  }
  /** Look at the curves of every layer of a voice: where pitch, loudness and filters go over the next CT samples. */
  private look(v: Voice) {
    const sr = this.sr
    const s = v.sound
    const vv = v.v
    const t = vv[0]
    const clock = vv[1]
    const dt = CT / sr
    for (let k = 0; k < s.layers.length; k++) {
      const l = s.layers[k]
      const st = v.st[k]
      const cur = v.cur[k]
      const c = l.c
      let oct = vv[2]
      if (l.vibHz > 0 && clock >= l.vibDelay) {
        st[S_VIB] += l.vibHz * dt
        st[S_VIB] -= Math.floor(st[S_VIB])
        const fade = Math.min(1, (clock - l.vibDelay) * 6)
        oct += Math.sin(TAU * st[S_VIB]) * l.vibAmt * fade
      }
      if (l.driftHz > 0) {
        st[S_DRIFT_PH] += l.driftHz * dt
        if (st[S_DRIFT_PH] >= 1) {
          st[S_DRIFT_PH] -= 1
          st[S_DRIFT_TO] = this.rnd() * l.driftAmt
        }
        st[S_DRIFT] += (st[S_DRIFT_TO] - st[S_DRIFT]) * Math.min(1, l.driftHz * dt * 3)
        oct += st[S_DRIFT]
      }
      const hz = c[C_HZ]
      if (hz) st[S_INC] = Math.min(0.45, exp2(this.at(hz, cur, C_HZ, t) + oct) / sr)
      let a = this.at(c[C_AMP]!, cur, C_AMP, t) * l.g * vv[5]
      if (l.tremHz > 0) {
        st[S_TREM] += l.tremHz * dt * (hz ? 1 : vv[4])
        st[S_TREM] -= Math.floor(st[S_TREM])
        const w = l.tremSharp ? (st[S_TREM] < 0.4 ? 1 : 0) : 0.5 + 0.5 * Math.sin(TAU * st[S_TREM])
        a *= 1 - l.tremAmt * (1 - w)
      }
      if (l.adHz > 0) {
        // loudness that comes and goes by itself: gusts, a fire, a swell
        st[S_AD_PH] += l.adHz * dt
        if (st[S_AD_PH] >= 1) {
          st[S_AD_PH] -= 1
          st[S_AD_TO] = Math.abs(this.rnd()) * l.adAmt
        }
        st[S_AD] += (st[S_AD_TO] - st[S_AD]) * Math.min(1, l.adHz * dt * 3)
        a *= 1 - st[S_AD]
      }
      let fo = vv[3]
      if (l.fdHz > 0) {
        st[S_FD_PH] += l.fdHz * dt
        if (st[S_FD_PH] >= 1) {
          st[S_FD_PH] -= 1
          st[S_FD_TO] = this.rnd() * l.fdAmt
        }
        st[S_FD] += (st[S_FD_TO] - st[S_FD]) * Math.min(1, l.fdHz * dt * 3)
        fo += st[S_FD]
      }
      st[S_DA] = (a - st[S_A]) / CT
      // a voice that is silent and staying silent is not worked out at all
      if (a === 0 && st[S_A] < 1e-6 && st[S_A] > -1e-6) st[S_A] = st[S_DA] = 0
      const fm = c[C_FM]
      if (fm) st[S_FMI] = this.at(fm, cur, C_FM, t)
      const den = c[C_DEN]
      if (den) st[S_DEN] = (this.at(den, cur, C_DEN, t) * vv[4]) / sr
      const lp = c[C_LP]
      if (lp) st[S_LPG] = this.g(this.at(lp, cur, C_LP, t) + fo)
      for (let b = 0; b < l.nbp; b++) {
        const g = this.g(this.at(c[C_BP + b]!, cur, C_BP + b, t) + fo)
        const a1 = 1 / (1 + g * (g + l.bpK[b]))
        st[S_BA1 + b] = a1
        st[S_BA2 + b] = g * a1
        st[S_BA3 + b] = g * g * a1
      }
    }
    // a sound that can be held waits at its hold point for as long as the key is down
    if (!(v.held && s.hold >= 0 && t >= s.hold)) vv[0] = t + dt * vv[4]
    vv[1] = clock + dt
    if (vv[0] > s.len + 0.06) v.active = false
  }
  /** n samples of one layer, added into M from o. */
  private layer(l: Ready, st: Float64Array, M: Float32Array, o: number, n: number) {
    const sr = this.sr
    const src = l.src
    const w = l.w, jit = l.jit, shim = l.shim, air = l.air, nbp = l.nbp, drive = l.drive
    const bpKG = l.bpKG
    const inc = st[S_INC], fmI = st[S_FMI], minc = inc * l.fmRatio, den = st[S_DEN], da = st[S_DA]
    const hasLp = l.c[C_LP] !== null
    const lg = st[S_LPG], lk = l.lpK
    const la1 = 1 / (1 + lg * (lg + lk)), la2 = lg * la1, la3 = lg * la2
    const hpc = l.hp > 0 ? 1 - Math.exp((-TAU * l.hp) / sr) : 0
    const tc = l.tilt > 0 ? 1 - Math.exp((-TAU * l.tilt) / sr) : 0
    const cdec = Math.exp(-1 / (0.004 * sr))
    const dn = drive > 0 ? 1 / tanhFast(drive) : 1
    let ph = st[S_PH], mph = st[S_MPH], jm = st[S_JM], sm = st[S_SM], a = st[S_A], cenv = st[S_CENV]
    let lp1 = st[S_LP1], lp2 = st[S_LP2], hpz = st[S_HPZ], tz = st[S_TZ]
    let seed = this.seed
    for (let i = 0; i < n; i++) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      const r = seed / 2147483648
      let x: number
      if (src === 4) x = r
      else if (src === 5) {
        // now and then something small goes off: a clap, a spark, a drip
        if (r > 1 - 2 * den) cenv = 0.3 + 0.7 * Math.abs(((seed >>> 8) & 0xffff) / 65536)
        seed ^= seed << 13
        seed ^= seed >>> 17
        seed ^= seed << 5
        x = (seed / 2147483648) * cenv
        cenv *= cdec
      } else {
        const step = inc * jm
        ph += step
        if (ph >= 1) {
          ph -= 1
          // no two cycles of a lip, a reed or a throat are the same length or strength
          if (jit > 0) jm = 1 + jit * r
          if (shim > 0) sm = 1 - shim * Math.abs(r)
        }
        if (src === 0) {
          x = 2 * ph - 1
          if (ph < step) {
            const q = ph / step
            x -= q + q - q * q - 1
          } else if (ph > 1 - step) {
            const q = (ph - 1) / step
            x -= q * q + q + q + 1
          }
        } else if (src === 1) {
          x = (ph < w ? 1 : -1) - (2 * w - 1)
          if (ph < step) {
            const q = ph / step
            x += q + q - q * q - 1
          } else if (ph > 1 - step) {
            const q = (ph - 1) / step
            x += q * q + q + q + 1
          }
          let p2 = ph - w
          if (p2 < 0) p2 += 1
          if (p2 < step) {
            const q = p2 / step
            x -= q + q - q * q - 1
          } else if (p2 > 1 - step) {
            const q = (p2 - 1) / step
            x -= q * q + q + q + 1
          }
        } else if (src === 2) {
          if (minc > 0) {
            mph += minc
            if (mph >= 1) mph -= Math.floor(mph)
            x = Math.sin(TAU * (ph + fmI * Math.sin(TAU * mph)))
          } else x = Math.sin(TAU * ph)
        } else x = 4 * Math.abs(ph - 0.5) - 1
        x *= sm
        // breath gets through while the lips or the throat are open
        if (air > 0) x += air * r * (ph < 0.6 ? 1 : 0.2)
      }
      if (tc > 0) {
        tz += (x - tz) * tc
        x = tz
      }
      if (nbp > 0) {
        let y = 0
        for (let b = 0; b < nbp; b++) {
          const a2 = st[S_BA2 + b]
          const ic1 = st[S_BP1 + b]
          const ic2 = st[S_BP2 + b]
          const v3 = x - ic2
          const v1 = st[S_BA1 + b] * ic1 + a2 * v3
          const v2 = ic2 + a2 * ic1 + st[S_BA3 + b] * v3
          st[S_BP1 + b] = 2 * v1 - ic1
          st[S_BP2 + b] = 2 * v2 - ic2
          y += v1 * bpKG[b]
        }
        x = y
      }
      if (hasLp) {
        const v3 = x - lp2
        const v1 = la1 * lp1 + la2 * v3
        const v2 = lp2 + la2 * lp1 + la3 * v3
        lp1 = 2 * v1 - lp1
        lp2 = 2 * v2 - lp2
        x = v2
      }
      if (hpc > 0) {
        hpz += (x - hpz) * hpc
        x -= hpz
      }
      if (drive > 0) x = tanhFast(x * drive) * dn
      a += da
      M[o + i] += x * a
    }
    this.seed = seed
    st[S_PH] = ph
    st[S_MPH] = mph
    st[S_JM] = jm
    st[S_SM] = sm
    st[S_A] = a
    st[S_CENV] = cenv < 1e-9 ? 0 : cenv
    st[S_LP1] = lp1 < 1e-20 && lp1 > -1e-20 ? 0 : lp1
    st[S_LP2] = lp2 < 1e-20 && lp2 > -1e-20 ? 0 : lp2
    st[S_HPZ] = hpz
    st[S_TZ] = tz < 1e-20 && tz > -1e-20 ? 0 : tz
    for (let b = 0; b < nbp; b++) {
      const s1 = st[S_BP1 + b]
      const s2 = st[S_BP2 + b]
      if (s1 < 1e-20 && s1 > -1e-20) st[S_BP1 + b] = 0
      if (s2 < 1e-20 && s2 > -1e-20) st[S_BP2 + b] = 0
    }
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    let any = false
    for (const v of this.voices) if (v.active) any = true
    if (!any && this.tail <= 0) return
    if (this.M.length < to) this.M = new Float32Array(to)
    const M = this.M
    for (let i = from; i < to; i++) M[i] = 0
    for (const v of this.voices) {
      if (v.active && v.player.take) {
        if (!v.player.run(M, from, to, v.held, this.sr)) v.active = false
        continue
      }
      let i = from
      while (v.active && i < to) {
        if (v.v[6] <= 0) {
          this.look(v)
          v.v[6] = CT
          if (!v.active) break
        }
        const n = Math.min(to - i, v.v[6])
        const s = v.sound
        for (let k = 0; k < s.layers.length; k++) if (v.st[k][S_A] !== 0 || v.st[k][S_DA] !== 0) this.layer(s.layers[k], v.st[k], M, i, n)
        v.v[6] -= n
        i += n
      }
    }
    const p = this.p
    const vg = p.vol * p.vol * 1.1
    for (let i = from; i < to; i++) {
      // many at once stay whole: the box squeezes instead of breaking up
      const x = tanhFast(M[i] * vg * 0.8) * 1.25
      M[i] = x
      L[i] += x
      R[i] += x
    }
    if (any) this.tail = Math.round(this.sr * 1.6)
    else this.tail -= to - from
    if (p.room > 0.001) this.room.run(M, L, R, from, to, p.room * 1.3, 0.62 + p.room * 0.26)
  }
}

const box = (name: string, o: Record<string, number>): Preset => ({ name, cat: 'Sound box', params: o })
const tune = (name: string, sound: string, o: Record<string, number> = {}): Preset => ({ name, cat: 'One sound as a tune', params: { one: FUN_NAMES.indexOf(sound) + 1, wild: 0.15, ...o } })

const presets: Preset[] = [
  box('Fun Box', {}),
  box('Tiny Creatures', { tune: 7, speed: 1.3, room: 0.12 }),
  box('Giants', { tune: -8, speed: 0.72, room: 0.4 }),
  box('In the Bathroom', { room: 0.75 }),
  box('Dry and Close', { room: 0 }),
  box('Never the Same Twice', { wild: 1 }),
  tune('Cat Piano', 'Cat'),
  tune('Dog Choir', 'Dog', { speed: 1.2 }),
  tune('Duck Band', 'Duck'),
  tune('Fart Organ', 'Fart', { tune: 5 }),
  tune('Squeaky Toy Tune', 'Squeaky toy', { tune: -5 }),
  tune('Air Horn Section', 'Air horn'),
  tune('Slide Whistle Tune', 'Slide up', { tune: -7 }),
  tune('Boing Bass', 'Boing', { tune: 0 }),
  tune('Cuckoo Clock', 'Cuckoo'),
  tune('Frog Pond', 'Frog'),
  tune('Kazoo Solo', 'Kazoo'),
  tune('Chipmunk Choir', 'Chipmunk', { tune: -5 }),
  tune('Duck Opera', 'Duck talk'),
]

export const fun: PluginDef = {
  id: 'fun',
  name: 'Fun',
  kind: 'inst',
  cat: 'Fun',
  desc: 'A box of sound effects, over a hundred of them: horns and party blowers, cartoon voices, farts and burps, farm, zoo and wild animals, crashes, applause and fireworks, rain, wind and fire. Each on a pad of its own, never the same twice, or one sound spread over the keys to play a tune with. Load its sound pack once to hear real recordings.',
  params,
  presets,
  pack: { id: 'fun', need },
  create: (sr) => new Fun(sr),
}
