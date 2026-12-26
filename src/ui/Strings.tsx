import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { host } from '../audio/host'
import { fretAt, fretCount, INLAYS, openStrings, penLean, penSwell, penVelocity, slideBend, SLIDES, strumVelocity, SWELLS, tuningFor } from '../core/fretboard'
import { NOTE_NAMES } from '../core/time'
import type { Track } from '../core/types'
import { useProject } from '../state/store'
import { vibratoOf } from './Vibrato'

/** One finger, mouse or pen on the board. */
interface Finger {
  pen: boolean
  /** the string under it now, the note it plucked there and where on the screen it did */
  string: number
  note: number
  x0: number
  /** the last bend and pressure sent for that note, so that the same thing is not sent twice */
  bend: number
  press: number
  /** every string this finger has set ringing, and with which note; they ring until it lifts */
  rang: Map<number, number>
  y: number
  at: number
  /** a pen: still waiting a moment for its pressure to build before the pluck; the hardest it has pressed so far */
  wait: number
  peak: number
}

const name = (note: number) => NOTE_NAMES[((note % 12) + 12) % 12]
/** How long a pen is given to press in before its note starts, in milliseconds: its first touch always reports next to nothing. */
const SETTLE = 16

/**
 * An instrument as strings and frets, like a guitar lying on its back with the low string at the bottom. Tap a string to
 * pluck it at that fret, draw a finger across the strings to strum, slide along one to bend the note. A pen plucks as
 * hard as it is pressed, makes held notes swell, and laid flatter deepens the track's vibrato.
 */
