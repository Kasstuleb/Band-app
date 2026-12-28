/** Winds and brass: the sound behaves like a blown instrument, and the playing view's numbers are right. */
import { describe, expect, it } from 'vitest'
import { END_DOIT, END_FALL, E_FALL, HORNS, M_BASSOON, M_CLARINET, M_FLUTE, M_TENOR, M_TROMBONE, M_TRUMPET, S_SCOOP, S_SOFT, breathOf, fingering, firstNote, flickEnd, heightVelocity, hornOf, pressFor, slidePosition, strips, valves } from '../src/core/winds'
import { winds } from '../src/engine/instruments/winds'
import { defaults } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

const SR = 48000
type Ev = [number, (d: ReturnType<typeof winds.create>) => void]

function render(params: Record<string, number>, events: Ev[], seconds: number) {
  const d = winds.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(winds), vib: 0, human: 0, room: 0, ...params })) d.set(k, v)
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const evs = events.map(([t, f]) => [Math.round(t * SR), f] as const).sort((a, b) => a[0] - b[0])
  let pos = 0
  let ei = 0
  while (pos < n) {
    while (ei < evs.length && evs[ei][0] <= pos) evs[ei++][1](d)
    const next = Math.min(n, pos + 128, ei < evs.length ? Math.max(pos + 1, evs[ei][0]) : n)
    d.process(L, R, pos, next)
    pos = next
  }
  return L
}
const on = (t: number, note: number, vel = 100): Ev => [t, (d) => d.noteOn!(note, vel)]
const off = (t: number, note: number): Ev => [t, (d) => d.noteOff!(note)]
const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12)

function rms(x: Float32Array, from: number, to: number) {
  let s = 0
  const a = Math.round(from * SR)
  const b = Math.round(to * SR)
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / (b - a))
}
/** How strong a frequency is in a stretch of sound, in dB; the best of a few cents either side. */
function level(x: Float32Array, at: number, f: number, len = 4096) {
  const from = Math.round(at * SR)
  let best = -200
  for (let c = -24; c <= 24; c += 3) {
    const w = (2 * Math.PI * f * Math.pow(2, c / 1200)) / SR
    let re = 0
    let im = 0
    for (let i = 0; i < len; i++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len)
      re += x[from + i] * win * Math.cos(w * i)
      im += x[from + i] * win * Math.sin(w * i)
    }
    best = Math.max(best, 20 * Math.log10((Math.hypot(re, im) * 4) / len + 1e-9))
  }
  return best
}
/** The pitch of a stretch, from where its waveform repeats. */
function pitch(x: Float32Array, at: number, lo: number, hi: number) {
  const from = Math.round(at * SR)
  const len = 2400
  let best = -1
  let lag = 0
  for (let l = Math.floor(SR / hi); l <= Math.ceil(SR / lo); l++) {
    let c = 0
    for (let i = 0; i < len; i++) c += x[from + i] * x[from + i + l]
    if (c > best) {
      best = c
      lag = l
    }
  }
  return SR / lag
}

