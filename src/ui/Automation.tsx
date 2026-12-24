import { useRef, useState } from 'react'
import { host } from '../audio/host'
import { barBeats, faderToGain, gainToDb, gainToFader, snapTo, uid } from '../core/time'
import type { AutoLane, Track } from '../core/types'
import { formatParam, fromNorm, toNorm } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { store } from '../state/store'
import { ui, useUI } from '../state/ui'
import { IconBtn } from './controls'

export interface AutoTarget {
  id: string
  label: string
  group: string
}

/** Everything on a track that an automation lane can move. */
export function autoTargets(track: Track): AutoTarget[] {
  const out: AutoTarget[] = [
    { id: 'mix:vol', label: 'Volume', group: 'Track' },
    { id: 'mix:pan', label: 'Pan', group: 'Track' },
  ]
  for (const pl of [track.inst, ...track.fx]) {
    const def = pl && getPlugin(pl.type)
    if (!pl || !def) continue
    for (const d of def.params) if (!d.opts) out.push({ id: `${pl.id}:${d.id}`, label: d.macro ?? (d.group && !/^(Tone|Sound|Playback)$/.test(d.group) ? `${d.group}: ${d.name}` : d.name), group: def.name })
  }
  return out
}

/** The value a lane target has right now, normalized 0..1. */
function currentValue(track: Track, target: string): number {
  if (target === 'mix:vol') return gainToFader(track.vol)
  if (target === 'mix:pan') return (track.pan + 1) / 2
  const [who, param] = target.split(':')
  const pl = [track.inst, ...track.fx].find((p) => p?.id === who)
  const d = pl && getPlugin(pl.type)?.params.find((x) => x.id === param)
  return pl && d ? toNorm(d, pl.params[param] ?? d.def) : 0.5
}

/** Text for a normalized lane value. */
export function autoText(track: Track, target: string, v: number): string {
  if (target === 'mix:vol') {
    const db = gainToDb(faderToGain(v))
    return db < -80 ? 'Silent' : (db > 0 ? '+' : '') + db.toFixed(1) + ' dB'
  }
  if (target === 'mix:pan') {
    const p = Math.round((v * 2 - 1) * 100)
    return p === 0 ? 'Centre' : p < 0 ? `Left ${-p}` : `Right ${p}`
  }
  const [who, param] = target.split(':')
  const pl = [track.inst, ...track.fx].find((p) => p?.id === who)
  const d = pl && getPlugin(pl.type)?.params.find((x) => x.id === param)
  return d ? formatParam(d, fromNorm(d, v)) : ''
}

/** Show the lane for a target on a track, creating it if the track has none yet. */
export function showLane(trackId: string, target: string) {
  const t = store.track(trackId)
  if (!t) return
  let lane = t.auto.find((a) => a.target === target)
  if (!lane) {
    lane = { id: uid(), target, on: true, points: [{ t: 0, v: currentValue(t, target) }] }
    const made = lane
    store.update((p) => void p.tracks.find((x) => x.id === trackId)?.auto.push(made))
  }
  ui.set({ autoLane: { ...ui.state.autoLane, [trackId]: lane.id } })
}

/** Open or close the automation lane of a track. */
export function toggleAutomation(trackId: string) {
  const open = ui.state.autoLane[trackId]
  if (open) {
    const next = { ...ui.state.autoLane }
    delete next[trackId]
    ui.set({ autoLane: next })
    return
  }
  const t = store.track(trackId)
  if (!t) return
  showLane(trackId, t.auto[0]?.target ?? 'mix:vol')
}

const editLane = (trackId: string, laneId: string, fn: (l: AutoLane, t: Track) => void, key?: string) =>
  store.update(
    (p) => {
      const t = p.tracks.find((x) => x.id === trackId)
      const l = t?.auto.find((a) => a.id === laneId)
      if (t && l) fn(l, t)
    },
    { key },
  )

