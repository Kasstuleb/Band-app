import { mixColors } from '../core/factory'
import { clipFades, clipGain, gainText } from '../core/fades'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { host, PEAK_BUCKET } from '../audio/host'
import { compatible, findClip, setClipBeats, timelineBeats } from '../core/ops'
import { movable } from '../core/transpose'
import { barBeats, beatsToSec, clipBeats, clipTempo, gainToFader, secToBeats, snapTo } from '../core/time'
import type { AudioClip, Clip, Track } from '../core/types'
import { getPlugin } from '../engine/registry'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { addRegion, cutClipAt, deleteSelectedClip, duplicateSelectedClip, rippleDeleteSelectedClip, selectClip, selectTrack, sendSelectedToLauncher, setTool, setTrackVol, splitAtPlayhead, trimSelectedClip } from './actions'
import { toggleAutoWrite } from './autowrite'
import { AutoHead, AutoLaneView, toggleAutomation } from './Automation'
import { openMenu, useLongPress, type CtxItem } from './ContextMenu'
import { clipMenu, laneMenu, trackMenu, tracksMenu } from './menus'
import { Fader, Icon, IconBtn, Meter, useDoubleTap, useFrame } from './controls'

/** Width of the track header column. On a phone the headers are a narrow strip of names until they are opened out. */
function headWidth() {
  const { phone, headOpen } = ui.state
  return phone ? (headOpen ? 190 : 92) : window.innerWidth < 720 ? 150 : 248
}
function useHeadW(): number {
  const [w, setW] = useState(headWidth)
  const phone = useUI((s) => s.phone)
  const headOpen = useUI((s) => s.headOpen)
  useEffect(() => {
    const f = () => setW(headWidth())
    f()
    window.addEventListener('resize', f)
    return () => window.removeEventListener('resize', f)
  }, [phone, headOpen])
  return w
}
const ROW_H = 78
/** Two fingers are on the timeline: regions are not to be dragged by either of them. */
const pinching = { on: false }
const AUTO_H = 92

const SNAPS: [string, number][] = [
  ['Off', 0],
  ['Bar', -1],
  ['1/4', 1],
  ['1/8', 0.5],
  ['1/16', 0.25],
  ['1/32', 0.125],
  ['1/8 triplet', 1 / 3],
  ['1/16 triplet', 1 / 6],
]

/** The snap grid in beats (the "Bar" option follows the time signature). */
export function snapBeats(): number {
  const s = ui.state.snap
  return s < 0 ? barBeats(store.project) : s
}