describe('winds: the sound', () => {
  it('is in the list of instruments, with every wind and a sound for each', () => {
    expect(getPlugin('winds')).toBe(winds)
    expect(HORNS.length).toBe(12)
    const models = new Set(winds.presets.map((p) => p.params.model))
    expect(models.size).toBe(12)
    for (const p of winds.presets) for (const k of Object.keys(p.params)) expect(winds.params.some((d) => d.id === k), `${p.name}: ${k}`).toBe(true)
  })

  it('plays in tune', () => {
    for (const note of [45, 57, 69]) {
      const x = render({ model: M_TRUMPET }, [on(0, note, 80)], 0.6)
      const f = pitch(x, 0.3, hz(note) * 0.9, hz(note) * 1.1)
      expect(Math.abs(1200 * Math.log2(f / hz(note))), `note ${note}`).toBeLessThan(15)
    }
  })

  it('a trumpet blown harder is brighter, not only louder', () => {
    const soft = render({ model: M_TRUMPET }, [on(0, 65, 35)], 0.6)
    const loud = render({ model: M_TRUMPET }, [on(0, 65, 122)], 0.6)
    const f = hz(65)
    const tilt = (x: Float32Array) => level(x, 0.3, f * 6) - level(x, 0.3, f)
    expect(rms(loud, 0.3, 0.5)).toBeGreaterThan(rms(soft, 0.3, 0.5) * 3)
    expect(tilt(loud)).toBeGreaterThan(tilt(soft) + 15)
  })

  it('a clarinet low down has almost no even harmonics, a sax has them all', () => {
    const f = hz(55)
    const cl = render({ model: M_CLARINET }, [on(0, 55, 90)], 0.6)
    const sx = render({ model: M_TENOR }, [on(0, 55, 90)], 0.6)
    expect(level(cl, 0.3, f * 3) - level(cl, 0.3, f * 2)).toBeGreaterThan(15)
    expect(Math.abs(level(sx, 0.3, f * 3) - level(sx, 0.3, f * 2))).toBeLessThan(10)
  })

  it('a flute is mostly its fundamental; a bassoon is not', () => {
    const fl = render({ model: M_FLUTE }, [on(0, 79, 80)], 0.6)
    expect(level(fl, 0.3, hz(79)) - level(fl, 0.3, hz(79) * 2)).toBeGreaterThan(10)
    const bn = render({ model: M_BASSOON }, [on(0, 43, 80)], 0.6)
    expect(level(bn, 0.3, hz(43) * 4)).toBeGreaterThan(level(bn, 0.3, hz(43)))
  })

  it('the Harmon mute shuts the low end in', () => {
    const f = hz(65)
    const open = render({ model: M_TRUMPET }, [on(0, 65, 90)], 0.6)
    const mute = render({ model: M_TRUMPET, mute: 1 }, [on(0, 65, 90)], 0.6)
    expect(level(open, 0.3, f) - level(open, 0.3, f * 5)).toBeGreaterThan(level(mute, 0.3, f) - level(mute, 0.3, f * 5) + 12)
  })

  it('a soft start takes longer to speak than an accent', () => {
    const soft = render({ model: M_TENOR, start: S_SOFT }, [on(0, 58, 100)], 0.5)
    const hard = render({ model: M_TENOR, start: 3 }, [on(0, 58, 100)], 0.5)
    expect(rms(hard, 0.01, 0.04)).toBeGreaterThan(rms(soft, 0.01, 0.04) * 2.5)
    expect(rms(soft, 0.35, 0.45)).toBeGreaterThan(0.02)
  })

  it('a note played into another is slurred: the breath goes on; notes apart are tongued again', () => {
    const slur = render({ model: M_TENOR }, [on(0, 58), on(0.4, 62), off(0.43, 58), off(0.8, 62)], 1)
    const apart = render({ model: M_TENOR }, [on(0, 58), off(0.3, 58), on(0.4, 62), off(0.8, 62)], 1)
    // around the change of note: the slur never drops far, the tongued one all but stops
    let lowSlur = 1
    let lowApart = 1
    for (let t = 0.36; t < 0.46; t += 0.005) {
      lowSlur = Math.min(lowSlur, rms(slur, t, t + 0.01))
      lowApart = Math.min(lowApart, rms(apart, t, t + 0.01))
    }
    const full = rms(slur, 0.25, 0.35)
    expect(lowSlur).toBeGreaterThan(full * 0.5)
    expect(lowApart).toBeLessThan(full * 0.2)
    const f = pitch(slur, 0.6, 200, 400)
    expect(Math.abs(1200 * Math.log2(f / hz(62)))).toBeLessThan(15)
  })

  it('letting go of the upper note of a slur goes back to the one still held', () => {
    const x = render({ model: M_TENOR }, [on(0, 58), on(0.3, 62), off(0.6, 62), off(1, 58)], 1.2)
    const f = pitch(x, 0.8, 180, 400)
    expect(Math.abs(1200 * Math.log2(f / hz(58)))).toBeLessThan(15)
    expect(rms(x, 0.8, 0.9)).toBeGreaterThan(0.02)
  })

  it('a scoop comes up from below, a fall drops away, a doit lifts', () => {
    const scoop = render({ model: M_TRUMPET, start: S_SCOOP }, [on(0, 70)], 0.6)
    const early = pitch(scoop, 0.03, hz(70) * 0.8, hz(70) * 1.1)
    expect(1200 * Math.log2(early / hz(70))).toBeLessThan(-40)
    expect(Math.abs(1200 * Math.log2(pitch(scoop, 0.4, hz(70) * 0.8, hz(70) * 1.1) / hz(70)))).toBeLessThan(12)
    const fall = render({ model: M_TRUMPET, end: E_FALL }, [on(0, 70), off(0.4, 70)], 1.2)
    expect(1200 * Math.log2(pitch(fall, 0.62, hz(70) * 0.5, hz(70) * 1.05) / hz(70))).toBeLessThan(-200)
    // by the hand, whatever the instrument is set to, and whichever arrives first
    for (const first of [true, false]) {
      const touch: Ev = [0.4, (d) => d.touch!(70, 0, END_DOIT)]
      const end = off(0.4, 70)
      const doit = render({ model: M_TRUMPET }, first ? [on(0, 70), touch, end] : [on(0, 70), end, touch], 1.2)
      expect(1200 * Math.log2(pitch(doit, 0.58, hz(70) * 0.95, hz(70) * 1.8) / hz(70)), first ? 'touch first' : 'let go first').toBeGreaterThan(150)
    }
    const plain = render({ model: M_TRUMPET }, [on(0, 70), off(0.4, 70)], 1.2)
    expect(rms(plain, 0.62, 0.7)).toBeLessThan(rms(fall, 0.62, 0.7))
    void END_FALL
  })

  it('breath can be changed while a note sounds', () => {
    const x = render({ model: M_TENOR }, [on(0, 58, 110), [0.4, (d) => d.touch!(58, 0, pressFor(30, 110))]], 0.9)
    expect(rms(x, 0.7, 0.85)).toBeLessThan(rms(x, 0.25, 0.38) * 0.4)
    const up = render({ model: M_TENOR }, [on(0, 58, 30), [0.4, (d) => d.touch!(58, 0, pressFor(110, 30))]], 0.9)
    expect(rms(up, 0.7, 0.85)).toBeGreaterThan(rms(up, 0.25, 0.38) * 2.5)
  })

  it('growl and flutter roughen the note', () => {
    const wobble = (x: Float32Array) => {
      const v = []
      // three whole cycles of the note at a time, so that the wave itself does not count as a wobble
      const w = 3 / hz(65)
      for (let t = 0.25; t < 0.55; t += w) v.push(rms(x, t, t + w))
      const m = v.reduce((a, b) => a + b) / v.length
      return Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / v.length) / m
    }
    const clean = wobble(render({ model: M_TENOR }, [on(0, 65)], 0.7))
    expect(wobble(render({ model: M_TENOR, tone: 2 }, [on(0, 65)], 0.7))).toBeGreaterThan(clean + 0.05)
    expect(wobble(render({ model: M_TENOR, tone: 3 }, [on(0, 65)], 0.7))).toBeGreaterThan(clean + 0.2)
  })

  it('a section is several players, and chords sound all their notes', () => {
    const one = render({ model: M_TRUMPET, poly: 1 }, [on(0, 60), on(0, 64), on(0, 67)], 0.6)
    for (const n of [60, 64, 67]) expect(level(one, 0.3, hz(n)), `note ${n}`).toBeGreaterThan(-40)
    const solo = render({ model: M_TRUMPET }, [on(0, 60), on(0.01, 64), on(0.02, 67)], 0.6)
    expect(level(solo, 0.3, hz(67))).toBeGreaterThan(level(solo, 0.3, hz(60)) + 20)
    // three players are never exactly together: their sum beats, one player's does not
    const three = render({ model: M_TROMBONE, players: 2, human: 0.5 }, [on(0, 55)], 1.6)
    const alone = render({ model: M_TROMBONE, players: 0, human: 0.5 }, [on(0, 55)], 1.6)
    const spread = (x: Float32Array) => {
      const v = []
      for (let t = 0.4; t < 1.5; t += 0.05) v.push(rms(x, t, t + 0.05))
      return (Math.max(...v) - Math.min(...v)) / Math.max(...v)
    }
    expect(spread(three)).toBeGreaterThan(spread(alone) + 0.05)
  })

  it('is clean unless breath is asked for: no hiss with the knob at nothing, next to none as it comes, plenty when turned up', () => {
    // the tone is the same sample for sample whatever the knob says, so what is left when it is taken away is the hiss
    for (const model of [M_TRUMPET, M_TENOR, M_FLUTE, M_CLARINET]) {
      const h = HORNS[model]
      const note = Math.round((h.lo + h.hi) / 2)
      const play = (p: Record<string, number>) => render({ model, start: S_SOFT, ...p }, [on(0, note, 90)], 1.6)
      const none = play({ air: 0 })
      const hissOf = (x: Float32Array) => {
        let s = 0
        for (let i = SR; i < 1.5 * SR; i++) s += (x[i] - none[i]) ** 2
        return Math.sqrt(s / (0.5 * SR))
      }
      const tone = rms(none, 1, 1.5)
      const asItComes = hissOf(play({}))
      expect(asItComes / tone).toBeLessThan(model === M_FLUTE ? 0.06 : 0.012)
      expect(hissOf(play({ air: 1 })) / asItComes).toBeGreaterThan(8)
      // a breathy tone is breathy however low the knob is
      expect(hissOf(play({ tone: 1, air: 0 }))).toBeGreaterThan(asItComes)
    }
  })

  it('stays finite and within range whatever is thrown at it', () => {
    for (const pr of winds.presets) {
      const x = render({ ...pr.params, human: 1, vib: 1, room: 1 }, [on(0, 20, 127), on(0.05, 108, 127), on(0.1, 60, 1), off(0.2, 20), [0.25, (d) => d.touch!(60, 9, 3)], off(0.3, 108), off(0.35, 60)], 0.8)
      let pk = 0
      for (let i = 0; i < x.length; i++) {
        expect(Number.isFinite(x[i]), pr.name).toBe(true)
        pk = Math.max(pk, Math.abs(x[i]))
      }
      expect(pk, pr.name).toBeLessThan(2.5)
    }
  })
})

