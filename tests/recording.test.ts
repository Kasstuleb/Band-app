import { beforeEach, describe, expect, it, vi } from 'vitest'

/** What was handed to storage, and a gate a test can hold shut so that a save stays under way. */
const disk = vi.hoisted(() => ({ files: new Map<string, Blob>(), gate: Promise.resolve() as Promise<unknown> }))
vi.mock('../src/state/audiostore', () => ({
  getAudio: async (id: string) => disk.files.get(id) ?? null,
  putAudio: async (id: string, b: Blob) => {
    await disk.gate
    disk.files.set(id, b)
  },
  delAudio: async () => {},
}))

import { host } from '../src/audio/host'
import { midiClip, newProject, newTrack, note } from '../src/core/factory'
import { clipBeats } from '../src/core/time'
import type { AudioClip, MidiClip, Project, Track } from '../src/core/types'
import { Engine, type ToEngine } from '../src/engine/engine'
import { store } from '../src/state/store'
import { ui } from '../src/state/ui'
import './helpers'

/**
 * The real host and the real engine, joined by hand where the browser would join them: a recording made here goes
 * the whole way, from Record to the region on the track.
 */
const SR = 48000
const N = 128
let engine: Engine
type Inner = { onMsg(m: unknown): void; sync(): void; sent: unknown; sentTracks: Map<string, unknown>; src: unknown; stream: unknown }
const inner = host as unknown as Inner

store.subscribe(() => inner.sync())

const L = new Float32Array(N)
const R = new Float32Array(N)
/** The input rises by one for every second of sound, so that a recording says when each of its samples was played. */
let heard = 0
function run(sec: number) {
  const inp = new Float32Array(N)
  for (let n = Math.round((sec * SR) / N); n > 0; n--) {
    for (let i = 0; i < N; i++) inp[i] = heard++ / SR / 100
    engine.process(L, R, inp, inp, N)
  }
}
/** At 120 bpm: play on until the playhead has covered this many beats. */
const beats = (b: number) => run(b / 2)

const audioTrack = () => {
  const t = newTrack('audio', 'Voice', 0)
  t.arm = true
  t.input = 1
  return t
}
const notesTrack = () => {
  const t = newTrack('inst', 'Keys', 0)
  t.inst = { id: 'probe', type: 'probe', params: {}, bypass: false, preset: '', adv: false }
  t.arm = true
  return t
}
function open(tracks: Track[], more: Partial<Project> = {}) {
  const p = { ...newProject(), bpm: 120, metro: false, countIn: false, tracks, ...more }
  engine = new Engine(SR, (m) => inner.onMsg(m))
  heard = 0
  host.beat = 0
  host.playing = host.recording = false
  host.buffers.clear()
  host.recAudio.clear()
  inner.sent = null
  inner.sentTracks.clear()
  store.load(p)
  inner.sync()
  ui.set({ selTrack: tracks[0].id, selClip: null, recOver: 'takes', recLoop: 'round', view: 'arrange' })
}
const audio = (i = 0) => store.project.tracks[i].clips.filter((c): c is AudioClip => c.kind === 'audio')
const midi = (i = 0) => store.project.tracks[i].clips.filter((c): c is MidiClip => c.kind === 'midi')
const stop = async () => {
  host.stop()
  run(0.1)
  await new Promise((r) => setTimeout(r, 0))
}
const seek = (b: number) => {
  host.seek(b)
  // the host passes over a position reported right after a move
  ;(host as unknown as { seekAt: number }).seekAt = -1e9
}
/** Sound comes in blocks, so places are right to within a hundredth of a beat or two. */
const about = (x: number) => +x.toFixed(1)

beforeEach(() => {
  vi.stubGlobal('window', globalThis)
  disk.gate = Promise.resolve()
  disk.files.clear()
  host.ctx = {
    sampleRate: SR,
    state: 'running',
    resume: async () => {},
    createBuffer: (nc: number, len: number, sampleRate: number) => {
      const ch = Array.from({ length: nc }, () => new Float32Array(len))
      return { numberOfChannels: nc, length: len, sampleRate, duration: len / sampleRate, copyToChannel: (d: Float32Array, c: number) => ch[c].set(d), getChannelData: (c: number) => ch[c] }
    },
  } as unknown as AudioContext
  host.node = { port: { postMessage: (m: ToEngine) => engine.handle(m) } } as unknown as AudioWorkletNode
  inner.src = { disconnect() {} }
})

