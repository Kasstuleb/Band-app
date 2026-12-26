import { useEffect, useRef } from 'react'
import castleArt from './art/castle.svg'
import ratArt from './art/rat.svg'

/** Where the rat shows itself, as parts of the castle's box: by the walls, on the roofs, at the gate. */
const SPOTS = [
  { x1: 0.02, x2: 0.18, y1: 0.36, y2: 0.8 },
  { x1: 0.16, x2: 0.34, y1: 0.12, y2: 0.48 },
  { x1: 0.34, x2: 0.48, y1: 0.0, y2: 0.26 },
  { x1: 0.56, x2: 0.7, y1: 0.02, y2: 0.3 },
  { x1: 0.7, x2: 0.92, y1: 0.34, y2: 0.8 },
  { x1: 0.3, x2: 0.54, y1: 0.74, y2: 0.96 },
]
const rand = (a: number, b: number) => a + Math.random() * (b - a)

/**
 * The castle on the start page, with the rat that lives in it: every few seconds it looks out somewhere
 * round the castle and is gone again. With motion turned down in the system settings the rat sits still.
 */
export function Castle() {
  const rat = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const el = rat.current
    const host = el?.parentElement
    if (!el || !host || typeof el.animate !== 'function') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let timer = 0
    let run: Animation | null = null
    const look = () => {
      const W = host.offsetWidth
      const H = host.offsetHeight
      const w = el.offsetWidth
      const h = el.offsetHeight || w * 0.63
      if (!W || !w) {
        timer = window.setTimeout(look, 1500)
        return
      }
      const z = SPOTS[Math.floor(Math.random() * SPOTS.length)]
      const x = Math.max(-w * 0.25, Math.min(W - w * 0.25, rand(z.x1, z.x2) * W - w * rand(0.15, 0.55)))
      const y = Math.max(-h * 0.2, Math.min(H - h * 0.2, rand(z.y1, z.y2) * H - h * rand(0.15, 0.55)))
      const flip = Math.random() > 0.5 ? -1 : 1
      const tilt = rand(-8, 8)
      const at = (dx: number, dy: number, s: number, r: number) => `translate(${x + dx}px, ${y + dy}px) scale(${s * flip}, ${s}) rotate(${r}deg)`
      // out quickly, a good look round, and gone again
      run = el.animate(
        [
          { opacity: 0, transform: at(0, 6, 0.72, tilt), easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
          { opacity: 1, transform: at(0, 0, 1, tilt), offset: 0.16, easing: 'ease-in-out' },
          { opacity: 1, transform: at(rand(-4, 4), rand(-3, 3), 1.06, tilt + rand(-2, 2)), offset: 0.82, easing: 'ease-in' },
          { opacity: 0, transform: at(rand(-6, 6), -4, 0.82, tilt + rand(-3, 3)) },
        ],
        { duration: rand(3400, 5200), fill: 'forwards' },
      )
      run.onfinish = () => {
        timer = window.setTimeout(look, rand(1200, 3000))
      }
    }
    timer = window.setTimeout(look, rand(700, 1800))
    return () => {
      window.clearTimeout(timer)
      if (run) run.onfinish = null
      run?.cancel()
    }
  }, [])
  return (
    <span className="gt-castle" aria-hidden="true">
      <img className="gt-castle-img" src={castleArt} alt="" />
      <img className="gt-rat" ref={rat} src={ratArt} alt="" />
    </span>
  )
}
