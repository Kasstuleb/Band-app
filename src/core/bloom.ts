/**
 * The light that grows out of a key held long enough with vibrato on: how it grows, how it lets go and where its
 * strands run. Only numbers here; the drawing is in ui/Bloom.tsx.
 */

/** Seconds after the vibrato itself has come in before anything shows, so that ordinary playing stays quiet. */
const PATIENCE = 0.45
/** Seconds from the first glimmer to full bloom. */
const GROW = 4
/** Seconds the light takes to float off once the key comes up. */
export const LET_GO = 1.6

/** How far a note has bloomed, 0 to 1, after being held for `held` seconds with a vibrato that starts after `onset`. */
export function growth(held: number, onset: number): number {
  const x = Math.min(1, Math.max(0, (held - onset - PATIENCE) / GROW))
  // off to a visible start, then slower and slower into full bloom
  return 1 - (1 - x) ** 2.4
}

/** How many times a second the vibrato swings, whether it runs free or follows the tempo. */
export function vibratoHz(params: Record<string, number>, bpm: number): number {
  const beats = [0, 1, 1 / 2, 1 / 3, 1 / 4][Math.round(params.sync ?? 0)] ?? 0
  return beats > 0 ? bpm / 60 / beats : (params.rate ?? 5.5)
}

export interface Shape {
  /** 0 to 1, from growth() */
  grown: number
  /** full height and full half-width, in pixels */
  height: number
  spread: number
  /** how far the wave swings to each side, in pixels, from the vibrato's depth */
  sway: number
  /** where the wave is in its cycle, in turns */
  phase: number
  /** a much slower drift of the whole thing, in turns */
  drift: number
  /** anything that differs from note to note, so that no two open quite alike */
  seed: number
}

/**
 * A point on one strand, as an offset from the key: `u` is the strand (-1 the leftmost, 1 the rightmost), `s` how far
 * up it (0 the key, 1 the tip). The strands leave the key as one line and open like a flower.
 */
export function strandPoint(k: Shape, u: number, s: number): [x: number, y: number] {
  const open = u * k.spread * k.grown * s ** 1.9
  const wave = k.sway * k.grown * s * Math.sin(2 * Math.PI * (k.phase - s * 1.15) + u * 0.8)
  const lean = k.spread * 0.16 * s * s * Math.sin(2 * Math.PI * k.drift)
  // the outer strands bow over a little, and none is quite as long as the next
  const short = 0.3 * u * u + 0.14 * (0.5 + 0.5 * Math.sin(u * 9 + k.seed * 2.4))
  return [open + wave + lean, -k.height * k.grown * s * (1 - short * s)]
}
