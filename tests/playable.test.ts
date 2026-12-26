import { describe, expect, it } from 'vitest'
import { builtinAudio } from '../src/core/drumkit'
import { newPlugin } from '../src/core/factory'
import { playableNote, typingNote } from '../src/core/playable'
import { newZone, sliceEven, zonesOf } from '../src/core/sampler'
import type { PluginState } from '../src/core/types'

const pads = (n: number): PluginState => ({ ...newPlugin('sampler'), data: { zones: sliceEven(newZone('a', 'x', 4), n) } })

describe('a new sampler', () => {
  it('has a sound on every key, one that ships with the app', () => {
    const z = zonesOf(newPlugin('sampler').data)
    expect(z).toHaveLength(1)
    expect([z[0].lo, z[0].hi]).toEqual([0, 127])
    const shipped = Object.keys(import.meta.glob('../public/sounds/*.wav')).map((f) => './sounds/' + f.split('/').pop())
    expect(shipped).toContain(builtinAudio(z[0].audioId))
  })
})

describe('keys that have nothing on them', () => {
  it('leaves an instrument with a full keyboard alone', () => {
    for (const p of [newPlugin('keys'), newPlugin('sampler')]) for (let n = 0; n < 128; n++) expect(playableNote(p, n)).toBe(n)
  })
  it('plays a pad from every key of a MIDI keyboard, the same pad in every octave', () => {
    for (const count of [1, 4, 8, 13, 17]) {
      const p = pads(count)
      for (let n = 0; n < 128; n++) {
        const got = playableNote(p, n)
        expect(got).toBeGreaterThanOrEqual(36)
        expect(got).toBeLessThan(36 + count)
      }
      expect(playableNote(p, 36)).toBe(36)
      expect(playableNote(p, 72)).toBe(count > 12 ? 48 : 36)
    }
  })
  it('plays a drum from every key, and leaves the keys that have one as they are', () => {
    const p = newPlugin('drums')
    expect([36, 38, 42, 49, 70].map((n) => playableNote(p, n))).toEqual([36, 38, 42, 49, 70])
    expect(playableNote(p, 60)).toBe(48)
    expect(playableNote(p, 24)).toBe(36)
  })
  it('leaves an empty sampler alone', () => {
    expect(playableNote({ ...newPlugin('sampler'), data: { zones: [] } }, 60)).toBe(60)
  })
})

describe('the typing keys on pads', () => {
  it('go through the pads in order from A', () => {
    const p = pads(8)
    expect(['a', 's', 'd', 'k'].map((k) => typingNote(p, k))).toEqual([36, 37, 38, 43])
    expect(typingNote(p, 'p')).toBeNull()
  })
  it('are a piano when the sampler has one sound across the keys', () => {
    expect(typingNote(newPlugin('sampler'), 'a')).toBeUndefined()
  })
})
