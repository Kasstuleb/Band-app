import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { host } from '../audio/host'
import { formatParam, fromNorm, toNorm, type ParamDef } from '../engine/plugin'

// ---------------------------------------------------------------- frame loop

const frameCbs = new Set<(t: number) => void>()
let looping = false
function loop(t: number) {
  for (const cb of frameCbs) cb(t)
  if (frameCbs.size) requestAnimationFrame(loop)
  else looping = false
}
/** Run a callback every animation frame while the component is mounted. */
export function useFrame(cb: (t: number) => void) {
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    const f = (t: number) => ref.current(t)
    frameCbs.add(f)
    if (!looping) {
      looping = true
      requestAnimationFrame(loop)
    }
    return () => {
      frameCbs.delete(f)
    }
  }, [])
}

// ---------------------------------------------------------------- icons

const PATHS: Record<string, string> = {
  home: 'M12 3.2 2.8 11.5h2.7V20h5v-5.5h3V20h5v-8.5h2.7z',
  play: 'M7 4.5v15l13-7.5z',
  stop: 'M6 6h12v12H6z',
  rec: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z',
  start: 'M6 5h2.5v14H6zM20 5v14L9.5 12z',
  loop: 'M7 7h9l-2-2 1.4-1.4L19.8 8l-4.4 4.4L14 11l2-2H7v4H5V7zM17 17H8l2 2-1.4 1.4L4.2 16l4.4-4.4L10 13l-2 2h9v-4h2v6z',
  metro: 'M9.2 3h5.6l4 18H5.2zm1.6 2L8 17.6h8L13.2 5zM11.2 15l5.2-8 1.6 1-5.1 8z',
  undo: 'M9 5 3.5 10.5 9 16v-4h5.5a3.5 3.5 0 0 1 0 7H10v2h4.5a5.5 5.5 0 0 0 0-11H9z',
  redo: 'M15 5l5.5 5.5L15 16v-4H9.5a3.5 3.5 0 0 0 0 7H14v2H9.5a5.5 5.5 0 0 1 0-11H15z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  minus: 'M5 11h14v2H5z',
  prev: 'M14.5 6 16 7.4 11.4 12l4.6 4.6-1.5 1.4-6-6z',
  next: 'M9.5 6 8 7.4l4.6 4.6L8 16.6 9.5 18l6-6z',
  trash: 'M9 3h6l1 2h4v2H4V5h4zm-3 6h12l-1 12H7zm4 2v8h1.5v-8zm2.5 0v8H14v-8z',
  split: 'M11 3h2v18h-2zM4 8l4 4-4 4zM20 8v8l-4-4z',
  scissors: 'M6 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm0 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM6 14a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm0 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM8 9.6 9.2 8l11.3 9.2-1.5 1.3zM8 14.4 9.2 16 20.5 6.8 19 5.500000000000001z',
  trimL: 'M5 3h2v18H5zM9 8h11v8H9zM1 11h3v2H1z',
  trimR: 'M17 3h2v18h-2zM4 8h11v8H4zM20 11h3v2h-3z',
  ripple: 'M3 7h8v10H3zm2 2v6h4V9zM21 8v8l-6-4zM12 11h4v2h-4z',
  copy: 'M8 3h11v13h-2V5H8zM5 7h10v14H5zm2 2v10h6V9z',
  menu: 'M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z',
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z',
  down: 'M6 9.5 7.4 8l4.6 4.6L16.600000000000001 8 18 9.5l-6 6z',
  updown: 'M12 2.500l5 6.500H7zM12 21.500l5-6.500H7z',
  up: 'M6 14.5 7.4 16l4.6-4.6 4.6 4.6 1.4-1.5-6-6z',
  left: 'M14.5 6 16 7.4 11.4 12l4.6 4.6-1.5 1.4-6-6z',
  right: 'M9.5 18 8 16.6l4.6-4.6L8 7.4 9.5 6l6 6z',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11h2a4 4 0 0 0 8 0h2a6 6 0 0 1-5 5.9V20h3v2H8v-2h3v-3.1A6 6 0 0 1 6 11z',
  keys: 'M3 5h18v14H3zm2 2v10h3v-5H6.500000000000001V7zm4.5 0v5H8.5v5h3v-5h-1V7zm4 0v5h-1v5h3v-5h-1V7zm4 0v5H16v5h3V7z',
  pencil: 'M16.5 3.500000000000001l4 4L8 20H4v-4zm0 2.8L6 16.8V18h1.2L17.7 7.500000000000001z',
  pointer: 'M5 3l14 8-6 1.6 3.4 6-2 1.1L11 13.800000000000001 7 18z',
  save: 'M5 3h11l3 3v15H5zm2 2v5h8V5zm0 14h10v-6H7z',
  folder: 'M3 5h7l2 2h9v12H3zm2 4v8h14V9z',
  export: 'M11 3h2v9l3-3 1.4 1.4L12 15.8l-5.4-5.4L8 9l3 3zM5 18h14v2H5z',
  import: 'M11 16h2V7l3 3 1.4-1.4L12 3.2 6.600000000000001 8.6 8 10l3-3zM5 18h14v2H5z',
  gear: 'M10.3 3h3.4l.5 2.4 1.7.7 2.1-1.300000000000001 2.4 2.4-1.3 2.1.7 1.7 2.4.5v3.4l-2.4.5-.7 1.7 1.3 2.1-2.4 2.4-2.1-1.3-1.7.7-.5 2.4h-3.4l-.5-2.4-1.7-.7-2.1 1.3-2.4-2.4 1.3-2.1-.7-1.7L3 13.700000000000001v-3.4l2.4-.5.7-1.7-1.3-2.1 2.4-2.4 2.1 1.300000000000001 1.7-.7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  power: 'M11 3h2v9h-2zM7.3 6.2l1.3 1.5a5.5 5.5 0 1 0 6.8 0l1.300000000000001-1.5a7.500000000000001 7.500000000000001 0 1 1-9.4 0z',
  magnet: 'M5 4h5v8a2 2 0 0 0 4 0V4h5v8a7 7 0 0 1-14 0zm2 2v2h1V6zm9 0v2h1V6z',
  mixer: 'M6 3h2v6h2v4H8v8H6v-8H4V9h2zm10 0h2v10h2v4h-2v4h-2v-4h-2v-4h2zm-5 0h2v3h2v4h-2v11h-2V10H9V6h2z',
  grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
  list: 'M4 5h3v3H4zm5 .5h11v2H9zM4 10.5h3v3H4zm5 .5h11v2H9zM4 16h3v3H4zm5 .5h11v2H9z',
  wave: 'M3 11h2v2H3zm3-3h2v8H6zm3-4h2v16H9zm3 6h2v4h-2zm3-3h2v10h-2zm3 2h2v6h-2z',
  note: 'M9 4h10v11.5a3 3 0 1 1-2-2.8V8h-6v9.500000000000001a3 3 0 1 1-2-2.8z',
  auto: 'M3 17l5-7 4 4 5-8 4 5-1.6 1.2L17 9l-4.700000000000001 7.6-4-4L4.6 18.2z',
  link: 'M9 7h3v2H9a3 3 0 0 0 0 6h3v2H9A5 5 0 0 1 9 7zm3 4h4v2h-4zm0-4h3a5 5 0 0 1 0 10h-3v-2h3a3 3 0 0 0 0-6h-3z',
  check: 'M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6 11-11-1.4-1.4z',
  more: 'M6 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-1 13h2v2h-2zm1-10a3.500000000000001 3.500000000000001 0 0 1 3.5 3.5c0 2.4-2.5 2.5-2.5 4.5h-2c0-3 2.5-3.2 2.5-4.5a1.5 1.5 0 0 0-3 0h-2A3.500000000000001 3.500000000000001 0 0 1 12 6z',
}

