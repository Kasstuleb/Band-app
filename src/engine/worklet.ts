/// <reference lib="webworker" />
/** AudioWorklet wrapper: the whole engine runs inside this one processor. */
import { BLOCK, Engine, type ToEngine } from './engine'

declare const sampleRate: number
declare const currentFrame: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor()
}

class BandProcessor extends AudioWorkletProcessor {
  private engine: Engine
  /** load meter: milliseconds spent rendering, and frames rendered, since the last report */
  private busy = 0
  private frames = 0
  constructor() {
    super()
    this.engine = new Engine(sampleRate, (m, transfer) => this.port.postMessage(m, transfer ?? []))
    this.port.onmessage = (e: MessageEvent) => {
      const m = e.data as ToEngine
      // the host names a moment on the audio clock in seconds; the engine counts frames of the same clock
      if (m.t === 'noteAt' && m.time !== undefined) m.frame = Math.round(m.time * sampleRate)
      this.engine.handle(m)
    }
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]
    if (!out || !out[0]) return true
    const oL = out[0]
    const oR = out[1] ?? out[0]
    const inp = inputs[0]
    const iL = inp && inp[0] ? inp[0] : null
    const iR = inp && inp[1] ? inp[1] : null
    const n = oL.length
    const t0 = Date.now()
    this.engine.clock = currentFrame
    if (n <= BLOCK) {
      this.engine.process(oL, oR, iL, iR, n)
    } else {
      for (let o = 0; o < n; o += BLOCK) {
        const m = Math.min(BLOCK, n - o)
        this.engine.process(oL.subarray(o, o + m), oR.subarray(o, o + m), iL ? iL.subarray(o, o + m) : null, iR ? iR.subarray(o, o + m) : null, m)
      }
    }
    // The worklet clock only has millisecond steps, far coarser than one block,
    // but summed over a second of blocks it gives a fair figure.
    this.busy += Date.now() - t0
    this.frames += n
    if (this.frames >= sampleRate) {
      this.port.postMessage({ t: 'load', v: this.busy / ((this.frames / sampleRate) * 1000) })
      this.busy = 0
      this.frames = 0
    }
    return true
  }
}

registerProcessor('band-engine', BandProcessor)
