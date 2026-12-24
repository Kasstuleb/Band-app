import { useRef, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { newPattern } from '../core/factory'
import { anyClip } from '../core/ops'
import { DRUM_NOTES, DRUM_VOICES, patternBeats, STEP } from '../core/time'
import type { Pattern, Track } from '../core/types'
import { P } from '../engine/plugin'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { addRegion } from './actions'
import { IconBtn, Knob, useFrame } from './controls'
import { openMenu, type CtxItem } from './ContextMenu'

const LETTERS = 'ABCDEFGHIJKLMNOP'
const SWING = P('swing', 'Swing', 0, 1, 0, { unit: '%' })

/** Which pattern and step of a track is sounding at a beat (timeline only). */
function playingStep(track: Track, beat: number): { pattern: number; step: number } | null {
  for (const c of track.clips) {
    if (c.kind !== 'pattern' || beat < c.start || beat >= c.start + c.len) continue
    const chain = c.chain.length ? c.chain : [0]
    let cycle = 0
    for (const ci of chain) cycle += track.patterns[ci] ? patternBeats(track.patterns[ci]) : 0
    if (cycle <= 0) return null
    let t = (beat - c.start) % cycle
    for (const ci of chain) {
      const pat = track.patterns[ci]
      if (!pat) continue
      const len = patternBeats(pat)
      if (t < len) return { pattern: ci, step: Math.floor(t / STEP) }
      t -= len
    }
  }
  return null
}

export function StepSeq({ track, clipKey }: { track: Track; clipKey: string | null }) {
  const sel = useUI((s) => s.pattern)
  const idx = Math.min(sel, Math.max(0, track.patterns.length - 1))
  const pat: Pattern | undefined = track.patterns[idx]
  const clip = useProject((p) => {
    const c = anyClip(p, clipKey)?.clip
    return c && c.kind === 'pattern' ? c : null
  })
  const cursor = useRef<HTMLDivElement>(null)
  const drag = useRef<{ v: number; s: number; y0: number; base: number; wasOn: boolean; moved: boolean } | null>(null)

  const edit = (fn: (t: Track) => void, key?: string) =>
    store.update(
      (p) => {
        const t = p.tracks.find((x) => x.id === track.id)
        if (t) fn(t)
      },
      { key },
    )
  const editClip = (fn: (chain: number[]) => number[]) =>
    store.update((p) => {
      const c = anyClip(p, clipKey)?.clip
      if (c && c.kind === 'pattern') c.chain = fn(c.chain.length ? c.chain : [0])
    })

  useFrame(() => {
    const el = cursor.current
    if (!el) return
    const ps = host.playing ? playingStep(store.track(track.id) ?? track, host.now()) : null
    if (ps && ps.pattern === idx) {
      el.style.display = 'block'
      el.style.transform = `translateX(calc(${ps.step} * (var(--cell) + var(--gap))))`
    } else el.style.display = 'none'
  })

  if (!pat) {
    return (
      <div className="empty">
        <p>This track has no drum patterns.</p>
        <button type="button" className="btn primary" onClick={() => edit((t) => void t.patterns.push(newPattern('A')))}>
          Add a pattern
        </button>
      </div>
    )
  }

  const setVel = (v: number, s: number, vel: number, key?: string) =>
    edit((t) => {
      const p = t.patterns[idx]
      if (p && p.lanes[v]) p.lanes[v][s] = vel
    }, key)

  /** Fill or clear one drum's row. */
  const fillRow = (v: number, every: number) =>
    edit((t) => {
      const p = t.patterns[idx]
      if (p && p.lanes[v]) for (let s = 0; s < p.steps; s++) p.lanes[v][s] = every > 0 && s % every === 0 ? 100 : 0
    })
  const rowMenu = (v: number): CtxItem[] => [
    { label: 'Every step', onClick: () => fillRow(v, 1) },
    { label: 'Every 2nd step', onClick: () => fillRow(v, 2) },
    { label: 'Every 4th step (on the beat)', onClick: () => fillRow(v, 4) },
    { label: 'Every 8th step', onClick: () => fillRow(v, 8) },
    {
      label: 'Shift one step later',
      sep: true,
      onClick: () =>
        edit((t) => {
          const p = t.patterns[idx]
          if (p && p.lanes[v]) p.lanes[v] = [...p.lanes[v].slice(0, p.steps).slice(-1), ...p.lanes[v].slice(0, p.steps - 1), ...p.lanes[v].slice(p.steps)]
        }),
    },
    {
      label: 'Shift one step earlier',
      onClick: () =>
        edit((t) => {
          const p = t.patterns[idx]
          if (p && p.lanes[v]) p.lanes[v] = [...p.lanes[v].slice(1, p.steps), p.lanes[v][0], ...p.lanes[v].slice(p.steps)]
        }),
    },
    { label: 'Clear this row', icon: 'trash', danger: true, sep: true, onClick: () => fillRow(v, 0) },
  ]

  const hasClip = track.clips.some((c) => c.kind === 'pattern')
  const cycle = clip ? (clip.chain.length ? clip.chain : [0]).reduce((a, ci) => a + (track.patterns[ci] ? patternBeats(track.patterns[ci]) : 0), 0) : 0

  return (
    <div className="seq" style={{ '--c': track.color } as CSSProperties}>
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Pattern">
          {track.patterns.map((p, i) => (
            <button type="button" key={p.id} className={i === idx ? 'on' : ''} aria-pressed={i === idx} onClick={() => ui.set({ pattern: i })} title={`Pattern ${LETTERS[i]}`}>
              {LETTERS[i] ?? i + 1}
            </button>
          ))}
          {track.patterns.length < 16 ? (
            <button
              type="button"
              title="New pattern (a copy of this one)"
              onClick={() => {
                edit((t) => {
                  const copy = JSON.parse(JSON.stringify(t.patterns[idx])) as Pattern
                  copy.id = newPattern('').id
                  t.patterns.push(copy)
                })
                ui.set({ pattern: track.patterns.length })
              }}
            >
              +
            </button>
          ) : null}
        </div>
        <label className="field">
          <span>Steps</span>
          <select
            value={pat.steps}
            onChange={(e) =>
              edit((t) => {
                const p = t.patterns[idx]
                const n = Number(e.target.value)
                for (const lane of p.lanes) {
                  while (lane.length < n) lane.push(0)
                  lane.length = n
                }
                p.steps = n
              })
            }
          >
            {[8, 12, 16, 24, 32].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <Knob def={SWING} value={track.swing} size={44} onChange={(v) => edit((t) => void (t.swing = v), 'swing')} onEnd={() => store.commit()} />
        <button type="button" className="btn small" onClick={() => edit((t) => t.patterns[idx].lanes.forEach((l) => l.fill(0)))}>
          Clear
        </button>
        <span className="toolbar-sep" />
        {clip ? (
          <div className="chain" aria-label="Pattern order for the selected region">
            <span className="hint">Plays</span>
            {(clip.chain.length ? clip.chain : [0]).map((ci, k) => (
              <button
                type="button"
                key={k}
                className="chip"
                title="Tap to change, double-tap to remove"
                onClick={() => editClip((ch) => ch.map((x, j) => (j === k ? (x + 1) % track.patterns.length : x)))}
                onDoubleClick={() => editClip((ch) => (ch.length > 1 ? ch.filter((_, j) => j !== k) : ch))}
              >
                {LETTERS[ci] ?? ci + 1}
              </button>
            ))}
            <IconBtn icon="plus" label="Add this pattern to the order" onClick={() => editClip((ch) => [...ch, idx])} />
            <IconBtn icon="minus" label="Remove the last pattern from the order" disabled={clip.chain.length < 2} onClick={() => editClip((ch) => ch.slice(0, -1))} />
            {cycle > 0 && Math.abs(clip.len - cycle) > 1e-6 ? (
              <button
                type="button"
                className="btn small"
                title="Make the region exactly as long as the pattern order"
                onClick={() =>
                  store.update((p) => {
                    const c = anyClip(p, clipKey)?.clip
                    if (c && c.kind === 'pattern') c.len = cycle
                  })
                }
              >
                Fit region
              </button>
            ) : null}
          </div>
        ) : hasClip ? (
          <span className="hint">Select a beat region to set the order its patterns play in.</span>
        ) : (
          <button type="button" className="btn small primary" onClick={() => addRegion(track.id)}>
            Put this beat on the timeline
          </button>
        )}
      </div>
      <div className="seq-scroll">
        <div className="seq-grid" style={{ '--steps': pat.steps } as CSSProperties}>
          <div className="seq-cursor" ref={cursor} />
          {DRUM_VOICES.map((name, v) => (
            <div className="seq-row" key={name}>
              <button
                type="button"
                className="seq-label"
                onPointerDown={(e) => {
                  if (e.button === 2) return
                  host.noteOn(track.id, DRUM_NOTES[v], 104)
                }}
                onPointerUp={() => host.noteOff(track.id, DRUM_NOTES[v])}
                onContextMenu={(e) => {
                  e.preventDefault()
                  openMenu(e, rowMenu(v), name)
                }}
                title={`Play ${name}. Right-click for fills.`}
              >
                {name}
              </button>
              {(pat.lanes[v] ?? []).slice(0, pat.steps).map((vel, s) => (
                <button
                  type="button"
                  key={s}
                  className={`step ${vel > 0 ? 'on' : ''} ${Math.floor(s / 4) % 2 ? 'alt' : ''}`}
                  aria-label={`${name} step ${s + 1}`}
                  aria-pressed={vel > 0}
                  style={{ '--v': vel / 127 } as CSSProperties}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId)
                    const wasOn = vel > 0
                    drag.current = { v, s, y0: e.clientY, base: wasOn ? vel : 100, wasOn, moved: false }
                    if (!wasOn) {
                      setVel(v, s, 100, `step:${v}:${s}`)
                      host.noteOn(track.id, DRUM_NOTES[v], 100)
                    }
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current
                    if (!d) return
                    const dy = d.y0 - e.clientY
                    if (!d.moved && Math.abs(dy) < 5) return
                    d.moved = true
                    setVel(d.v, d.s, Math.max(1, Math.min(127, Math.round(d.base + dy * 1.3))), `step:${d.v}:${d.s}`)
                  }}
                  onPointerUp={() => {
                    const d = drag.current
                    drag.current = null
                    if (d && d.wasOn && !d.moved) setVel(d.v, d.s, 0)
                    store.commit()
                  }}
                  onPointerCancel={() => (drag.current = null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.stopPropagation()
                      setVel(v, s, vel > 0 ? 0 : 100)
                    }
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
