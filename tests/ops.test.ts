import { describe, expect, it } from 'vitest'
import { TEMPLATES, drawPattern, newPlugin, newTrack } from '../src/core/factory'
import { duplicateClip, duplicateTrack, findClip, moveTrack, pasteClip, quantizeNotes, splitClip } from '../src/core/ops'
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

describe('tracks: duplicate, move; regions: paste', () => {
  const song = () => {
    const p = newProject()
    const a = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    a.clips = [midiClip(0, 4, [{ id: 'n1', start: 0, len: 1, pitch: 60, vel: 100 }], 'Riff')]
    a.fx = [newPlugin('tapedelay')]
    a.auto = [
      { id: 'l1', target: 'mix:vol', on: true, points: [{ t: 0, v: 0.5 }] },
      { id: 'l2', target: `${a.inst!.id}:cutoff`, on: true, points: [{ t: 0, v: 0.2 }] },
      { id: 'l3', target: `${a.fx[0].id}:mix`, on: true, points: [{ t: 0, v: 0.9 }] },
    ]
    a.arm = true
    a.solo = true
    const b = instTrack('drums', 'Club Punch Kit', 'Drums', 1)
    const bus = newTrack('bus', 'Reverb', 2)
    p.tracks = [a, b, bus]
    return { p, a, b, bus }
  }

  it('a duplicated track is a full copy under new ids, with its automation pointing at its own plugins', () => {
    const { p, a } = song()
    const id = duplicateTrack(p, a.id)!
    expect(p.tracks.map((t) => t.name)).toEqual(['Lead', 'Lead copy', 'Drums', 'Reverb'])
    const c = p.tracks[1]
    expect(c.id).toBe(id)
    expect(c.id).not.toBe(a.id)
    expect(c.inst!.id).not.toBe(a.inst!.id)
    expect(c.inst!.params).toEqual(a.inst!.params)
    expect(c.fx[0].id).not.toBe(a.fx[0].id)
    expect(c.clips[0].id).not.toBe(a.clips[0].id)
    expect(c.clips[0].kind === 'midi' && c.clips[0].notes[0].id).not.toBe('n1')
    expect(c.auto.map((l) => l.target)).toEqual(['mix:vol', `${c.inst!.id}:cutoff`, `${c.fx[0].id}:mix`])
    expect(new Set([...c.auto, ...a.auto].map((l) => l.id)).size).toBe(6)
    // the copy does not come up armed or soloed
    expect([c.arm, c.solo]).toEqual([false, false])
    // a copy of a copy is not "copy copy"
    duplicateTrack(p, id)
    expect(p.tracks[2].name).toBe('Lead copy')
  })

  it('tracks move up and down, but not past the ends and not across the line between tracks and buses', () => {
    const { p, a, b, bus } = song()
    expect(moveTrack(p, a.id, -1)).toBe(false)
    expect(moveTrack(p, a.id, 1)).toBe(true)
    expect(p.tracks.map((t) => t.id)).toEqual([b.id, a.id, bus.id])
    expect(moveTrack(p, a.id, 1)).toBe(false)
    expect(moveTrack(p, bus.id, -1)).toBe(false)
    expect(p.tracks.map((t) => t.id)).toEqual([b.id, a.id, bus.id])
  })

  it('a region pastes onto a track that can hold it, as a copy at the given beat', () => {
    const { p, a, b } = song()
    const src = a.clips[0]
    const id = pasteClip(p, src, a.id, 8)!
    const c = a.clips.find((x) => x.id === id)!
    expect([c.start, c.name, c.id !== src.id]).toEqual([8, 'Riff', true])
    expect(pasteClip(p, src, b.id, 8)).not.toBeNull() // notes can go on a drum machine
    expect(pasteClip(p, patternClip(0, 4, [0]), a.id, 8)).toBeNull() // a drum pattern cannot go on a synth
    expect(pasteClip(p, src, 'nope', 8)).toBeNull()
    expect(pasteClip(p, src, a.id, -3)).not.toBeNull()
    expect(Math.min(...a.clips.map((x) => x.start))).toBe(0)
  })
})