export function Fretboard({ track, octave }: { track: Track; octave: number }) {
  const board = useRef<HTMLDivElement>(null)
  const [frets, setFrets] = useState(12)
  const [nut, setNut] = useState(52)
  const [penSeen, setPenSeen] = useState(false)
  const fingers = useRef(new Map<number, Finger>())
  /** how many fingers hold each note, so that one lifting does not silence another's */
  const sounding = useRef(new Map<number, number>())
  /** the vibrato a pen is leaning on, to be put back when it lifts */
  const leaning = useRef<string | null>(null)
  const type = track.inst?.type ?? ''
  const slides = SLIDES.has(type)
  const swells = SWELLS.has(type)
  const tuning = tuningFor(track.inst)
  const open = openStrings(tuning, octave, frets)
  const n = open.length
  const id = track.id
  const vibOn = useProject((p) => {
    const fx = p.tracks.find((t) => t.id === id)?.fx.find((f) => f.type === 'vibrato')
    return !!fx && !fx.bypass
  })

  useEffect(() => {
    const el = board.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth
      const nutW = w < 600 ? 40 : 52
      setNut(nutW)
      setFrets(fretCount(w, nutW))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const row = (s: number) => board.current?.querySelector<HTMLElement>(`[data-string="${s}"]`) ?? null
  const mark = (s: number, x: number, note: number, pluck: boolean) => {
    const el = row(s)
    const b = board.current
    if (!el || !b) return
    el.style.setProperty('--x', `${Math.round(x - b.getBoundingClientRect().left)}px`)
    const dot = el.querySelector('.fb-dot')
    if (dot && dot.textContent !== name(note)) dot.textContent = name(note)
    el.classList.add('held')
    if (pluck) {
      // start the shake again from the top, also when it was still going
      el.classList.remove('ring')
      void el.offsetWidth
      el.classList.add('ring')
    }
  }
  const unmark = (s: number) => {
    for (const f of fingers.current.values()) if (f.rang.has(s)) return
    row(s)?.classList.remove('held')
  }
  const sound = (note: number, vel: number) => {
    sounding.current.set(note, (sounding.current.get(note) ?? 0) + 1)
    host.noteOn(id, note, vel)
  }
  const hush = (note: number) => {
    const left = (sounding.current.get(note) ?? 1) - 1
    if (left > 0) sounding.current.set(note, left)
    else {
      sounding.current.delete(note)
      host.noteOffOn(id, note)
    }
  }
  const lean = (amount: number | null) => {
    const fx = vibratoOf(id)
    if (amount === null) {
      // the pen is up: the vibrato is as the track has it again
      if (fx && leaning.current === fx.id) host.post({ t: 'param', id, plugin: fx.id, param: 'depth', v: fx.params.depth })
      leaning.current = null
    } else if (fx && !fx.bypass) {
      leaning.current = fx.id
      host.post({ t: 'param', id, plugin: fx.id, param: 'depth', v: fx.params.depth * amount })
    }
  }
  const letGo = (f: Finger) => {
    window.clearTimeout(f.wait)
    const rang = [...f.rang]
    f.rang.clear()
    for (const [s, note] of rang) {
      hush(note)
      unmark(s)
    }
  }
  // another track, another octave or the view closed: nothing may go on sounding
  useEffect(
    () => () => {
      for (const f of fingers.current.values()) letGo(f)
      fingers.current.clear()
      sounding.current.clear()
      lean(null)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, octave, type, n, frets],
  )

  /** Where the board is on the screen right now: its strings from top (the highest) to bottom, its frets from the nut. */
  const place = () => {
    const r = board.current!.getBoundingClientRect()
    return { left: r.left, top: r.top, rowH: r.height / n, fretW: (r.width - nut) / frets }
  }
  const stringAt = (y: number, g: ReturnType<typeof place>) => Math.max(0, Math.min(n - 1, n - 1 - Math.floor((y - g.top) / g.rowH)))

  const pluck = (f: Finger, s: number, x: number, vel: number, g: ReturnType<typeof place>) => {
    const was = f.rang.get(s)
    if (was !== undefined) hush(was)
    const note = Math.min(127, open[s] + fretAt(x - g.left, nut, g.fretW, frets))
    sound(note, vel)
    f.rang.set(s, note)
    f.string = s
    f.note = note
    f.x0 = x
    f.bend = 0
    if (f.pen && swells) host.touch(id, note, 0, f.press)
    mark(s, x, note, true)
  }

  /** What a pen says about itself: how hard it presses, and how far it is laid over (0 for anything that is not a pen). */
  const penOf = (e: ReactPointerEvent) => {
    const alt = (e.nativeEvent as PointerEvent & { altitudeAngle?: number }).altitudeAngle
    // where only the angle above the screen is given, that is a lean of a quarter turn less it
    const tilt = e.tiltX || e.tiltY || typeof alt !== 'number' || alt <= 0 ? [e.tiltX, e.tiltY] : [90 - (alt * 180) / Math.PI, 0]
    return { pressure: e.pressure, lean: penLean(tilt[0], tilt[1]) }
  }

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* a pointer that cannot be held on to still plays */
    }
    const g = place()
    const pen = e.pointerType === 'pen'
    const f: Finger = { pen, string: stringAt(e.clientY, g), note: 0, x0: e.clientX, bend: 0, press: 1, rang: new Map(), y: e.clientY, at: e.timeStamp, wait: 0, peak: 0 }
    const old = fingers.current.get(e.pointerId)
    if (old) letGo(old)
    fingers.current.set(e.pointerId, f)
    if (!pen) return pluck(f, f.string, e.clientX, 96, g)
    if (!penSeen) setPenSeen(true)
    const p = penOf(e)
    f.peak = p.pressure
    f.press = swells ? penSwell(p.pressure) : 1
    lean(p.lean)
    const x = e.clientX
    f.wait = window.setTimeout(() => {
      f.wait = 0
      if (fingers.current.get(e.pointerId) === f) pluck(f, f.string, x, penVelocity(f.peak), place())
    }, SETTLE)
  }

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const f = fingers.current.get(e.pointerId)
    if (!f) return
    const g = place()
    let vel = 96
    if (f.pen) {
      const p = penOf(e)
      if (p.pressure > f.peak) f.peak = p.pressure
      f.press = swells ? penSwell(p.pressure) : 1
      lean(p.lean)
      vel = penVelocity(p.pressure)
      if (f.wait) return
    }
    const s = stringAt(e.clientY, g)
    if (s !== f.string) {
      // drawn across the strings: each one crossed is plucked where the finger is, the faster the louder
      const dt = Math.max(1, e.timeStamp - f.at)
      if (!f.pen) vel = strumVelocity(Math.abs(e.clientY - f.y) / dt)
      const step = s > f.string ? 1 : -1
      for (let k = f.string + step; k !== s + step; k += step) pluck(f, k, e.clientX, vel, g)
    } else if (slides) {
      // along the string: the note bends with the finger, as far as the board goes
      const lo = open[s] - f.note
      const bend = Math.max(lo, Math.min(lo + frets, slideBend((e.clientX - f.x0) / g.fretW)))
      if (bend !== f.bend || (swells && f.pen)) {
        f.bend = bend
        host.touch(id, f.note, bend, f.press)
        mark(s, e.clientX, Math.round(f.note + bend), false)
      }
    } else {
      // an instrument that cannot bend steps from fret to fret
      const note = Math.min(127, open[s] + fretAt(e.clientX - g.left, nut, g.fretW, frets))
      if (note !== f.note) pluck(f, s, e.clientX, vel, g)
    }
    f.y = e.clientY
    f.at = e.timeStamp
  }

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const f = fingers.current.get(e.pointerId)
    if (!f) return
    fingers.current.delete(e.pointerId)
    if (f.wait) {
      // a pen that only dabbed: its note still sounds, briefly
      window.clearTimeout(f.wait)
      f.wait = 0
      pluck(f, f.string, f.x0, penVelocity(f.peak), place())
      window.setTimeout(() => letGo(f), 70)
    } else letGo(f)
    if (f.pen && ![...fingers.current.values()].some((x) => x.pen)) lean(null)
  }

  const rows = []
  for (let s = n - 1; s >= 0; s--) {
    // the low strings are thicker, and wound
    const th = 1.5 + (n - 1 - s) * (n > 4 ? 0.55 : 0.8)
    rows.push(
      <div className="fb-row" key={s} data-string={s} style={{ '--th': `${th}px` } as CSSProperties}>
        <span className="fb-name">{name(open[s])}</span>
        <i className={`fb-wire ${s < n / 2 ? 'wound' : ''}`} />
        <b className="fb-dot" />
      </div>,
    )
  }
  const cells = []
  for (let k = 1; k <= frets; k++) {
    const dot = INLAYS.includes(k)
    cells.push(
      <i key={k} className={`fb-fret ${dot ? 'fb-inlay' : ''} ${k === 12 ? 'fb-two' : ''}`}>
        {dot ? <b>{k}</b> : null}
      </i>,
    )
  }
  return (
    <div className="fb" style={{ '--nut': `${nut}px` } as CSSProperties}>
      <div
        className="fb-board"
        ref={board}
        data-track={id}
        role="application"
        aria-label={`${track.name} as ${n} strings. Touch a string to play it.`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="fb-frets" aria-hidden="true">
          <i className="fb-nut" />
          {cells}
        </div>
        {rows}
      </div>
      <p className="fb-hint">
        <span>Tap a string to pluck it</span>
        <span>Drag across the strings to strum</span>
        <span>{slides ? 'Slide along a string to bend the note' : 'Slide along a string to step up or down it'}</span>
        <span className={`fb-pen ${penSeen ? 'seen' : ''}`}>
          Apple Pencil: press harder to play louder{swells ? ', and to swell a held note' : ''}. {vibOn ? 'Lay it flatter for more vibrato' : 'Switch on Vibrato, then lay it flatter for more of it'}
        </span>
      </p>
    </div>
  )
}