export function Arrange() {
  const tracks = useProject((p) => p.tracks)
  const bpm = useProject((p) => p.bpm)
  const sigNum = useProject((p) => p.sigNum)
  const sigDen = useProject((p) => p.sigDen)
  const zoom = useUI((s) => s.zoom)
  const selTrack = useUI((s) => s.selTrack)
  const selClip = useUI((s) => s.selClip)
  const phone = useUI((s) => s.phone)
  const headOpen = useUI((s) => s.headOpen)
  const autoLane = useUI((s) => s.autoLane)
  const recording = useUI((s) => s.recording)
  const HEAD_W = useHeadW()
  const scroll = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const bar = (sigNum * 4) / sigDen
  const total = useMemo(() => timelineBeats(store.project), [tracks, bpm, bar])

  useFrame(() => {
    const b = host.now()
    const el = playhead.current
    if (el) el.style.transform = `translateX(${(b * zoom).toFixed(1)}px)`
    const sc = scroll.current
    if (sc && host.playing) {
      const x = b * zoom
      const view = sc.clientWidth - HEAD_W
      if (x < sc.scrollLeft || x > sc.scrollLeft + view - 24) sc.scrollLeft = Math.max(0, x - 40)
    }
  })

  // Zooming keeps what is under the fingers (or the pointer) where it is: the scroll position follows the zoom.
  const anchor = useRef<{ beat: number; x: number } | null>(null)
  const headRef = useRef(HEAD_W)
  headRef.current = HEAD_W
  useLayoutEffect(() => {
    const a = anchor.current
    const sc = scroll.current
    if (!a || !sc) return
    anchor.current = null
    sc.scrollLeft = Math.max(0, a.beat * zoom - a.x)
  }, [zoom])
  useEffect(() => {
    const sc = scroll.current
    if (!sc) return
    /** Zoom by a factor around a point on the screen. */
    const zoomAt = (clientX: number, f: number) => {
      const z = ui.state.zoom
      const nz = Math.min(160, Math.max(6, z * f))
      if (nz === z) return
      const x = Math.max(0, clientX - sc.getBoundingClientRect().left - headRef.current)
      // a second step before the screen has caught up keeps the first one's anchor beat
      const beat = anchor.current ? anchor.current.beat : (sc.scrollLeft + x) / z
      anchor.current = { beat, x }
      ui.set({ zoom: nz })
    }
    // A pinch on a trackpad reaches the page as a wheel with Ctrl held; Ctrl or ⌘ with a mouse wheel does the same.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      zoomAt(e.clientX, Math.exp(-Math.max(-30, Math.min(30, d)) * 0.01))
    }
    // Two fingers on a touch screen: spreading them zooms, moving them together scrolls.
    let pinch: { d: number; mx: number; my: number } | null = null
    const two = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]]
      return { d: Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), mx: (a.clientX + b.clientX) / 2, my: (a.clientY + b.clientY) / 2 }
    }
    const tstart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return void (pinch = null)
      pinch = two(e)
      pinching.on = true
    }
    const tmove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      const now = two(e)
      sc.scrollLeft -= now.mx - pinch.mx
      sc.scrollTop -= now.my - pinch.my
      if (Math.abs(now.d / pinch.d - 1) > 0.01) {
        zoomAt(now.mx, now.d / pinch.d)
        pinch.d = now.d
      }
      pinch.mx = now.mx
      pinch.my = now.my
    }
    const tend = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null
      if (e.touches.length === 0) pinching.on = false
    }
    // Safari on a Mac reports a trackpad pinch as a gesture of its own
    let scale = 1
    type Gesture = Event & { scale: number; clientX: number }
    const gstart = (e: Event) => {
      e.preventDefault()
      scale = 1
    }
    const gchange = (e: Event) => {
      e.preventDefault()
      if (pinch) return
      const g = e as Gesture
      if (g.scale > 0) zoomAt(g.clientX, g.scale / scale)
      scale = g.scale || 1
    }
    sc.addEventListener('wheel', wheel, { passive: false })
    sc.addEventListener('touchstart', tstart, { passive: true })
    sc.addEventListener('touchmove', tmove, { passive: false })
    sc.addEventListener('touchend', tend)
    sc.addEventListener('touchcancel', tend)
    sc.addEventListener('gesturestart', gstart)
    sc.addEventListener('gesturechange', gchange)
    return () => {
      sc.removeEventListener('wheel', wheel)
      sc.removeEventListener('touchstart', tstart)
      sc.removeEventListener('touchmove', tmove)
      sc.removeEventListener('touchend', tend)
      sc.removeEventListener('touchcancel', tend)
      sc.removeEventListener('gesturestart', gstart)
      sc.removeEventListener('gesturechange', gchange)
    }
  }, [])

  const bg: CSSProperties = {
    backgroundImage: `linear-gradient(90deg, var(--line-strong) 1px, transparent 1px), linear-gradient(90deg, var(--line-soft) 1px, transparent 1px)`,
    backgroundSize: `${bar * zoom}px 100%, ${(zoom >= 14 ? 4 / sigDen : bar) * zoom}px 100%`,
  }

  return (
    <div className={`arr ${phone && !headOpen ? 'narrow' : ''}`}>
      {phone ? <PhoneToolbar /> : <ArrToolbar />}
      <div
        className="arr-scroll"
        ref={scroll}
        onContextMenu={(e) => {
          // the empty space under the tracks and beside the ruler: add a track, bring in audio, paste
          const el = e.target as HTMLElement
          if (el.closest('.track-head, .lane, .ruler, .auto-head, .auto-lane, .clip')) return
          e.preventDefault()
          openMenu(e, tracksMenu(), 'Tracks')
        }}
      >
        <div className="arr-grid" style={{ width: HEAD_W + total * zoom, '--head': HEAD_W + 'px' } as CSSProperties}>
          <div className="arr-row ruler-row">
            <div className="arr-corner">
              {phone ? (
                <>
                  <IconBtn icon="plus" label="Add a track" onClick={() => ui.set({ dialog: 'addTrack' })} />
                  <IconBtn icon={headOpen ? 'left' : 'right'} label={headOpen ? 'Hide the track controls' : 'Show the track controls: mute, solo, record-enable'} on={headOpen} onClick={() => ui.set({ headOpen: !headOpen })} />
                </>
              ) : (
                <button type="button" className="btn small" onClick={() => ui.set({ dialog: 'addTrack' })}>
                  + Add track
                </button>
              )}
            </div>
            <Ruler total={total} zoom={zoom} bar={bar} />
          </div>
          {tracks.map((t, i) => (
            <TrackRow key={t.id} track={t} index={i} zoom={zoom} bpm={bpm} selected={t.id === selTrack} selClip={selClip} bg={bg} lane={autoLane[t.id]} recording={recording} />
          ))}
          {tracks.length === 0 ? (
            <div className="arr-empty">
              <p>No tracks yet.</p>
              <button type="button" className="btn primary" onClick={() => ui.set({ dialog: 'addTrack' })}>
                Add a track
              </button>
            </div>
          ) : null}
          <div className="playhead" ref={playhead} style={{ left: HEAD_W }} />
        </div>
      </div>
    </div>
  )
}