export function Icon({ n, size = 20 }: { n: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="icon">
      <path d={PATHS[n] ?? ''} fill="currentColor" />
    </svg>
  )
}

/** Button with an icon and an accessible name. */
export function IconBtn(props: { icon: string; label: string; onClick?: (e: React.MouseEvent) => void; on?: boolean; className?: string; disabled?: boolean; size?: number; text?: boolean; style?: CSSProperties; /** the key that does the same, shown in the hover label */ keys?: string }) {
  return (
    <button
      type="button"
      className={`btn icon-btn ${props.on ? 'on' : ''} ${props.className ?? ''}`}
      onClick={props.onClick}
      aria-label={props.label}
      aria-pressed={props.on}
      title={props.label}
      data-keys={props.keys}
      disabled={props.disabled}
      style={props.style}
    >
      <Icon n={props.icon} size={props.size} />
      {props.text ? <span>{props.label}</span> : null}
    </button>
  )
}

export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={String(o.v)} className={o.v === value ? 'on' : ''} aria-pressed={o.v === value} title={o.title} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- knob

const A0 = -135
const A1 = 135
function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
}
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  if (to < from) [from, to] = [to, from]
  const [x0, y0] = polar(cx, cy, r, from)
  const [x1, y1] = polar(cx, cy, r, to)
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
}

