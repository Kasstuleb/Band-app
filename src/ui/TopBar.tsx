import { useEffect, useRef, useState, type ReactNode } from 'react'
import { host } from '../audio/host'
import { formatPos } from '../core/time'
import { claudeRuntime } from '../state/claude'
import { pickFile } from '../state/files'
import { exportProject, flushSave, importProject, openProject } from '../state/projects'
import { saveItem } from '../state/library'
import { store, useHistory, useProject } from '../state/store'
import { askText, ui, useUI, type View } from '../state/ui'
import { Icon, IconBtn, Seg, useFrame } from './controls'
import { toggleAutoWrite } from './autowrite'
import { EXTRA_MENU, LAUNCHER } from './menu'

export interface MenuItem {
  label: string
  icon?: string
  onClick: () => void
  sep?: boolean
}

export function Menu({ button, items, label }: { button: ReactNode; items: MenuItem[]; label: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  useEffect(() => {
    if (!open) return
    const r = ref.current?.getBoundingClientRect()
    if (r) setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 260)) })
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div className="menu" ref={ref}>
      <button type="button" className="btn menu-btn" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open ? (
        <div className="menu-list" role="menu" style={pos}>
          {items.map((it) => (
            <button
              type="button"
              role="menuitem"
              key={it.label}
              className={it.sep ? 'sep' : ''}
              onClick={() => {
                setOpen(false)
                it.onClick()
              }}
            >
              {it.icon ? <Icon n={it.icon} size={18} /> : <span className="icon-gap" />}
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function Position() {
  const ref = useRef<HTMLSpanElement>(null)
  const last = useRef('')
  useFrame(() => {
    const p = store.project
    const b = host.now()
    const txt = b < 0 ? `−${Math.ceil(-b / (4 / p.sigDen))}` : formatPos(b, p)
    if (txt !== last.current && ref.current) {
      ref.current.textContent = txt
      last.current = txt
    }
  })
  return (
    <span className="pos" ref={ref} aria-label="Position" title="Bar . beat . sixteenth">
      1.1.1
    </span>
  )
}

function Tempo() {
  const bpm = useProject((p) => p.bpm)
  const [txt, setTxt] = useState(String(bpm))
  const taps = useRef<number[]>([])
  useEffect(() => setTxt(String(bpm)), [bpm])
  const commit = (v: string) => {
    const n = Math.min(300, Math.max(30, Number(v) || bpm))
    store.update((p) => void (p.bpm = Math.round(n * 10) / 10))
    setTxt(String(Math.round(n * 10) / 10))
  }
  return (
    <div className="tempo">
      <input
        aria-label="Tempo in beats per minute"
        inputMode="decimal"
        value={txt}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            commit(String(bpm + (e.key === 'ArrowUp' ? 1 : -1)))
          }
        }}
      />
      <button
        type="button"
        className="tempo-tap"
        title="Tap along to set the tempo"
        onClick={() => {
          const now = performance.now()
          const t = taps.current.filter((x) => now - x < 2500)
          t.push(now)
          taps.current = t.slice(-6)
          if (t.length >= 3) commit(String(60000 / ((t[t.length - 1] - t[0]) / (t.length - 1))))
        }}
      >
        bpm
      </button>
    </div>
  )
}

function Signature() {
  const num = useProject((p) => p.sigNum)
  const den = useProject((p) => p.sigDen)
  return (
    <div className="sig" title="Time signature">
      <select aria-label="Beats per bar" value={num} onChange={(e) => store.update((p) => void (p.sigNum = Number(e.target.value)))}>
        {[2, 3, 4, 5, 6, 7, 9, 12].map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
      <span>/</span>
      <select aria-label="Beat unit" value={den} onChange={(e) => store.update((p) => void (p.sigDen = Number(e.target.value)))}>
        {[2, 4, 8, 16].map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
    </div>
  )
}

export function TopBar() {
  const playing = useUI((s) => s.playing)
  const recording = useUI((s) => s.recording)
  const autoWrite = useUI((s) => s.autoWrite)
  const view = useUI((s) => s.view)
  const loopOn = useProject((p) => p.loop.on)
  const metro = useProject((p) => p.metro)
  const countIn = useProject((p) => p.countIn)
  const name = useProject((p) => p.name)
  const hist = useHistory()

  const items: MenuItem[] = [
    { label: 'New song…', icon: 'plus', onClick: () => ui.set({ dialog: 'new' }) },
    { label: 'Open song…', icon: 'folder', onClick: () => ui.set({ dialog: 'open' }) },
    {
      label: 'Save a copy as file',
      icon: 'export',
      sep: true,
      onClick: async () => {
        await flushSave()
        if ((await exportProject(store.project)) && !claudeRuntime()) ui.toast('Song file saved to your downloads')
      },
    },
    {
      label: 'Open a song file…',
      icon: 'import',
      onClick: async () => {
        const [f] = await pickFile('.band,.zip,application/octet-stream')
        if (!f) return
        try {
          openProject(await importProject(f))
          ui.toast('Song imported')
        } catch (err) {
          ui.toast(err instanceof Error ? err.message : 'Could not open that file')
        }
      },
    },
    {
      label: 'Save as template…',
      icon: 'save',
      onClick: async () => {
        const n = await askText('Name this template', store.project.name)
        if (!n) return
        const p = JSON.parse(JSON.stringify(store.project)) as typeof store.project
        for (const t of p.tracks) {
          t.clips = t.clips.filter((c) => c.kind !== 'audio')
          t.slots = t.slots.map((c) => (c && c.kind === 'audio' ? null : c))
        }
        await saveItem({ kind: 'template', name: n, project: p })
        ui.toast(`Template “${n}” saved`)
      },
    },
    ...EXTRA_MENU,
    { label: 'Settings', icon: 'gear', sep: true, onClick: () => ui.set({ dialog: 'settings' }) },
    { label: 'Keys and shortcuts', icon: 'help', onClick: () => ui.set({ dialog: 'help' }) },
  ]

  // the window (or the tab) is named after the song, as a desktop app would be
  useEffect(() => {
    document.title = name.trim() ? `${name.trim()} - Band` : 'Band'
    return () => void (document.title = 'Band')
  }, [name])

  return (
    <header className="topbar">
      <Menu label="Song menu" items={items} button={<Icon n="menu" />} />
      <input className="song-name" aria-label="Song name" value={name} onChange={(e) => store.update((p) => void (p.name = e.target.value), { key: 'name' })} />
      <IconBtn icon="undo" label="Undo" disabled={!hist.undo} onClick={() => store.undo()} />
      <IconBtn icon="redo" label="Redo" disabled={!hist.redo} onClick={() => store.redo()} />

      <div className="transport">
        <IconBtn icon="start" label="Back to start" onClick={() => host.seek(store.project.loop.on ? store.project.loop.start : 0)} />
        <IconBtn icon={playing ? 'stop' : 'play'} label={playing ? 'Stop' : 'Play'} className={`play ${playing ? 'on' : ''}`} size={24} onClick={() => host.toggle()} />
        <IconBtn icon="rec" label={recording ? 'Stop recording' : 'Record'} className={`rec ${recording ? 'on' : ''}`} size={24} onClick={() => void host.record()} />
        <IconBtn icon="loop" label="Loop" on={loopOn} onClick={() => store.update((p) => void (p.loop.on = !p.loop.on), { undo: false })} />
        <IconBtn icon="metro" label="Metronome" on={metro} onClick={() => store.update((p) => void (p.metro = !p.metro), { undo: false })} />
        <button type="button" className={`btn count ${countIn ? 'on' : ''}`} aria-pressed={countIn} title="Count in one bar before recording" onClick={() => store.update((p) => void (p.countIn = !p.countIn), { undo: false })}>
          1-2-3
        </button>
      </div>

      <Position />
      <Tempo />
      <Signature />
      {autoWrite ? (
        <button type="button" className="btn small write on" title="Knob and fader moves are being written into automation while the song plays. Tap to stop." onClick={() => toggleAutoWrite(false)}>
          <span className="write-dot" />
          Moves
        </button>
      ) : null}

      <span className="grow" />
      <Seg<View>
        label="View"
        value={view}
        onChange={(v) => ui.set({ view: v, panel: v === 'mixer' ? null : (ui.state.panel ?? 'editor') })}
        options={[
          { v: 'arrange', label: 'Tracks', title: 'Timeline' },
          { v: 'mixer', label: 'Mixer', title: 'Faders, pan and sends' },
          ...(LAUNCHER ? [{ v: 'launcher' as View, label: 'Clips', title: 'Launch loops live' }] : []),
        ]}
      />
    </header>
  )
}
