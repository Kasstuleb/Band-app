/**
 * The audio engine. Pure TypeScript with no browser APIs: it runs inside the
 * AudioWorklet (real time), inside a Worker (export) and inside Node (tests).
 *
 * The engine owns a copy of the song and sequences it itself. Every render
 * block is split at event boundaries, so timing is sample-accurate.
 */
import { DRUM_NOTES, MAX_SWING, STEP, faderToGain, loopPhase } from '../core/time'
import type { AudioClip, AutoLane, Clip, ID, Note, Pattern, PluginState, Send } from '../core/types'
import { Limiter, TAU } from './dsp/dsp'
import { fromNorm, type AudioData, type PluginDef, type PluginDSP } from './plugin'
import type { PackSound } from '../core/pack'
import { getPlugin } from './registry'

export const BLOCK = 128
const EPS = 1e-7
const MAX_EV = 512

export interface SongMsg {
  t: 'song'
  bpm: number
  sigNum: number
  sigDen: number
  loop: { on: boolean; start: number; end: number }
  metro: boolean
  masterVol: number
  masterFx: PluginState[]
  limiter: boolean
  /** ids of all tracks in display order (meter order) */
  order: ID[]
}
export interface TrackMsg {
  t: 'track'
  id: ID
  kind: 'inst' | 'audio' | 'bus'
  inst: PluginState | null
  fx: PluginState[]
  vol: number
  pan: number
  mute: boolean
  solo: boolean
  arm: boolean
  monitor: boolean
  input: number
  sends: Send[]
  out: ID | null
  auto: AutoLane[]
}
export interface ClipsMsg {
  t: 'clips'
  id: ID
  clips: Clip[]
  patterns: Pattern[]
  swing: number
  slots: (Clip | null)[]
}
export type ToEngine =
  | SongMsg
  | TrackMsg
  | ClipsMsg
  | { t: 'rmTrack'; id: ID }
  /** `once`: a recording stops by itself where the loop ends, instead of going round */
  | { t: 'play'; beat: number; rec?: boolean; countIn?: number; once?: boolean }
  /** start recording without stopping: launched clips keep playing and are reported from here on */
  | { t: 'recOn' }
  | { t: 'stop' }
  | { t: 'seek'; beat: number }
  /** `guest`: played by someone on another device; it is heard here but never recorded here */
  | { t: 'noteOn'; id: ID; note: number; vel: number; guest?: boolean }
  | { t: 'noteOff'; id: ID; note: number; guest?: boolean }
  /** a held note bent (in semitones) or pressed harder or softer (0..1) by the hand playing it */
  | { t: 'touch'; id: ID; note: number; bend: number; press: number }
  /**
   * A note at an exact moment: `frame` counts audio frames on the engine's clock
   * (a velocity of 0 ends the note). The host sends `time`, the audio clock in
   * seconds, and the worklet turns it into `frame`.
   */
  | { t: 'noteAt'; id: ID; note: number; vel: number; frame: number; time?: number }
  /** forget the notes still waiting for their moment on this track */
  | { t: 'unschedule'; id: ID; off?: boolean }
  | { t: 'audio'; id: ID; ch: Float32Array[]; sr: number }
  | { t: 'rmAudio'; id: ID }
  /** recordings for an instrument that comes with the app (core/pack.ts): `fresh` forgets the ones it had, `drop` some of them */
  | { t: 'pack'; id: string; data: unknown; files: Record<string, PackSound>; drop?: string[]; fresh?: boolean }
  | { t: 'launch'; id: ID; slot: number; now?: boolean }
  | { t: 'param'; id: ID; plugin: ID; param: string; v: number }
  | { t: 'panic' }

export type FromEngine =
  | { t: 'tick'; beat: number; playing: boolean; rec: boolean; peaks: Float32Array; gr: number; launch: Record<ID, number> }
  | { t: 'recNote'; id: ID; note: number; vel: number; beat: number; on: boolean }
  /** a held note was bent or pressed by the hand that plays it, while recording */
  | { t: 'recTouch'; id: ID; note: number; beat: number; bend: number; press: number }
  | { t: 'recAudio'; id: ID; ch: Float32Array[]; n: number; beat: number; first: boolean }
  | { t: 'recEnd'; id: ID }
  /** while recording: a track switched to a launched clip (slot >= 0) or stopped it (slot -1) at this beat */
  | { t: 'launched'; id: ID; slot: number; beat: number }
  /** while recording: the loop jumped from its end back to its start */
  | { t: 'wrapped'; from: number; to: number }
  /** sent by the worklet wrapper once a second: share of real time spent rendering, 0..1 and beyond */
  | { t: 'load'; v: number }

class Inst {
  id: ID
  type: string
  def: PluginDef
  dsp: PluginDSP
  last: Record<string, number> = {}
  bypass = false
  dataKey = ''
  dataVal: unknown = undefined
  constructor(id: ID, def: PluginDef, dsp: PluginDSP) {
    this.id = id
    this.type = def.id
    this.def = def
    this.dsp = dsp
  }
}

class RTrack {
  id: ID
  kind: 'inst' | 'audio' | 'bus' = 'inst'
  inst: Inst | null = null
  fx: Inst[] = []
  clips: Clip[] = []
  patterns: Pattern[] = []
  swing = 0
  slots: (Clip | null)[] = []
  vol = 1
  pan = 0
  mute = false
  solo = false
  arm = false
  monitor = false
  input = 0
  sends: Send[] = []
  out: ID | null = null
  auto: AutoLane[] = []
  autoVol = -1
  autoPan = -2
  outT: RTrack | null = null
  sendT: (RTrack | null)[] = []
  gL = -1
  gR = -1
  L = new Float32Array(BLOCK)
  R = new Float32Array(BLOCK)
  /** live note events, packed [on, note, vel]; on is 1 or 0, plus 2 for a note played on another device */
  live: number[] = []
  /** bends and pressure for held notes, packed [note, bend, press] */
  touch: number[] = []
  /** notes of the song that are sounding and were bent or pressed when they were recorded: which moment comes next */
  hands: { note: number; hand: number[]; i: number; beat: number; end: number }[] = []
  /** notes waiting for their moment: [frame, 1 on / 0 off, note, velocity, ...] */
  sched: number[] = []
  /** pending note-offs, packed [note, beat] */
  offs: number[] = []
  peakL = 0
  peakR = 0
  silent = 0
  /** some region on the track has a volume or a fade of its own */
  shaped = false
  /** the region volume in force at the end of the last segment */
  rg = 1
  launch: { slot: number; start: number } | null = null
  queued: { slot: number; at: number } | null = null
  recL: Float32Array | null = null
  recR: Float32Array | null = null
  recN = 0
  recFirst = true
  recBeat = 0
  /** what plays on an audio track is about to be cut or to jump: the step it leaves is smoothed away */
  cut = false
  /** the last sample played from its regions, and what is left of a step being smoothed */
  endL = 0
  endR = 0
  stepL = 0
  stepR = 0
  constructor(id: ID) {
    this.id = id
  }
}