/** The controls beside a lane: what it moves, on/off, remove. */
export function AutoHead({ track, lane }: { track: Track; lane: AutoLane }) {
  const targets = autoTargets(track)
  const groups = [...new Set(targets.map((t) => t.group))]
  const used = new Set(track.auto.filter((a) => a.points.length > 1).map((a) => a.target))
  return (
    <div className="auto-head">
      <select aria-label={`What this lane on ${track.name} changes`} value={lane.target} onChange={(e) => showLane(track.id, e.target.value)}>
        {!targets.some((t) => t.id === lane.target) ? <option value={lane.target}>(removed)</option> : null}
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {targets
              .filter((t) => t.group === g)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {used.has(t.id) ? '● ' : ''}
                  {t.label}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      <IconBtn icon="power" label={lane.on ? 'Automation is on. Turn it off' : 'Automation is off. Turn it on'} on={lane.on} onClick={() => editLane(track.id, lane.id, (l) => void (l.on = !l.on))} />
      <IconBtn
        icon="trash"
        label="Clear this lane"
        onClick={() => {
          store.update((p) => {
            const t = p.tracks.find((x) => x.id === track.id)
            if (t) t.auto = t.auto.filter((a) => a.id !== lane.id)
          })
          const next = { ...ui.state.autoLane }
          delete next[track.id]
          ui.set({ autoLane: next })
        }}
      />
    </div>
  )
}

const PAD = 10
const HIT = 22
/** Snap a time to the arrangement grid, if snapping is on. */
const snapped = (beat: number, snap: number) => {
  const g = snap < 0 ? barBeats(store.project) : snap
  return g > 0 ? snapTo(beat, g) : beat
}

/** One automation lane under a track: tap to add a point, drag to move it, double-tap to remove it. */
export function AutoLaneView({ track, lane, zoom, height }: { track: Track; lane: AutoLane; zoom: number; height: number }) {
  const snap = useUI((s) => s.snap)
  const ref = useRef<SVGSVGElement>(null)
  const drag = useRef<{ i: number; moved: boolean } | null>(null)
  const lastTap = useRef({ time: 0, i: -1 })
  const [active, setActive] = useState(-1)
  const pts = lane.points
  const yOf = (v: number) => PAD + (1 - v) * (height - PAD * 2)
  const vAt = (y: number) => Math.min(1, Math.max(0, 1 - (y - PAD) / (height - PAD * 2)))
  const last = pts[pts.length - 1]
  const end = Math.max((last?.t ?? 0) * zoom + 4000, 8000)
  const line = pts.length ? `M0 ${yOf(pts[0].v)} ` + pts.map((p) => `L${p.t * zoom} ${yOf(p.v)}`).join(' ') + ` L${end} ${yOf(last.v)}` : ''

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const nearest = (x: number, y: number) => {
    let best = -1
    let bd = HIT * HIT
    pts.forEach((p, i) => {
      const d = (p.t * zoom - x) ** 2 + (yOf(p.v) - y) ** 2
      if (d < bd) {
        bd = d
        best = i
      }
    })
    return best
  }

  return (
    <svg
      ref={ref}
      className={`auto-lane ${lane.on ? '' : 'off'}`}
      height={height}
      role="group"
      aria-label={`Automation for ${track.name}`}
      onPointerDown={(e) => {
        const { x, y } = pos(e)
        let i = nearest(x, y)
        const now = performance.now()
        if (i >= 0 && lastTap.current.i === i && now - lastTap.current.time < 350 && pts.length > 1) {
          // double tap removes the point
          editLane(track.id, lane.id, (l) => void l.points.splice(i, 1))
          lastTap.current = { time: 0, i: -1 }
          setActive(-1)
          return
        }
        if (i < 0) {
          const t = Math.max(0, snapped(x / zoom, snap))
          const v = vAt(y)
          editLane(track.id, lane.id, (l) => {
            l.points.push({ t, v })
            l.points.sort((a, b) => a.t - b.t)
          })
          i = store.track(track.id)?.auto.find((a) => a.id === lane.id)?.points.findIndex((p) => p.t === t && p.v === v) ?? -1
        }
        lastTap.current = { time: now, i }
        if (i < 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { i, moved: false }
        setActive(i)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const { x, y } = pos(e)
        d.moved = true
        editLane(
          track.id,
          lane.id,
          (l) => {
            const p = l.points[d.i]
            if (!p) return
            const lo = d.i > 0 ? l.points[d.i - 1].t : 0
            const hi = d.i < l.points.length - 1 ? l.points[d.i + 1].t : Infinity
            p.t = Math.min(hi, Math.max(lo, snapped(x / zoom, snap)))
            p.v = vAt(y)
          },
          'auto-drag',
        )
      }}
      onPointerUp={() => {
        if (drag.current) store.commit()
        drag.current = null
        setActive(-1)
      }}
      onPointerCancel={() => {
        drag.current = null
        setActive(-1)
      }}
    >
      <line className="auto-mid" x1="0" x2="100%" y1={yOf(0.5)} y2={yOf(0.5)} />
      {line ? <path className="auto-fill" d={`${line} L${end} ${height} L0 ${height} Z`} /> : null}
      {line ? <path className="auto-line" d={line} /> : null}
      {pts.map((p, i) => (
        <circle key={i} className={`auto-pt ${i === active ? 'on' : ''}`} cx={p.t * zoom} cy={yOf(p.v)} r={i === active ? 8 : 6} />
      ))}
      {active >= 0 && pts[active] ? (
        <text className="auto-val" x={pts[active].t * zoom + 14} y={Math.max(16, Math.min(height - 6, yOf(pts[active].v) - 10))}>
          {autoText(track, lane.target, pts[active].v)}
        </text>
      ) : null}
    </svg>
  )
}

/** Live value of the open lane at the playhead, for screen readers and tests. */
export function laneValueNow(track: Track, lane: AutoLane): string {
  const b = host.now()
  const pts = lane.points
  if (!pts.length) return ''
  let v = pts[pts.length - 1].v
  if (b <= pts[0].t) v = pts[0].v
  else
    for (let i = 1; i < pts.length; i++) {
      if (b < pts[i].t) {
        const a = pts[i - 1]
        v = pts[i].t === a.t ? pts[i].v : a.v + ((pts[i].v - a.v) * (b - a.t)) / (pts[i].t - a.t)
        break
      }
    }
  return autoText(track, lane.target, v)
}
