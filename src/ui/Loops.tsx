import { useMemo, useState } from 'react'
import { host } from '../audio/host'
import { KEY_DEFAULT, LOOP_GENRES, LOOP_SETS, LOOPS, loopBeats, loopMinor, loopNotes, type Loop, type LoopKind, type SongKey } from '../core/loops'
import { NOTE_NAMES } from '../core/time'
import { getPlugin } from '../engine/registry'
import { useProject } from '../state/store'
import { useUI } from '../state/ui'
import { addLoopSet, addLoopToSong, setSongKey } from './actions'
import { openMenu } from './ContextMenu'
import { Icon, IconBtn, Seg } from './controls'

const KINDS: { v: LoopKind | 'all'; label: string }[] = [
  { v: 'all', label: 'All' },
  { v: 'drums', label: 'Drums' },
  { v: 'bass', label: 'Bass' },
  { v: 'chords', label: 'Chords' },
  { v: 'melody', label: 'Tunes' },
]
const KIND_NAME: Record<LoopKind, string> = { drums: 'Drums', bass: 'Bass', chords: 'Chords', melody: 'Tune' }
const KIND_COLOR: Record<LoopKind, string> = { drums: '#ffc53d', bass: '#6f9bff', chords: '#7ddc6e', melody: '#ff7fb6' }

/** The shape of a loop at a glance: its notes as small bars, low notes at the bottom. */
function Shape({ loop, songKey }: { loop: Loop; songKey: SongKey }) {
  const notes = useMemo(() => loopNotes(loop, songKey), [loop, songKey])
  const len = loopBeats(loop)
  let lo = 127
  let hi = 0
  for (const n of notes) {
    if (n.pitch < lo) lo = n.pitch
    if (n.pitch > hi) hi = n.pitch
  }
  const span = Math.max(6, hi - lo)
  const W = 120
  const H = 30
  return (
    <svg className="loop-shape" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true" preserveAspectRatio="none">
      {notes.map((n, i) => (
        <rect key={i} x={(n.start / len) * W} y={H - 3 - ((n.pitch - lo) / span) * (H - 5)} width={Math.max(1.2, (Math.min(n.len, 1) / len) * W - 0.6)} height={2.4} rx={1} fill={KIND_COLOR[loop.kind]} opacity={0.45 + (n.vel / 127) * 0.55} />
      ))}
    </svg>
  )
}

function Row({ loop, songKey, playing, inSet }: { loop: Loop; songKey: SongKey; playing: boolean; inSet: boolean }) {
  const sound = getPlugin(loop.inst)?.name ?? ''
  const menu = (at: { clientX: number; clientY: number }) =>
    openMenu(
      at,
      [
        { label: playing ? 'Stop' : 'Listen', icon: playing ? 'stop' : 'play', onClick: () => (playing ? host.stopLoop() : host.startLoop(loop)) },
        { label: 'Add to the song', icon: 'plus', sep: true, onClick: () => void addLoopToSong(loop) },
        { label: 'Add to the selected track', onClick: () => void addLoopToSong(loop, 'selected') },
        { label: 'Add to a new track', onClick: () => void addLoopToSong(loop, 'new') },
      ],
      loop.name,
    )
  return (
    <li
      className={`loop-row ${playing ? 'playing' : ''}`}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest('button')) addLoopToSong(loop)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        menu(e)
      }}
    >
      <button type="button" className={`btn icon-btn loop-play ${playing ? 'on' : ''}`} aria-label={playing ? `Stop ${loop.name}` : `Listen to ${loop.name}`} aria-pressed={playing} onClick={() => (playing ? host.stopLoop() : host.startLoop(loop))}>
        <Icon n={playing ? 'stop' : 'play'} size={18} />
      </button>
      <div className="loop-name">
        <strong>{inSet ? loop.name.slice(loop.set.length + 1) : loop.name}</strong>
        <span>{loop.desc}</span>
      </div>
      <Shape loop={loop} songKey={songKey} />
      <div className="loop-tags">
        <span className="tag" style={{ color: KIND_COLOR[loop.kind] }}>
          {KIND_NAME[loop.kind]}
        </span>
        <span className="tag">{loop.kind === 'drums' ? loop.preset : `${sound}: ${loop.preset}`}</span>
        {!inSet ? <span className="tag">{loop.genre}</span> : null}
      </div>
      <button type="button" className="btn small loop-add" aria-label={`Add ${loop.name} to the song`} onClick={() => void addLoopToSong(loop)}>
        <Icon n="plus" size={16} />
        Add
      </button>
      <IconBtn icon="more" label={`More for ${loop.name}`} onClick={(e) => menu(e)} />
    </li>
  )
}