const REC_CHUNK = 8192

export class Engine {
  sr: number
  post: (m: FromEngine, transfer?: Transferable[]) => void
  private tracks = new Map<ID, RTrack>()
  private orderIds: ID[] = []
  private all: RTrack[] = []
  private order: RTrack[] = []
  private buses: RTrack[] = []
  private anySolo = false
  private pool = new Map<ID, AudioData>()
  private packs = new Map<string, { data: unknown; files: Map<string, PackSound> }>()
  // song
  bpm = 120
  private spb: number
  /** half a sample in beats: note positions are rounded to the nearest sample */
  private pad = 0
  private sigNum = 4
  private sigDen = 4
  private loop = { on: false, start: 0, end: 16 }
  private metro = false
  private masterFx: Inst[] = []
  private masterVol = 1
  private mGain = -1
  private limiterOn = true
  private lim: Limiter
  private mL = new Float32Array(BLOCK)
  private mR = new Float32Array(BLOCK)
  private mPeakL = 0
  private mPeakR = 0
  private grMin = 1
  // transport
  playing = false
  rec = false
  /** the recording stops where the loop ends */
  private recOnce = false
  private recStart = 0
  private countInEnd = -Infinity
  private anchorBeat = 0
  private since = 0
  // events of the track being rendered
  private ev = new Float64Array(MAX_EV * 4)
  private evIdx = new Int32Array(MAX_EV)
  private nEv = 0
  /** beat window of the segment being rendered: [start, end). Kept here so no method takes fractional arguments. */
  private win = new Float64Array(2)
  // metronome
  /** metronome click: [phase, amplitude, increment] */
  private ck = new Float64Array(3)
  private clickDec: number
  /** how a step left by a cut dies away: gone within a few milliseconds */
  private stepDec: number
  private tickN = 0
  /** frames rendered so far: the clock that notes with a moment of their own are timed against (the worklet sets it to the audio clock) */
  clock = 0
  private tickEvery: number
  /** frames since each of the two inputs last gave anything but perfect silence */
  private quietL = Infinity
  private quietR = Infinity

  constructor(sr: number, post: (m: FromEngine, transfer?: Transferable[]) => void = () => {}) {
    this.sr = sr
    this.post = post
    this.spb = (sr * 60) / this.bpm
    this.pad = 0.51 / this.spb
    this.lim = new Limiter(sr)
    this.clickDec = Math.exp(-1 / (0.012 * sr))
    this.stepDec = Math.exp(-1 / (0.002 * sr))
    this.tickEvery = Math.round(sr / 45)
  }

  /** Current transport position in beats. */
  beat(): number {
    return this.anchorBeat + this.since / this.spb
  }

  // ------------------------------------------------------------------ messages

  handle(m: ToEngine) {
    switch (m.t) {
      case 'song': {
        if (m.bpm !== this.bpm) {
          this.anchorBeat = this.beat()
          this.since = 0
          this.bpm = m.bpm
          this.spb = (this.sr * 60) / m.bpm
          this.pad = 0.51 / this.spb
          this.eachPlugin((p) => p.dsp.tempo?.(m.bpm))
          this.cutAll()
        }
        this.sigNum = m.sigNum
        this.sigDen = m.sigDen
        this.loop = m.loop
        this.metro = m.metro
        this.masterVol = m.masterVol
        this.limiterOn = m.limiter
        this.masterFx = m.masterFx.map((st) => this.syncPlugin(this.masterFx.find((f) => f.id === st.id) ?? null, st)).filter((x): x is Inst => !!x)
        this.orderIds = m.order
        this.rebuild()
        break
      }
      case 'track': {
        let tr = this.tracks.get(m.id)
        if (!tr) {
          tr = new RTrack(m.id)
          this.tracks.set(m.id, tr)
        }
        tr.kind = m.kind
        const prev = tr.inst
        tr.inst = m.inst ? this.syncPlugin(tr.inst, m.inst) : null
        if (prev && prev !== tr.inst) tr.offs.length = tr.hands.length = 0
        const old = tr.fx
        tr.fx = m.fx.map((st) => this.syncPlugin(old.find((f) => f.id === st.id) ?? null, st)).filter((x): x is Inst => !!x)
        tr.vol = m.vol
        tr.pan = m.pan
        tr.mute = m.mute
        tr.solo = m.solo
        if (tr.arm && !m.arm) this.endRec(tr)
        tr.arm = m.arm
        tr.monitor = m.monitor
        tr.input = m.input
        tr.sends = m.sends
        tr.out = m.out
        tr.auto = m.auto
        tr.autoVol = -1
        tr.autoPan = -2
        this.rebuild()
        break
      }
      case 'clips': {
        const tr = this.tracks.get(m.id)
        if (!tr) break
        tr.clips = m.clips
        tr.shaped = m.clips.some((c) => c.kind !== 'audio' && (!!c.fadeIn || !!c.fadeOut || (c.gain ?? 1) !== 1))
        tr.patterns = m.patterns
        tr.swing = m.swing
        tr.slots = m.slots
        tr.cut = true
        if (this.playing && tr.offs.length) this.refitOffs(tr)
        break
      }
      case 'rmTrack':
        this.tracks.delete(m.id)
        this.rebuild()
        break
      case 'play': {
        const ci = m.countIn ?? 0
        if (this.playing) for (const tr of this.order) this.flushOffs(tr)
        this.anchorBeat = m.beat - ci
        this.since = 0
        this.playing = true
        this.rec = !!m.rec
        this.recOnce = !!m.rec && !!m.once
        this.recStart = m.beat
        this.countInEnd = ci > 0 ? m.beat : -Infinity
        this.cutAll()
        break
      }
      case 'stop':
        this.stop()
        break
      case 'seek':
        if (this.playing) for (const tr of this.order) this.flushOffs(tr)
        this.anchorBeat = m.beat
        this.since = 0
        this.cutAll()
        if (this.rec) {
          // what was sung up to here is one recording; another begins where the song goes on
          for (const tr of this.order) this.endRec(tr)
          this.recStart = m.beat
          this.countInEnd = -Infinity
        }
        break
      case 'noteOn': {
        const tr = this.tracks.get(m.id)
        if (tr) tr.live.push(m.guest ? 3 : 1, m.note, m.vel)
        break
      }
      case 'noteOff': {
        const tr = this.tracks.get(m.id)
        if (tr) tr.live.push(m.guest ? 2 : 0, m.note, 0)
        break
      }
      case 'touch': {
        const tr = this.tracks.get(m.id)
        if (tr && tr.touch.length < 3 * 256) tr.touch.push(m.note, m.bend, m.press)
        break
      }
      case 'audio':
        this.pool.set(m.id, { ch: m.ch, sr: m.sr })
        this.eachPlugin((p) => p.dsp.data?.(p.dataVal, this.pool))
        break
      case 'rmAudio':
        this.pool.delete(m.id)
        break
      case 'pack': {
        const files = (!m.fresh && this.packs.get(m.id)?.files) || new Map<string, PackSound>()
        for (const k of m.drop ?? []) files.delete(k)
        for (const [k, f] of Object.entries(m.files)) files.set(k, f)
        this.packs.set(m.id, { data: m.data, files })
        this.eachPlugin((p) => p.def.pack?.id === m.id && this.givePack(p))
        break
      }
      case 'noteAt': {
        const tr = this.tracks.get(m.id)
        if (tr && tr.sched.length < 4096) tr.sched.push(m.frame, m.vel > 0 ? 1 : 0, m.note, m.vel)
        break
      }
      case 'unschedule': {
        const tr = this.tracks.get(m.id)
        if (tr) {
          tr.sched.length = 0
          // notes whose end was still to come would hang without it
          if (m.off) tr.inst?.dsp.allOff?.()
        }
        break
      }
      case 'recOn': {
        if (!this.playing || this.rec) break
        this.rec = true
        const b = this.beat()
        this.recStart = b
        for (const tr of this.order) if (tr.launch) this.post({ t: 'launched', id: tr.id, slot: tr.launch.slot, beat: b })
        break
      }
      case 'launch': {
        const tr = this.tracks.get(m.id)
        if (!tr) break
        if (!this.playing) {
          this.playing = true
          this.rec = false
          this.countInEnd = -Infinity
          tr.queued = { slot: m.slot, at: this.beat() }
        } else {
          const bar = (this.sigNum * 4) / this.sigDen
          const b = this.beat()
          tr.queued = { slot: m.slot, at: m.now ? b : Math.ceil((b + 0.01) / bar) * bar }
        }
        break
      }
      case 'param': {
        const tr = this.tracks.get(m.id)
        const list = tr ? [tr.inst, ...tr.fx] : this.masterFx
        for (const p of list) {
          if (p && p.id === m.plugin) {
            p.last[m.param] = m.v
            p.dsp.set(m.param, m.v)
          }
        }
        break
      }
      case 'panic':
        for (const tr of this.order) {
          tr.offs.length = tr.hands.length = 0
          tr.live.length = 0
          tr.touch.length = 0
          tr.inst?.dsp.allOff?.()
        }
        break
    }
  }

