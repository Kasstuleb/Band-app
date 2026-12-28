import { moveSelected } from './Move'
import { useEffect, useRef } from 'react'
import { shortcuts } from '../audio/keyboard'
import { anyClip } from '../core/ops'
import type { Track } from '../core/types'
import { pickFile } from '../state/files'
import { effects } from '../engine/registry'
import { store, useProject } from '../state/store'
import { ui, useUI, type Panel } from '../state/ui'
import { flushSave } from '../state/projects'
import { addRegion, AUDIO_TYPES, copySelectedClip, cutSelectedClip, deleteSelectedClip, duplicateSelectedClip, importAudioFile, nudgeSelectedClip, pasteCopiedClip, rippleDeleteSelectedClip, splitAtPlayhead, stepPlayhead, trimSelectedClip, zoomBy } from './actions'
import { ContextMenuHost } from './ContextMenu'
import { Arrange } from './Arrange'
import { VibratoBloom } from './Bloom'
import { AudioEditor } from './AudioEditor'
import { Icon, IconBtn } from './controls'
import { Dialogs, Start } from './Dialogs'
import { ExtraDialogs } from './Extras'
import { Keys } from './Keys'
import { Loops } from './Loops'
import { Launcher } from './Launcher'
import { importMidiFile } from './menu'
import { MenuBar } from './MenuBar'
import { Mixer } from './Mixer'
import { LoopsBack, PhoneTabs, PhoneTop, PhoneTransport, SongSheet, SoundSwitch } from './Phone'
import { PianoRoll } from './PianoRoll'
import { FxChain, SoundBrowser, SoundPanel } from './Sound'
import { StepSeq } from './StepSeq'
import { TooltipHost } from './Tooltip'
import { TopBar } from './TopBar'