/** When the sound a region plays at a beat was sung, in seconds since the first sample of the test. */
const sung = (c: AudioClip, beat: number) => {
  const sec = c.offset + (beat - c.start) / 2
  return host.buffers.get(c.audioId)!.getChannelData(0)[Math.round(sec * SR)] * 100
}

describe('recording, from the button to the region', () => {
  it('a plain recording lies where it was played', async () => {
    open([audioTrack()])
    host.beat = 4
    await host.record()
    beats(4)
    await stop()
    expect(audio().map((c) => [c.start, about(clipBeats(c, 120))])).toEqual([[4, 4]])
    expect(disk.files.size).toBe(1)
  })

  it('with a count-in and the playhead at the end of the loop, recording begins all the same', async () => {
    open([audioTrack()], { countIn: true, loop: { on: true, start: 0, end: 8 } })
    host.beat = 8
    await host.record()
    beats(4 + 4)
    await stop()
    expect(audio().map((c) => [c.start, about(clipBeats(c, 120))])).toEqual([[8, 4]])
  })

  it('a part first played in the second pass of a loop stays where it was played, when recording began inside the loop', async () => {
    const [a, b] = [notesTrack(), notesTrack()]
    open([a, b], { loop: { on: true, start: 0, end: 8 } })
    host.beat = 4
    await host.record()
    beats(4 + 1)
    engine.handle({ t: 'noteOn', id: b.id, note: 60, vel: 100 })
    beats(1)
    engine.handle({ t: 'noteOff', id: b.id, note: 60 })
    beats(1)
    await stop()
    const c = midi(1)[0]
    expect(c.notes.map((n) => [about(c.start + n.start), about(n.len)])).toEqual([[1, 1]])
  })

  it('the loop switched on while notes are being recorded: they are kept', async () => {
    const t = notesTrack()
    open([t], { loop: { on: false, start: 0, end: 8 } })
    await host.record()
    beats(1)
    engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
    beats(1)
    engine.handle({ t: 'noteOff', id: t.id, note: 60 })
    store.update((p) => void (p.loop.on = true))
    beats(6 + 3)
    engine.handle({ t: 'noteOn', id: t.id, note: 62, vel: 100 })
    beats(1)
    engine.handle({ t: 'noteOff', id: t.id, note: 62 })
    await stop()
    const all = midi().flatMap((c) => c.notes.map((n) => [n.pitch, about(c.start + n.start)]))
    expect(all).toContainEqual([62, 3])
    expect(midi().flatMap((c) => c.takes ?? [c.notes]).flat().some((n) => n.pitch === 60)).toBe(true)
  })

  it('the loop switched off while a voice is being recorded: what follows is not cut into takes', async () => {
    open([audioTrack()], { loop: { on: true, start: 0, end: 4 } })
    await host.record()
    beats(2)
    store.update((p) => void (p.loop.on = false))
    beats(8)
    await stop()
    expect(audio().length).toBe(1)
    expect(audio()[0].takes).toBeUndefined()
    expect(about(clipBeats(audio()[0], 120))).toBe(10)
  })

  it('the loop switched on while a voice is being recorded: each pass is a take, in its place', async () => {
    open([audioTrack()], { loop: { on: false, start: 4, end: 8 } })
    await host.record()
    beats(2)
    store.update((p) => void (p.loop.on = true))
    beats(6 + 4 + 3)
    await stop()
    const c = audio()[0]
    expect(c.takes!.map((k) => [k.start, about(k.len)])).toEqual([
      [0, 4],
      [4, 2],
      [4, 1.5],
    ])
  })

  it('played only while it counted in: not recorded; begun in the count-in and held: only what reaches into the recording', async () => {
    const t = notesTrack()
    open([t], { countIn: true })
    host.beat = 4
    await host.record()
    beats(1)
    engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
    beats(1)
    engine.handle({ t: 'noteOff', id: t.id, note: 60 })
    engine.handle({ t: 'noteOn', id: t.id, note: 64, vel: 100 })
    beats(3)
    engine.handle({ t: 'noteOff', id: t.id, note: 64 })
    // a hair early, as one plays: that one is meant for the first beat
    beats(1)
    await stop()
    expect(midi().flatMap((c) => c.notes.map((n) => [n.pitch, about(c.start + n.start), about(n.len)]))).toEqual([[64, 4, 1]])
  })

  it('a note struck a hair before the first beat and let go at once is kept, on the beat', async () => {
    const t = notesTrack()
    open([t], { countIn: true })
    host.beat = 4
    await host.record()
    beats(3.88)
    engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
    beats(0.08)
    engine.handle({ t: 'noteOff', id: t.id, note: 60 })
    beats(2)
    await stop()
    expect(midi().flatMap((c) => c.notes.map((n) => [n.pitch, c.start + n.start]))).toEqual([[60, 4]])
  })

  it('recording again while the last recording is still being saved loses nothing', async () => {
    open([audioTrack()])
    let done = () => {}
    disk.gate = new Promise<void>((r) => (done = r))
    await host.record()
    beats(2)
    await stop()
    seek(8)
    await host.record()
    beats(2)
    done()
    await new Promise((r) => setTimeout(r, 5))
    beats(2)
    await stop()
    expect(audio().map((c) => [c.start, about(clipBeats(c, 120))])).toEqual([
      [0, 2],
      [8, 4],
    ])
  })

  it('the playhead moved while a voice is being recorded: what is sung after it lies where the song was then', async () => {
    open([audioTrack()])
    await host.record()
    beats(4)
    seek(16)
    beats(4)
    await stop()
    expect(audio().map((c) => [c.start, about(clipBeats(c, 120))])).toEqual([
      [0, 4],
      [16, 4],
    ])
    expect(about(sung(audio()[1], 17))).toBe(2.5)
  })

  it('the playhead moved back while notes are being recorded: each stretch keeps its notes', async () => {
    const t = notesTrack()
    open([t])
    host.beat = 8
    await host.record()
    beats(1)
    engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
    beats(1)
    seek(0)
    beats(1)
    engine.handle({ t: 'noteOff', id: t.id, note: 60 })
    engine.handle({ t: 'noteOn', id: t.id, note: 62, vel: 100 })
    beats(1)
    engine.handle({ t: 'noteOff', id: t.id, note: 62 })
    beats(1)
    await stop()
    const all = midi().flatMap((c) => c.notes.map((n) => [n.pitch, about(c.start + n.start), about(n.len)])).sort((x, y) => x[0] - y[0])
    expect(all).toEqual([
      [60, 9, 1],
      [62, 1, 1],
    ])
  })

  it('replace, begun before a region of notes and played into it: the old notes there are gone', async () => {
    const t = notesTrack()
    t.clips = [midiClip(4, 8, [note(0, 1, 50), note(6, 1, 52)])]
    open([t])
    ui.set({ recOver: 'replace' })
    host.beat = 0
    await host.record()
    beats(1)
    engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
    beats(5)
    engine.handle({ t: 'noteOff', id: t.id, note: 60 })
    beats(0.5)
    await stop()
    expect(midi().flatMap((c) => c.notes.map((n) => [n.pitch, about(c.start + n.start)])).sort((x, y) => x[0] - y[0])).toEqual([
      [52, 10],
      [60, 1],
    ])
  })
})