  private cutAll() {
    for (const tr of this.all) tr.cut = true
  }

  private stop() {
    this.playing = false
    this.cutAll()
    for (const tr of this.all) {
      this.flushOffs(tr)
      this.endRec(tr)
      tr.launch = null
      tr.queued = null
      tr.autoVol = -1
      tr.autoPan = -2
    }
    this.rec = false
    this.recOnce = false
    this.countInEnd = -Infinity
  }

  private eachPlugin(fn: (p: Inst) => void) {
    for (const tr of this.tracks.values()) {
      if (tr.inst) fn(tr.inst)
      for (const f of tr.fx) fn(f)
    }
    for (const f of this.masterFx) fn(f)
  }

  private givePack(p: Inst) {
    const pack = p.def.pack && this.packs.get(p.def.pack.id)
    if (pack) p.dsp.pack?.(pack.data, (k) => pack.files.get(k))
  }

  private syncPlugin(cur: Inst | null, st: PluginState): Inst | null {
    let inst = cur && cur.id === st.id && cur.type === st.type ? cur : null
    if (!inst) {
      const def = getPlugin(st.type)
      if (!def) return null
      inst = new Inst(st.id, def, def.create(this.sr))
      inst.dsp.tempo?.(this.bpm)
      this.givePack(inst)
    }
    for (const d of inst.def.params) {
      const v = st.params[d.id] ?? d.def
      if (inst.last[d.id] !== v) {
        inst.last[d.id] = v
        inst.dsp.set(d.id, v)
      }
    }
    inst.bypass = st.bypass
    if (inst.dsp.data) {
      const key = JSON.stringify(st.data ?? null)
      if (key !== inst.dataKey) {
        inst.dataKey = key
        inst.dataVal = st.data
        inst.dsp.data(st.data, this.pool)
      }
    }
    return inst
  }

  private rebuild() {
    this.all = []
    for (const id of this.orderIds) {
      const tr = this.tracks.get(id)
      if (tr) this.all.push(tr)
    }
    // tracks not (yet) listed in the order still sound
    for (const tr of this.tracks.values()) if (!this.all.includes(tr)) this.all.push(tr)
    this.order = this.all.filter((t) => t.kind !== 'bus')
    this.buses = this.all.filter((t) => t.kind === 'bus')
    this.anySolo = this.order.some((t) => t.solo)
    for (const tr of this.all) {
      const o = tr.out ? this.tracks.get(tr.out) : null
      tr.outT = o && o.kind === 'bus' && tr.kind !== 'bus' ? o : null
      tr.sendT = tr.sends.map((s) => {
        const b = this.tracks.get(s.bus)
        return b && b.kind === 'bus' && b !== tr ? b : null
      })
    }
  }

  // ------------------------------------------------------------------ render

  /** Render n frames (n <= BLOCK) into outL/outR. inL/inR is the live input, if any. */
  process(outL: Float32Array, outR: Float32Array, inL: Float32Array | null, inR: Float32Array | null, n: number) {
    this.quietL = heard(inL, n) ? 0 : this.quietL + n
    this.quietR = heard(inR, n) ? 0 : this.quietR + n
    let done = 0
    while (done < n) {
      let seg = n - done
      let endIdx = -1
      // (a count-in to a recording that begins at the end of the loop, or just after it, runs past that end)
      const counting = this.loop.end <= this.countInEnd + 1e-6 && this.beat() < this.countInEnd - 1e-6
      if (this.playing && this.loop.on && this.loop.end > this.loop.start + 0.01 && !counting) {
        endIdx = Math.round((this.loop.end - this.anchorBeat) * this.spb)
        const left = endIdx - this.since
        if (left > 0 && left < seg) seg = left
      }
      this.renderSeg(done, seg, inL, inR)
      done += seg
      if (this.playing) {
        this.since += seg
        if (this.since === endIdx) {
          // a recording that is to stop at the end of the loop stops here, on the sample; what still rings, rings on
          if (this.rec && this.recOnce) this.stop()
          else this.wrap()
        }
      }
    }
    outL.set(n === BLOCK ? this.mL : this.mL.subarray(0, n))
    outR.set(n === BLOCK ? this.mR : this.mR.subarray(0, n))
    this.clock += n
    this.tickN += n
    if (this.tickN >= this.tickEvery) {
      this.tickN = 0
      this.sendTick()
    }
  }

