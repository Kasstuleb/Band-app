import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { host } from '../audio/host'
import { boardFor, fretAt, fretCount, harpCount, harpNotes, INLAYS, openStrings, penLean, penSwell, penVelocity, slideBend, SLIDES, stringNote, strumVelocity, SWELLS } from '../core/fretboard'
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

/** What a pen says about itself: how hard it presses, and how far it is laid over (0 for anything that is not a pen). */
function penOf(e: ReactPointerEvent) {
  const alt = (e.nativeEvent as PointerEvent & { altitudeAngle?: number }).altitudeAngle
  // where only the angle above the screen is given, that is a lean of a quarter turn less it
  const tilt = e.tiltX || e.tiltY || typeof alt !== 'number' || alt <= 0 ? [e.tiltX, e.tiltY] : [90 - (alt * 180) / Math.PI, 0]
  return { pressure: e.pressure, lean: penLean(tilt[0], tilt[1]) }
}

/** Notes for the strings of one track: several fingers may hold the same note, and a pen may lean on the track's vibrato. */
function useVoice(id: string) {
  /** how many fingers hold each note, so that one lifting does not silence another's, and the track it sounds on */
  const sounding = useRef(new Map<number, { fingers: number; track: string }>())
  /** the track whose vibrato a pen is leaning on, to be put back when it lifts */
  const leaning = useRef<string | null>(null)
  // the same view goes on to the next track when another is selected
  const track = useRef(id)
  track.current = id
  return useRef({
    sound(note: number, vel: number) {
      const was = sounding.current.get(note)
      sounding.current.set(note, { fingers: (was?.fingers ?? 0) + 1, track: track.current })
      host.noteOn(track.current, note, vel)
    },
    hush(note: number) {
      const s = sounding.current.get(note)
      if (!s || --s.fingers > 0) return
      sounding.current.delete(note)
      // on the track it was plucked on: when another one has been selected meanwhile, that is not the one shown now
      host.noteOff(s.track, note)
    },
    /** How far a pen is laid over, or null when the last pen has lifted. */
    lean(amount: number | null) {
      const id = amount === null ? leaning.current : track.current
      if (!id) return
      const fx = vibratoOf(id)
      if (amount === null) {
        // the pen is up: the vibrato is as the track has it again
        if (fx) host.post({ t: 'param', id, plugin: fx.id, param: 'depth', v: fx.params.depth })
        leaning.current = null
      } else if (fx && !fx.bypass) {
        leaning.current = id
        host.post({ t: 'param', id, plugin: fx.id, param: 'depth', v: fx.params.depth * amount })
      }
    },
    forget() {
      sounding.current.clear()
    },
  }).current
}

/** Whether the track's Vibrato is switched on: a pen can only lean on one that is. */
const useVibrato = (id: string) =>
  useProject((p) => {
    const fx = p.tracks.find((t) => t.id === id)?.fx.find((f) => f.type === 'vibrato')
    return !!fx && !fx.bypass
  })

/** The line under the strings that says how they are played, and what a pen adds. */
function Hint({ what, lines, pen, penSeen }: { what: string; lines: string[]; pen: string; penSeen: boolean }) {
  return (
    <p className="fb-hint">
      <strong>{what}</strong>
      {lines.map((l) => (
        <span key={l}>{l}</span>
      ))}
      <span className={`fb-pen ${penSeen ? 'seen' : ''}`}>{pen}</span>
    </p>
  )
}

/** The strings of whatever the track is: a harp is a row of strings of its own, everything else strings and frets. */
export function Strings({ track, octave }: { track: Track; octave: number }) {
  return boardFor(track.inst).kind === 'harp' ? <Harp track={track} octave={octave} /> : <Fretboard track={track} octave={octave} />
}

/**
 * An instrument as strings and frets, like a guitar lying on its back with the low string at the bottom. Tap a string to
 * pluck it at that fret, draw a finger across the strings to strum, slide along one to bend the note. A pen plucks as
 * hard as it is pressed, makes held notes swell, and laid flatter deepens the track's vibrato.
 */
