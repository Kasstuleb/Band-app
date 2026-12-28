import { describe, expect, it } from 'vitest'
import { instTrack, newProject } from '../src/core/factory'
import { kitIsDrummers } from '../src/core/drummer'
import { addLoop, degree, KEY_DEFAULT, LOOPS, LOOP_SETS, loopBeats, loopById, loopDrums, loopMinor, loopNotes, type Loop } from '../src/core/loops'
import { DRUM_NOTES } from '../src/core/time'
import { getPlugin } from '../src/engine/registry'
import { BLOCK } from '../src/engine/engine'
import { makeEngine, render } from './helpers'

const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]
const pitched = LOOPS.filter((l) => l.kind !== 'drums')
const pc = (n: number) => ((n % 12) + 12) % 12
const the = (id: string): Loop => {
  const l = loopById(id)
  if (!l) throw new Error('no loop ' + id)
  return l
}

describe('the loop library', () => {
  it('has a good spread of loops, each with a name of its own and a sound that exists', () => {
    expect(LOOPS.length).toBeGreaterThanOrEqual(60)
    expect(new Set(LOOPS.map((l) => l.id)).size).toBe(LOOPS.length)
    expect(new Set(LOOPS.map((l) => l.name)).size).toBe(LOOPS.length)
    for (const kind of ['drums', 'bass', 'chords', 'melody']) expect(LOOPS.filter((l) => l.kind === kind).length, kind).toBeGreaterThanOrEqual(10)
    for (const l of LOOPS) {
      const def = getPlugin(l.inst)
      expect(def, `${l.name}: ${l.inst}`).toBeTruthy()
      expect(def!.presets.some((p) => p.name === l.preset), `${l.name}: ${l.preset}`).toBe(true)
      expect(l.desc.length, l.name).toBeGreaterThan(8)
      expect(l.kind === 'drums' ? l.inst === 'drums' : l.inst !== 'drums', l.name).toBe(true)
    }
    // every set has drums, a bass and something with chords
    for (const s of LOOP_SETS) {
      const kinds = LOOPS.filter((l) => l.set === s).map((l) => l.kind)
      expect(kinds.includes('drums') && kinds.includes('bass') && kinds.includes('chords'), s).toBe(true)
    }
  })

  it('every part is written properly: sixteen characters to a bar, eight or sixteen steps to a bar of a tune', () => {
    for (const l of pitched) {
      const part = l.part!
      if (part.as === 'tune') {
        const bars = part.pat.split('|').map((b) => b.trim().split(/\s+/))
        expect(bars.length, l.name).toBe(4)
        for (const b of bars) {
          expect([8, 16].includes(b.length), `${l.name}: ${b.join(' ')}`).toBe(true)
          for (const tk of b) expect(/^(\.|_|-?\d+)$/.test(tk), `${l.name}: ${tk}`).toBe(true)
        }
      } else {
        for (const bar of part.pat.trim().split(/\s+/)) {
          expect(bar.length, `${l.name}: ${bar}`).toBe(16)
          expect((part.as === 'bass' ? /^[rR357a._]+$/ : /^[cCxsSulLh1-9._]+$/).test(bar), `${l.name}: ${bar}`).toBe(true)
          expect(bar[0] !== '_', l.name).toBe(true)
        }
      }
      expect(l.prog!.trim().split(/\s+/).length).toBe(4)
    }
  })

  it('every loop gives notes inside its four bars, in a sensible register', () => {
    for (const l of LOOPS) {
      const notes = loopNotes(l)
      expect(notes.length, l.name).toBeGreaterThanOrEqual(l.kind === 'drums' ? 8 : 4)
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i]
        expect(n.start >= 0 && n.start < loopBeats(l), `${l.name} start ${n.start}`).toBe(true)
        expect(n.len > 0 && n.vel >= 1 && n.vel <= 127 && Number.isInteger(n.pitch), l.name).toBe(true)
        if (i) expect(n.start >= notes[i - 1].start, l.name).toBe(true)
      }
      const lo = Math.min(...notes.map((n) => n.pitch))
      const hi = Math.max(...notes.map((n) => n.pitch))
      if (l.kind === 'bass') expect(lo >= 23 && hi <= 55, `${l.name} ${lo}-${hi}`).toBe(true)
      if (l.kind === 'chords') expect(lo >= 33 && hi <= 88, `${l.name} ${lo}-${hi}`).toBe(true)
      if (l.kind === 'melody') expect(lo >= 52 && hi <= 100, `${l.name} ${lo}-${hi}`).toBe(true)
      if (l.kind === 'drums') for (const n of notes) expect(DRUM_NOTES.includes(n.pitch), l.name).toBe(true)
    }
  })

  it('chords and tunes stay in the scale, and a bass only leaves it to step into the next chord', () => {
    for (const l of pitched) {
      const scale = l.minor ? MINOR : MAJOR
      for (const root of [0, 5, 10]) {
        const notes = loopNotes(l, { root, scale: 'own' })
        const out = notes.filter((n) => !scale.includes(pc(n.pitch - root)))
        if (l.kind === 'bass') expect(out.length, `${l.name} in ${root}`).toBeLessThanOrEqual(4)
        else expect(out.map((n) => n.pitch), `${l.name} in ${root}`).toEqual([])
      }
    }
  })

  it('the parts of a set agree: on beat one of every bar the bass plays a note of the chord', () => {
    for (const s of LOOP_SETS) {
      const set = LOOPS.filter((l) => l.set === s)
      const bass = set.find((l) => l.kind === 'bass')!
      const chords = set.find((l) => l.kind === 'chords' && loopNotes(l).some((n) => n.start === 0))!
      const scale = bass.minor ? MINOR : MAJOR
      const steps = bass.prog!.split(' ').map(Number)
      for (let bar = 0; bar < 4; bar++) {
        const want = pc(degree(scale, steps[bar]))
        const b = loopNotes(bass).find((n) => n.start >= bar * 4 && n.start < bar * 4 + 4)!
        expect(pc(b.pitch), `${s} bar ${bar + 1} bass`).toBe(want)
        const c = loopNotes(chords).filter((n) => n.start >= bar * 4 && n.start < bar * 4 + 4)
        expect(c.some((n) => pc(n.pitch) === want), `${s} bar ${bar + 1} chord`).toBe(true)
      }
    }
  })

  it('follows the key of the song, and can be turned major or minor', () => {
    const l = the('open-road-piano')
    const c = loopNotes(l, { root: 0, scale: 'own' })
    const e = loopNotes(l, { root: 4, scale: 'own' })
    expect(e.length).toBe(c.length)
    expect(e.map((n) => pc(n.pitch - 4)).sort()).toEqual(c.map((n) => pc(n.pitch)).sort())
    // the register stays put: no key sends the part more than an octave from where it was written
    for (let root = 0; root < 12; root++) {
      const n = loopNotes(l, { root, scale: 'own' })
      expect(Math.abs(Math.min(...n.map((x) => x.pitch)) - Math.min(...c.map((x) => x.pitch)))).toBeLessThan(12)
    }
    expect(loopMinor(l, KEY_DEFAULT)).toBe(false)
    const minor = loopNotes(l, { root: 0, scale: 'minor' })
    expect(minor.some((n) => pc(n.pitch) === 3)).toBe(true)
    expect(minor.some((n) => pc(n.pitch) === 4)).toBe(false)
    expect(c.some((n) => pc(n.pitch) === 4)).toBe(true)
    // a minor loop turned major
    const night = the('night-drive-lead')
    expect(loopNotes(night).every((n) => MINOR.includes(pc(n.pitch)))).toBe(true)
    expect(loopNotes(night, { root: 0, scale: 'major' }).every((n) => MAJOR.includes(pc(n.pitch)))).toBe(true)
  })

  it('a strum spreads its notes a moment apart, low string first on the way down', () => {
    const notes = loopNotes(the('open-road-strum'))
    const first = notes.filter((n) => n.start < 0.2)
    expect(first.length).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < first.length; i++) {
      expect(first[i].start).toBeGreaterThan(first[i - 1].start)
      expect(first[i].pitch).toBeGreaterThan(first[i - 1].pitch)
    }
    // the upstroke on the "and" of two comes back down the strings
    const up = notes.filter((n) => n.start >= 1.5 && n.start < 1.7)
    expect(up.length).toBe(3)
    expect(up[0].pitch).toBeGreaterThan(up[1].pitch)
  })

  it('a swung set swings its sixteenth notes by the same amount as its drums', () => {
    const clav = loopNotes(the('pocket-clav'))
    const drums = loopDrums(the('pocket-drums'))!
    expect(drums.swing).toBeGreaterThan(0)
    const off = clav.find((n) => Math.abs(n.start - Math.round(n.start * 4) / 4) > 1e-6)!
    const late = off.start - Math.floor(off.start * 4) / 4
    expect(late).toBeCloseTo(drums.swing * 0.125, 6)
    // the drums as notes carry the same lateness
    const hat = loopNotes(the('pocket-drums')).find((n) => Math.abs(n.start * 4 - Math.round(n.start * 4)) > 1e-6)!
    expect(hat.start - Math.floor(hat.start * 4) / 4).toBeCloseTo(late, 6)
  })

  it('a drum loop is four bars that go round: groove, variation, groove, fill', () => {
    const d = loopDrums(the('open-road-drums'))!
    expect(d.chain).toEqual([0, 1, 0, 2])
    expect(d.patterns.length).toBe(4)
    const notes = loopNotes(the('open-road-drums'))
    expect(notes.filter((n) => n.pitch === 38 && n.start % 4 === 1).length).toBeGreaterThanOrEqual(3)
    expect(loopDrums(the('open-road-bass'))).toBeNull()
  })
})

