import { describe, expect, it } from 'vitest'
import { TEMPLATES, drawPattern } from '../src/core/factory'
import { duplicateClip, findClip, quantizeNotes, splitClip } from '../src/core/ops'
import { barBeats, faderToGain, formatPos, gainToFader, stepBeat } from '../src/core/time'
import { encodeWav } from '../src/core/wav'
import { instTrack, midiClip, newProject, note, patternClip } from './helpers'

describe('time helpers', () => {
  it('formats positions as bar.beat.sixteenth', () => {
    expect(formatPos(0, { sigNum: 4, sigDen: 4 })).toBe('1.1.1')
    expect(formatPos(4, { sigNum: 4, sigDen: 4 })).toBe('2.1.1')
    expect(formatPos(5.75, { sigNum: 4, sigDen: 4 })).toBe('2.2.4')
    expect(formatPos(3, { sigNum: 3, sigDen: 4 })).toBe('2.1.1')
    expect(formatPos(3, { sigNum: 6, sigDen: 8 })).toBe('2.1.1')
    expect(barBeats({ sigNum: 6, sigDen: 8 })).toBe(3)
  })
  it('fader and gain are inverses, with unity at 0.75', () => {
    expect(faderToGain(0.75)).toBeCloseTo(1, 6)
    expect(faderToGain(0)).toBe(0)
    for (const p of [0.1, 0.3, 0.5, 0.75, 0.9, 1]) expect(gainToFader(faderToGain(p))).toBeCloseTo(p, 5)
  })
  it('swing only moves the off-beat sixteenths', () => {
    expect(stepBeat(0, 1)).toBe(0)
    expect(stepBeat(2, 1)).toBe(0.5)
    expect(stepBeat(1, 0)).toBe(0.25)
    expect(stepBeat(1, 1)).toBe(0.375)
  })
})

describe('region edits', () => {
  it('splits a MIDI region and keeps every note', () => {
    const p = newProject()
    const t = instTrack('polysynth', undefined, 'T', 0)
    const c = midiClip(4, 8, [note(0, 1, 60), note(3.5, 2, 62), note(4, 1, 64), note(7, 1, 65)])
    t.clips = [c]
    p.tracks = [t]
    const rid = splitClip(p, c.id, 8)!
    const left = findClip(p, c.id)!.clip
    const right = findClip(p, rid)!.clip
    if (left.kind !== 'midi' || right.kind !== 'midi') throw new Error('kind')
    expect([left.start, left.len, right.start, right.len]).toEqual([4, 4, 8, 4])
    expect(left.notes.map((n) => [n.start, n.len, n.pitch])).toEqual([
      [0, 1, 60],
      [3.5, 0.5, 62],
    ])
    expect(right.notes.map((n) => [n.start, n.pitch])).toEqual([
      [0, 64],
      [3, 65],
    ])
  })
  it('splitting a beat region keeps the pattern order going', () => {
    const p = newProject()
    const t = instTrack('drums', undefined, 'D', 0)
    t.patterns = [drawPattern('A', { kick: 'x' }), drawPattern('B', { snare: 'x' }), drawPattern('C', { clap: 'x' })]
    const c = patternClip(0, 24, [0, 1, 2])
    t.clips = [c]
    p.tracks = [t]
    const rid = splitClip(p, c.id, 4)!
    const right = findClip(p, rid)!.clip
    if (right.kind !== 'pattern') throw new Error('kind')
    expect(right.chain).toEqual([1, 2, 0])
  })
  it('duplicate places the copy straight after the original', () => {
    const p = newProject()
    const t = instTrack('polysynth', undefined, 'T', 0)
    const c = midiClip(2, 4, [note(0, 1, 60)])
    t.clips = [c]
    p.tracks = [t]
    const id = duplicateClip(p, c.id)!
    const copy = findClip(p, id)!.clip
    expect(copy.start).toBe(6)
    expect(copy.id).not.toBe(c.id)
    if (copy.kind === 'midi' && c.kind === 'midi') expect(copy.notes[0].id).not.toBe(c.notes[0].id)
  })
  it('quantize moves note starts to the grid', () => {
    const notes = [note(0.07, 1, 60), note(0.49, 1, 62), note(1.13, 1, 64)]
    quantizeNotes(notes, 0.25, null)
    expect(notes.map((n) => n.start)).toEqual([0, 0.5, 1.25])
    const some = [note(0.07, 1, 60), note(0.49, 1, 62)]
    quantizeNotes(some, 0.25, new Set([some[1].id]))
    expect(some.map((n) => n.start)).toEqual([0.07, 0.5])
  })
})

describe('templates and files', () => {
  it('every template builds a valid project', () => {
    for (const t of TEMPLATES) {
      const p = t.build()
      expect(p.tracks.length).toBeGreaterThan(0)
      for (const tr of p.tracks) {
        expect(tr.id).toBeTruthy()
        if (tr.kind === 'inst') expect(tr.inst).toBeTruthy()
        for (const c of tr.clips) if (c.kind === 'pattern') for (const ci of c.chain) expect(tr.patterns[ci]).toBeTruthy()
      }
      expect(JSON.parse(JSON.stringify(p))).toEqual(p)
    }
  })
  it('writes a well-formed WAV header', () => {
    const buf = encodeWav([new Float32Array([0, 0.5, -0.5, 1]), new Float32Array([0, 0, 0, -1])], 44100, 16)
    const v = new DataView(buf)
    const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
    expect(v.getUint16(22, true)).toBe(2)
    expect(v.getUint32(24, true)).toBe(44100)
    expect(v.getUint32(40, true)).toBe(16)
    expect(v.getInt16(44 + 4, true)).toBe(Math.round(0.5 * 32767))
    expect(v.getInt16(44 + 14, true)).toBe(-32767)
  })
})

import { viewerFileName } from '../src/state/files'

describe('saving files inside the Claude viewer', () => {
  it('keeps the types the viewer accepts and wraps the rest in a zip', () => {
    expect(viewerFileName('Lead.bandpreset.json')).toEqual({ name: 'Lead.bandpreset.json', wrap: false })
    expect(viewerFileName('Song stems.zip')).toEqual({ name: 'Song stems.zip', wrap: false })
    expect(viewerFileName('Song.wav')).toEqual({ name: 'Song.wav.zip', wrap: true })
    expect(viewerFileName('Song.mid')).toEqual({ name: 'Song.mid.zip', wrap: true })
    // a song file is already a zip: it only gets the extension, so it opens again as it is
    expect(viewerFileName('Song.band')).toEqual({ name: 'Song.band.zip', wrap: false })
  })
})