function Fretboard({ track, octave }: { track: Track; octave: number }) {
  const board = useRef<HTMLDivElement>(null)
  const [frets, setFrets] = useState(12)
  const [nut, setNut] = useState(52)
  const [penSeen, setPenSeen] = useState(false)
  const fingers = useRef(new Map<number, Finger>())
  const type = track.inst?.type ?? ''
  const slides = SLIDES.has(type)
  const swells = SWELLS.has(type)
  const kind = boardFor(track.inst)
  const open = openStrings(kind, octave, frets)
  const n = open.length
  const id = track.id
  const { sound, hush, lean, forget } = useVoice(id)
  const vibOn = useVibrato(id)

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
      forget()
      lean(null)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, octave, type, kind, frets],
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
    const note = stringNote(kind, open, s, fretAt(x - g.left, nut, g.fretW, frets))
    sound(note, vel)
    f.rang.set(s, note)
    f.string = s
    f.note = note
    f.x0 = x
    f.bend = 0
    if (f.pen && swells) host.touch(id, note, 0, f.press)
    mark(s, x, note, true)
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
      const bend = Math.max(open[s] - f.note, Math.min(stringNote(kind, open, s, frets) - f.note, slideBend((e.clientX - f.x0) / g.fretW)))
      if (bend !== f.bend || (swells && f.pen)) {
        f.bend = bend
        host.touch(id, f.note, bend, f.press)
        mark(s, e.clientX, Math.round(f.note + bend), false)
      }
    } else {
      // an instrument that cannot bend steps from fret to fret
      const note = stringNote(kind, open, s, fretAt(e.clientX - g.left, nut, g.fretW, frets))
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
    const [material, th] = kind.strings[s]
    const short = kind.short?.string === s ? kind.short.from : 0
    // a pair: two strings side by side; on a twelve-string the wound ones have a thin one an octave up beside them
    const octaveUp = kind.kind === 'twelve' && material !== 'steel'
    rows.push(
      <div className={`fb-row ${short ? 'short' : ''}`} key={s} data-string={s} style={{ '--th': `${th}px`, '--from': short } as CSSProperties}>
        <span className="fb-name">{name(open[s])}</span>
        {kind.pairs ? <i className={`fb-wire pair m-${octaveUp ? 'steel' : material}`} style={octaveUp ? ({ '--th': `${Math.max(1.2, th * 0.45)}px` } as CSSProperties) : undefined} /> : null}
        <i className={`fb-wire m-${material} ${kind.pairs ? 'pair two' : ''}`} />
        <b className="fb-dot" />
      </div>,
    )
  }
  const cells = []
  for (let k = 1; k <= frets; k++) {
    const dot = INLAYS.includes(k)
    cells.push(
      <i key={k} className={`fb-fret ${dot ? 'fb-inlay' : ''} ${k === 12 ? 'fb-two' : ''}`}>
        {dot ? (k === 12 ? [33.3, 66.7] : [50]).map((y) => <em key={y} className="fb-pearl" style={{ top: `${y}%` }} />) : null}
        {dot ? <b>{k}</b> : null}
      </i>,
    )
  }
  return (
    <div className={`fb k-${kind.kind} ${kind.fretless ? 'fretless' : ''}`} style={{ '--nut': `${nut}px`, '--frets': frets } as CSSProperties}>
      <div
        className="fb-board"
        ref={board}
        data-track={id}
        data-kind={kind.kind}
        role="application"
        aria-label={`${track.name} as ${kind.name.toLowerCase()} strings, ${n} of them. Touch a string to play it.`}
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
      <Hint
        what={kind.name}
        lines={['Tap a string to pluck it', 'Drag across the strings to strum', slides ? 'Slide along a string to bend the note' : 'Slide along a string to step up or down it']}
        pen={`Apple Pencil: press harder to play louder${swells ? ', and to swell a held note' : ''}. ${vibOn ? 'Lay it flatter for more vibrato' : 'Switch on Vibrato, then lay it flatter for more of it'}`}
        penSeen={penSeen}
      />
    </div>
  )
}

/** A harp string being played by one finger or pen. */
interface Pluck {
  pen: boolean
  /** the string under it now */
  col: number
  /** every string it has set ringing; they ring until it lifts */
  rang: Set<number>
  x: number
  at: number
  wait: number
  peak: number
}

/**
 * A harp: a string for every note of the song's key, low on the left, the first note of the scale in red and the fourth
 * dark, as harpists find their way. Tap to pluck, draw a finger across for a glissando.
 */
