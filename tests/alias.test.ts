import { describe, expect, it } from 'vitest'
import { Oversampler4 } from '../src/engine/dsp/dsp'
import { getPlugin } from '../src/engine/registry'
import { aliasDb, SR } from './aliasutil'

describe('distortion without aliasing', () => {
  // a high note, not a divisor of the sample rate, so that folded-back overtones land between its harmonics
  const HIGH = 3951.07
  it('overdrive at full drive: what is not a harmonic is at least 60 dB down', () => {
    expect(aliasDb('overdrive', { drive: 1, tone: 1 }, HIGH)).toBeLessThan(-60)
  })
  it('fuzz at full gain, a near square wave: at least 50 dB down', () => {
    expect(aliasDb('fuzz', { drive: 1, bias: 0, tone: 1 }, HIGH)).toBeLessThan(-50)
    expect(aliasDb('fuzz', { drive: 1, bias: 0.5, tone: 1 }, HIGH)).toBeLessThan(-50)
  })
  it('amp at full gain on every model: at least 50 dB down', () => {
    const def = getPlugin('amp')!
    const model = def.params.find((p) => p.id === 'model')!
    for (let m = 0; m <= model.max; m++) expect(aliasDb('amp', { model: m, gain: 1, cab: 0 }, HIGH), model.opts![m]).toBeLessThan(-50)
  })
  it('the oversampler alone passes audio at the same level up to 16 kHz', () => {
    for (const hz of [100, 1000, 8000, 16000]) {
      const os = new Oversampler4()
      const buf = new Float32Array(128)
      const out = new Float32Array(4096)
      for (let at = 0; at < 4096; at += 128) {
        for (let j = 0; j < 128; j++) buf[j] = Math.sin((2 * Math.PI * hz * (at + j)) / SR)
        os.up(buf, 0, 128)
        os.down(buf, 0, 128)
        out.set(buf, at)
      }
      // level by RMS: at 16 kHz there are only three samples per cycle, so the peak misses the top of the wave
      let sq = 0
      for (let i = 2048; i < 4096; i++) sq += out[i] * out[i]
      const db = 10 * Math.log10(sq / 2048 / 0.5)
      expect(Math.abs(db), `${hz} Hz`).toBeLessThan(0.1)
    }
  })
})
