/// <reference lib="webworker" />
/** Time-stretching off the main thread, so that a tempo change never freezes the screen. */
import { stretch } from '../core/stretch'

export interface StretchJob {
  id: string
  ch: Float32Array[]
  speed: number
  sr: number
}
export type StretchDone = { id: string; ch: Float32Array[] } | { id: string; error: string }

self.onmessage = (e: MessageEvent<StretchJob>) => {
  const j = e.data
  try {
    const ch = stretch(j.ch, j.speed, j.sr).map((c) => c.slice())
    ;(self as unknown as Worker).postMessage({ id: j.id, ch } satisfies StretchDone, ch.map((c) => c.buffer))
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id: j.id, error: err instanceof Error ? err.message : String(err) } satisfies StretchDone)
  }
}
