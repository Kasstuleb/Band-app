import { useEffect, useRef, useState } from 'react'
import { host } from '../audio/host'
import { shortcuts } from '../audio/keyboard'
import { anyClip, quantizeNotes } from '../core/ops'
import { barBeats, DRUM_NOTES, noteName, snapTo, uid } from '../core/time'
import { drumNames } from '../core/drumkit'
import { funBoard } from '../core/playable'
import type { MidiClip, Note, Track } from '../core/types'
import { store, useProject } from '../state/store'
import { ui } from '../state/ui'
import { clipboard, deleteSelectedClip } from './actions'
import { key, openMenu, type CtxItem } from './ContextMenu'
import { Icon, IconBtn, Seg, useFrame } from './controls'
import { useFold } from './fold'
import { moveMusic } from './Move'

const KEY_W = 58
const RULER_H = 22
/** The height of the velocity lane. A phone on its side has so little height that the lane gives some to the notes. */
const velH = () => (ui.state.phone === 'land' ? 40 : 62)
/** The height of one note's row. Taller on a phone, where the note is found with a fingertip. */
const ROW = ui.state.phone ? 24 : 17
const GRIDS: [string, number][] = [
  ['1/4', 1],
  ['1/8', 0.5],
  ['1/16', 0.25],
  ['1/32', 0.125],
  ['1/8 triplet', 1 / 3],
  ['1/16 triplet', 1 / 6],
]
const BLACK = [false, true, false, true, false, false, true, false, true, false, true, false]
/** Copied notes, with times measured from the first one. Shared by every region. */
let copiedNotes: Omit<Note, 'id'>[] = []

type Gesture =
  | { k: 'move' | 'resize'; x0: number; y0: number; orig: Map<string, Note>; anchor: string; moved: boolean; created: boolean; key: string }
  | { k: 'marquee'; x0: number; y0: number; x1: number; y1: number }
  | { k: 'vel' }
  | { k: 'keys'; y0: number; scroll0: number; note: number; moved: boolean }
  /** x0, y0: the middle of the fingers when the view was at sx, sy */
  | { k: 'pan'; x0: number; y0: number; sx: number; sy: number }
  | { k: 'seek' }

/** The middle of the fingers on the canvas, along one side. */
const mid = (ps: { x: number; y: number }[], side: 'x' | 'y') => ps.reduce((a, p) => a + p[side], 0) / ps.length

