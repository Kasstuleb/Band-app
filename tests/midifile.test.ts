import { describe, expect, it } from 'vitest'
import { drawPattern, instTrack, midiClip, newProject, note, patternClip } from '../src/core/factory'
import { exportMidi, midiToTracks, parseMidi, trackNotes } from '../src/core/midifile'

function song() {
  const p = newProject('Round trip')
  p.bpm = 97
  p.sigNum = 3
  p.sigDen = 4
  const keys = instTrack('polysynth', undefined, 'Keys', 0)
  keys.clips = [midiClip(4, 8, [note(0, 1, 60, 100), note(1.5, 0.5, 64, 80), note(2, 2, 67, 127)])]
  const bass = instTrack('polysynth', undefined, 'Bass', 1)
  const looped = midiClip(0, 8, [note(0, 0.5, 36, 90), note(1, 0.5, 43, 70)])
  looped.loop = 2
  bass.clips = [looped]
  const drums = instTrack('drums', undefined, 'Drums', 2)
  drums.patterns = [drawPattern('A', { kick: 'x...x...x...x...', snare: '....x.......x...' })]
  drums.clips = [patternClip(0, 8, [0])]
  p.tracks = [keys, bass, drums]
  return p
}

describe('MIDI files', () => {
  it('flattens loops and drum patterns into plain notes', () => {
    const p = song()
    expect(trackNotes(p.tracks[0]).map((n) => [n.start, n.len, n.pitch])).toEqual([[4, 1, 60], [5.5, 0.5, 64], [6, 2, 67]])
    // a 2-beat loop over an 8-beat region plays four times
    expect(trackNotes(p.tracks[1]).map((n) => n.start)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    // 16 steps = 4 beats, so the pattern plays twice in 8 beats: 8 kicks and 4 snares
    const dn = trackNotes(p.tracks[2])
    expect(dn.filter((n) => n.pitch === 36).length).toBe(8)
    expect(dn.filter((n) => n.pitch === 38).map((n) => n.start)).toEqual([1, 3, 5, 7])
  })

  it('writes a file that reads back with the same tempo, meter, names and notes', () => {
    const p = song()
    const bytes = exportMidi(p)
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('MThd')
    const back = parseMidi(bytes)
    expect(back.bpm).toBeCloseTo(97, 1)
    expect([back.sigNum, back.sigDen]).toEqual([3, 4])
    expect(back.name).toBe('Round trip')
    expect(back.tracks.map((t) => t.name)).toEqual(['Keys', 'Bass', 'Drums'])
    expect(back.tracks.map((t) => t.drums)).toEqual([false, false, true])
    for (let i = 0; i < 3; i++) {
      const want = trackNotes(p.tracks[i])
      const got = back.tracks[i].notes
      expect(got.length).toBe(want.length)
      const key = (n: { start: number; pitch: number }) => n.start * 1000 + n.pitch
      const a = [...want].sort((x, y) => key(x) - key(y))
      const b = [...got].sort((x, y) => key(x) - key(y))
      a.forEach((n, k) => {
        expect(b[k].pitch).toBe(n.pitch)
        expect(b[k].vel).toBe(n.vel)
        expect(b[k].start).toBeCloseTo(n.start, 2)
        expect(b[k].len).toBeCloseTo(n.len, 2)
      })
    }
  })

  it('turns an imported file into tracks with regions', () => {
    const tracks = midiToTracks(parseMidi(exportMidi(song())))
    expect(tracks.length).toBe(3)
    expect(tracks[2].inst?.type).toBe('drums')
    const c = tracks[0].clips[0]
    expect(c.kind).toBe('midi')
    if (c.kind === 'midi') {
      expect(c.start).toBe(0)
      expect(c.notes.length).toBe(3)
      expect(c.len).toBe(9) // whole bars of 3/4 covering the last note, which ends at beat 8
    }
  })

  it('reads running status, note-on with velocity 0 as note-off, and type 0 files', () => {
    // one track, channel 1 and channel 10 mixed, running status throughout
    const trk = [
      0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // 120 bpm
      0x00, 0xc0, 0x21, // program 33 (a bass)
      0x00, 0x90, 60, 100,
      0x00, 0x99, 36, 110,
      0x83, 0x60, 0x90, 60, 0, // 480 ticks later: note off by velocity 0
      0x00, 64, 90, // running status note on
      0x83, 0x60, 64, 0,
      0x00, 0x89, 36, 0,
      0x00, 0xff, 0x2f, 0x00,
    ]
    const file = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, ...trk])
    const s = parseMidi(file)
    expect(s.bpm).toBe(120)
    expect(s.tracks.length).toBe(2)
    const mel = s.tracks.find((t) => !t.drums)!
    expect(mel.program).toBe(0x21)
    expect(mel.notes.map((n) => [n.start, n.len, n.pitch, n.vel])).toEqual([[0, 1, 60, 100], [1, 1, 64, 90]])
    expect(s.tracks.find((t) => t.drums)!.notes).toEqual([{ start: 0, len: 2, pitch: 36, vel: 110 }])
    expect(midiToTracks(s).map((t) => t.inst?.type).sort()).toEqual(['drums', 'polysynth'])
  })

  it('rejects files that are not MIDI', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow()
    expect(() => parseMidi(new TextEncoder().encode('RIFF....WAVEfmt '))).toThrow()
  })
})