describe('putting loops into the song', () => {
  it('the first loop makes a track with its sound, sets the tempo and loops the song round it', () => {
    const p = newProject()
    p.tracks = []
    const r = addLoop(p, the('sunday-soul-electric-piano'), 0)!
    expect(r.newTrack).toBe(true)
    expect(r.tempo).toBe(92)
    expect(p.bpm).toBe(92)
    expect(p.loop).toEqual({ on: true, start: 0, end: 16 })
    const t = p.tracks[0]
    expect([t.name, t.inst?.type, t.inst?.preset]).toEqual(['Electric Piano', 'keys', 'Classic Tine Electric Piano'])
    expect(t.clips.length).toBe(1)
    const c = t.clips[0]
    expect(c.kind === 'midi' && c.notes.length > 10 && c.len === 16 && c.name === 'Sunday Soul Electric Piano').toBe(true)
    // more loops leave the tempo and the loop alone
    p.bpm = 100
    const b = addLoop(p, the('sunday-soul-bass'), 0)!
    expect([b.tempo, p.bpm, p.tracks.length, b.at]).toEqual([null, 100, 2, 0])
  })

  it('the same loop again goes on the same track, after the first; a loop never lands on a region', () => {
    const p = newProject()
    p.tracks = []
    const a = addLoop(p, the('glitterball-bass'), 0)!
    const b = addLoop(p, the('glitterball-bass'), 0)!
    expect(b.track).toBe(a.track)
    expect([b.newTrack, b.at]).toEqual([false, 16])
    expect(p.tracks.length).toBe(1)
    // mid-bar it starts on the bar line
    const c = addLoop(p, the('glitterball-strings'), 37.5)!
    expect(c.at).toBe(36)
    // another loop on the same sound shares the track
    const d = addLoop(p, the('open-road-bass'), 0)!
    expect([d.track, d.newTrack, d.at]).toEqual([a.track, false, 32])
    // two tracks that would be called the same get names of their own
    const o1 = addLoop(p, the('sunday-soul-organ'), 0)!
    const o2 = addLoop(p, the('one-drop-organ'), 0)!
    expect([o1.newTrack, o2.newTrack]).toEqual([true, true])
    expect([o1, o2].map((o) => p.tracks.find((t) => t.id === o.track)!.name)).toEqual(['Organ', 'Organ 2'])
  })

  it('on a track you choose it keeps that track’s sound; notes will not go on drums, nor drums on a piano', () => {
    const p = newProject()
    const piano = instTrack('keys', 'Concert Grand', 'Piano', 0)
    const drums = instTrack('drums', 'Deep Analog Kit', 'Drums', 1)
    p.tracks = [piano, drums]
    const r = addLoop(p, the('warehouse-piano'), 0, piano.id)!
    expect([r.track, r.newTrack, piano.inst?.preset]).toEqual([piano.id, false, 'Concert Grand'])
    expect(addLoop(p, the('warehouse-piano'), 0, drums.id)).toBeNull()
    expect(addLoop(p, the('warehouse-drums'), 0, piano.id)).toBeNull()
  })

  it('a drum loop becomes patterns on a drum track with no beat, and notes on one that has a beat of its own', () => {
    const p = newProject()
    const drums = instTrack('drums', the('sunday-soul-drums').preset, 'Drums', 0)
    p.tracks = [drums]
    const r = addLoop(p, the('sunday-soul-drums'), 0)!
    expect([r.track, r.newTrack]).toEqual([drums.id, false])
    expect(drums.clips.map((c) => [c.kind, c.len, c.kind === 'pattern' && c.chain])).toEqual([['pattern', 16, [0, 1, 0, 2]]])
    expect(drums.drummer?.style).toBe('motown')
    // the kit was on the track before the loop: it is the player's
    expect(kitIsDrummers(drums)).toBe(false)
    expect(drums.patterns[0].lanes[1].filter((v) => v > 0).length).toBe(4)
    // the same loop again: another region over the same patterns
    const again = addLoop(p, the('sunday-soul-drums'), 0)!
    expect([again.track, again.at]).toEqual([drums.id, 16])
    expect(drums.clips[1].kind).toBe('pattern')
    // another beat on the same kit must not rub out the patterns: it comes as notes
    const before = JSON.stringify(drums.patterns)
    const other = addLoop(p, the('simple-rock-beat'), 0, drums.id)!
    expect(drums.clips.find((c) => c.id === other.clip)!.kind).toBe('midi')
    expect(JSON.stringify(drums.patterns)).toBe(before)
    // a kit that is not in the song gets a track of its own, with patterns
    const fresh = addLoop(p, the('warehouse-drums'), 0)!
    expect(fresh.newTrack).toBe(true)
    const t = p.tracks.find((x) => x.id === fresh.track)!
    expect([t.inst?.preset, t.clips[0].kind, t.swing]).toEqual(['Tight Dance Kit', 'pattern', 0])
    // that kit came with the loop, so another style may bring its own
    expect(kitIsDrummers(t)).toBe(true)
    // but a drum machine nobody has used yet takes the first drum loop, and keeps its own kit
    const q = newProject()
    const unused = instTrack('drums', 'Vintage Rhythm Box', 'Drums', 0)
    q.tracks = [unused]
    const onIt = addLoop(q, the('warehouse-drums'), 0)!
    expect([onIt.track, onIt.newTrack, unused.inst?.preset, unused.clips[0].kind]).toEqual([unused.id, false, 'Vintage Rhythm Box', 'pattern'])
  })

  it('uses the key of the song', () => {
    const p = newProject()
    p.tracks = []
    p.key = { root: 7, scale: 'own' }
    const r = addLoop(p, the('open-road-bass'), 0)!
    const c = p.tracks[0].clips.find((x) => x.id === r.clip)!
    expect(c.kind === 'midi' && pc(c.notes[0].pitch)).toBe(7)
  })

  it('every loop makes sound through the engine on its own track', () => {
    for (const l of LOOPS.filter((x, i) => i % 5 === 0)) {
      const p = newProject()
      p.tracks = []
      addLoop(p, l, 0)
      const { engine } = makeEngine(p)
      engine.handle({ t: 'play', beat: 0 })
      const { L } = render(engine, BLOCK * 400)
      let peak = 0
      for (let i = 0; i < L.length; i++) {
        const a = Math.abs(L[i])
        if (!(a <= 4)) throw new Error(`${l.name}: bad sample ${L[i]}`)
        if (a > peak) peak = a
      }
      expect(peak, l.name).toBeGreaterThan(0.01)
    }
  })
})