  private wrap() {
    const span = this.loop.end - this.loop.start
    for (const tr of this.all) {
      this.flushOffs(tr)
      if (tr.launch) tr.launch.start -= span
      if (tr.queued) tr.queued.at -= span
    }
    this.anchorBeat = this.loop.start
    this.since = 0
    this.cutAll()
    if (this.rec) this.post({ t: 'wrapped', from: this.loop.end, to: this.loop.start })
  }

  private sendTick() {
    const peaks = new Float32Array(2 + this.all.length * 2)
    peaks[0] = this.mPeakL
    peaks[1] = this.mPeakR
    this.mPeakL = this.mPeakR = 0
    const launch: Record<ID, number> = {}
    for (let i = 0; i < this.all.length; i++) {
      const tr = this.all[i]
      peaks[2 + i * 2] = tr.peakL
      peaks[3 + i * 2] = tr.peakR
      tr.peakL = tr.peakR = 0
      if (tr.launch) launch[tr.id] = tr.launch.slot
      else if (tr.queued) launch[tr.id] = -2 - tr.queued.slot
    }
    this.post({ t: 'tick', beat: this.beat(), playing: this.playing, rec: this.rec, peaks, gr: this.grMin, launch })
    this.grMin = 1
  }

  private renderSeg(off: number, seg: number, inL: Float32Array | null, inR: Float32Array | null) {
    const end = off + seg
    const spb = this.spb
    const playing = this.playing
    const b0 = this.anchorBeat + this.since / spb
    const b1 = this.anchorBeat + (this.since + seg) / spb
    this.win[0] = b0
    this.win[1] = b1
    const mL = this.mL
    const mR = this.mR
    mL.fill(0, off, end)
    mR.fill(0, off, end)
    for (const b of this.buses) {
      b.L.fill(0, off, end)
      b.R.fill(0, off, end)
    }
    for (const tr of this.order) {
      tr.L.fill(0, off, end)
      tr.R.fill(0, off, end)
      if (playing && tr.auto.length) this.applyAuto(tr)
      if (tr.kind === 'inst') {
        this.renderInst(tr, off, seg)
        if (tr.shaped || tr.rg !== 1) this.regionShape(tr, off, end, playing && !tr.launch ? regionGain(tr.clips, b1, this.bpm) : 1)
      } else this.renderAudio(tr, off, seg, inL, inR)
      // a loop being tried out is heard even while another track is soloed: it is not part of the song
      this.strip(tr, off, end, !tr.mute && (!this.anySolo || tr.solo || tr.id === AUDITION_ID))
    }
    for (const b of this.buses) {
      if (playing && b.auto.length) this.applyAuto(b)
      this.strip(b, off, end, !b.mute)
    }
    for (const f of this.masterFx) {
      if (f.bypass) continue
      if (playing) f.dsp.beat?.(b0)
      f.dsp.process(mL, mR, off, end)
    }
    // master volume, smoothed
    const tg = this.masterVol
    let g = this.mGain < 0 ? tg : this.mGain
    const dg = (tg - g) / seg
    for (let i = off; i < end; i++) {
      g += dg
      mL[i] *= g
      mR[i] *= g
    }
    this.mGain = tg
    if (this.limiterOn) {
      this.lim.process(mL, mR, off, end)
      if (this.lim.gr < this.grMin) this.grMin = this.lim.gr
    }
    let pl = this.mPeakL
    let pr = this.mPeakR
    for (let i = off; i < end; i++) {
      const l = mL[i] < 0 ? -mL[i] : mL[i]
      const r = mR[i] < 0 ? -mR[i] : mR[i]
      if (l > pl) pl = l
      if (r > pr) pr = r
    }
    this.mPeakL = pl
    this.mPeakR = pr
    if (playing && (this.metro || b0 < this.countInEnd)) this.click(off, seg, true)
    else if (this.ck[1] > 0.0005) this.click(off, seg, false)
  }

  /** A region's own volume and fades, on an instrument track: applied to what the instrument plays, before the effects, so echoes and reverb ring on. */
  private regionShape(tr: RTrack, off: number, end: number, target: number) {
    const L = tr.L
    const R = tr.R
    let g = tr.rg
    const d = (target - g) / (end - off)
    for (let i = off; i < end; i++) {
      g += d
      L[i] *= g
      R[i] *= g
    }
    tr.rg = target
  }

  /** Insert effects, fader, pan, metering, routing. */
  private strip(tr: RTrack, off: number, end: number, audible: boolean) {
    const L = tr.L
    const R = tr.R
    if (tr.fx.length) {
      // skip the chain when input and output have both been silent for a while
      let pre = 0
      for (let i = off; i < end; i++) {
        const a = L[i] < 0 ? -L[i] : L[i]
        const b = R[i] < 0 ? -R[i] : R[i]
        if (a > pre) pre = a
        if (b > pre) pre = b
      }
      if (pre > 1e-9) tr.silent = 0
      if (tr.silent < 400) {
        for (const f of tr.fx) {
          if (f.bypass) continue
          if (this.playing) f.dsp.beat?.(this.win[0])
          f.dsp.process(L, R, off, end)
        }
        let post = 0
        for (let i = off; i < end; i++) {
          const a = L[i] < 0 ? -L[i] : L[i]
          const b = R[i] < 0 ? -R[i] : R[i]
          if (a > post) post = a
          if (b > post) post = b
        }
        tr.silent = post < 1e-6 && pre <= 1e-9 ? tr.silent + 1 : 0
      }
    }
    const vol = audible ? (tr.autoVol >= 0 ? tr.autoVol : tr.vol) : 0
    const pan = tr.autoPan >= -1 ? tr.autoPan : tr.pan
    const th = ((pan + 1) * Math.PI) / 4
    const tL = vol * Math.cos(th) * Math.SQRT2
    const tR = vol * Math.sin(th) * Math.SQRT2
    let gL = tr.gL < 0 ? tL : tr.gL
    let gR = tr.gR < 0 ? tR : tr.gR
    const n = end - off
    const dL = (tL - gL) / n
    const dR = (tR - gR) / n
    const dst = tr.outT
    const oL = dst ? dst.L : this.mL
    const oR = dst ? dst.R : this.mR
    let pl = tr.peakL
    let pr = tr.peakR
    for (let i = off; i < end; i++) {
      gL += dL
      gR += dR
      const l = L[i] * gL
      const r = R[i] * gR
      L[i] = l
      R[i] = r
      oL[i] += l
      oR[i] += r
      const al = l < 0 ? -l : l
      const ar = r < 0 ? -r : r
      if (al > pl) pl = al
      if (ar > pr) pr = ar
    }
    tr.gL = tL
    tr.gR = tR
    tr.peakL = pl
    tr.peakR = pr
    for (let k = 0; k < tr.sends.length; k++) {
      const b = tr.sendT[k]
      const lvl = tr.sends[k].level
      if (!b || lvl <= 0) continue
      for (let i = off; i < end; i++) {
        b.L[i] += L[i] * lvl
        b.R[i] += R[i] * lvl
      }
    }
  }

