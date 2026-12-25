import { flipPedal, initMidi, midiReport, midiStatus, releasePedal } from '../audio/midi'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { zonesOf } from '../core/sampler'
import { DRUM_NOTES, DRUM_VOICES, noteName } from '../core/time'
import type { Track } from '../core/types'
import { ui, useUI } from '../state/ui'
import { IconBtn } from './controls'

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
    <p className="midi-note" role="status">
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

/** On-screen keyboard for instruments, pads for the drum machine. Multi-touch. */
export function Keys({ track }: { track: Track | undefined }) {
  const octave = useUI((s) => s.octave)
  if (!track || track.kind !== 'inst') return <div className="empty">Select an instrument track to play it here.</div>
  const kit = track.inst?.type === 'sampler' ? zonesOf(track.inst.data) : []
  // a sampler whose sounds each sit on one key is played from pads, like the drum machine
  const kitPads = kit.length > 1 && kit.every((z) => z.lo === z.hi) ? kit.slice(0, 32).map((z) => ({ note: z.lo, label: /^Slice /.test(z.name) ? z.name.replace('Slice ', '') : z.name })) : null
  const drums = track.inst?.type === 'drums' || !!kitPads
  const pads = kitPads ?? DRUM_VOICES.map((label, i) => ({ note: DRUM_NOTES[i], label }))
  return (
    <div className="keys-panel" style={{ '--c': track.color } as CSSProperties}>
      <MidiLine />
      <div className="toolbar">
        <strong className="plugin-name">{track.name}</strong>
        <span className="hint">{drums ? 'Tap the pads. Higher on a pad is softer.' : 'Slide between keys to glide. Lower on a key is louder.'}</span>
        <span className="grow" />
        {drums ? null : (
          <>
            <IconBtn icon="minus" label="Octave down" onClick={() => ui.set({ octave: Math.max(0, octave - 1) })} />
            <span className="readout">C{octave}</span>
            <IconBtn icon="plus" label="Octave up" onClick={() => ui.set({ octave: Math.min(7, octave + 1) })} />
          </>
        )}
      </div>
      {drums ? <Pads trackId={track.id} pads={pads} /> : <Piano trackId={track.id} octave={octave} />}
    </div>
  )
}

function velAt(el: HTMLElement, y: number, invert = false): number {
  const r = el.getBoundingClientRect()
  let f = Math.min(1, Math.max(0, (y - r.top) / r.height))
  if (invert) f = 1 - f
  return Math.round(48 + f * 79)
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
  const keyAt = (x: number, y: number): HTMLElement | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    return el && el.dataset.note !== undefined && wrap.current?.contains(el) ? el : null
  }
  const press = (id: number, el: HTMLElement | null, y: number) => {
    const cur = active.current.get(id)
    if (cur && cur.el === el) return
    if (cur) {
      host.noteOff(trackId, cur.note)
      cur.el.classList.remove('down')
      active.current.delete(id)
    }
    if (el) {
      const note = Number(el.dataset.note)
      host.noteOn(trackId, note, velAt(el, y))
      el.classList.add('down')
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

function Pads({ trackId, pads }: { trackId: string; pads: { note: number; label: string }[] }) {
  return (
    <div className={`pads ${pads.length > 12 ? 'many' : ''}`}>
      {pads.map((p) => (
        <button
          type="button"
          key={p.note}
          className="pad"
          onPointerDown={(e) => {
            host.noteOn(trackId, p.note, velAt(e.currentTarget, e.clientY, true))
            e.currentTarget.classList.add('down')
          }}
          onPointerUp={(e) => {
            host.noteOff(trackId, p.note)
            e.currentTarget.classList.remove('down')
          }}
          onPointerLeave={(e) => e.currentTarget.classList.remove('down')}
          onPointerCancel={(e) => e.currentTarget.classList.remove('down')}
        >
          {p.label}
        </button>
      ))}
    </div>
  )
}
