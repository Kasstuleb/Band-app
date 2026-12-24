import { useEffect, useRef } from 'react'
import { shortcuts } from '../audio/keyboard'
import { anyClip } from '../core/ops'
import { effects } from '../engine/registry'
import { store, useProject } from '../state/store'
import { ui, useUI, type Panel } from '../state/ui'
import { flushSave } from '../state/projects'
import { copySelectedClip, cutSelectedClip, deleteSelectedClip, duplicateSelectedClip, importAudioFile, pasteCopiedClip } from './actions'
import { ContextMenuHost } from './ContextMenu'
import { Arrange } from './Arrange'
import { AudioEditor } from './AudioEditor'
import { Icon, IconBtn } from './controls'
import { Dialogs, Start } from './Dialogs'
import { ExtraDialogs } from './Extras'
import { Keys } from './Keys'
import { Launcher } from './Launcher'
import { importMidiFile } from './menu'
import { Mixer } from './Mixer'
import { PianoRoll } from './PianoRoll'
import { FxChain, SoundPanel } from './Sound'
import { StepSeq } from './StepSeq'
import { TopBar } from './TopBar'

export function App() {
  const started = useUI((s) => s.started)
  const view = useUI((s) => s.view)
  useEffect(() => {
    shortcuts.onDelete = deleteSelectedClip
    shortcuts.onDuplicate = duplicateSelectedClip
    shortcuts.onCopy = copySelectedClip
    shortcuts.onCut = cutSelectedClip
    shortcuts.onPaste = () => pasteCopiedClip()
    shortcuts.onSave = () => {
      void flushSave().then(() => ui.toast('Saved. Band saves by itself as you work.'))
      return true
    }
  }, [])
  if (!started) {
    return (
      <>
        <Start />
        <Dialogs />
      </>
    )
  }
  return (
    <div
      className="app"
      onContextMenu={(e) => {
        // like a desktop app: no browser menu, except where text is being typed
        const el = e.target as HTMLElement
        if (!(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) e.preventDefault()
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        const all = [...e.dataTransfer.files]
        const midi = all.filter((f) => /\.(mid|midi)$/i.test(f.name))
        const files = all.filter((f) => !midi.includes(f) && (f.type.startsWith('audio/') || /\.(wav|mp3|m4a|aac|ogg|flac|aif|aiff)$/i.test(f.name)))
        if (!files.length && !midi.length) return
        e.preventDefault()
        midi.forEach((f) => void importMidiFile(f, f.name))
        const lane = (e.target as HTMLElement).closest?.('[data-lane]') as HTMLElement | null
        files.forEach((f) => void importAudioFile(f, f.name, lane?.dataset.lane))
      }}
    >
      <TopBar />
      <main className="main">{view === 'mixer' ? <Mixer /> : view === 'launcher' ? <Launcher /> : <Arrange />}</main>
      <Bottom />
      <Dialogs extra={<ExtraDialogs />} />
      <ContextMenuHost />
    </div>
  )
}

const TABS: { id: Exclude<Panel, null>; label: string; icon: string }[] = [
  { id: 'editor', label: 'Editor', icon: 'pencil' },
  { id: 'sound', label: 'Sound', icon: 'wave' },
  { id: 'fx', label: 'Effects', icon: 'mixer' },
  { id: 'keys', label: 'Keys', icon: 'keys' },
]

function Bottom() {
  const panel = useUI((s) => s.panel)
  const height = useUI((s) => s.panelH)
  const selTrack = useUI((s) => s.selTrack)
  const selClip = useUI((s) => s.selClip)
  const track = useProject((p) => p.tracks.find((t) => t.id === selTrack))
  const clip = useProject((p) => anyClip(p, selClip)?.clip ?? null)
  const drag = useRef<{ y: number; h: number } | null>(null)
  const hasFx = effects().length > 0
  const tabs = TABS.filter((t) => t.id !== 'fx' || hasFx)
  const open = panel !== null

  let body = null
  if (panel === 'editor') {
    if (track && clip && clip.kind === 'midi') body = <PianoRoll clipKey={selClip!} track={track} />
    else if (track && track.inst?.type === 'drums' && (!clip || clip.kind === 'pattern')) body = <StepSeq track={track} clipKey={clip ? selClip : null} />
    else if (track && clip && clip.kind === 'audio') body = <AudioEditor clipKey={selClip!} track={track} />
    else body = <div className="empty">{track ? 'Select a region to edit it, or double-tap an empty spot on the track to make one.' : 'Select a track.'}</div>
  } else if (panel === 'sound') {
    body = track ? <SoundPanel track={track} /> : <div className="empty">Select a track to shape its sound.</div>
  } else if (panel === 'fx') {
    if (selTrack === 'master') body = <FxChain trackId="master" color="#f1ece4" name="the whole song" />
    else body = track ? <FxChain trackId={track.id} color={track.color} name={track.name} /> : <div className="empty">Select a track to add effects.</div>
  } else if (panel === 'keys') body = <Keys track={track} />

  return (
    <section className={`bottom ${open ? '' : 'closed'}`} style={{ height: open ? height : undefined }} aria-label="Editors">
      <div
        className="bottom-tabs"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { y: e.clientY, h: height }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d) ui.set({ panelH: Math.round(Math.min(window.innerHeight - 180, Math.max(180, d.h + d.y - e.clientY))), panel: panel ?? 'editor' })
        }}
        onPointerUp={() => (drag.current = null)}
      >
        {tabs.map((t) => (
          <button type="button" key={t.id} className={`tab ${panel === t.id ? 'on' : ''}`} aria-pressed={panel === t.id} onClick={() => ui.set({ panel: panel === t.id ? null : t.id })}>
            <Icon n={t.icon} size={18} />
            {t.label}
          </button>
        ))}
        <span className="grow grip" aria-hidden="true" />
        <IconBtn icon={open ? 'down' : 'up'} label={open ? 'Hide the editors' : 'Show the editors'} onClick={() => ui.set({ panel: open ? null : 'editor' })} />
      </div>
      {open ? <div className="bottom-body">{body}</div> : null}
    </section>
  )
}

export { store }