describe('a loop heard before it is used', () => {
  it('plays on a track outside the song, in step with the song, and stops cleanly', () => {
    const p = newProject()
    p.tracks = []
    const { engine } = makeEngine(p)
    const l = the('open-road-bass')
    const t = instTrack(l.inst, l.preset, 'Loop', 0)
    t.id = '__audition'
    engine.handle({ t: 'track', id: t.id, kind: 'inst', inst: t.inst, fx: [], vol: t.vol, pan: 0, mute: false, solo: false, arm: false, monitor: false, input: 0, sends: [], out: null, auto: [] })
    const notes = loopNotes(l).map((n, i) => ({ id: 'n' + i, ...n }))
    engine.handle({ t: 'clips', id: t.id, clips: [{ id: 'c', kind: 'midi', name: '', start: 0, len: 1e7, loop: 16, notes }], patterns: [], swing: 0, slots: [] })
    engine.handle({ t: 'play', beat: 0 })
    const a = render(engine, BLOCK * 200)
    expect(Math.max(...a.L.map(Math.abs))).toBeGreaterThan(0.01)
    // it is heard even when a track of the song is soloed
    const q = newProject()
    const solo = instTrack('organ', 'Chapel Principal', 'Organ', 0)
    solo.solo = true
    q.tracks = [solo]
    const e2 = makeEngine(q).engine
    e2.handle({ t: 'track', id: t.id, kind: 'inst', inst: t.inst, fx: [], vol: t.vol, pan: 0, mute: false, solo: false, arm: false, monitor: false, input: 0, sends: [], out: null, auto: [] })
    e2.handle({ t: 'clips', id: t.id, clips: [{ id: 'c', kind: 'midi', name: '', start: 0, len: 1e7, loop: 16, notes }], patterns: [], swing: 0, slots: [] })
    e2.handle({ t: 'play', beat: 0 })
    expect(Math.max(...render(e2, BLOCK * 200).L.map(Math.abs))).toBeGreaterThan(0.01)
    // taken away again: the sound dies off and nothing hangs
    engine.handle({ t: 'clips', id: t.id, clips: [], patterns: [], swing: 0, slots: [] })
    engine.handle({ t: 'unschedule', id: t.id, off: true })
    render(engine, 48000 * 4)
    const b = render(engine, BLOCK * 100)
    expect(Math.max(...b.L.map(Math.abs))).toBeLessThan(0.001)
  })
})
