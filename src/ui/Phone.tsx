import { useEffect, useRef, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { typedNumber } from '../core/time'
import { store, useHistory, useProject } from '../state/store'
import { phoneOf, ui, useUI, type UIState } from '../state/ui'
import { goHome, selectTrack } from './actions'
import { MAC, key, openMenu, type CtxItem } from './ContextMenu'
import { Icon, IconBtn, Seg } from './controls'
import { Dialog } from './Dialogs'
import { allMenus, Position, Signature } from './TopBar'

/**
 * The phone layout. A phone is too small for tracks, an editor and three rows of bars at once, so here one thing
 * fills the screen at a time, as in GarageBand on a phone: the tracks, the keys, the editor, the sound or the mixer.
 * Held upright, play and record sit at the bottom by the thumb with the five tabs under them; on its side, the tabs
 * are a rail at the left and everything else is one slim bar, so the keys and the timeline get the full height.
 *
 * The tabs are the same `view` and `panel` the larger layout uses, so every menu and button that opens the editor,
 * the sound or the effects lands on the right screen here too.
 */

export type PhoneTab = 'tracks' | 'keys' | 'editor' | 'sound' | 'mix'

/** Which tab is showing, read from what the larger layout calls the view and the open panel. */
export function phoneTab(s: Pick<UIState, 'view' | 'panel'>): PhoneTab {
  if (s.panel === 'keys') return 'keys'
  if (s.panel === 'editor') return 'editor'
  if (s.panel === 'sound' || s.panel === 'fx') return 'sound'
  // the loops are a page of the tracks: they go onto the timeline
  if (s.panel === 'loops') return 'tracks'
  return s.view === 'mixer' ? 'mix' : 'tracks'
}

/** Go to a tab. The Tracks tab pressed again leaves the clips or the loops for the timeline. */
export function goTab(t: PhoneTab) {
  const s = ui.state
  if (t === 'tracks') ui.set({ panel: null, view: s.view === 'mixer' || phoneTab(s) === 'tracks' ? 'arrange' : s.view })
  else if (t === 'mix') ui.set({ panel: null, view: 'mixer' })
  else ui.set({ panel: t })
}

/** Follow the size of the screen: a phone turned round, a window made small. */
export function watchPhone() {
  const fit = () => {
    const phone = phoneOf(window.innerWidth, window.innerHeight)
    ui.set({ phone })
    // the start page, the menus and the sheets live outside the frame: they read the phone from the page itself
    if (phone) document.documentElement.dataset.phone = phone
    else delete document.documentElement.dataset.phone
  }
  window.addEventListener('resize', fit)
  window.addEventListener('orientationchange', fit)
  fit()
}

const TABS: { id: PhoneTab; label: string; icon: string; title: string }[] = [
  { id: 'tracks', label: 'Tracks', icon: 'list', title: 'The timeline: every track and what is on it' },
  { id: 'keys', label: 'Keys', icon: 'keys', title: 'Play the selected track with keys or pads' },
  { id: 'editor', label: 'Edit', icon: 'pencil', title: 'Edit the notes, the beat or the recording' },
  { id: 'sound', label: 'Sound', icon: 'wave', title: 'The sound of the selected track, and its effects' },
  { id: 'mix', label: 'Mix', icon: 'mixer', title: 'Faders, pan and sends' },
]

/** The five places, as a bar along the bottom (upright) or a rail at the left (on its side). */
export function PhoneTabs() {
  const tab = useUI(phoneTab)
  return (
    <nav className="ptabs" aria-label="Screens">
      {TABS.map((t) => (
        <button type="button" key={t.id} className={`ptab ${tab === t.id ? 'on' : ''}`} aria-label={t.label} aria-pressed={tab === t.id} onClick={() => goTab(t.id)}>
          <Icon n={t.icon} size={22} />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  )
}

/** The track the keys, the editor and the sound are about, and the way to another without going back to the tracks. */
function TrackPick() {
  const tracks = useProject((p) => p.tracks)
  const sel = useUI((s) => s.selTrack)
  const track = tracks.find((t) => t.id === sel)
  const ref = useRef<HTMLButtonElement>(null)
  const sub = !track ? 'Tap to choose' : track.kind === 'audio' ? 'Audio' : track.kind === 'bus' ? 'Bus' : track.inst?.preset || ''
  return (
    <button
      type="button"
      className="ptitle ptrack"
      ref={ref}
      style={{ '--c': track?.color ?? 'var(--line-strong)' } as CSSProperties}
      aria-label={track ? `Track: ${track.name}. Tap for another track.` : 'Choose a track'}
      onClick={() => {
        const r = ref.current!.getBoundingClientRect()
        const items: CtxItem[] = tracks.map((t) => ({ label: t.name, checked: t.id === sel, onClick: () => selectTrack(t.id) }))
        items.push({ label: 'New track…', icon: 'plus', sep: tracks.length > 0, onClick: () => ui.set({ dialog: 'addTrack' }) })
        openMenu({ clientX: r.left, clientY: r.bottom + 6 }, items, 'Tracks')
      }}
    >
      <span className="ptrack-dot" aria-hidden="true" />
      <span className="ptitle-text">
        <strong>{track ? track.name : 'No track'}</strong>
        {sub ? <small>{sub}</small> : null}
      </span>
      <Icon n="down" size={16} />
    </button>
  )
}

/** The slim bar at the top: the menu, what you are looking at, undo and redo. */
export function PhoneTop() {
  const tab = useUI(phoneTab)
  const name = useProject((p) => p.name)
  const hist = useHistory()
  // the window (or the tab) is named after the song, as a desktop app would be
  useEffect(() => {
    document.title = name.trim() ? `${name.trim()} - MUSI` : 'MUSI'
    return () => void (document.title = 'MUSI')
  }, [name])
  return (
    <header className="ptop">
      {/* the same sheet every other menu on a phone is, not a list hanging from the button */}
      <div className="menu">
        <button type="button" className="btn menu-btn" aria-haspopup="menu" aria-label="Menu" onClick={(e) => openMenu(e, allMenus(), 'Menu')}>
          <Icon n="menu" />
        </button>
      </div>
      {tab === 'tracks' || tab === 'mix' ? (
        <button type="button" className="ptitle" aria-label={`Song: ${name || 'Untitled'}. Tap for its name, tempo and time.`} onClick={() => ui.set({ dialog: 'song' })}>
          <span className="ptitle-text">
            <strong>{name.trim() || 'Untitled song'}</strong>
          </span>
          <Icon n="down" size={16} />
        </button>
      ) : (
        <TrackPick />
      )}
      <IconBtn icon="undo" label="Undo" keys={key('Z')} disabled={!hist.undo} onClick={() => store.undo()} />
      <IconBtn icon="redo" label="Redo" keys={MAC ? '⇧⌘Z' : 'Ctrl+Y'} disabled={!hist.redo} onClick={() => store.redo()} />
    </header>
  )
}

/** Play, record and where the song is: by the thumb when upright, in the top bar on its side. */
export function PhoneTransport() {
  const playing = useUI((s) => s.playing)
  const recording = useUI((s) => s.recording)
  const loopOn = useProject((p) => p.loop.on)
  const metro = useProject((p) => p.metro)
  const bpm = useProject((p) => p.bpm)
  const sigNum = useProject((p) => p.sigNum)
  const sigDen = useProject((p) => p.sigDen)
  return (
    <div className="ptrans">
      <div className="transport">
        <IconBtn icon="start" label="Back to start" onClick={() => host.seek(store.project.loop.on ? store.project.loop.start : 0)} />
        <IconBtn icon={playing ? 'stop' : 'play'} label={playing ? 'Stop' : 'Play'} className={`play ${playing ? 'on' : ''}`} size={24} onClick={() => (playing ? host.stop() : host.play())} />
        <IconBtn icon="rec" label={recording ? 'Stop recording' : 'Record'} className={`rec ${recording ? 'on' : ''}`} size={24} onClick={() => void host.record()} />
        <IconBtn icon="loop" label="Loop the shaded bars" on={loopOn} onClick={() => store.update((p) => void (p.loop.on = !p.loop.on), { undo: false })} />
      </div>
      <Position />
      <button type="button" className="ptempo" aria-label={`Tempo ${bpm}, ${sigNum}/${sigDen} time, metronome ${metro ? 'on' : 'off'}. Tap to change.`} onClick={() => ui.set({ dialog: 'song' })}>
        <strong>{bpm}</strong>
        <small>
          {metro ? <Icon n="metro" size={12} /> : null}
          {sigNum}/{sigDen}
        </small>
      </button>
    </div>
  )
}

/** The song's own settings, in one sheet: its name, tempo, time, the metronome and the count-in. */
export function SongSheet() {
  const open = useUI((s) => s.dialog === 'song')
  const name = useProject((p) => p.name)
  const bpm = useProject((p) => p.bpm)
  const metro = useProject((p) => p.metro)
  const countIn = useProject((p) => p.countIn)
  const loopOn = useProject((p) => p.loop.on)
  const jamOn = useUI((s) => s.jam)
  const taps = useRef<number[]>([])
  if (!open) return null
  const setBpm = (n: number) => store.update((p) => void (p.bpm = Math.round(Math.min(300, Math.max(30, n)) * 10) / 10), { key: 'bpm' })
  const flag = (label: string, on: boolean, title: string, flip: () => void) => (
    <button type="button" className={`btn toggle ${on ? 'on' : ''}`} aria-pressed={on} title={title} onClick={flip}>
      {label}
    </button>
  )
  return (
    <Dialog title="Song">
      <div className="song-sheet">
        <label className="song-field">
          <span>Name</span>
          <input aria-label="Song name" value={name} onChange={(e) => store.update((p) => void (p.name = e.target.value), { key: 'name' })} />
        </label>
        <div className="song-field">
          <span>Tempo</span>
          <div className="song-tempo">
            <IconBtn icon="minus" label="Slower" onClick={() => setBpm(bpm - 1)} />
            <input
              aria-label="Tempo in beats per minute"
              inputMode="decimal"
              key={bpm}
              defaultValue={bpm}
              onBlur={(e) => setBpm(typedNumber(e.target.value) || bpm)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            <IconBtn icon="plus" label="Faster" onClick={() => setBpm(bpm + 1)} />
            <button
              type="button"
              className="btn"
              title="Tap along to set the tempo"
              onClick={() => {
                const now = performance.now()
                const t = taps.current.filter((x) => now - x < 2500)
                t.push(now)
                taps.current = t.slice(-6)
                if (t.length >= 3) setBpm(60000 / ((t[t.length - 1] - t[0]) / (t.length - 1)))
              }}
            >
              Tap
            </button>
          </div>
        </div>
        <div className="song-field">
          <span>Time</span>
          <Signature />
        </div>
        <div className="song-flags">
          {flag('Metronome', metro, 'A click on every beat', () => store.update((p) => void (p.metro = !p.metro), { undo: false }))}
          {flag('Count-in', countIn, 'Count in one bar before recording', () => store.update((p) => void (p.countIn = !p.countIn), { undo: false }))}
          {flag('Loop', loopOn, 'Loop the shaded bars', () => store.update((p) => void (p.loop.on = !p.loop.on), { undo: false }))}
        </div>
        <div className="song-links">
          <button type="button" className="btn" onClick={() => ui.set({ dialog: 'jam' })}>
            {jamOn ? <span className="jam-dot" /> : null}
            {jamOn ? 'Jam is on' : 'Jam with another device'}
          </button>
          <button type="button" className="btn" onClick={() => ui.set({ dialog: 'settings' })}>
            <Icon n="gear" size={18} /> Settings
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              ui.set({ dialog: null })
              void goHome()
            }}
          >
            <Icon n="home" size={18} /> All songs
          </button>
        </div>
      </div>
    </Dialog>
  )
}

/**
 * Above the sound of a track. An instrument has more than one screen holds comfortably, so its sound is three pages:
 * the list of sounds to choose from, the controls of the one chosen, and the effects it goes through. A recording has
 * no list of sounds, so it has two.
 */
export function SoundSwitch() {
  const panel = useUI((s) => s.panel)
  const page = useUI((s) => s.soundPage)
  const sel = useUI((s) => s.selTrack)
  const kind = useProject((p) => p.tracks.find((t) => t.id === sel)?.kind)
  const hasSounds = useProject((p) => !!p.tracks.find((t) => t.id === sel)?.inst)
  type V = 'list' | 'knobs' | 'fx'
  const go = (v: V) => (v === 'fx' ? ui.set({ panel: 'fx' }) : ui.set({ panel: 'sound', soundPage: v }))
  const options: { v: V; label: string; title: string }[] = hasSounds
    ? [
        { v: 'list', label: 'Sounds', title: 'Choose a sound' },
        { v: 'knobs', label: 'Controls', title: 'Shape the sound you chose' },
        { v: 'fx', label: 'Effects', title: 'What the sound goes through' },
      ]
    : [
        { v: 'list', label: kind === 'audio' ? 'Input' : 'Instrument', title: kind === 'audio' ? 'The microphone or the interface this track records' : 'The sound itself' },
        { v: 'fx', label: 'Effects', title: 'What the sound goes through' },
      ]
  return (
    <div className="pscreen-head">
      <Seg label="The sound of this track" value={panel === 'fx' ? 'fx' : hasSounds ? page : 'list'} onChange={go} options={options} />
    </div>
  )
}

/** Above the loops: the way back to the timeline they go onto. */
export function LoopsBack() {
  return (
    <div className="pscreen-head">
      <button type="button" className="btn small" onClick={() => ui.set({ panel: null, view: 'arrange' })}>
        <Icon n="left" size={16} /> Timeline
      </button>
      <strong>Loops</strong>
    </div>
  )
}