function ArrToolbar() {
  const selClip = useUI((s) => s.selClip)
  const selTrack = useUI((s) => s.selTrack)
  const snap = useUI((s) => s.snap)
  const zoom = useUI((s) => s.zoom)
  const autoLane = useUI((s) => s.autoLane)
  const autoWrite = useUI((s) => s.autoWrite)
  const tool = useUI((s) => s.tool)
  const clip = useProject((p) => findClip(p, selClip)?.clip ?? null)
  const track = useProject((p) => p.tracks.find((t) => t.id === selTrack))
  return (
    <div className="toolbar arr-tools">
      <button type="button" className="btn small" disabled={!track || track.kind !== 'inst'} onClick={() => track && addRegion(track.id)} title="Add an empty region at the playhead">
        + Region
      </button>
      <span className="toolbar-sep" />
      <div className="tools" role="group" aria-label="Tool">
        <IconBtn icon="pointer" label="Pointer: select, drag and resize regions (Esc)" on={tool === 'select'} onClick={() => setTool('select')} />
        <IconBtn icon="scissors" label="Scissors: tap a region to cut it there (B)" on={tool === 'cut'} onClick={() => setTool('cut')} />
      </div>
      <IconBtn icon="split" label="Split at the playhead (Ctrl or ⌘ + E). Add Shift to split every track." onClick={() => splitAtPlayhead()} />
      <span className="toolbar-sep" />
      {clip ? (
        <>
          <input
            className="clip-name-input"
            aria-label="Region name"
            value={clip.name}
            onChange={(e) =>
              store.update(
                (p) => {
                  const f = findClip(p, clip.id)
                  if (f) f.clip.name = e.target.value
                },
                { key: 'clip-name' },
              )
            }
          />
          <IconBtn icon="trimL" label="Trim the start to the playhead ( [ )" onClick={() => trimSelectedClip('start')} />
          <IconBtn icon="trimR" label="Trim the end to the playhead ( ] )" onClick={() => trimSelectedClip('end')} />
          <IconBtn icon="copy" label="Duplicate (Ctrl or ⌘ + D)" onClick={duplicateSelectedClip} />
          {clip.kind !== 'pattern' ? (
            <IconBtn
              icon="loop"
              label="Loop region"
              on={clip.loop > 0}
              onClick={() =>
                store.update((p) => {
                  const f = findClip(p, clip.id)
                  if (f && f.clip.kind !== 'pattern') f.clip.loop = f.clip.loop > 0 ? 0 : f.clip.len
                })
              }
            />
          ) : null}
          <button type="button" className="btn small" title="This region's own volume, its fade in and fade out, and crossfades" onClick={() => ui.set({ dialog: 'fades' })}>
            Fades
          </button>
          {track && movable(track) ? (
            <button type="button" className="btn small" title="Bring this region, its track or the whole song up or down: by a half step, a note of the key or an octave" onClick={() => ui.set({ dialog: 'move', moveScope: 'region' })}>
              Up / down
            </button>
          ) : null}
          <span className="wide-only">
            <IconBtn icon="grid" label="Copy to a clip slot, to play it live in Clips" onClick={sendSelectedToLauncher} />
          </span>
          <IconBtn icon="trash" label="Delete region (Delete)" onClick={deleteSelectedClip} />
          <span className="wide-only">
            <IconBtn icon="ripple" label="Delete and close the gap (Shift + Delete)" onClick={rippleDeleteSelectedClip} />
          </span>
        </>
      ) : (
        <span className="hint">{tool === 'cut' ? 'Tap a region where you want it cut. Press Esc or the pointer when done.' : 'Double-tap an empty spot on a track to make a region. Drag along the bar numbers to move the playhead; drag in the strip under them to loop.'}</span>
      )}
      <span className="grow" />
      <IconBtn icon="auto" text label="Automation" on={!!(selTrack && autoLane[selTrack])} disabled={!track} onClick={() => track && toggleAutomation(track.id)} />
      <button
        type="button"
        className={`btn small write ${autoWrite ? 'on' : ''}`}
        aria-pressed={autoWrite}
        aria-label="Record moves"
        title="While the song plays, moving a knob or a fader writes the move into its automation lane"
        onClick={() => toggleAutoWrite()}
      >
        <span className="write-dot" />
        Record<span className="write-long"> moves</span>
      </button>
      <span className="toolbar-sep" />
      <label className="field">
        <span>Snap</span>
        <select aria-label="Snap" title="Snap to" value={snap} onChange={(e) => ui.set({ snap: Number(e.target.value) })}>
          {SNAPS.map(([l, v]) => (
            <option key={l} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <IconBtn icon="minus" label="Zoom out" onClick={() => ui.set({ zoom: Math.max(6, zoom / 1.3) })} />
      <IconBtn icon="plus" label="Zoom in" onClick={() => ui.set({ zoom: Math.min(160, zoom * 1.3) })} />
    </div>
  )
}

/**
 * The timeline's bar on a phone: the two tools, split, the region's own menu (or a new region), the loops, and one
 * menu for what is set once and left alone (automation, snap, zoom, the clips).
 */
function PhoneToolbar() {
  const selClip = useUI((s) => s.selClip)
  const selTrack = useUI((s) => s.selTrack)
  const tool = useUI((s) => s.tool)
  const clip = useProject((p) => findClip(p, selClip)?.clip ?? null)
  const track = useProject((p) => p.tracks.find((t) => t.id === selTrack))
  const under = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { clientX: r.left, clientY: r.bottom + 4 }
  }
  const snapMenu = (at: { clientX: number; clientY: number }) =>
    openMenu(
      at,
      SNAPS.map(([l, v]) => ({ label: l, checked: ui.state.snap === v, onClick: () => ui.set({ snap: v }) })),
      'Snap to',
    )
  const more = (at: { clientX: number; clientY: number }): CtxItem[] => {
    const s = ui.state
    return [
      { label: 'Track controls: mute, solo, record', checked: s.headOpen, onClick: () => ui.set({ headOpen: !s.headOpen }) },
      { label: 'Automation', icon: 'auto', checked: !!(selTrack && s.autoLane[selTrack]), disabled: !track, sep: true, onClick: () => track && toggleAutomation(track.id) },
      { label: 'Record moves while the song plays', checked: s.autoWrite, onClick: () => toggleAutoWrite() },
      { label: `Snap: ${SNAPS.find(([, v]) => v === s.snap)?.[0] ?? 'Off'}`, icon: 'magnet', sep: true, onClick: () => snapMenu(at) },
      { label: 'Zoom in', icon: 'plus', onClick: () => ui.set({ zoom: Math.min(160, ui.state.zoom * 1.5) }) },
      { label: 'Zoom out', icon: 'minus', onClick: () => ui.set({ zoom: Math.max(6, ui.state.zoom / 1.5) }) },
      { label: 'Clips: launch loops live', icon: 'grid', sep: true, onClick: () => ui.set({ view: 'launcher', panel: null }) },
    ]
  }
  return (
    <div className="toolbar ptools">
      <div className="tools" role="group" aria-label="Tool">
        <IconBtn icon="pointer" label="Pointer: select, drag and resize regions" on={tool === 'select'} onClick={() => setTool('select')} />
        <IconBtn icon="scissors" label="Scissors: tap a region to cut it there" on={tool === 'cut'} onClick={() => setTool('cut')} />
      </div>
      <IconBtn icon="split" label="Split at the playhead" onClick={() => splitAtPlayhead()} />
      {clip && track ? (
        <button type="button" className="btn small pregion" style={{ '--c': track.color } as CSSProperties} aria-label={`Region ${clip.name}: edit, copy, loop, delete`} onClick={(e) => openMenu(under(e), clipMenu(clip.id, track.id), clip.name)}>
          <span>{clip.name || 'Region'}</span>
          <Icon n="more" size={18} />
        </button>
      ) : (
        <button type="button" className="btn small" disabled={!track || track.kind !== 'inst'} onClick={() => track && addRegion(track.id)} title="Add an empty region at the playhead">
          + Region
        </button>
      )}
      <span className="grow" />
      <button type="button" className="btn small" title="Ready-made loops to add to the song" onClick={() => ui.set({ panel: 'loops' })}>
        Loops
      </button>
      <IconBtn
        icon="more"
        label="More: track controls, automation, snap, zoom, clips"
        onClick={(e) => {
          const at = under(e)
          openMenu(at, more(at), 'Timeline')
        }}
      />
    </div>
  )
}

type LoopDrag = { x0: number; b0: number; moved: boolean; mode: 'new' | 'move' | 'start' | 'end' | 'seek'; start: number; end: number; at: number }

/** The strip along the bottom of the ruler that belongs to the loop: a drag there draws one. Above it, the ruler moves the playhead. */
const LOOP_STRIP = 22

function Ruler({ total, zoom, bar }: { total: number; zoom: number; bar: number }) {
  const loop = useProject((p) => p.loop)
  const drag = useRef<LoopDrag | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const beatAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    return Math.max(0, (clientX - r.left) / zoom)
  }
  const bars = Math.ceil(total / bar)
  const every = Math.max(1, Math.ceil(44 / (bar * zoom)))
  const marks = []
  for (let b = 0; b < bars; b += every) {
    marks.push(
      <span key={b} className="ruler-mark" style={{ left: b * bar * zoom }}>
        {b + 1}
      </span>,
    )
  }
  const knob = useRef<HTMLDivElement>(null)
  useFrame(() => {
    if (knob.current) knob.current.style.transform = `translateX(${(host.now() * zoom).toFixed(1)}px)`
  })
  /** Put the playhead where the finger is, on the grid. */
  const seekTo = (clientX: number, d: LoopDrag) => {
    const at = Math.min(total, snapTo(beatAt(clientX), snapBeats()))
    if (at === d.at) return
    d.at = at
    host.seek(at)
  }
  const begin = (e: React.PointerEvent, mode: LoopDrag['mode']) => {
    e.stopPropagation()
    ref.current!.setPointerCapture(e.pointerId)
    // the numbers along the top move the playhead; only the strip under them draws a loop
    const above = e.clientY - ref.current!.getBoundingClientRect().top < ref.current!.clientHeight - LOOP_STRIP
    if (mode === 'new' && above) mode = 'seek'
    // the ends of the loop reach up beside the numbers, for a finger; the playhead's handle, where it stands there, comes first
    const handle = !!(e.target as HTMLElement).closest('.playhead-knob') || (mode !== 'seek' && above && Math.abs(beatAt(e.clientX) - host.now()) * zoom <= 22)
    if (handle) mode = 'seek'
    const d: LoopDrag = { x0: e.clientX, b0: beatAt(e.clientX), moved: false, mode, start: loop.start, end: loop.end, at: -1 }
    drag.current = d
    // touching the ruler moves the playhead there at once; the handle is only taken hold of, and moves when it is dragged
    if (mode === 'seek' && !handle) seekTo(e.clientX, d)
  }
  return (
    <div
      className="ruler"
      ref={ref}
      style={{ width: total * zoom, backgroundSize: `${bar * zoom}px 100%` }}
      onPointerDown={(e) => begin(e, 'new')}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        if (d.mode === 'seek') {
          if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return
          d.moved = true
          seekTo(e.clientX, d)
          return
        }
        // a finger is never quite still: it has to travel further than a mouse before a tap becomes a drag
        if (!d.moved && Math.abs(e.clientX - d.x0) < (e.pointerType === 'touch' ? 12 : 6)) return
        d.moved = true
        const g = snapBeats() || 0.25
        const at = snapTo(beatAt(e.clientX), g)
        let start = d.start
        let end = d.end
        if (d.mode === 'new') {
          const a = snapTo(d.b0, g)
          if (a === at) return
          start = Math.min(a, at)
          end = Math.max(a, at)
        } else if (d.mode === 'move') {
          // the whole bar slides, keeping its length
          const len = d.end - d.start
          start = Math.max(0, snapTo(d.start + (beatAt(e.clientX) - d.b0), g))
          end = start + len
        } else if (d.mode === 'start') {
          start = Math.min(at, d.end - g)
        } else {
          end = Math.max(at, d.start + g)
        }
        if (start === loop.start && end === loop.end && loop.on) return
        store.update((p) => void (p.loop = { on: true, start, end }), { key: 'loop-drag' })
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        store.commit()
        if (!d || d.moved || d.mode === 'seek') return
        // a tap: on the bar it switches the loop on or off, anywhere else it moves the playhead
        if (d.mode === 'new') host.seek(snapTo(beatAt(e.clientX), snapBeats()))
        else store.update((p) => void (p.loop.on = !p.loop.on))
      }}
      onPointerCancel={() => {
        drag.current = null
        store.commit()
      }}
    >
      {marks}
      <div className="playhead-knob" ref={knob} role="slider" aria-label="Playhead" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(host.now())} title="Drag to move the playhead" onPointerDown={(e) => begin(e, 'seek')}>
        <span />
      </div>
      {loop.end > loop.start && (
        <div
          className={`loop-band ${loop.on ? 'on' : ''}`}
          style={{ left: loop.start * zoom, width: Math.max(0, (loop.end - loop.start) * zoom) }}
          title="Drag to move the loop, drag an end to resize it, tap to switch it on or off"
          onPointerDown={(e) => begin(e, 'move')}
        >
          <span className="loop-grip lo" onPointerDown={(e) => begin(e, 'start')} />
          <span className="loop-grip hi" onPointerDown={(e) => begin(e, 'end')} />
        </div>
      )}
    </div>
  )
}

