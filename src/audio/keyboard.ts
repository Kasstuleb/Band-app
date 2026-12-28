/** Computer keyboard as a piano, plus global shortcuts. */
import { store } from '../state/store'
import { ui } from '../state/ui'
import { typingNote } from '../core/playable'
import { host } from './host'

/** Two rows: A-row is white keys from C, W-row the black keys. */
const KEYS: Record<string, number> = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 }
/** The same keys by where they sit, so that it works whatever language the keyboard is set to. */
const CODES: Record<string, string> = { KeyA: 'a', KeyW: 'w', KeyS: 's', KeyE: 'e', KeyD: 'd', KeyF: 'f', KeyT: 't', KeyG: 'g', KeyY: 'y', KeyH: 'h', KeyU: 'u', KeyJ: 'j', KeyK: 'k', KeyO: 'o', KeyL: 'l', KeyP: 'p', Semicolon: ';', Quote: "'" }
/** On a drum machine the keys are the drums: the home row has the ones used most. */
const DRUM_KEYS: Record<string, number> = { a: 36, s: 38, d: 42, f: 46, g: 39, h: 37, j: 41, k: 45, l: 48, w: 49, e: 56, t: 70 }
/** key held -> [note, track] it started */
const down = new Map<string, [number, string | null]>()
let velocity = 100

/** Which piano key a keypress is: by its place on the keyboard where the browser says, by its letter otherwise. */
const pianoKey = (e: KeyboardEvent) => CODES[e.code] ?? (e.key.length === 1 ? e.key.toLowerCase() : '')

/**
 * Handlers other parts of the UI register for Delete, copy and paste and so on.
 * Each returns true when it did something, so the key is not passed on.
 */
export interface Shortcuts {
  onDelete: (() => boolean) | null
  onDuplicate: (() => boolean) | null
  onCopy: (() => boolean) | null
  onCut: (() => boolean) | null
  onPaste: (() => boolean) | null
  onSelectAll: (() => boolean) | null
  onSave: (() => boolean) | null
  /** arrow keys: steps to the right and up; `big` when Shift is held */
  onNudge: ((dx: number, dy: number, big: boolean) => boolean) | null
  /** Alt with the up and down arrows: bring the selected notes or region up or down, by an octave when `big` */
  onTranspose: ((dy: number, big: boolean) => boolean) | null
  /** cut at the playhead; `all` for every track */
  onSplit: ((all: boolean) => boolean) | null
  /** drop what is before ('start') or after ('end') the playhead in the selected region */
  onTrim: ((side: 'start' | 'end') => boolean) | null
  /** delete the selected region and close the gap */
  onRipple: (() => boolean) | null
  /** switch between the pointer and the scissors; with a tool named, to that one */
  onTool: ((tool?: 'select' | 'cut') => boolean) | null
  /** step the playhead by a grid step */
  onStep: ((dir: -1 | 1, big: boolean) => boolean) | null
  /** zoom the timeline in (1) or out (-1) */
  onZoom: ((dir: -1 | 1) => boolean) | null
}
export const shortcuts: Shortcuts = { onDelete: null, onDuplicate: null, onCopy: null, onCut: null, onPaste: null, onSelectAll: null, onSave: null, onNudge: null, onTranspose: null, onSplit: null, onTrim: null, onRipple: null, onTool: null, onStep: null, onZoom: null }

function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/** End every note the typing keys are holding. */
function releaseAll() {
  for (const [note, id] of down.values()) host.noteOff(id, note)
  down.clear()
}

/** the last thing that moved the focus was the Tab key, not a click or a touch */
let tabbed = false

