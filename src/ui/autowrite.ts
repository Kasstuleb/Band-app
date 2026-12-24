/**
 * "Record moves": while the song plays, a knob or fader that is moved writes
 * what it does into that control's automation lane.
 */
import { host } from '../audio/host'
import { moved } from '../audio/midi'
import { writePoint } from '../core/autowrite'
import { gainToFader, uid } from '../core/time'
import type { ID } from '../core/types'
import { toNorm } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { store } from '../state/store'
import { ui } from '../state/ui'

interface Move {
  trackId: ID
  target: string
  /** undo key of the edit that moves the control, so the lane and the control undo together */
  key: string
  v: number
  /** beat of the last write, null before the first */
  last: number | null
  /** when the control last moved, ms */
  movedAt: number
  /** a finger or the mouse was down when it moved */
  held: boolean
}

const moves = new Map<string, Move>()
let timer = 0
let pressed = false

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => void (pressed = true), true)
  const up = () => void (pressed = false)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  window.addEventListener('blur', up)
}

/** How far ahead of the playhead a written value is held, in beats: a little more than the time between two writes. */
const ahead = () => (0.16 * store.project.bpm) / 60

function write(m: Move) {
  const now = host.now()
  const from = m.last !== null && now < m.last ? null : m.last
  store.update(
    (p) => {
      const lane = p.tracks.find((t) => t.id === m.trackId)?.auto.find((a) => a.target === m.target)
      if (lane) lane.points = writePoint(lane.points, from, now, m.v, ahead())
    },
    { key: m.key },
  )
  m.last = now
}

function tick() {
  const t = performance.now()
  for (const [k, m] of moves) {
    const going = host.playing && ui.state.autoWrite && ((m.held && pressed) || t - m.movedAt < 350)
    if (!going) {
      moves.delete(k)
      continue
    }
    // While the control is moving, its own moves do the writing, and the lane runs straight from one to the next.
    // These extra writes are for a control that is held still: they keep what was there from coming back under it.
    if (t - m.movedAt >= 110) write(m)
  }
  if (!moves.size) {
    window.clearInterval(timer)
    timer = 0
  }
}

/** True while moves are being written: the song is playing and the switch is on. */
export const writingMoves = () => ui.state.autoWrite && host.playing

/**
 * A control was moved. `target` is a lane target ('mix:vol', `${pluginId}:${paramId}`),
 * `v` its new value 0..1, `before` the value it had, and `key` the undo key of the edit.
 * Call it right after the edit itself.
 */
export function recordMove(trackId: ID, target: string, v: number, before: number, key: string) {
  if (!writingMoves()) return
  const t = store.track(trackId)
  if (!t) return
  const k = trackId + '|' + target
  let m = moves.get(k)
  if (!m) {
    let lane = t.auto.find((a) => a.target === target)
    if (!lane) {
      const made = { id: uid(), target, on: true, points: [{ t: 0, v: Math.min(1, Math.max(0, before)) }] }
      lane = made
      store.update((p) => void p.tracks.find((x) => x.id === trackId)?.auto.push(made), { key })
    } else if (!lane.on) {
      const id = lane.id
      store.update((p) => void (p.tracks.find((x) => x.id === trackId)!.auto.find((a) => a.id === id)!.on = true), { key })
    }
    // show the lane that is being written, so the move can be seen landing
    if (ui.state.autoLane[trackId] !== lane.id) ui.set({ autoLane: { ...ui.state.autoLane, [trackId]: lane.id } })
    m = { trackId, target, key, v, last: null, movedAt: 0, held: false }
    moves.set(k, m)
  }
  m.v = v
  m.key = key
  m.movedAt = performance.now()
  m.held = pressed
  write(m)
  if (!timer) timer = window.setInterval(tick, 50)
}

/** Switch "Record moves" on or off. */
export function toggleAutoWrite(on = !ui.state.autoWrite) {
  ui.set({ autoWrite: on })
  if (on) ui.toast('Recording moves: press play, then move a knob or a fader')
  else moves.clear()
}

// a linked MIDI controller records the same way as a move on screen
moved.before = (trackId, pluginId, paramId) => {
  const t = store.track(trackId)
  if (!t) return null
  if (pluginId === 'mix') return paramId === 'vol' ? gainToFader(t.vol) : paramId === 'pan' ? (t.pan + 1) / 2 : null
  const pl = [t.inst, ...t.fx].find((x) => x && x.id === pluginId)
  const d = pl && getPlugin(pl.type)?.params.find((x) => x.id === paramId)
  return pl && d && !d.opts ? toNorm(d, pl.params[paramId] ?? d.def) : null
}
moved.record = recordMove