  private applyAuto(tr: RTrack) {
    const beat = this.win[0]
    for (const lane of tr.auto) {
      if (!lane.on || lane.points.length === 0) continue
      const v = autoValue(lane, beat)
      const sep = lane.target.indexOf(':')
      const who = lane.target.slice(0, sep)
      const param = lane.target.slice(sep + 1)
      if (who === 'mix') {
        if (param === 'vol') tr.autoVol = faderToGain(v)
        else if (param === 'pan') tr.autoPan = v * 2 - 1
        continue
      }
      const p = tr.inst && tr.inst.id === who ? tr.inst : tr.fx.find((f) => f.id === who)
      if (!p) continue
      const d = p.def.params.find((x) => x.id === param)
      if (!d) continue
      const val = fromNorm(d, v)
      if (p.last[param] !== val) {
        p.last[param] = val
        p.dsp.set(param, val)
      }
    }
  }

  // ------------------------------------------------------------------ instruments

  private pushEv(offset: number, type: number, note: number, vel: number) {
    if (this.nEv >= MAX_EV) return
    const k = this.nEv * 4
    this.ev[k] = offset
    this.ev[k + 1] = type
    this.ev[k + 2] = note
    this.ev[k + 3] = vel
    this.evIdx[this.nEv] = this.nEv
    this.nEv++
  }

  private renderInst(tr: RTrack, off: number, seg: number) {
    this.nEv = 0
    const live = tr.live
    if (live.length) {
      for (let i = 0; i < live.length; i += 3) {
        this.pushEv(0, live[i] & 1, live[i + 1], live[i + 2])
        if (live[i] < 2 && this.rec && this.playing && tr.arm) this.post({ t: 'recNote', id: tr.id, note: live[i + 1], vel: live[i + 2], beat: this.win[0], on: live[i] === 1 })
      }
      live.length = 0
    }
    const sched = tr.sched
    if (sched.length) {
      // notes with a moment of their own (a pattern looping by itself): those due in this stretch sound at their exact frame
      const start = this.clock + off
      const end = start + seg
      let w = 0
      for (let i = 0; i < sched.length; i += 4) {
        if (sched[i] < end) this.pushEv(sched[i] > start ? sched[i] - start : 0, sched[i + 1], sched[i + 2], sched[i + 3])
        else {
          sched[w++] = sched[i]
          sched[w++] = sched[i + 1]
          sched[w++] = sched[i + 2]
          sched[w++] = sched[i + 3]
        }
      }
      sched.length = w
    }
    if (this.playing) {
      // note-offs that were already pending come before new note-ons at the same sample
      if (tr.offs.length) this.collectOffs(tr, seg)
      const q = tr.queued
      if (q && Math.round((q.at - this.anchorBeat) * this.spb) < this.since + seg) this.switchLaunch(tr, seg)
      else this.collect(tr, this.since, this.since + seg)
    }
    const dsp = tr.inst?.dsp
    const touch = tr.touch
    if (!dsp) {
      touch.length = tr.hands.length = 0
      return
    }
    if (touch.length && dsp.touch && this.rec && this.playing && tr.arm)
      for (let i = 0; i < touch.length; i += 3) this.post({ t: 'recTouch', id: tr.id, note: touch[i], beat: this.win[0], bend: touch[i + 1], press: touch[i + 2] })
    if (tr.hands.length) this.moveHands(tr)
    const n = this.nEv
    if (n === 0) {
      if (touch.length) this.applyTouch(tr, dsp)
      dsp.process(tr.L, tr.R, off, off + seg)
      return
    }
    // stable insertion sort by offset
    const idx = this.evIdx
    const ev = this.ev
    for (let i = 1; i < n; i++) {
      const x = idx[i]
      const ox = ev[x * 4]
      let j = i - 1
      while (j >= 0 && ev[idx[j] * 4] > ox) {
        idx[j + 1] = idx[j]
        j--
      }
      idx[j + 1] = x
    }
    let cur = 0
    for (let i = 0; i < n; i++) {
      const k = idx[i] * 4
      const o = ev[k]
      if (o > cur) {
        dsp.process(tr.L, tr.R, off + cur, off + o)
        cur = o
      }
      if (ev[k + 1] === 1) dsp.noteOn?.(ev[k + 2], ev[k + 3])
      else dsp.noteOff?.(ev[k + 2])
    }
    // after the notes of this stretch have begun, so that a bend sent with a note finds it
    if (touch.length) this.applyTouch(tr, dsp)
    if (cur < seg) dsp.process(tr.L, tr.R, off + cur, off + seg)
  }

  private applyTouch(tr: RTrack, dsp: PluginDSP) {
    const touch = tr.touch
    if (dsp.touch) for (let i = 0; i < touch.length; i += 3) dsp.touch(touch[i], touch[i + 1], touch[i + 2])
    touch.length = 0
  }

  /** Notes of the song that were bent or pressed when they were recorded are bent and pressed again, each in its time. */
  private moveHands(tr: RTrack) {
    const to = this.win[1]
    const hands = tr.hands
    for (let k = hands.length - 1; k >= 0; k--) {
      const h = hands[k]
      const list = h.hand
      let last = -1
      for (; h.i < list.length; h.i += 3) {
        // the way a note ends (a fall) goes with its end, wherever that is now
        if (list[h.i + 2] < 0) break
        if (h.beat + list[h.i] >= (to < h.end ? to : h.end)) break
        last = h.i
      }
      if (last >= 0) tr.touch.push(h.note, list[last + 1], list[last + 2])
      if (h.end >= to) continue
      const e = list.length - 3
      if (list[e + 2] < 0) tr.touch.push(h.note, list[e + 1], list[e + 2])
      hands.splice(k, 1)
    }
  }

  /** A queued clip launch (or stop) falls inside this segment: switch sources at that point. */
  private switchLaunch(tr: RTrack, seg: number) {
    const q = tr.queued!
    const b0 = this.win[0]
    const b1 = this.win[1]
    const since = this.since
    const at = q.at > b0 ? q.at : b0
    // the sample at which the new source takes over, worked out the same way as note positions
    let atIdx = Math.round((at - this.anchorBeat) * this.spb)
    if (atIdx < since) atIdx = since
    if (atIdx > since + seg - 1) atIdx = since + seg - 1
    this.win[1] = at
    this.collect(tr, since, atIdx)
    for (let i = 0; i < tr.offs.length; i += 2) this.pushEv(atIdx - since, 0, tr.offs[i], 0)
    tr.offs.length = tr.hands.length = 0
    tr.launch = q.slot >= 0 ? { slot: q.slot, start: q.at } : null
    tr.queued = null
    if (this.rec) this.post({ t: 'launched', id: tr.id, slot: q.slot >= 0 ? q.slot : -1, beat: at })
    this.win[0] = at
    this.win[1] = b1
    this.collect(tr, atIdx, since + seg)
    this.win[0] = b0
  }