function Harp({ track, octave }: { track: Track; octave: number }) {
  const board = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(22)
  const [penSeen, setPenSeen] = useState(false)
  const fingers = useRef(new Map<number, Pluck>())
  const key = useProject((p) => p.key)
  const id = track.id
  const { sound, hush, lean, forget } = useVoice(id)
  const vibOn = useVibrato(id)
  const strings = harpNotes(count, octave, key)
  const n = strings.length

  useEffect(() => {
    const el = board.current
    if (!el) return
    const ro = new ResizeObserver(() => setCount(harpCount(el.clientWidth)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const col = (i: number) => board.current?.querySelector<HTMLElement>(`[data-string="${i}"]`) ?? null
  const letGo = (f: Pluck) => {
    window.clearTimeout(f.wait)
    const rang = [...f.rang]
    f.rang.clear()
    for (const i of rang) {
      hush(strings[i].note)
      if (![...fingers.current.values()].some((x) => x.rang.has(i))) col(i)?.classList.remove('held')
    }
  }
  useEffect(
    () => () => {
      for (const f of fingers.current.values()) letGo(f)
      fingers.current.clear()
      forget()
      lean(null)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, octave, n, key?.root, key?.scale],
  )

  const at = (x: number) => {
    const r = board.current!.getBoundingClientRect()
    return Math.max(0, Math.min(n - 1, Math.floor(((x - r.left) / r.width) * n)))
  }
  const pluck = (f: Pluck, i: number, y: number, vel: number) => {
    if (f.rang.has(i)) hush(strings[i].note)
    sound(strings[i].note, vel)
    f.rang.add(i)
    f.col = i
    const el = col(i)
    if (!el) return
    el.style.setProperty('--y', `${Math.round(y - board.current!.getBoundingClientRect().top)}px`)
    el.classList.add('held')
    el.classList.remove('ring')
    void el.offsetWidth
    el.classList.add('ring')
  }
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* a pointer that cannot be held on to still plays */
    }
    const pen = e.pointerType === 'pen'
    const f: Pluck = { pen, col: at(e.clientX), rang: new Set(), x: e.clientX, at: e.timeStamp, wait: 0, peak: 0 }
    const old = fingers.current.get(e.pointerId)
    if (old) letGo(old)
    fingers.current.set(e.pointerId, f)
    if (!pen) return pluck(f, f.col, e.clientY, 96)
    if (!penSeen) setPenSeen(true)
    const p = penOf(e)
    f.peak = p.pressure
    lean(p.lean)
    const y = e.clientY
    f.wait = window.setTimeout(() => {
      f.wait = 0
      if (fingers.current.get(e.pointerId) === f) pluck(f, f.col, y, penVelocity(f.peak))
    }, SETTLE)
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const f = fingers.current.get(e.pointerId)
    if (!f) return
    let vel = 96
    if (f.pen) {
      const p = penOf(e)
      if (p.pressure > f.peak) f.peak = p.pressure
      lean(p.lean)
      vel = penVelocity(p.pressure)
      if (f.wait) return
    }
    const i = at(e.clientX)
    if (i !== f.col) {
      // a glissando: every string the finger crosses, the faster the louder
      if (!f.pen) vel = strumVelocity(Math.abs(e.clientX - f.x) / Math.max(1, e.timeStamp - f.at))
      const step = i > f.col ? 1 : -1
      for (let k = f.col + step; k !== i + step; k += step) pluck(f, k, e.clientY, vel)
    } else col(i)?.style.setProperty('--y', `${Math.round(e.clientY - board.current!.getBoundingClientRect().top)}px`)
    f.x = e.clientX
    f.at = e.timeStamp
  }
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const f = fingers.current.get(e.pointerId)
    if (!f) return
    fingers.current.delete(e.pointerId)
    if (f.wait) {
      window.clearTimeout(f.wait)
      f.wait = 0
      pluck(f, f.col, e.clientY, penVelocity(f.peak))
      window.setTimeout(() => letGo(f), 70)
    } else letGo(f)
    if (f.pen && ![...fingers.current.values()].some((x) => x.pen)) lean(null)
  }

  // the neck of a harp: its strings get shorter towards the top notes, along a curve
  const top = (i: number) => {
    const t = n > 1 ? i / (n - 1) : 0
    return 7 + 40 * t - 7 * Math.sin(Math.PI * t)
  }
  const neck = `M0,0 L0,${top(0)} ${strings.map((_, i) => `L${((i + 0.5) / n) * 100},${top(i)}`).join(' ')} L100,${top(n - 1)} L100,0 Z`
  const first = strings[0] ? name(strings[0].note) : 'C'
  const fourth = strings[3] ? name(strings[3].note) : 'F'
  return (
    <div className="fb k-harp">
      <div
        className="fb-board hp"
        ref={board}
        data-track={id}
        data-kind="harp"
        role="application"
        aria-label={`${track.name} as a harp of ${n} strings. Touch a string to play it.`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()}
      >
        <svg className="hp-neck" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={neck} />
        </svg>
        {strings.map((st, i) => {
          // wound in the bass, plain above; the thinnest at the top
          const th = 4.4 - 3 * (n > 1 ? i / (n - 1) : 0)
          const material = st.mark === 'root' ? 'red' : st.mark === 'fourth' ? 'blue' : st.note < 48 ? 'silver' : 'nylon'
          return (
            <div className="hp-col" key={i} data-string={i} style={{ '--th': `${th.toFixed(1)}px`, '--top': `${top(i).toFixed(1)}%` } as CSSProperties}>
              <i className={`fb-wire m-${material}`} />
              <b className="fb-dot">{name(st.note)}</b>
              <span className={`hp-name ${st.mark}`}>{name(st.note)}</span>
            </div>
          )
        })}
      </div>
      <Hint
        what="Harp"
        lines={['Tap a string to pluck it', 'Drag across the strings for a glissando', `Red strings are ${first}, blue ones ${fourth}${key && key.scale !== 'own' ? ', in the key of the song' : ''}`]}
        pen={`Apple Pencil: press harder to play louder. ${vibOn ? 'Lay it flatter for more vibrato' : 'Switch on Vibrato, then lay it flatter for more of it'}`}
        penSeen={penSeen}
      />
    </div>
  )
}
