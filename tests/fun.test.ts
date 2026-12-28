import { describe, expect, it } from 'vitest'
import { instTrack, newPlugin } from '../src/core/factory'
import { funBoard, playableNote, typingNote } from '../src/core/playable'
import { movable } from '../src/core/transpose'
import { fun, FUN_BASE, FUN_CATS, FUN_HELD, FUN_NAMES, FUN_ROOT, funPads } from '../src/engine/instruments/fun'
import { defaults } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'
import { FUN_ICONS } from '../src/ui/funicons'

const SR = 48000

/** One key pressed for `held` seconds, and `seconds` of what comes out. */
function play(params: Record<string, number>, note: number, seconds: number, held = 0.05, vel = 100): Float32Array {
  const dsp = fun.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(fun), ...params })) dsp.set(k, v)
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  dsp.noteOn!(note, vel)
  let down = true
  for (let i = 0; i < n; i += 128) {
    if (down && i >= held * SR) {
      dsp.noteOff!(note)
      down = false
    }
    dsp.process(L, R, i, Math.min(n, i + 128))
  }
  return L
}
const peak = (a: Float32Array, from = 0, to = a.length) => a.subarray(from, to).reduce((m, x) => Math.max(m, Math.abs(x)), 0)
/** How often the wave crosses zero in a second: higher when the sound is. */
const crossings = (a: Float32Array) => {
  let n = 0
  for (let i = 1; i < a.length; i++) if (a[i - 1] < 0 !== a[i] < 0) n++
  return (n / a.length) * SR
}

