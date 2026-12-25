import { describe, expect, it } from 'vitest'
import { noteFromName, parseSfz, planPack, spreadKeys } from '../src/core/soundpack'

describe('sound packs', () => {
  it('reads the note out of a file name', () => {
    expect(noteFromName('Piano_C4.wav')).toBe(60)
    expect(noteFromName('pack/Rhodes F#2.wav')).toBe(42)
    expect(noteFromName('bass-Gb1.flac')).toBe(30)
    expect(noteFromName('Strings As3.wav')).toBe(58)
    expect(noteFromName('Keys_060.wav')).toBe(60)
    expect(noteFromName('kick.wav')).toBeNull()
    expect(noteFromName('pad2.wav')).toBeNull()
    expect(noteFromName('bd1.wav')).toBeNull()
  })

  it('spreads sampled notes over the whole keyboard without gaps', () => {
    const z = spreadKeys([
      { file: 'c2', root: 36 },
      { file: 'c3', root: 48 },
      { file: 'c4', root: 60 },
    ])
    expect(z[0].lo).toBe(0)
    expect(z[2].hi).toBe(127)
    for (let i = 1; i < z.length; i++) expect(z[i].lo).toBe(z[i - 1].hi + 1)
    for (const x of z) expect(x.lo <= x.root && x.root <= x.hi).toBe(true)
  })

  it('makes an instrument of each folder', () => {
    const plan = planPack(['Pack/Drums/Kick 01.wav', 'Pack/Drums/Snare 01.wav', 'Pack/Drums/HiHat closed.wav', 'Pack/Piano/Piano C2.wav', 'Pack/Piano/Piano C3.wav', 'Pack/Piano/Piano C4.wav', 'Pack/FX/whoosh.wav', 'Pack/FX/riser.wav'])
    expect(plan.map((p) => [p.name, p.kind])).toEqual([
      ['Drums', 'drums'],
      ['FX', 'pads'],
      ['Piano', 'keys'],
    ])
    expect(plan[2].zones).toHaveLength(3)
    expect(plan[1].zones.map((z) => z.root)).toEqual([36, 37])
  })

  it('lays a pack out the way its SFZ file says', () => {
    const sfz = `// a tiny piano
<control> default_path=samples/
<global> loop_mode=no_loop
<group> volume=-6
<region> sample=Grand C3.wav lokey=36 hikey=53 pitch_keycenter=c3
<region> sample=Grand C4.wav lokey=54 hikey=c6 pitch_keycenter=60 tune=-5
<region> sample=missing.wav key=90`
    const z = parseSfz(sfz)
    expect(z).toHaveLength(3)
    expect(z[0]).toMatchObject({ file: 'samples/Grand C3.wav', root: 48, lo: 36, hi: 53 })
    expect(z[1]).toMatchObject({ root: 60, lo: 54, hi: 84, tune: -5 })
    expect(z[0].gain).toBeCloseTo(0.501, 2)
    const plan = planPack(['Grand/samples/Grand C3.wav', 'Grand/samples/Grand C4.wav'], { 'Grand/Grand.sfz': sfz })
    expect(plan).toHaveLength(1)
    expect(plan[0]).toMatchObject({ name: 'Grand', kind: 'keys' })
    expect(plan[0].zones).toHaveLength(2)
  })

  it('turns one sound alone in a folder into a keyboard, and lays out the MUSI pack as meant', () => {
    const lone = planPack(['Pack/Keys - Glass/glass.wav', 'Pack/Keys - Moog/Moog bass C2.wav'])
    expect(lone[0]).toMatchObject({ name: 'glass', kind: 'keys', zones: [{ root: 60, lo: 0, hi: 127 }] })
    expect(lone[1]).toMatchObject({ kind: 'keys', zones: [{ root: 36 }] })
    // chord names (A6, Eb7, Cmaj7) are not notes of one instrument: they stay pads
    const chords = planPack(['P/Vocal chords/A6.mp3', 'P/Vocal chords/Abm7.mp3', 'P/Vocal chords/Am11.mp3', 'P/Vocal chords/Cmaj7.mp3', 'P/Vocal chords/Eb7.mp3', 'P/Vocal chords/F7b9.mp3'])
    expect(chords[0]).toMatchObject({ name: 'Vocal chords', kind: 'pads' })
    expect(chords[0].zones).toHaveLength(6)
  })
})
