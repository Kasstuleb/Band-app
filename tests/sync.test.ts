import { produce } from 'immer'
import { describe, expect, it } from 'vitest'
import { instTrack, midiClip, newProject, note } from '../src/core/factory'
import { apply, diff, fingerprint, shared, type Op } from '../src/core/sync'
import type { MidiClip, Project } from '../src/core/types'

function song(): Project {
  const p = newProject('Jam')
  const keys = instTrack('keys', 'Concert Grand', 'Piano', 0)
  keys.clips = [midiClip(0, 4, [note(0, 1, 60), note(1, 1, 64)], 'Tune')]
  const drums = instTrack('drums', 'Deep Analog Kit', 'Drums', 1)
  p.tracks = [keys, drums]
  return p
}
const edit = (p: Project, fn: (d: Project) => void) => produce(p, fn)
/** Send the change from `a` to `b` over the wire (as JSON) and carry it out on `on`. */
const send = (a: Project, b: Project, on: Project) => {
  const ops = JSON.parse(JSON.stringify(diff(a, b))) as Op[]
  return produce(on, (d) => void apply(d, ops))
}

describe('one song on two devices', () => {
  it('nothing changed, nothing sent', () => {
    const p = song()
    expect(diff(p, p)).toEqual([])
    expect(diff(p, JSON.parse(JSON.stringify(p)))).toEqual([])
  })

  it('a small change is a small message', () => {
    const a = song()
    const b = edit(a, (d) => void ((d.tracks[0].clips[0] as MidiClip).notes[1].pitch = 67))
    const ops = diff(a, b)
    expect(ops.length).toBe(1)
    expect(JSON.stringify(ops).length).toBeLessThan(160)
    expect(send(a, b, a)).toEqual(b)
  })

  it('every kind of edit arrives: tempo, a new note, a moved region, a deleted track, a new track, a drum step, a reorder', () => {
    let a = song()
    let other = a
    const step = (fn: (d: Project) => void) => {
      const b = edit(a, fn)
      other = send(a, b, other)
      a = b
      expect(fingerprint(other)).toBe(fingerprint(a))
    }
    step((d) => void (d.bpm = 97))
    step((d) => void (d.tracks[0].clips[0] as MidiClip).notes.push(note(2, 1, 72)))
    step((d) => void (d.tracks[0].clips[0].start = 8))
    step((d) => void (d.tracks[1].patterns[0].lanes[0][4] = 100))
    step((d) => void d.tracks.push(instTrack('polysynth', undefined, 'Lead', 2)))
    step((d) => void d.tracks.reverse())
    step((d) => void d.tracks.splice(1, 1))
    step((d) => void (d.tracks[0].fx = [{ id: 'fx1', type: 'plate', params: { mix: 0.3 }, bypass: false, preset: '', adv: false }]))
    step((d) => void (d.tracks[0].fx[0].params.mix = 0.5))
    step((d) => void (d.loop = { on: true, start: 4, end: 12 }))
    step((d) => void (d.tracks[0].clips = []))
    expect(other.tracks.map((t) => t.name)).toEqual(a.tracks.map((t) => t.name))
  })

  it('two people editing different things at the same moment both keep their work', () => {
    const base = song()
    // one moves a note, the other adds a note to the same region and changes the tempo
    const mine = edit(base, (d) => void ((d.tracks[0].clips[0] as MidiClip).notes[0].start = 0.5))
    const theirs = edit(base, (d) => {
      ;(d.tracks[0].clips[0] as MidiClip).notes.push(note(3, 1, 55))
      d.bpm = 140
    })
    const a = send(base, theirs, mine)
    const b = send(base, mine, theirs)
    expect(fingerprint(a)).toBe(fingerprint(b))
    const notes = (a.tracks[0].clips[0] as MidiClip).notes
    expect(notes.length).toBe(3)
    expect(notes[0].start).toBe(0.5)
    expect(a.bpm).toBe(140)
  })

  it('a change to something the other person has just deleted is dropped, not an error', () => {
    const base = song()
    const mine = edit(base, (d) => void d.tracks.splice(0, 1))
    const theirs = edit(base, (d) => void ((d.tracks[0].clips[0] as MidiClip).notes[0].pitch = 61))
    const a = send(base, theirs, mine)
    expect(a.tracks.length).toBe(1)
    expect(a.tracks[0].name).toBe('Drums')
  })

  it('the same new thing arriving twice stays one thing', () => {
    const base = song()
    const b = edit(base, (d) => void d.tracks.push(instTrack('polysynth', undefined, 'Lead', 2)))
    const once = send(base, b, base)
    const twice = send(base, b, once)
    expect(twice.tracks.length).toBe(3)
  })

  it('who is armed to record, and what is plugged in, stays on each device', () => {
    const a = song()
    const b = edit(a, (d) => {
      d.tracks[0].arm = true
      d.tracks[0].monitor = true
    })
    expect(diff(a, b)).toEqual([])
    expect(fingerprint(a)).toBe(fingerprint(b))
    expect(shared(b).tracks[0].arm).toBe(false)
    // a mute, though, is part of the mix and is shared
    expect(diff(a, edit(a, (d) => void (d.tracks[0].mute = true))).length).toBe(1)
  })

  it('the mark of a song does not depend on the order things were said in', () => {
    const a = song()
    const shuffled = JSON.parse(JSON.stringify(a)) as Project
    const t = shuffled.tracks[0] as unknown as Record<string, unknown>
    const again: Record<string, unknown> = {}
    for (const k of Object.keys(t).reverse()) again[k] = t[k]
    shuffled.tracks[0] = again as unknown as Project['tracks'][0]
    expect(fingerprint(shuffled)).toBe(fingerprint(a))
    expect(fingerprint(edit(a, (d) => void (d.bpm = 121)))).not.toBe(fingerprint(a))
  })
})
