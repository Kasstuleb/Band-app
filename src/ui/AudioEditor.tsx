import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { anyClip, setRepeat } from '../core/ops'
import { barBeats, beatsToSec, clipTempo, loopPhase, secToBeats } from '../core/time'
import type { AudioClip, Track } from '../core/types'
import { P } from '../engine/plugin'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { splitSelectedClip } from './actions'
import { fitToBeats, setFollow, stretchedId, stretchRatio } from '../core/follow'
import { setTake } from '../core/takes'
import { AUDIO_REACH } from '../core/transpose'
import { moveMusic } from './Move'
import { IconBtn, Knob, useFrame } from './controls'
import { useFold } from './fold'

const GAIN = P('gain', 'Gain', -24, 12, 0, { unit: 'dB' })
const FADE = P('fade', 'Fade', 0, 5, 0, { unit: 's' })
const dbOf = (g: number) => (g <= 0.001 ? -24 : Math.max(-24, 20 * Math.log10(g)))

/** "4 bars" when the audio is a whole number of bars at its own tempo, else its length in bars to one decimal. */
function barsText(c: AudioClip, songBpm: number, bar: number): string {
  const sec = c.loop > 0 ? Math.min(c.loop, c.len) : c.len
  const bars = secToBeats(sec, c.bpm ?? songBpm) / bar
  const whole = Math.round(bars)
  if (whole >= 1 && Math.abs(bars - whole) < 0.02) return `${whole} bar${whole > 1 ? 's' : ''}`
  return `${bars.toFixed(1)} bars`
}

