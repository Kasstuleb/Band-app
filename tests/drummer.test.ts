import { getPlugin } from '../src/engine/registry'
import { describe, expect, it } from 'vitest'
import { applyDrummer, DRUMMER_DEFAULT, DRUMMER_GROUPS, DRUMMER_STYLES, drummerBar, drummerChain, drummerPart, drummerStyle, kitIsDrummers, type DrummerSettings } from '../src/core/drummer'
import { instTrack, midiClip, newProject, patternClip } from '../src/core/factory'

const hits = (lanes: number[][], lane?: number) => (lane === undefined ? lanes : [lanes[lane]]).reduce((a, l) => a + l.filter((v) => v > 0).length, 0)
const at = (lanes: number[][], lane: number) => lanes[lane].map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0)
const S = (over: Partial<DrummerSettings>): DrummerSettings => ({ ...DRUMMER_DEFAULT, ...over })

describe('the drummer', () => {
  it('every style is written properly: sixteen steps a row, digits and dots only', () => {
    expect(DRUMMER_STYLES.length).toBeGreaterThanOrEqual(14)
    expect(new Set(DRUMMER_STYLES.map((s) => s.id)).size).toBe(DRUMMER_STYLES.length)
    for (const st of DRUMMER_STYLES) {
      for (const [k, row] of Object.entries(st.g)) {
        expect(row.length, `${st.id}.${k}`).toBe(16)
        expect(/^[.1-9]+$/.test(row), `${st.id}.${k}`).toBe(true)
        expect('kscrhoby ag'.includes(k) || 'lmt'.includes(k), `${st.id}.${k}`).toBe(true)
      }
      expect(st.bpm).toBeGreaterThan(50)
    }
  })

  it('every style plays something at its simplest, and more as complexity goes up', () => {
    for (const st of DRUMMER_STYLES) {
      const simple = drummerBar(st, S({ style: st.id, complexity: 0 }), 16, 1)
      const busy = drummerBar(st, S({ style: st.id, complexity: 1 }), 16, 1)
      expect(hits(simple), st.id).toBeGreaterThanOrEqual(3)
      expect(hits(busy), st.id).toBeGreaterThan(hits(simple))
      // nothing is lost on the way up: every backbone hit is still there
      for (let l = 0; l < 12; l++) for (let i = 0; i < 16; i++) if (simple[l][i] && l !== 4) expect(busy[l][i] > 0, `${st.id} lane ${l} step ${i}`).toBe(true)
    }
  })

  it('knows its styles: rock has the snare on two and four, house a kick on every beat, one drop none on one', () => {
    const rock = drummerBar(drummerStyle('rock'), S({ style: 'rock', complexity: 0 }), 16, 1)
    expect(at(rock, 1)).toEqual([4, 12])
    expect(at(rock, 0)).toEqual([0, 8])
    expect(at(rock, 4)).toEqual([0, 2, 4, 6, 8, 10, 12, 14])
    const house = drummerBar(drummerStyle('house'), S({ style: 'house', complexity: 0 }), 16, 1)
    expect(at(house, 0)).toEqual([0, 4, 8, 12])
    expect(at(house, 5)).toEqual([2, 6, 10, 14])
    const drop = drummerBar(drummerStyle('reggae'), S({ style: 'reggae', complexity: 0.3 }), 16, 1)
    expect(at(drop, 0)).toEqual([8])
    const half = drummerBar(drummerStyle('halftime'), S({ style: 'halftime', complexity: 0 }), 16, 1)
    expect(at(half, 1)).toEqual([8])
  })

  it('louder means harder hits, and played softly a ballad uses the rim instead of the snare', () => {
    const st = drummerStyle('rock')
    const soft = drummerBar(st, S({ loudness: 0.1 }), 16, 1)
    const loud = drummerBar(st, S({ loudness: 1 }), 16, 1)
    expect(loud[1][4]).toBeGreaterThan(soft[1][4] + 40)
    expect(loud[0][0]).toBeLessThanOrEqual(127)
    expect(soft[4][0]).toBeGreaterThan(0)
    // hats lean on the beat
    expect(loud[4][0]).toBeGreaterThan(loud[4][2])
    const ballad = drummerStyle('ballad')
    const quiet = drummerBar(ballad, S({ style: 'ballad', loudness: 0.2 }), 16, 1)
    const strong = drummerBar(ballad, S({ style: 'ballad', loudness: 0.8 }), 16, 1)
    expect([hits(quiet, 1), hits(quiet, 3)]).toEqual([0, 1])
    expect([hits(strong, 1), hits(strong, 3)]).toEqual([1, 0])
  })

  it('the same settings give the same part; another take differs a little, not a lot', () => {
    const a = drummerPart(S({ style: 'funk', complexity: 0.5 }))
    const b = drummerPart(S({ style: 'funk', complexity: 0.5 }))
    expect(a).toEqual(b)
    const c = drummerPart(S({ style: 'funk', complexity: 0.5, seed: 2 }))
    expect(c.patterns).not.toEqual(a.patterns)
    // the backbone is the same in both takes
    expect(at(c.patterns[0], 1).filter((i) => i === 4 || i === 12)).toEqual([4, 12])
    expect(at(c.patterns[0], 0)[0]).toBe(0)
  })

  it('"Another take" always changes the groove you hear: in every style, at every setting of the pad', () => {
    const on = (lanes: number[][]) => JSON.stringify(lanes.map((l) => l.map((v) => (v > 0 ? 1 : 0))))
    for (const st of DRUMMER_STYLES) {
      for (const complexity of [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 0.9, 1]) {
        for (let seed = 1; seed <= 24; seed++) {
          const a = drummerPart(S({ style: st.id, complexity, seed }))
          const b = drummerPart(S({ style: st.id, complexity, seed: seed + 1 }))
          expect(on(b.patterns[0]), `${st.id} at ${complexity}, take ${seed} to ${seed + 1}`).not.toBe(on(a.patterns[0]))
          // and it stays the same beat: the backbone is untouched and only a few hits move
          const main = drummerBar(st, S({ style: st.id, complexity: 0, seed: 1 }), 16, 1)
          let moved = 0
          for (let l = 0; l < 12; l++)
            for (let i = 0; i < 16; i++) {
              if (!!a.patterns[0][l][i] !== !!b.patterns[0][l][i]) moved++
              if (main[l][i] && l !== 4) expect(b.patterns[0][l][i] > 0, `${st.id} backbone lane ${l} step ${i}`).toBe(true)
            }
          expect(moved, `${st.id} at ${complexity}`).toBeLessThanOrEqual(6)
        }
      }
    }
  })

  it('on a region shorter than eight bars the fill is still played: the order is written to fit the region', () => {
    // every starter song has a four-bar beat: the drummer used to give it the first half of an eight-bar order, and the fill never came
    const p = newProject()
    const d = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
    d.clips = [patternClip(0, 16, [0, 0, 0, 1])]
    p.tracks = [d]
    applyDrummer(p, d, S({ fills: 0.5 }))
    const clip = d.clips[0]
    if (clip.kind !== 'pattern') throw new Error('not a beat')
    expect(clip.len).toBe(16)
    expect(clip.chain).toEqual([3, 0, 1, 2])
    // the fill pattern really is a fill: its last beat differs from the groove's
    expect(d.patterns[2].lanes).not.toEqual(d.patterns[1].lanes)
    // with fills off there is none, at any length
    for (const bars of [1, 2, 3, 4, 6, 8, 12]) expect(drummerChain(bars, 0), `${bars} bars`).not.toContain(2)
    // with fills on, every length from two bars up ends on one, and the order is as long as the region
    for (const bars of [2, 3, 4, 5, 6, 8, 12, 16]) {
      const ch = drummerChain(bars, 0.5)
      expect(ch.length, `${bars} bars`).toBe(bars)
      expect(ch[bars - 1], `${bars} bars`).toBe(2)
    }
    expect(drummerChain(1, 0.5)).toEqual([0])
    expect(drummerChain(8, 0.5)).toEqual([3, 0, 0, 1, 0, 0, 1, 2])
    expect(drummerChain(8, 0.9)).toEqual([3, 0, 1, 2, 3, 0, 1, 2])
    expect(drummerChain(16, 0.5)).toEqual([3, 0, 0, 1, 0, 0, 1, 2, 3, 0, 0, 1, 0, 0, 1, 2])
  })

  it('a fill clears the end of the bar for the snare and toms, and the bar after it lands on a crash', () => {
    const part = drummerPart(S({ style: 'rock', complexity: 0.6, fills: 0.5 }))
    const [main, , fill, land] = part.patterns
    // last beat of the fill: no hats, a run on snare and toms
    for (let i = 12; i < 16; i++) expect(fill[4][i] + fill[5][i], `hat at ${i}`).toBe(0)
    expect(hits([fill[1].slice(12), fill[6].slice(12), fill[7].slice(12), fill[8].slice(12)])).toBeGreaterThanOrEqual(3)
    expect(hits(fill, 6) + hits(fill, 7) + hits(fill, 8)).toBeGreaterThan(0)
    // the first three beats of the fill bar are still the groove
    expect(at(fill, 1).includes(4)).toBe(true)
    expect(land[10][0]).toBeGreaterThan(0)
    expect(main[10][0]).toBe(0)
    expect(part.chain).toEqual([3, 0, 0, 1, 0, 0, 1, 2])
    // turned up: a long fill every four bars
    const many = drummerPart(S({ style: 'rock', complexity: 0.6, fills: 1 }))
    expect(many.chain).toEqual([3, 0, 1, 2, 3, 0, 1, 2])
    for (let i = 8; i < 16; i++) expect(many.patterns[2][4][i]).toBe(0)
    // turned off: no fill and no crash
    const none = drummerPart(S({ style: 'rock', fills: 0 }))
    expect(none.patterns[3][10][0]).toBe(0)
    expect(none.patterns[2]).toEqual(none.patterns[1])
  })

  it('writes patterns A to D, the swing and an eight-bar region onto a drum track, and loops a first part', () => {
    const p = newProject()
    const keys = instTrack('polysynth', 'Init Saw', 'Keys', 0)
    const d = instTrack('drums', 'Club Punch Kit', 'Drums', 1)
    p.tracks = [keys, d]
    p.loop = { on: false, start: 0, end: 16 }
    const id = applyDrummer(p, d, S({ style: 'boombap' }))
    expect(id).not.toBeNull()
    expect(d.patterns.length).toBe(4)
    expect(d.patterns.every((x) => x.steps === 16 && x.lanes.length === 12)).toBe(true)
    expect(d.swing).toBe(0.55)
    expect(d.drummer?.style).toBe('boombap')
    expect(d.clips.map((c) => [c.kind, c.start, c.len, c.kind === 'pattern' && c.chain.length])).toEqual([['pattern', 0, 32, 8]])
    expect(p.loop).toEqual({ on: true, start: 0, end: 32 })
    // changing the settings rewrites the patterns and keeps the one region
    const before = JSON.stringify(d.patterns[0].lanes)
    expect(applyDrummer(p, d, S({ style: 'house' }))).toBe(id)
    expect(d.clips.length).toBe(1)
    expect(JSON.stringify(d.patterns[0].lanes)).not.toBe(before)
    expect(d.swing).toBe(0)
    // it only writes on drum machines
    expect(applyDrummer(p, keys, S({}))).toBeNull()
    // and stays out of the way of notes drawn by hand at the start of the track
    const d2 = instTrack('drums', 'Club Punch Kit', 'Drums 2', 2)
    d2.clips = [midiClip(0, 4)]
    expect(applyDrummer(p, d2, S({}))).toBeNull()
    expect(d2.patterns[0].lanes[0][0]).toBeGreaterThan(0)
  })

  it('follows the time signature: twelve steps to a bar in three-four', () => {
    const p = newProject()
    p.sigNum = 3
    const d = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
    p.tracks = [d]
    applyDrummer(p, d, S({ style: 'pop' }))
    expect(d.patterns[0].steps).toBe(12)
    expect(d.patterns[0].lanes[0].length).toBe(12)
    expect(d.clips[0].len).toBe(24)
  })
  /** Which steps of a voice are played: x or a dot. */
  const row = (lane: number[]) => lane.map((v) => (v ? 'x' : '.')).join('')

  it('three-four is a bar of three: the last beat leads on into the next bar', () => {
    const { patterns } = drummerPart(S({ style: 'rock', complexity: 0.3 }), { num: 3, den: 4 })
    expect(row(patterns[0][0])).toBe('x...........')
    expect(row(patterns[0][1])).toBe('....x...x...')
    expect(row(patterns[0][4])).toBe('x.x.x.x.x.x.')
    // where the snare lands once a bar it still does, on the last beat
    expect(row(drummerPart(S({ style: 'halftime', complexity: 0 }), { num: 3, den: 4 }).patterns[0][1])).toBe('........x...')
  })

  it('six-eight is two beats of three eighths, with the snare on the second, in every style and at every setting', () => {
    const m = { num: 6, den: 8 }
    const rock = drummerPart(S({ style: 'rock', complexity: 0 }), m)
    expect(row(rock.patterns[0][0])).toBe('x...........')
    expect(row(rock.patterns[0][1])).toBe('......x.....')
    expect(row(rock.patterns[0][4])).toBe('x.x.x.x.x.x.')
    for (const st of DRUMMER_STYLES)
      for (const complexity of [0, 0.5, 1]) {
        const part = drummerPart(S({ style: st.id, complexity, loudness: 0.6 }), m)
        // three to a beat swings by itself
        expect(part.swing, st.id).toBe(0)
        for (const i of [0, 1]) {
          const at = (s: number) => part.patterns[i].reduce((a, l) => a + (l[s] ? 1 : 0), 0)
          expect(at(0), `${st.id} ${complexity} ${i}`).toBeGreaterThan(0)
          if (complexity > 0) expect(at(6), `${st.id} ${complexity} ${i}`).toBeGreaterThan(0)
        }
      }
    // the fill is the last beat, and longer with fills turned up
    const from = (lanes: number[][]) => Math.min(...[1, 6, 7, 8].flatMap((l) => lanes[l].flatMap((v, i) => (v && !(l === 1 && i === 0) ? [i] : []))))
    expect(from(drummerPart(S({ complexity: 0.6, fills: 0.5 }), m).patterns[2])).toBe(6)
    expect(drummerPart(S({}), { num: 12, den: 8 }).patterns[0][0].length).toBe(24)
  })

  it('a bar too short or too long for one pattern: the patterns still come round with the bars', () => {
    for (const [sigNum, sigDen, steps] of [[4, 4, 16], [3, 8, 12], [2, 8, 8], [3, 16, 9], [5, 4, 20], [7, 8, 14], [9, 4, 12], [12, 4, 24], [12, 2, 32], [7, 2, 8], [5, 32, 10]]) {
      const p = newProject()
      p.sigNum = sigNum
      p.sigDen = sigDen
      const d = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
      p.tracks = [d]
      applyDrummer(p, d, S({ style: 'rock' }))
      expect(d.patterns[0].steps, `${sigNum}/${sigDen}`).toBe(steps)
      const bar = (sigNum * 16) / sigDen
      expect(Math.min(bar % steps, steps % bar), `${sigNum}/${sigDen}`).toBe(0)
    }
  })

  it('any time signature a MIDI file may bring gives whole steps, and never stops the drummer', () => {
    for (let sigNum = 1; sigNum <= 33; sigNum++)
      for (const sigDen of [1, 2, 4, 8, 16, 32, 64]) {
        const p = newProject()
        p.sigNum = sigNum
        p.sigDen = sigDen
        const d = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
        p.tracks = [d]
        applyDrummer(p, d, S({ style: 'rock' }))
        expect(Number.isInteger(d.patterns[0].steps) && d.patterns[0].steps > 0, `${sigNum}/${sigDen}`).toBe(true)
        expect(d.patterns[0].lanes[0].length).toBe(d.patterns[0].steps)
      }
  })

  it('the kit is the drummer’s to change until the player picks one or turns a knob of it', () => {
    const d = instTrack('drums', undefined, 'Drums', 0)
    expect(kitIsDrummers(d)).toBe(true)
    const knob = Object.keys(d.inst!.params)[0]
    d.inst!.params[knob] += 0.1
    expect(kitIsDrummers(d)).toBe(false)
    const own = instTrack('drums', 'Club Punch Kit', 'Drums', 0)
    expect(kitIsDrummers(own)).toBe(false)
    own.drummer = S({ kit: 'Club Punch Kit' })
    expect(kitIsDrummers(own)).toBe(true)
  })

  it('has quiet styles as well as loud ones, each with a kit that exists, and plays softly when asked to', () => {
    const kits = new Set(getPlugin('drums')!.presets.map((k) => k.name))
    for (const st of DRUMMER_STYLES) {
      expect(DRUMMER_GROUPS, st.id).toContain(st.group)
      expect(kits.has(st.kit), `${st.id}: ${st.kit}`).toBe(true)
    }
    for (const g of DRUMMER_GROUPS) expect(DRUMMER_STYLES.filter((s) => s.group === g).length, g).toBeGreaterThanOrEqual(6)
    // the quiet ones are played on brushes or with a light hand, never on a drum machine
    for (const st of DRUMMER_STYLES.filter((s) => s.group === 'Quiet')) expect(st.kit).toMatch(/Brushes|Coffee/)
    // with Loudness at nothing the hardest hit is a soft one
    const soft = drummerBar(drummerStyle('ballad'), S({ style: 'ballad', loudness: 0 }), 16, 1)
    expect(Math.max(...soft.flat())).toBeLessThan(48)
    expect(Math.max(...drummerBar(drummerStyle('rock'), S({ loudness: 1 }), 16, 1).flat())).toBeGreaterThan(115)
  })
})
