/** Whatever is played on an instrument, in any of its sounds: once every key is let go it falls silent. */
import { describe, expect, it } from 'vitest'
import { getPlugin, instruments } from '../src/engine/registry'

const SR = 24000
const N = 128

/** The loudest sample of the next stretch. */
function peak(dsp: ReturnType<NonNullable<ReturnType<typeof getPlugin>>['create']>, seconds: number) {
  const L = new Float32Array(N)
  const R = new Float32Array(N)
  let pk = 0
  for (let i = 0; i < (seconds * SR) / N; i++) {
    L.fill(0)
    R.fill(0)
    dsp.process(L, R, 0, N)
    for (let j = 0; j < N; j++) pk = Math.max(pk, Math.abs(L[j]), Math.abs(R[j]))
  }
  return pk
}
describe('letting go', () => {
  for (const def of instruments()) {
    it(def.name + ' falls silent in every one of its sounds', () => {
      const bad: string[] = []
      for (const pr of def.presets) {
        const dsp = def.create(SR)
        for (const d of def.params) dsp.set(d.id, pr.params[d.id] ?? d.def)
        dsp.tempo?.(120)
        // two hands: overlapping keys, the same key struck twice, and let go in another order
        for (const n of [48, 60, 60, 64, 55]) {
          dsp.noteOn?.(n, 100)
          peak(dsp, 0.03)
        }
        for (const n of [60, 48, 55, 64]) dsp.noteOff?.(n)
        let quiet = false
        for (let s = 0; s < 30 && !quiet; s += 2) quiet = peak(dsp, 2) < 1e-3
        if (!quiet) bad.push(pr.name)
      }
      expect(bad).toEqual([])
    })
  }
})
