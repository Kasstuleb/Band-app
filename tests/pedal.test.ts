import { describe, expect, it } from 'vitest'
import { Pedal } from '../src/core/pedal'

/** A pedal wired to a list of what it let go of, and what it says is still sounding. */
function rig() {
  const offs: string[] = []
  const p = new Pedal((track, note) => offs.push(`${track}:${note}`))
  return { p, offs }
}

describe('the sustain pedal', () => {
  it('holds notes while it is down and lets them all go when it comes up', () => {
    const { p, offs } = rig()
    p.pedal(127)
    p.noteOn('a', 60)
    p.noteOn('a', 64)
    p.noteOff(60, 'a')
    p.noteOff(64, 'a')
    expect(offs).toEqual([])
    expect(p.sounding()).toBe(2)
    p.pedal(0)
    expect(offs.sort()).toEqual(['a:60', 'a:64'])
    expect(p.sounding()).toBe(0)
  })

  it('without the pedal a key that comes up stops its note at once', () => {
    const { p, offs } = rig()
    p.noteOn('a', 60)
    p.noteOff(60, 'a')
    expect(offs).toEqual(['a:60'])
  })

  it('a key still held when the pedal comes up keeps sounding until the key comes up', () => {
    const { p, offs } = rig()
    p.pedal(127)
    p.noteOn('a', 60)
    p.pedal(0)
    expect(offs).toEqual([])
    p.noteOff(60, 'a')
    expect(offs).toEqual(['a:60'])
  })

  it('a note held by the pedal on one track is let go on that track, even after the same key was played on another', () => {
    const { p, offs } = rig()
    p.pedal(127)
    p.noteOn('a', 60)
    p.noteOff(60, 'a')
    // the player picks another track and plays the same key
    p.noteOn('b', 60)
    p.noteOff(60, 'b')
    p.pedal(0)
    expect(offs.sort()).toEqual(['a:60', 'b:60'])
  })

  it('letting go by hand stops everything and lifts the pedal: the way out when the pedal-up message never came', () => {
    const { p, offs } = rig()
    p.pedal(127)
    p.noteOn('a', 60)
    p.noteOff(60, 'a')
    p.noteOn('a', 62) // this key is still down
    // the keyboard is unplugged, or the iPad goes to sleep: no pedal-up and no key-up will ever arrive
    p.release()
    expect(offs.sort()).toEqual(['a:60', 'a:62'])
    expect(p.down).toBe(false)
    // and what is played afterwards behaves normally
    offs.length = 0
    p.noteOn('a', 65)
    p.noteOff(65, 'a')
    expect(offs).toEqual(['a:65'])
  })

  it('a pedal wired the other way round can be flipped', () => {
    const { p, offs } = rig()
    p.flipped = true
    p.pedal(127) // at rest, this pedal says 127
    p.noteOn('a', 60)
    p.noteOff(60, 'a')
    expect(offs).toEqual(['a:60'])
    p.pedal(0) // pressed
    p.noteOn('a', 62)
    p.noteOff(62, 'a')
    expect(offs).toEqual(['a:60'])
    p.pedal(127) // let go
    expect(offs).toEqual(['a:60', 'a:62'])
  })

  it('a pedal that says "down" before anything else, and never "up", is spotted as the wrong way round', () => {
    const { p } = rig()
    // a pedal plugged in after the keyboard was switched on rests at 127: the first thing it ever says is "up" in its own terms
    expect(p.suspect).toBe(false)
    p.pedal(0)
    expect(p.suspect).toBe(true)
    // a normal pedal says 127 first
    const q = rig().p
    q.pedal(127)
    expect(q.suspect).toBe(false)
    q.pedal(0)
    expect(q.suspect).toBe(false)
  })

  it('a key-up for a note that was never seen going down is passed on to the track given', () => {
    const { p, offs } = rig()
    p.noteOff(60, 'a')
    expect(offs).toEqual(['a:60'])
  })
})