/** Waveform view of one audio region: trim, fades, gain, loop, split. */
export function AudioEditor({ clipKey, track }: { clipKey: string; track: Track }) {
  const clip = useProject((p) => {
    const c = anyClip(p, clipKey)?.clip
    return c && c.kind === 'audio' ? c : null
  })
  const bpm = useProject((p) => p.bpm)
  const songBpm = bpm
  const sigNum = useProject((p) => p.sigNum)
  const sigDen = useProject((p) => p.sigDen)
  const fitting = useUI((s) => s.fitting) > 0
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const [rev, setRev] = useState(0)
  const fold = useFold()
  /** the tempo as it is being typed: half of a number is not a tempo yet */
  const [tempoText, setTempoText] = useState<string | null>(null)
  const dirty = useRef(true)
  const drag = useRef<{ k: 'l' | 'r' | 'fi' | 'fo'; x0: number; c: AudioClip } | null>(null)
  const clipRef = useRef(clip)
  clipRef.current = clip
  useEffect(() => host.onChange(() => setRev((r) => r + 1)), [])
  useEffect(() => {
    dirty.current = true
  }, [clip, rev, bpm])
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => (dirty.current = true))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const edit = (fn: (c: AudioClip) => void, key?: string) =>
    store.update(
      (p) => {
        const c = anyClip(p, clipKey)?.clip
        if (c && c.kind === 'audio') fn(c)
      },
      { key },
    )

  const buf = clip ? host.buffers.get(clip.audioId) : undefined
  const dur = buf?.duration ?? (clip ? clip.offset + clip.len : 1)
  const view = { w: 100, h: 100 }
  const xOf = (sec: number, w: number) => 8 + (sec / dur) * (w - 16)
  const secAt = (x: number, w: number) => Math.min(dur, Math.max(0, ((x - 8) / (w - 16)) * dur))

  useFrame(() => {
    const c = cv.current
    const el = wrap.current
    const cl = clipRef.current
    if (!c || !el || !cl) return
    if (!dirty.current && !host.playing) return
    dirty.current = false
    const w = (view.w = el.clientWidth)
    const h = (view.h = el.clientHeight)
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
    const x0 = xOf(cl.offset, w)
    const used = cl.loop > 0 ? Math.min(cl.loop, cl.len) : cl.len
    const x1 = xOf(Math.min(dur, cl.offset + used), w)
    g.fillStyle = col('--panel-2')
    g.fillRect(x0, 0, x1 - x0, h)
    const b = host.buffers.get(cl.audioId)
    const mid = h / 2
    if (b) {
      const data = b.getChannelData(0)
      const per = data.length / (w - 16)
      for (let x = 0; x < w - 16; x++) {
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
        const inside = x + 8 >= x0 && x + 8 <= x1
        g.fillStyle = inside ? track.color : col('--line-strong')
        const gain = inside ? cl.gain : 1
        const a = Math.max(-1, lo * gain)
        const z = Math.min(1, hi * gain)
        g.fillRect(x + 8, mid - z * (mid - 6), 1, Math.max(1, (z - a) * (mid - 6)))
      }
    } else {
      g.fillStyle = col('--muted')
      g.fillText('Loading audio…', 16, 24)
    }
    // fades
    g.strokeStyle = col('--text')
    g.lineWidth = 2
    g.beginPath()
    const fi = xOf(cl.offset + Math.min(cl.fadeIn, used), w)
    const fo = xOf(cl.offset + Math.max(0, used - cl.fadeOut), w)
    g.moveTo(x0, h - 4)
    g.lineTo(fi, 6)
    g.lineTo(fo, 6)
    g.lineTo(x1, h - 4)
    g.stroke()
    g.lineWidth = 1
    // handles
    g.fillStyle = col('--text')
    g.fillRect(x0 - 3, 0, 6, h)
    g.fillRect(x1 - 3, 0, 6, h)
    for (const fx of [fi, fo]) {
      g.beginPath()
      g.arc(fx, 6, 8, 0, Math.PI * 2)
      g.fill()
    }
    // playhead
    if (host.playing && !clipKey.startsWith('slot:')) {
      let t = beatsToSec(host.now() - cl.start, clipTempo(cl, store.project.bpm))
      if (t >= 0 && t <= cl.len) {
        if (cl.loop > 0) t = (t + loopPhase(cl)) % cl.loop
        g.fillStyle = col('--play')
        g.fillRect(xOf(cl.offset + t, w), 0, 2, h)
      }
    }
  })

  if (!clip) return null
  const used = clip.loop > 0 ? Math.min(clip.loop, clip.len) : clip.len
  const bar = barBeats({ sigNum, sigDen })

  return (
    <div className="ae" style={{ '--c': track.color } as CSSProperties}>
      <div className={`toolbar${fold.cls}`}>
        <strong className="plugin-name">{clip.name}</strong>
        <span className="hint">
          {used.toFixed(2)} s of {dur.toFixed(2)} s
        </span>
        <span className="toolbar-sep" />
        <Knob def={GAIN} value={dbOf(clip.gain)} size={44} onChange={(v) => edit((c) => void (c.gain = Math.pow(10, v / 20)), 'ae-gain')} onEnd={() => store.commit()} />
        <Knob def={FADE} label="Fade in" value={clip.fadeIn} size={44} onChange={(v) => edit((c) => void (c.fadeIn = Math.min(v, c.len)), 'ae-fi')} onEnd={() => store.commit()} />
        <Knob def={FADE} label="Fade out" value={clip.fadeOut} size={44} onChange={(v) => edit((c) => void (c.fadeOut = Math.min(v, c.len)), 'ae-fo')} onEnd={() => store.commit()} />
        <button
          type="button"
          className="btn small tb-x"
          title="Raise the gain so the loudest peak just reaches full level"
          disabled={!buf}
          onClick={() => {
            if (!buf) return
            const d = buf.getChannelData(0)
            let pk = 0
            const a = Math.floor(clip.offset * buf.sampleRate)
            const z = Math.min(d.length, Math.floor((clip.offset + used) * buf.sampleRate))
            for (let i = a; i < z; i++) pk = Math.max(pk, Math.abs(d[i]))
            if (pk > 0.0005) edit((c) => void (c.gain = Math.min(8, 0.89 / pk)))
          }}
        >
          Normalize
        </button>
        <IconBtn icon="split" label="Split at playhead" onClick={splitSelectedClip} />
        <IconBtn icon="loop" label="Loop this region when stretched" className="tb-x" on={clip.loop > 0} onClick={() => edit((c) => setRepeat(c, c.loop <= 0))} />
        <span className="shift tb-x" role="group" aria-label="Pitch of this recording">
          <span className="shift-name">Pitch</span>
          <IconBtn icon="down" label="Down a half step" disabled={(clip.semis ?? 0) <= -AUDIO_REACH} onClick={() => moveMusic('region', { semis: -1 }, clipKey, true)} />
          <button type="button" className="btn small shift-now" title="Move by octaves, or move more than this region" onClick={() => ui.set({ dialog: 'move', moveScope: 'region' })}>
            {clip.semis ? `${clip.semis > 0 ? '+' : '−'}${Math.abs(clip.semis)}` : '0'}
          </button>
          <IconBtn icon="up" label="Up a half step" disabled={(clip.semis ?? 0) >= AUDIO_REACH} onClick={() => moveMusic('region', { semis: 1 }, clipKey, true)} />
          {fitting && clip.semis && !host.buffers.has(stretchedId(clip.audioId, stretchRatio(clip, songBpm), clip.semis)) ? <span className="hint">Moving…</span> : null}
        </span>
        <span className="toolbar-sep" />
        <button
          type="button"
          className={`btn small tb-x ${clip.follow ? 'on' : ''}`}
          aria-pressed={!!clip.follow}
          title="Stretch this audio so it stays in time when the song's tempo changes. Its pitch does not change."
          onClick={() => edit((c) => setFollow(c, !c.follow, store.project.bpm))}
        >
          Follow tempo
        </button>
        {clip.follow ? (
          <>
            <label className="field tb-x" title="The tempo this audio was played at">
              <span>Its tempo</span>
              <input
                type="number"
                inputMode="decimal"
                min={20}
                max={400}
                step={0.1}
                aria-label="Tempo of this audio, in beats per minute"
                value={tempoText ?? Math.round((clip.bpm ?? songBpm) * 100) / 100}
                onBlur={() => setTempoText(null)}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                onChange={(e) => {
                  setTempoText(e.target.value)
                  const v = Number(e.target.value)
                  if (v >= 20 && v <= 400) edit((c) => void (c.bpm = v), 'ae-bpm')
                }}
              />
            </label>
            <label className="field tb-x" title="Say how many bars this audio is. MUSI works out its tempo from that.">
              <span>It is</span>
              <select
                aria-label="Length of this audio in bars"
                value=""
                onChange={(e) => {
                  const bars = Number(e.target.value)
                  if (bars > 0) edit((c) => fitToBeats(c, bars * barBeats(store.project)))
                }}
              >
                <option value="">{barsText(clip, songBpm, bar)}</option>
                {[1, 2, 4, 8, 16].map((n) => (
                  <option key={n} value={n}>
                    {n} bar{n > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </label>
            {fitting && clip.bpm && Math.abs(songBpm / clip.bpm - 1) > 0.0005 && !host.buffers.has(stretchedId(clip.audioId, stretchRatio(clip, songBpm), clip.semis)) ? <span className="hint">Fitting…</span> : null}
          </>
        ) : null}
        {clip.takes && clip.takes.length > 1 ? (
          <span className="takes" role="group" aria-label="Takes">
            <IconBtn icon="prev" label="Earlier take" disabled={(clip.take ?? 0) <= 0} onClick={() => edit((c) => setTake(c, (c.take ?? 0) - 1, store.project.bpm))} />
            <span className="takes-now" aria-live="polite">
              Take {(clip.take ?? 0) + 1} of {clip.takes.length}
            </span>
            <IconBtn icon="next" label="Later take" disabled={(clip.take ?? 0) >= clip.takes.length - 1} onClick={() => edit((c) => setTake(c, (c.take ?? 0) + 1, store.project.bpm))} />
          </span>
        ) : null}
        <span className="grow" />
        <span className="hint">Drag the bars to trim, the dots to fade.</span>
        {fold.btn}
      </div>
      <div className="ae-body" ref={wrap}>
        <canvas
          ref={cv}
          role="img"
          aria-label={`Waveform of ${clip.name}. Drag the bars at its ends to trim it and the corners to fade it.`}
          onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            const x = e.clientX - r.left
            const y = e.clientY - r.top
            const w = r.width
            const c = clipRef.current!
            const u = c.loop > 0 ? Math.min(c.loop, c.len) : c.len
            const near = (sec: number) => Math.abs(x - xOf(sec, w))
            let k: 'l' | 'r' | 'fi' | 'fo' | null = null
            if (y < 26 && near(c.offset + Math.min(c.fadeIn, u)) < 18) k = 'fi'
            else if (y < 26 && near(c.offset + Math.max(0, u - c.fadeOut)) < 18) k = 'fo'
            else if (near(c.offset) < 18) k = 'l'
            else if (near(c.offset + u) < 18) k = 'r'
            if (!k) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { k, x0: x, c: { ...c } }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            const r = e.currentTarget.getBoundingClientRect()
            const t = secAt(e.clientX - r.left, r.width)
            const o = d.c
            const u = o.loop > 0 ? Math.min(o.loop, o.len) : o.len
            edit((c) => {
              if (d.k === 'l') {
                const off = Math.min(o.offset + u - 0.02, t)
                const shift = off - o.offset
                c.offset = off
                c.start = Math.max(0, o.start + secToBeats(shift, clipTempo(o, store.project.bpm)))
                if (o.loop > 0) c.loop = o.loop - shift
                else c.len = o.len - shift
              } else if (d.k === 'r') {
                const nl = Math.max(0.02, t - o.offset)
                if (o.loop > 0) c.loop = nl
                else c.len = nl
              } else if (d.k === 'fi') c.fadeIn = Math.max(0, Math.min(u, t - o.offset))
              else c.fadeOut = Math.max(0, Math.min(u, o.offset + u - t))
            }, 'ae-drag')
          }}
          onPointerUp={() => {
            drag.current = null
            store.commit()
          }}
          onPointerCancel={() => {
            drag.current = null
            store.commit()
          }}
        />
      </div>
    </div>
  )
}
