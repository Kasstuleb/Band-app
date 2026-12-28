import { useEffect, useMemo, useRef, useState } from 'react'
import { host } from '../audio/host'
import { findPlugin } from '../core/ops'
import { findHits, MAX_SLICES, newZone, SLICE_KEY, sliceAt, sliceEven, STARTER_ID, starterZone, zonesOf } from '../core/sampler'
import { noteName } from '../core/time'
import type { PluginState, SamplerData, SamplerZone, Track } from '../core/types'
import { P } from '../engine/plugin'
import { pickFile } from '../state/files'
import { store, useProject } from '../state/store'
import { ui } from '../state/ui'
import { whyNot } from './actions'
import { Icon, IconBtn, Knob, useFrame } from './controls'

const GAIN = P('gain', 'Level', -24, 12, 0, { unit: 'dB' })
const TUNE = P('tune', 'Tune', -100, 100, 0, { unit: 'ct' })
const AUDIO_TYPES = 'audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.aif,.aiff'
type Handle = 'start' | 'end' | 'ls' | 'le'
let tipShown = false
interface SongAudio {
  key: string
  label: string
  audioId: string
  start: number
  end: number
}

/** Load, trim, loop, slice and map the sounds a sampler plays. */
export function SamplerEditor({ track, plugin }: { track: Track; plugin: PluginState }) {
  const zones = zonesOf(plugin.data)
  const [selId, setSelId] = useState<string | null>(null)
  const sel = zones.find((z) => z.id === selId) ?? zones[0]
  const tracks = useProject((p) => p.tracks)
  const songAudio = useMemo(() => {
    const out: SongAudio[] = []
    for (const t of tracks) for (const c of t.clips) if (c.kind === 'audio') out.push({ key: c.id, label: `${t.name}: ${c.name}`, audioId: c.audioId, start: c.offset, end: c.offset + (c.loop > 0 ? Math.min(c.loop, c.len) : c.len) })
    return out
  }, [tracks])
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const dirty = useRef(true)
  const [rev, setRev] = useState(0)
  const drag = useRef<{ h: Handle; id: string } | null>(null)
  const live = useRef({ zones, sel })
  live.current = { zones, sel }
  useEffect(() => host.onChange(() => setRev((r) => r + 1)), [])
  useEffect(() => {
    dirty.current = true
  }, [plugin.data, sel?.id, rev])
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => (dirty.current = true))
    ro.observe(el)
    return () => ro.disconnect()
  }, [sel?.audioId])

  const setData = (fn: (d: SamplerData) => void, key?: string) =>
    store.update(
      (p) => {
        const pl = findPlugin(p, track.id, plugin.id)
        if (!pl) return
        const d = { zones: zonesOf(pl.data).map((z) => ({ ...z })) }
        fn(d)
        pl.data = d
      },
      { key },
    )
  const editZone = (id: string, fn: (z: SamplerZone) => void, key?: string) =>
    setData((d) => {
      const z = d.zones.find((x) => x.id === id)
      if (z) fn(z)
    }, key)

  const play = (z: SamplerZone | undefined) => {
    if (!z) return
    const note = Math.min(z.hi, Math.max(z.lo, z.root))
    host.tapNote(track.id, note, 100, 400)
  }

  /** One-key-each layout: every zone sits on a single key. */
  const kit = zones.length > 0 && zones.every((z) => z.lo === z.hi)

  const load = async (file: Blob, name: string, add: boolean) => {
    try {
      const { id, buf } = await host.importAudio(file)
      const label = name.replace(/\.[^.]+$/, '').slice(0, 32) || 'Sound'
      let made = ''
      setData((d) => {
        const z = newZone(id, label, buf.duration)
        made = z.id
        // the sound a new sampler starts with makes way for the first one of your own
        if (d.zones.length === 1 && d.zones[0].audioId === STARTER_ID) d.zones = []
        if (add) {
          // next free key above the highest one in use
          const key = Math.min(127, Math.max(SLICE_KEY - 1, ...d.zones.filter((x) => x.lo === x.hi).map((x) => x.hi)) + 1)
          z.lo = z.hi = z.root = key
          d.zones.push(z)
        } else d.zones = [z]
      })
      setSelId(made)
    } catch (err) {
      console.warn(err)
      ui.toast(whyNot(err, 'That file could not be read as audio'), 4000)
    }
  }

  const buf = sel ? host.buffers.get(sel.audioId) : undefined
  const dur = buf?.duration ?? (sel ? Math.max(sel.end, 0.01) : 1)
  const xOf = (sec: number, w: number) => 10 + (sec / dur) * (w - 20)
  const secAt = (x: number, w: number) => Math.min(dur, Math.max(0, ((x - 10) / (w - 20)) * dur))

  useFrame(() => {
    const c = cv.current
    const el = wrap.current
    const { zones: zs, sel: cur } = live.current
    if (!c || !el || !cur || !dirty.current) return
    dirty.current = false
    const w = el.clientWidth
    const h = el.clientHeight
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr)
      c.height = Math.round(h * dpr)
    }
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const css = getComputedStyle(c)
    const col = (n: string) => css.getPropertyValue(n).trim()
    g.fillStyle = col('--ink')
    g.fillRect(0, 0, w, h)
    const same = zs.filter((z) => z.audioId === cur.audioId)
    // the parts of the file in use
    for (const z of same) {
      g.fillStyle = z.id === cur.id ? col('--panel-3') || col('--panel-2') : col('--panel-2')
      g.fillRect(xOf(z.start, w), 0, Math.max(1, xOf(z.end, w) - xOf(z.start, w)), h)
    }
    const b = host.buffers.get(cur.audioId)
    const mid = h / 2
    if (b) {
      const data = b.getChannelData(0)
      const per = data.length / (w - 20)
      const xs = xOf(cur.start, w)
      const xe = xOf(cur.end, w)
      for (let x = 0; x < w - 20; x++) {
        const i0 = Math.floor(x * per)
        const i1 = Math.min(data.length, Math.floor((x + 1) * per) + 1)
        let lo = 0
        let hi = 0
        const step = Math.max(1, Math.floor((i1 - i0) / 64))
        for (let i = i0; i < i1; i += step) {
          const v = data[i]
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
        const px = x + 10
        const inSel = px >= xs && px <= xe
        const used = inSel || same.some((z) => px >= xOf(z.start, w) && px <= xOf(z.end, w))
        g.fillStyle = inSel ? track.color : used ? col('--muted') : col('--line-strong')
        g.fillRect(px, mid - hi * (mid - 8), 1, Math.max(1, (hi - lo) * (mid - 8)))
      }
    } else {
      g.fillStyle = col('--muted')
      g.font = '14px ' + css.fontFamily
      g.fillText('Loading audio…', 18, 26)
    }
    // slice boundaries and key names
    g.font = '12px ' + css.fontFamily
    for (const z of same) {
      if (z.id === cur.id) continue
      g.fillStyle = col('--line-strong')
      g.fillRect(xOf(z.start, w), 0, 1, h)
      if (xOf(z.end, w) - xOf(z.start, w) > 30) {
        g.fillStyle = col('--muted')
        g.fillText(noteName(z.root), xOf(z.start, w) + 5, h - 8)
      }
    }
    // loop span
    if (cur.loop) {
      const a = xOf(cur.loopStart, w)
      const z = xOf(cur.loopEnd, w)
      g.fillStyle = 'rgba(255, 197, 61, 0.16)'
      g.fillRect(a, 0, z - a, h)
      g.fillStyle = col('--amber')
      g.fillRect(a - 2, 0, 4, h)
      g.fillRect(z - 2, 0, 4, h)
      for (const x of [a, z]) {
        g.beginPath()
        g.arc(x, h - 12, 9, 0, Math.PI * 2)
        g.fill()
      }
    }
    // start and end bars
    g.fillStyle = col('--text')
    for (const x of [xOf(cur.start, w), xOf(cur.end, w)]) {
      g.fillRect(x - 3, 0, 6, h)
      g.beginPath()
      g.arc(x, 12, 9, 0, Math.PI * 2)
      g.fill()
    }
  })

  if (!sel) {
    return (
      <div
        className="smp smp-empty"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('audio/') || /\.(wav|mp3|m4a|aac|ogg|flac|aiff?)$/i.test(x.name))
          if (f) void load(f, f.name, false)
        }}
      >
        <p>
          <strong>Give the sampler a sound.</strong> Load an audio file, drop one here, or use something you recorded in this song. Then play it from the keys.
        </p>
        <div className="form-row">
          <button
            type="button"
            className="btn primary"
            onClick={async () => {
              const f = (await pickFile(AUDIO_TYPES))[0]
              if (f) await load(f, f.name, false)
            }}
          >
            <Icon n="import" /> Load an audio file…
          </button>
          <button type="button" className="btn" onClick={() => setData((d) => void (d.zones = [starterZone()]))}>
            Use the starter sound
          </button>
          <SongPicker items={songAudio} onPick={(a) => setData((d) => void (d.zones = [{ ...newZone(a.audioId, a.label.split(': ').pop() ?? 'Sound', a.end), start: a.start }]))} />
        </div>
      </div>
    )
  }

  const selIndex = zones.findIndex((z) => z.id === sel.id)
  const db = sel.gain <= 0.07 ? -24 : Math.max(-24, 20 * Math.log10(sel.gain))
  const slice = (fn: (z: SamplerZone, from: number, to: number) => SamplerZone[]) => {
    // slice the whole span this file is used over, whatever is selected
    const same = zones.filter((z) => z.audioId === sel.audioId)
    const from = Math.min(...same.map((z) => z.start))
    const to = Math.max(...same.map((z) => z.end))
    let first = ''
    setData((d) => {
      const made = fn({ ...sel, gain: sel.gain }, from, to)
      if (!made.length) return
      first = made[0].id
      d.zones = [...d.zones.filter((z) => z.audioId !== sel.audioId), ...made]
    })
    if (first) setSelId(first)
    if (first && !tipShown && Math.round(plugin.params.mode ?? 0) === 0) {
      tipShown = true
      ui.toast('Tip: the "Drum hits and slices" preset plays each slice to its end')
    }
  }

  return (
    <div
      className="smp"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('audio/') || /\.(wav|mp3|m4a|aac|ogg|flac|aiff?)$/i.test(x.name))
        if (f) void load(f, f.name, kit)
      }}
    >
      <div className="form-row">
        <button
          type="button"
          className="btn small"
          onClick={async () => {
            const f = (await pickFile(AUDIO_TYPES))[0]
            if (f) await load(f, f.name, false)
          }}
        >
          <Icon n="import" /> Replace with a file…
        </button>
        <button
          type="button"
          className="btn small"
          title="Put another sound on the next free key"
          onClick={async () => {
            for (const f of await pickFile(AUDIO_TYPES, true)) await load(f, f.name, true)
          }}
        >
          <Icon n="plus" /> Add a sound on its own key…
        </button>
        <SongPicker items={songAudio} onPick={(a) => setData((d) => void (d.zones = [{ ...newZone(a.audioId, a.label.split(': ').pop() ?? 'Sound', a.end), start: a.start }]))} />
        <span className="grow" />
        <span className="hint">
          {zones.length === 1 ? 'One sound' : `${zones.length} sounds`}, {(sel.end - sel.start).toFixed(2)} s selected
        </span>
      </div>

      <div className="smp-wave" ref={wrap}>
        <canvas
          ref={cv}
          role="img"
          aria-label="Waveform. Drag the bars to set where the sound starts and ends."
          onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            const x = e.clientX - r.left
            const y = e.clientY - r.top
            const w = r.width
            const near = (sec: number) => Math.abs(x - xOf(sec, w))
            let h: Handle | null = null
            if (sel.loop && y > r.height / 2 && near(sel.loopStart) < 20) h = 'ls'
            else if (sel.loop && y > r.height / 2 && near(sel.loopEnd) < 20) h = 'le'
            else if (near(sel.start) < 20 && near(sel.start) <= near(sel.end)) h = 'start'
            else if (near(sel.end) < 20) h = 'end'
            else if (sel.loop && near(sel.loopStart) < 14) h = 'ls'
            else if (sel.loop && near(sel.loopEnd) < 14) h = 'le'
            if (h) {
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { h, id: sel.id }
              return
            }
            // tap another slice to select and hear it
            const t = secAt(x, w)
            const hit = zones.find((z) => z.audioId === sel.audioId && t >= z.start && t < z.end)
            if (hit) {
              setSelId(hit.id)
              play(hit)
            }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            const r = e.currentTarget.getBoundingClientRect()
            const t = secAt(e.clientX - r.left, r.width)
            editZone(
              d.id,
              (z) => {
                if (d.h === 'start') {
                  z.start = Math.min(z.end - 0.005, t)
                  if (z.loopStart < z.start) z.loopStart = z.start
                  if (z.loopEnd < z.loopStart + 0.002) z.loopEnd = Math.min(z.end, z.loopStart + 0.002)
                } else if (d.h === 'end') {
                  z.end = Math.max(z.start + 0.005, t)
                  if (z.loopEnd > z.end) z.loopEnd = z.end
                  if (z.loopStart > z.loopEnd - 0.002) z.loopStart = Math.max(z.start, z.loopEnd - 0.002)
                } else if (d.h === 'ls') z.loopStart = Math.max(z.start, Math.min(z.loopEnd - 0.002, t))
                else z.loopEnd = Math.min(z.end, Math.max(z.loopStart + 0.002, t))
              },
              'smp-drag',
            )
          }}
          onPointerUp={() => {
            if (drag.current) store.commit()
            drag.current = null
          }}
          onPointerCancel={() => {
            drag.current = null
            store.commit()
          }}
        />
      </div>

      <div className="form-row">
        <span className="field-label">Cut into slices</span>
        {[4, 8, 16, 32].map((n) => (
          <button key={n} type="button" className="btn small" title={`${n} equal slices, one per key from ${noteName(SLICE_KEY)}`} onClick={() => slice((z, a, b) => sliceEven(z, n, a, b))}>
            {n}
          </button>
        ))}
        <button
          type="button"
          className="btn small"
          disabled={!buf}
          title="Find the drum hits or notes and cut at each one"
          onClick={() =>
            slice((z, a, b) => {
              if (!buf) return []
              const hits = findHits(buf.getChannelData(0), buf.sampleRate, a, b, 0.5, MAX_SLICES - 1)
              if (!hits.length) ui.toast('No clear hits found. Try equal slices.')
              return hits.length ? sliceAt(z, hits, a, b) : []
            })
          }
        >
          At each hit
        </button>
        <button
          type="button"
          className="btn small"
          disabled={zones.length === 1 && !kit}
          title="One sound, played higher and lower across the whole keyboard"
          onClick={() => {
            const same = zones.filter((z) => z.audioId === sel.audioId)
            const z = { ...newZone(sel.audioId, sel.name.startsWith('Slice ') ? 'Sound' : sel.name, Math.max(...same.map((x) => x.end))), start: Math.min(...same.map((x) => x.start)), gain: sel.gain }
            setData((d) => void (d.zones = [z]))
            setSelId(z.id)
          }}
        >
          One sound across the keys
        </button>
      </div>

      {zones.length > 1 ? (
        <div className="chips smp-zones" role="listbox" aria-label="Sounds">
          {zones.map((z) => (
            <button
              key={z.id}
              type="button"
              role="option"
              aria-selected={z.id === sel.id}
              className={`chip ${z.id === sel.id ? 'on' : ''}`}
              onClick={() => {
                setSelId(z.id)
                play(z)
              }}
            >
              {z.lo === z.hi ? noteName(z.lo) : `${noteName(z.lo)} to ${noteName(z.hi)}`}
            </button>
          ))}
        </div>
      ) : null}

      <div className="form-row smp-zone">
        <IconBtn icon="play" label="Hear this sound" onClick={() => play(sel)} />
        <KeyStep label="Plays as recorded on" value={sel.root} onChange={(v) => editZone(sel.id, (z) => void (z.root = v), 'smp-root')} />
        <KeyStep
          label="Lowest key"
          value={sel.lo}
          onChange={(v) =>
            editZone(
              sel.id,
              (z) => {
                z.lo = Math.min(v, z.hi)
              },
              'smp-lo',
            )
          }
        />
        <KeyStep
          label="Highest key"
          value={sel.hi}
          onChange={(v) =>
            editZone(
              sel.id,
              (z) => {
                z.hi = Math.max(v, z.lo)
              },
              'smp-hi',
            )
          }
        />
        <button
          type="button"
          className={`btn small ${sel.loop ? 'on' : ''}`}
          aria-pressed={sel.loop}
          title="Repeat part of the sound for as long as the key is held"
          onClick={() =>
            editZone(sel.id, (z) => {
              z.loop = !z.loop
              const untouched = z.loopStart <= z.start + 1e-6 && z.loopEnd >= z.end - 1e-6
              // by default keep the start of the sound and repeat a stretch after it
              if (z.loop && (untouched || z.loopEnd <= z.loopStart + 0.002 || z.loopStart < z.start || z.loopEnd > z.end)) {
                z.loopStart = z.start + (z.end - z.start) * 0.4
                z.loopEnd = z.start + (z.end - z.start) * 0.9
              }
            })
          }
        >
          <Icon n="loop" /> Loop
        </button>
        <Knob def={GAIN} value={db} size={44} onChange={(v) => editZone(sel.id, (z) => void (z.gain = Math.pow(10, v / 20)), 'smp-gain')} onEnd={() => store.commit()} />
        <Knob def={TUNE} value={sel.tune} size={44} onChange={(v) => editZone(sel.id, (z) => void (z.tune = Math.round(v)), 'smp-tune')} onEnd={() => store.commit()} />
        {zones.length > 1 ? (
          <IconBtn
            icon="trash"
            label="Remove this sound"
            onClick={() => {
              setData((d) => void (d.zones = d.zones.filter((z) => z.id !== sel.id)))
              setSelId(zones[Math.max(0, selIndex - 1)]?.id ?? null)
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

/** Choose a recording or imported file that is already in the song. */
function SongPicker({ items, onPick }: { items: SongAudio[]; onPick: (a: SongAudio) => void }) {
  if (!items.length) return null
  return (
    <select
      aria-label="Use audio from this song"
      value=""
      onChange={(e) => {
        const it = items.find((x) => x.key === e.target.value)
        if (it) onPick(it)
      }}
    >
      <option value="">Use a recording from this song…</option>
      {items.map((it) => (
        <option key={it.key} value={it.key}>
          {it.label}
        </option>
      ))}
    </select>
  )
}

/** A key chooser: one step down, the key name, one step up. */
function KeyStep({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const set = (v: number) => onChange(Math.max(0, Math.min(127, v)))
  return (
    <div className="keystep" role="group" aria-label={label}>
      <span className="keystep-label">{label}</span>
      <div className="keystep-row">
        <IconBtn icon="minus" label={`${label}: one key lower`} onClick={() => set(value - 1)} />
        <span className="keystep-val">{noteName(value)}</span>
        <IconBtn icon="plus" label={`${label}: one key higher`} onClick={() => set(value + 1)} />
      </div>
    </div>
  )
}
