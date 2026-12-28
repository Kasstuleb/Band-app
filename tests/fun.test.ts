import { describe, expect, it } from 'vitest'
import { instTrack, newPlugin } from '../src/core/factory'
import { funBoard, playableNote, typingNote } from '../src/core/playable'
import { movable } from '../src/core/transpose'
import { fun, FUN_BASE, FUN_CATS, FUN_HELD, FUN_NAMES, FUN_ROOT, funPads } from '../src/engine/instruments/fun'
import { defaults } from '../src/engine/plugin'
import { getPlugin } from '../src/engine/registry'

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
  it('is in the list of instruments, with sixty sounds in six groups of ten', () => {
    expect(getPlugin('fun')).toBe(fun)
    expect(FUN_NAMES).toHaveLength(60)
    expect(new Set(FUN_NAMES).size).toBe(60)
    expect(FUN_CATS).toEqual(['Horns', 'Body', 'Farm', 'Wild', 'Party', 'Cartoon'])
    for (const c of FUN_CATS) expect(funPads().filter((p) => p.cat === c)).toHaveLength(10)
  })

  it('keeps the first sounds where songs have saved them', () => {
    // sounds are saved by their place in the list: new ones go at the end
    expect(FUN_NAMES.slice(0, 3)).toEqual(['Air horn', 'Party horn', 'Clown horn'])
    expect(FUN_NAMES[10]).toBe('Fart')
    expect(FUN_NAMES[20]).toBe('Dog')
    expect(FUN_NAMES[59]).toBe('UFO')
  })

  it('every sound sounds, sits at a sensible level and stops by itself', () => {
    FUN_NAMES.forEach((name, i) => {
      const a = play({ room: 0 }, FUN_BASE + i, 6)
      expect(a.every(Number.isFinite), name).toBe(true)
      expect(peak(a), `${name} is too quiet`).toBeGreaterThan(0.12)
      expect(peak(a), `${name} is too loud`).toBeLessThan(0.8)
      expect(peak(a, a.length - 2400), `${name} never stops`).toBeLessThan(1e-3)
    })
  })

  it('stays whole with every knob at either end, and with ten pads at once', () => {
    for (const end of [0, 1]) {
      const params: Record<string, number> = {}
      for (const d of fun.params) if (d.id !== 'one') params[d.id] = end ? d.max : d.min
      for (const i of [0, 10, 11, 23, 40, 44, 57]) {
        const a = play(params, FUN_BASE + i, 3)
        expect(a.every(Number.isFinite), FUN_NAMES[i]).toBe(true)
        expect(peak(a), FUN_NAMES[i]).toBeLessThanOrEqual(1.6)
      }
    }
    const dsp = fun.create(SR)
    for (const [k, v] of Object.entries(defaults(fun))) dsp.set(k, v)
    const L = new Float32Array(SR)
    const R = new Float32Array(SR)
    for (let i = 0; i < 14; i++) dsp.noteOn!(FUN_BASE + i * 4, 127)
    for (let i = 0; i < SR; i += 128) dsp.process(L, R, i, i + 128)
    expect(L.every(Number.isFinite)).toBe(true)
    expect(peak(L)).toBeLessThanOrEqual(1.6)
  })

  it('a sound that can be held lasts as long as the pad is down, and ends when it is let go', () => {
    expect(FUN_HELD.filter(Boolean).length).toBeGreaterThanOrEqual(8)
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
        dsp.noteOn!(FUN_BASE + 22, 100)
        for (let i = 0; i < SR; i += 128) dsp.process(L, new Float32Array(SR), i, i + 128)
        out.push(L)
      }
      return Math.abs(crossings(out[0]) - crossings(out[1]))
    }
    expect(twice(1)).toBeGreaterThan(5)
    expect(twice(0)).toBeLessThan(5)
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
    expect(funBoard(box)).toHaveLength(60)
    expect(funBoard(tune)).toBeNull()
    expect(funBoard(newPlugin('keys'))).toBeNull()
  })
  it('no key of a MIDI keyboard is dead', () => {
    for (let n = 0; n < 128; n++) {
      const got = playableNote(box, n)
      expect(got).toBeGreaterThanOrEqual(FUN_BASE)
      expect(got).toBeLessThan(FUN_BASE + 60)
      expect(playableNote(tune, n)).toBe(n)
    }
    expect(playableNote(box, 40)).toBe(40)
  })
  it('the typing keys play the pads of the group that is showing', () => {
    expect(typingNote(box, 'a', 'Horns')).toBe(FUN_BASE)
    expect(typingNote(box, 's', 'Body')).toBe(FUN_BASE + 11)
    expect(typingNote(box, 'a')).toBe(FUN_BASE)
    expect(typingNote(box, ';', 'Cartoon')).toBe(FUN_BASE + 59)
    // ten pads in a group: the eleventh key has nothing on it
    expect(typingNote(box, "'", 'Farm')).toBeNull()
    expect(typingNote(tune, 'a', 'Horns')).toBeUndefined()
  })
  it('is not moved up or down as a box, but is as a tune', () => {
    const t = instTrack('fun', undefined, 'Fun', 0)
    expect(movable(t)).toBe(false)
    t.inst!.params.one = 23
    expect(movable(t)).toBe(true)
  })
})