interface RowProps {
  track: Track
  index: number
  zoom: number
  bpm: number
  selected: boolean
  selClip: string | null
  bg: CSSProperties
  lane: string | undefined
  recording: boolean
}

const TrackRow = memo(function TrackRow({ track, index, zoom, bpm, selected, selClip, bg, lane, recording }: RowProps) {
  const [renaming, setRenaming] = useState(false)
  const set = (fn: (t: Track) => void, key?: string, undo = true) =>
    store.update(
      (p) => {
        const t = p.tracks.find((x) => x.id === track.id)
        if (t) fn(t)
      },
      { key, undo },
    )
  const laneRef = useRef<HTMLDivElement>(null)
  const dbl = useDoubleTap((e) => {
    if (e.target !== laneRef.current) return
    const r = laneRef.current!.getBoundingClientRect()
    addRegion(track.id, (e.clientX - r.left) / zoom)
  })
  const laneBeat = (clientX: number) => {
    const r = laneRef.current!.getBoundingClientRect()
    const g = snapBeats()
    const b = Math.max(0, (clientX - r.left) / zoom)
    return g > 0 ? Math.floor(b / g + 1e-6) * g : b
  }
  const lanePress = useLongPress((at) => openMenu(at, laneMenu(track.id, laneBeat(at.clientX)), track.name))
  const headPress = useLongPress((at) => openMenu(at, trackMenu(track.id), track.name))
  const partner = useUI((s) => s.jamTrack === track.id)
  const def = track.inst ? getPlugin(track.inst.type) : null
  const sub = track.kind === 'audio' ? 'Audio' : track.kind === 'bus' ? 'Bus' : (track.inst?.preset || def?.name || '')
  const autoLane = lane ? track.auto.find((a) => a.id === lane) : undefined
  return (
    <div className={`arr-row ${selected ? 'sel' : ''} ${track.kind}`} style={{ '--c': track.color, '--mix': mixColors(track.color), height: ROW_H + (autoLane ? AUTO_H : 0) } as CSSProperties}>
      <div
        className={`track-head ${partner ? 'jam-here' : ''}`}
        title={partner ? 'The other person in the jam is on this track' : undefined}
        onPointerDown={(e) => {
          selectTrack(track.id)
          // press and hold anywhere on the header that is not a control of its own; the name counts as header
          const own = (e.target as HTMLElement).closest('button, input, [role=slider]')
          if (!own || own.classList.contains('track-name')) headPress.down(e)
        }}
        onPointerMove={headPress.move}
        onPointerUp={headPress.up}
        onPointerCancel={headPress.up}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('input')) return
          e.preventDefault()
          openMenu(e, trackMenu(track.id), track.name)
        }}
      >
        <div className="track-strip" />
        <div className="track-title">
          {renaming ? (
            <input
              autoFocus
              className="rename"
              defaultValue={track.name}
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v) set((t) => void (t.name = v))
                setRenaming(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur()
              }}
            />
          ) : (
            <button type="button" className="track-name" onDoubleClick={() => setRenaming(true)} title="Double-click to rename">
              {track.name}
            </button>
          )}
          <button type="button" className="track-sub" onClick={() => ui.set({ panel: track.kind === 'bus' ? 'fx' : 'sound' })}>
            {sub}
          </button>
          <button
            type="button"
            className="track-more"
            aria-label={`More for ${track.name}: rename, duplicate, colour, delete`}
            title="Rename, duplicate, colour, delete…"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              openMenu({ clientX: r.left, clientY: r.bottom + 4 }, trackMenu(track.id), track.name)
            }}
          >
            <Icon n="more" size={18} />
          </button>
        </div>
        <div className="track-ctl">
          <button type="button" className={`tbtn mute ${track.mute ? 'on' : ''}`} aria-pressed={track.mute} aria-label={`Mute ${track.name}`} title="Mute" onClick={() => set((t) => void (t.mute = !t.mute))}>
            M
          </button>
          <button type="button" className={`tbtn solo ${track.solo ? 'on' : ''}`} aria-pressed={track.solo} aria-label={`Solo ${track.name}`} title="Solo" onClick={() => set((t) => void (t.solo = !t.solo))}>
            S
          </button>
          {track.kind !== 'bus' ? (
            <button
              type="button"
              className={`tbtn arm ${track.arm ? 'on' : ''}`}
              aria-pressed={track.arm}
              aria-label={`Record-enable ${track.name}`}
              title="Record-enable"
              onClick={() => {
                if (!track.arm && track.kind === 'audio') void host.enableInput()
                set((t) => void (t.arm = !t.arm), undefined, false)
              }}
            >
              <span className="dot" />
            </button>
          ) : null}
          <div className="track-vol">
            <Fader horizontal label={`${track.name} volume`} value={gainToFader(track.vol)} onChange={(v) => setTrackVol(track.id, v)} onEnd={() => store.commit()} />
            <Meter index={index + 1} horizontal />
          </div>
        </div>
        {/* on a phone's narrow header, in place of the buttons: what is on */}
        <div className="track-flags" aria-hidden="true">
          {track.mute ? <span className="flag mute">M</span> : null}
          {track.solo ? <span className="flag solo">S</span> : null}
          {track.arm ? <span className="flag arm" /> : null}
        </div>
        {autoLane ? <AutoHead track={track} lane={autoLane} /> : null}
      </div>
      <div className="lane-wrap">
        <div
          className="lane"
          ref={laneRef}
          data-lane={track.id}
          style={{ ...bg, height: ROW_H }}
          onPointerDown={(e) => {
            selectTrack(track.id)
            if (e.target === laneRef.current) lanePress.down(e)
          }}
          onPointerMove={lanePress.move}
          onPointerUp={(e) => {
            lanePress.up()
            if (!lanePress.fired()) dbl(e)
          }}
          onPointerCancel={lanePress.up}
          onContextMenu={(e) => {
            if (e.target !== laneRef.current) return
            e.preventDefault()
            openMenu(e, laneMenu(track.id, laneBeat(e.clientX)), track.name)
          }}
        >
          {track.clips.map((c) => (
            <ClipView key={c.id} clip={c} track={track} zoom={zoom} bpm={bpm} selected={c.id === selClip} />
          ))}
          {recording && track.arm ? <RecOverlay track={track} zoom={zoom} bpm={bpm} /> : null}
        </div>
        {autoLane ? <AutoLaneView track={track} lane={autoLane} zoom={zoom} height={AUTO_H} /> : null}
      </div>
    </div>
  )
})

