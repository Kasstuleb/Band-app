import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { host } from '../audio/host'
import { NOTE_NAMES } from '../core/time'
import type { Track } from '../core/types'
import {
  END_HINTS,
  ENDS,
  MUTE_HINTS,
  MUTES,
  START_HINTS,
  STARTS,
  TONE_HINTS,
  TONES,
  fingering,
  firstNote,
  flickEnd,
  heightVelocity,
  hornValves,
  isBrass,
  penBreath,
  pressFor,
  slidePosition,
  stripCount,
  strips,
  valves,
  type Horn,
} from '../core/winds'
import { local } from '../state/claude'
import { useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { usePack, usePackBusy } from '../state/packs'
import { PackHint } from './PackHint'
import { setParam } from './actions'

const name = (note: number) => NOTE_NAMES[((note % 12) + 12) % 12]

/** One finger, mouse or pen on the notes. */
interface Finger {
  pen: boolean
  note: number
  el: HTMLElement
  /** the breath the note began with (as a velocity) and the one last sent */
  vel0: number
  vel: number
  /** where it was a moment ago, to tell a flick from a lift */
  y: number
  at: number
  /** its speed down the screen, in pixels a millisecond, smoothed over its last moments */
  vy: number
}

/** The note a track is sounding now (the last one started that is still held), whoever plays it; null for silence. */
function useSounding(trackId: string, board: React.RefObject<HTMLDivElement | null>, shown: string): number | null {
  const [note, setNote] = useState<number | null>(null)
  const held = useRef<number[]>([])
  useEffect(() => {
    const on = held.current
    const paint = (n: number) => board.current?.querySelector(`[data-note="${n}"]`)?.classList.toggle('down', on.includes(n))
    const heard = (track: string, n: number, down: boolean) => {
      if (track !== trackId) return
      const i = on.indexOf(n)
      if (i >= 0) on.splice(i, 1)
      if (down) on.push(n)
      paint(n)
      setNote(on.length ? on[on.length - 1] : null)
    }
    const dark = () => {
      const was = [...on]
      on.length = 0
      was.forEach(paint)
      setNote(null)
    }
    host.onNote.add(heard)
    host.onPanic.push(dark)
    return () => {
      host.onNote.delete(heard)
      host.onPanic = host.onPanic.filter((f) => f !== dark)
      dark()
    }
  }, [trackId, board])
  useEffect(() => {
    for (const el of board.current?.querySelectorAll<HTMLElement>('[data-note]') ?? []) el.classList.toggle('down', held.current.includes(Number(el.dataset.note)))
  }, [shown, board])
  return note
}

/** A row of choices for one of the instrument's settings: how notes start, how they end, their tone, the mute. */
function Choice({ label, opts, hints, value, onPick }: { label: string; opts: string[]; hints: string[]; value: number; onPick: (i: number) => void }) {
  return (
    <div className="wd-choice" role="group" aria-label={label}>
      <span className="wd-label">{label}</span>
      {opts.map((o, i) => (
        <button type="button" key={o} className={`wd-chip ${i === value ? 'on' : ''}`} aria-pressed={i === value} title={hints[i]} onClick={() => onPick(i)}>
          {o}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- the instruments, drawn

const KEY_X = [118, 146, 174, 226, 254, 282]

/** Six keys along a woodwind, the octave key and the little-finger keys, lit as the note's fingering has them. */
function WoodKeys({ horn, note, y }: { horn: Horn; note: number | null; y: number }) {
  const f = note === null ? null : fingering(horn, note)
  return (
    <g className="wd-keys">
      <rect className={`wd-key long ${f?.octave ? 'on' : ''}`} x={78} y={y - 13} width={22} height={7} rx={3.5} />
      {KEY_X.map((x, i) => (
        <circle key={x} className={`wd-key ${f?.holes[i] ? 'on' : ''}`} cx={x} cy={y} r={8.5} />
      ))}
      <rect className={`wd-key long ${f?.side ? 'on' : ''}`} x={194} y={y + 10} width={18} height={7} rx={3.5} />
      <rect className={`wd-key long ${f?.low ? 'on' : ''}`} x={304} y={y + 10} width={24} height={7} rx={3.5} />
    </g>
  )
}

function Valves({ down, xs, y }: { down: boolean[]; xs: number[]; y: number }) {
  return (
    <g>
      {xs.map((x, i) => (
        <g key={x} className={`wd-valve ${down[i] ? 'on' : ''}`}>
          <rect className="wd-stem" x={x + 6} y={y - 16} width={4} height={18} />
          <rect className="wd-cap" x={x + 1} y={y - 20} width={14} height={6} rx={3} />
          <rect className="wd-case" x={x} y={y} width={16} height={40} rx={4} />
        </g>
      ))}
    </g>
  )
}

/**
 * The instrument itself, lying across the top of the view, with the valves, slide or keys of the note that is sounding.
 * It is there to look at and to learn from: the notes are played on the strips below.
 */
function Picture({ horn, note, mute }: { horn: Horn; note: number | null; mute: number }) {
  const fam = horn.family
  let art
  if (fam === 'trumpet') {
    const v = note === null ? [false, false, false] : valves(horn, note)
    const flugel = horn.name === 'Flugelhorn'
    art = (
      <>
        <path className="wd-tube" d="M96,62 H250 a13,13 0 0 0 0,-26" />
        <path className="wd-tube" d="M96,62 a13,13 0 0 1 0,-26" />
        <path className="wd-metal" d="M12,30 l16,3 v6 l-16,3 z" />
        <rect className="wd-metal" x={28} y={33} width={flugel ? 262 : 282} height={6} rx={3} />
        <path className="wd-metal" d={flugel ? 'M286,33 C322,32 352,24 380,2 L380,70 C352,48 322,40 286,39 Z' : 'M306,33 C340,32 364,26 386,8 L386,64 C364,46 340,40 306,39 Z'} />
        <Valves down={v} xs={[150, 176, 202]} y={26} />
        {mute && !flugel ? <path className={`wd-mute m${mute}`} d={mute === 1 ? 'M366,22 h22 a14,14 0 0 1 0,28 h-22 z' : mute === 2 ? 'M362,24 l30,-12 v48 l-30,-12 z' : 'M362,26 l34,8 v4 l-34,8 z'} /> : null}
      </>
    )
  } else if (fam === 'trombone') {
    const pos = note === null ? 1 : slidePosition(note)
    const x = 222 + (pos - 1) * 24
    art = (
      <>
        <path className="wd-tube" d="M70,20 a13,13 0 0 0 0,26" />
        <rect className="wd-metal" x={68} y={17} width={96} height={6} rx={3} />
        <path className="wd-metal" d="M160,17 C186,16 204,12 220,0 L220,40 C204,28 186,24 160,23 Z" />
        <path className="wd-metal" d="M40,40 l14,3 v6 l-14,3 z" />
        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
          <text key={n} className={`wd-pos ${Math.round(pos) === n ? 'on' : ''}`} x={222 + (n - 1) * 24} y={78} textAnchor="middle">
            {n}
          </text>
        ))}
        <rect className="wd-inner" x={54} y={44} width={150} height={4} rx={2} />
        <rect className="wd-inner" x={110} y={58} width={94} height={4} rx={2} />
        <g className="wd-slide" style={{ transform: `translateX(${x - 222}px)` }}>
          <path className="wd-tube" d="M120,46 H222 a7,7 0 0 1 0,14 H120" />
          <rect className="wd-brace" x={150} y={44} width={4} height={18} />
        </g>
      </>
    )
  } else if (fam === 'horn') {
    const v = note === null ? [false, false, false] : hornValves(horn, note)
    art = (
      <>
        <circle className="wd-tube" cx={170} cy={42} r={30} />
        <circle className="wd-tube thin" cx={170} cy={42} r={19} />
        <path className="wd-metal" d="M22,14 l14,2 v5 l-14,2 z" />
        <path className="wd-tube thin" d="M36,18 C90,16 120,12 146,22" />
        <path className="wd-metal" d="M192,62 C240,62 286,60 330,22 L352,74 C300,78 240,74 196,70 Z" />
        {[0, 1, 2].map((i) => (
          <circle key={i} className={`wd-key ${v[i] ? 'on' : ''}`} cx={150 + i * 20} cy={42} r={7.5} />
        ))}
      </>
    )
  } else if (fam === 'sax') {
    const straight = horn.name === 'Soprano sax'
    art = (
      <>
        <path className="wd-reed" d="M8,30 l26,4 v8 l-26,-2 z" />
        {straight ? (
          <path className="wd-metal" d="M34,34 L330,27 C350,26 366,22 382,14 L382,66 C366,58 350,54 330,53 L34,44 Z" />
        ) : (
          <>
            <path className="wd-metal" d="M34,34 C52,22 62,22 76,32 L80,46 C64,40 52,40 34,44 Z" />
            <path className="wd-metal" d="M74,32 L322,25 L322,59 L80,48 Z" />
            <path className="wd-bow" d="M318,42 C356,46 368,38 368,16" />
            <path className="wd-metal" d="M352,18 L384,18 L392,4 L344,4 Z" />
          </>
        )}
        <WoodKeys horn={horn} note={note} y={40} />
      </>
    )
  } else if (fam === 'flute') {
    art = (
      <>
        <rect className="wd-metal" x={14} y={32} width={372} height={14} rx={7} />
        <rect className="wd-plate" x={40} y={27} width={34} height={12} rx={6} />
        <ellipse className="wd-hole" cx={57} cy={33} rx={6} ry={3.5} />
        <rect className="wd-joint" x={96} y={31} width={5} height={16} />
        <rect className="wd-joint" x={340} y={31} width={5} height={16} />
        <WoodKeys horn={horn} note={note} y={39} />
      </>
    )
  } else {
    const bassoon = horn.name === 'Bassoon'
    const oboe = fam === 'oboe' && !bassoon
    art = (
      <>
        {fam === 'clarinet' ? <path className="wd-reed" d="M8,36 l34,-5 v14 l-34,-2 z" /> : bassoon ? <path className="wd-tube thin" d="M8,22 C30,18 52,24 64,36" /> : <path className="wd-reed" d="M6,38 l28,-3 v8 l-28,-3 z" />}
        <path className="wd-wood" d={oboe ? 'M34,34 L336,30 C352,30 366,26 380,20 L380,58 C366,52 352,48 336,48 L34,44 Z' : bassoon ? 'M60,28 L372,24 a8,15 0 0 1 0,30 L60,50 Z' : 'M42,31 L330,29 C350,29 366,24 384,12 L384,66 C366,54 350,49 330,49 L42,47 Z'} />
        <rect className="wd-ring" x={96} y={28} width={5} height={22} />
        <rect className="wd-ring" x={338} y={26} width={5} height={26} />
        <WoodKeys horn={horn} note={note} y={39} />
      </>
    )
  }
  return (
    <svg className={`wd-art f-${fam} ${horn.name === 'Bassoon' ? 'f-bassoon' : ''}`} viewBox="0 0 400 84" role="img" aria-label={`${horn.name}${note === null ? '' : ', playing ' + name(note)}`}>
      {art}
    </svg>
  )
}

/**
 * A wind instrument to play with the fingers: a strip for every note, low on the left. How high on a strip the finger
 * is, is how hard the note is blown, and moving it up or down while it sounds swells or fades it. Sliding to another
 * strip slurs to that note; a new finger tongues a new one. Leaving a strip with a flick down ends in a fall, up in a doit.
 */
/** Where a wind track's sound comes from: the button that brings in the recordings, or a word that they are there. */
export function WindSound() {
  const real = usePack('winds')
  const busy = usePackBusy('winds')
  if (real)
    return (
      <span className="wd-real" role={busy ? 'status' : undefined} title="Notes are recordings of real horns. Each is fetched the first time it is needed and then kept on this device. Where nobody recorded a note, or one has not arrived yet, the app builds it.">
        {busy ? `Getting real sounds… ${busy}` : 'Recorded sound'}
      </span>
    )
  // (an upright phone has no room for it in this row: there the pack comes in through the menu's "Import sound pack")
  return (
    <span className="wd-sound">
      <PackHint id="winds">Bring in the MUSI-winds.zip sound pack: recordings of real horns that this instrument then plays. Once per device.</PackHint>
    </span>
  )
}

export function Winds({ track, horn, octave }: { track: Track; horn: Horn; octave: number }) {
  const board = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(22)
  const [penSeen, setPenSeen] = useState(false)
  const inKey = useUI((s) => s.windInKey)
  const key = useProject((p) => p.key)
  const fingers = useRef(new Map<number, Finger>())
  const id = track.id
  const inst = track.inst!
  const brass = isBrass(horn)
  const from = firstNote(horn, octave, count, inKey)
  const notes = strips(count, from, horn.hi, inKey, key)
  const shown = notes.map((s) => s.note).join(' ')
  const sounding = useSounding(id, board, shown)

  useEffect(() => {
    const el = board.current
    if (!el) return
    const ro = new ResizeObserver(() => setCount(stripCount(el.clientWidth)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // another track, other notes on screen or the view closed: nothing may go on sounding
  useEffect(
    () => () => {
      for (const f of fingers.current.values()) host.noteOff(id, f.note)
      fingers.current.clear()
    },
    [id, shown],
  )

  const stripAt = (x: number, y: number): HTMLElement | null => {
    const b = board.current
    if (!b) return null
    const r = b.getBoundingClientRect()
    // a finger that has wandered above or below the notes still plays the one it is over
    const el = document.elementFromPoint(Math.max(r.left + 1, Math.min(r.right - 1, x)), Math.max(r.top + 1, Math.min(r.bottom - 1, y))) as HTMLElement | null
    const strip = el?.closest<HTMLElement>('[data-note]') ?? null
    return strip && b.contains(strip) ? strip : null
  }
  /** Breath as a velocity: a finger's height on the strip (a little short of the ends, so both can be reached), or a pen's pressure. */
  const breath = (e: ReactPointerEvent, el: HTMLElement) => {
    if (e.pointerType === 'pen' && e.pressure > 0) return penBreath(e.pressure)
    const r = el.getBoundingClientRect()
    return heightVelocity((r.bottom - e.clientY - r.height * 0.08) / (r.height * 0.8))
  }
  const fill = (el: HTMLElement, vel: number) => el.style.setProperty('--b', ((vel - 14) / 113).toFixed(3))

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* a pointer that cannot be held on to still plays */
    }
    const el = stripAt(e.clientX, e.clientY)
    if (!el) return
    const old = fingers.current.get(e.pointerId)
    if (old) host.noteOff(id, old.note)
    const pen = e.pointerType === 'pen'
    if (pen && !penSeen) setPenSeen(true)
    const note = Number(el.dataset.note)
    const vel = breath(e, el)
    fingers.current.set(e.pointerId, { pen, note, el, vel0: vel, vel, y: e.clientY, at: e.timeStamp, vy: 0 })
    fill(el, vel)
    host.noteOn(id, note, vel)
  }

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const f = fingers.current.get(e.pointerId)
    if (!f) return
    const dt = e.timeStamp - f.at
    if (dt > 0) {
      f.vy += ((e.clientY - f.y) / dt - f.vy) * Math.min(1, dt / 30)
      f.y = e.clientY
      f.at = e.timeStamp
    }
    const el = stripAt(e.clientX, e.clientY) ?? f.el
    const vel = breath(e, el)
    if (el !== f.el) {
      // on to another note without lifting: a slur. The new note begins before the old one ends.
      const note = Number(el.dataset.note)
      const was = f.note
      f.note = note
      f.el = el
      f.vel0 = vel
      f.vel = vel
      fill(el, vel)
      host.noteOn(id, note, vel)
      if (![...fingers.current.values()].some((x) => x.note === was)) host.noteOff(id, was)
    } else if (vel !== f.vel) {
      f.vel = vel
      fill(el, vel)
      host.touch(id, f.note, 0, pressFor(vel, f.vel0))
    }
  }

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const f = fingers.current.get(e.pointerId)
    if (!f) return
    fingers.current.delete(e.pointerId)
    if ([...fingers.current.values()].some((x) => x.note === f.note)) return
    // a flick as it leaves: the note bends away, down or up
    const end = e.type === 'pointerup' && !f.pen && e.timeStamp - f.at < 60 ? flickEnd(f.vy) : null
    if (end !== null) host.touch(id, f.note, 0, end)
    host.noteOff(id, f.note)
  }

  const set = (param: string, v: number) => setParam(id, inst.id, param, v)
  const val = (param: string) => Math.round(inst.params[param] ?? 0)
  const pickKey = (to: boolean) => {
    ui.set({ windInKey: to })
    local.set('musi.windInKey', to ? '1' : '0')
  }
  return (
    <div className={`wd f-${horn.family}`}>
      <div className="wd-top">
        <Picture horn={horn} note={sounding} mute={brass ? val('mute') : 0} />
        <div className="wd-choices">
          <Choice label="Start" opts={STARTS} hints={START_HINTS} value={val('start')} onPick={(i) => set('start', i)} />
          <Choice label="End" opts={ENDS} hints={END_HINTS} value={val('end')} onPick={(i) => set('end', i)} />
          <Choice label="Tone" opts={TONES} hints={TONE_HINTS} value={val('tone')} onPick={(i) => set('tone', i)} />
          {brass ? <Choice label="Mute" opts={MUTES} hints={MUTE_HINTS} value={val('mute')} onPick={(i) => set('mute', i)} /> : null}
          <div className="wd-choice" role="group" aria-label="Which notes are shown">
            <span className="wd-label">Notes</span>
            <button type="button" className={`wd-chip ${inKey ? '' : 'on'}`} aria-pressed={!inKey} title="Every note, like the keys of a piano laid side by side" onClick={() => pickKey(false)}>
              All
            </button>
            <button type="button" className={`wd-chip ${inKey ? 'on' : ''}`} aria-pressed={inKey} title="Only the notes of the song's key, so nothing sounds wrong" onClick={() => pickKey(true)}>
              In key
            </button>
          </div>
        </div>
      </div>
      <div
        className="wd-board"
        ref={board}
        data-track={id}
        data-horn={horn.name}
        role="application"
        aria-label={`${track.name} as a ${horn.name.toLowerCase()}: ${notes.length} notes. Touch a note to blow it; higher is louder.`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()}
      >
        {notes.map((s) => (
          <div key={s.note} className={`wd-strip ${s.kind} ${s.sharp ? 'sharp' : ''}`} data-note={s.note} style={{ '--b': 0 } as CSSProperties}>
            <i className="wd-fill" />
            <span className="wd-name">
              {name(s.note)}
              {s.note % 12 === 0 ? Math.floor(s.note / 12) - 1 : ''}
            </span>
          </div>
        ))}
        <div className="wd-scale" aria-hidden="true">
          <span>loud</span>
          <span>soft</span>
        </div>
      </div>
      <p className="fb-hint">
        <strong>{horn.name}</strong>
        <span>Higher on a note is more breath</span>
        <span>Slide up or down to swell and fade</span>
        <span>Slide to another note to slur</span>
        <span>Flick down as you leave for a fall, up for a doit</span>
        <span className={`fb-pen ${penSeen ? 'seen' : ''}`}>Apple Pencil: pressure is breath</span>
      </p>
    </div>
  )
}
