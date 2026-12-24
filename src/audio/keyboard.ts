/** Computer keyboard as a piano, plus global shortcuts. */
import { store } from '../state/store'
import { ui } from '../state/ui'
import { host } from './host'

/** Two rows: A-row is white keys from C, W-row the black keys. */
const KEYS: Record<string, number> = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 }
const down = new Map<string, number>()
let velocity = 100

/** Handlers other parts of the UI register for Delete / select-all etc. */
export const shortcuts: { onDelete: (() => boolean) | null; onDuplicate: (() => boolean) | null } = { onDelete: null, onDuplicate: null }

function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

function instTrack(): string | null {
  const t = store.track(ui.state.selTrack)
  return t && t.kind === 'inst' ? t.id : null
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
    if (e.repeat) return
    if (k === 'r') return void host.record()
    if (k === 'm') return store.update((p) => void (p.metro = !p.metro), { undo: false })
    if (k === 'z') return ui.set({ octave: Math.max(0, ui.state.octave - 1) })
    if (k === 'x') return ui.set({ octave: Math.min(8, ui.state.octave + 1) })
    if (k === 'c') return void (velocity = Math.max(20, velocity - 20))
    if (k === 'v') return void (velocity = Math.min(127, velocity + 20))
    const off = KEYS[k]
    if (off !== undefined && !down.has(k)) {
      const note = (ui.state.octave + 1) * 12 + off
      down.set(k, note)
      host.noteOn(instTrack(), note, velocity)
    }
  })
  window.addEventListener('keyup', (e) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    const note = down.get(k)
    if (note !== undefined) {
      down.delete(k)
      host.noteOff(instTrack(), note)
    }
  })
  window.addEventListener('blur', () => {
    for (const note of down.values()) host.noteOff(instTrack(), note)
    down.clear()
  })
}
