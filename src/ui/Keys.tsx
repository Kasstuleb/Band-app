import { flipPedal, initMidi, midiReport, midiStatus, releasePedal } from '../audio/midi'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { host } from '../audio/host'
import { findPlugin } from '../core/ops'
import { funBoard, padZones } from '../core/playable'
import { starterZone, zonesOf } from '../core/sampler'
import { drumNames } from '../core/drumkit'
import { DRUM_NOTES, noteName } from '../core/time'
import type { Track } from '../core/types'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { boardFor, openStrings } from '../core/fretboard'
import { firstNote, hornOf, stripCount, type Horn } from '../core/winds'
import { local } from '../state/claude'
import { IconBtn } from './controls'
import { FunBack, FunPads, funTune } from './Fun'
import { Strings } from './Strings'
import { Winds, WindSound } from './Winds'
import { VibratoButton } from './Vibrato'
import { SoundName } from './Sound'

const WHITE = [0, 2, 4, 5, 7, 9, 11]
const BLACK_AFTER: Record<number, number> = { 0: 1, 1: 3, 3: 6, 4: 8, 5: 10 }

/** Says where MIDI stands (connected, refused, not possible here) and offers to connect. A dot blinks when notes come in. */
export function MidiLine() {
  const state = useUI((s) => s.midi)
  const inputs = useUI((s) => s.midiInputs)
  const at = useUI((s) => s.midiAt)
  const [live, setLive] = useState(false)
  useEffect(() => {
    if (!at) return
    setLive(true)
    const t = window.setTimeout(() => setLive(false), 500)
    return () => window.clearTimeout(t)
  }, [at])
  const st = midiStatus(state, inputs)
  const pedal = useUI((s) => s.pedal)
  const suspect = useUI((s) => s.pedalSuspect)
  const flipped = useUI((s) => s.pedalFlip)
  // inside the iPhone and iPad app there is a system list of Bluetooth MIDI keyboards to connect
  const bluetooth = (window as Window & { __bandMIDI?: { bluetooth?: () => void } }).__bandMIDI?.bluetooth
  const [details, setDetails] = useState(false)
  const [, tick] = useState(0)
  // while the details are open they follow what happens, so a key pressed shows up at once
  useEffect(() => {
    if (!details) return
    const iv = window.setInterval(() => tick((n) => n + 1), 500)
    return () => window.clearInterval(iv)
  }, [details])
  return (
    <p className="midi-note" role="status" data-midi={state === 'on' && inputs.length ? 'live' : state}>
      {state === 'on' && inputs.length ? <span className={`midi-dot ${live ? 'live' : ''}`} aria-hidden="true" /> : null}
      <span>{st.text}</span>
      {st.action ? (
        <button type="button" className="btn small" onClick={() => void initMidi()}>
          {st.action}
        </button>
      ) : null}
      {bluetooth ? (
        <button type="button" className="btn small" onClick={() => bluetooth()}>
          Bluetooth keyboards…
        </button>
      ) : null}
      {pedal ? (
        <button type="button" className="btn small pedal-down" title="The sustain pedal is holding notes. Tap to let them go (Stop does it too)." onClick={() => releasePedal()}>
          Pedal down · let go
        </button>
      ) : null}
      {suspect ? (
        <button type="button" className="btn small" title="This pedal holds notes when it is up. Tap to turn it round; it is remembered on this device." onClick={() => flipPedal(!flipped)}>
          Notes ring on? Turn the pedal round
        </button>
      ) : null}
      <button type="button" className="btn small" aria-expanded={details} onClick={() => setDetails(!details)}>
        {details ? 'Hide details' : 'Details'}
      </button>
      {details ? (
        <label className="example-tick midi-flip">
          <input type="checkbox" checked={flipped} onChange={(e) => flipPedal(e.target.checked)} />
          <span>My sustain pedal works the wrong way round</span>
        </label>
      ) : null}
      {details ? <code className="midi-report">{midiReport()}</code> : null}
    </p>
  )
}

