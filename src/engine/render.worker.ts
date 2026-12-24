/// <reference lib="webworker" />
/**
 * Offline renderer: runs the same Engine as the live worklet, as fast as the
 * CPU allows, and returns the audio. One pass per file (the mix, or each stem).
 */
import { BLOCK, Engine, type ToEngine } from './engine'

export interface RenderJob {
  sr: number
  setup: ToEngine[]
  audio: { id: string; ch: Float32Array[]; sr: number }[]
  start: number
  end: number
  tailSec: number
  /** solo = track id to render alone (through the buses and master), or null for everything */
  passes: { name: string; solo: string | null }[]
}
export type RenderMsg = { t: 'progress'; done: number } | { t: 'pass'; index: number; name: string; ch: Float32Array[] } | { t: 'done' } | { t: 'error'; message: string }

const post = (m: RenderMsg, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer)

function renderPass(job: RenderJob, solo: string | null, onProgress: (f: number) => void): Float32Array[] {
  const engine = new Engine(job.sr)
  let bpm = 120
  for (const m of job.setup) {
    if (m.t === 'song') {
      bpm = m.bpm
      engine.handle({ ...m, metro: false, loop: { ...m.loop, on: false } })
    } else if (m.t === 'track') engine.handle({ ...m, arm: false, monitor: false, solo: solo ? m.id === solo : m.solo })
    else engine.handle(m)
  }
  for (const a of job.audio) engine.handle({ t: 'audio', id: a.id, ch: a.ch, sr: a.sr })
  const body = Math.max(1, Math.round(((job.end - job.start) * 60 * job.sr) / bpm))
  const total = body + Math.round(job.tailSec * job.sr)
  const L = new Float32Array(total)
  const R = new Float32Array(total)
  const bl = new Float32Array(BLOCK)
  const br = new Float32Array(BLOCK)
  engine.handle({ t: 'play', beat: job.start })
  let stopped = false
  let quiet = 0
  let done = 0
  while (done < total) {
    let n = Math.min(BLOCK, total - done)
    if (!stopped && done + n > body) n = body - done
    if (n > 0) {
      engine.process(bl, br, null, null, n)
      L.set(bl.subarray(0, n), done)
      R.set(br.subarray(0, n), done)
      done += n
    }
    if (!stopped) {
      if (done >= body) {
        // the song is over: release every note and let the tails ring out
        engine.handle({ t: 'stop' })
        stopped = true
      }
    } else {
      // end the tail early once it has been silent for a third of a second
      let pk = 0
      for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(bl[i]), Math.abs(br[i]))
      quiet = pk < 3e-5 ? quiet + n : 0
      if (quiet > job.sr / 3) break
    }
    if (((done / BLOCK) | 0) % 512 === 0) onProgress(done / total)
  }
  return [L.subarray(0, done), R.subarray(0, done)]
}

self.onmessage = (e: MessageEvent<RenderJob>) => {
  const job = e.data
  try {
    job.passes.forEach((pass, index) => {
      const ch = renderPass(job, pass.solo, (f) => post({ t: 'progress', done: (index + f) / job.passes.length }))
      const copy = ch.map((c) => c.slice())
      post({ t: 'pass', index, name: pass.name, ch: copy }, copy.map((c) => c.buffer))
    })
    post({ t: 'done' })
  } catch (err) {
    post({ t: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