describe('the Fun box', () => {
  it('is in the list of instruments, with 110 sounds in eleven groups of ten', () => {
    expect(getPlugin('fun')).toBe(fun)
    expect(FUN_NAMES).toHaveLength(110)
    expect(new Set(FUN_NAMES).size).toBe(110)
    expect(FUN_BASE + FUN_NAMES.length).toBeLessThanOrEqual(128)
    expect(FUN_CATS).toEqual(['Horns', 'Comedy', 'Party', 'Cartoon', 'Voices', 'Body', 'Farm', 'Zoo', 'Wild', 'Crashes', 'Nature'])
    for (const c of FUN_CATS) expect(funPads().filter((p) => p.cat === c)).toHaveLength(10)
  })

  it('has a picture for every sound', () => {
    expect(FUN_NAMES.filter((n) => !FUN_ICONS[n]?.startsWith('M'))).toEqual([])
    expect(Object.keys(FUN_ICONS)).toHaveLength(FUN_NAMES.length)
  })

  it('keeps the first sounds where songs have saved them', () => {
    // sounds are saved by their place in the list: new ones go at the end
    expect(FUN_NAMES.slice(0, 3)).toEqual(['Air horn', 'Party horn', 'Clown horn'])
    expect(FUN_NAMES[10]).toBe('Ahooga')
    expect(FUN_NAMES[50]).toBe('Fart')
    expect(FUN_NAMES[60]).toBe('Dog')
    expect(FUN_NAMES[109]).toBe('Drips')
  })

  it('every sound sounds, sits at a sensible level and stops by itself', () => {
    FUN_NAMES.forEach((name, i) => {
      const a = play({ room: 0 }, FUN_BASE + i, 8, FUN_HELD[i] ? 1.5 : 0.05)
      expect(a.every(Number.isFinite), name).toBe(true)
      expect(peak(a), `${name} is too quiet`).toBeGreaterThan(0.1)
      expect(peak(a), `${name} is too loud`).toBeLessThan(0.8)
      expect(peak(a, a.length - 2400), `${name} never stops`).toBeLessThan(1e-3)
    })
  })

  it('stays whole with every knob at either end, and with ten pads at once', () => {
    for (const end of [0, 1]) {
      const params: Record<string, number> = {}
      for (const d of fun.params) if (d.id !== 'one') params[d.id] = end ? d.max : d.min
      for (const i of [0, 10, 11, 23, 40, 44, 57, 91, 100, 104, 108]) {
        const a = play(params, FUN_BASE + i, 3)
        expect(a.every(Number.isFinite), FUN_NAMES[i]).toBe(true)
        expect(peak(a), FUN_NAMES[i]).toBeLessThanOrEqual(1.6)
      }
    }
    const dsp = fun.create(SR)
    for (const [k, v] of Object.entries(defaults(fun))) dsp.set(k, v)
    const L = new Float32Array(SR)
    const R = new Float32Array(SR)
    for (let i = 0; i < 14; i++) dsp.noteOn!(FUN_BASE + i * 7, 127)
    for (let i = 0; i < SR; i += 128) dsp.process(L, R, i, i + 128)
    expect(L.every(Number.isFinite)).toBe(true)
    expect(peak(L)).toBeLessThanOrEqual(1.6)
  })

  it('a sound that can be held lasts as long as the pad is down, and ends when it is let go', () => {
    expect(FUN_HELD.filter(Boolean).length).toBeGreaterThanOrEqual(18)
    FUN_NAMES.forEach((name, i) => {
      if (!FUN_HELD[i]) return
      const a = play({ room: 0 }, FUN_BASE + i, 12, 8)
      expect(peak(a, 7 * SR, 8 * SR), `${name} died while held`).toBeGreaterThan(0.02)
      expect(peak(a, a.length - 2400), `${name} went on after it was let go`).toBeLessThan(1e-3)
    })
  })

  it('never plays a sound the same way twice, unless Surprise is off', () => {
    const twice = (wild: number) => {
      const dsp = fun.create(SR)
      for (const [k, v] of Object.entries({ ...defaults(fun), wild, room: 0 })) dsp.set(k, v)
      const out: Float32Array[] = []
      for (let h = 0; h < 2; h++) {
        const L = new Float32Array(SR)
        dsp.allOff!()
        dsp.noteOn!(FUN_BASE + FUN_NAMES.indexOf('Cat'), 100)
        for (let i = 0; i < SR; i += 128) dsp.process(L, new Float32Array(SR), i, i + 128)
        out.push(L)
      }
      return Math.abs(crossings(out[0]) - crossings(out[1]))
    }
    expect(twice(1)).toBeGreaterThan(40)
    expect(twice(0)).toBeLessThan(20)
  })

  it('plays one sound as a tune: higher keys sing higher', () => {
    const one = FUN_NAMES.indexOf('Cuckoo') + 1
    const low = play({ one, wild: 0, room: 0 }, FUN_ROOT - 7, 1)
    const mid = play({ one, wild: 0, room: 0 }, FUN_ROOT, 1)
    const high = play({ one, wild: 0, room: 0 }, FUN_ROOT + 7, 1)
    expect(crossings(mid)).toBeGreaterThan(crossings(low) * 1.15)
    expect(crossings(high)).toBeGreaterThan(crossings(mid) * 1.15)
    // and the key it sits on in the box plays it as it is
    const boxed = play({ wild: 0, room: 0 }, FUN_BASE + one - 1, 1)
    expect(Math.abs(crossings(boxed) - crossings(mid))).toBeLessThan(1)
  })

  it('a louder touch is a louder sound', () => {
    expect(peak(play({ wild: 0, room: 0 }, FUN_BASE, 1, 0.5, 120))).toBeGreaterThan(peak(play({ wild: 0, room: 0 }, FUN_BASE, 1, 0.5, 50)) * 1.5)
  })

  it('every one of its presets names a sound that is there', () => {
    for (const p of fun.presets) {
      for (const [k, v] of Object.entries(p.params)) {
        const d = fun.params.find((x) => x.id === k)
        expect(d, `${p.name}: ${k}`).toBeTruthy()
        expect(v, `${p.name}: ${k}`).toBeGreaterThanOrEqual(d!.min)
        expect(v, `${p.name}: ${k}`).toBeLessThanOrEqual(d!.max)
      }
      if (p.cat !== 'Sound box') expect(p.params.one, p.name).toBeGreaterThan(0)
    }
  })
})

