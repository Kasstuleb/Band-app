import { beforeEach, describe, expect, it } from 'vitest'
import { addHand, cutHand } from '../src/core/hand'
import { midiClip, newProject, note } from '../src/core/factory'
import { splitClip } from '../src/core/ops'
import type { Note } from '../src/core/types'
import type { PluginDef, PluginDSP } from '../src/engine/plugin'
import { registerPlugin } from '../src/engine/registry'
import { makeEngine, probeTrack, render } from './helpers'

/** An instrument that writes down when it is touched, and when notes begin and end, in samples. */
let log: [sample: number, what: string, note: number, bend?: number, press?: number][] = []
class Touched implements PluginDSP {
  pos = 0
  set() {}
  noteOn(n: number) {
    log.push([this.pos, 'on', n])
  }
  noteOff(n: number) {
    log.push([this.pos, 'off', n])
  }
  touch(n: number, bend: number, press: number) {
    log.push([this.pos, 'touch', n, bend, press])
  }
  process(_L: Float32Array, _R: Float32Array, from: number, to: number) {
    this.pos += to - from
  }
}
registerPlugin({ id: 'touched', name: 'Touched', kind: 'inst', cat: 'Test', desc: '', params: [], presets: [], create: () => new Touched() } as PluginDef)

const song = (notes: Note[], loop = 0, len = 8) => {
  const p = newProject()
  p.bpm = 120
  p.metro = false
  const t = probeTrack('T')
  t.inst!.type = 'touched'
  const c = midiClip(0, len, notes)
  c.loop = loop
  t.clips = [c]
  p.tracks = [t]
  return { p, t }
}
const bent = (n: Note, hand: number[]) => ({ ...n, hand })
const touches = () => log.filter((e) => e[1] === 'touch')
/** within a block (3 ms) of a beat at 120 */
const at = (sample: number, beat: number) => expect(Math.abs(sample - beat * 24000)).toBeLessThanOrEqual(128)
beforeEach(() => void (log = []))

describe('what the hand did to a note', () => {
  it('is kept in few numbers: nothing for a straight note, one moment for one instant', () => {
    const h: number[] = []
    addHand(h, 0, 0, 1)
    expect(h).toEqual([])
    addHand(h, 0.5, 1, 1)
    addHand(h, 0.5, 1.5, 1)
    addHand(h, 0.75, 1.501, 1)
    addHand(h, 1, 0, 1)
    expect(h).toEqual([0.5, 1.5, 1, 1, 0, 1])
  })
  it('moves with the beginning of a note that is cut', () => {
    const n = bent(note(0, 2, 60), [0.2, 1, 1, 0.4, 2, 1, 1, 0, 1])
    cutHand(n, 0.5)
    expect(n.hand).toEqual([0, 2, 1, 0.5, 0, 1])
  })

  it('is played again in its time, after the note has begun', () => {
    const { p } = song([bent(note(1, 2, 60), [0, 0.5, 1, 1, 2, 0.7])])
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 24000 * 4)
    expect(log.map((e) => e[1])).toEqual(['on', 'touch', 'touch', 'off'])
    expect(touches().map((e) => e.slice(2))).toEqual([[60, 0.5, 1], [60, 2, 0.7]])
    at(touches()[0][0], 1)
    at(touches()[1][0], 2)
  })
  it('each time a region goes round, and not after Stop', () => {
    const { p } = song([bent(note(0, 1.5, 60), [0.5, 1, 1, 1, 0, 1])], 2)
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 24000 * 4 + 24000 * 0.75)
    expect(touches().length).toBe(5)
    engine.handle({ t: 'stop' })
    render(engine, 24000 * 4)
    expect(touches().length).toBe(5)
  })
  it('a fall belongs to the end of the note, also when the note was made shorter or longer', () => {
    for (const len of [0.5, 1, 3]) {
      log = []
      const { p } = song([bent(note(0, len, 60), [0.25, 1, 1, 1, 0, -1])])
      const { engine } = makeEngine(p)
      engine.handle({ t: 'play', beat: 0 })
      render(engine, 24000 * 4)
      const fall = touches().find((e) => e[4] === -1)!
      at(fall[0], len)
      expect(touches().length).toBe(2)
    }
  })
  it('goes with its note when the region is split', () => {
    const { p, t } = song([bent(note(1, 1, 60), [0.5, 1, 1]), bent(note(5, 1, 62), [0.5, 2, 1])])
    splitClip(p, t.clips[0].id, 4)
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    render(engine, 24000 * 8)
    expect(touches().map((e) => e.slice(2, 4))).toEqual([[60, 1], [62, 2]])
    at(touches()[1][0], 5.5)
  })
})