/** Shows the take being recorded: a growing band, with a live waveform for audio. */
function RecOverlay({ track, zoom, bpm }: { track: Track; zoom: number; bpm: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const lab = useRef<HTMLSpanElement>(null)
  useFrame(() => {
    const el = ref.current
    if (!el) return
    const now = host.now()
    const rec = host.recAudio.get(track.id)
    // While looping, each pass is a take of its own: show the one being recorded now.
    const start = host.passFrom
    const pass = host.recWraps.length
    let skip = 0
    if (rec) {
      let at = rec.beat
      for (const w of rec.wraps) {
        skip += beatsToSec(w.from - at, bpm)
        at = w.to
      }
    }
    const w = Math.max(0, (now - start) * zoom)
    el.style.left = start * zoom + 'px'
    el.style.width = w + 'px'
    el.style.display = now >= start ? 'block' : 'none'
    if (lab.current) lab.current.textContent = pass > 0 ? `Take ${pass + 1}` : ''
    const c = cv.current
    if (!c || !rec || !host.ctx) return
    const cw = Math.min(2000, Math.max(1, Math.round(w)))
    if (c.width !== cw) c.width = cw
    const g = c.getContext('2d')!
    g.clearRect(0, 0, cw, c.height)
    g.fillStyle = '#fff'
    const pxPerBucket = (secToBeats(PEAK_BUCKET / host.ctx.sampleRate, bpm) * zoom * cw) / Math.max(1, w)
    const mid = c.height / 2
    const from = Math.floor((skip * host.ctx.sampleRate) / PEAK_BUCKET) * 2
    for (let i = from; i < rec.peaks.length; i += 2) {
      const x = ((i - from) / 2) * pxPerBucket
      g.fillRect(x, mid - rec.peaks[i + 1] * mid, Math.max(1, pxPerBucket), Math.max(1, (rec.peaks[i + 1] - rec.peaks[i]) * mid))
    }
  })
  return (
    <div className="rec-overlay" ref={ref}>
      <span className="rec-take" ref={lab} />
      <canvas ref={cv} height={ROW_H - 8} aria-hidden="true" />
    </div>
  )
}

function laneAt(x: number, y: number): string | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const id = (el as HTMLElement).dataset?.lane
    if (id) return id
  }
  return null
}