/**
 * The loop library: ready-made parts that follow the song's tempo and key.
 * Listen to one, then add it: it lands at the playhead on a track with the
 * right sound, as ordinary notes or a drum pattern that can be changed.
 */
export function Loops() {
  const [kind, setKind] = useState<LoopKind | 'all'>('all')
  const [genre, setGenre] = useState('')
  const [q, setQ] = useState('')
  const songKey = useProject((p) => p.key) ?? KEY_DEFAULT
  const bpm = useProject((p) => p.bpm)
  const playing = useUI((s) => s.audition)
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = LOOPS.filter((l) => {
    if (kind !== 'all' && l.kind !== kind) return false
    if (genre && l.genre !== genre) return false
    if (!words.length) return true
    const hay = `${l.name} ${l.genre} ${l.desc} ${l.preset} ${l.track} ${KIND_NAME[l.kind]}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
  // with nothing filtered the loops are shown by set, the way they were written to go together
  const bySet = kind === 'all' && !words.length
  const sets = bySet ? LOOP_SETS.filter((s) => shown.some((l) => l.set === s)) : []
  const loose = bySet ? shown.filter((l) => !l.set) : shown
  return (
    <div className="loops">
      <div className="loops-bar">
        <input type="search" className="loops-search" placeholder="Search loops" aria-label="Search loops" value={q} onChange={(e) => setQ(e.target.value)} />
        <Seg value={kind} options={KINDS} onChange={setKind} label="Kind of loop" />
        <select aria-label="Style" value={genre} onChange={(e) => setGenre(e.target.value)}>
          <option value="">Any style</option>
          {LOOP_GENRES.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <span className="grow" />
        <label className="loops-key">
          <span>Key</span>
          <select aria-label="Key of the song" value={songKey.root} onChange={(e) => setSongKey({ root: Number(e.target.value) })}>
            {NOTE_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <select aria-label="Scale" value={songKey.scale} title="Loops are written in major or minor. Turn them all one way to mix loops from different sets." onChange={(e) => setSongKey({ scale: e.target.value as SongKey['scale'] })}>
          <option value="own">Major or minor, as written</option>
          <option value="major">All major</option>
          <option value="minor">All minor</option>
        </select>
      </div>
      <div className="loops-scroll">
        {shown.length === 0 ? <p className="loops-none">No loop matches. Try fewer words, or another style.</p> : null}
        {sets.map((s) => {
          const loops = shown.filter((l) => l.set === s)
          const any = loops[0]
          return (
            <section className="loop-set" key={s} aria-label={s}>
              <header>
                <h3>{s}</h3>
                <span className="muted">
                  {any.genre}, {loopMinor(any, songKey) ? 'minor' : 'major'}, written at {any.bpm} bpm
                </span>
                <span className="grow" />
                <button type="button" className="btn small" title="Add every part of this set, each on its own track" onClick={() => void addLoopSet(s)}>
                  Add all {LOOPS.filter((l) => l.set === s).length} parts
                </button>
              </header>
              <ul>
                {loops.map((l) => (
                  <Row key={l.id} loop={l} songKey={songKey} playing={playing === l.id} inSet />
                ))}
              </ul>
            </section>
          )
        })}
        {loose.length ? (
          <section className="loop-set" aria-label={bySet ? 'More drum loops' : 'Loops'}>
            {bySet ? (
              <header>
                <h3>More drum loops</h3>
              </header>
            ) : null}
            <ul>
              {loose.map((l) => (
                <Row key={l.id} loop={l} songKey={songKey} playing={playing === l.id} inSet={false} />
              ))}
            </ul>
          </section>
        ) : null}
        <p className="hint loops-foot">
          Loops play at the song’s tempo ({Math.round(bpm)} bpm) and in its key ({NOTE_NAMES[songKey.root]}). Each one is notes or a drum pattern, not a recording, so once added it can be changed like anything you played.
        </p>
      </div>
    </div>
  )
}