export function App() {
  const started = useUI((s) => s.started)
  const view = useUI((s) => s.view)
  const skin = useUI((s) => s.skin)
  const browser = useUI((s) => s.browser)
  const phone = useUI((s) => s.phone)
  const panel = useUI((s) => s.panel)
  const soundPage = useUI((s) => s.soundPage)
  useEffect(() => {
    shortcuts.onDelete = deleteSelectedClip
    shortcuts.onDuplicate = duplicateSelectedClip
    shortcuts.onCopy = copySelectedClip
    shortcuts.onCut = cutSelectedClip
    shortcuts.onPaste = () => pasteCopiedClip()
    shortcuts.onNudge = nudgeSelectedClip
    shortcuts.onTranspose = moveSelected
    shortcuts.onSplit = (all) => (ui.state.view === 'arrange' ? splitAtPlayhead(all) : false)
    shortcuts.onTrim = (side) => (ui.state.view === 'arrange' ? trimSelectedClip(side) : false)
    shortcuts.onRipple = rippleDeleteSelectedClip
    shortcuts.onTool = (tool) => {
      ui.set({ tool: tool ?? (ui.state.tool === 'cut' ? 'select' : 'cut') })
      return true
    }
    shortcuts.onStep = (dir, big) => {
      stepPlayhead(dir, big)
      return true
    }
    shortcuts.onZoom = (dir) => {
      zoomBy(dir > 0 ? 1.3 : 1 / 1.3)
      return true
    }
    shortcuts.onSave = () => {
      void flushSave().then((ok) => ok && ui.toast('Saved. MUSI saves by itself as you work.'))
      return true
    }
  }, [])
  // How much room the bars at the top leave. The editors below never take all of it, and on a screen too short for
  // tracks and an editor together (a phone on its side) it is one or the other.
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const app = frame.current
    const head = app?.querySelector('.chrome')
    if (!app || !head) return
    let first = true
    const fit = () => {
      const h = Math.round(head.getBoundingClientRect().height)
      const short = window.innerHeight - h < 520
      app.style.setProperty('--head-h', `${h}px`)
      app.classList.toggle('short', short)
      if (first) {
        // a song opens on its tracks there, not on an editor that hides them
        if (short) {
          if (ui.state.panel !== null) ui.set({ panel: null })
        } else {
          // and on a small screen the editors start low enough to leave two tracks in sight
          const room = window.innerHeight - h - 270
          if (ui.state.panelH > room) ui.set({ panelH: Math.max(180, room) })
        }
      }
      first = false
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(head)
    window.addEventListener('resize', fit)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [started, !!phone])
  // On a phone a song opens on its tracks: the editors are screens of their own there, a tab away.
  useEffect(() => {
    if (started && ui.state.phone) ui.set({ panel: null })
  }, [started, !!phone])
  if (!started) {
    return (
      <>
        <Start />
        <Dialogs />
        <TooltipHost />
      </>
    )
  }
  const shell = {
    onContextMenu: (e: React.MouseEvent) => {
      // like a desktop app: no browser menu, except where text is being typed
      const el = e.target as HTMLElement
      if (!(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) e.preventDefault()
    },
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault()
    },
    onDrop: (e: React.DragEvent) => {
      const all = [...e.dataTransfer.files]
      const midi = all.filter((f) => /\.(mid|midi)$/i.test(f.name))
      const files = all.filter((f) => !midi.includes(f) && (f.type.startsWith('audio/') || /\.(wav|mp3|m4a|aac|ogg|flac|aif|aiff)$/i.test(f.name)))
      if (!files.length && !midi.length) return
      e.preventDefault()
      midi.forEach((f) => void importMidiFile(f, f.name))
      const lane = (e.target as HTMLElement).closest?.('[data-lane]') as HTMLElement | null
      files.forEach((f) => void importAudioFile(f, f.name, lane?.dataset.lane))
    },
  }
  if (phone) {
    // One thing at a time. The tracks (or the mixer, or the clips) stay where they are underneath, so the timeline
    // is where it was left; a screen opened from a tab lies over them.
    return (
      <div className={`app phone ${phone} ${panel ? 'covered' : ''}`} {...shell}>
        <PhoneTop />
        <main className="main" key={'main-' + skin}>
          {view === 'mixer' ? <Mixer /> : view === 'launcher' ? <Launcher /> : <Arrange />}
        </main>
        {panel ? (
          <section className={`pscreen p-${panel}${panel === 'sound' ? ' sp-' + soundPage : ''}`} key={'screen-' + skin} aria-label={panel === 'fx' ? 'Effects' : panel[0].toUpperCase() + panel.slice(1)}>
            {panel === 'sound' || panel === 'fx' ? <SoundSwitch /> : panel === 'loops' ? <LoopsBack /> : null}
            <div className="bottom-body">
              <PanelBody panel={panel} />
            </div>
          </section>
        ) : null}
        <PhoneTransport />
        <PhoneTabs />
        <VibratoBloom />
        <Dialogs
          extra={
            <>
              <ExtraDialogs />
              <SongSheet />
            </>
          }
        />
        <ContextMenuHost />
        <TooltipHost />
      </div>
    )
  }
  return (
    <div
      className="app"
      ref={frame}
      {...shell}
    >
      {/* one row of the page, whether or not the menu bar is showing */}
      <div className="chrome">
        <MenuBar />
        <TopBar />
      </div>
      {/* drawn afresh when the skin changes: the editors paint their canvases in its colours */}
      <main className="main" key={'main-' + skin}>
        {view === 'mixer' ? <Mixer /> : view === 'launcher' ? <Launcher /> : <Arrange />}
        {browser && view === 'arrange' ? <SoundBrowser /> : null}
      </main>
      <Bottom key={'bottom-' + skin} />
      <VibratoBloom />
      <Dialogs extra={<ExtraDialogs />} />
      <ContextMenuHost />
      <TooltipHost />
    </div>
  )
}

const TABS: { id: Exclude<Panel, null>; label: string; icon: string }[] = [
  { id: 'editor', label: 'Editor', icon: 'pencil' },
  { id: 'sound', label: 'Sound', icon: 'wave' },
  { id: 'fx', label: 'Effects', icon: 'mixer' },
  { id: 'keys', label: 'Keys', icon: 'keys' },
  { id: 'loops', label: 'Loops', icon: 'loop' },
]

