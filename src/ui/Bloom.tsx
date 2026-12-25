import { useEffect, useRef } from 'react'
import { host } from '../audio/host'
import { growth, LET_GO, strandPoint, vibratoHz, type Shape } from '../core/bloom'
import { store } from '../state/store'
import { vibratoOf } from './Vibrato'

/** One held note and the light growing out of it. */
interface Bloom {
  track: string
  note: number
  color: string
  /** seconds held with the vibrato on */
  held: number
  grown: number
  /** seconds since the key came up, or -1 while it is down */
  gone: number
  phase: number
  drift: number
  /** how loud the track is now against the loudest it has been during this note, smoothed */
  level: number
  loudest: number
  /** where it grows from; it stays there when the key scrolls away or the keyboard closes */
  x: number
  y: number
  key: DOMRect | null
  /** the black keys lying over a white one, which its glow stays off */
  over: DOMRect[]
}

const STRANDS = 9
const STEPS = 26
/** More than ten fingers and a pedal can hold; the oldest make way. */
const MOST = 14

const CREAM = '#fff3dc'
/** One #rrggbb colour part of the way to another, see-through as asked (fading to plain `transparent` would go grey). */
function mix(a: string, b: string, part: number, alpha = 1) {
  const at = (c: string, i: number) => parseInt(c.slice(i, i + 2), 16) || 0
  const ch = [1, 3, 5].map((i) => Math.round(at(a, i) + (at(b, i) - at(a, i)) * part))
  return `rgba(${ch.join(',')},${alpha})`
}

/** Where a note's light grows from: its key when that is on screen, else a place along the bottom by its pitch. */
function place(b: Bloom, w: number, h: number) {
  const key = document.querySelector(`.piano[data-track="${CSS.escape(b.track)}"] [data-note="${b.note}"]`)
  if (key) {
    b.key = key.getBoundingClientRect()
    const near = key.classList.contains('wkey') ? [key.querySelector('.bkey'), key.previousElementSibling?.querySelector('.bkey')] : []
    b.over = near.flatMap((n) => (n ? [n.getBoundingClientRect()] : []))
    b.x = b.key.left + b.key.width / 2
    b.y = b.key.top
    return
  }
  b.key = null
  const bottom = document.querySelector('.bottom')
  b.x = w * (0.06 + 0.88 * Math.min(1, Math.max(0, (b.note - 24) / 84)))
  b.y = bottom ? bottom.getBoundingClientRect().top : h
}

/**
 * Hold a key with vibrato on and a sheaf of fine lines grows out of it, swaying as fast and as wide as the vibrato,
 * opening the longer the note lasts. Let go and it floats off. It works for keys on screen, a MIDI keyboard (the pedal
 * too) and the typing keyboard, lies over the page without taking any touches, and draws nothing when nothing is held.
 */
