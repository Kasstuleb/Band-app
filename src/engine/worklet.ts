/// <reference lib="webworker" />
/** AudioWorklet wrapper: the whole engine runs inside this one processor. */
import { BLOCK, Engine, type ToEngine } from './engine'

declare const sampleRate: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor()
}

class BandProcessor extends AudioWorkletProcessor {
  private engine: Engine
  constructor() {
    super()
    this.engine = new Engine(sampleRate, (m, transfer) => this.port.postMessage(m, transfer ?? []))
    this.port.onmessage = (e: MessageEvent) => this.engine.handle(e.data as ToEngine)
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
    if (n <= BLOCK) {
      this.engine.process(oL, oR, iL, iR, n)
    } else {
      for (let o = 0; o < n; o += BLOCK) {
        const m = Math.min(BLOCK, n - o)
        this.engine.process(oL.subarray(o, o + m), oR.subarray(o, o + m), iL ? iL.subarray(o, o + m) : null, iR ? iR.subarray(o, o + m) : null, m)
      }
    }
    return true
  }
}

registerProcessor('band-engine', BandProcessor)