describe('slides, bends and swells', () => {
  const keys = () => {
    const t = notesTrack()
    t.inst = { ...t.inst!, type: 'polysynth' }
    return t
  }
  it('are recorded with the note they were made on, and the fall it was left with', async () => {
    open([keys()])
    const id = store.project.tracks[0].id
    await host.record()
    beats(1)
    host.noteOn(id, 60, 100)
    beats(1)
    host.touch(id, 60, 1.5, 1)
    beats(0.5)
    host.touch(id, 60, 0, 0.5)
    beats(0.5)
    // a flick arrives in the same moment as the end of the note
    host.touch(id, 60, 0, -1)
    host.noteOff(id, 60)
    beats(1)
    // nothing is being held: this belongs to no note
    host.touch(id, 60, 2, 1)
    beats(1)
    await stop()
    const h = midi()[0].notes[0].hand!
    expect(h.map((x) => +x.toFixed(1))).toEqual([1, 1.5, 1, 1.5, 0, 0.5, 2, 0, -1])
    expect(midi()[0].notes.length).toBe(1)
  })
  it('a plain note has none, and what is played without Record leaves nothing behind', async () => {
    open([keys()])
    const id = store.project.tracks[0].id
    await host.record()
    host.noteOn(id, 60, 100)
    beats(1)
    host.noteOff(id, 60)
    await stop()
    expect('hand' in midi()[0].notes[0]).toBe(false)
  })
  it('are heard when the song plays: the pitch goes where the finger took it', async () => {
    open([keys()])
    const id = store.project.tracks[0].id
    const p = store.project
    const c = midiClip(0, 8, [{ ...note(0, 6, 69), hand: [2, 12, 1] }])
    store.update((d) => void (d.tracks[0].clips = [c]))
    expect(p.tracks[0].id).toBe(id)
    host.play()
    const crossings = (sec: number) => {
      let n = 0
      let was = 0
      for (let k = Math.round((sec * SR) / N); k > 0; k--) {
        engine.process(L, R, null, null, N)
        for (const x of L) {
          if (was <= 0 && x > 0) n++
          was = x
        }
      }
      return n / sec
    }
    crossings(0.2)
    const before = crossings(0.6)
    crossings(0.4)
    const after = crossings(0.6)
    expect(after / before).toBeGreaterThan(1.7)
  })
})