const ClipView = memo(function ClipView({ clip, track, zoom, bpm, selected }: { clip: Clip; track: Track; zoom: number; bpm: number; selected: boolean }) {
  const len = clipBeats(clip, bpm)
  const drag = useRef<{ x0: number; y0: number; start: number; len: number; offset: number; mode: 'move' | 'r' | 'l'; moved: boolean } | null>(null)
  const dbl = useDoubleTap(() => ui.set({ panel: 'editor' }))
  const cutting = useUI((s) => s.tool === 'cut')
  const width = Math.max(8, len * zoom)
  /** Where the scissors would cut for a pointer at clientX: on the grid, inside the region. */
  const cutBeat = (el: HTMLElement, clientX: number) => clip.start + Math.min(len, Math.max(0, snapTo((clientX - el.getBoundingClientRect().left) / zoom + clip.start, snapBeats()) - clip.start))
  const press = useLongPress((at) => {
    // a long press on a touch screen opens the menu and drops the drag that had begun
    drag.current = null
    openMenu(at, clipMenu(clip.id, track.id), clip.name)
  })
  return (
    <div
      className={`clip ${clip.kind} ${selected ? 'sel' : ''} ${cutting ? 'cutting' : ''}`}
      role="button"
      aria-pressed={selected}
      aria-label={`${clip.name}: ${clip.kind === 'audio' ? 'audio' : clip.kind === 'pattern' ? 'beat' : 'notes'} region on ${track.name}, from bar ${Math.floor(clip.start / barBeats(store.project)) + 1}`}
      style={{ left: clip.start * zoom, width }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        drag.current = null
        openMenu(e, clipMenu(clip.id, track.id), clip.name)
      }}
      onPointerDown={(e) => {
        e.stopPropagation()
        if (e.button === 2) return
        if (cutting) {
          selectClip(clip.id, track.id)
          if (!cutClipAt(clip.id, cutBeat(e.currentTarget, e.clientX))) ui.toast('Tap inside the region, away from its ends')
          return
        }
        press.down(e)
        selectClip(clip.id, track.id)
        e.currentTarget.setPointerCapture(e.pointerId)
        const h = (e.target as HTMLElement).dataset.h
        drag.current = { x0: e.clientX, y0: e.clientY, start: clip.start, len, offset: clip.kind === 'audio' ? clip.offset : 0, mode: h === 'r' ? 'r' : h === 'l' ? 'l' : 'move', moved: false }
      }}
      onPointerMove={(e) => {
        if (cutting) {
          // the line shows where the cut will fall
          e.currentTarget.style.setProperty('--cut', (cutBeat(e.currentTarget, e.clientX) - clip.start) * zoom + 'px')
          return
        }
        press.move(e)
        if (pinching.on) drag.current = null
        const d = drag.current
        if (!d) return
        if (!d.moved && Math.abs(e.clientX - d.x0) < 5 && Math.abs(e.clientY - d.y0) < 12) return
        d.moved = true
        const g = snapBeats()
        const db = (e.clientX - d.x0) / zoom
        const target = d.mode === 'move' ? laneAt(e.clientX, e.clientY) : null
        store.update(
          (p) => {
            const f = findClip(p, clip.id)
            if (!f) return
            const c = f.clip
            if (d.mode === 'move') {
              c.start = Math.max(0, snapTo(d.start + db, g))
              if (target && target !== f.track.id) {
                const to = p.tracks.find((t) => t.id === target)
                if (to && compatible(c, to)) {
                  f.track.clips.splice(f.index, 1)
                  to.clips.push(c)
                }
              }
            } else if (d.mode === 'r') {
              let nl = Math.max(g || 0.0625, snapTo(d.start + d.len + db, g) - d.start)
              if (c.kind === 'audio' && c.loop <= 0) {
                const buf = host.buffers.get(c.audioId)
                if (buf) nl = Math.min(nl, secToBeats(buf.duration - c.offset, clipTempo(c, p.bpm)))
              }
              setClipBeats(c, nl, p.bpm)
            } else if (c.kind === 'audio') {
              // trim the start of an audio region
              const ns = Math.min(d.start + d.len - 0.05, Math.max(0, snapTo(d.start + db, g)))
              const secPerBeat = 60 / clipTempo(c, p.bpm)
              const shift = Math.max(-d.offset, (ns - d.start) * secPerBeat)
              c.start = d.start + shift / secPerBeat
              c.offset = d.offset + shift
              c.len = d.len * secPerBeat - shift
            }
          },
          { key: 'clip-drag:' + clip.id },
        )
      }}
      onPointerUp={(e) => {
        press.up()
        const moved = drag.current?.moved
        drag.current = null
        store.commit()
        const f = findClip(store.project, clip.id)
        if (f && f.track.id !== track.id) ui.set({ selTrack: f.track.id })
        if (!moved && !press.fired() && e.button !== 2) dbl(e)
      }}
      onPointerCancel={() => {
        press.up()
        drag.current = null
        store.commit()
      }}
    >
      <div className="clip-name">
        {clip.name}
        {clip.kind === 'audio' && clip.takes && clip.takes.length > 1 ? ` ${(clip.take ?? 0) + 1}/${clip.takes.length}` : ''}
        {clip.kind !== 'pattern' && clip.loop > 0 ? ' ↻' : ''}
      </div>
      <ClipPreview clip={clip} track={track} width={width} bpm={bpm} />
      <FadeShape clip={clip} bpm={bpm} len={len} />
      {clip.kind === 'audio' ? <div className="clip-handle l" data-h="l" /> : null}
      <div className="clip-handle r" data-h="r" />
    </div>
  )
})

