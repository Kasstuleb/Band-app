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

/** Record a second of an interface or microphone that comes as two inputs; `right` is what the second one gives. */
function recordTwo(input: number, left: number, right: number, monitor = false) {
  const p = newProject()
  p.metro = false
  p.master.limiter = false
  const t = newTrack('audio', 'Voice')
  t.arm = true
  t.monitor = monitor
  t.input = input
  p.tracks = [t]
  const msgs: FromEngine[] = []
  const e = new Engine(SR, (m) => msgs.push(m))
  for (const m of projectMessages(p)) e.handle(m)
  e.handle({ t: 'play', beat: 0, rec: true, countIn: 0 })
  const oL = new Float32Array(BLOCK)
  const oR = new Float32Array(BLOCK)
  for (let i = 0; i < SR; i += BLOCK) e.process(oL, oR, new Float32Array(BLOCK).fill(left), new Float32Array(BLOCK).fill(right), BLOCK)
  e.handle({ t: 'stop' })
  return { rec: msgs.flatMap((m) => (m.t === 'recAudio' ? [m.ch.map((c) => peak(c.subarray(0, m.n)))] : []))[0], heard: [peak(oL), peak(oR)] }
}

describe('recording level', () => {
  it('Safari’s microphone, two inputs of which the second is perfectly silent: full level, and on both sides', () => {
    expect(recordTwo(0, 0.1, 0).rec[0]).toBeCloseTo(0.1, 5)
    expect(recordTwo(0, 0, 0.1).rec[0]).toBeCloseTo(0.1, 5)
    const st = recordTwo(3, 0.1, 0, true)
    expect(st.rec.map((x) => +x.toFixed(4))).toEqual([0.1, 0.1])
    expect(st.heard[1]).toBeCloseTo(st.heard[0], 5)
  })

  it('two real inputs: mixed to their average, or kept apart in stereo, also when one has only its noise', () => {
    expect(recordTwo(0, 0.1, 0.2).rec[0]).toBeCloseTo(0.15, 5)
    expect(recordTwo(3, 0.1, 0.00001).rec[1]).toBeLessThan(0.001)
    expect(recordTwo(2, 0.1, 0.2).rec[0]).toBeCloseTo(0.2, 5)
  })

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
