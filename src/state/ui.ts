import { useSyncExternalStore } from 'react'
import type { RecLoop, RecOver } from '../core/takes'
import type { Scope } from '../core/transpose'

export type View = 'arrange' | 'mixer' | 'launcher'
export type Panel = 'editor' | 'sound' | 'fx' | 'keys' | 'loops' | null
/** A phone-sized screen, held upright or on its side. On one, a single thing fills the screen at a time. */
export type Phone = false | 'port' | 'land'

/** Whether this screen is a phone's: its short side is no longer than the largest phone's. */
export function phoneOf(w: number, h: number): Phone {
  return Math.min(w, h) > 460 ? false : w > h ? 'land' : 'port'
}

export interface UIState {
  started: boolean
  /** the screen is a phone's (see Phone.tsx for the layout it gets) */
  phone: Phone
  /** on a phone: the track headers are opened out to show mute, solo and record-enable */
  headOpen: boolean
  /** on a phone the sound of a track is two screens: the list of sounds, and the controls of the one chosen */
  soundPage: 'list' | 'knobs'
  view: View
  panel: Panel
  selTrack: string | null
  selClip: string | null
  /** pixels per beat in the arrangement */
  zoom: number
  /** snap grid in beats (0 = off) */
  snap: number
  /** what a tap on a region does in the timeline: select and drag it, or cut it there */
  tool: 'select' | 'cut'
  dialog: null | 'new' | 'open' | 'settings' | 'export' | 'addTrack' | 'instrument' | 'help' | 'fades' | 'move' | 'fxpick' | 'jam' | 'stems' | 'song'
  /** what "Move up or down" is about when it opens */
  moveScope: Scope
  /** where the effect being picked will go: the track (or 'master') and the place in its chain */
  fxAt: { track: string; at: number } | null
  /** the effect whose controls should be shown and scrolled to */
  fxOpen: string | null
  toast: string
  /** a newer build has been fetched and is waiting for a reload */
  update: boolean
  playing: boolean
  recording: boolean
  /** MIDI learn: waiting for a control to be moved for this target */
  learn: string | null
  /** drum pattern being edited */
  pattern: number
  midiInputs: string[]
  /** where the browser's MIDI stands: not asked yet, asking, on, refused, could not start, or not there at all */
  midi: 'idle' | 'asking' | 'on' | 'blocked' | 'failed' | 'none'
  /** when the last MIDI message came in (0 = never) */
  midiAt: number
  /** the sustain pedal of a MIDI keyboard is down */
  pedal: boolean
  /** the pedal looks wired the other way round: it has been "down" since the first thing it said */
  pedalSuspect: boolean
  /** the pedal is treated as wired the other way round */
  pedalFlip: boolean
  /** play a short example when a sound is picked (never on a track that already has music) */
  /** the look: near-black with colour glows, or warm paper with ink */
  skin: 'dark' | 'light'
  example: boolean
  /** tapping a drum step plays its hit at once; off, a step is only heard when the playhead reaches it */
  tapSound: boolean
  inputOn: boolean
  /** the automation lane shown under a track: trackId -> lane id */
  /** id of the track whose drum pattern is looping by itself, if any */
  preview: string | null
  /** id of the loop from the library that is being heard, if any */
  audition: string | null
  /** audio files being stretched to the tempo right now */
  fitting: number
  /** while playing, knob and fader moves are written into automation lanes */
  autoWrite: boolean
  autoLane: Record<string, string>
  /** which pads / keys octave the on-screen keyboard shows */
  octave: number
  /** a jam: this song shared with other devices ('opening' = getting a code, 'joining' = looking for the jam) */
  jam: { role: 'host' | 'guest'; code: string; people: number; state: 'opening' | 'joining' | 'on' } | null
  /** the track the other person in the jam has selected */
  jamTrack: string | null
  /** two players on this device: the Keys tab shows two keyboards or pad sets, each on its own track */
  duo: boolean
  /** the second player's track */
  duoTrack: string | null
  /** the second player's octave */
  octave2: number
  /** what the Keys tab shows for an instrument: piano keys, or strings and frets to pluck, strum and slide on */
  surface: 'keys' | 'strings'
  /** a wind instrument is played on piano keys instead of on its own view */
  windKeys: boolean
  /** the wind view shows only the notes of the song's key */
  windInKey: boolean
  /** the group of Fun sounds whose pads are showing */
  funCat: string
  /** a MIDI keyboard pinned to one track, whatever is selected (null = it plays the selected track) */
  midiTrack: string | null
  /** a question for the user: text entry (value is a string) or yes/no (value is null) */
  prompt: { title: string; value: string | null; ok: string } | null
  /** height of the bottom panel in pixels (0 = collapsed) */
  panelH: number
  /** the big sound browser lies over the tracks */
  browser: boolean
  /** what a new recording does to one it lands on, and what the loop does while recording (core/takes.ts) */
  recOver: RecOver
  recLoop: RecLoop
  /** as a Claude artifact: can it be installed as a desktop app ('inside' = this is that app's window) */
  install: 'none' | 'available' | 'installed' | 'inside'
  /** in the installed app: songs kept as files in a folder ('ask' = permission not given yet) */
  folder: 'none' | 'ask' | 'denied' | 'on' | 'error'
}