describe('how late things are heard', () => {
  it('a note is moved by the way out to the ear only, not by the way in of an open microphone or its trim', async () => {
    open([notesTrack()])
    Object.assign(host.ctx!, { outputLatency: 0.05 })
    inner.stream = { getAudioTracks: () => [{ getSettings: () => ({ latency: 0.1 }) }] }
    host.latencyMs = 40
    expect(host.latency()).toBeCloseTo(0.19, 5)
    await host.record()
    beats(1)
    host.noteOn(store.project.tracks[0].id, 60, 100)
    beats(1)
    host.noteOff(store.project.tracks[0].id, 60)
    await stop()
    host.latencyMs = 0
    inner.stream = null
    // a twentieth of a second is a tenth of a beat at 120
    expect(midi()[0].notes[0].start).toBeCloseTo(0.9, 1)
    expect(Math.abs(midi()[0].notes[0].start - 0.9)).toBeLessThan(0.02)
  })
})

describe('opening the microphone', () => {
  const mic = (state: 'live' | 'ended') => {
    const track = { readyState: state, label: 'Mic', stop() {}, getSettings: () => ({}) }
    return { getAudioTracks: () => [track], getTracks: () => [track] }
  }
  const wire = (getUserMedia: () => Promise<unknown>) => {
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const node = { connect() {}, disconnect() {} }
    Object.assign(host.ctx!, { createMediaStreamSource: () => node, createAnalyser: () => ({ ...node }), createChannelSplitter: () => node })
  }
  const refused = (name: string) => () => Promise.reject(Object.assign(new Error(name), { name }))

  it('an input that has gone (unplugged, or taken by a phone call) is opened again, not recorded as silence', async () => {
    let asked = 0
    wire(async () => (asked++, mic('live')))
    inner.stream = mic('live')
    expect(await host.enableInput()).toBe(true)
    expect(asked).toBe(0)
    inner.stream = mic('ended')
    expect(await host.enableInput()).toBe(true)
    expect(asked).toBe(1)
  })

  it('says when only the first of the two inputs gives any sound', async () => {
    const node = { connect() {}, disconnect() {} }
    const sides = [0.2, 0]
    let made = 0
    wire(async () => mic('live'))
    Object.assign(host.ctx!, { createAnalyser: () => ({ ...node, ...((v) => ({ getFloatTimeDomainData: (b: Float32Array) => b.fill(sides[v]) }))(made++) }) })
    inner.stream = mic('ended')
    await host.enableInput()
    expect(host.oneInput()).toBe(false)
    // the light shows the louder of the two, not half of it
    expect(host.inputLevel()).toBeCloseTo(0.2, 5)
    expect(host.oneInput()).toBe(true)
    sides[1] = 0.001
    host.inputLevel()
    expect(host.oneInput()).toBe(false)
  })

  it('says why it could not be opened', async () => {
    inner.src = inner.stream = null
    wire(refused('NotFoundError'))
    expect(await host.enableInput()).toBe(false)
    expect(ui.state.toast).toMatch(/No microphone/)
    wire(refused('NotReadableError'))
    await host.enableInput()
    expect(ui.state.toast).toMatch(/another app/)
    wire(refused('NotAllowedError'))
    await host.enableInput()
    expect(ui.state.toast).toMatch(/not allowed/)
  })
})

