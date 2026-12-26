import { useRef, useState, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { compatible, findSlot } from '../core/ops'
import { barBeats } from '../core/time'
import type { Clip, Track } from '../core/types'
import { pickFile } from '../state/files'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { copiedClip, fillSlot, MAX_SCENES, pasteIntoSlot, slotToTimeline } from './actions'
import { openMenu } from './ContextMenu'
import { slotMenu } from './menus'
import { Icon, IconBtn, useFrame } from './controls'

const AUDIO_TYPES = 'audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.aif,.aiff'

/**
 * Clip launcher: a grid of loops, one column per track and one row per scene.
 * Tap a clip and it starts on the next bar, in time with everything else.
 */
export function Launcher() {
  const tracks = useProject((p) => p.tracks)
  const scenes = useProject((p) => p.scenes)
  const sig = useProject((p) => p.sigNum + '/' + p.sigDen)
  const selClip = useUI((s) => s.selClip)
  const recording = useUI((s) => s.recording)
  const phone = useUI((s) => s.phone)
  const [live, setLive] = useState<Record<string, number>>({})
  const seen = useRef('')
  useFrame(() => {
    const k = host.playing ? JSON.stringify(host.launch) : ''
    if (k !== seen.current) {
      seen.current = k
      setLive(host.playing ? { ...host.launch } : {})
    }
  })
  const cols = tracks.filter((t) => t.kind !== 'bus')
  const sel = findSlot(store.project, selClip)
  const bar = barBeats(store.project)
  void sig

  const launchScene = (row: number) => host.launchSlots(cols.map((t) => ({ id: t.id, slot: t.slots[row] ? row : -1 })))
  const stopAll = () => host.launchSlots(cols.filter((t) => live[t.id] !== undefined).map((t) => ({ id: t.id, slot: -1 })))
  const editSel = (fn: (c: Clip, t: Track) => void, key?: string) =>
    store.update(
      (p) => {
        const f = findSlot(p, selClip)
        if (f) fn(f.clip, f.track)
      },
      { key },
    )

  if (!cols.length) {
    return (
      <div className="empty">
        <p>Add a track first, then fill this grid with loops to play live.</p>
        <button type="button" className="btn primary" onClick={() => ui.set({ dialog: 'addTrack' })}>
          Add a track
        </button>
      </div>
    )
  }

  return (
    <div className="launcher">
      <div className="toolbar">
        {phone ? (
          <button type="button" className="btn small" title="Back to the timeline" onClick={() => ui.set({ view: 'arrange' })}>
            <Icon n="left" size={16} /> Timeline
          </button>
        ) : null}
        <button type="button" className="btn small" onClick={stopAll} disabled={!Object.keys(live).length}>
          <Icon n="stop" size={16} /> Stop all clips
        </button>
        <button
          type="button"
          className={`btn small write ${recording ? 'on' : ''}`}
          aria-pressed={recording}
          title="Record what you launch onto the timeline, so it can be edited and exported. The Record button at the top does the same."
          onClick={() => void host.record()}
        >
          <span className="write-dot" />
          {recording ? 'Stop recording' : 'Record to timeline'}
        </button>
        <span className="toolbar-sep" />
        {sel ? (
          <>
            <input className="clip-name-input" aria-label="Clip name" value={sel.clip.name} onChange={(e) => editSel((c) => void (c.name = e.target.value), 'slot-name')} />
            <IconBtn icon="pencil" text label="Edit" onClick={() => ui.set({ panel: 'editor' })} />
            {sel.clip.kind === 'midi' ? (
              <div className="keystep-row" role="group" aria-label="Clip length">
                <IconBtn icon="minus" label="One bar shorter" disabled={sel.clip.len <= bar} onClick={() => editSel((c) => void (c.len = Math.max(bar, c.len - bar)))} />
                <span className="keystep-val wide">
                  {Math.round(sel.clip.len / bar)} {Math.round(sel.clip.len / bar) === 1 ? 'bar' : 'bars'}
                </span>
                <IconBtn icon="plus" label="One bar longer" disabled={sel.clip.len >= bar * 16} onClick={() => editSel((c) => void (c.len = Math.min(bar * 16, c.len + bar)))} />
              </div>
            ) : null}
            <button type="button" className="btn small" title="Copy this clip onto the timeline at the playhead" onClick={() => selClip && slotToTimeline(selClip)}>
              To timeline
            </button>
            <IconBtn
              icon="trash"
              label="Delete clip"
              onClick={() => {
                if (live[sel.track.id] === sel.index) host.launchSlots([{ id: sel.track.id, slot: -1 }])
                store.update((p) => {
                  const f = findSlot(p, selClip)
                  if (f) f.track.slots[f.index] = null
                })
                ui.set({ selClip: null })
              }}
            />
          </>
        ) : (
          <span className="hint">Tap a clip to start it on the next bar. Tap + to make one. Record to keep what you play on the timeline.</span>
        )}
        <span className="grow" />
        <button type="button" className="btn small" disabled={scenes >= MAX_SCENES} onClick={() => store.update((p) => void (p.scenes = Math.min(MAX_SCENES, p.scenes + 1)))}>
          + Scene
        </button>
      </div>
      <div className="launch-scroll">
        <div className="launch-grid" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(132px, 1fr)) 84px` }}>
          {cols.map((t) => (
            <div key={t.id} className="launch-head" style={{ '--c': t.color } as CSSProperties}>
              <span className="ellipsis">{t.name}</span>
            </div>
          ))}
          <div className="launch-head scene-head">Scene</div>
          {Array.from({ length: scenes }, (_, row) => (
            <Row key={row} row={row} cols={cols} live={live} selClip={selClip} onScene={() => launchScene(row)} />
          ))}
          {cols.map((t) => (
            <button
              key={t.id}
              type="button"
              className="launch-stop"
              aria-label={`Stop the clip on ${t.name}`}
              title="Stop this track's clip on the next bar"
              disabled={live[t.id] === undefined}
              onClick={() => host.launchSlots([{ id: t.id, slot: -1 }])}
            >
              <Icon n="stop" size={16} />
            </button>
          ))}
          <span />
        </div>
      </div>
    </div>
  )
}

function Row({ row, cols, live, selClip, onScene }: { row: number; cols: Track[]; live: Record<string, number>; selClip: string | null; onScene: () => void }) {
  return (
    <>
      {cols.map((t) => {
        const c = t.slots[row] ?? null
        const key = `slot:${t.id}:${row}`
        const st = live[t.id]
        const playing = st === row
        const queued = st === -2 - row
        if (!c) {
          return (
            <button
              key={t.id}
              type="button"
              className="slot empty"
              aria-label={`Add a clip to ${t.name}, scene ${row + 1}`}
              title={t.kind === 'audio' ? 'Load an audio file into this slot' : 'Make a clip here'}
              onClick={() => void fillSlot(t.id, row, () => pickFile(AUDIO_TYPES))}
              onContextMenu={(e) => {
                e.preventDefault()
                const cp = copiedClip()
                openMenu(e, [
                  { label: t.kind === 'audio' ? 'Load an audio file…' : 'New clip', icon: 'plus', onClick: () => void fillSlot(t.id, row, () => pickFile(AUDIO_TYPES)) },
                  { label: 'Paste', disabled: !cp || !compatible(cp, t), onClick: () => pasteIntoSlot(t.id, row) },
                ])
              }}
            >
              <Icon n="plus" size={18} />
            </button>
          )
        }
        return (
          <button
            key={t.id}
            type="button"
            className={`slot filled ${playing ? 'playing' : ''} ${queued ? 'queued' : ''} ${selClip === key ? 'sel' : ''}`}
            style={{ '--c': t.color } as CSSProperties}
            aria-label={`${c.name} on ${t.name}, scene ${row + 1}${playing ? ', playing' : queued ? ', starting on the next bar' : ''}`}
            onClick={() => {
              ui.set({ selTrack: t.id, selClip: key })
              host.launchSlots([{ id: t.id, slot: row }])
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              openMenu(
                e,
                slotMenu(t.id, row, {
                  launch: () => host.launchSlots([{ id: t.id, slot: row }]),
                  toTimeline: () => void slotToTimeline(key),
                  remove: () => {
                    if (playing) host.launchSlots([{ id: t.id, slot: -1 }])
                    store.update((p) => {
                      const f = findSlot(p, key)
                      if (f) f.track.slots[f.index] = null
                    })
                    ui.set({ selClip: null })
                  },
                }),
                c.name,
              )
            }}
          >
            <Icon n="play" size={16} />
            <span className="ellipsis">{c.name}</span>
          </button>
        )
      })}
      <button type="button" className="slot scene" aria-label={`Start scene ${row + 1}`} title="Start every clip in this row together" onClick={onScene}>
        <Icon n="play" size={16} />
        {row + 1}
      </button>
    </>
  )
}
