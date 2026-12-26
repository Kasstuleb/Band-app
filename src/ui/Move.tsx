import { useEffect, useState } from 'react'
import { host } from '../audio/host'
import { anyClip } from '../core/ops'
import { barBeats, NOTE_NAMES } from '../core/time'
import { clipsIn, guessKey, movable, transpose, type Key, type Move, type Scope } from '../core/transpose'
import type { Note, Project } from '../core/types'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { Dialog } from './Dialogs'
import { Icon } from './controls'

const halfSteps = (n: number) => {
  const a = Math.abs(n)
  return a % 12 === 0 ? `${a / 12} octave${a === 12 ? '' : 's'}` : `${a} half step${a === 1 ? '' : 's'}`
}

/** Move a region, a track, a stretch of the song or all of it. Says why when it cannot be done. */
export function moveMusic(scope: Scope, move: Move, clipKey = ui.state.selClip, quiet = false): boolean {
  const before = scope === 'loop' ? anyClip(store.project, clipKey) : null
  let no: ReturnType<typeof transpose> = null
  store.update((p) => void (no = transpose(p, scope, clipKey, ui.state.selTrack, move)))
  if (no) {
    const f = anyClip(store.project, clipKey)
    ui.toast(
      no === 'reach'
        ? 'That is as far as it goes: a note would fall off the keyboard, or a recording would move more than an octave.'
        : no === 'audio'
          ? 'Recordings move by half steps and octaves, not by steps of a key.'
          : f && !movable(f.track)
            ? 'Drums have no higher or lower notes. To tune a drum, use Tune in the Sound tab.'
            : 'There are no notes or recordings there to move yet.',
      4500,
    )
    return false
  }
  // cutting the stretch out may have shortened the selected region; it is still there
  if (before && !anyClip(store.project, clipKey)) ui.set({ selClip: null })
  if (!quiet && 'semis' in move) ui.toast(`Moved ${move.semis > 0 ? 'up' : 'down'} ${halfSteps(move.semis)}`, 1600)
  return true
}

/** Alt (Option) with the up and down arrows: the selected region by a half step, with Shift by an octave. */
export function moveSelected(dy: number, big: boolean): boolean {
  if (!anyClip(store.project, ui.state.selClip)) return false
  moveMusic('region', { semis: dy * (big ? 12 : 1) })
  return true
}

function barsOfLoop(p: Project): string {
  const bar = barBeats(p)
  const a = Math.floor(p.loop.start / bar + 1e-6) + 1
  const b = Math.max(a, Math.ceil(p.loop.end / bar - 1e-6))
  return a === b ? `Bar ${a}` : `Bars ${a} to ${b}`
}

function Row({ name, hint, down, up, onMove, disabled }: { name: string; hint: string; down: string; up: string; onMove: (dir: -1 | 1) => void; disabled?: boolean }) {
  return (
    <div className="move-row" role="group" aria-label={name}>
      <div className="move-what">
        <strong>{name}</strong>
        <span className="hint">{hint}</span>
      </div>
      <button type="button" className="btn" aria-label={down} disabled={disabled} onClick={() => onMove(-1)}>
        <Icon n="down" size={18} /> Down
      </button>
      <button type="button" className="btn" aria-label={up} disabled={disabled} onClick={() => onMove(1)}>
        <Icon n="up" size={18} /> Up
      </button>
    </div>
  )
}

