/** Computer keyboard as a piano, plus global shortcuts. */
import { store } from '../state/store'
import { ui } from '../state/ui'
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
}
export const shortcuts: Shortcuts = { onDelete: null, onDuplicate: null, onCopy: null, onCut: null, onPaste: null, onSelectAll: null, onSave: null, onNudge: null }

function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}


export function initKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (typing(e) || !ui.state.started) return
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
      else if (k === 's') {
        // there is nothing to save by hand, but the habit should not open the browser's save dialog
        e.preventDefault()
        shortcuts.onSave?.()
      }
      return
    }
    if (e.altKey) return
    if (k === ' ') {
      e.preventDefault()
      host.toggle()
      return
    }
    if (k === 'Enter') {
      host.seek(store.project.loop.on ? store.project.loop.start : 0)
      return
    }
    if (k === 'Delete' || k === 'Backspace') {
      if (shortcuts.onDelete?.()) e.preventDefault()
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
    if (k === 'r') return void host.record()
    if (k === 'm') return store.update((p) => void (p.metro = !p.metro), { undo: false })
    if (k === 'z') return ui.set({ octave: Math.max(0, ui.state.octave - 1) })
    if (k === 'x') return ui.set({ octave: Math.min(8, ui.state.octave + 1) })
    if (k === 'c') return void (velocity = Math.max(20, velocity - 20))
    if (k === 'v') return void (velocity = Math.min(127, velocity + 20))
    const pk = pianoKey(e)
    if (pk in KEYS && !down.has(pk)) {
      const id = host.playTarget()
      const drums = store.track(id)?.inst?.type === 'drums'
      const note = drums ? DRUM_KEYS[pk] : (ui.state.octave + 1) * 12 + KEYS[pk]
      if (note === undefined) return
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
  window.addEventListener('blur', () => {
    for (const [note, id] of down.values()) host.noteOff(id, note)
    down.clear()
  })
}