/** A region's fades drawn over it as the darkened corners they cut away, with its volume when that is not plain. */
function FadeShape({ clip, bpm, len }: { clip: Clip; bpm: number; len: number }) {
  const f = clipFades(clip, bpm)
  const g = clipGain(clip)
  const plain = Math.abs(g - 1) < 1e-3
  if (f.in === 0 && f.out === 0 && plain) return null
  const a = Math.min(100, (f.in / len) * 100)
  const b = Math.min(100, (f.out / len) * 100)
  // the curve of the fade: quick at first, easing into full level
  const curve = (x0: number, x1: number) => {
    let d = ''
    for (let k = 0; k <= 8; k++) {
      const u = k / 8
      d += `L${x0 + (x1 - x0) * u} ${100 - Math.sin((u * Math.PI) / 2) * 100} `
    }
    return d
  }
  return (
    <>
      <svg className="clip-fades" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {a > 0 ? <path d={`M0 100 ${curve(0, a)} L0 0 Z`} /> : null}
        {b > 0 ? <path d={`M100 100 ${curve(100, 100 - b)} L100 0 Z`} /> : null}
      </svg>
      {plain ? null : <span className="clip-gain">{gainText(g)}</span>}
    </>
  )
}

/** Small picture of what is inside a region. */
function ClipPreview({ clip, track, width, bpm }: { clip: Clip; track: Track; width: number; bpm: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [rev, setRev] = useState(0)
  useEffect(() => (clip.kind === 'audio' ? host.onChange(() => setRev((r) => r + 1)) : undefined), [clip.kind])
  const w = Math.min(1600, Math.max(4, Math.round(width)))
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const h = 44
    c.width = w * dpr
    c.height = h * dpr
    const g = c.getContext('2d')!
    g.scale(dpr, dpr)
    g.clearRect(0, 0, w, h)
    g.fillStyle = 'rgba(20,18,24,0.72)'
    if (clip.kind === 'midi') {
      if (!clip.notes.length) return
      let lo = 127
      let hi = 0
      for (const n of clip.notes) {
        if (n.pitch < lo) lo = n.pitch
        if (n.pitch > hi) hi = n.pitch
      }
      const span = Math.max(12, hi - lo + 1)
      const rh = Math.max(2, Math.min(5, h / span))
      const loopLen = clip.loop > 0 ? clip.loop : clip.len
      for (let k = 0; k * loopLen < clip.len; k++) {
        for (const n of clip.notes) {
          const s = n.start + k * loopLen
          if (n.start >= loopLen || s >= clip.len) continue
          const y = h - 3 - ((n.pitch - lo + 0.5) / span) * (h - 6)
          g.fillRect((s / clip.len) * w, y - rh / 2, Math.max(2, (Math.min(n.len, clip.len - s) / clip.len) * w - 1), rh)
        }
      }
    } else if (clip.kind === 'pattern') {
      const chain = clip.chain.length ? clip.chain : [0]
      let t = 0
      let k = 0
      while (t < clip.len && k < 512) {
        const pat = track.patterns[chain[k % chain.length]]
        k++
        if (!pat) break
        const lanes = pat.lanes.length
        for (let v = 0; v < lanes; v++) {
          for (let s = 0; s < pat.steps; s++) {
            if (pat.lanes[v][s] > 0 && t + s * 0.25 < clip.len) {
              g.globalAlpha = 0.45 + (pat.lanes[v][s] / 127) * 0.55
              g.fillRect(((t + s * 0.25) / clip.len) * w, h - 4 - (v / lanes) * (h - 6), Math.max(2, (0.25 / clip.len) * w - 1), 2.5)
            }
          }
        }
        g.globalAlpha = 1
        t += pat.steps * 0.25
      }
    } else drawWave(g, clip, w, h)
  }, [clip, track.patterns, w, bpm, rev])
  return <canvas ref={ref} className="clip-preview" aria-hidden="true" />
}

function drawWave(g: CanvasRenderingContext2D, clip: AudioClip, w: number, h: number) {
  const buf = host.buffers.get(clip.audioId)
  if (!buf) return
  const data = buf.getChannelData(0)
  const sr = buf.sampleRate
  const mid = h / 2
  const loopS = clip.loop > 0 ? clip.loop : 0
  const per = (clip.len * sr) / w
  for (let x = 0; x < w; x++) {
    let t = (x / w) * clip.len
    if (loopS > 0) t %= loopS
    const i0 = Math.floor((clip.offset + t) * sr)
    const i1 = Math.min(data.length, i0 + Math.max(1, Math.ceil(per)))
    let lo = 0
    let hi = 0
    const step = Math.max(1, Math.floor((i1 - i0) / 32))
    for (let i = i0; i < i1; i += step) {
      const v = data[i]
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    lo *= clip.gain
    hi *= clip.gain
    g.fillRect(x, mid - Math.min(1, hi) * mid, 1, Math.max(1, (Math.min(1, hi) - Math.max(-1, lo)) * mid))
  }
}
