import { useEffect, useState } from 'react'
import { host } from '../audio/host'
import { funBoard } from '../core/playable'
import type { Track } from '../core/types'
import { FUN_BASE, FUN_CATS, FUN_NAMES, funOne } from '../engine/instruments/fun'
import { ui, useUI } from '../state/ui'
import { setParam } from './actions'
import { Pads } from './Keys'
import './fun.css'

/** A picture for every sound. One that has none here shows its name alone. */
const ICONS: Record<string, string> = {
  'Air horn': '📢', 'Party horn': '🎉', 'Clown horn': '🤡', 'Car horn': '🚗', 'Truck horn': '🚚', Foghorn: '🚢', 'Train whistle': '🚂', Vuvuzela: '🎺', 'Sad trombone': '😢', Fanfare: '👑',
  Ahooga: '📯', 'Party blower': '🥳', Kazoo: '🎶', 'Whoopee cushion': '🪑', Ratchet: '⚙️', 'Slip and crash': '🍌', Tiptoe: '👣', Bonk: '🔨', 'Magic twinkle': '✨', 'Trumpet laugh': '🎷',
  Applause: '👏', 'Wolf whistle': '😗', Laugh: '😂', 'Cork pop': '🍾', Firework: '🎆', 'Slide up': '↗️', 'Slide down': '↘️', 'Ba-dum-tss': '🥁', Ding: '🔔', Buzzer: '❌',
  Boing: '🌀', Zap: '⚡', Whoosh: '🏃', Splat: '🍅', Bubbles: '🛁', 'Squeaky toy': '🧸', Balloon: '🎈', 'Bomb drop': '💣', Siren: '🚨', UFO: '🛸',
  'Duck talk': '🐥', Chipmunk: '🐿️', Giggle: '🤭', 'Evil laugh': '😈', 'Uh-oh': '😬', Wheee: '🎢', 'Yoo-hoo': '👋', Wow: '😮', Ouch: '🤕', Grumble: '😤',
  Fart: '💨', 'Long fart': '🌫️', Squeaker: '🙊', 'Wet fart': '💦', 'Tiny toot': '🤫', Burp: '🥤', Raspberry: '😛', Hiccup: '😳', Snore: '😴', Kiss: '💋',
  Dog: '🐕', 'Little dog': '🐩', Cat: '🐈', Cow: '🐄', Sheep: '🐑', Pig: '🐖', Horse: '🐎', Rooster: '🐓', Duck: '🦆', Chicken: '🐔',
  Donkey: '🐴', Goat: '🐐', Turkey: '🦃', Goose: '🦢', Seagull: '🕊️', Lion: '🦁', Mosquito: '🦟', Mouse: '🐁', Parrot: '🦜', Woodpecker: '🪵',
  Frog: '🐸', Owl: '🦉', Wolf: '🐺', Crow: '🐦', Songbird: '🐤', Cuckoo: '🕰️', Cricket: '🦗', Bee: '🐝', Elephant: '🐘', Monkey: '🐒',
  'Glass smash': '🥂', 'Car crash': '💥', 'Pots and pans': '🍳', Explosion: '🧨', 'Door slam': '🚪', Tumble: '🤸', Timber: '🌲', Punch: '👊', Clang: '⚒️', Dishes: '🍽️',
  Rain: '🌧️', Downpour: '⛈️', Wind: '🍃', 'Howling wind': '🌬️', Fire: '🔥', Thunder: '🌩️', 'Sea waves': '🌊', Stream: '🏞️', Night: '🌙', Drips: '💧',
}

/** The name of the sound a Fun track plays as a tune over the keys; null when every sound has its own pad, or it is another instrument. */
export function funTune(track: Track): string | null {
  return track.inst?.type === 'fun' ? (FUN_NAMES[funOne(track.inst.params)] ?? null) : null
}

/** Back from one sound on the keys to the whole box. */
export function FunBack({ track }: { track: Track }) {
  const inst = track.inst
  if (!inst || funTune(track) === null) return null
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
          <span aria-hidden="true">🎲</span> Surprise me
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
      <Pads trackId={track.id} pads={shown.map((p) => ({ note: p.note, label: p.label, sub: p.held ? 'hold' : undefined, icon: ICONS[p.label] }))} />
    </div>
  )
}