/** What one player plays on: pads for a drum machine or a one-sound-per-key sampler, a keyboard for the rest. */
function surface(track: Track) {
  // a sampler whose sounds each sit on one key is played from pads, like the drum machine
  const kitPads = padZones(track.inst)?.slice(0, 32).map((z) => ({ note: z.lo, label: /^Slice /.test(z.name) ? z.name.replace('Slice ', '') : z.name })) ?? null
  // so is the Fun box, which brings its own pads (Fun.tsx)
  const drums = track.inst?.type === 'drums' || !!kitPads || !!funBoard(track.inst)
  const pads = kitPads ?? drumNames(track.inst?.data, track.inst?.params).map((label, i) => ({ note: DRUM_NOTES[i], label }))
  return { drums, pads }
}

/** The keys or pads of a track; a sampler with nothing in it says so instead of showing keys that make no sound. */
function Surface({ track, octave }: { track: Track; octave: number }) {
  const { drums, pads } = surface(track)
  const inst = track.inst
  // a phone held upright is tall and narrow: two short keyboards, one octave above the other, instead of one very tall one
  const stacked = useUI((s) => s.phone === 'port' && !s.duo)
  if (inst?.type === 'sampler' && !zonesOf(inst.data).length) {
    return (
      <div className="empty actions">
        <p>{track.name} has no sound in it yet, so its keys are silent.</p>
        <div className="row">
          <button
            type="button"
            className="btn primary"
            onClick={() =>
              store.update((p) => {
                const pl = findPlugin(p, track.id, inst.id)
                if (pl) pl.data = { zones: [starterZone()] }
              })
            }
          >
            Use the starter sound
          </button>
          <button type="button" className="btn" onClick={() => ui.set({ selTrack: track.id, selClip: null, panel: 'sound' })}>
            Choose a sound of my own
          </button>
        </div>
      </div>
    )
  }
  if (funBoard(inst)) return <FunPads track={track} />
  if (drums) return <Pads trackId={track.id} pads={pads} />
  if (stacked) {
    return (
      <div className="piano-stack">
        <Piano trackId={track.id} octave={Math.min(7, octave + 1)} />
        <Piano trackId={track.id} octave={octave} />
      </div>
    )
  }
  return <Piano trackId={track.id} octave={octave} />
}

function OctaveButtons({ octave, set, from }: { octave: number; set: (o: number) => void; from?: string }) {
  return (
    <>
      <IconBtn icon="minus" label="Octave down" onClick={() => set(Math.max(0, octave - 1))} />
      <span className="readout">{from ?? `C${octave}`}</span>
      <IconBtn icon="plus" label="Octave up" onClick={() => set(Math.min(7, octave + 1))} />
    </>
  )
}