/** Bring a region, a track, the looped bars or the whole song up or down. */
export function MoveDialog() {
  const song = useProject((p) => p)
  const sel = useUI((s) => s.selClip)
  const selTrack = useUI((s) => s.selTrack)
  const playing = useUI((s) => s.playing)
  const [scope, setScope] = useState<Scope>(ui.state.moveScope)
  const [sum, setSum] = useState({ semis: 0, steps: 0 })
  const region = anyClip(song, sel)
  const track = song.tracks.find((t) => t.id === selTrack) ?? region?.track ?? null
  const found = clipsIn(song, scope, sel, selTrack)
  const audio = found.some((f) => f.clip.kind === 'audio')
  // the song's own key if it has one, else what the notes sound like
  const [key, setKey] = useState<Key>(() => {
    const k = song.key
    if (k && k.scale !== 'own') return { root: k.root, minor: k.scale === 'minor' }
    const near = clipsIn(song, ui.state.moveScope, ui.state.selClip, ui.state.selTrack)
    return guessKey((near.length ? near : clipsIn(song, 'song', null, null)).flatMap((f): Note[] => (f.clip.kind === 'midi' ? f.clip.notes : [])))
  })
  useEffect(() => setSum({ semis: 0, steps: 0 }), [scope, sel])

  const go = (move: Move) => {
    if (!moveMusic(scope, move, sel, true)) return
    if ('semis' in move) {
      setSum((s) => ({ ...s, semis: s.semis + move.semis }))
      if (scope === 'song') setKey((k) => ({ ...k, root: (((k.root + move.semis) % 12) + 12) % 12 }))
    } else setSum((s) => ({ ...s, steps: s.steps + move.steps }))
  }
  const said = [
    sum.semis ? `${sum.semis > 0 ? 'up' : 'down'} ${halfSteps(sum.semis)}` : '',
    sum.steps ? `${sum.steps > 0 ? 'up' : 'down'} ${Math.abs(sum.steps)} ${Math.abs(sum.steps) === 1 ? 'note' : 'notes'} of the key` : '',
  ].filter(Boolean)
  const scopes: { v: Scope; name: string; sub: string; off: boolean }[] = [
    { v: 'region', name: 'This region', sub: region ? region.clip.name : 'None selected', off: !region },
    { v: 'track', name: 'This track', sub: track ? track.name : 'None selected', off: !track },
    { v: 'loop', name: barsOfLoop(song), sub: 'Looped bars', off: song.loop.end <= song.loop.start },
    { v: 'song', name: 'Whole song', sub: 'Every track', off: false },
  ]
  const none = found.length === 0
  return (
    <Dialog title="Move up or down">
      <div className="move">
        <div className="move-scopes" role="radiogroup" aria-label="What to move">
          {scopes.map((s) => (
            <button type="button" key={s.v} role="radio" aria-checked={scope === s.v} className={`move-scope ${scope === s.v ? 'on' : ''}`} disabled={s.off} onClick={() => setScope(s.v)}>
              <strong>{s.name}</strong>
              <span>{s.sub}</span>
            </button>
          ))}
        </div>
        <Row name="Half step" hint="The next key on the piano, black or white" down="Down a half step" up="Up a half step" disabled={none} onMove={(d) => go({ semis: d })} />
        <Row name="Octave" hint="The same notes, higher or lower" down="Down an octave" up="Up an octave" disabled={none} onMove={(d) => go({ semis: d * 12 })} />
        <Row name="Note in the key" hint={audio ? 'For notes only, not recordings' : 'The next note that fits the key below'} down="Down a note in the key" up="Up a note in the key" disabled={none || audio} onMove={(d) => go({ steps: d, key })} />
        <div className="move-key">
          <label className="field">
            <span>Key</span>
            <select aria-label="Key" value={key.root} disabled={audio} onChange={(e) => setKey((k) => ({ ...k, root: Number(e.target.value) }))}>
              {NOTE_NAMES.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <select aria-label="Major or minor" value={key.minor ? 'minor' : 'major'} disabled={audio} onChange={(e) => setKey((k) => ({ ...k, minor: e.target.value === 'minor' }))}>
            <option value="major">major</option>
            <option value="minor">minor</option>
          </select>
        </div>
        <p className="move-said" aria-live="polite">
          {none ? (scope === 'region' && region ? 'Drums have no higher or lower notes. To tune a drum, use Tune in the Sound tab.' : 'There is nothing here to move yet.') : said.length ? `Moved ${said.join(', and ')}.` : 'Drums always stay as they are.'}
        </p>
        <div className="row end move-end">
          <button type="button" className="btn" onClick={() => host.toggle()}>
            <Icon n={playing ? 'stop' : 'play'} size={18} /> {playing ? 'Stop' : 'Listen'}
          </button>
          <button type="button" className="btn primary" onClick={() => ui.set({ dialog: null })}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  )
}
