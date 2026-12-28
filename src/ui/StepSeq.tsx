import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { shortcuts } from '../audio/keyboard'
import { newPattern } from '../core/factory'
import { anyClip, deletePattern, placeFirstBeat } from '../core/ops'
import { DRUM_NOTES, DRUM_VOICES, patternBeats, STEP } from '../core/time'
import type { Pattern, Track } from '../core/types'
import { P } from '../engine/plugin'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { charDrumName, drumNames, kitOf, DRUM_CHARS, DRUM_IDS } from '../core/drumkit'
import { pickFile } from '../state/files'
import { addRegion, AUDIO_TYPES, clipboard, setDrumSample, setDrumSource, setTapSound } from './actions'
import { Icon, IconBtn, Knob, useFrame } from './controls'
import { inThrees } from '../core/drummer'
import { DrummerPanel } from './Drummer'
import { useFold } from './fold'
import { key, openMenu, type CtxItem } from './ContextMenu'

const LETTERS = 'ABCDEFGHIJKLMNOP'
/** The pattern last copied, to paste into another slot or another drum track. */
let copiedPattern: Pattern | null = null
const SWING = P('swing', 'Swing', 0, 1, 0, { unit: '%' })

/** Which pattern and step of a track is sounding at a beat (timeline only). */
function playingStep(track: Track, beat: number): { pattern: number; step: number } | null {
  for (const c of track.clips) {
    if (c.kind !== 'pattern' || beat < c.start || beat >= c.start + c.len) continue
    const chain = c.chain.length ? c.chain : [0]
    let cycle = 0
    for (const ci of chain) cycle += track.patterns[ci] ? patternBeats(track.patterns[ci]) : 0
    if (cycle <= 0) return null
    let t = (beat - c.start + (c.phase ?? 0)) % cycle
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
  const tapSound = useUI((s) => s.tapSound)
  const names = drumNames(track.inst?.data, track.inst?.params)
  const idx = Math.min(sel, Math.max(0, track.patterns.length - 1))
  const pat: Pattern | undefined = track.patterns[idx]
  const clip = useProject((p) => {
    const c = anyClip(p, clipKey)?.clip
    return c && c.kind === 'pattern' ? c : null
  })
  // steps to a beat, shown as shaded groups: six where the song is counted in threes
  const perBeat = useProject((p) => (inThrees({ num: p.sigNum, den: p.sigDen }) && (pat?.steps ?? 0) % 6 === 0 ? 6 : 4))
  const cursor = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const shown = useRef(-2)
  const looping = useUI((s) => s.preview) === track.id
  /** the grid of steps, or the drummer that fills it for you */
  const [mode, setMode] = useState<'grid' | 'drummer'>('grid')
  const fold = useFold()
  const phone = useUI((s) => s.phone)
  /** finger -> the step it is on: two thumbs may each be on one */
  const drag = useRef(new Map<number, { v: number; s: number; y0: number; base: number; wasOn: boolean; moved: boolean }>())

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
    let step = -1
    if (host.playing) {
      const ps = playingStep(store.track(track.id) ?? track, host.now())
      if (ps && ps.pattern === idx) step = ps.step
    } else step = host.previewStep(track.id, idx)
    if (step === shown.current) return
    shown.current = step
    // the steps stretch with the window, so the light takes its place from the step itself
    const cell = step >= 0 ? (grid.current?.querySelector('.seq-row')?.children[step + 1] as HTMLElement | undefined) : undefined
    if (cell) {
      el.style.display = 'block'
      el.style.left = cell.offsetLeft + 'px'
      el.style.width = cell.offsetWidth + 'px'
    } else el.style.display = 'none'
  })

  // a pattern that is looping by itself follows the pattern being looked at, and stops when this editor goes away
  useEffect(() => {
    if (host.previewing(track.id) >= 0 && !host.previewOrder() && host.previewing(track.id) !== idx) host.startPreview(track.id, idx)
  }, [track.id, idx])
  useEffect(() => () => host.stopPreview(), [track.id])

  const copyPattern = () => {
    const p = store.track(track.id)?.patterns[idx]
    if (!p) return false
    copiedPattern = JSON.parse(JSON.stringify(p)) as Pattern
    clipboard.kind = 'pattern'
    ui.toast(`Pattern ${LETTERS[idx]} copied`)
    return true
  }
  const pastePattern = () => {
    const src = copiedPattern
    if (!src) return false
    edit((t) => {
      const p = t.patterns[idx]
      if (!p) return
      p.steps = src.steps
      p.lanes = p.lanes.map((_, v) => (src.lanes[v] ?? []).slice(0, src.steps).concat(new Array(Math.max(0, src.steps - (src.lanes[v]?.length ?? 0))).fill(0)))
    })
    return true
  }
  // With no region selected, copy and paste mean this pattern.
  useEffect(() => {
    const prev = { ...shortcuts }
    shortcuts.onCopy = () => (ui.state.selClip ? (prev.onCopy?.() ?? false) : copyPattern())
    shortcuts.onPaste = () => (clipboard.kind === 'pattern' ? pastePattern() : (prev.onPaste?.() ?? false))
    return () => {
      shortcuts.onCopy = prev.onCopy
      shortcuts.onPaste = prev.onPaste
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id, idx])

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

  const setVel = (v: number, s: number, vel: number, key?: string) => {
    // The first hit of the first beat: the beat goes onto the timeline by itself, so that play plays it.
    let placed: string | null = null
    let looped = false
    store.update(
      (p) => {
        const t = p.tracks.find((x) => x.id === track.id)
        const pt = t?.patterns[idx]
        if (!t || !pt || !pt.lanes[v]) return
        pt.lanes[v][s] = vel
        if (vel > 0) {
          const was = p.loop.on
          placed = placeFirstBeat(p, t, idx)
          looped = !!placed && !was && p.loop.on
        }
      },
      { key },
    )
    if (placed) {
      ui.set({ selClip: placed })
      ui.toast(looped ? 'Your beat is on the timeline, bars 1 to 4, and set to loop. Press Space to play it.' : 'Your beat is on the timeline, bars 1 to 4.', 4500)
    }
  }
  const clearPattern = () => edit((t) => t.patterns[idx].lanes.forEach((l) => l.fill(0)))
  const patternMenu = (): CtxItem[] => [
    { label: `Copy pattern ${LETTERS[idx]}`, icon: 'copy', hint: key('C'), onClick: () => void copyPattern() },
    { label: 'Paste over this pattern', hint: key('V'), disabled: !copiedPattern, onClick: () => void pastePattern() },
    { label: 'Clear this pattern', sep: true, onClick: clearPattern },
    {
      label: `Delete pattern ${LETTERS[idx]}`,
      icon: 'trash',
      danger: true,
      disabled: track.patterns.length < 2,
      onClick: () => {
        edit((t) => deletePattern(t, idx))
        ui.set({ pattern: Math.max(0, idx - 1) })
      },
    },
  ]
  const stepMenu = (v: number, s: number, vel: number): CtxItem[] => [
    { label: 'Loud', checked: vel >= 115, onClick: () => setVel(v, s, 127) },
    { label: 'Medium', checked: vel > 75 && vel < 115, onClick: () => setVel(v, s, 100) },
    { label: 'Soft', checked: vel > 0 && vel <= 75, onClick: () => setVel(v, s, 60) },
    { label: 'Off', checked: vel === 0, onClick: () => setVel(v, s, 0) },
    { label: `Fill the ${names[v]} row`, sep: true, onClick: () => fillRow(v, 1) },
    { label: `Clear the ${names[v]} row`, onClick: () => fillRow(v, 0) },
    ...patternMenu().map((it, i) => (i === 0 ? { ...it, sep: true } : it)),
  ]

  /** Fill or clear one drum's row. */
  const fillRow = (v: number, every: number) =>
    edit((t) => {
      const p = t.patterns[idx]
      if (p && p.lanes[v]) for (let s = 0; s < p.steps; s++) p.lanes[v][s] = every > 0 && s % every === 0 ? 100 : 0
    })
  /** Give one drum its sound from another kit. The menu stays open while sounds are tried. */
  const soundMenu = (v: number, at: { clientX: number; clientY: number }) => {
    const inst = store.track(track.id)?.inst
    if (!inst) return
    const own = Math.round(inst.params[DRUM_IDS[v] + '_src'] ?? 0)
    const recorded = !!kitOf(inst.data).samples?.[DRUM_IDS[v]]
    const choose = (src: number) => {
      setDrumSource(track.id, v, src)
      host.tapNote(track.id, DRUM_NOTES[v], 104)
      soundMenu(v, at)
    }
    const kitChar = Math.round(inst.params.char ?? 0)
    openMenu(
      at,
      [
        { label: `As the kit (${charDrumName(kitChar, v)}, ${DRUM_CHARS[kitChar].toLowerCase()})`, checked: !recorded && own === 0, onClick: () => choose(0) },
        ...DRUM_CHARS.map((c, i) => ({ label: `${charDrumName(i, v)} · ${c}`, sep: i === 0, checked: !recorded && own === i + 1, onClick: () => choose(i + 1) })),
      ],
      `Another sound for ${DRUM_VOICES[v]}`,
    )
  }
  const rowMenu = (v: number, at: { clientX: number; clientY: number }): CtxItem[] => [
    ...(track.inst?.type === 'drums' ? [{ label: 'Another sound for this drum…', icon: 'note', onClick: () => soundMenu(v, at) }] : []),
    { label: 'Every step', sep: true, onClick: () => fillRow(v, 1) },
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
    ...(track.inst?.type === 'drums'
      ? [
          {
            label: `Use a sound file for ${names[v]}…`,
            sep: true,
            onClick: async () => {
              const [f] = await pickFile(AUDIO_TYPES)
              if (f) await setDrumSample(track.id, v, f)
            },
          },
          ...(kitOf(track.inst.data).samples?.[DRUM_IDS[v]] ? [{ label: `Back to the built-in ${DRUM_VOICES[v]}`, onClick: () => void setDrumSample(track.id, v, null) }] : []),
        ]
      : []),
    { label: 'Clear this row', icon: 'trash', danger: true, sep: true, onClick: () => fillRow(v, 0) },
  ]

  const hasClip = track.clips.some((c) => c.kind === 'pattern')
  const cycle = clip ? (clip.chain.length ? clip.chain : [0]).reduce((a, ci) => a + (track.patterns[ci] ? patternBeats(track.patterns[ci]) : 0), 0) : 0

  return (
    <div className="seq" style={{ '--c': track.color } as CSSProperties}>
      <div className={`toolbar${fold.cls}`}>
        <IconBtn
          icon={looping ? 'stop' : 'play'}
          label={looping ? 'Stop the pattern' : mode === 'drummer' && clip ? 'Hear the drummer’s part: every bar of the order, with its variation and fill' : 'Loop this pattern by itself'}
          className={`seq-play ${looping ? 'on' : ''}`}
          size={22}
          // with the drummer open, Play goes through the whole order, so the variation and the fill are heard too
          onClick={() => (looping ? host.stopPreview() : mode === 'drummer' && clip ? host.startPreview(track.id, idx, clipKey) : host.startPreview(track.id, idx))}
        />
        <div className="seg" role="group" aria-label="Write the beat yourself, or let the drummer">
          <button type="button" className={mode === 'grid' ? 'on' : ''} aria-pressed={mode === 'grid'} onClick={() => setMode('grid')} title="Switch each step on and off yourself">
            Grid
          </button>
          <button type="button" className={mode === 'drummer' ? 'on' : ''} aria-pressed={mode === 'drummer'} onClick={() => setMode('drummer')} title="Pick a style and let the drummer write the beat">
            Drummer
          </button>
        </div>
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
        <label className="field tb-x">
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
            {[...new Set([8, 12, 16, 24, 32, pat.steps])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <span className="tb-w">
          <Knob def={SWING} value={track.swing} size={44} onChange={(v) => edit((t) => void (t.swing = v), 'swing')} onEnd={() => store.commit()} />
        </span>
        <button type="button" className="btn small tb-x" title="Empty this pattern" onClick={clearPattern}>
          Clear
        </button>
        <IconBtn icon="more" label="More for this pattern: copy, paste, delete" className="tb-x" onClick={(e) => openMenu(e, patternMenu(), `Pattern ${LETTERS[idx]}`)} />
        <button
          type="button"
          className={`btn small toggle tb-x ${tapSound ? 'on' : ''}`}
          aria-pressed={tapSound}
          title="On: a step plays its hit the moment you tap it. Off: you hear it only when the playhead gets there."
          onClick={() => setTapSound(!tapSound)}
        >
          Hear taps
        </button>
        <span className="toolbar-sep" />
        {clip ? (
          <div className="chain tb-x" aria-label="Pattern order for the selected region">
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
          <span className="hint tb-x">Select a beat region to set the order its patterns play in.</span>
        ) : (
          <button type="button" className="btn small primary put-beat" onClick={() => addRegion(track.id)}>
            {phone ? 'Put on timeline' : 'Put this beat on the timeline'}
          </button>
        )}
        {fold.btn}
      </div>
      {mode === 'drummer' ? <DrummerPanel track={track} clipKey={clipKey} /> : null}
      <div className="seq-scroll" hidden={mode === 'drummer'}>
        <div className="seq-grid" ref={grid} style={{ '--steps': pat.steps } as CSSProperties}>
          <div className="seq-cursor" ref={cursor} />
          {names.map((name, v) => (
            <div className="seq-row" key={v}>
              <div className="seq-head">
              <button
                type="button"
                className="seq-label"
                onPointerDown={(e) => {
                  if (e.button === 2) return
                  host.tapNote(track.id, DRUM_NOTES[v], 104)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  openMenu(e, rowMenu(v, { clientX: e.clientX, clientY: e.clientY }), name)
                }}
                title={`Play ${name}`}
              >
                {name}
              </button>
              <button
                type="button"
                className="seq-more"
                aria-label={`${name}: change its sound, fill the row`}
                title="Change this drum’s sound, or fill the row"
                onClick={(e) => {
                  const b = e.currentTarget.getBoundingClientRect()
                  const at = { clientX: b.left, clientY: b.bottom }
                  openMenu(at, rowMenu(v, at), name)
                }}
              >
                <Icon n="down" size={16} />
              </button>
              </div>
              {(pat.lanes[v] ?? []).slice(0, pat.steps).map((vel, s) => (
                <button
                  type="button"
                  key={s}
                  className={`step ${vel > 0 ? 'on' : ''} ${Math.floor(s / perBeat) % 2 ? 'alt' : ''} ${s > 0 && s % perBeat === 0 ? 'beat' : ''}`}
                  aria-label={`${name} step ${s + 1}`}
                  aria-pressed={vel > 0}
                  style={{ '--v': vel / 127 } as CSSProperties}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    openMenu(e, stepMenu(v, s, vel), `${name}, step ${s + 1}`)
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    const wasOn = vel > 0
                    drag.current.set(e.pointerId, { v, s, y0: e.clientY, base: wasOn ? vel : 100, wasOn, moved: false })
                    if (!wasOn) {
                      setVel(v, s, 100, `step:${v}:${s}`)
                      if (ui.state.tapSound) host.tapNote(track.id, DRUM_NOTES[v], 100)
                    }
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current.get(e.pointerId)
                    if (!d) return
                    const dy = d.y0 - e.clientY
                    if (!d.moved && Math.abs(dy) < 5) return
                    d.moved = true
                    setVel(d.v, d.s, Math.max(1, Math.min(127, Math.round(d.base + dy * 1.3))), `step:${d.v}:${d.s}`)
                  }}
                  onPointerUp={(e) => {
                    const d = drag.current.get(e.pointerId)
                    drag.current.delete(e.pointerId)
                    if (d && d.wasOn && !d.moved) setVel(d.v, d.s, 0)
                    store.commit()
                  }}
                  onPointerCancel={(e) => {
                    drag.current.delete(e.pointerId)
                    store.commit()
                  }}
                  onKeyDown={(e) => {
                    // Enter switches a step from the keyboard. Space is left alone: it always plays and stops.
                    if (e.key === 'Enter') {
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