type Listener = () => void

class UI {
  state: UIState = {
    started: false,
    phone: typeof window === 'undefined' ? false : phoneOf(window.innerWidth, window.innerHeight),
    headOpen: false,
    soundPage: 'list',
    view: 'arrange',
    panel: 'editor',
    selTrack: null,
    selClip: null,
    zoom: 28,
    snap: 0.25,
    tool: 'select',
    dialog: null,
    moveScope: 'region',
    toast: '',
    update: false,
    playing: false,
    recording: false,
    learn: null,
    pattern: 0,
    midiInputs: [],
    midi: 'idle',
    fxAt: null,
    fxOpen: null,
    midiAt: 0,
    pedal: false,
    pedalSuspect: false,
    pedalFlip: false,
    skin: 'dark',
    example: true,
    tapSound: true,
    inputOn: false,
    autoLane: {},
    autoWrite: false,
    fitting: 0,
    preview: null,
    audition: null,
    octave: 3,
    jam: null,
    jamTrack: null,
    duo: false,
    duoTrack: null,
    octave2: 3,
    surface: 'keys',
    windKeys: false,
    windInKey: false,
    funCat: 'Horns',
    midiTrack: null,
    prompt: null,
    panelH: 340,
    browser: false,
    recOver: 'takes',
    recLoop: 'round',
    install: 'none',
    folder: 'none',
  }
  private listeners = new Set<Listener>()
  private toastTimer = 0
  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => {
      this.listeners.delete(l)
    }
  }
  set(patch: Partial<UIState>) {
    let changed = false
    for (const k in patch) if ((patch as Record<string, unknown>)[k] !== (this.state as unknown as Record<string, unknown>)[k]) changed = true
    if (!changed) return
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }
  toast(msg: string, ms = 2600) {
    this.set({ toast: msg })
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => this.set({ toast: '' }), ms)
  }
}

export const ui = new UI()

export function useUI<T>(sel: (s: UIState) => T): T {
  return useSyncExternalStore(ui.subscribe, () => sel(ui.state))
}

let resolver: ((v: string | null) => void) | null = null

/** Ask the user for a line of text. Resolves with null when cancelled. */
export function askText(title: string, value = '', ok = 'Save'): Promise<string | null> {
  return new Promise((res) => {
    resolver?.(null)
    resolver = res
    ui.set({ prompt: { title, value, ok } })
  })
}
/** Ask a yes/no question. */
export function askConfirm(title: string, ok = 'Delete'): Promise<boolean> {
  return new Promise((res) => {
    resolver?.(null)
    resolver = (v) => res(v !== null)
    ui.set({ prompt: { title, value: null, ok } })
  })
}
export function answerPrompt(v: string | null) {
  const r = resolver
  resolver = null
  ui.set({ prompt: null })
  r?.(v)
}