export interface KnobProps {
  def: ParamDef
  value: number
  onChange: (v: number) => void
  /** end of a drag: close the undo step */
  onEnd?: () => void
  label?: string
  size?: number
  color?: string
  /** long-press / right-click */
  /** right-click or long press: where it happened */
  onMenu?: (at: { clientX: number; clientY: number }) => void
  learning?: boolean
}

export function Knob({ def, value, onChange, onEnd, label, size = 46, color, onMenu, learning }: KnobProps) {
  const drag = useRef<{ x: number; y: number; start: number; moved: boolean; timer: number } | null>(null)
  const [active, setActive] = useState(false)
  const n = Math.min(1, Math.max(0, toNorm(def, value)))
  const bipolar = def.min < 0 && def.max > 0 && def.curve !== 'exp'
  const zero = bipolar ? toNorm(def, 0) : 0
  const ang = A0 + n * (A1 - A0)
  const zang = A0 + zero * (A1 - A0)
  const c = size / 2
  const r = c - 4
  const [px, py] = polar(c, c, r - 7, ang)
  const [qx, qy] = polar(c, c, r * 0.28, ang)
  const set = (nn: number) => {
    const v = fromNorm(def, nn)
    if (v !== value) onChange(v)
  }
  return (
    <div className={`knob ${active ? 'active' : ''} ${learning ? 'learning' : ''}`} style={{ width: Math.max(size + 24, 70), '--k': color } as CSSProperties}>
      <div
        className="knob-dial"
        role="slider"
        tabIndex={0}
        aria-label={label ?? def.name}
        aria-valuemin={def.min}
        aria-valuemax={def.max}
        aria-valuenow={value}
        aria-valuetext={formatParam(def, value)}
        style={{ width: size, height: size }}
        onPointerDown={(e) => {
          if (e.button === 2) return
          e.currentTarget.setPointerCapture(e.pointerId)
          const at = { clientX: e.clientX, clientY: e.clientY }
          const timer = onMenu ? window.setTimeout(() => drag.current && !drag.current.moved && (drag.current = null, setActive(false), onMenu(at)), 600) : 0
          drag.current = { x: e.clientX, y: e.clientY, start: n, moved: false, timer }
          setActive(true)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const delta = d.y - e.clientY + (e.clientX - d.x)
          if (!d.moved && Math.abs(delta) < 3) return
          d.moved = true
          set(d.start + delta / (e.shiftKey ? 900 : def.opts || def.int ? 120 : 190))
        }}
        onPointerUp={() => {
          const d = drag.current
          if (d) clearTimeout(d.timer)
          drag.current = null
          setActive(false)
          onEnd?.()
        }}
        onPointerCancel={() => {
          if (drag.current) clearTimeout(drag.current.timer)
          drag.current = null
          setActive(false)
          onEnd?.()
        }}
        onDoubleClick={() => {
          onChange(def.def)
          onEnd?.()
        }}
        onContextMenu={(e) => {
          if (onMenu) {
            e.preventDefault()
            e.stopPropagation()
            onMenu({ clientX: e.clientX, clientY: e.clientY })
          }
        }}
        onKeyDown={(e) => {
          const step = def.opts || def.int ? 1 / (def.max - def.min) : e.shiftKey ? 0.002 : 0.02
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(n + step)
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(n - step)
          else return
          e.preventDefault()
          onEnd?.()
        }}
        onWheel={(e) => {
          if (!e.shiftKey && !active) return
          set(n - Math.sign(e.deltaY) * (def.opts || def.int ? 1 / (def.max - def.min) : 0.02))
        }}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <path d={arc(c, c, r, A0, A1)} className="knob-track" />
          <path d={arc(c, c, r, bipolar ? zang : A0, ang)} className="knob-value" />
          <circle cx={c} cy={c} r={r - 5} className="knob-cap" />
          <line x1={qx} y1={qy} x2={px} y2={py} className="knob-pointer" />
        </svg>
      </div>
      <div className="knob-label">{active ? formatParam(def, value) : (label ?? def.name)}</div>
    </div>
  )
}

/** Enumerated parameter as a compact dropdown. */
export function Choice({ def, value, onChange, label }: { def: ParamDef; value: number; onChange: (v: number) => void; label?: string }) {
  return (
    <label className="choice">
      <select value={Math.round(value)} onChange={(e) => onChange(Number(e.target.value))}>
        {def.opts!.map((o, i) => (
          <option key={o} value={i}>
            {o}
          </option>
        ))}
      </select>
      <span className="knob-label">{label ?? def.name}</span>
    </label>
  )
}