  private collectOffs(tr: RTrack, seg: number) {
    const offs = tr.offs
    const lim = this.since + seg
    for (let i = offs.length - 2; i >= 0; i -= 2) {
      const idx = Math.round((offs[i + 1] - this.anchorBeat) * this.spb)
      if (idx < lim) {
        this.pushEv(Math.max(0, idx - this.since), 0, offs[i], 0)
        offs[i] = offs[offs.length - 2]
        offs[i + 1] = offs[offs.length - 1]
        offs.length -= 2
      }
    }
  }

  /**
   * The notes of a track were edited while some of them sound: each gets the end it has now, and one that is no
   * longer under the playhead (deleted, moved, its region cut) ends at once instead of ringing on to its old end.
   */
  private refitOffs(tr: RTrack) {
    const now = this.beat()
    const offs = tr.offs
    for (let i = 0; i < offs.length; i += 2) {
      const end = this.endOf(tr, offs[i], now)
      if (end > now) offs[i + 1] = end
      // a drum hit is over within a step, whatever is done to its pattern
      else if (offs[i + 1] - now > STEP) offs[i + 1] = now
    }
    for (const h of tr.hands) h.end = this.endOf(tr, h.note, now)
  }

  /** The beat at which the note of this pitch that is under the playhead ends, or -1 when there is none. */
  private endOf(tr: RTrack, pitch: number, now: number): number {
    const la = tr.launch
    let last = -1
    for (const c of la ? [tr.slots[la.slot]] : tr.clips) {
      if (!c || c.kind !== 'midi') continue
      const origin = la ? la.start : c.start
      const hardEnd = la ? Infinity : origin + c.len
      const at = now - origin + this.pad
      if (at < 0 || now >= hardEnd) continue
      const loop = la ? c.len : c.loop
      const base = loop > 0 ? origin + Math.floor(at / loop) * loop : origin
      const stop = loop > 0 ? Math.min(base + loop, hardEnd) : hardEnd
      for (const n of c.notes) {
        if (n.pitch !== pitch || base + n.start > now + this.pad) continue
        last = Math.max(last, Math.min(base + n.start + n.len, stop))
      }
    }
    return last
  }

  private flushOffs(tr: RTrack) {
    const dsp = tr.inst?.dsp
    if (dsp?.noteOff) for (let i = 0; i < tr.offs.length; i += 2) dsp.noteOff(tr.offs[i])
    tr.offs.length = tr.hands.length = 0
  }

