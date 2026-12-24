import { describe, expect, it } from 'vitest'
import { drawPattern } from '../src/core/factory'
import { instTrack, makeEngine, midiClip, newProject, note, patternClip, render } from './helpers'

describe('performance', () => {
  it('renders 16 busy tracks several times faster than real time', () => {
    const p = newProject()
    p.bpm = 120
    const presets = ['Warm Analog Pad', 'Synthwave Bass', 'Classic Saw Lead', 'Analog Strings', 'Pluck Keys', 'Dream Chorus Pad', 'Round Analog Bass', 'Bell Keys']
    for (let i = 0; i < 14; i++) {
      const t = instTrack('polysynth', presets[i % presets.length], 'Synth ' + i, i)
      const notes = []
      // four-note chords, re-struck every beat: 4 to 8 voices sounding per track
      for (let b = 0; b < 16; b++) for (const k of [0, 4, 7, 11]) notes.push(note(b, 0.9, 48 + (i % 5) * 2 + k, 90))
      t.clips = [midiClip(0, 16, notes)]
      p.tracks.push(t)
    }
    for (let i = 0; i < 2; i++) {
      const d = instTrack('drums', 'Club Punch Kit', 'Drums ' + i, 14 + i)
      d.patterns = [drawPattern('A', { kick: 'x...x...x...x...', snare: '....x.......x...', chat: 'xxxxxxxxxxxxxxxx', ohat: '..x...x...x...x.' })]
      d.clips = [patternClip(0, 16, [0])]
      p.tracks.push(d)
    }
    expect(p.tracks.length).toBe(16)
    const sr = 48000
    const { engine } = makeEngine(p, sr)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, sr) // warm up the JIT
    const seconds = 6
    const t0 = performance.now()
    const { L } = render(engine, sr * seconds)
    const ms = performance.now() - t0
    const factor = (seconds * 1000) / ms
    console.log(`16 tracks: ${seconds}s of audio in ${ms.toFixed(0)} ms = ${factor.toFixed(1)}x real time`)
    let peak = 0
    for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]))
    expect(peak).toBeGreaterThan(0.1)
    expect(peak).toBeLessThanOrEqual(0.98)
    // Leave headroom: the audio thread shares a core with other work.
    expect(factor).toBeGreaterThan(2)
  })
})
