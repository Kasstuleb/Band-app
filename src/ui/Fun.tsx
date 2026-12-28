import { useEffect, useState } from 'react'
import { host } from '../audio/host'
import { funBoard } from '../core/playable'
import type { Track } from '../core/types'
import { FUN_BASE, FUN_CATS, FUN_NAMES, funOne } from '../engine/instruments/fun'
import { ui, useUI } from '../state/ui'
import { setParam } from './actions'
import { FUN_ICONS } from './funicons'
import { Pads } from './Keys'
import { PackHint } from './PackHint'
import './fun.css'

/** The picture of a sound, printed in the ink of the skin: black on the light one, white on the dark one. */
function FunIcon({ name }: { name: string }) {
  const art = FUN_ICONS[name]
  if (!art) return null
  return (
    <svg className="fi" viewBox="-20 -20 1040 1040" aria-hidden="true">
      <path fillRule="evenodd" d={art} />
    </svg>
  )
}

/** The name of the sound a Fun track plays as a tune over the keys; null when every sound has its own pad, or it is another instrument. */
export function funTune(track: Track): string | null {
  return track.inst?.type === 'fun' ? (FUN_NAMES[funOne(track.inst.params)] ?? null) : null
}

/** Above the pads: a way to bring in the recordings, until they are here. Above the keys: back from one sound to the whole box. */
export function FunBack({ track }: { track: Track }) {
  const inst = track.inst
  if (!inst || inst.type !== 'fun') return null
  if (funTune(track) === null) return <PackHint id="fun">Swaps these sounds for real recordings. Choose the file MUSI-fun.zip, once on each device.</PackHint>
  return (
    <button type="button" className="btn small" title="Every sound on a pad of its own again" onClick={() => setParam(track.id, inst.id, 'one', 0)}>
      All sounds
    </button>
  )
}

/** The Fun box: a tab for each group of sounds, a pad for each sound, and a way to play the last one as a tune. */
export function FunPads({ track }: { track: Track }) {
  const pads = funBoard(track.inst) ?? []
  const picked = useUI((s) => s.funCat)
  const cat = FUN_CATS.includes(picked) ? picked : FUN_CATS[0]
  // the pad last played: the sound "as a tune" offers
  const [last, setLast] = useState<number | null>(null)
  useEffect(() => {
    const heard = (id: string, note: number, down: boolean) => {
      if (id === track.id && down && FUN_NAMES[note - FUN_BASE]) setLast(note - FUN_BASE)
    }
    host.onNote.add(heard)
    return () => void host.onNote.delete(heard)
  }, [track.id])
  const inst = track.inst
  const shown = pads.filter((p) => p.cat === cat)
  const name = last === null ? null : FUN_NAMES[last]
  return (
    <div className="fun">
      <div className="fun-bar">
        <div className="seg fun-cats" role="group" aria-label="Group of sounds">
          {FUN_CATS.map((c) => (
            <button type="button" key={c} className={c === cat ? 'on' : ''} aria-pressed={c === cat} onClick={() => ui.set({ funCat: c })}>
              {c}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn small fun-dice"
          title="Plays a sound from anywhere in the box"
          onClick={() => {
            const p = pads[Math.floor(Math.random() * pads.length)]
            if (!p) return
            ui.set({ funCat: p.cat })
            host.tapNote(track.id, p.note, 100)
          }}
        >
          Surprise me
        </button>
        <button
          type="button"
          className="btn small fun-tune"
          disabled={!name || !inst}
          title="Spread one sound over the whole keyboard and play a tune with it. Tap a pad first to choose the sound."
          onClick={() => inst && last !== null && setParam(track.id, inst.id, 'one', last + 1)}
        >
          {name ? `Play ${name} as a tune` : 'Play a pad as a tune'}
        </button>
      </div>
      <Pads trackId={track.id} pads={shown.map((p) => ({ note: p.note, label: p.label, sub: p.held ? 'hold' : undefined, icon: <FunIcon name={p.label} /> }))} />
    </div>
  )
}
