import { goHome, recordMenu } from './actions'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { host } from '../audio/host'
import { formatPos, typedNumber } from '../core/time'
import { store, useHistory, useProject } from '../state/store'
import { ui, useUI, type View } from '../state/ui'
import { Icon, IconBtn, Seg, useFrame } from './controls'
import { toggleAutoWrite } from './autowrite'
import { key, MAC, openMenu, type CtxItem } from './ContextMenu'
import { LAUNCHER, MENUS } from './menu'

/** A button that opens a list of actions under itself (the song menu, where there is no menu bar). */
export function Menu({ button, items, label }: { button: ReactNode; items: () => CtxItem[]; label: string }) {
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
          {items().map((it) => (
            <button
              type="button"
              role="menuitem"
              key={it.label}
              className={it.sep ? 'sep' : ''}
              disabled={it.disabled}
              onClick={() => {
                setOpen(false)
                it.onClick?.()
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

export function Position() {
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
    const n = Math.min(300, Math.max(30, typedNumber(v) || bpm))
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

export function Signature() {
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

/** Where there is no menu bar (a touch screen), the menu button leads to each of its menus. */
export function allMenus(): CtxItem[] {
  const r = document.querySelector('.topbar .menu-btn, .ptop .menu-btn')?.getBoundingClientRect()
  const at = { clientX: r ? r.left : 8, clientY: r ? r.bottom + 6 : 60 }
  return MENUS.map((m) => ({ label: m.label, icon: m.id === 'file' ? 'folder' : m.id === 'edit' ? 'pencil' : m.id === 'track' ? 'mixer' : m.id === 'region' ? 'grid' : m.id === 'transport' ? 'play' : m.id === 'view' ? 'wave' : 'help', onClick: () => openMenu(at, m.items(), m.label) }))
}

export function TopBar() {
  const playing = useUI((s) => s.playing)
  const recording = useUI((s) => s.recording)
  const recOver = useUI((s) => s.recOver)
  const recLoop = useUI((s) => s.recLoop)
  const autoWrite = useUI((s) => s.autoWrite)
  const view = useUI((s) => s.view)
  const loopOn = useProject((p) => p.loop.on)
  const metro = useProject((p) => p.metro)
  const countIn = useProject((p) => p.countIn)
  const name = useProject((p) => p.name)
  const hist = useHistory()
  const jamOn = useUI((s) => s.jam)

  // the window (or the tab) is named after the song, as a desktop app would be
  useEffect(() => {
    document.title = name.trim() ? `${name.trim()} - MUSI` : 'MUSI'
    return () => void (document.title = 'MUSI')
  }, [name])

  return (
    <header className="topbar">
      <Menu label="Menu" items={allMenus} button={<Icon n="menu" />} />
      <IconBtn icon="home" label="All songs: start a new one, or open another" className="home-btn" onClick={() => void goHome()} />
      <input className="song-name" aria-label="Song name" value={name} onChange={(e) => store.update((p) => void (p.name = e.target.value), { key: 'name' })} />
      <IconBtn icon="undo" label="Undo" keys={key('Z')} disabled={!hist.undo} onClick={() => store.undo()} />
      <IconBtn icon="redo" label="Redo" keys={MAC ? '⇧⌘Z' : 'Ctrl+Y'} disabled={!hist.redo} onClick={() => store.redo()} />

      <div className="transport">
        <IconBtn icon="start" label="Back to start" keys={MAC ? '↩' : 'Enter'} onClick={() => host.seek(store.project.loop.on ? store.project.loop.start : 0)} />
        <IconBtn icon={playing ? 'stop' : 'play'} label={playing ? 'Stop' : 'Play'} keys="Space" className={`play ${playing ? 'on' : ''}`} size={24} onClick={() => (playing ? host.stop() : host.play())} />
        <IconBtn icon="rec" label={recording ? 'Stop recording' : 'Record'} keys="R" className={`rec ${recording ? 'on' : ''}`} size={24} onClick={() => void host.record()} />
        <IconBtn
          icon="down"
          size={14}
          className={`rec-more ${recOver !== 'takes' || recLoop !== 'round' ? 'set' : ''}`}
          label={`How recording works. Recording over something ${recOver === 'takes' ? 'keeps both as takes' : recOver === 'replace' ? 'replaces it' : 'adds to it'}; with the loop on it ${recLoop === 'once' ? 'stops at the end of the loop' : 'goes round'}.`}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
            openMenu({ clientX: r.left, clientY: r.bottom + 4 }, recordMenu(), 'Recording')
          }}
        />
        <IconBtn icon="loop" label="Loop the shaded bars" on={loopOn} onClick={() => store.update((p) => void (p.loop.on = !p.loop.on), { undo: false })} />
        <IconBtn icon="metro" label="Metronome" keys="M" on={metro} onClick={() => store.update((p) => void (p.metro = !p.metro), { undo: false })} />
        <button type="button" className={`btn count ${countIn ? 'on' : ''}`} aria-pressed={countIn} title="Count in one bar before recording" onClick={() => store.update((p) => void (p.countIn = !p.countIn), { undo: false })}>
          1-2-3
        </button>
      </div>

      <Position />
      <Tempo />
      <Signature />
      {autoWrite ? (
        <button type="button" className="btn small write on" aria-label="Recording moves: tap to stop" title="Knob and fader moves are being written into automation while the song plays. Tap to stop." onClick={() => toggleAutoWrite(false)}>
          <span className="write-dot" />
          <span>Moves</span>
        </button>
      ) : null}

      <span className="grow" />
      <button type="button" className={`btn small jam-btn ${jamOn ? 'live' : ''}`} aria-label={jamOn ? `Jam ${jamOn.code}` : 'Jam'} title={jamOn ? 'This song is shared in a jam. Tap for the code, or to leave.' : 'Jam: share this song with another device and play in it together'} onClick={() => ui.set({ dialog: 'jam' })}>
        {jamOn ? <span className="jam-dot" /> : null}
        {jamOn && jamOn.state === 'on' && jamOn.people ? `Jam · ${jamOn.people + 1}` : 'Jam'}
      </button>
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
