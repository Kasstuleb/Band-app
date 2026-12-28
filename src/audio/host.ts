/**
 * Main-thread side of the audio engine: owns the AudioContext and the worklet
 * node, mirrors project changes to the engine, and collects what the engine
 * reports back (position, meters, recorded notes and audio).
 */
import { Capture, writePlayed } from '../core/capture'
import { follows, isStretched, playProject, playTrack, stretchesNeeded } from '../core/follow'
import { landAudio, landPlayed, pickTake, setTake, splitTakes, type Wrap } from '../core/takes'
import { audioClip, instTrack, midiClip, note } from '../core/factory'
import { addHand, cutHand } from '../core/hand'
import { isOnboardMic, isTabletMic, takeGain } from '../core/level'
import { KEY_DEFAULT, loopBeats, loopNotes, type Loop, type LoopNote } from '../core/loops'
import { detectPitch } from '../core/pitch'
import { FUN_BASE, FUN_NAMES } from '../engine/instruments/fun'
import { barBeats, beatsToSec, DRUM_NOTES, floorTo, secToBeats, STEP, stepBeat, uid } from '../core/time'
import type { ID, Note, Project, Track } from '../core/types'
import { encodeWav } from '../core/wav'
import { AUDITION_ID, clipsMsg, songMsg, trackMsg, type FromEngine, type ToEngine } from '../engine/engine'
import type { StretchDone, StretchJob } from '../engine/stretch.worker'
import workletUrl from '../engine/worklet.ts?worker&url'
import { getAudio, putAudio } from '../state/audiostore'
import { onPacks, packsReady } from '../state/packs'
import { PackFeed } from './packs'
import { builtinAudio } from '../core/drumkit'
import { anyClip } from '../core/ops'
import { store } from '../state/store'
import { local } from '../state/claude'
import { ui } from '../state/ui'

/** A key that is down while recording: when it was struck, how hard, and what the hand has done to the note since. */
interface OpenNote {
  beat: number
  vel: number
  hand: number[]
}
const played = (pitch: number, o: OpenNote, len: number): Note => ({ id: uid(), start: o.beat, len, pitch, vel: o.vel, ...(o.hand.length ? { hand: o.hand } : {}) })

/** Notes being recorded on one track: those of the pass that is running, and the passes of the loop before it. */
interface RecNotes {
  passes: { notes: Note[]; from: number; to: number }[]
  open: Map<number, OpenNote>
  notes: Note[]
}
export interface RecAudio {
  chunks: Float32Array[][]
  frames: number
  beat: number
  /** the times the loop came round since it began */
  wraps: Wrap[]
  /** min/max pairs for the live waveform, one pair per PEAK_BUCKET frames */
  peaks: number[]
}
export const PEAK_BUCKET = 512

type AudioSessionNav = Navigator & { audioSession?: { type: string } }

/** The engine track a loop from the library is heard on before it is used. It is not part of the song. */
const AUDITION = AUDITION_ID

/** A sound file was read, but this device could not keep it. */
export class NoRoom extends Error {
  constructor() {
    super('There is no room left on this device to keep that file.')
  }
}

class Host {
  ctx: AudioContext | null = null
  node: AudioWorkletNode | null = null
  beat = 0
  playing = false
  recording = false
  /** [masterL, masterR, track0L, track0R, ...] in project track order */
  peaks: Float32Array = new Float32Array(2)
  /** master limiter gain (1 = no reduction) */
  gr = 1
  /** launcher state per track: slot >= 0 playing, <= -2 queued (slot = -2 - v), -1 stop queued */
  launch: Record<ID, number> = {}
  /** share of real time the audio thread spends rendering (1 = at the limit), smoothed */
  load = 0
  private hot = 0
  private warned = 0
  buffers = new Map<ID, AudioBuffer>()
  recStart = 0
  /** when the playhead was last moved by hand, ms */
  private seekAt = -1e9
  /** where the pass being recorded now began: where recording did, or the loop's start once it has come round */
  passFrom = 0
  /** the times the loop came round since recording began, or since the playhead was moved */
  recWraps: Wrap[] = []
  /** the loop that was on when recording began */
  private recLoop: { start: number; end: number } | null = null
  /** this recording stops by itself where the loop ends */
  private recOnce = false
  recAudio = new Map<ID, RecAudio>()
  /** extra recording latency compensation set by the user, ms */
  latencyMs = Number(local.get('band.latency') ?? 0)
  /** the note about a quiet take being turned up has been shown */
  private toldGain = false
  /** bumps when buffers change (waveforms redraw) */
  bufRev = 0

  private tickAt = 0
  /** audio being read from storage */
  private loading = new Map<ID, Promise<void>>()
  private packs = new PackFeed(() => this.ctx, (m, transfer) => this.post(m, transfer))
  private sent: Project | null = null
  private sentTracks = new Map<ID, Track>()
  private recNotes = new Map<ID, RecNotes>()
  /** launched clips heard while recording, to be written to the timeline */
  private capture = new Capture()
  private stream: MediaStream | null = null
  private src: MediaStreamAudioSourceNode | null = null
  /** one for each of the two inputs */
  private meter: AnalyserNode[] | null = null
  /** which of the two inputs have given any sound at all since the input was opened */
  private inputSeen = [false, false]
  private meterBuf: Float32Array<ArrayBuffer> | null = null
  private tuneBuf: Float32Array<ArrayBuffer> | null = null
  /** notes sounded by a tap, "track:note" -> the timer that ends them */
  private taps = new Map<string, number>()
  private starting: Promise<void> | null = null
  private subscribed = false

  /** Create the audio graph. Must be called from a user gesture. */
  start(): Promise<void> {
    if (this.ctx && this.node) return this.ctx.resume()
    // one that failed is not kept: the next tap tries again
    if (!this.starting)
      this.starting = this.boot().catch((err) => {
        this.starting = null
        throw err
      })
    return this.starting
  }

