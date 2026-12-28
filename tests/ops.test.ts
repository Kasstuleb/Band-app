import { describe, expect, it } from 'vitest'
import { TEMPLATES, drawPattern, newPlugin, newTrack } from '../src/core/factory'
import { changeInstrument, compatible, dropLanes, duplicateClip, duplicateTrack, findClip, moveTrack, nudgeClip, pasteClip, quantizeNotes, rippleDelete, shiftClipTrack, splitAt, splitClip, trimClip } from '../src/core/ops'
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
    expect(viewerFileName('Song.musi')).toEqual({ name: 'Song.musi.zip', wrap: false })
    expect(viewerFileName('Old.band')).toEqual({ name: 'Old.band.zip', wrap: false })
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

describe('changing a track\'s instrument', () => {
  it('notes stay notes, effects and mix stay, and automation of the old instrument goes', () => {
    const t = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    t.clips = [midiClip(0, 4, [{ id: 'n1', start: 0, len: 1, pitch: 60, vel: 100 }], 'Riff')]
    t.fx = [newPlugin('tapedelay')]
    t.vol = 0.5
    const oldId = t.inst!.id
    t.auto = [
      { id: 'l1', target: 'mix:vol', on: true, points: [{ t: 0, v: 0.5 }] },
      { id: 'l2', target: `${oldId}:cutoff`, on: true, points: [{ t: 0, v: 0.2 }] },
      { id: 'l3', target: `${t.fx[0].id}:mix`, on: true, points: [{ t: 0, v: 0.9 }] },
    ]
    expect(changeInstrument(t, 'organ')).toBe(true)
    expect(t.inst!.type).toBe('organ')
    expect(t.inst!.id).not.toBe(oldId)
    expect(t.clips[0].kind === 'midi' && t.clips[0].notes.map((n) => n.pitch)).toEqual([60])
    expect(t.fx[0].type).toBe('tapedelay')
    expect(t.vol).toBe(0.5)
    expect(t.auto.map((l) => l.id)).toEqual(['l1', 'l3'])
    expect(t.patterns.length).toBe(0)
    // the same instrument again changes nothing
    const id = t.inst!.id
    expect(changeInstrument(t, 'organ')).toBe(false)
    expect(t.inst!.id).toBe(id)
  })

  it('a drum machine that becomes a synth keeps its beat as notes, in the same places, swing included', () => {
    const t = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
    t.swing = 0.5
    t.patterns[0].lanes[0][0] = 100 // kick on 1
    t.patterns[0].lanes[0][8] = 90 // kick on 3
    t.patterns[0].lanes[4][1] = 70 // a swung hat
    t.patterns[1].lanes[1][4] = 110 // pattern B: snare on 2
    t.clips = [patternClip(4, 8, [0, 1], 'Beat')]
    t.slots = [patternClip(0, 4, [1], 'Fill')]
    const id = t.clips[0].id
    expect(changeInstrument(t, 'fm')).toBe(true)
    const c = t.clips[0]
    expect([c.id, c.kind, c.start, c.len, c.name]).toEqual([id, 'midi', 4, 8, 'Beat'])
    expect(c.kind === 'midi' && c.notes.map((n) => [n.start, n.pitch, n.vel])).toEqual([
      [0, 36, 100],
      [0.25 + 0.5 * 0.125, 42, 70],
      [2, 36, 90],
      [5, 38, 110],
    ])
    expect(t.slots[0]!.kind === 'midi' && t.slots[0]!.notes.map((n) => [n.start, n.pitch])).toEqual([[1, 38]])
    expect(t.patterns).toEqual([])
    expect(compatible(patternClip(0, 4), t)).toBe(false)
  })

  it('a synth that becomes a drum machine gets patterns to fill and keeps its notes', () => {
    const t = instTrack('polysynth', 'Init Saw', 'Lead', 0)
    t.clips = [midiClip(0, 4, [{ id: 'n1', start: 0, len: 1, pitch: 36, vel: 100 }])]
    expect(changeInstrument(t, 'drums')).toBe(true)
    expect(t.patterns.length).toBe(4)
    expect(t.clips[0].kind).toBe('midi')
    // audio tracks and buses have no instrument to change
    expect(changeInstrument(newTrack('audio', 'Voice', 1), 'organ')).toBe(false)
  })
})