describe('winds: the playing view', () => {
  it('knows the valves of a trumpet', () => {
    const tpt = HORNS[M_TRUMPET]
    // written C (sounding B flat): open. Written D: first and third. Written low F sharp: all three.
    expect(valves(tpt, 58)).toEqual([false, false, false])
    expect(valves(tpt, 60)).toEqual([true, false, true])
    expect(valves(tpt, 52)).toEqual([true, true, true])
    expect(valves(tpt, 65)).toEqual([false, false, false]) // written G
    expect(valves(tpt, 63)).toEqual([true, false, false]) // written F
  })

  it('knows where a trombone slide is', () => {
    expect(slidePosition(46)).toBe(1) // B flat
    expect(slidePosition(45)).toBe(2)
    expect(slidePosition(40)).toBe(7) // low E
    expect(slidePosition(53)).toBe(1) // F
    expect(slidePosition(52)).toBe(2)
    expect(slidePosition(58)).toBe(1) // B flat above
    for (let n = 40; n <= 74; n++) {
      expect(slidePosition(n)).toBeGreaterThanOrEqual(1)
      expect(slidePosition(n)).toBeLessThanOrEqual(7)
    }
  })

  it('fingers a woodwind: all six down for D, fewer going up, the octave key above', () => {
    const fl = HORNS[M_FLUTE]
    expect(fingering(fl, 62).holes).toEqual([true, true, true, true, true, true])
    expect(fingering(fl, 67).holes).toEqual([true, true, true, false, false, false])
    expect(fingering(fl, 71).holes).toEqual([true, false, false, false, false, false])
    expect(fingering(fl, 62).octave).toBe(false)
    expect(fingering(fl, 74).octave).toBe(true)
    expect(fingering(fl, 74).holes).toEqual(fingering(fl, 62).holes)
    const ten = HORNS[M_TENOR]
    // a tenor's written D is a ninth above what sounds
    expect(fingering(ten, 48).holes).toEqual([true, true, true, true, true, true])
    expect(fingering(ten, 44).low).toBe(true)
    const cl = HORNS[M_CLARINET]
    // a clarinet repeats a twelfth up, not an octave
    expect(fingering(cl, 53).holes).toEqual([true, true, true, true, true, true])
    expect(fingering(cl, 53).octave).toBe(false)
    expect(fingering(cl, 72).holes).toEqual([true, true, true, true, true, true])
    expect(fingering(cl, 72).octave).toBe(true)
  })

  it('lays the notes out: every semitone, or the notes of the key, never past what the instrument reaches', () => {
    const all = strips(24, 60, 96, false, { root: 0, scale: 'major' })
    expect(all.length).toBe(24)
    expect(all[0]).toEqual({ note: 60, kind: 'root', sharp: false })
    expect(all[1]).toEqual({ note: 61, kind: 'out', sharp: true })
    const key = strips(15, 62, 96, true, { root: 2, scale: 'minor' })
    expect(key.map((s) => s.note).slice(0, 8)).toEqual([62, 64, 65, 67, 69, 70, 72, 74])
    expect(key.filter((s) => s.kind === 'root').map((s) => s.note)).toEqual([62, 74, 86])
    expect(strips(30, 80, 86, false).length).toBe(7)
    const tpt = HORNS[M_TRUMPET]
    expect(firstNote(tpt, 3, 24, false)).toBe(tpt.lo)
    expect(firstNote(tpt, 4, 24, false)).toBe(tpt.lo + 11) // the top note stays in view
    expect(firstNote(tpt, 0, 24, false)).toBe(tpt.lo)
  })

  it('turns height into breath and a flick into an ending', () => {
    expect(heightVelocity(0)).toBeLessThan(20)
    expect(heightVelocity(1)).toBe(127)
    expect(breathOf(127)).toBeCloseTo(1, 5)
    expect(breathOf(20)).toBeLessThan(0.3)
    expect(pressFor(100, 100)).toBe(1)
    expect(pressFor(40, 100)).toBeLessThan(0.6)
    expect(flickEnd(1.5)).toBe(END_FALL)
    expect(flickEnd(-1.5)).toBe(END_DOIT)
    expect(flickEnd(0.2)).toBe(null)
  })

  it('tells a wind track from the others', () => {
    expect(hornOf({ id: 'a', type: 'winds', params: { model: M_FLUTE }, bypass: false, preset: '', adv: false })?.name).toBe('Flute')
    expect(hornOf({ id: 'a', type: 'keys', params: {}, bypass: false, preset: '', adv: false })).toBe(null)
  })
})