describe('starting the sound', () => {
  it('when it fails once, the next tap tries again', async () => {
    let tries = 0
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('document', { addEventListener() {} })
    vi.stubGlobal('window', { addEventListener() {}, setTimeout, clearTimeout })
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running'
        sampleRate = SR
        audioWorklet = { addModule: async () => void (++tries === 1 && (await Promise.reject(new Error('no network')))) }
        resume = async () => {}
        close = async () => {}
      },
    )
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        port = { postMessage() {} }
        connect() {}
      },
    )
    host.ctx = host.node = null
    await expect(host.start()).rejects.toThrow('no network')
    await host.start()
    expect(host.node).toBeTruthy()
  })
})

describe('two tracks at once, a voice and keys, recorded over what was there', () => {
  for (const over of ['takes', 'replace', 'layer'] as const)
    for (const loop of ['off', 'round', 'once'] as const)
      it(`${over}, loop ${loop}: both are in place, the tempo and the regions may have changed, and undo and redo go one recording at a time`, async () => {
        const [v, k] = [audioTrack(), notesTrack()]
        open([v, k], { loop: { on: loop !== 'off', start: 4, end: 8 } })
        ui.set({ recOver: over, recLoop: loop === 'once' ? 'once' : 'round' })
        const play = async (pitch: number) => {
          const from = heard / SR
          seek(4)
          await host.record()
          const sec = (b: number) => (b * 60) / store.project.bpm
          run(sec(1))
          engine.handle({ t: 'noteOn', id: k.id, note: pitch, vel: 100 })
          run(sec(1))
          engine.handle({ t: 'noteOff', id: k.id, note: pitch })
          run(sec(loop === 'round' ? 5 : loop === 'once' ? 2.5 : 1.5))
          await stop()
          return from
        }
        const songs = [JSON.stringify(store.project.tracks)]
        await play(60)
        songs.push(JSON.stringify(store.project.tracks))
        // the first region is moved a little, faded, and the song gets faster
        store.update((p) => {
          const c = p.tracks[0].clips[0] as AudioClip
          c.fadeIn = 0.3
          c.follow = false
          p.bpm = 150
        })
        songs.push(JSON.stringify(store.project.tracks))
        const from = await play(64)
        songs.push(JSON.stringify(store.project.tracks))

        // the new voice is heard in its place: a beat after the start it plays what was sung a beat after the start
        const at = 5
        const over2 = audio().filter((c) => c.start <= at && c.start + clipBeats(c, 150) > at)
        const says = over2.map((c) => host.buffers.get(c.audioId)!.getChannelData(0)[Math.round((c.offset + ((at - c.start) * 60) / (c.follow ? 150 : (c.bpm ?? 150))) * SR)] * 100)
        const want = loop === 'round' ? from + (5 * 60) / 150 : from + 60 / 150
        expect(says.some((x) => Math.abs(x - want) < 0.05)).toBe(true)
        if (over !== 'layer') expect(says.length).toBe(1)
        // and so are the new notes
        const notes = midi(1).flatMap((c) => c.notes.map((n) => [n.pitch, about(c.start + n.start)]))
        if (loop !== 'round') expect(notes).toContainEqual([64, 5])
        else expect(midi(1).flatMap((c) => c.takes ?? [c.notes]).flat().some((n) => n.pitch === 64)).toBe(true)
        if (over === 'layer' || loop === 'round') expect(midi(1).flatMap((c) => c.takes ?? [c.notes]).flat().length).toBeGreaterThan(0)

        const seen = [JSON.stringify(store.project.tracks)]
        for (let i = 0; i < 12 && seen[seen.length - 1] !== songs[0]; i++) {
          store.undo()
          seen.push(JSON.stringify(store.project.tracks))
        }
        // back through every state there was, and not one more step for each recording than one for the voice and one for the notes
        for (const x of songs) expect(seen).toContain(x)
        expect(seen.length).toBeLessThanOrEqual(6)
        for (let i = 1; i < seen.length; i++) store.redo()
        expect(JSON.stringify(store.project.tracks)).toBe(songs[3])
      })
})