export function initKeyboard() {
  window.addEventListener('pointerdown', () => (tabbed = false), true)
  window.addEventListener('keydown', (e) => e.key === 'Tab' && (tabbed = true), true)
  window.addEventListener('keydown', (e) => {
    // a Mac never says that a key was let go while Command is down, so its note would sound for ever: end it now
    if (e.key === 'Meta') releaseAll()
    // a question on screen has the keys to itself
    if (typing(e) || !ui.state.started || ui.state.prompt) return
    const mod = e.metaKey || e.ctrlKey
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (mod) {
      if (k === 'z') {
        e.preventDefault()
        if (e.shiftKey) store.redo()
        else store.undo()
      } else if (k === 'y') {
        e.preventDefault()
        store.redo()
      } else if (k === 'd' && shortcuts.onDuplicate?.()) e.preventDefault()
      else if (k === 'c' && shortcuts.onCopy?.()) e.preventDefault()
      else if (k === 'x' && shortcuts.onCut?.()) e.preventDefault()
      else if (k === 'v' && shortcuts.onPaste?.()) e.preventDefault()
      else if (k === 'a' && shortcuts.onSelectAll?.()) e.preventDefault()
      // cut at the playhead: E as in Ableton, K as in Premiere, T as in Logic (where the browser lets it through)
      else if (k === 'e' || k === 'k' || k === 't') {
        if (shortcuts.onSplit?.(e.shiftKey)) e.preventDefault()
      }
      else if (k === 's') {
        // there is nothing to save by hand, but the habit should not open the browser's save dialog
        e.preventDefault()
        shortcuts.onSave?.()
      }
      return
    }
    if (e.altKey) {
      if ((k === 'ArrowUp' || k === 'ArrowDown') && !ui.state.dialog && shortcuts.onTranspose?.(k === 'ArrowUp' ? 1 : -1, e.shiftKey)) e.preventDefault()
      return
    }
    if (k === ' ') {
      e.preventDefault()
      host.toggle()
      return
    }
    if (k === 'Enter') {
      // a button someone walked to with Tab is pressed with it; one that was only clicked last is not pressed again
      const on = (e.target as HTMLElement | null)?.closest?.('button, a, [role=button]')
      if (on && (ui.state.dialog || tabbed)) return
      e.preventDefault()
      host.seek(store.project.loop.on ? store.project.loop.start : 0)
      return
    }
    if (k === 'Delete' || k === 'Backspace') {
      if (e.shiftKey ? shortcuts.onRipple?.() : shortcuts.onDelete?.()) e.preventDefault()
      return
    }
    if (k === 'Escape') {
      shortcuts.onTool?.('select')
      return
    }
    // the editing keys go by where they sit, so they are the same on every keyboard layout
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
      if (shortcuts.onTrim?.(e.code === 'BracketLeft' ? 'start' : 'end')) e.preventDefault()
      return
    }
    if (e.code === 'Comma' || e.code === 'Period') {
      if (shortcuts.onStep?.(e.code === 'Comma' ? -1 : 1, e.shiftKey)) e.preventDefault()
      return
    }
    if (e.code === 'Minus' || e.code === 'Equal') {
      if (shortcuts.onZoom?.(e.code === 'Minus' ? -1 : 1)) e.preventDefault()
      return
    }
    if (e.code === 'KeyB' && !e.repeat) {
      shortcuts.onTool?.()
      return
    }
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      if ((e.target as HTMLElement | null)?.closest?.('[role=slider], [role=menu], [role=listbox]')) return
      if (shortcuts.onNudge?.(k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0, k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0, e.shiftKey)) e.preventDefault()
      return
    }
    if (k === 'Home') {
      host.seek(0)
      return
    }
    if (e.repeat) return
    // these too go by where they sit: on a German or French keyboard some of their letters are on the piano's keys
    const at = /^Key[A-Z]$/.test(e.code) ? e.code[3].toLowerCase() : e.code in CODES ? '' : k
    if (at === 'r') return void host.record()
    if (at === 'm') return store.update((p) => void (p.metro = !p.metro), { undo: false })
    if (at === 'z') return ui.set({ octave: Math.max(0, ui.state.octave - 1) })
    if (at === 'x') return ui.set({ octave: Math.min(8, ui.state.octave + 1) })
    if (at === 'c') return void (velocity = Math.max(20, velocity - 20))
    if (at === 'v') return void (velocity = Math.min(127, velocity + 20))
    const pk = pianoKey(e)
    if (pk in KEYS && !down.has(pk)) {
      const id = host.playTarget()
      const inst = store.track(id)?.inst
      const pad = typingNote(inst, pk, ui.state.funCat)
      const note = pad !== undefined ? pad : inst?.type === 'drums' ? DRUM_KEYS[pk] : (ui.state.octave + 1) * 12 + KEYS[pk]
      if (note === undefined || note === null) return
      down.set(pk, [note, id])
      host.noteOn(id, note, velocity)
    }
  })
  window.addEventListener('keyup', (e) => {
    const pk = pianoKey(e)
    const held = down.get(pk)
    if (held) {
      down.delete(pk)
      host.noteOff(held[1], held[0])
    }
  })
  window.addEventListener('blur', releaseAll)
  // Stop has silenced everything: a key still down starts afresh the next time it is pressed
  host.onPanic.push(() => down.clear())
}