export function VibratoBloom() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    let blooms: Bloom[] = []
    let raf = 0
    let last = 0

    const draw = (b: Bloom, w: number, crowd: number, dark: boolean) => {
      const out = b.gone < 0 ? 0 : b.gone / LET_GO
      const alpha = Math.min(1, b.grown * 3) * (1 - out) ** 1.5 * (0.6 + 0.4 * b.level) * crowd
      if (alpha < 0.004) return
      const fx = vibratoOf(b.track)
      const phone = w < 600
      const k: Shape = {
        grown: b.grown,
        height: Math.min(phone ? 250 : 380, Math.max(90, b.y - 70)),
        spread: phone ? 74 : 120,
        sway: 4 + 16 * Math.min(1, (fx?.params.depth ?? 25) / 70),
        phase: b.phase,
        drift: b.drift,
        seed: b.note,
      }
      const top = k.height * k.grown
      // the glow at the foot, and over the key itself
      if (b.key && b.gone < 0) {
        const { left, top: ky, width, height } = b.key
        const wash = g.createLinearGradient(0, ky, 0, ky + height)
        wash.addColorStop(0, b.color)
        wash.addColorStop(1, mix(b.color, CREAM, 0, 0))
        g.save()
        g.beginPath()
        g.rect(left, ky, width, height)
        for (const o of b.over) g.rect(o.left, o.top, o.width, o.height)
        g.clip('evenodd')
        g.globalAlpha = 0.75 * alpha
        g.fillStyle = wash
        g.fillRect(left, ky, width, height)
        g.restore()
      }
      const r = 40 + 70 * b.grown
      const glow = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, r)
      glow.addColorStop(0, b.color)
      glow.addColorStop(1, mix(b.color, CREAM, 0, 0))
      g.globalAlpha = (dark ? 0.5 : 0.4) * alpha
      g.fillStyle = glow
      g.fillRect(b.x - r, b.y - r, r * 2, r)
      if (still.matches) return

      // let go: the foot comes loose first and the whole of it drifts up
      const from = out * 0.75
      const lift = out * out * 60
      const line = (u: number) => {
        const pts: [number, number][] = []
        for (let i = 0; i <= STEPS; i++) {
          const [dx, dy] = strandPoint(k, u, from + (1 - from) * (i / STEPS))
          pts.push([b.x + dx, b.y + dy - lift])
        }
        return pts
      }
      const strands = Array.from({ length: STRANDS }, (_, i) => line((2 * i) / (STRANDS - 1) - 1))
      // on black the lines glow, warming to a paler shade of the track's colour at the tips; on paper they are ink
      const tip = dark ? mix(b.color, CREAM, 0.55) : mix(b.color, CREAM, 0)
      const fade = (from: [number, number], to: [number, number], end: number, left: number) => {
        const f = g.createLinearGradient(0, from[1], 0, to[1])
        f.addColorStop(0, mix(b.color, CREAM, 0, out ? 0 : 1))
        f.addColorStop(0.3, b.color)
        f.addColorStop(end, tip)
        f.addColorStop(1, mix(b.color, CREAM, dark ? 0.55 : 0, left))
        return f
      }
      g.save()
      if (dark) g.globalCompositeOperation = 'lighter'
      // a veil between the strands, laid on in three widths so that the middle is denser; it is gone before the tips
      for (const inset of [0, 1, 2]) {
        const a = strands[inset]
        const z = strands[STRANDS - 1 - inset]
        g.fillStyle = fade(a[0], a[STEPS], 0.45, 0)
        g.globalAlpha = 0.11 * alpha
        g.beginPath()
        for (const [x, y] of a) g.lineTo(x, y)
        for (let i = z.length - 1; i >= 0; i--) g.lineTo(z[i][0], z[i][1])
        g.fill()
      }
      strands.forEach((pts, i) => {
        const end = pts[STEPS]
        g.strokeStyle = fade(pts[0], end, 0.8, 0.4)
        g.beginPath()
        for (const [x, y] of pts) g.lineTo(x, y)
        // a soft line under a fine one
        g.lineWidth = 7
        g.globalAlpha = 0.09 * alpha
        g.stroke()
        g.lineWidth = i % 2 ? 1.1 : 1.7
        g.globalAlpha = (dark ? 0.7 : 0.85) * alpha
        g.stroke()
        // each strand carries a small light, which swells and sinks in its turn
        const swell = 0.5 + 0.5 * Math.sin(2 * Math.PI * (b.drift * 3 + i * 0.23))
        const size = b.grown ** 2 * (1.4 + 1.5 * swell)
        const halo = g.createRadialGradient(end[0], end[1], 0, end[0], end[1], size * 5 + 0.1)
        halo.addColorStop(0, mix(b.color, CREAM, dark ? 0.55 : 0, 0.45))
        halo.addColorStop(1, mix(b.color, CREAM, dark ? 0.55 : 0, 0))
        for (const [fill, radius] of [[halo, size * 5], [tip, size]] as const) {
          g.fillStyle = fill
          g.globalAlpha = 0.95 * alpha
          g.beginPath()
          g.arc(end[0], end[1], radius, 0, 2 * Math.PI)
          g.fill()
        }
      })
      g.restore()
    }

    const frame = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000)
      last = t
      const w = window.innerWidth
      const h = window.innerHeight
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      blooms = blooms.filter((b) => b.gone < LET_GO && store.track(b.track))
      // a chord shares the light, so that five notes are not five times as bright
      const crowd = 1 / Math.sqrt(Math.max(1, blooms.filter((b) => b.grown > 0).length * 0.6))
      const dark = document.documentElement.dataset.skin !== 'light'
      for (const b of blooms) {
        const fx = vibratoOf(b.track)
        const on = !!fx && !fx.bypass && fx.params.depth > 0 && fx.params.mix > 0
        if (b.gone >= 0) b.gone += dt
        else {
          // switched off while a note is held, it sinks back into the key
          b.held = on ? b.held + dt : 0
          const to = on ? growth(b.held, fx.params.onset) : 0
          b.grown += (to - b.grown) * Math.min(1, dt * 6)
          if (b.grown < 0.001) b.grown = 0
          const i = store.project.tracks.findIndex((x) => x.id === b.track)
          const now = Math.max(host.peaks[2 + i * 2] ?? 0, host.peaks[3 + i * 2] ?? 0)
          b.loudest = Math.max(b.loudest, now)
          const level = b.loudest > 0.0005 ? Math.min(1, Math.sqrt(now / b.loudest) * 1.3) : 0
          b.level += (level - b.level) * Math.min(1, dt * 3)
          if (b.grown > 0) place(b, w, h)
        }
        // a third of the vibrato's own speed: it follows the Speed slider but is easy on the eye
        if (fx) b.phase += (vibratoHz(fx.params, store.project.bpm) / 3) * dt
        b.drift += 0.09 * dt
        if (b.grown > 0) draw(b, w, crowd, dark)
      }
      raf = blooms.length ? requestAnimationFrame(frame) : 0
    }

    const letGo = (b: Bloom) => {
      if (b.gone < 0) b.gone = b.grown > 0 ? 0 : LET_GO
    }
    const onNote = (track: string, note: number, on: boolean) => {
      for (const b of blooms) if (b.track === track && b.note === note) letGo(b)
      if (!on) return
      const t = store.track(track)
      if (!t || t.inst?.type === 'drums') return
      blooms.push({ track, note, color: t.color, held: 0, grown: 0, gone: -1, phase: 0, drift: note / 12, level: 1, loudest: 0, x: 0, y: 0, key: null, over: [] })
      if (blooms.length > MOST) blooms.shift()
      if (!raf) {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      }
    }
    const onPanic = () => blooms.forEach(letGo)
    host.onNote.add(onNote)
    host.onPanic.push(onPanic)
    return () => {
      host.onNote.delete(onNote)
      host.onPanic = host.onPanic.filter((f) => f !== onPanic)
      cancelAnimationFrame(raf)
    }
  }, [])
  return <canvas className="bloom" ref={ref} aria-hidden="true" />
}