  private async boot() {
    const nav = navigator as AudioSessionNav
    try {
      if (nav.audioSession) nav.audioSession.type = 'playback'
    } catch {
      /* not supported */
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' })
    void ctx.resume()
    try {
      await ctx.audioWorklet.addModule(workletUrl)
    } catch (err) {
      void ctx.close().catch(() => {})
      throw err
    }
    const node = new AudioWorkletNode(ctx, 'band-engine', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      // the engine gets the channels the input really has. Asking for two would pad a microphone that has one,
      // as the iPad's own has in Safari, with a silent second channel, and mixing the two halved its level
      channelCountMode: 'max',
    })
    node.port.onmessage = (e) => this.onMsg(e.data as FromEngine)
    node.connect(ctx.destination)
    this.ctx = ctx
    this.node = node
    await ctx.resume()
    this.sent = null
    this.sentTracks.clear()
    this.packs.reset()
    this.sync()
    if (!this.subscribed) {
      this.subscribed = true
      onPacks(() => this.packs.want(store.project))
      void packsReady()
      store.subscribe(() => this.sync())
    }
    const wake = () => this.wake()
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) wake()
    })
    // iPad and iPhone put the sound to sleep after a call, Siri or a trip to another app, and only a touch may wake it.
    // There a finger going down does not count as a touch yet, only one coming up does; a mouse button counts at once.
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click']) window.addEventListener(ev, wake, true)
    window.addEventListener('keydown', wake, true)
  }

  /** Start the sound again if the system has put it to sleep. */
  private wake() {
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {})
  }

  post(m: ToEngine, transfer?: Transferable[]) {
    this.node?.port.postMessage(m, transfer ?? [])
  }

  // ------------------------------------------------------------------ project -> engine

  private sync() {
    if (!this.node) return
    const p = store.project
    const prev = this.sent
    if (p === prev) return
    let orderChanged = !prev || prev.tracks.length !== p.tracks.length
    if (prev && !orderChanged && prev.tracks !== p.tracks) for (let i = 0; i < p.tracks.length; i++) if (p.tracks[i].id !== prev.tracks[i].id) orderChanged = true
    if (!prev || orderChanged || prev.bpm !== p.bpm || prev.sigNum !== p.sigNum || prev.sigDen !== p.sigDen || prev.loop !== p.loop || prev.metro !== p.metro || prev.master !== p.master) {
      this.post(songMsg(p))
    }
    const tempoChanged = !!prev && prev.bpm !== p.bpm
    for (const t of p.tracks) {
      const old = this.sentTracks.get(t.id)
      // a new tempo changes what must be played for audio that follows it, though the track itself did not change
      const refit = tempoChanged && follows(t)
      if (old === t && !refit) continue
      if (
        !old || old.inst !== t.inst || old.fx !== t.fx || old.vol !== t.vol || old.pan !== t.pan || old.mute !== t.mute || old.solo !== t.solo ||
        old.arm !== t.arm || old.monitor !== t.monitor || old.input !== t.input || old.sends !== t.sends || old.out !== t.out || old.auto !== t.auto || old.kind !== t.kind
      ) {
        this.post(trackMsg(t))
      }
      if (!old || refit || old.clips !== t.clips || old.patterns !== t.patterns || old.swing !== t.swing || old.slots !== t.slots) this.post(clipsMsg(playTrack(t, p.bpm)))
      this.sentTracks.set(t.id, t)
    }
    if (orderChanged) {
      for (const id of [...this.sentTracks.keys()]) {
        if (!p.tracks.some((t) => t.id === id)) {
          this.post({ t: 'rmTrack', id })
          this.sentTracks.delete(id)
        }
      }
    }
    this.sent = p
    this.ensureAudio(p)
    this.packs.want(p)
  }

  /** Ids of all audio files a project refers to. */
  audioIds(p: Project): Set<ID> {
    const ids = new Set<ID>()
    const scan = (d: unknown) => {
      if (!d || typeof d !== 'object') return
      for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
        if (k === 'audioId' && typeof v === 'string' && v) ids.add(v)
        else if (typeof v === 'object') scan(v)
      }
    }
    for (const t of p.tracks) {
      for (const c of [...t.clips, ...t.slots]) {
        if (!c || c.kind !== 'audio') continue
        ids.add(c.audioId)
        // takes recorded at other times have files of their own
        for (const k of c.takes ?? []) if (k.audioId) ids.add(k.audioId)
      }
      if (t.inst) scan(t.inst.data)
    }
    return ids
  }

  private ensureAudio(p: Project) {
    for (const id of this.audioIds(p)) if (!this.buffers.has(id) && !this.loading.has(id)) void this.loadAudio(id)
    this.fitSoon()
  }

  // ------------------------------------------------------------------ audio that follows the tempo

  /** The song as the engine plays it: regions that follow the tempo point at their stretched copies. */
  playProject(): Project {
    return playProject(store.project)
  }

  private fitTimer = 0
  private fitting = new Map<ID, { resolve: () => void }[]>()
  private fitWorker: Worker | null = null

  /** Make the stretched copies the song needs, a moment after the last change (the tempo may still be moving). */
  private fitSoon() {
    if (stretchesNeeded(store.project).size === 0 && ![...this.buffers.keys()].some(isStretched)) return
    window.clearTimeout(this.fitTimer)
    this.fitTimer = window.setTimeout(() => this.fit(), 220)
  }

  private fit() {
    const need = stretchesNeeded(store.project)
    // copies for tempos the song has left are dropped
    for (const id of [...this.buffers.keys()]) {
      if (isStretched(id) && !need.has(id)) {
        this.buffers.delete(id)
        this.post({ t: 'rmAudio', id })
      }
    }
    for (const [id, from] of need) {
      if (this.buffers.has(id) || this.fitting.has(id)) continue
      const src = this.buffers.get(from.audioId)
      if (!src) continue // asked for again when the audio has loaded
      this.fitting.set(id, [])
      const ch: Float32Array[] = []
      for (let c = 0; c < Math.min(2, src.numberOfChannels); c++) ch.push(src.getChannelData(c).slice())
      if (!this.fitWorker) {
        this.fitWorker = new Worker(new URL('../engine/stretch.worker.ts', import.meta.url), { type: 'module' })
        this.fitWorker.onmessage = (e: MessageEvent<StretchDone>) => this.fitted(e.data)
        this.fitWorker.onerror = (e) => {
          console.warn('Time-stretch failed', e.message)
          for (const [k, waiters] of this.fitting) {
            this.fitting.delete(k)
            waiters.forEach((w) => w.resolve())
          }
        }
      }
      if (src.duration > 30) ui.toast(from.semis ? 'Moving the recording to its new pitch…' : 'Fitting audio to the tempo…', 2000)
      this.fitWorker.postMessage({ id, ch, speed: from.ratio, semis: from.semis, sr: src.sampleRate } satisfies StretchJob, ch.map((c) => c.buffer))
    }
    ui.set({ fitting: this.fitting.size })
  }

  private fitted(m: StretchDone) {
    const waiters = this.fitting.get(m.id) ?? []
    this.fitting.delete(m.id)
    if ('ch' in m && this.ctx) {
      const from = m.id.slice(0, m.id.indexOf('~'))
      const sr = this.buffers.get(from)?.sampleRate ?? this.ctx.sampleRate
      // only keep it if the song still wants this tempo
      if (stretchesNeeded(store.project).has(m.id) && m.ch[0].length > 0) {
        const buf = this.ctx.createBuffer(m.ch.length, m.ch[0].length, sr)
        for (let c = 0; c < m.ch.length; c++) buf.copyToChannel(m.ch[c] as Float32Array<ArrayBuffer>, c)
        this.addBuffer(m.id, buf)
      }
    } else if ('error' in m) console.warn('Time-stretch failed', m.error)
    waiters.forEach((w) => w.resolve())
    ui.set({ fitting: this.fitting.size })
  }

  /** Resolves when every stretched copy the song needs at its tempo exists (used before an export). */
  async fitsReady(): Promise<void> {
    window.clearTimeout(this.fitTimer)
    for (let round = 0; round < 50; round++) {
      this.fit()
      const need = stretchesNeeded(store.project)
      const missing = [...need.keys()].filter((id) => !this.buffers.has(id))
      if (!missing.length) return
      const waits = missing.map((id) => {
        const q = this.fitting.get(id)
        // not started: its audio has not loaded yet
        return q ? new Promise<void>((resolve) => q.push({ resolve })) : new Promise<void>((resolve) => window.setTimeout(resolve, 200))
      })
      await Promise.all(waits)
    }
  }

  /** Resolves when everything that is being read from storage has been read. */
  async audioReady(): Promise<void> {
    while (this.loading.size) await Promise.all(this.loading.values())
  }

  private loadAudio(id: ID, sound?: Blob): Promise<void> {
    const job = this.readAudio(id, sound).finally(() => this.loading.delete(id))
    this.loading.set(id, job)
    return job
  }

  private async readAudio(id: ID, sound?: Blob) {
    if (!this.ctx) return
    try {
      let blob = sound ?? (await getAudio(id))
      if (!blob) {
        // a sound that ships with the app (a recorded drum kit) is fetched once and then kept like any other audio
        const url = builtinAudio(id)
        const res = url ? await fetch(url) : null
        if (!res || !res.ok) return
        blob = await res.blob()
        void putAudio(id, blob).catch(() => {})
      }
      const buf = await this.ctx.decodeAudioData(await blob.arrayBuffer())
      this.addBuffer(id, buf)
    } catch (err) {
      console.warn('Could not load audio', id, err)
    }
  }

  addBuffer(id: ID, buf: AudioBuffer) {
    this.buffers.set(id, buf)
    const ch: Float32Array[] = []
    for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) ch.push(buf.getChannelData(c).slice())
    this.post({ t: 'audio', id, ch, sr: buf.sampleRate }, ch.map((c) => c.buffer))
    this.bufRev++
    this.changed()
    if (!isStretched(id)) this.fitSoon()
  }

  /** Decode and store a user file; returns the new audio id. */
  async importAudio(file: Blob): Promise<{ id: ID; buf: AudioBuffer }> {
    await this.start()
    const data = await file.arrayBuffer()
    const buf = await this.ctx!.decodeAudioData(data.slice(0))
    const id = uid()
    try {
      await putAudio(id, file)
    } catch (err) {
      console.warn(err)
      throw new NoRoom()
    }
    this.addBuffer(id, buf)
    return { id, buf }
  }

  private listeners = new Set<() => void>()
  /** Subscribe to buffer / recording changes (waveform redraw). */
  onChange(l: () => void) {
    this.listeners.add(l)
    return () => {
      this.listeners.delete(l)
    }
  }
  private changed() {
    for (const l of this.listeners) l()
  }

  // ------------------------------------------------------------------ transport

  /** Interpolated playhead position in beats. */
  now(): number {
    if (!this.playing) return this.beat
    const p = store.project
    let b = this.beat + (((performance.now() - this.tickAt) / 1000) * p.bpm) / 60
    if (p.loop.on && this.beat < p.loop.end && b >= p.loop.end) b = p.loop.start + (b - p.loop.end)
    return b
  }

  play() {
    if (!this.node) return
    this.stopPreview()
    if (this.au && !this.au.inSong) this.loopInSong()
    this.post({ t: 'play', beat: this.beat })
    this.playing = true
    this.tickAt = performance.now()
    ui.set({ playing: true })
    this.jam?.transport('play', this.beat, 0)
  }

  // ------------------------------------------------------------------ playing together on two devices

  /** Set while a song is shared: told of every Play, Stop, jump and note on this device, to pass them on. */
  jam: { transport(kind: 'play' | 'stop' | 'seek', beat: number, wait: number): void; note(track: ID, note: number, vel: number, on: boolean): void } | null = null

  /** Do what the other device did, without telling it back. */
  private fromJam(fn: () => void) {
    const j = this.jam
    this.jam = null
    try {
      fn()
    } finally {
      this.jam = j
    }
  }
  /** The other device pressed Play, and is at this beat by now. */
  jamPlay(beat: number) {
    if (!this.node || this.recording) return
    this.fromJam(() => {
      if (this.playing) this.seek(beat)
      else {
        this.beat = Math.max(0, beat)
        this.play()
      }
    })
  }
  jamStop(beat: number) {
    this.fromJam(() => {
      if (this.playing) this.stop()
      this.seek(beat)
    })
  }
  jamSeek(beat: number) {
    this.fromJam(() => this.seek(beat))
  }
  /** A note played on the other device: heard here, never recorded here. */
  jamNote(track: ID, note: number, vel: number, on: boolean) {
    if (!store.track(track)) return
    if (on) this.guests.set(track + ':' + note, [track, note])
    else this.guests.delete(track + ':' + note)
    this.post(on ? { t: 'noteOn', id: track, note, vel, guest: true } : { t: 'noteOff', id: track, note, guest: true })
  }
  /** notes other devices are holding here, by "track:note" */
  private guests = new Map<string, [ID, number]>()
  /** A device has left: a note it was holding will never be let go by it, so all of them end. */
  jamHush() {
    for (const [track, note] of [...this.guests.values()]) this.jamNote(track, note, 0, false)
    this.guests.clear()
  }
  /** Audio that was missing has arrived (from the other device): take it in. */
  gotAudio(id: ID, sound?: Blob) {
    if (!this.buffers.has(id) && !this.loading.has(id)) void this.loadAudio(id, sound)
  }

  stop() {
    if (!this.node) return
    this.stopLoop()
    if (this.playing) {
      this.post({ t: 'stop' })
      this.beat = this.now()
      this.playing = false
      // stopped during the count-in, which runs up to the place recording begins: go back to that place
      if (this.recording && this.beat < this.recStart) this.seek(this.recStart)
      ui.set({ playing: false })
      this.jam?.transport('stop', this.beat, 0)
    } else {
      const lp = store.project.loop
      this.seek(lp.on && this.beat > lp.start ? lp.start : 0)
      this.panic()
    }
  }

  toggle() {
    // Space stops whatever is sounding: a pattern looping by itself, or the song
    if (this.pv) this.stopPreview()
    else if (this.au && !this.playing) this.stopLoop()
    else if (this.playing) this.stop()
    else this.play()
  }

  // ------------------------------------------------------------------ one drum pattern, looping by itself

  private pv: { trackId: ID; pattern: number; step: number; cycleAt: number; log: number[]; order: string | null; bar: number } | null = null
  private pvTimer = 0

  /**
   * Loop one drum pattern by itself, without the song: for building a beat by
   * ear. The hits are given to the engine a little ahead with their exact
   * moment on the audio clock, so the groove is as tight as on the timeline,
   * and each pass reads the pattern afresh, so edits are heard at once.
   *
   * Given a beat region (`order`), it goes through that region's patterns in
   * their order instead, bar after bar: the way to hear a drummer's variation
   * and fill without leaving the editor.
   */
  startPreview(trackId: ID, pattern: number, order: string | null = null) {
    if (!this.node || !this.ctx) return
    if (this.playing) this.stop()
    this.stopPreview()
    this.stopLoop()
    this.pv = { trackId, pattern, step: 0, cycleAt: this.ctx.currentTime + 0.06, log: [], order, bar: 0 }
    if (order) this.pv.pattern = this.orderAt(order, 0) ?? pattern
    this.pvTimer = window.setInterval(() => this.pvTick(), 25)
    this.pvTick()
    ui.set({ preview: trackId })
  }

  /** The pattern a beat region plays in its bar number `bar`, going round. */
  private orderAt(key: string, bar: number): number | null {
    const c = anyClip(store.project, key)?.clip
    if (!c || c.kind !== 'pattern') return null
    const chain = c.chain.length ? c.chain : [0]
    return chain[bar % chain.length]
  }

  /** A looping pattern is going through a region's order, not round one pattern. */
  previewOrder(): boolean {
    return !!this.pv?.order
  }

  stopPreview() {
    const pv = this.pv
    if (!pv) return
    window.clearInterval(this.pvTimer)
    this.pv = null
    this.post({ t: 'unschedule', id: pv.trackId })
    ui.set({ preview: null })
  }

  private pvTick() {
    const pv = this.pv
    const ctx = this.ctx
    if (!pv || !ctx) return
    const t = store.track(pv.trackId)
    let pat = t?.patterns[pv.pattern]
    if (!t || !pat || this.playing) return this.stopPreview()
    const spb = 60 / store.project.bpm
    // after a pause (a hidden tab) start again from now instead of catching up in a burst
    if (pv.cycleAt + pat.steps * STEP * spb < ctx.currentTime - 0.3) {
      pv.cycleAt = ctx.currentTime + 0.06
      pv.step = 0
    }
    const horizon = ctx.currentTime + 0.16
    for (let guard = 0; guard < 64; guard++) {
      if (pv.step >= pat.steps) {
        pv.step = 0
        pv.cycleAt += pat.steps * STEP * spb
        if (pv.order) {
          // on to the next bar of the region's order
          pv.bar++
          const next = this.orderAt(pv.order, pv.bar)
          if (next !== null && t.patterns[next]) {
            pv.pattern = next
            pat = t.patterns[next]
          }
        }
      }
      const when = pv.cycleAt + stepBeat(pv.step, t.swing) * spb
      if (when >= horizon) break
      for (let v = 0; v < pat.lanes.length; v++) {
        const vel = pat.lanes[v]?.[pv.step] ?? 0
        if (vel > 0 && DRUM_NOTES[v] !== undefined) {
          this.post({ t: 'noteAt', id: t.id, note: DRUM_NOTES[v], vel, frame: 0, time: when })
          this.post({ t: 'noteAt', id: t.id, note: DRUM_NOTES[v], vel: 0, frame: 0, time: when + 0.1 })
        }
      }
      pv.log.push(when, pv.step)
      if (pv.log.length > 64) pv.log.splice(0, 2)
      pv.step++
    }
  }

  // ------------------------------------------------------------------ a loop from the library, heard before it is used

  private au: { loop: string; notes: LoopNote[]; len: number; i: number; cycleAt: number; inSong: boolean } | null = null
  private auTimer = 0

  /**
   * Play a loop from the library on its own sound, round and round, at the
   * song's tempo and in its key. With the song running it plays along with the
   * song, bar for bar; with the song stopped it plays by itself.
   */
  startLoop(l: Loop) {
    if (!this.node || !this.ctx) return
    this.stopPreview()
    this.stopLoop()
    const p = store.project
    const t = instTrack(l.inst, l.preset, 'Loop', 0)
    t.id = AUDITION
    this.post(trackMsg(t))
    this.packs.want(p, t.inst)
    const notes = loopNotes(l, p.key ?? KEY_DEFAULT)
    const len = loopBeats(l)
    this.au = { loop: l.id, notes, len, i: 0, cycleAt: this.ctx.currentTime + 0.08, inSong: this.playing }
    if (this.playing) this.loopInSong()
    else {
      this.auTimer = window.setInterval(() => this.auTick(), 25)
      this.auTick()
    }
    ui.set({ audition: l.id })
  }

  /** Hand the loop to the engine as a region that repeats from the start of the song, so it stays in step with it. */
  private loopInSong() {
    const au = this.au
    if (!au) return
    window.clearInterval(this.auTimer)
    this.post({ t: 'unschedule', id: AUDITION, off: true })
    au.inSong = true
    const clip = midiClip(0, 1e7, au.notes.map((n) => note(n.start, n.len, n.pitch, n.vel)))
    clip.loop = au.len
    this.post({ t: 'clips', id: AUDITION, clips: [clip], patterns: [], swing: 0, slots: [] })
  }

  stopLoop() {
    if (!this.au) return
    window.clearInterval(this.auTimer)
    this.au = null
    this.post({ t: 'clips', id: AUDITION, clips: [], patterns: [], swing: 0, slots: [] })
    this.post({ t: 'unschedule', id: AUDITION, off: true })
    ui.set({ audition: null })
  }

  /** The id of the loop being heard, or null. */
  auditioning(): string | null {
    return this.au?.loop ?? null
  }

  private auTick() {
    const au = this.au
    const ctx = this.ctx
    if (!au || !ctx || au.inSong) return
    const spb = 60 / store.project.bpm
    if (au.cycleAt + au.len * spb < ctx.currentTime - 0.3) {
      au.cycleAt = ctx.currentTime + 0.06
      au.i = 0
    }
    const horizon = ctx.currentTime + 0.16
    for (let guard = 0; guard < 256; guard++) {
      if (au.i >= au.notes.length) {
        // nothing more this time round: wait for the next pass to come into reach
        if (au.cycleAt + au.len * spb >= horizon) break
        au.i = 0
        au.cycleAt += au.len * spb
        if (!au.notes.length) break
      }
      const n = au.notes[au.i]
      const when = au.cycleAt + n.start * spb
      if (when >= horizon) break
      this.post({ t: 'noteAt', id: AUDITION, note: n.pitch, vel: n.vel, frame: 0, time: when })
      this.post({ t: 'noteAt', id: AUDITION, note: n.pitch, vel: 0, frame: 0, time: when + Math.max(0.03, n.len * spb - 0.005) })
      au.i++
    }
  }

  /** The step of a looping pattern that is sounding right now, or -1. */
  previewStep(trackId: ID, pattern: number): number {
    const pv = this.pv
    if (!pv || !this.ctx || pv.trackId !== trackId || pv.pattern !== pattern) return -1
    const now = this.ctx.currentTime - (this.ctx.outputLatency || 0)
    let step = -1
    for (let i = 0; i < pv.log.length; i += 2) if (pv.log[i] <= now) step = pv.log[i + 1]
    return step
  }
  /** Which pattern of a track is looping by itself, or -1. */
  previewing(trackId: ID): number {
    return this.pv && this.pv.trackId === trackId ? this.pv.pattern : -1
  }

  /**
   * Clip launcher: start the clips in the given slots together. Each starts on
   * the next bar, or at once if the song is stopped. Slot -1 stops a track's clip.
   */
  launchSlots(list: { id: ID; slot: number }[]) {
    if (!this.node || !list.length) return
    this.stopPreview()
    const now = !this.playing
    const go = now ? list.filter((l) => l.slot >= 0) : list
    if (!go.length) return
    for (const l of go) this.post({ t: 'launch', id: l.id, slot: l.slot, now })
    if (now) {
      this.playing = true
      this.tickAt = performance.now()
      ui.set({ playing: true })
    }
  }

  seek(beat: number) {
    if (this.recording && this.playing) {
      // what was played up to here is one recording; another begins where the song goes on
      const from = this.now()
      const to = Math.max(0, beat)
      this.endPass(from, to)
      this.capture.wrapped(from, to)
      this.recWraps = []
      this.recStart = to
    }
    this.beat = Math.max(0, beat)
    this.tickAt = performance.now()
    this.seekAt = this.tickAt
    this.post({ t: 'seek', beat: this.beat })
    this.changed()
    this.jam?.transport('seek', this.beat, 0)
  }

  async record() {
    if (!this.node) return
    this.stopPreview()
    if (!this.recording) this.stopLoop()
    if (this.recording) {
      this.stop()
      return
    }
    let p = store.project
    // In the Clips view recording is for catching what is launched: it never asks for a microphone,
    // and when clips are already going it starts from here without stopping them.
    const jam = ui.state.view === 'launcher'
    const loopNow = (beat: number) => (p.loop.on && p.loop.end > p.loop.start + 0.01 && beat < p.loop.end ? { start: p.loop.start, end: p.loop.end } : null)
    if (jam && this.playing) {
      this.recNotes.clear()
      this.recAudio.clear()
      this.capture.clear()
      this.recStart = this.passFrom = this.now()
      this.recWraps = []
      this.recLoop = loopNow(this.recStart)
      this.recOnce = false
      this.post({ t: 'recOn' })
      this.recording = true
      ui.set({ recording: true })
      return
    }
    if (!jam && !p.tracks.some((t) => t.arm)) {
      const sel = store.track(ui.state.selTrack) ?? p.tracks.find((t) => t.kind !== 'bus')
      if (!sel || sel.kind === 'bus') {
        ui.toast('Add a track to record on first')
        return
      }
      store.update((d) => {
        const t = d.tracks.find((x) => x.id === sel.id)
        if (t) t.arm = true
      }, { undo: false })
      p = store.project
    }
    if (!jam) {
      // with two players, or a keyboard pinned to its own track, everyone who is playing gets recorded
      const also = [ui.state.duo ? this.playTarget() : null, ui.state.duo ? this.duoTarget() : null, store.track(ui.state.midiTrack)?.kind === 'inst' ? ui.state.midiTrack : null]
      const need = also.filter((id): id is ID => !!id && !store.track(id)?.arm)
      if (need.length) {
        store.update((d) => {
          for (const t of d.tracks) if (need.includes(t.id)) t.arm = true
        }, { undo: false })
        p = store.project
      }
    }
    if (!jam && p.tracks.some((t) => t.kind === 'audio' && t.arm)) {
      const ok = await this.enableInput()
      if (!ok) return
    }
    if (this.playing) this.post({ t: 'stop' })
    this.recNotes.clear()
    this.recAudio.clear()
    this.capture.clear()
    this.recStart = this.passFrom = this.beat
    this.recWraps = []
    this.recLoop = loopNow(this.beat)
    this.recOnce = !!this.recLoop && ui.state.recLoop === 'once'
    this.post({ t: 'play', beat: this.beat, rec: true, countIn: p.countIn ? barBeats(p) : 0, once: this.recOnce })
    this.playing = true
    this.recording = true
    this.tickAt = performance.now()
    // someone playing along on another device starts when the count-in is over
    this.jam?.transport('play', this.recStart, p.countIn ? (barBeats(p) * 60) / p.bpm : 0)
    if (p.countIn) this.beat -= barBeats(p)
    ui.set({ playing: true, recording: true })
  }

  // ------------------------------------------------------------------ live notes

  /** The track a keyboard plays: the selected instrument, or failing that the first instrument in the song, so that a key always sounds. */
  playTarget(): ID | null {
    const sel = store.track(ui.state.selTrack)
    if (sel && sel.kind === 'inst') return sel.id
    return store.project.tracks.find((t) => t.kind === 'inst')?.id ?? null
  }

  /** The track a MIDI keyboard plays: the one it was pinned to, or else whatever the computer keyboard would play. */
  midiTarget(): ID | null {
    const pin = store.track(ui.state.midiTrack)
    if (pin && pin.kind === 'inst') return pin.id
    return this.playTarget()
  }

  /** The second player's track in two-player mode: the one chosen, or else the next instrument after the first player's. */
  duoTarget(): ID | null {
    const first = this.playTarget()
    const pick = store.track(ui.state.duoTrack)
    if (pick && pick.kind === 'inst' && pick.id !== first) return pick.id
    const insts = store.project.tracks.filter((t) => t.kind === 'inst')
    const i = insts.findIndex((t) => t.id === first)
    return insts.length > 1 ? insts[(i + 1) % insts.length].id : null
  }

  /** Told of every note played here as it starts and ends, on whatever it is played (screen, MIDI, typing keyboard). */
  onNote = new Set<(track: ID, note: number, on: boolean) => void>()

  noteOn(trackId: ID | null, note: number, vel: number) {
    if (!trackId || note < 0 || note > 127) return
    // a MIDI keyboard never touches the screen, so its notes have to wake the sound themselves
    this.wake()
    this.post({ t: 'noteOn', id: trackId, note, vel })
    this.jam?.note(trackId, note, vel, true)
    for (const fn of this.onNote) fn(trackId, note, true)
  }

  /** End a note on the track it was started on, whatever has been selected or played since. */
  noteOff(trackId: ID | null, note: number) {
    if (!trackId || note < 0 || note > 127) return
    this.post({ t: 'noteOff', id: trackId, note })
    this.jam?.note(trackId, note, 0, false)
    for (const fn of this.onNote) fn(trackId, note, false)
  }

  /** Sound a note briefly: a tap on something that stands for a note. It ends by itself, also when what was tapped is gone. */
  tapNote(trackId: ID, note: number, vel: number, ms = 160) {
    const key = trackId + ':' + note
    window.clearTimeout(this.taps.get(key))
    this.noteOn(trackId, note, vel)
    this.taps.set(
      key,
      window.setTimeout(() => {
        this.taps.delete(key)
        this.noteOff(trackId, note)
      }, ms),
    )
  }

  /** Bend a note that is held on a track (semitones) and say how hard it is pressed (0..1; 1 = as played). Heard here only. */
  touch(trackId: ID, note: number, bend: number, press = 1) {
    this.post({ t: 'touch', id: trackId, note, bend, press })
  }

  /** Called when everything is silenced (Stop while stopped): others that hold notes let go too. */
  onPanic: (() => void)[] = []

  /** Silence every instrument now and let go of every held note and pedal. */
  panic() {
    this.post({ t: 'panic' })
    for (const fn of this.onPanic) fn()
  }

  /** Play a short audition phrase on a track (used by the preset browser). */
  audition(trackId: ID, kind: 'drums' | 'bass' | 'chord' | 'note' | 'fun') {
    if (!this.node) return
    const hit = (n: number, at: number, len: number, vel = 100) => {
      window.setTimeout(() => this.post({ t: 'noteOn', id: trackId, note: n, vel }), at)
      window.setTimeout(() => this.post({ t: 'noteOff', id: trackId, note: n }), at + len)
    }
    if (kind === 'drums') {
      hit(36, 0, 80)
      hit(42, 160, 60, 80)
      hit(38, 320, 80)
      hit(42, 480, 60, 80)
      hit(36, 560, 80, 90)
      hit(46, 640, 200, 84)
      // and the drums a beat like that leaves out: they are what tells one kit from the next
      hit(50, 960, 80, 96)
      hit(47, 1080, 80, 96)
      hit(45, 1200, 80, 100)
      hit(39, 1360, 80, 92)
      hit(56, 1520, 80, 80)
    } else if (kind === 'fun') {
      // a party horn, a dog and a boing
      const pad = (name: string) => FUN_BASE + FUN_NAMES.indexOf(name)
      hit(pad('Party horn'), 0, 200)
      hit(pad('Dog'), 750, 200)
      hit(pad('Boing'), 1400, 200)
    } else if (kind === 'bass') {
      hit(36, 0, 260)
      hit(48, 300, 160, 90)
      hit(43, 500, 300, 96)
    } else if (kind === 'chord') {
      hit(57, 0, 900, 86)
      hit(60, 0, 900, 86)
      hit(64, 0, 900, 86)
    } else {
      hit(60, 0, 240)
      hit(67, 260, 240, 96)
      hit(72, 520, 380, 104)
    }
  }

  // ------------------------------------------------------------------ microphone / interface input

  async enableInput(deviceId?: string): Promise<boolean> {
    await this.start()
    // an interface that was unplugged, or a microphone the system took away, leaves an input that only gives silence
    const gone = this.stream?.getAudioTracks()[0]?.readyState === 'ended'
    if (this.src && !gone && !deviceId) return true
    if (!navigator.mediaDevices?.getUserMedia) {
      ui.toast('This browser cannot record audio')
      return false
    }
    try {
      const nav = navigator as AudioSessionNav
      try {
        if (nav.audioSession) nav.audioSession.type = 'play-and-record'
      } catch {
        /* not supported */
      }
      const id = deviceId ?? local.get('band.input') ?? undefined
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, ...(id ? { deviceId: { ideal: id } } : {}) },
      })
      this.src?.disconnect()
      this.stream?.getTracks().forEach((t) => t.stop())
      this.stream = stream
      this.src = this.ctx!.createMediaStreamSource(stream)
      this.src.connect(this.node!)
      // a tap for the level light: it goes nowhere, so it is never heard
      const split = this.ctx!.createChannelSplitter(2)
      this.src.connect(split)
      this.meter = [0, 1].map((c) => {
        const m = this.ctx!.createAnalyser()
        // long enough for the tuner to see several cycles of a bass's lowest string
        m.fftSize = 8192
        split.connect(m, c)
        return m
      })
      this.inputSeen = [false, false]
      this.meterBuf = new Float32Array(1024)
      this.tuneBuf = new Float32Array(8192)
      if (deviceId) local.set('band.input', deviceId)
      ui.set({ inputOn: true })
      return true
    } catch (err) {
      console.warn(err)
      const why = (err as { name?: string } | null)?.name
      ui.toast(
        why === 'NotAllowedError' || why === 'SecurityError'
          ? 'Microphone access was not allowed. It can be allowed in the settings of the browser or the device.'
          : why === 'NotFoundError'
            ? 'No microphone or audio interface was found. Plug one in and try again.'
            : 'The microphone could not be opened. It may be in use by another app.',
        5000,
      )
      return false
    }
  }

  /**
   * Close the iPad's or iPhone's own microphone once a recording is done: while it is open the system plays
   * everything more quietly, so the take would sound weak when it is listened to. Recording opens it again.
   */
  private restInput() {
    if (!this.stream || !isTabletMic(this.inputName())) return
    if (this.recording || this.recAudio.size || store.project.tracks.some((t) => t.monitor)) return
    this.src?.disconnect()
    this.stream.getTracks().forEach((t) => t.stop())
    this.src = this.stream = this.meter = null
    const nav = navigator as AudioSessionNav
    try {
      if (nav.audioSession) nav.audioSession.type = 'playback'
    } catch {
      /* not supported */
    }
    void this.ctx?.resume()
    ui.set({ inputOn: false })
  }

  /** How loud the input is right now (peak, 0 to 1), whether or not anything is recording or monitoring. */
  inputLevel(): number {
    const m = this.meter
    const buf = this.meterBuf
    if (!m || !buf) return 0
    let pk = 0
    m.forEach((side, c) => {
      side.getFloatTimeDomainData(buf)
      for (let i = 0; i < buf.length; i++) {
        const a = buf[i] < 0 ? -buf[i] : buf[i]
        if (a > 0) this.inputSeen[c] = true
        if (a > pk) pk = a
      }
    })
    return pk
  }

  /**
   * Sound arrives at the first input and none at all at the second: a microphone, or a browser that passes on only one
   * input of an interface (Safari does). Known once the level has been looked at for a moment.
   */
  oneInput(): boolean {
    return this.inputSeen[0] && !this.inputSeen[1]
  }

  /** The pitch in Hz of the note coming in at the input, or 0 when there is no clear note. For the tuner. */
  inputPitch(): number {
    const m = this.meter
    const buf = this.tuneBuf
    if (!m || !buf || !this.ctx) return 0
    m[0].getFloatTimeDomainData(buf)
    const other = new Float32Array(buf.length)
    m[1].getFloatTimeDomainData(other)
    for (let i = 0; i < buf.length; i++) buf[i] += other[i]
    return detectPitch(buf, this.ctx.sampleRate)
  }

  /** The name of the input in use, as the system gives it. */
  inputName(): string {
    return this.stream?.getAudioTracks()[0]?.label ?? ''
  }

  /** How long the song takes to reach the ear, in seconds. Notes are played along to what is heard, so they are this late. */
  private heardLate(): number {
    const ctx = this.ctx
    return ctx ? (ctx as AudioContext & { outputLatency?: number }).outputLatency || ctx.baseLatency || 0 : 0
  }

  /** Estimated round-trip latency in seconds, used to line recordings of sound up with what was heard. */
  latency(): number {
    const ctx = this.ctx
    if (!ctx) return 0
    const out = this.heardLate()
    const settings = this.stream?.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined
    return out + (settings?.latency ?? 0) + this.latencyMs / 1000
  }

  setLatencyMs(ms: number) {
    this.latencyMs = ms
    local.set('band.latency', String(ms))
  }

  // ------------------------------------------------------------------ engine -> UI

  private onMsg(m: FromEngine) {
    switch (m.t) {
      case 'tick': {
        // a report that was already on its way when the playhead was moved still names the old place: skip its position
        if (m.playing || performance.now() - this.seekAt > 120) this.beat = m.beat
        this.tickAt = performance.now()
        this.peaks = m.peaks
        this.gr = m.gr
        this.launch = m.launch
        const wasRec = this.recording
        this.playing = m.playing
        this.recording = m.rec
        if (ui.state.playing !== m.playing || ui.state.recording !== m.rec) ui.set({ playing: m.playing, recording: m.rec })
        if (wasRec && !m.rec) {
          this.finishNotes()
          this.finishCapture()
          // it stopped by itself at the end of the loop: ready to hear it, or to go again, from where the loop begins
          if (this.recOnce && this.recLoop && !m.playing && Math.abs(m.beat - this.recLoop.end) < 0.05) {
            this.jam?.transport('stop', this.recLoop.start, 0)
            this.seek(this.recLoop.start)
          }
          this.recOnce = false
        }
        break
      }
      case 'load': {
        this.load += (m.v - this.load) * 0.5
        // two seconds in a row near the limit: say so, at most once a minute
        this.hot = m.v > 0.85 ? this.hot + 1 : 0
        if (this.hot >= 2 && performance.now() - this.warned > 60000) {
          this.warned = performance.now()
          ui.toast('This device is close to its limit, so the sound may crackle. Fewer notes at once or fewer effects will help.', 6000)
        }
        break
      }
      case 'recNote': {
        let r = this.recNotes.get(m.id)
        if (!r) this.recNotes.set(m.id, (r = { passes: [], open: new Map(), notes: [] }))
        const p = store.project
        // (the way in through a microphone, and the trim for it, are no business of a note)
        const beat = m.beat - secToBeats(this.heardLate(), p.bpm)
        // the note of this key that is still open ends here: it was let go, or struck again while the pedal held it
        const o = r.open.get(m.note)
        if (o) {
          r.open.delete(m.note)
          let len = beat - o.beat
          if (len <= 0) len = p.loop.on ? Math.max(0.05, p.loop.end - o.beat) : 0.1
          r.notes.push(played(m.note, o, Math.max(0.03, len)))
        }
        if (m.on) r.open.set(m.note, { beat, vel: m.vel, hand: [] })
        break
      }
      case 'recTouch': {
        const r = this.recNotes.get(m.id)
        const beat = m.beat - secToBeats(this.heardLate(), store.project.bpm)
        const o = r?.open.get(m.note)
        if (o) addHand(o.hand, beat - o.beat, m.bend, m.press)
        else if (m.press < 0) {
          // a flick as the finger leaves arrives together with the end of the note
          const n = r?.notes.findLast((x) => x.pitch === m.note && beat - x.start - x.len < 0.1)
          if (n) addHand((n.hand ??= []), n.len, m.bend, m.press)
        }
        break
      }
      case 'recAudio': {
        let r = this.recAudio.get(m.id)
        if (!r || m.first) {
          // sound arrives in pieces, so the loop may have come round before the first of them did
          r = { chunks: [], frames: 0, beat: m.beat, wraps: Math.abs(m.beat - this.recStart) < 0.001 ? [...this.recWraps] : [], peaks: [] }
          this.recAudio.set(m.id, r)
        }
        const ch = m.ch.map((c) => c.subarray(0, m.n))
        r.chunks.push(ch)
        r.frames += m.n
        const d = ch[0]
        for (let i = 0; i < d.length; i += PEAK_BUCKET) {
          let lo = 1
          let hi = -1
          const end = Math.min(d.length, i + PEAK_BUCKET)
          for (let j = i; j < end; j++) {
            if (d[j] < lo) lo = d[j]
            if (d[j] > hi) hi = d[j]
          }
          r.peaks.push(lo, hi)
        }
        this.changed()
        break
      }
      case 'recEnd':
        void this.finishAudio(m.id)
        break
      case 'launched':
        this.capture.launched(m.id, m.slot, m.beat)
        break
      case 'wrapped':
        this.capture.wrapped(m.from, m.to)
        this.endPass(m.from, m.to)
        this.recWraps.push({ from: m.from, to: m.to })
        for (const r of this.recAudio.values()) r.wraps.push({ from: m.from, to: m.to })
        break
    }
  }

  /** The song jumps while notes are being recorded: the stretch before is a pass of its own, and keys still held end with it. */
  private endPass(at: number, to: number) {
    for (const r of this.recNotes.values()) {
      for (const [pitch, o] of r.open) r.notes.push(played(pitch, o, Math.max(0.05, at - o.beat)))
      r.open.clear()
      r.passes.push({ notes: r.notes, from: this.passFrom, to: at })
      r.notes = []
    }
    this.passFrom = to
  }

  /** Launched clips that played while recording become regions on the timeline. */
  private finishCapture() {
    const played = this.capture.finish(this.beat)
    if (!played.length) return
    let made = 0
    store.update((p) => void (made = writePlayed(p, played)))
    if (made) ui.toast(`What you played is on the timeline now: ${made} region${made === 1 ? '' : 's'}. Open Tracks to see it.`, 4500)
  }

  /** Commit recorded notes to the project as one undo step. */
  private finishNotes() {
    const rec = this.recNotes
    this.recNotes = new Map()
    const endBeat = this.beat
    const over = ui.state.recOver
    const any = [...rec.values()].some((r) => r.notes.length || r.open.size || r.passes.some((x) => x.notes.length))
    if (!any) return
    let most = 1
    store.update((p) => {
      const bar = barBeats(p)
      for (const [id, r] of rec) {
        for (const [pitch, o] of r.open) r.notes.push(played(pitch, o, Math.max(0.1, endBeat - o.beat)))
        const t = p.tracks.find((x) => x.id === id)
        if (!t) continue
        // the passes of a loop, in the order they were played
        for (const { notes: all, from, to } of [...r.passes, { notes: r.notes, from: this.passFrom, to: Math.max(endBeat, this.passFrom) }]) {
          // what was played and let go while it counted in is not part of it, except a first note struck a hair early
          const notes = all.filter((n) => n.start + n.len > from + 1e-6 || n.start > from - 0.25)
          if (!notes.length) continue
          for (const n of notes) {
            if (n.start >= from) continue
            n.len = Math.max(0.1, n.start + n.len - from)
            cutHand(n, from - n.start)
            n.start = from
          }
          const landed = landPlayed(t, notes, from, to, over, bar)
          if (!landed) continue
          most = Math.max(most, landed.takes)
          if (ui.state.selTrack === id) ui.set({ selClip: landed.id })
        }
      }
    })
    if (most > 1 && over === 'takes') this.tellTakes(most)
  }

  /** Say, the first few times, that the earlier take is still there and where. */
  private tellTakes(n: number) {
    if (this.toldTakes >= 3) return
    this.toldTakes++
    ui.toast(`Take ${n}. The earlier one${n > 2 ? 's are' : ' is'} kept: press and hold the region to pick a take.`, 5000)
  }
  private toldTakes = 0

  /** Turn recorded audio into a file, a buffer and a region. */
  private async finishAudio(trackId: ID) {
    const r = this.recAudio.get(trackId)
    if (!r || !this.ctx) return
    // from here on the track is free for the next recording, which may begin before this one is saved
    this.recAudio.delete(trackId)
    const nc = r.chunks[0]?.length ?? 1
    const data: Float32Array[] = []
    for (let c = 0; c < nc; c++) {
      const out = new Float32Array(r.frames)
      let o = 0
      for (const ch of r.chunks) {
        out.set(ch[c], o)
        o += ch[c].length
      }
      data.push(out)
    }
    const sr = this.ctx.sampleRate
    // the playhead dragged along while recording jumps at every step: what lies between two jumps is not a take
    if (r.frames > sr * (this.recording ? 0.4 : 0.05)) {
      const id = uid()
      const buf = this.ctx.createBuffer(nc, r.frames, sr)
      for (let c = 0; c < nc; c++) buf.copyToChannel(data[c] as Float32Array<ArrayBuffer>, c)
      this.addBuffer(id, buf)
      const total = r.frames / sr
      const lat = Math.min(this.latency(), total / 2)
      const startBeat = Math.max(0, r.beat)
      const bpm = store.project.bpm
      const takes = splitTakes(total, lat, startBeat, r.wraps, bpm)
      let made = ''
      let stacked = 0
      let gain = 1
      const onboard = isOnboardMic(this.inputName())
      store.update((p) => {
        const t = p.tracks.find((x) => x.id === trackId)
        if (!t) return
        if (onboard) {
          const before = t.clips.findLast((x) => x.kind === 'audio' && x.name === 'Take' && x.gain > 1)
          gain = takeGain(data[0], sr, lat, before?.kind === 'audio' ? before.gain : 1)
        }
        const c = audioClip(startBeat, id, total - lat, 'Take')
        c.offset = lat
        c.gain = gain
        // a recording knows the tempo it was played to, so it can follow the song when the tempo changes
        c.bpm = bpm
        c.follow = true
        if (takes.length > 1) {
          const last = r.wraps[r.wraps.length - 1]
          c.takes = takes
          setTake(c, pickTake(takes, beatsToSec(last.from - last.to, bpm)), bpm)
        }
        // onto the track: as a take of what lies there, in its place, or over it (core/takes.ts)
        const landed = landAudio(p, t, c, ui.state.recOver)
        made = landed.id
        stacked = landed.takes > Math.max(1, takes.length) ? landed.takes : 0
      })
      if (stacked) {
        if (ui.state.selTrack === trackId) ui.set({ selClip: made })
        this.tellTakes(stacked)
      } else if (takes.length > 1) {
        if (ui.state.selTrack === trackId) ui.set({ selClip: made })
        ui.toast(`${takes.length} takes recorded. Pick the one to keep in the region’s menu or in the editor.`, 4500)
      } else if (gain > 1 && !this.toldGain) {
        this.toldGain = true
        ui.toast(`The microphone came in quiet, so this take was turned up by ${Math.round(20 * Math.log10(gain))} dB. Gain in the editor changes it.`, 5000)
      }
      try {
        await putAudio(id, new Blob([encodeWav(data, sr, 24)], { type: 'audio/wav' }))
      } catch (err) {
        console.warn(err)
        ui.toast('Could not save the recording to storage')
      }
    }
    this.restInput()
    this.changed()
  }

  /** Seconds of the project up to the end of the last region. */
  songSeconds(endBeat: number): number {
    return beatsToSec(endBeat, store.project.bpm)
  }
}

export const host = new Host()