  /**
   * Collect the note-ons of a track that fall inside the current segment.
   * The beat window is widened by half a sample; whether a note belongs to this
   * segment is then decided by its exact (rounded) sample index, so a note is
   * never dropped or played twice.
   */
  /**
   * Gather the notes that start in this segment. Only events whose sample index
   * lies in [iLo, iHi) are taken, so a segment can be split between two sources
   * without a note on the seam playing twice.
   */
  private collect(tr: RTrack, iLo: number, iHi: number) {
    const b0 = this.win[0]
    const b1 = this.win[1]
    if (b1 <= b0 || iHi <= iLo) return
    const w0 = b0 - this.pad
    const w1 = b1 + this.pad
    const anchor = this.anchorBeat
    const spb = this.spb
    const since = this.since
    const minLen = 2 / spb
    const offs = tr.offs
    const la = tr.launch
    const clips = tr.clips
    const count = la ? 1 : clips.length
    for (let ci = 0; ci < count; ci++) {
      const c = la ? tr.slots[la.slot] : clips[ci]
      if (!c || c.kind === 'audio') continue
      const origin = la ? la.start : c.start
      const len = la ? Infinity : c.len
      if (origin >= w1 || origin + len <= w0) continue
      const l0 = w0 - origin > -EPS ? w0 - origin : -EPS
      const l1 = w1 - origin < len + EPS ? w1 - origin : len + EPS
      if (l1 <= l0) continue
      const hardEnd = origin + len
      if (c.kind === 'midi') {
        const notes = c.notes
        const loop = la ? c.len : c.loop
        const cycle = loop > 0 ? loop : Infinity
        const kFirst = loop > 0 ? Math.floor((l0 > 0 ? l0 : 0) / loop) : 0
        for (let k = kFirst; k === kFirst || k * cycle < l1; k++) {
          const base = loop > 0 ? origin + k * loop : origin
          const x0 = loop > 0 ? l0 - k * loop : l0
          const x1 = loop > 0 && l1 - k * loop > loop ? loop : loop > 0 ? l1 - k * loop : l1
          const end = loop > 0 && base + loop < hardEnd ? base + loop : hardEnd
          // first note with start >= x0
          let lo = 0
          let hi = notes.length
          while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (notes[mid].start < x0) lo = mid + 1
            else hi = mid
          }
          for (let i = lo; i < notes.length; i++) {
            const nt = notes[i]
            if (nt.start >= x1) break
            const beat = base + nt.start
            if (beat >= end - EPS) continue
            const idx = Math.round((beat - anchor) * spb)
            if (idx < iLo || idx >= iHi) continue
            this.pushEv(idx - since, 1, nt.pitch, nt.vel)
            let off = beat + nt.len
            if (off > end) off = end
            if (off < beat + minLen) off = beat + minLen
            offs.push(nt.pitch, off)
            if (nt.hand?.length) tr.hands.push({ note: nt.pitch, hand: nt.hand, i: 0, beat, end: off })
          }
          if (loop <= 0) break
        }
        continue
      }
      // pattern region: its chain of patterns repeats
      const pats = tr.patterns
      const chain = c.chain
      const nChain = chain.length || 1
      let cycle = 0
      for (let j = 0; j < nChain; j++) cycle += (pats[chain.length ? chain[j] : 0]?.steps ?? 0) * STEP
      if (cycle <= 0) continue
      const sw = tr.swing
      // a region that was cut in the middle of a pattern begins that far into it
      const ph = la ? 0 : (c.phase ?? 0)
      const p0 = l0 + ph
      const p1 = l1 + ph
      for (let k = Math.floor((p0 > 0 ? p0 : 0) / cycle); k * cycle < p1; k++) {
        let pb = k * cycle
        for (let j = 0; j < nChain; j++) {
          const pat = pats[chain.length ? chain[j] : 0]
          if (!pat) continue
          const plen = pat.steps * STEP
          if (pb < p1 && pb + plen + MAX_SWING > p0) {
            const x0 = p0 - pb
            const x1 = p1 - pb
            let from = Math.floor((x0 - MAX_SWING) / STEP)
            if (from < 0) from = 0
            let to = Math.ceil(x1 / STEP)
            if (to > pat.steps - 1) to = pat.steps - 1
            for (let st = from; st <= to; st++) {
              const t = st * STEP + (st & 1 ? sw * MAX_SWING : 0)
              if (t < x0 || t >= x1) continue
              const beat = origin - ph + pb + t
              if (beat >= hardEnd - EPS) continue
              const idx = Math.round((beat - anchor) * spb)
              if (idx < iLo || idx >= iHi) continue
              const lanes = pat.lanes
              for (let v = 0; v < lanes.length; v++) {
                const vel = lanes[v][st]
                if (vel > 0) {
                  const note = v < DRUM_NOTES.length ? DRUM_NOTES[v] : 36 + v
                  this.pushEv(idx - since, 1, note, vel)
                  offs.push(note, beat + STEP * 0.9)
                }
              }
            }
          }
          pb += plen
        }
      }
    }
  }

  // ------------------------------------------------------------------ audio tracks

  private renderAudio(tr: RTrack, off: number, seg: number, inL: Float32Array | null, inR: Float32Array | null) {
    const b0 = this.win[0]
    if (this.playing) {
      const q = tr.queued
      if (q && Math.round((q.at - this.anchorBeat) * this.spb) < this.since + seg) {
        tr.launch = q.slot >= 0 ? { slot: q.slot, start: Math.max(q.at, b0) } : null
        tr.queued = null
        tr.cut = true
        if (this.rec) this.post({ t: 'launched', id: tr.id, slot: q.slot >= 0 ? q.slot : -1, beat: Math.max(q.at, b0) })
      }
      if (tr.launch) {
        const c = tr.slots[tr.launch.slot]
        if (c && c.kind === 'audio') this.mixClip(tr, c, true, off, seg)
      } else {
        for (const c of tr.clips) if (c.kind === 'audio') this.mixClip(tr, c, false, off, seg)
      }
    }
    this.smooth(tr, off, off + seg)
    if (!inL) return
    // once a recording has begun it runs on without a gap, also when the loop jumps back to before the place it began
    const recNow = this.rec && this.playing && tr.arm && (tr.recL !== null || b0 >= this.recStart - 1e-6)
    if (!tr.monitor && !recNow) return
    const mode = tr.input
    // Safari hands over a microphone as two inputs of which the second is perfectly silent. A real second input always
    // has a little noise, so one that has given nothing at all for a second is not there: the other one is the sound.
    const only = !inR || (this.quietR > this.sr && this.quietL <= this.sr) ? inL : this.quietL > this.sr && this.quietR <= this.sr ? inR : null
    const r = inR ?? inL
    if (recNow && !tr.recL) {
      tr.recL = new Float32Array(REC_CHUNK)
      tr.recR = mode === 3 ? new Float32Array(REC_CHUNK) : null
      tr.recN = 0
      tr.recFirst = true
      tr.recBeat = b0
    }
    for (let i = 0; i < seg; i++) {
      let l: number
      let rr: number
      if (mode === 1) l = rr = inL[off + i]
      else if (mode === 2) l = rr = r[off + i]
      else if (only) l = rr = only[off + i]
      else {
        l = inL[off + i]
        rr = r[off + i]
        // the mono mix is the average of the two inputs: a mono microphone arrives on both, and a plain sum would double it
        if (mode !== 3) l = rr = (l + rr) * 0.5
      }
      if (tr.monitor) {
        tr.L[off + i] += l
        tr.R[off + i] += rr
      }
      if (recNow) {
        tr.recL![tr.recN] = l
        if (tr.recR) tr.recR[tr.recN] = rr
        if (++tr.recN === REC_CHUNK) this.flushRec(tr)
      }
    }
  }

  /** Where a recording was cut off or jumped, its level steps from one sample to the next, which is heard as a click: the step is spread over a few milliseconds. */
  private smooth(tr: RTrack, off: number, end: number) {
    const L = tr.L
    const R = tr.R
    if (tr.cut) {
      tr.cut = false
      tr.stepL = tr.endL - L[off]
      tr.stepR = tr.endR - R[off]
    }
    let l = tr.stepL
    let r = tr.stepR
    if (l !== 0 || r !== 0) {
      const dec = this.stepDec
      for (let i = off; i < end; i++) {
        L[i] += l
        R[i] += r
        l *= dec
        r *= dec
      }
      if (l < 1e-5 && l > -1e-5 && r < 1e-5 && r > -1e-5) l = r = 0
      tr.stepL = l
      tr.stepR = r
    }
    tr.endL = L[end - 1]
    tr.endR = R[end - 1]
  }

  private flushRec(tr: RTrack) {
    if (!tr.recL || tr.recN === 0) return
    const ch = tr.recR ? [tr.recL, tr.recR] : [tr.recL]
    this.post({ t: 'recAudio', id: tr.id, ch, n: tr.recN, beat: tr.recBeat, first: tr.recFirst }, ch.map((c) => c.buffer))
    tr.recFirst = false
    tr.recL = new Float32Array(REC_CHUNK)
    tr.recR = tr.recR ? new Float32Array(REC_CHUNK) : null
    tr.recN = 0
  }

  private endRec(tr: RTrack) {
    if (!tr.recL) return
    this.flushRec(tr)
    tr.recL = tr.recR = null
    this.post({ t: 'recEnd', id: tr.id })
  }

  private mixClip(tr: RTrack, c: AudioClip, looped: boolean, off: number, seg: number) {
    const a = this.pool.get(c.audioId)
    if (!a) return
    const origin = looped && tr.launch ? tr.launch.start : c.start
    const sr = this.sr
    const startIdx = Math.round((origin - this.anchorBeat) * this.spb)
    const lenS = Math.max(1, Math.round(c.len * sr))
    const offS = Math.round(c.offset * sr)
    const loopS = looped ? lenS : Math.round(c.loop * sr)
    let t = this.since - startIdx
    let i = off
    const end = off + seg
    if (t < 0) {
      i -= t
      t = 0
    }
    if (i >= end || (!looped && t >= lenS)) return
    const c0 = a.ch[0]
    const c1 = a.ch[1] ?? c0
    const g = c.gain
    const fi = c.fadeIn * sr
    const fo = c.fadeOut * sr
    const ph = loopS > 0 && !looped ? Math.round(loopPhase(c) * sr) % loopS : 0
    // each time round after the first, the step from the end of the repeat back to its beginning is smoothed over 5 ms
    const seam = loopS > 0 ? Math.min(loopS, Math.round(0.005 * sr)) : 0
    const last = offS + loopS - 1
    const s0 = seam ? (last < c0.length ? c0[last] : 0) - (offS < c0.length ? c0[offS] : 0) : 0
    const s1 = seam ? (last < c1.length ? c1[last] : 0) - (offS < c1.length ? c1[offS] : 0) : 0
    for (; i < end; i++, t++) {
      if (!looped && t >= lenS) break
      const q = loopS > 0 ? (t + ph) % loopS : t
      const p = offS + q
      if (p >= c0.length) {
        if (loopS > 0) continue
        break
      }
      let e = g
      if (!looped) {
        // a quarter of a sine: two regions fading across one another keep their combined loudness
        if (t < fi) e *= Math.sin((t / fi) * HALF_PI)
        const rem = lenS - t
        if (rem < fo) e *= Math.sin((rem / fo) * HALF_PI)
      }
      let a0 = c0[p]
      let a1 = c1[p]
      if (q < seam && t + ph >= loopS) {
        const w = 1 - q / seam
        a0 += s0 * w * w
        a1 += s1 * w * w
      }
      tr.L[i] += a0 * e
      tr.R[i] += a1 * e
    }
  }

  // ------------------------------------------------------------------ metronome

  private click(off: number, seg: number, scan: boolean) {
    const unit = 4 / this.sigDen
    const b0 = this.win[0]
    const b1 = scan ? this.win[1] : b0 - 1
    let trig = -1
    let accent = false
    for (let k = Math.ceil((b0 - this.pad) / unit); k * unit < b1 + this.pad; k++) {
      const idx = Math.round((k * unit - this.anchorBeat) * this.spb)
      if (idx >= this.since && idx < this.since + seg) {
        trig = idx - this.since
        accent = ((k % this.sigNum) + this.sigNum) % this.sigNum === 0
      }
    }
    const mL = this.mL
    const mR = this.mR
    const ck = this.ck
    if (trig < 0 && ck[1] <= 0.0005) return
    let ph = ck[0]
    let amp = ck[1]
    let inc = ck[2]
    const dec = this.clickDec
    for (let i = 0; i < seg; i++) {
      if (i === trig) {
        amp = accent ? 0.5 : 0.32
        inc = (accent ? 1760 : 1175) / this.sr
        ph = 0
      }
      if (amp > 0.0005) {
        const s = Math.sin(TAU * ph) * amp
        ph += inc
        amp *= dec
        mL[off + i] += s
        mR[off + i] += s
      }
    }
    ck[0] = ph
    ck[1] = amp
    ck[2] = inc
  }
}

