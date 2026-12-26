import { mixColors } from '../core/factory'
import { type CSSProperties } from 'react'
import { host } from '../audio/host'
import { faderToGain, gainToDb, gainToFader } from '../core/time'
import type { Track } from '../core/types'
import { P } from '../engine/plugin'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { selectTrack, setTrackPan, setTrackVol } from './actions'
import { Fader, Knob, Meter, useFrame } from './controls'
import { useRef } from 'react'
import { openMenu } from './ContextMenu'
import { trackMenu, tracksMenu } from './menus'

const PAN = P('pan', 'Pan', -1, 1, 0)
const SEND = P('send', 'Send', 0, 1, 0, { unit: '%' })

const dbText = (g: number) => {
  const d = gainToDb(g)
  return d <= -80 ? '−∞' : (d > 0 ? '+' : '') + d.toFixed(1)
}

export function Mixer() {
  const tracks = useProject((p) => p.tracks)
  const master = useProject((p) => p.master)
  const sel = useUI((s) => s.selTrack)
  const buses = tracks.filter((t) => t.kind === 'bus')
  // a phone on its side has no height for upright strips: each track is a row there, its fader lying down
  const flat = useUI((s) => s.phone === 'land')
  const gr = useRef<HTMLDivElement>(null)
  useFrame(() => {
    if (gr.current) gr.current.style.transform = `scaleY(${Math.min(1, (1 - host.gr) * 2.5).toFixed(3)})`
  })
  return (
    <div
      className="mixer"
      onContextMenu={(e) => {
        // beside the strips: add a track, bring in audio
        if ((e.target as HTMLElement).closest('.strip:not(.add)')) return
        e.preventDefault()
        openMenu(e, tracksMenu(), 'Tracks')
      }}
    >
      {tracks.map((t, i) => (
        <Strip key={t.id} track={t} index={i} selected={t.id === sel} buses={buses} />
      ))}
      <button type="button" className="strip add" onClick={() => ui.set({ dialog: 'addTrack' })}>
        + Add track
      </button>
      <div className={`strip master ${sel === 'master' ? 'sel' : ''}`} onPointerDown={() => ui.set({ selTrack: 'master', selClip: null })}>
        <div className="strip-name">Master</div>
        <button type="button" className="strip-fx" onClick={() => ui.set({ selTrack: 'master', panel: 'fx' })}>
          {master.fx.length ? `${master.fx.length} effect${master.fx.length > 1 ? 's' : ''}` : 'Effects'}
        </button>
        <button
          type="button"
          className={`tbtn wide ${master.limiter ? 'on' : ''}`}
          aria-pressed={master.limiter}
          title="Limiter: stops the output from clipping"
          onClick={() => store.update((p) => void (p.master.limiter = !p.master.limiter))}
        >
          Limiter
        </button>
        <div className={`strip-fader ${flat ? 'flat' : ''}`}>
          <Fader horizontal={flat} label="Master volume" value={gainToFader(master.vol)} onChange={(v) => store.update((p) => void (p.master.vol = faderToGain(v)), { key: 'vol:master' })} onEnd={() => store.commit()} />
          <Meter index={0} horizontal={flat} />
          <div className="gr" title="Limiter gain reduction">
            <div ref={gr} className="gr-bar" />
          </div>
        </div>
        <div className="strip-db">{dbText(master.vol)} dB</div>
      </div>
    </div>
  )
}

function Strip({ track, index, selected, buses }: { track: Track; index: number; selected: boolean; buses: Track[] }) {
  const set = (fn: (t: Track) => void, key?: string, undo = true) =>
    store.update(
      (p) => {
        const t = p.tracks.find((x) => x.id === track.id)
        if (t) fn(t)
      },
      { key, undo },
    )
  const flat = useUI((s) => s.phone === 'land')
  return (
    <div
      className={`strip ${selected ? 'sel' : ''} ${track.kind}`}
      style={{ '--c': track.color, '--mix': mixColors(track.color) } as CSSProperties}
      onPointerDown={() => selectTrack(track.id)}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('[role=slider], select')) return
        e.preventDefault()
        openMenu(e, trackMenu(track.id), track.name)
      }}
    >
      <button
        type="button"
        className="strip-name"
        title="Rename, duplicate, colour, delete…"
        aria-label={`${track.name}: rename, duplicate, colour, delete`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          openMenu({ clientX: r.left, clientY: r.bottom + 4 }, trackMenu(track.id), track.name)
        }}
      >
        {track.name}
      </button>
      <button type="button" className="strip-fx" onClick={() => ui.set({ selTrack: track.id, panel: 'fx' })}>
        {track.fx.length ? `${track.fx.length} effect${track.fx.length > 1 ? 's' : ''}` : 'Effects'}
      </button>
      {track.kind !== 'bus' && buses.length ? (
        <div className="strip-sends">
          {buses.map((b) => {
            const s = track.sends.find((x) => x.bus === b.id)
            return (
              <Knob
                key={b.id}
                def={SEND}
                size={44}
                label={b.name}
                color={b.color}
                value={s?.level ?? 0}
                onChange={(v) =>
                  set((t) => {
                    const cur = t.sends.find((x) => x.bus === b.id)
                    if (cur) cur.level = v
                    else t.sends.push({ bus: b.id, level: v })
                  }, `send:${track.id}:${b.id}`)
                }
                onEnd={() => store.commit()}
              />
            )
          })}
        </div>
      ) : null}
      {track.kind !== 'bus' && buses.length ? (
        <label className="strip-out">
          <span className="sr">Output</span>
          <select value={track.out ?? ''} onChange={(e) => set((t) => void (t.out = e.target.value || null))} title="Where this track plays to">
            <option value="">To master</option>
            {buses.map((b) => (
              <option key={b.id} value={b.id}>
                To {b.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <Knob def={PAN} size={44} value={track.pan} color={track.color} onChange={(v) => setTrackPan(track.id, Math.abs(v) < 0.04 ? 0 : v)} onEnd={() => store.commit()} />
      <div className={`strip-fader ${flat ? 'flat' : ''}`}>
        <Fader horizontal={flat} label={`${track.name} volume`} value={gainToFader(track.vol)} onChange={(v) => setTrackVol(track.id, v)} onEnd={() => store.commit()} />
        <Meter index={index + 1} horizontal={flat} />
      </div>
      <div className="strip-db">{dbText(track.vol)} dB</div>
      <div className="strip-btns">
        <button type="button" className={`tbtn mute ${track.mute ? 'on' : ''}`} aria-pressed={track.mute} aria-label={`Mute ${track.name}`} onClick={() => set((t) => void (t.mute = !t.mute))}>
          M
        </button>
        <button type="button" className={`tbtn solo ${track.solo ? 'on' : ''}`} aria-pressed={track.solo} aria-label={`Solo ${track.name}`} onClick={() => set((t) => void (t.solo = !t.solo))}>
          S
        </button>
        {track.kind !== 'bus' ? (
          <button
            type="button"
            className={`tbtn arm ${track.arm ? 'on' : ''}`}
            aria-pressed={track.arm}
            aria-label={`Record-enable ${track.name}`}
            onClick={() => {
              if (!track.arm && track.kind === 'audio') void host.enableInput()
              set((t) => void (t.arm = !t.arm), undefined, false)
            }}
          >
            <span className="dot" />
          </button>
        ) : null}
      </div>
    </div>
  )
}
