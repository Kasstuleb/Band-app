import { describe, expect, it } from 'vitest'
import { newProject, newTrack } from '../src/core/factory'
import { isOnboardMic, isTabletMic, takeGain } from '../src/core/level'
import { BLOCK, Engine, projectMessages, type FromEngine } from '../src/engine/engine'

const SR = 48000
const tone = (amp: number, secs = 2) => Float32Array.from({ length: SR * secs }, (_, i) => amp * Math.sin(i * 0.05))
const peak = (d: Float32Array) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

/** Record one second of a microphone that has a single channel and return what was captured. */
function recordMono(input: number): number {
  const p = newProject()
  p.metro = false
  const t = newTrack('audio', 'Voice')
  t.arm = true
  t.input = input
  p.tracks = [t]
  const msgs: FromEngine[] = []
  const e = new Engine(SR, (m) => msgs.push(m))
  for (const m of projectMessages(p)) e.handle(m)
  e.handle({ t: 'play', beat: 0, rec: true, countIn: 0 })
  const mic = new Float32Array(BLOCK).fill(0.1)
  for (let i = 0; i < SR; i += BLOCK) e.process(new Float32Array(BLOCK), new Float32Array(BLOCK), mic, null, BLOCK)
  e.handle({ t: 'stop' })
  return Math.max(...msgs.flatMap((m) => (m.t === 'recAudio' ? m.ch.map((c) => peak(c.subarray(0, m.n))) : [])))
}

describe('recording level', () => {
  it('a microphone with one channel is recorded at full level, whichever input is picked', () => {
    for (const input of [0, 1, 2, 3]) expect(recordMono(input)).toBeCloseTo(0.1, 5)
  })

  it('a quiet take is raised to 6 dB below full level, and no more than 18 dB', () => {
    const d = tone(0.1)
    expect(peak(d) * takeGain(d, SR, 0)).toBeCloseTo(0.5, 2)
    expect(takeGain(tone(0.01), SR, 0)).toBe(8)
  })

  it('a loud take, and one with nothing on it, are left alone', () => {
    expect(takeGain(tone(0.5), SR, 0)).toBe(1)
    expect(takeGain(tone(0.95), SR, 0)).toBe(1)
    expect(takeGain(tone(0.001), SR, 0)).toBe(1)
    expect(takeGain(new Float32Array(10), SR, 0)).toBe(1)
  })

  it('the tap on the screen at either end does not count', () => {
    const d = tone(0.1)
    d[SR * 0.1] = 0.9
    d[d.length - 100] = 0.9
    expect(takeGain(d, SR, 0)).toBeCloseTo(5, 1)
  })

  it('a later, softer take is not raised above the one before it', () => {
    expect(takeGain(tone(0.05), SR, 0, 3)).toBe(3)
    expect(takeGain(tone(0.25), SR, 0, 3)).toBeCloseTo(2, 1)
  })

  it('knows the built-in microphone from an interface', () => {
    expect(isOnboardMic('iPad Microphone') && isTabletMic('iPad Microphone')).toBe(true)
    expect(isOnboardMic('MacBook Pro Microphone (Built-in)')).toBe(true)
    expect(isTabletMic('MacBook Pro Microphone (Built-in)')).toBe(false)
    for (const l of ['Scarlett 2i2 USB', 'AirPods', '']) expect(isOnboardMic(l)).toBe(false)
  })
})