/** One of the two players: a choice of track, and its keys or pads. */
function Player({ who, track, others, octave, setOctave, onPick }: { who: string; track: Track; others: Track[]; octave: number; setOctave: (o: number) => void; onPick: (id: string) => void }) {
  const { drums } = surface(track)
  return (
    <section className="keys-player" style={{ '--c': track.color } as CSSProperties} aria-label={who}>
      <div className="toolbar">
        <span className="player-tag">{who}</span>
        <select aria-label={`${who} plays`} value={track.id} onChange={(e) => onPick(e.target.value)}>
          {others.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <span className="grow" />
        <FunBack track={track} />
        {drums ? null : <VibratoButton trackId={track.id} />}
        {drums ? null : <OctaveButtons octave={octave} set={setOctave} />}
      </div>
      <Surface track={track} octave={octave} />
    </section>
  )
}

/** Which track a MIDI keyboard plays: the selected one, or one it stays on whatever is selected. */
function MidiPin() {
  const tracks = useProject((p) => p.tracks)
  const pin = useUI((s) => s.midiTrack)
  const inputs = useUI((s) => s.midiInputs)
  const insts = tracks.filter((t) => t.kind === 'inst')
  if (!inputs.length && !pin) return null
  return (
    <label className="field midi-pin" title="Keep the MIDI keyboard on one track while the screen plays another">
      <span>MIDI keyboard plays</span>
      <select value={pin && insts.some((t) => t.id === pin) ? pin : ''} onChange={(e) => ui.set({ midiTrack: e.target.value || null })}>
        <option value="">The selected track</option>
        {insts.map((t) => (
          <option key={t.id} value={t.id}>
            Always {t.name}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The lowest note of a track's strings, for the octave buttons: a harp starts on C, the rest on their lowest open string. */
function lowest(track: Track, octave: number) {
  const open = openStrings(boardFor(track.inst), octave, 12)
  return open.length ? noteName(Math.min(...open)) : `C${octave}`
}

/** The lowest note of a wind instrument's view, for the octave buttons (a rough count of notes: the view fits its own). */
function windFrom(horn: Horn, octave: number, inKey: boolean) {
  return noteName(firstNote(horn, octave, stripCount(window.innerWidth - 16), inKey))
}

/** Piano keys, or the same instrument laid out as strings. The choice is kept on this device. */
function SurfaceSwitch() {
  const surface = useUI((s) => s.surface)
  const pick = (to: 'keys' | 'strings') => {
    ui.set({ surface: to })
    local.set('musi.surface', to)
  }
  return (
    <div className="seg surface-seg" role="group" aria-label="Play on piano keys or on strings">
      <button type="button" className={surface === 'keys' ? 'on' : ''} aria-pressed={surface === 'keys'} title="Piano keys" onClick={() => pick('keys')}>
        Piano
      </button>
      <button
        type="button"
        className={surface === 'strings' ? 'on' : ''}
        aria-pressed={surface === 'strings'}
        title="Strings and frets, like a guitar: tap to pluck, drag across to strum, slide along to bend. An Apple Pencil plays louder the harder it presses."
        onClick={() => pick('strings')}
      >
        Strings
      </button>
    </div>
  )
}

/** A wind instrument: its own view (notes to blow, with its valves or keys above them), or piano keys. Kept on this device. */
function WindSwitch({ horn }: { horn: Horn }) {
  const keys = useUI((s) => s.windKeys)
  const pick = (to: boolean) => {
    ui.set({ windKeys: to })
    local.set('musi.windKeys', to ? '1' : '0')
  }
  return (
    <div className="seg surface-seg" role="group" aria-label={`Play on piano keys or as a ${horn.name.toLowerCase()}`}>
      <button type="button" className={keys ? 'on' : ''} aria-pressed={keys} title="Piano keys" onClick={() => pick(true)}>
        Piano
      </button>
      <button
        type="button"
        className={keys ? '' : 'on'}
        aria-pressed={!keys}
        title="Played like a wind instrument: how high you touch a note is how hard it is blown, sliding to another note slurs, and you choose how notes start and end."
        onClick={() => pick(false)}
      >
        {horn.short}
      </button>
    </div>
  )
}

/** On-screen keyboard for instruments, pads for the drum machine. Multi-touch. With two players, one of each side by side. */
export function Keys({ track }: { track: Track | undefined }) {
  const phone = useUI((s) => s.phone)
  const octave = useUI((s) => s.octave)
  const octave2 = useUI((s) => s.octave2)
  const duo = useUI((s) => s.duo)
  const surfaceNow = useUI((s) => s.surface)
  const windKeys = useUI((s) => s.windKeys)
  const windInKey = useUI((s) => s.windInKey)
  useUI((s) => s.duoTrack)
  const tracks = useProject((p) => p.tracks)
  const insts = tracks.filter((t) => t.kind === 'inst')
  // the first player is on the selected track, or the first instrument when something else is selected
  const first = track && track.kind === 'inst' ? track : duo ? insts[0] : undefined
  if (!first) return <div className="empty">Select an instrument track to play it here.</div>
  const second = duo ? insts.find((t) => t.id === host.duoTarget()) : undefined
  const duoBtn = (
    <button
      type="button"
      className={`btn small toggle duo-btn ${duo ? 'on' : ''}`}
      aria-pressed={duo}
      title="Two keyboards or pad sets side by side, each on its own track. Record takes down both."
      onClick={() => {
        if (!duo && insts.length < 2) return ui.toast('Add a second instrument track, and each of you gets one to play')
        ui.set({ duo: !duo })
      }}
    >
      Two players
    </button>
  )
  if (duo && second) {
    return (
      <div className="keys-panel">
        <MidiLine />
        <div className="toolbar duo-bar">
          {duoBtn}
          <span className="hint">Each side plays its own track. Press Record and both are taken down.</span>
          <span className="grow" />
          <MidiPin />
        </div>
        <div className="keys-duo">
          <Player who="Player 1" track={first} others={insts.filter((t) => t.id !== second.id)} octave={octave} setOctave={(o) => ui.set({ octave: o })} onPick={(id) => ui.set({ selTrack: id, selClip: null })} />
          <Player who="Player 2" track={second} others={insts.filter((t) => t.id !== first.id)} octave={octave2} setOctave={(o) => ui.set({ octave2: o })} onPick={(id) => ui.set({ duoTrack: id })} />
        </div>
      </div>
    )
  }
  const { drums } = surface(first)
  // a wind instrument has a view of its own instead of strings
  const horn = hornOf(first.inst)
  const winds = !!horn && !windKeys
  const strings = !drums && !horn && surfaceNow === 'strings' && !funTune(first)
  // a sampler with nothing in it has no strings to show either: Surface says what to do about it
  const silent = first.inst?.type === 'sampler' && !zonesOf(first.inst.data).length
  const tune = funTune(first)
  const hint = funBoard(first.inst)
    ? 'Tap a pad. No two hits are quite the same.'
    : tune
      ? `${tune}, as a tune.`
      : drums
        ? 'Tap the pads. Higher on a pad is softer.'
        : strings || winds
          ? '' // the strings and the winds say how they are played in the line under them
          : 'Slide between keys to glide. Lower on a key is louder.'
  return (
    <div className="keys-panel" style={{ '--c': first.color } as CSSProperties}>
      <MidiLine />
      <div className="toolbar">
        <strong className="plugin-name">{first.name}</strong>
        {phone ? null : <SoundName track={first} />}
        {hint ? <span className="hint">{hint}</span> : null}
        <span className="grow" />
        <MidiPin />
        <FunBack track={first} />
        {horn && !drums ? <WindSound /> : null}
        {drums || tune ? null : horn ? <WindSwitch horn={horn} /> : <SurfaceSwitch />}
        {drums || tune || winds ? null : <VibratoButton trackId={first.id} />}
        {duoBtn}
        {drums ? null : <OctaveButtons octave={octave} set={(o) => ui.set({ octave: o })} from={strings ? lowest(first, octave) : winds && horn ? windFrom(horn, octave, windInKey) : undefined} />}
      </div>
      {winds && horn ? <Winds track={first} horn={horn} octave={octave} /> : strings && !silent && !tune ? <Strings track={first} octave={octave} /> : <Surface track={first} octave={octave} />}
    </div>
  )
}

function velAt(el: HTMLElement, y: number, invert = false): number {
  const r = el.getBoundingClientRect()
  let f = Math.min(1, Math.max(0, (y - r.top) / r.height))
  if (invert) f = 1 - f
  return Math.round(48 + f * 79)
}

/**
 * Keep the keys or pads of a track lit for as long as their notes are held, whoever holds them: a finger on the screen,
 * a MIDI keyboard or the typing keys. `shown` changes when other keys come on screen.
 */
function useLit(wrap: RefObject<HTMLElement | null>, trackId: string, shown: string) {
  const lit = useRef(new Set<number>())
  useEffect(() => {
    const on = lit.current
    const paint = (note: number) => wrap.current?.querySelector(`[data-note="${note}"]`)?.classList.toggle('down', on.has(note))
    const heard = (track: string, note: number, down: boolean) => {
      if (track !== trackId) return
      if (down) on.add(note)
      else on.delete(note)
      paint(note)
    }
    const dark = () => {
      const was = [...on]
      on.clear()
      was.forEach(paint)
    }
    host.onNote.add(heard)
    host.onPanic.push(dark)
    return () => {
      host.onNote.delete(heard)
      host.onPanic = host.onPanic.filter((f) => f !== dark)
      dark()
    }
  }, [trackId, wrap])
  useEffect(() => {
    for (const el of wrap.current?.querySelectorAll<HTMLElement>('[data-note]') ?? []) el.classList.toggle('down', lit.current.has(Number(el.dataset.note)))
  }, [shown, wrap])
}

function Piano({ trackId, octave }: { trackId: string; octave: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [whites, setWhites] = useState(15)
  const active = useRef(new Map<number, { note: number; el: HTMLElement }>())
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setWhites(Math.max(8, Math.min(22, Math.floor(el.clientWidth / 52)))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(
    () => () => {
      for (const a of active.current.values()) host.noteOff(trackId, a.note)
      active.current.clear()
    },
    [trackId, octave],
  )
  useLit(wrap, trackId, `${octave} ${whites}`)
  const keyAt = (x: number, y: number): HTMLElement | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    return el && el.dataset.note !== undefined && wrap.current?.contains(el) ? el : null
  }
  const press = (id: number, el: HTMLElement | null, y: number) => {
    const cur = active.current.get(id)
    if (cur && cur.el === el) return
    if (cur) {
      active.current.delete(id)
      // a second finger on the same key keeps it going
      if (![...active.current.values()].some((a) => a.note === cur.note)) host.noteOff(trackId, cur.note)
    }
    if (el) {
      const note = Number(el.dataset.note)
      host.noteOn(trackId, note, velAt(el, y))
      active.current.set(id, { note, el })
    }
  }
  const base = (octave + 1) * 12
  const keys = []
  for (let i = 0; i < whites; i++) {
    const oct = Math.floor(i / 7)
    const deg = i % 7
    const note = base + oct * 12 + WHITE[deg]
    if (note > 127) break
    const blackSemi = BLACK_AFTER[deg]
    keys.push(
      <div className="wkey" key={note} data-note={note}>
        {deg === 0 ? <span>{noteName(note)}</span> : null}
        {blackSemi !== undefined && i < whites - 1 && base + oct * 12 + blackSemi <= 127 ? <div className="bkey" data-note={base + oct * 12 + blackSemi} /> : null}
      </div>,
    )
  }
  return (
    <div
      className="piano"
      data-track={trackId}
      ref={wrap}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        press(e.pointerId, keyAt(e.clientX, e.clientY), e.clientY)
      }}
      onPointerMove={(e) => {
        if (active.current.has(e.pointerId) || e.buttons) press(e.pointerId, keyAt(e.clientX, e.clientY), e.clientY)
      }}
      onPointerUp={(e) => press(e.pointerId, null, 0)}
      onPointerCancel={(e) => press(e.pointerId, null, 0)}
    >
      {keys}
    </div>
  )
}

export function Pads({ trackId, pads }: { trackId: string; pads: { note: number; label: string; sub?: string; icon?: ReactNode }[] }) {
  const wrap = useRef<HTMLDivElement>(null)
  /** finger (or mouse) -> the pad it is on */
  const active = useRef(new Map<number, number>())
  useLit(wrap, trackId, pads.map((p) => p.note).join(' '))
  // another track, or the pads closed: nothing may go on sounding
  useEffect(
    () => () => {
      for (const note of active.current.values()) host.noteOff(trackId, note)
      active.current.clear()
    },
    [trackId],
  )
  const release = (e: ReactPointerEvent) => {
    const note = active.current.get(e.pointerId)
    if (note === undefined) return
    active.current.delete(e.pointerId)
    // a second finger on the same pad keeps it going
    if (![...active.current.values()].includes(note)) host.noteOff(trackId, note)
  }
  return (
    <div className={`pads ${pads.length > 12 ? 'many' : ''}`} ref={wrap}>
      {pads.map((p) => (
        <button
          type="button"
          key={p.note}
          className="pad"
          data-note={p.note}
          onPointerDown={(e) => {
            if (e.button === 2) return
            // the pad keeps the pointer, so it is told when it lifts, wherever that is
            try {
              e.currentTarget.setPointerCapture(e.pointerId)
            } catch {
              /* a pointer that cannot be held on to still plays */
            }
            active.current.set(e.pointerId, p.note)
            host.noteOn(trackId, p.note, velAt(e.currentTarget, e.clientY, true))
          }}
          onPointerUp={release}
          // the system took the touch away (a swipe from the edge, a palm): the pad must not go on sounding
          onPointerCancel={release}
        >
          {p.icon ? <span className="pad-icon">{p.icon}</span> : null}
          {p.icon ? (
            <span className="pad-text">
              {p.label}
              {p.sub ? <span className="pad-sub">{p.sub}</span> : null}
            </span>
          ) : (
            p.label
          )}
        </button>
      ))}
    </div>
  )
}