// ---------------------------------------------------------------- fader

export function Fader({ value, onChange, onEnd, label, height, reset = 0.75, horizontal }: { value: number; onChange: (v: number) => void; onEnd?: () => void; label: string; height?: number; reset?: number; horizontal?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pos: number; start: number } | null>(null)
  const v = Math.min(1, Math.max(0, value))
  return (
    <div
      ref={ref}
      className={`fader ${horizontal ? 'h' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={v}
      aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      style={horizontal || !height ? undefined : { height }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { pos: horizontal ? e.clientX : e.clientY, start: v }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        const el = ref.current
        if (!d || !el) return
        const span = (horizontal ? el.clientWidth : el.clientHeight) - 24
        const delta = horizontal ? e.clientX - d.pos : d.pos - e.clientY
        onChange(Math.min(1, Math.max(0, d.start + delta / (e.shiftKey ? span * 4 : span))))
      }}
      onPointerUp={() => {
        drag.current = null
        onEnd?.()
      }}
      onPointerCancel={() => {
        drag.current = null
        onEnd?.()
      }}
      onDoubleClick={() => {
        onChange(reset)
        onEnd?.()
      }}
      onKeyDown={(e) => {
        const up = e.key === 'ArrowUp' || e.key === 'ArrowRight'
        const dn = e.key === 'ArrowDown' || e.key === 'ArrowLeft'
        if (!up && !dn) return
        e.preventDefault()
        onChange(Math.min(1, Math.max(0, v + (up ? 0.02 : -0.02))))
        onEnd?.()
      }}
    >
      <div className="fader-rail" />
      <div className="fader-fill" style={horizontal ? { width: `calc(${v} * (100% - 24px))` } : { height: `calc(${v} * (100% - 24px))` }} />
      <div className="fader-thumb" style={horizontal ? { left: `calc(${v} * (100% - 24px))` } : { bottom: `calc(${v} * (100% - 24px))` }} />
    </div>
  )
}

// ---------------------------------------------------------------- meter

const dbPos = (peak: number) => (peak <= 0.001 ? 0 : Math.min(1, Math.max(0, (20 * Math.log10(peak) + 54) / 60)))

/** Stereo level meter. index: 0 = master, n + 1 = n-th track. Reads host.peaks every frame. */
export function Meter({ index, horizontal }: { index: number; horizontal?: boolean }) {
  const l = useRef<HTMLDivElement>(null)
  const r = useRef<HTMLDivElement>(null)
  const clip = useRef<HTMLDivElement>(null)
  const st = useRef({ l: 0, r: 0, clipAt: 0 })
  useFrame((t) => {
    const s = st.current
    const pl = host.peaks[index * 2] ?? 0
    const pr = host.peaks[index * 2 + 1] ?? 0
    s.l = Math.max(pl, s.l * 0.9)
    s.r = Math.max(pr, s.r * 0.9)
    if (pl > 1 || pr > 1) s.clipAt = t
    const cut = (v: number) => {
      const pct = ((1 - dbPos(v)) * 100).toFixed(1)
      return horizontal ? `inset(0 ${pct}% 0 0)` : `inset(${pct}% 0 0 0)`
    }
    if (l.current) l.current.style.clipPath = cut(s.l)
    if (r.current) r.current.style.clipPath = cut(s.r)
    if (clip.current) clip.current.style.opacity = t - s.clipAt < 900 && s.clipAt > 0 ? '1' : '0'
  })
  return (
    <div className={`meter ${horizontal ? 'h' : ''}`} aria-hidden="true">
      <div className="meter-ch">
        <div ref={l} className="meter-bar" />
      </div>
      <div className="meter-ch">
        <div ref={r} className="meter-bar" />
      </div>
      <div ref={clip} className="meter-clip" />
    </div>
  )
}

/** Detects a double tap on touch screens (dblclick is unreliable there). */
export function useDoubleTap(cb: (e: React.PointerEvent) => void) {
  const last = useRef({ t: 0, x: 0, y: 0 })
  return (e: React.PointerEvent) => {
    const now = performance.now()
    const l = last.current
    if (now - l.t < 320 && Math.abs(e.clientX - l.x) < 24 && Math.abs(e.clientY - l.y) < 24) {
      l.t = 0
      cb(e)
    } else last.current = { t: now, x: e.clientX, y: e.clientY }
  }
}