/** What an open panel shows: the editor that fits the selection, the sound, the effects, the keys or the loops. */
function PanelBody({ panel }: { panel: Exclude<Panel, null> }) {
  const selTrack = useUI((s) => s.selTrack)
  const selClip = useUI((s) => s.selClip)
  const track = useProject((p) => p.tracks.find((t) => t.id === selTrack))
  const clip = useProject((p) => anyClip(p, selClip)?.clip ?? null)
  if (panel === 'editor') {
    if (track && clip && clip.kind === 'midi') return <PianoRoll clipKey={selClip!} track={track} />
    if (track && track.inst?.type === 'drums' && (!clip || clip.kind === 'pattern')) return <StepSeq track={track} clipKey={clip ? selClip : null} />
    if (track && clip && clip.kind === 'audio') return <AudioEditor clipKey={selClip!} track={track} />
    return <EmptyEditor track={track ?? null} />
  }
  if (panel === 'sound') return track ? <SoundPanel track={track} /> : <div className="empty">Select a track to shape its sound.</div>
  if (panel === 'fx') {
    if (selTrack === 'master') return <FxChain trackId="master" color="#f1ece4" name="the whole song" />
    return track ? <FxChain trackId={track.id} color={track.color} name={track.name} /> : <div className="empty">Select a track to add effects.</div>
  }
  if (panel === 'keys') return <Keys track={track} />
  return <Loops />
}

/** The height of the editors when they are made tall: most of the window, with two tracks still in sight above. */
const tallPanel = () => Math.max(340, Math.round(Math.min(window.innerHeight - 300, window.innerHeight * 0.66)))

function Bottom() {
  const panel = useUI((s) => s.panel)
  const height = useUI((s) => s.panelH)
  const drag = useRef<{ y: number; h: number } | null>(null)
  const hasFx = effects().length > 0
  const tabs = TABS.filter((t) => t.id !== 'fx' || hasFx)
  const open = panel !== null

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
        onPointerCancel={() => (drag.current = null)}
      >
        {tabs.map((t) => (
          <button type="button" key={t.id} className={`tab ${panel === t.id ? 'on' : ''}`} aria-label={t.label} aria-pressed={panel === t.id} onClick={() => ui.set({ panel: panel === t.id ? null : t.id })}>
            <Icon n={t.icon} size={18} />
            <span className="tab-label">{t.label}</span>
          </button>
        ))}
        <span className="grow grip" aria-hidden="true" />
        {open ? (
          <IconBtn
            icon="updown"
            className="panel-size"
            label={height >= tallPanel() - 8 ? 'Make this panel smaller again' : 'Make this panel taller'}
            onClick={() => ui.set({ panelH: height >= tallPanel() - 8 ? 340 : tallPanel() })}
          />
        ) : null}
        <IconBtn icon={open ? 'down' : 'up'} label={open ? 'Hide the editors' : 'Show the editors'} onClick={() => ui.set({ panel: open ? null : 'editor' })} />
      </div>
      {panel ? (
        <div className="bottom-body">
          <PanelBody panel={panel} />
        </div>
      ) : null}
    </section>
  )
}

export { store }

/** Nothing is open in the editor: say what would be, and offer to make it. */
function EmptyEditor({ track }: { track: Track | null }) {
  if (!track) {
    return (
      <div className="empty">
        <p>Select a track, or add one, to start.</p>
        <button type="button" className="btn primary" onClick={() => ui.set({ dialog: 'addTrack' })}>
          Add a track
        </button>
      </div>
    )
  }
  if (track.kind === 'inst') {
    return (
      <div className="empty">
        <p>{track.name} has nothing here yet. Make a region to draw notes in, or press Record and play.</p>
        <div className="row">
          <button type="button" className="btn primary" onClick={() => void addRegion(track.id)}>
            New region at the playhead
          </button>
          <button type="button" className="btn" onClick={() => ui.set({ panel: 'keys' })}>
            Play it with the keys
          </button>
        </div>
      </div>
    )
  }
  if (track.kind === 'audio') {
    return (
      <div className="empty">
        <p>Press Record to record on {track.name}, or bring in an audio file. Select a region to edit it.</p>
        <button
          type="button"
          className="btn primary"
          onClick={async () => {
            for (const f of await pickFile(AUDIO_TYPES, true)) await importAudioFile(f, f.name, track.id)
          }}
        >
          Add an audio file…
        </button>
      </div>
    )
  }
  return <div className="empty">Tracks send their sound to this bus. Open Effects to shape it.</div>
}