const HALF_PI = Math.PI / 2
/** Is there anything at all in this stretch of an input? */
function heard(b: Float32Array | null, n: number): boolean {
  if (b) for (let i = 0; i < n; i++) if (b[i] !== 0) return true
  return false
}
/** The track a loop from the library is heard on before it is used (the host makes it; it is not in the song). */
export const AUDITION_ID = '__audition'

/**
 * The volume the regions of an instrument track give it at a beat: the
 * region's own volume, shaped by its fades. Past the end of a region its last
 * volume is held for a while (so a faded-out part does not come back while its
 * notes ring off) and then lets go, so the track is itself again for whatever
 * is played next.
 */
export function regionGain(clips: Clip[], beat: number, bpm: number): number {
  let inside = -1
  let lastEnd = -Infinity
  let held = 1
  for (const c of clips) {
    if (c.kind === 'audio') continue
    const g = c.gain ?? 1
    const fi = c.fadeIn ?? 0
    const fo = c.fadeOut ?? 0
    const x = beat - c.start
    if (x >= 0 && x < c.len) {
      let e = g
      if (x < fi) e *= Math.sin((x / fi) * HALF_PI)
      if (c.len - x < fo) e *= Math.sin(((c.len - x) / fo) * HALF_PI)
      // two regions at once on one track share its one volume: the louder wins
      if (e > inside) inside = e
    } else if (x >= c.len && c.start + c.len > lastEnd) {
      lastEnd = c.start + c.len
      held = fo > 0 ? 0 : g
    }
  }
  if (inside >= 0) return inside
  if (lastEnd === -Infinity) return 1
  // hold for two beats or a second and a half, whichever is longer, then ease back over a beat
  const hold = Math.max(2, (1.5 * bpm) / 60)
  const since = beat - lastEnd
  if (since <= hold) return held
  if (since >= hold + 1) return 1
  return held + (1 - held) * (since - hold)
}

/** Value of an automation lane at a beat (linear between points, held outside). */
export function autoValue(lane: AutoLane, beat: number): number {
  const pts = lane.points
  if (beat <= pts[0].t) return pts[0].v
  const last = pts[pts.length - 1]
  if (beat >= last.t) return last.v
  let lo = 0
  let hi = pts.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (pts[mid].t <= beat) lo = mid
    else hi = mid
  }
  const a = pts[lo]
  const b = pts[hi]
  return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (beat - a.t)) / (b.t - a.t)
}

/** Build the messages that load a whole project into an engine. */
export function projectMessages(p: {
  bpm: number
  sigNum: number
  sigDen: number
  loop: { on: boolean; start: number; end: number }
  metro: boolean
  master: { vol: number; fx: PluginState[]; limiter: boolean }
  tracks: import('../core/types').Track[]
}): ToEngine[] {
  const out: ToEngine[] = [songMsg(p)]
  for (const t of p.tracks) {
    out.push(trackMsg(t))
    out.push(clipsMsg(t))
  }
  return out
}

type TrackT = import('../core/types').Track

export function songMsg(p: {
  bpm: number
  sigNum: number
  sigDen: number
  loop: { on: boolean; start: number; end: number }
  metro: boolean
  master: { vol: number; fx: PluginState[]; limiter: boolean }
  tracks: TrackT[]
}): SongMsg {
  return {
    t: 'song',
    bpm: p.bpm,
    sigNum: p.sigNum,
    sigDen: p.sigDen,
    loop: p.loop,
    metro: p.metro,
    masterVol: p.master.vol,
    masterFx: p.master.fx,
    limiter: p.master.limiter,
    order: p.tracks.map((t) => t.id),
  }
}

export function trackMsg(t: TrackT): TrackMsg {
  return {
    t: 'track',
    id: t.id,
    kind: t.kind,
    inst: t.inst,
    fx: t.fx,
    vol: t.vol,
    pan: t.pan,
    mute: t.mute,
    solo: t.solo,
    arm: t.arm,
    monitor: t.monitor,
    input: t.input,
    sends: t.sends,
    out: t.out,
    auto: t.auto,
  }
}

const byStart = (a: Note, b: Note) => a.start - b.start
function sortClip<T extends Clip | null>(c: T): T {
  if (!c || c.kind !== 'midi') return c
  for (let i = 1; i < c.notes.length; i++) if (c.notes[i].start < c.notes[i - 1].start) return { ...c, notes: [...c.notes].sort(byStart) }
  return c
}

/** Clips are sent with notes sorted by start (the engine binary-searches them). */
export function clipsMsg(t: TrackT): ClipsMsg {
  return { t: 'clips', id: t.id, clips: t.clips.map(sortClip), patterns: t.patterns, swing: t.swing, slots: t.slots.map(sortClip) }
}