describe('playing the Fun box from keys', () => {
  const box = newPlugin('fun')
  const tune = { ...newPlugin('fun'), params: { ...newPlugin('fun').params, one: 3 } }

  it('has a pad for every sound, and none when one sound is spread over the keys', () => {
    expect(funBoard(box)).toHaveLength(110)
    expect(funBoard(tune)).toBeNull()
    expect(funBoard(newPlugin('keys'))).toBeNull()
  })
  it('no key of a MIDI keyboard is dead', () => {
    for (let n = 0; n < 128; n++) {
      const got = playableNote(box, n)
      expect(got).toBeGreaterThanOrEqual(FUN_BASE)
      expect(got).toBeLessThan(FUN_BASE + 110)
      expect(playableNote(tune, n)).toBe(n)
    }
    expect(playableNote(box, 40)).toBe(40)
  })
  it('the typing keys play the pads of the group that is showing', () => {
    expect(typingNote(box, 'a', 'Horns')).toBe(FUN_BASE)
    expect(typingNote(box, 's', 'Body')).toBe(FUN_BASE + 51)
    expect(typingNote(box, 'a')).toBe(FUN_BASE)
    expect(typingNote(box, ';', 'Nature')).toBe(FUN_BASE + 109)
    // ten pads in a group: the eleventh key has nothing on it
    expect(typingNote(box, "'", 'Farm')).toBeNull()
    expect(typingNote(tune, 'a', 'Horns')).toBeUndefined()
  })
  it('is not moved up or down as a box, but is as a tune', () => {
    const t = instTrack('fun', undefined, 'Fun', 0)
    expect(movable(t)).toBe(false)
    t.inst!.params.one = 63
    expect(movable(t)).toBe(true)
  })
})

describe('Cartoon Voice', () => {
  const run = (params: Record<string, number>, hz = 220) => {
    const def = getPlugin('cartoon')!
    const dsp = def.create(SR)
    for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
    const L = new Float32Array(SR)
    const R = new Float32Array(SR)
    for (let i = 0; i < SR; i++) L[i] = R[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / SR)
    for (let i = 0; i < SR; i += 128) dsp.process(L, R, i, i + 128)
    return L.subarray(SR / 2)
  }
  it('makes a voice higher as a chipmunk and lower as a giant, at about the same level', () => {
    const plain = crossings(run({ pitch: 0 }))
    expect(plain).toBeGreaterThan(430)
    expect(plain).toBeLessThan(450)
    expect(crossings(run({ pitch: 12 })) / plain).toBeGreaterThan(1.85)
    expect(crossings(run({ pitch: 12 })) / plain).toBeLessThan(2.15)
    expect(crossings(run({ pitch: -12 })) / plain).toBeLessThan(0.56)
    for (const pitch of [-12, 0, 9, 12]) {
      expect(peak(run({ pitch }))).toBeGreaterThan(0.3)
      expect(peak(run({ pitch }))).toBeLessThan(0.75)
    }
  })
  it('stays whole with every knob at either end, and leaves the voice alone at no mix', () => {
    const def = getPlugin('cartoon')!
    for (const end of [0, 1]) {
      const p: Record<string, number> = {}
      for (const d of def.params) p[d.id] = end ? d.max : d.min
      const a = run(p)
      expect(a.every(Number.isFinite)).toBe(true)
      expect(peak(a)).toBeLessThan(1.5)
    }
    expect(Math.abs(peak(run({ mix: 0 })) - 0.5)).toBeLessThan(0.01)
    for (const pre of def.presets) for (const k of Object.keys(pre.params)) expect(def.params.some((d) => d.id === k), `${pre.name}: ${k}`).toBe(true)
  })
})