export function PianoRoll({ clipKey, track }: { clipKey: string; track: Track }) {
  const clip = useProject((p) => {
    const c = anyClip(p, clipKey)?.clip
    return c && c.kind === 'midi' ? c : null
  })
  const sigNum = useProject((p) => p.sigNum)
  const sigDen = useProject((p) => p.sigDen)
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const [tool, setTool] = useState<'draw' | 'select'>('draw')
  const fold = useFold()
  const [grid, setGrid] = useState(0.25)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const view = useRef({ sx: 0, sy: 127 - 84, ppb: 72, w: 600, h: 300, dirty: true, lastLen: 0.25, lastVel: 100 })
  const gest = useRef<Gesture | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  /** notes held on this track, on the keys at the left or on any other keyboard: their keys are lit */
  const lit = useRef(new Set<number>())
  const selRef = useRef(sel)
  selRef.current = sel
  const clipRef = useRef<MidiClip | null>(clip)
  clipRef.current = clip
  // the Fun box has a sound on each key too: its rows carry the names of the sounds, like the rows of a drum machine
  const fun = funBoard(track.inst)
  const isDrum = track.inst?.type === 'drums' || !!fun
  const rowNotes = fun ? fun.map((p) => p.note) : DRUM_NOTES
  const rowNames = () => (fun ? fun.map((p) => p.label) : drumNames(track.inst?.data, track.inst?.params))
  const bar = (sigNum * 4) / sigDen

  const edit = (fn: (c: MidiClip) => void, key?: string) =>
    store.update(
      (p) => {
        const c = anyClip(p, clipKey)?.clip
        if (c && c.kind === 'midi') fn(c)
      },
      { key },
    )

  // centre the view on the notes when another region is opened
  useEffect(() => {
    const c = clipRef.current
    const v = view.current
    if (c && c.notes.length) {
      let lo = 127
      let hi = 0
      for (const n of c.notes) {
        lo = Math.min(lo, n.pitch)
        hi = Math.max(hi, n.pitch)
      }
      const rows = Math.max(4, Math.floor((v.h - RULER_H - velH()) / ROW))
      v.sy = Math.min(127 - rows + 1, Math.max(0, 127 - Math.round((lo + hi) / 2) - Math.floor(rows / 2)))
    } else if (isDrum) v.sy = 127 - 58
    v.sx = 0
    v.dirty = true
    setSel(new Set())
  }, [clipKey, isDrum])

  useEffect(() => {
    view.current.dirty = true
  }, [clip, sel, grid, tool])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const v = view.current
      v.w = el.clientWidth
      v.h = el.clientHeight
      v.dirty = true
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const on = lit.current
    const heard = (id: string, note: number, down: boolean) => {
      if (id !== track.id) return
      if (down) on.add(note)
      else on.delete(note)
      view.current.dirty = true
    }
    const dark = () => {
      on.clear()
      view.current.dirty = true
    }
    host.onNote.add(heard)
    host.onPanic.push(dark)
    return () => {
      // another region, another track or the editor closed: a key still held here must not go on sounding
      const gs = gest.current
      if (gs?.k === 'keys') {
        endKey(gs)
        gest.current = null
      }
      host.onNote.delete(heard)
      host.onPanic = host.onPanic.filter((f) => f !== dark)
      on.clear()
    }
  }, [clipKey, track.id])

  const gridRef = useRef(grid)
  gridRef.current = grid
  const chosen = () => {
    const s = selRef.current
    return (clipRef.current?.notes ?? []).filter((n) => s.has(n.id))
  }
  const deleteNotes = () => {
    const s = selRef.current
    if (!s.size) return false
    edit((c) => void (c.notes = c.notes.filter((n) => !s.has(n.id))))
    setSel(new Set())
    return true
  }
  const copyNotes = () => {
    const ns = chosen()
    if (!ns.length) return false
    const t0 = Math.min(...ns.map((n) => n.start))
    copiedNotes = ns.map((n) => ({ start: n.start - t0, len: n.len, pitch: n.pitch, vel: n.vel, ...(n.hand ? { hand: n.hand } : {}) }))
    clipboard.kind = 'notes'
    ui.toast(`Copied ${ns.length} note${ns.length === 1 ? '' : 's'}`)
    return true
  }
  /** Paste at a beat inside the region: the given one, else the playhead if it is over this region, else the left edge of the view. */
  const pasteNotes = (at?: number) => {
    const c = clipRef.current
    if (!c || !copiedNotes.length) return false
    let t = at
    if (t === undefined) {
      const ph = clipKey.startsWith('slot:') ? -1 : host.now() - c.start
      t = ph >= 0 && ph < c.len ? ph : view.current.sx
    }
    const g = gridRef.current
    t = Math.max(0, Math.floor(t / g + 1e-6) * g)
    const made: Note[] = copiedNotes.map((n) => ({ id: uid(), start: t! + n.start, len: n.len, pitch: n.pitch, vel: n.vel, ...(n.hand ? { hand: n.hand } : {}) })).filter((n) => n.start < c.len)
    if (!made.length) return false
    edit((x) => {
      x.notes.push(...made)
      x.notes.sort((a, b) => a.start - b.start)
    })
    setSel(new Set(made.map((n) => n.id)))
    return true
  }
  /** Repeat the selected notes straight after themselves. */
  const duplicateNotes = () => {
    const c = clipRef.current
    const ns = chosen()
    if (!c || !ns.length) return false
    const g = gridRef.current
    const t0 = Math.min(...ns.map((n) => n.start))
    const t1 = Math.max(...ns.map((n) => n.start + n.len))
    const span = Math.max(g, Math.ceil((t1 - t0) / g - 1e-6) * g)
    const made: Note[] = ns.map((n) => ({ ...n, id: uid(), start: n.start + span })).filter((n) => n.start < c.len)
    if (!made.length) return false
    edit((x) => {
      x.notes.push(...made)
      x.notes.sort((a, b) => a.start - b.start)
    })
    setSel(new Set(made.map((n) => n.id)))
    return true
  }
  /** Move the selected notes: steps of the grid sideways, semitones up or down. */
  const nudge = (beats: number, semis: number) => {
    const s = selRef.current
    if (!s.size) return false
    // a chord keeps its shape: when one of the notes cannot go that far, none of them do
    if (semis && chosen().some((n) => n.pitch + semis < 0 || n.pitch + semis > 127)) return true
    edit((c) => {
      for (const n of c.notes) {
        if (!s.has(n.id)) continue
        n.start = Math.max(0, Math.min(c.len - 0.01, n.start + beats))
        n.pitch = Math.max(0, Math.min(127, n.pitch + semis))
      }
      c.notes.sort((a, b) => a.start - b.start)
    }, 'pr-nudge')
    return true
  }

  /** Bring the selected notes up or down, or every note in the region when none are selected. The view goes along. */
  const shift = (semis: number) => {
    if (selRef.current.size) return nudge(0, semis)
    if (!moveMusic('region', { semis }, clipKey, true)) return true
    view.current.sy -= semis
    clampView()
    return true
  }

  // While the piano roll is open, the editing keys work on its notes. With no
  // notes selected they fall back to the region, as before.
  useEffect(() => {
    const prev = { ...shortcuts }
    shortcuts.onDelete = () => deleteNotes() || deleteSelectedClip()
    shortcuts.onCopy = () => copyNotes() || (prev.onCopy?.() ?? false)
    shortcuts.onCut = () => {
      if (!selRef.current.size) return prev.onCut?.() ?? false
      copyNotes()
      return deleteNotes()
    }
    shortcuts.onPaste = () => (clipboard.kind === 'notes' ? pasteNotes() : (prev.onPaste?.() ?? false))
    shortcuts.onDuplicate = () => duplicateNotes() || (prev.onDuplicate?.() ?? false)
    shortcuts.onSelectAll = () => {
      setSel(new Set((clipRef.current?.notes ?? []).map((n) => n.id)))
      return true
    }
    shortcuts.onNudge = (dx, dy, big) => nudge(dx * gridRef.current, dy * (big ? 12 : 1)) || (prev.onNudge?.(dx, dy, big) ?? false)
    shortcuts.onTranspose = (dy, big) => shift(dy * (big ? 12 : 1))
    return () => {
      Object.assign(shortcuts, prev)
    }
  }, [clipKey])

  /** Right-click: on a note, what can be done with the selection; elsewhere, paste and select all. */
  const onMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const cl = clipRef.current
    if (!cl) return
    const r = cv.current!.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    if (x < KEY_W || y < RULER_H || y >= view.current.h - velH()) return
    const h = hit(x, y)
    const g = gridRef.current
    if (h) {
      if (!selRef.current.has(h.n.id)) {
        const s = new Set([h.n.id])
        selRef.current = s
        setSel(s)
      }
      const n = selRef.current.size
      const items: CtxItem[] = [
        { label: 'Duplicate', icon: 'copy', hint: key('D'), onClick: duplicateNotes },
        { label: 'Copy', hint: key('C'), onClick: copyNotes },
        {
          label: 'Cut',
          hint: key('X'),
          onClick: () => {
            copyNotes()
            deleteNotes()
          },
        },
        { label: 'Move onto the grid', sep: true, onClick: () => edit((c) => quantizeNotes(c.notes, g, selRef.current)) },
        { label: 'Up an octave', hint: '⇧↑', onClick: () => nudge(0, 12) },
        { label: 'Down an octave', hint: '⇧↓', onClick: () => nudge(0, -12) },
        // what a finger, a pen or the pitch wheel did while the note was recorded
        ...(cl.notes.some((x) => selRef.current.has(x.id) && x.hand)
          ? [{ label: 'Take out slides and swells', onClick: () => edit((c) => c.notes.forEach((x) => void (selRef.current.has(x.id) && delete x.hand))) }]
          : []),
        { label: 'Delete', icon: 'trash', hint: '⌫', danger: true, sep: true, onClick: deleteNotes },
      ]
      openMenu(e, items, n === 1 ? (isDrum ? (rowNames()[rowNotes.indexOf(h.n.pitch)] ?? noteName(h.n.pitch)) : noteName(h.n.pitch)) : `${n} notes`)
      return
    }
    const at = beatAt(x)
    openMenu(e, [
      { label: 'Paste', hint: key('V'), disabled: !copiedNotes.length, onClick: () => pasteNotes(at) },
      { label: 'Select all', hint: key('A'), disabled: !cl.notes.length, onClick: () => setSel(new Set(cl.notes.map((n) => n.id))) },
      { label: 'Move up or down…', icon: 'updown', sep: true, disabled: isDrum || !cl.notes.length, onClick: () => ui.set({ dialog: 'move', moveScope: 'region' }) },
      { label: 'Move every note onto the grid', disabled: !cl.notes.length, onClick: () => edit((c) => quantizeNotes(c.notes, g, null)) },
    ])
  }

  const xOf = (beat: number) => KEY_W + (beat - view.current.sx) * view.current.ppb
  const yOf = (pitch: number) => RULER_H + (127 - pitch - view.current.sy) * ROW
  const beatAt = (x: number) => (x - KEY_W) / view.current.ppb + view.current.sx
  const pitchAt = (y: number) => 127 - view.current.sy - Math.floor((y - RULER_H) / ROW)
  const clampView = () => {
    const v = view.current
    const rows = Math.floor((v.h - RULER_H - velH()) / ROW)
    v.sy = Math.min(Math.max(0, 128 - rows), Math.max(0, v.sy))
    v.sx = Math.max(0, v.sx)
    v.dirty = true
  }

  useFrame(() => {
    const v = view.current
    const c = cv.current
    const cl = clipRef.current
    if (!c || !cl) return
    if (!v.dirty && !host.playing) return
    v.dirty = false
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (c.width !== Math.round(v.w * dpr) || c.height !== Math.round(v.h * dpr)) {
      c.width = Math.round(v.w * dpr)
      c.height = Math.round(v.h * dpr)
    }
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const css = getComputedStyle(c)
    const col = (n: string) => css.getPropertyValue(n).trim()
    const W = v.w
    const H = v.h
    const gridB = H - velH()
    g.fillStyle = col('--ink')
    g.fillRect(0, 0, W, H)
    // rows
    for (let p = 127 - Math.floor(v.sy); p >= 0; p--) {
      const y = yOf(p)
      if (y > gridB) break
      const drumRow = isDrum && rowNotes.includes(p)
      g.fillStyle = isDrum ? (drumRow ? col('--panel-2') : col('--ink')) : BLACK[p % 12] ? col('--ink') : col('--panel')
      g.fillRect(KEY_W, y, W - KEY_W, ROW - 1)
    }
    // beyond the end of the region
    const endX = xOf(cl.len)
    if (endX < W) {
      g.fillStyle = 'rgba(0,0,0,0.32)'
      g.fillRect(Math.max(KEY_W, endX), RULER_H, W - endX, gridB - RULER_H)
    }
    // vertical grid lines
    const step = v.ppb * grid >= 9 ? grid : v.ppb >= 9 ? 1 : bar
    const b0 = Math.floor(v.sx / step) * step
    for (let b = b0; xOf(b) < W; b += step) {
      const x = Math.round(xOf(b)) + 0.5
      if (x < KEY_W) continue
      const onBar = Math.abs(b / bar - Math.round(b / bar)) < 1e-6
      const onBeat = Math.abs(b - Math.round(b)) < 1e-6
      g.strokeStyle = onBar ? col('--line-strong') : onBeat ? col('--line') : col('--line-soft')
      g.beginPath()
      g.moveTo(x, RULER_H)
      g.lineTo(x, H)
      g.stroke()
    }
    // notes
    const accent = track.color
    g.font = '11px ' + css.fontFamily
    for (const n of cl.notes) {
      const x = xOf(n.start)
      const w = Math.max(3, n.len * v.ppb - 1)
      const y = yOf(n.pitch)
      if (x + w < KEY_W || x > W || y < RULER_H - ROW || y > gridB) continue
      const selected = sel.has(n.id)
      g.globalAlpha = 0.45 + (n.vel / 127) * 0.55
      g.fillStyle = accent
      g.beginPath()
      g.roundRect(x, y + 1, w, ROW - 3, 3)
      g.fill()
      g.globalAlpha = 1
      if (selected) {
        g.strokeStyle = '#fff'
        g.lineWidth = 2
        g.stroke()
        g.lineWidth = 1
      }
      // a slide or a bend that was played: the way the pitch went
      const hand = n.hand
      if (hand && hand.some((v, i) => i % 3 === 1 && v !== 0)) {
        g.strokeStyle = col('--text')
        g.lineWidth = 1.5
        g.beginPath()
        let at = y + ROW / 2 - 0.5
        g.moveTo(x, at)
        for (let i = 0; i < hand.length && hand[i] < n.len; i += 3) {
          if (hand[i + 2] < 0) continue
          g.lineTo(x + hand[i] * v.ppb, at)
          at = y + (0.5 - hand[i + 1]) * ROW - 0.5
          g.lineTo(x + hand[i] * v.ppb, at)
        }
        g.lineTo(x + w, at)
        g.stroke()
        g.lineWidth = 1
      }
    }
    // marquee
    const gs = gest.current
    if (gs && gs.k === 'marquee') {
      g.strokeStyle = col('--text')
      g.setLineDash([4, 3])
      g.strokeRect(Math.min(gs.x0, gs.x1) + 0.5, Math.min(gs.y0, gs.y1) + 0.5, Math.abs(gs.x1 - gs.x0), Math.abs(gs.y1 - gs.y0))
      g.setLineDash([])
    }
    // velocity lane
    g.fillStyle = col('--panel')
    g.fillRect(KEY_W, gridB, W - KEY_W, velH())
    g.strokeStyle = col('--line-strong')
    g.beginPath()
    g.moveTo(0, gridB + 0.5)
    g.lineTo(W, gridB + 0.5)
    g.stroke()
    for (const n of cl.notes) {
      const x = xOf(n.start)
      if (x < KEY_W || x > W) continue
      const h = (n.vel / 127) * (velH() - 10)
      g.fillStyle = sel.has(n.id) ? '#fff' : accent
      g.fillRect(x, H - h - 2, 5, h)
    }
    // keys
    g.fillStyle = col('--panel')
    g.fillRect(0, 0, KEY_W, H)
    const drums = isDrum ? rowNames() : []
    for (let p = 127 - Math.floor(v.sy); p >= 0; p--) {
      const y = yOf(p)
      if (y > gridB) break
      const black = BLACK[p % 12]
      const di = rowNotes.indexOf(p)
      if (isDrum) {
        const down = di >= 0 && lit.current.has(p)
        g.fillStyle = down ? track.color : di >= 0 ? col('--panel-3') : col('--panel')
        g.fillRect(0, y, KEY_W - 1, ROW - 1)
        if (di >= 0) {
          g.fillStyle = down ? col('--on-c') : col('--text')
          g.fillText(drums[di].replace('Closed ', 'Cl ').replace('Open ', 'Op '), 4, y + ROW - 5, KEY_W - 6)
        }
      } else {
        const down = lit.current.has(p)
        g.fillStyle = down ? track.color : black ? '#15131a' : '#e9e4dc'
        g.fillRect(0, y, black ? KEY_W * 0.62 : KEY_W - 1, ROW - 1)
        if (p % 12 === 0) {
          g.fillStyle = down ? col('--on-c') : '#3a3542'
          g.fillText(noteName(p), KEY_W - 24, y + ROW - 5)
        }
      }
    }
    g.fillStyle = col('--panel')
    g.fillRect(0, gridB + 1, KEY_W, velH())
    g.fillStyle = col('--muted')
    g.fillText('Velocity', 6, gridB + 16)
    // ruler
    g.fillStyle = col('--panel-2')
    g.fillRect(0, 0, W, RULER_H)
    g.fillStyle = col('--muted')
    const lab = Math.max(1, Math.ceil(40 / (bar * v.ppb)))
    for (let k = Math.floor(v.sx / bar); xOf(k * bar) < W; k++) {
      const x = xOf(k * bar)
      if (x < KEY_W - 2 || k % lab) continue
      g.fillText(String(k + 1), x + 4, 15)
      g.fillRect(Math.round(x), 0, 1, RULER_H)
    }
    // playhead
    const f = anyClip(store.project, clipKey)
    if (f && host.playing) {
      let rel = host.now() - (clipKey.startsWith('slot:') ? 0 : cl.start)
      if (clipKey.startsWith('slot:')) rel %= cl.len
      else if (cl.loop > 0 && rel >= 0 && rel < cl.len) rel %= cl.loop
      const x = xOf(rel)
      if (rel >= 0 && rel <= cl.len && x >= KEY_W && x < W) {
        g.fillStyle = col('--play')
        g.fillRect(Math.round(x), 0, 2, H)
      }
    }
  })

  const hit = (x: number, y: number): { n: Note; edge: boolean } | null => {
    const cl = clipRef.current
    if (!cl) return null
    for (let i = cl.notes.length - 1; i >= 0; i--) {
      const n = cl.notes[i]
      const nx = xOf(n.start)
      const w = Math.max(6, n.len * view.current.ppb)
      const ny = yOf(n.pitch)
      if (x >= nx - 2 && x <= nx + w + 3 && y >= ny && y < ny + ROW) return { n, edge: x > nx + w - Math.min(12, w * 0.4) }
    }
    return null
  }

  const setVelAt = (x: number, y: number) => {
    const v = view.current
    const vel = Math.max(1, Math.min(127, Math.round(((v.h - 2 - y) / (velH() - 10)) * 127)))
    const s = selRef.current
    edit((c) => {
      for (const n of c.notes) {
        const nx = xOf(n.start)
        if (Math.abs(x - nx - 2) < 9 && (!s.size || s.has(n.id))) n.vel = vel
      }
    }, 'pr-vel')
    v.lastVel = vel
  }

  const lastTap = useRef({ t: 0, id: '' })

  /** Let go of the key at the left that a gesture holds down, once. */
  const endKey = (gs: Extract<Gesture, { k: 'keys' }>) => {
    if (gs.note >= 0) host.noteOff(track.id, gs.note)
    gs.note = -1
  }
  /** Scroll with the fingers that are down now, from where the view is now. */
  const startPan = () => {
    const ps = [...pointers.current.values()]
    gest.current = { k: 'pan', x0: mid(ps, 'x'), y0: mid(ps, 'y'), sx: view.current.sx, sy: view.current.sy }
  }

  /** Put the playhead where the finger is, on the grid; a finger that rests, or stays on its line, does not start the notes over. */
  const seekTo = (x: number, first = false) => {
    if (clipKey.startsWith('slot:') || !clipRef.current) return
    const at = clipRef.current.start + Math.max(0, snapTo(beatAt(x), grid))
    if (!first && at === seekAt.current) return
    seekAt.current = at
    host.seek(at)
  }
  const seekAt = useRef(-1)

  const onDown = (e: React.PointerEvent) => {
    const cl = clipRef.current
    if (!cl) return
    const r = cv.current!.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    const v = view.current
    if (e.button === 2) return // the right button opens the menu, it does not draw
    cv.current!.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x, y })
    if (pointers.current.size === 2) {
      // second finger: abandon the edit and pan instead
      const gs = gest.current
      if (gs?.k === 'keys') endKey(gs)
      if (gs && (gs.k === 'move' || gs.k === 'resize') && (gs.created || gs.moved)) {
        store.undo()
        // a slow drag is more than one step back: whatever is left of it goes too
        edit((c) => {
          if (gs.created) c.notes = c.notes.filter((n) => !gs.orig.has(n.id))
          else for (const n of c.notes) Object.assign(n, gs.orig.get(n.id))
          c.notes.sort((a, b) => a.start - b.start)
        })
      }
      startPan()
      return
    }
    if (pointers.current.size > 2) return startPan()
    const gridB = v.h - velH()
    if (y < RULER_H) {
      seekTo(x, true)
      gest.current = { k: 'seek' }
      return
    }
    if (x < KEY_W) {
      const note = pitchAt(y)
      if (y < gridB) host.noteOn(track.id, note, 100)
      gest.current = { k: 'keys', y0: y, scroll0: v.sy, note: y < gridB && note >= 0 && note <= 127 ? note : -1, moved: false }
      return
    }
    if (y >= gridB) {
      gest.current = { k: 'vel' }
      setVelAt(x, y)
      return
    }
    const h = hit(x, y)
    if (h) {
      const now = performance.now()
      if (now - lastTap.current.t < 330 && lastTap.current.id === h.n.id) {
        edit((c) => void (c.notes = c.notes.filter((n) => n.id !== h.n.id)))
        setSel(new Set())
        lastTap.current.t = 0
        return
      }
      lastTap.current = { t: now, id: h.n.id }
      let s = selRef.current
      if (!s.has(h.n.id)) {
        s = e.shiftKey ? new Set([...s, h.n.id]) : new Set([h.n.id])
        setSel(s)
      }
      const orig = new Map<string, Note>()
      for (const n of cl.notes) if (s.has(n.id)) orig.set(n.id, { ...n })
      v.lastLen = h.n.len
      host.tapNote(track.id, h.n.pitch, h.n.vel)
      gest.current = { k: h.edge ? 'resize' : 'move', x0: x, y0: y, orig, anchor: h.n.id, moved: false, created: false, key: h.edge ? 'pr-size' : 'pr-move' }
      return
    }
    if (tool === 'draw') {
      const start = Math.max(0, Math.floor(beatAt(x) / grid + 1e-6) * grid)
      const pitch = Math.max(0, Math.min(127, pitchAt(y)))
      const n: Note = { id: uid(), start, len: v.lastLen, pitch, vel: v.lastVel }
      edit((c) => {
        c.notes.push(n)
        c.notes.sort((a, b) => a.start - b.start)
      }, 'pr-new')
      setSel(new Set([n.id]))
      host.tapNote(track.id, pitch, n.vel)
      gest.current = { k: 'resize', x0: x, y0: y, orig: new Map([[n.id, n]]), anchor: n.id, moved: false, created: true, key: 'pr-new' }
    } else {
      if (!e.shiftKey) setSel(new Set())
      gest.current = { k: 'marquee', x0: x, y0: y, x1: x, y1: y }
    }
  }

  const onMove = (e: React.PointerEvent) => {
    const gs = gest.current
    const cl = clipRef.current
    if (!gs || !cl || !pointers.current.has(e.pointerId)) return
    const r = cv.current!.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    const v = view.current
    pointers.current.set(e.pointerId, { x, y })
    if (gs.k === 'pan') {
      const ps = [...pointers.current.values()]
      v.sx = gs.sx - (mid(ps, 'x') - gs.x0) / v.ppb
      v.sy = gs.sy - (mid(ps, 'y') - gs.y0) / ROW
      clampView()
    } else if (gs.k === 'keys') {
      if (Math.abs(y - gs.y0) > 8) {
        endKey(gs)
        gs.moved = true
        v.sy = gs.scroll0 - (y - gs.y0) / ROW
        clampView()
      }
    } else if (gs.k === 'vel') setVelAt(x, y)
    else if (gs.k === 'seek') {
      seekTo(x)
    } else if (gs.k === 'marquee') {
      gs.x1 = x
      gs.y1 = y
      const bA = beatAt(Math.min(gs.x0, x))
      const bB = beatAt(Math.max(gs.x0, x))
      const pHi = pitchAt(Math.min(gs.y0, y))
      const pLo = pitchAt(Math.max(gs.y0, y))
      const s = new Set<string>()
      for (const n of cl.notes) if (n.start < bB && n.start + n.len > bA && n.pitch <= pHi && n.pitch >= pLo) s.add(n.id)
      setSel(s)
      v.dirty = true
    } else {
      // a fingertip rolls a little as it taps: that must not make the note longer, and every note drawn after it too
      const slop = e.pointerType === 'mouse' ? 4 : 12
      if (!gs.moved && Math.abs(x - gs.x0) < slop && Math.abs(y - gs.y0) < slop) return
      gs.moved = true
      const db = (x - gs.x0) / v.ppb
      const dp = -Math.round((y - gs.y0) / ROW)
      const a = gs.orig.get(gs.anchor)!
      if (gs.k === 'move') {
        const shift = snapTo(a.start + db, grid) - a.start
        edit((c) => {
          for (const n of c.notes) {
            const o = gs.orig.get(n.id)
            if (!o) continue
            n.start = Math.max(0, o.start + shift)
            n.pitch = Math.max(0, Math.min(127, o.pitch + dp))
          }
        }, gs.key)
      } else {
        const want = Math.max(grid / 2, snapTo(a.start + a.len + db, grid) - a.start)
        const delta = want - a.len
        edit((c) => {
          for (const n of c.notes) {
            const o = gs.orig.get(n.id)
            if (o) n.len = Math.max(grid / 2, o.len + delta)
          }
        }, gs.key)
        v.lastLen = want
      }
    }
  }

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    const gs = gest.current
    if (!gs) return
    if (gs.k === 'keys') endKey(gs)
    if (gs.k === 'pan' && pointers.current.size > 0) return startPan()
    gest.current = null
    view.current.dirty = true
    if (gs.k === 'move' || gs.k === 'resize' || gs.k === 'vel') {
      // keep notes sorted and grow the region to hold them
      store.update(
        (p) => {
          const c = anyClip(p, clipKey)?.clip
          if (!c || c.kind !== 'midi') return
          c.notes.sort((a, b) => a.start - b.start)
          let end = 0
          for (const n of c.notes) end = Math.max(end, n.start + n.len)
          const b = barBeats(p)
          if (end > c.len + 1e-6 && c.loop <= 0) c.len = Math.ceil(end / b - 1e-6) * b
        },
        { key: gs.k === 'vel' ? 'pr-vel' : gs.key },
      )
      store.commit()
    }
  }

  const onWheel = (e: React.WheelEvent) => {
    const v = view.current
    if (e.ctrlKey || e.metaKey) {
      const r = cv.current!.getBoundingClientRect()
      const at = beatAt(e.clientX - r.left)
      v.ppb = Math.min(400, Math.max(12, v.ppb * Math.exp(-Math.max(-30, Math.min(30, e.deltaY)) * 0.01)))
      v.sx = at - (e.clientX - r.left - KEY_W) / v.ppb
    } else {
      v.sx += (e.shiftKey ? e.deltaY : e.deltaX) / v.ppb
      if (!e.shiftKey) v.sy += e.deltaY / ROW
    }
    clampView()
  }

  if (!clip) return null
  return (
    <div className="pr">
      <div className={`toolbar${fold.cls}`}>
        <Seg
          label="Tool"
          value={tool}
          onChange={setTool}
          options={[
            { v: 'draw', label: 'Draw', title: 'Tap to add notes, drag to move or stretch them' },
            { v: 'select', label: 'Select', title: 'Drag a box around notes' },
          ]}
        />
        <label className="field">
          <span>Grid</span>
          <select value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
            {GRIDS.map(([l, g]) => (
              <option key={l} value={g}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn small tb-x"
          title="Move note starts onto the grid (selected notes, or all)"
          onClick={() => edit((c) => quantizeNotes(c.notes, grid, sel.size ? sel : null))}
        >
          Quantize
        </button>
        <button type="button" className="btn small tb-x" onClick={() => setSel(new Set(clip.notes.map((n) => n.id)))}>
          Select all
        </button>
        {isDrum ? null : (
          <span className="shift tb-x" role="group" aria-label={sel.size ? 'Move the selected notes up or down' : 'Move every note up or down'}>
            <span className="shift-name">{sel.size ? 'Selected' : 'All notes'}</span>
            <button type="button" className="btn small" title="Down an octave (Alt + Shift + down)" aria-label="Down an octave" disabled={!clip.notes.length} onClick={() => shift(-12)}>
              −8ve
            </button>
            <button type="button" className="btn small" title="Down a half step (Alt + down)" aria-label="Down a half step" disabled={!clip.notes.length} onClick={() => shift(-1)}>
              <Icon n="down" size={16} />
            </button>
            <button type="button" className="btn small" title="Up a half step (Alt + up)" aria-label="Up a half step" disabled={!clip.notes.length} onClick={() => shift(1)}>
              <Icon n="up" size={16} />
            </button>
            <button type="button" className="btn small" title="Up an octave (Alt + Shift + up)" aria-label="Up an octave" disabled={!clip.notes.length} onClick={() => shift(12)}>
              +8ve
            </button>
          </span>
        )}
        <IconBtn
          icon="trash"
          label="Delete selected notes"
          disabled={!sel.size}
          onClick={() => {
            edit((c) => void (c.notes = c.notes.filter((n) => !sel.has(n.id))))
            setSel(new Set())
          }}
        />
        <span className="grow" />
        <span className="hint">{clip.notes.length} {clip.notes.length === 1 ? 'note' : 'notes'}. Double-tap a note to delete it. Two fingers or the wheel to scroll.</span>
        <IconBtn icon="minus" label="Zoom out" className="tb-xp" onClick={() => ((view.current.ppb = Math.max(12, view.current.ppb / 1.3)), clampView())} />
        <IconBtn icon="plus" label="Zoom in" className="tb-xp" onClick={() => ((view.current.ppb = Math.min(400, view.current.ppb * 1.3)), clampView())} />
        {fold.btn}
      </div>
      <div className="pr-body" ref={wrap}>
        <canvas
          ref={cv}
          role="img"
          aria-label={`Piano roll of ${clip.name}: ${clip.notes.length} ${clip.notes.length === 1 ? 'note' : 'notes'}. Tap to draw a note, drag to move it, drag its end to resize it.`}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} onContextMenu={onMenu} />
      </div>
    </div>
  )
}