describe('cutting and moving regions', () => {
  const song = () => {
    const p = newProject()
    const a = instTrack('polysynth', undefined, 'A', 0)
    const b = instTrack('polysynth', undefined, 'B', 1)
    a.clips = [midiClip(0, 8, [note(0, 1, 60), note(5, 1, 62)]), midiClip(8, 4, [note(0, 1, 64)]), midiClip(16, 4, [])]
    b.clips = [midiClip(2, 8, [note(1, 1, 48)])]
    p.tracks = [a, b]
    return { p, a, b }
  }
  it('cuts everything the playhead crosses, on one track or on all', () => {
    const one = song()
    expect(splitAt(one.p, 4, [one.a.id])).toHaveLength(1)
    expect(one.a.clips).toHaveLength(4)
    expect(one.b.clips).toHaveLength(1)
    const all = song()
    expect(splitAt(all.p, 4)).toHaveLength(2)
    expect(all.b.clips.map((c) => [c.start, c.len]).sort((x, y) => x[0] - y[0])).toEqual([[2, 2], [4, 6]])
    expect(splitAt(all.p, 14)).toHaveLength(0)
  })
  it('trims a region to the playhead from either side', () => {
    const { p, a } = song()
    const id = a.clips[0].id
    const kept = trimClip(p, id, 4, 'start')!
    const c = findClip(p, kept)!.clip
    expect([c.start, c.len]).toEqual([4, 4])
    expect(c.kind === 'midi' && c.notes.map((n) => n.start)).toEqual([1])
    expect(trimClip(p, kept, 6, 'end')).toBe(kept)
    expect(findClip(p, kept)!.clip.len).toBe(2)
    expect(trimClip(p, kept, 20, 'end')).toBeNull()
    expect(a.clips).toHaveLength(3)
  })
  it('deletes a region and closes the gap on its track only', () => {
    const { p, a, b } = song()
    expect(rippleDelete(p, a.clips[1].id)).toBe(true)
    expect(a.clips.map((c) => c.start)).toEqual([0, 12])
    expect(b.clips[0].start).toBe(2)
  })
  it('nudges a region along its track and to the next track that can hold it', () => {
    const { p, a, b } = song()
    const id = a.clips[0].id
    nudgeClip(p, id, 0.5)
    expect(findClip(p, id)!.clip.start).toBe(0.5)
    nudgeClip(p, id, -3)
    expect(findClip(p, id)!.clip.start).toBe(0)
    expect(shiftClipTrack(p, id, 1)).toBe(b.id)
    expect(findClip(p, id)!.track.id).toBe(b.id)
    expect(shiftClipTrack(p, id, 1)).toBeNull()
  })
})

describe('automation of an effect', () => {
  it('goes with the effect when it is taken off the track, and only that', () => {
    const t = instTrack('polysynth', undefined, 'Keys', 0)
    const [a, b] = [newPlugin('tapedelay'), newPlugin('fuzz')]
    t.fx = [a, b]
    const lane = (target: string) => ({ id: target, target, on: true, points: [{ t: 0, v: 0.5 }] })
    t.auto = [lane('mix:vol'), lane(`${t.inst!.id}:cutoff`), lane(`${a.id}:mix`), lane(`${b.id}:mix`)]
    dropLanes(t)
    expect(t.auto.length).toBe(4)
    t.fx = [b]
    dropLanes(t)
    expect(t.auto.map((l) => l.target)).toEqual(['mix:vol', `${t.inst!.id}:cutoff`, `${b.id}:mix`])
  })
})