describe('the Fun box with its recordings', () => {
  const at = (name: string) => FUN_NAMES.indexOf(name)
  const sine = (hz: number, seconds: number, sr = 44100) => ({ sr, pcm: Int16Array.from({ length: Math.round(seconds * sr) }, (_, i) => Math.round(20000 * Math.sin((2 * Math.PI * hz * i) / sr))) })
  const files: Record<string, { sr: number; pcm: Int16Array }> = {
    'cat-1': sine(500, 0.5),
    'cat-2': sine(1000, 0.5),
    // 50 waves go round; the ending is an octave down
    'horn-1': { sr: 44100, pcm: Int16Array.from([...sine(441, 1).pcm, ...sine(220.5, 0.3).pcm]) },
    'rain-1': sine(441, 1),
  }
  const data = {
    sounds: {
      Cat: [{ k: 'cat-1', g: 0.4, hz: 500 }, { k: 'cat-2', g: 0.4, hz: 1000 }],
      'Air horn': [{ k: 'horn-1', g: 0.4, loop: [0.5, 1], rel: 1 }],
      Rain: [{ k: 'rain-1', g: 0.4, loop: [0.5, 1], fade: 0.2 }],
    },
  }
  const start = (params: Record<string, number> = {}, get = (k: string) => files[k]) => {
    const dsp = fun.create(SR)
    for (const [k, v] of Object.entries({ ...defaults(fun), room: 0, wild: 0, ...params })) dsp.set(k, v)
    dsp.pack!(data, get)
    return dsp
  }
  const run = (dsp: ReturnType<typeof start>, seconds: number) => {
    const n = Math.round(seconds * SR)
    const L = new Float32Array(n)
    for (let i = 0; i < n; i += 128) dsp.process(L, new Float32Array(n), i, Math.min(n, i + 128))
    return L
  }
  const ends = (a: Float32Array) => a.reduce((m, x, i) => (Math.abs(x) > 1e-3 ? i : m), 0) / SR

  it('plays the recording, and the built sound where there is none', () => {
    const dsp = start()
    dsp.noteOn!(FUN_BASE + at('Cat'), 100)
    const cat = run(dsp, 1)
    expect(crossings(cat.subarray(0, SR / 4)) / 2).toBeCloseTo(500, -1)
    expect(ends(cat)).toBeCloseTo(0.5, 1)
    dsp.noteOn!(FUN_BASE + at('Dog'), 100)
    expect(peak(run(dsp, 1))).toBeGreaterThan(0.1)
    // still on its way: the built sound plays meanwhile
    const early = start({}, () => undefined as never)
    early.noteOn!(FUN_BASE + at('Cat'), 100)
    expect(peak(run(early, 1))).toBeGreaterThan(0.1)
  })

  it('takes turns between takes with Surprise, and keeps to one without', () => {
    const heard = (wild: number) => {
      const dsp = start({ wild })
      return Array.from({ length: 8 }, () => {
        dsp.noteOn!(FUN_BASE + at('Cat'), 100)
        return crossings(run(dsp, 0.6).subarray(0, SR / 4)) / 2 > 750 ? 2 : 1
      })
    }
    expect(heard(0)).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
    const wild = heard(0.4)
    wild.forEach((t, i) => i && expect(t).not.toBe(wild[i - 1]))
  })

  it('holds as long as the pad is down, then plays its ending or fades', () => {
    for (const name of ['Air horn', 'Rain']) {
      const dsp = start()
      const note = FUN_BASE + at(name)
      dsp.noteOn!(note, 100)
      const held = run(dsp, 5)
      expect(crossings(held.subarray(4 * SR)) / 2, name).toBeCloseTo(441, -1)
      // no click where it goes round
      const steps = (a: Float32Array) => a.reduce((m, x, i) => (i ? Math.max(m, Math.abs(x - a[i - 1])) : 0), 0)
      expect(steps(held.subarray(SR)), name).toBeLessThan(steps(held.subarray(0.1 * SR, 0.4 * SR)) * 1.1)
      dsp.noteOff!(note)
      const after = run(dsp, 1)
      expect(ends(after), name).toBeGreaterThan(0.1)
      expect(ends(after), name).toBeLessThan(0.4)
      if (name === 'Air horn') expect(crossings(after.subarray(0.1 * SR, 0.25 * SR)) / 2).toBeCloseTo(220, -1)
    }
  })

  it('Tune moves the pitch, Speed only the time', () => {
    const cat = (params: Record<string, number>) => {
      const dsp = start(params)
      dsp.noteOn!(FUN_BASE + at('Cat'), 100)
      return run(dsp, 1.5)
    }
    const hz = (a: Float32Array) => crossings(a.subarray(0.02 * SR, 0.2 * SR)) / 2
    expect(hz(cat({ tune: 12 })) / 1000).toBeCloseTo(1, 1)
    for (const [speed, len] of [[0.5, 1], [2, 0.25]]) {
      expect(hz(cat({ speed })) / 500).toBeCloseTo(1, 1)
      expect(Math.abs(ends(cat({ speed })) - len)).toBeLessThan(0.06)
    }
  })

  it('as a tune: in key, and it asks for that one recording only', () => {
    const one = at('Cat') + 1
    const dsp = start({ one })
    for (const [note, want] of [[60, 523.25], [67, 783.99], [48, 261.63]]) {
      dsp.noteOn!(note, 100)
      const got = crossings(run(dsp, 1.2).subarray(0, 0.2 * SR)) / 2
      expect(Math.abs(Math.log2(got / want)) * 12, String(note)).toBeLessThan(0.3)
    }
    expect(fun.pack!.need!({ ...defaults(fun), one }, data)).toEqual(['cat-1'])
    expect(fun.pack!.need!(defaults(fun), data).sort()).toEqual(['cat-1', 'cat-2', 'horn-1', 'rain-1'])
    expect(fun.pack!.need!(defaults(fun), undefined)).toEqual([])
  })
})