// ---- recorded notes (the sound pack)
describe('winds with the sound pack', () => {
  const FILE_SR = 44100
  /** a "recording": a held tone at `hz` with a third harmonic of strength `third`, 1.5 s, the last second going round */
  const tone = (hz: number, third: number) => {
    const n = Math.round(1.5 * FILE_SR)
    // a whole number of periods in the stretch that goes round
    const per = FILE_SR / hz
    const le = Math.round(Math.round((1.5 * FILE_SR) / per) * per)
    const ls = le - Math.round(Math.round(FILE_SR / per) * per)
    const pcm = new Int16Array(n)
    for (let i = 0; i < n; i++) pcm[i] = Math.round(9000 * Math.min(1, i / 200) * (Math.sin((2 * Math.PI * hz * i) / FILE_SR) + third * Math.sin((6 * Math.PI * hz * i) / FILE_SR)))
    const rms = (9000 / 32768) * Math.sqrt((1 + third * third) / 2)
    return { pcm, zone: { hz, a: 0.1, ls: ls / FILE_SR, le: le / FILE_SR, g: 0.1 / rms } }
  }
  /** tenor sax (model 6): A3 and A4, each soft (pure) and loud (with a third harmonic); recorded a little sharp */
  const packFor = (horn: number, loaded = true) => {
    const files = new Map<string, { pcm: Int16Array; sr: number }>()
    const zones = []
    for (const n of [57, 69]) {
      for (const l of [0, 1]) {
        const hz = 440 * Math.pow(2, (n - 69 + 0.3) / 12)
        const t = tone(hz, l ? 0.5 : 0)
        const k = `${horn}.open.${n}.${l}`
        files.set(k, { pcm: t.pcm, sr: FILE_SR })
        zones.push({ k, n, l, ...t.zone })
      }
    }
    const data = { horns: { [String(horn)]: { open: zones } } }
    return { data, get: (k: string) => (loaded ? files.get(k) : undefined) }
  }
  const make = (set: Record<string, number> = {}, horn = 6, loaded = true) => {
    const d = winds.create(SR)
    for (const [k, v] of Object.entries({ ...defaults(winds), model: horn, human: 0, vib: 0, room: 0, ...set })) d.set(k, v)
    const pk = packFor(horn, loaded)
    d.pack!(pk.data, pk.get)
    return d
  }
  const run = (d: ReturnType<typeof winds.create>, secs: number) => {
    const n = Math.round(secs * SR)
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    d.process(L, R, 0, n)
    return L
  }
  /** strength of one frequency in a stretch */
  const at = (x: Float32Array, hz: number, from: number, to: number) => {
    let re = 0
    let im = 0
    for (let i = from; i < to; i++) {
      re += x[i] * Math.cos((2 * Math.PI * hz * i) / SR)
      im += x[i] * Math.sin((2 * Math.PI * hz * i) / SR)
    }
    return (2 * Math.sqrt(re * re + im * im)) / (to - from)
  }
  const rmsOf = (x: Float32Array, from: number, to: number) => {
    let s = 0
    for (let i = from; i < to; i++) s += x[i] * x[i]
    return Math.sqrt(s / (to - from))
  }

  it('asks only for the recordings of the horn in use', () => {
    const data = { horns: { '6': { open: [{ k: 'a' }] }, '0': { open: [{ k: 'b' }], harmon: [{ k: 'c' }] } } }
    expect(winds.pack!.need!({ model: 6 }, data)).toEqual(['a'])
    expect(winds.pack!.need!({ model: 0 }, data).sort()).toEqual(['b', 'c'])
    // the flugelhorn borrows the trumpet
    expect(winds.pack!.need!({ model: 1 }, data).sort()).toEqual(['b', 'c'])
    expect(winds.pack!.need!({ model: 8 }, data)).toEqual([])
  })

  it('plays the recording in tune, whatever pitch it was recorded at, on the note and between recorded notes', () => {
    for (const note of [69, 64]) {
      const d = make()
      d.noteOn!(note, 100)
      const x = run(d, 1)
      const hz = 440 * Math.pow(2, (note - 69) / 12)
      const on = at(x, hz, SR / 2, SR)
      expect(on).toBeGreaterThan(0.02)
      // a third of a semitone away (where the file itself is) there is next to nothing
      expect(at(x, hz * Math.pow(2, 0.3 / 12), SR / 2, SR)).toBeLessThan(on * 0.4)
    }
  })

  it('goes on for as long as the note is held, far past the end of the recording', () => {
    const d = make()
    d.noteOn!(69, 100)
    const x = run(d, 6)
    const early = rmsOf(x, SR, 2 * SR)
    const late = rmsOf(x, 5 * SR, 6 * SR)
    expect(late).toBeGreaterThan(early * 0.9)
    expect(late).toBeLessThan(early * 1.1)
  })

  it('takes the soft recording for a soft breath and the loud one for a hard breath', () => {
    const third = (vel: number) => {
      const d = make()
      d.noteOn!(69, vel)
      const x = run(d, 1)
      // (a short stretch: the breath moves the pitch a few cents, which a long one would not forgive)
      return at(x, 1320, SR / 2, SR / 2 + 960) / at(x, 440, SR / 2, SR / 2 + 960)
    }
    expect(third(40)).toBeLessThan(0.05)
    expect(third(120)).toBeGreaterThan(0.3)
  })

  it('moves to the loud recording when the breath grows on a held note, without a jump', () => {
    const d = make()
    d.noteOn!(69, 40)
    const a = run(d, 0.5)
    for (let i = 1; i <= 20; i++) {
      d.touch!(69, 0, 1 + i * 0.1)
      run(d, 0.02)
    }
    const b = run(d, 0.6)
    const m = SR / 4
    expect(at(a, 1320, m, m + 960) / at(a, 440, m, m + 960)).toBeLessThan(0.05)
    expect(at(b, 1320, m, m + 960) / at(b, 440, m, m + 960)).toBeGreaterThan(0.3)
    // no step from one sample to the next is bigger than the loud tone itself makes
    let jump = 0
    let usual = 0
    for (let i = 1; i < b.length; i++) {
      const d = Math.abs(b[i] - b[i - 1])
      if (i > b.length / 2) usual = Math.max(usual, d)
      else jump = Math.max(jump, d)
    }
    expect(jump).toBeLessThan(usual * 1.3)
  })

  it('is about as loud as the built sound, so a song does not change level when the pack arrives', () => {
    const taped = make()
    const built = make({}, 6, false)
    taped.noteOn!(69, 100)
    built.noteOn!(69, 100)
    const a = rmsOf(run(taped, 1), SR / 2, SR)
    const b = rmsOf(run(built, 1), SR / 2, SR)
    expect(a / b).toBeGreaterThan(0.6)
    expect(a / b).toBeLessThan(1.6)
  })

  it('slurs from one recording to the next without a click, and ends when let go', () => {
    const d = make({ slur: 0 })
    d.noteOn!(57, 100)
    const a = run(d, 0.4)
    d.noteOn!(69, 100)
    d.noteOff!(57)
    const b = run(d, 0.6)
    d.noteOff!(69)
    const c = run(d, 1)
    let jump = 0
    for (const x of [a, b]) for (let i = 1; i < x.length; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]))
    expect(jump).toBeLessThan(0.08)
    expect(at(b, 440, SR * 0.3, SR * 0.6)).toBeGreaterThan(0.02)
    expect(rmsOf(c, SR * 0.8, SR)).toBeLessThan(1e-4)
  })

  it('falls back to building the note when the pack has nothing loaded, or nothing near the note', () => {
    const none = make({}, 6, false)
    none.noteOn!(69, 100)
    expect(rmsOf(run(none, 0.5), SR / 4, SR / 2)).toBeGreaterThan(0.01)
    const far = make()
    far.noteOn!(90, 100)
    const x = run(far, 0.5)
    expect(at(x, 440 * Math.pow(2, 21 / 12), SR / 4, SR / 2)).toBeGreaterThan(0.005)
  })

  it('falls, growls and plays chords and sections from recordings, with numbers that stay in range', () => {
    const d = make({ poly: 1, players: 2, tone: 2, end: 2, start: 4 })
    for (const n of [57, 61, 64, 69]) d.noteOn!(n, 110)
    const a = run(d, 0.5)
    for (const n of [57, 61, 64, 69]) d.noteOff!(n)
    const b = run(d, 1.5)
    for (const x of [a, b]) for (let i = 0; i < x.length; i++) expect(Math.abs(x[i]) < 2.5).toBe(true)
    expect(rmsOf(a, SR / 4, SR / 2)).toBeGreaterThan(0.01)
    expect(rmsOf(b, SR * 1.3, SR * 1.5)).toBeLessThan(1e-3)
  })
})
