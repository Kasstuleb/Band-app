import { describe, expect, it } from 'vitest'
import { instTrack, midiClip, newPlugin, newProject, note } from '../src/core/factory'
import { defaults, type PluginDef } from '../src/engine/plugin'
import { effects, getPlugin } from '../src/engine/registry'
import { makeEngine, render } from './helpers'

const SR = 48000

/** Run a test signal through an effect. gen(i) gives the left input, genR the right (the same when left out). With `song`, the effect is told the song position before every block, as the engine does while playing. */
function run(def: PluginDef, params: Record<string, number>, seconds: number, gen: (i: number) => number, opts: { bpm?: number; genR?: (i: number) => number; song?: boolean } = {}) {
  const bpm = opts.bpm ?? 120
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  dsp.tempo?.(bpm)
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const bl = new Float32Array(128)
  const br = new Float32Array(128)
  for (let i = 0; i < n; i += 128) {
    const m = Math.min(128, n - i)
    for (let j = 0; j < m; j++) {
      bl[j] = gen(i + j)
      br[j] = (opts.genR ?? gen)(i + j)
    }
    if (opts.song) dsp.beat?.(((i / SR) * bpm) / 60)
    dsp.process(bl, br, 0, m)
    L.set(bl.subarray(0, m), i)
    R.set(br.subarray(0, m), i)
  }
  return { L, R }
}
const sec = (s: number) => Math.round(s * SR)
const peak = (b: Float32Array, from = 0, to = b.length) => {
  let p = 0
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(b[i]))
  return p
}
const rms = (b: Float32Array, from = 0, to = b.length) => {
  let s = 0
  for (let i = from; i < to; i++) s += b[i] * b[i]
  return Math.sqrt(s / (to - from))
}
const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12))
const sine = (hz: number, amp = 0.5) => (i: number) => Math.sin((2 * Math.PI * hz * i) / SR) * amp
const burst = (hz: number, onSec: number, amp = 0.5) => (i: number) => (i < onSec * SR ? Math.sin((2 * Math.PI * hz * i) / SR) * amp : 0)
/** Level of one frequency in a stretch of a buffer. */
function tone(b: Float32Array, hz: number, from: number, to: number) {
  let re = 0
  let im = 0
  for (let i = from; i < to; i++) {
    re += b[i] * Math.cos((2 * Math.PI * hz * i) / SR)
    im += b[i] * Math.sin((2 * Math.PI * hz * i) / SR)
  }
  return (2 * Math.sqrt(re * re + im * im)) / (to - from)
}
const the = (id: string) => getPlugin(id)!

describe('the new effects', () => {
  it('are all there', () => {
    const ids = effects().map((e) => e.id)
    for (const id of ['hall', 'filter', 'pump', 'stereo', 'tape', 'punch']) expect(ids, id).toContain(id)
  })

  it('hall reverb: the tail falls 60 dB in about the time the Decay knob says', () => {
    for (const decay of [1.2, 3]) {
      const { L } = run(the('hall'), { decay, mix: 1, early: 0, predelay: 0, damping: 16000, lowcut: 20 }, decay + 1, burst(1000, 0.05))
      const a = db(rms(L, sec(0.3), sec(0.5)))
      const b = db(rms(L, sec(0.3 + decay / 2), sec(0.5 + decay / 2)))
      // half the decay time on, the level should be 30 dB down
      expect(a - b, `decay ${decay}`).toBeGreaterThan(24)
      expect(a - b, `decay ${decay}`).toBeLessThan(36)
    }
  })

  it('hall reverb: a bigger room spreads the echoes, damping darkens the tail, and the two sides differ', () => {
    const def = the('hall')
    const bright = run(def, { decay: 2, mix: 1, damping: 16000 }, 2, burst(6000, 0.05))
    const dark = run(def, { decay: 2, mix: 1, damping: 1500 }, 2, burst(6000, 0.05))
    expect(rms(bright.L, sec(0.8), sec(1.2))).toBeGreaterThan(rms(dark.L, sec(0.8), sec(1.2)) * 4)
    let diff = 0
    for (let i = sec(0.3); i < sec(0.8); i++) diff += Math.abs(bright.L[i] - bright.R[i])
    expect(diff).toBeGreaterThan(0.1)
    // with the mix at nothing the sound passes untouched
    const dry = run(def, { mix: 0 }, 0.5, sine(440))
    for (let i = 0; i < dry.L.length; i += 97) expect(dry.L[i]).toBeCloseTo(sine(440)(i), 6)
    // pre-delay: nothing comes back before it has passed
    const late = run(def, { mix: 1, predelay: 100, early: 1 }, 0.5, (i) => (i < 24 ? 1 : 0))
    expect(peak(late.L, 0, sec(0.09))).toBeLessThan(1e-6)
    expect(peak(late.L, sec(0.1), sec(0.2))).toBeGreaterThan(0.01)
  })

  it('filter: low-pass, high-pass and band-pass do what they say', () => {
    const def = the('filter')
    const lvl = (params: Record<string, number>, hz: number) => rms(run(def, { res: 0, ...params }, 0.6, sine(hz, 0.3)).L, sec(0.3)) / (0.3 / Math.SQRT2)
    expect(lvl({ type: 0, cutoff: 500 }, 100)).toBeGreaterThan(0.8)
    expect(lvl({ type: 0, cutoff: 500 }, 5000)).toBeLessThan(0.05)
    expect(lvl({ type: 1, cutoff: 500 }, 5000)).toBeGreaterThan(0.8)
    expect(lvl({ type: 1, cutoff: 500 }, 50)).toBeLessThan(0.05)
    expect(lvl({ type: 2, cutoff: 1000 }, 1000)).toBeGreaterThan(lvl({ type: 2, cutoff: 1000 }, 100) * 4)
    expect(lvl({ type: 2, cutoff: 1000 }, 1000)).toBeGreaterThan(lvl({ type: 2, cutoff: 1000 }, 10000) * 4)
    // resonance lifts what sits at the cutoff
    expect(lvl({ type: 0, cutoff: 800, res: 0.8 }, 800)).toBeGreaterThan(lvl({ type: 0, cutoff: 800, res: 0 }, 800) * 2.5)
  })

  it('filter: playing harder opens it (the auto-wah), and "reverse" closes it', () => {
    const def = the('filter')
    const pass = (env: number, amp: number) => rms(run(def, { type: 0, cutoff: 300, res: 0.1, env, sens: 0.6 }, 0.6, sine(2500, amp)).L, sec(0.3)) / (amp / Math.SQRT2)
    expect(pass(1, 0.5)).toBeGreaterThan(pass(1, 0.005) * 8)
    expect(pass(0, 0.5)).toBeCloseTo(pass(0, 0.005), 2)
    const closing = (amp: number) => rms(run(def, { type: 0, cutoff: 4000, res: 0.1, env: -1, sens: 0.6 }, 0.6, sine(2500, amp)).L, sec(0.3)) / (amp / Math.SQRT2)
    expect(closing(0.5)).toBeLessThan(closing(0.005) / 4)
  })

  it('filter: a tempo sweep takes its place in the bar from the song, so it falls the same way every time', () => {
    const def = the('filter')
    // quarter-note sweep at 120 bpm: open on each beat, closed half way to the next
    const p = { type: 0, cutoff: 700, res: 0.1, depth: 0.8, sync: 4 }
    const a = run(def, p, 2, sine(3000, 0.3), { song: true })
    for (const beat of [1, 2, 3]) {
      const on = rms(a.L, sec(beat * 0.5 + 0.01), sec(beat * 0.5 + 0.04))
      const off = rms(a.L, sec(beat * 0.5 + 0.24), sec(beat * 0.5 + 0.27))
      expect(on, `beat ${beat}`).toBeGreaterThan(off * 5)
    }
  })

  it('pump: ducks right on the beat and is back before the next, in step with the song', () => {
    const def = the('pump')
    const { L } = run(def, { rate: 2, depth: 0.9, curve: 0.5, hold: 0.05 }, 2.2, sine(500, 0.5), { song: true })
    const full = 0.5 / Math.SQRT2
    for (const beat of [1, 2, 3]) {
      expect(rms(L, sec(beat * 0.5 + 0.01), sec(beat * 0.5 + 0.03)), `beat ${beat} down`).toBeLessThan(full * 0.25)
      expect(rms(L, sec(beat * 0.5 + 0.45), sec(beat * 0.5 + 0.49)), `beat ${beat} back`).toBeGreaterThan(full * 0.85)
    }
    // eighth notes duck twice a beat; an offset moves the duck to the off-beat
    const eighth = run(def, { rate: 3, depth: 0.9 }, 1.2, sine(500, 0.5), { song: true })
    expect(rms(eighth.L, sec(0.76), sec(0.78))).toBeLessThan(full * 0.3)
    const off = run(def, { rate: 2, depth: 0.9, offset: 0.5 }, 1.2, sine(500, 0.5), { song: true })
    expect(rms(off.L, sec(0.76), sec(0.78))).toBeLessThan(full * 0.3)
    expect(rms(off.L, sec(0.7), sec(0.74))).toBeGreaterThan(full * 0.8)
    // no depth, no change
    const none = run(def, { depth: 0 }, 0.5, sine(500, 0.5), { song: true })
    expect(rms(none.L, sec(0.1))).toBeCloseTo(full, 2)
  })

  it('pump: stays in step inside the engine, through a tempo other than 120', () => {
    const p = newProject()
    p.bpm = 100
    const t = instTrack('organ', 'Chapel Principal', 'Organ', 0)
    t.clips = [midiClip(0, 8, [note(0, 8, 60, 100)])]
    const fx = newPlugin('pump', 'Hard sidechain')
    t.fx = [fx]
    p.tracks = [t]
    const { engine } = makeEngine(p)
    engine.handle({ t: 'play', beat: 0 })
    const { L } = render(engine, sec(4))
    const beatSec = 0.6
    for (const beat of [2, 3, 4, 5]) {
      const down = rms(L, sec(beat * beatSec + 0.02), sec(beat * beatSec + 0.06))
      const back = rms(L, sec(beat * beatSec + 0.5), sec(beat * beatSec + 0.58))
      expect(back, `beat ${beat}`).toBeGreaterThan(down * 4)
    }
  })

  it('stereo tool: width, bass in the middle, balance, gain and swap', () => {
    const def = the('stereo')
    const l = sine(1000, 0.5)
    const r = sine(1500, 0.5)
    const mono = run(def, { width: 0 }, 0.3, l, { genR: r })
    for (let i = sec(0.1); i < sec(0.3); i += 61) expect(mono.L[i]).toBeCloseTo(mono.R[i], 6)
    const same = run(def, {}, 0.3, l, { genR: r })
    for (let i = sec(0.1); i < sec(0.3); i += 61) {
      expect(same.L[i]).toBeCloseTo(l(i), 5)
      expect(same.R[i]).toBeCloseTo(r(i), 5)
    }
    // wider: what differs between the sides is doubled
    const wide = run(def, { width: 2 }, 0.3, l, { genR: (i) => -l(i) })
    expect(rms(wide.L, sec(0.1))).toBeCloseTo((0.5 / Math.SQRT2) * 2, 2)
    // bass that is out of phase between the sides is brought to the middle (where it cancels), the highs are left
    const low = run(def, { monobass: 300 }, 0.5, sine(50, 0.5), { genR: (i) => -sine(50, 0.5)(i) })
    expect(rms(low.L, sec(0.3))).toBeLessThan(0.06)
    const high = run(def, { monobass: 300 }, 0.5, sine(4000, 0.5), { genR: (i) => -sine(4000, 0.5)(i) })
    expect(rms(high.L, sec(0.3))).toBeGreaterThan(0.33)
    const quiet = run(def, { gain: -6 }, 0.3, l)
    expect(rms(quiet.L, sec(0.1)) / (0.5 / Math.SQRT2)).toBeCloseTo(0.501, 2)
    const right = run(def, { balance: 1 }, 0.3, l)
    expect(rms(right.L, sec(0.1))).toBeLessThan(1e-4)
    expect(rms(right.R, sec(0.1))).toBeGreaterThan(0.3)
    const swap = run(def, { swap: 1 }, 0.3, l, { genR: () => 0 })
    expect(rms(swap.L, sec(0.1))).toBeLessThan(1e-6)
    expect(rms(swap.R, sec(0.1))).toBeGreaterThan(0.3)
  })

  it('tape machine: pushed harder it saturates, the top end rolls off, and it hisses only while something plays', () => {
    const def = the('tape')
    const clean = run(def, { drive: 0, wow: 0, flutter: 0, bump: 0, tone: 18000 }, 0.6, sine(300, 0.5))
    const hot = run(def, { drive: 1, wow: 0, flutter: 0, bump: 0, tone: 18000 }, 0.6, sine(300, 0.5))
    const third = (b: Float32Array) => tone(b, 900, sec(0.3), sec(0.6)) / tone(b, 300, sec(0.3), sec(0.6))
    expect(third(hot.L)).toBeGreaterThan(third(clean.L) * 5)
    expect(third(hot.L)).toBeGreaterThan(0.05)
    const dull = run(def, { drive: 0, wow: 0, flutter: 0, tone: 2500 }, 0.6, sine(9000, 0.3))
    const open = run(def, { drive: 0, wow: 0, flutter: 0, tone: 18000 }, 0.6, sine(9000, 0.3))
    expect(rms(open.L, sec(0.3))).toBeGreaterThan(rms(dull.L, sec(0.3)) * 4)
    // wow moves the pitch about: the same sine no longer lines up with a steady one
    const wob = run(def, { drive: 0, wow: 1, flutter: 0.5, tone: 18000 }, 3, sine(1000, 0.3))
    const still = run(def, { drive: 0, wow: 0, flutter: 0, tone: 18000 }, 3, sine(1000, 0.3))
    expect(tone(wob.L, 1000, sec(1), sec(3))).toBeLessThan(tone(still.L, 1000, sec(1), sec(3)) * 0.8)
    // hiss
    const hiss = run(def, { hiss: 1, drive: 0, wow: 0, flutter: 0 }, 12, burst(300, 1, 0.3))
    const none = run(def, { hiss: 0, drive: 0, wow: 0, flutter: 0 }, 12, burst(300, 1, 0.3))
    const diff = new Float32Array(sec(0.5))
    for (let i = 0; i < diff.length; i++) diff[i] = hiss.L[sec(0.3) + i] - none.L[sec(0.3) + i]
    expect(rms(diff)).toBeGreaterThan(0.002)
    expect(peak(hiss.L, sec(11))).toBeLessThan(1e-5)
  })

  it('transient shaper: Attack makes the hit stand out or sit back; Sustain lengthens or shortens the ring', () => {
    const def = the('punch')
    // a drum-like sound every half second: a quick hit that rings off
    const drum = (i: number) => {
      const t = (i % sec(0.5)) / SR
      return Math.sin(2 * Math.PI * 180 * t) * Math.exp(-t * 9) * 0.5 * (t < 0.002 ? t / 0.002 : 1)
    }
    const crest = (b: Float32Array) => peak(b, sec(1), sec(1.03)) / rms(b, sec(1.15), sec(1.4))
    const plain = run(def, { attack: 0, sustain: 0 }, 2, drum)
    const more = run(def, { attack: 1, sustain: 0 }, 2, drum)
    const less = run(def, { attack: -1, sustain: 0 }, 2, drum)
    for (let i = sec(1); i < sec(1.4); i += 53) expect(plain.L[i]).toBeCloseTo(drum(i), 4)
    expect(crest(more.L)).toBeGreaterThan(crest(plain.L) * 1.5)
    expect(crest(less.L)).toBeLessThan(crest(plain.L) * 0.75)
    const tail = (b: Float32Array) => rms(b, sec(1.15), sec(1.4))
    const long = run(def, { attack: 0, sustain: 1 }, 2, drum)
    const short = run(def, { attack: 0, sustain: -1 }, 2, drum)
    expect(tail(long.L)).toBeGreaterThan(tail(plain.L) * 1.5)
    expect(tail(short.L)).toBeLessThan(tail(plain.L) * 0.7)
    // it does not care how loud the sound is: a tenth of the level, the same shaping
    const quiet = run(def, { attack: 1, sustain: 0 }, 2, (i) => drum(i) * 0.1)
    expect(crest(quiet.L)).toBeCloseTo(crest(more.L), 0)
  })
})

describe('the amp, with twelve amps and nine cabinets', () => {
  const def = getPlugin('amp')!
  const models = def.params.find((p) => p.id === 'model')!.opts!
  const cabs = def.params.find((p) => p.id === 'cab')!.opts!
  it('keeps the old amps and cabinets where songs saved them', () => {
    expect(models.slice(0, 4)).toEqual(['Clean sparkle', 'Crunch', 'Lead stack', 'Bass tube'])
    expect(cabs.slice(0, 5)).toEqual(['1x12 open', '2x12', '4x12 closed', 'Bass 1x15', 'Direct (no cabinet)'])
    expect(models.length).toBe(12)
    expect(cabs.length).toBe(10)
    expect(def.presets.length).toBeGreaterThanOrEqual(20)
  })
  it('every amp sounds, and no two sound alike', () => {
    const chord = (i: number) => (sine(110, 0.2)(i) + sine(165, 0.15)(i) + sine(330, 0.1)(i)) * Math.min(1, i / 480)
    const prints: number[][] = []
    for (let m = 0; m < models.length; m++) {
      const { L } = run(def, { model: m, gain: 0.6, cab: 1 }, 0.7, chord)
      expect(rms(L, sec(0.3)), models[m]).toBeGreaterThan(0.01)
      expect(peak(L), models[m]).toBeLessThan(3)
      const total = rms(L, sec(0.3))
      prints.push([110, 220, 330, 550, 880, 1320, 2200, 3300].map((hz) => tone(L, hz, sec(0.3), sec(0.7)) / total))
    }
    for (let a = 0; a < prints.length; a++) {
      for (let b = a + 1; b < prints.length; b++) {
        let d = 0
        for (let k = 0; k < prints[a].length; k++) d += Math.abs(prints[a][k] - prints[b][k])
        expect(d, `${models[a]} and ${models[b]}`).toBeGreaterThan(0.05)
      }
    }
    // the high-gain amp distorts far more than the clean one at the same setting
    const odd = (m: number) => {
      const { L } = run(def, { model: m, gain: 0.5, cab: 4 }, 0.7, sine(220, 0.2))
      return tone(L, 660, sec(0.3), sec(0.7)) / tone(L, 220, sec(0.3), sec(0.7))
    }
    // (a third harmonic at a third of the fundamental is a square wave: as far as it goes)
    expect(odd(6)).toBeGreaterThan(0.25)
    expect(odd(0)).toBeLessThan(odd(6) / 2)
    expect(odd(7)).toBeLessThan(odd(6) / 2)
  })
  it('a stereo sound stays stereo: each side is played through an amp of its own', () => {
    for (const m of [0, 2, 7]) {
      const { L, R } = run(def, { model: m, gain: 0.4, cab: 1 }, 0.7, sine(220, 0.2), { genR: sine(330, 0.2) })
      expect(tone(L, 220, sec(0.3), sec(0.7)), models[m]).toBeGreaterThan(20 * tone(L, 330, sec(0.3), sec(0.7)))
      expect(tone(R, 330, sec(0.3), sec(0.7)), models[m]).toBeGreaterThan(20 * tone(R, 220, sec(0.3), sec(0.7)))
      // and each is exactly what it would be by itself
      const alone = run(def, { model: m, gain: 0.4, cab: 1 }, 0.7, sine(330, 0.2)).L
      let off = 0
      for (let i = 0; i < R.length; i++) off = Math.max(off, Math.abs(R[i] - alone[i]))
      expect(off, models[m]).toBeLessThan(1e-6)
    }
  })
  it('going from one sound in the middle to two sides, and back, makes no click', () => {
    // the right side turns quieter between one and two seconds, slowly enough not to step
    const less = (i: number) => 1 - 0.6 * Math.sin(Math.PI * Math.min(1, Math.max(0, i / SR - 1))) ** 2
    const { L, R } = run(def, { model: 2, gain: 0.3, cab: 2 }, 4, sine(110, 0.05), { genR: (i) => sine(110, 0.05)(i) * less(i) })
    const step = (b: Float32Array, from: number, to: number) => {
      let p = 0
      for (let i = from + 1; i < to; i++) p = Math.max(p, Math.abs(b[i] - b[i - 1]))
      return p
    }
    expect(step(R, sec(0.9), sec(4))).toBeLessThan(step(R, sec(0.5), sec(0.9)) * 1.05)
    expect(rms(R, sec(1.45), sec(1.55))).toBeLessThan(rms(L, sec(1.45), sec(1.55)) * 0.97)
    for (let i = sec(3.5); i < sec(4); i++) if (R[i] !== L[i]) throw new Error('not the same again at ' + i)
  })
  it('"Direct" is still no cabinet, and the three new cabinets are cabinets', () => {
    const top = (cab: number) => {
      const { L } = run(def, { model: 0, gain: 0.3, cab }, 0.6, sine(9000, 0.2))
      return rms(L, sec(0.3))
    }
    for (const cab of [0, 1, 2, 3, 5, 6, 7, 8, 9]) expect(top(4), cabs[cab]).toBeGreaterThan(top(cab) * 3)
    // the small practice speaker has no bottom end; the four-by-ten for bass has
    const low = (cab: number) => rms(run(def, { model: 7, gain: 0.3, cab }, 0.6, sine(70, 0.2)).L, sec(0.3))
    expect(low(6)).toBeGreaterThan(low(5) * 3)
  })
})


describe('pedals for guitar and bass', () => {
  it('distortion: clips much harder than it is driven, keeps a bass\'s lows clean, and Level sets the loudness', () => {
    const def = the('distortion')
    const odd = (params: Record<string, number>, hz = 220) => {
      const { L } = run(def, params, 0.7, sine(hz, 0.2))
      return tone(L, hz * 3, sec(0.3), sec(0.7)) / tone(L, hz, sec(0.3), sec(0.7))
    }
    expect(odd({ drive: 0.8 })).toBeGreaterThan(0.2)
    expect(odd({ drive: 0.8 })).toBeGreaterThan(odd({ drive: 0.05 }) * 1.5)
    // the bass kind: a low note comes through almost clean while a high one is distorted
    const low = run(def, { voice: 3, drive: 0.7 }, 0.7, sine(60, 0.3))
    expect(tone(low.L, 60, sec(0.3), sec(0.7))).toBeGreaterThan(0.25)
    expect(tone(low.L, 180, sec(0.3), sec(0.7)) / tone(low.L, 60, sec(0.3), sec(0.7))).toBeLessThan(0.12)
    expect(odd({ voice: 3, drive: 0.7 }, 800)).toBeGreaterThan(0.15)
    const quiet = run(def, { level: 0.2 }, 0.5, sine(220, 0.2))
    const loud = run(def, { level: 0.8 }, 0.5, sine(220, 0.2))
    expect(rms(loud.L, sec(0.3))).toBeGreaterThan(rms(quiet.L, sec(0.3)) * 8)
    // the kinds are different sounds
    const mid = (v: number) => {
      const { L } = run(def, { voice: v, drive: 0.7 }, 0.7, (i) => sine(110, 0.15)(i) + sine(165, 0.1)(i))
      return tone(L, 660, sec(0.3), sec(0.7)) / rms(L, sec(0.3))
    }
    expect(Math.abs(mid(0) - mid(1))).toBeGreaterThan(0.02)
  })

  it('octaver: a played note comes back an octave lower, two lower, and an octave higher', () => {
    const def = the('octaver')
    const at = (params: Record<string, number>, hz: number) => tone(run(def, { sub: 0, sub2: 0, up: 0, dry: 0, ...params }, 1, sine(220, 0.3)).L, hz, sec(0.4), sec(1))
    expect(at({ sub: 1 }, 110)).toBeGreaterThan(0.1)
    expect(at({ sub: 1 }, 110)).toBeGreaterThan(at({ sub: 1 }, 220) * 2)
    expect(at({ sub2: 1 }, 55)).toBeGreaterThan(0.05)
    expect(at({ up: 1 }, 440)).toBeGreaterThan(0.05)
    expect(at({ up: 1 }, 440)).toBeGreaterThan(at({ up: 1 }, 220) * 2)
    // with everything down but "your sound", the note passes as it is
    const plain = run(def, { sub: 0, sub2: 0, up: 0, dry: 1 }, 0.5, sine(220, 0.3))
    for (let i = sec(0.2); i < sec(0.5); i += 67) expect(plain.L[i]).toBeCloseTo(sine(220, 0.3)(i), 4)
    // a bass note too: low E an octave down is about 20 Hz of fundamental, so check the A string
    expect(tone(run(def, { sub: 1, dry: 0 }, 1.2, sine(55, 0.3)).L, 27.5, sec(0.5), sec(1.2))).toBeGreaterThan(0.05)
  })

  it('delay: repeats arrive on time, follow the tempo, bounce from side to side, and duck while you play', () => {
    const def = the('delay')
    const click = (i: number) => (i < 32 ? 1 : 0)
    const first = (b: Float32Array, from = sec(0.02)) => {
      let best = 0
      let at = 0
      for (let i = from; i < b.length; i++) if (Math.abs(b[i]) > best) (best = Math.abs(b[i])), (at = i)
      return at / SR
    }
    const free = run(def, { time: 300, feedback: 0, mix: 1, dark: 0 }, 1, click)
    expect(first(free.L)).toBeGreaterThan(0.295)
    expect(first(free.L)).toBeLessThan(0.305)
    const synced = run(def, { sync: 5, feedback: 0, mix: 1, dark: 0 }, 1, click, { bpm: 100 }) // an eighth at 100 bpm is 0.3 s
    expect(first(synced.L)).toBeGreaterThan(0.295)
    expect(first(synced.L)).toBeLessThan(0.305)
    // ping-pong: the first repeat on the left, the second on the right, the third on the left
    const pp = run(def, { time: 200, mode: 1, feedback: 0.7, mix: 1, dark: 0 }, 1, click)
    const side = (t: number) => [peak(pp.L, sec(t - 0.01), sec(t + 0.02)), peak(pp.R, sec(t - 0.01), sec(t + 0.02))]
    expect(side(0.2)[0]).toBeGreaterThan(side(0.2)[1] * 5)
    expect(side(0.4)[1]).toBeGreaterThan(side(0.4)[0] * 5)
    expect(side(0.6)[0]).toBeGreaterThan(side(0.6)[1] * 5)
    // each repeat is quieter than the last, and darker when asked
    expect(side(0.6)[0]).toBeLessThan(side(0.2)[0])
    // ducking: while the note sounds the repeats are held down, and come up when it stops
    const note = (i: number) => (i < sec(1) ? Math.sin((2 * Math.PI * 300 * i) / SR) * 0.4 : 0)
    const ducked = run(def, { time: 250, feedback: 0.5, mix: 0.5, duck: 1 }, 2, note)
    const open = run(def, { time: 250, feedback: 0.5, mix: 0.5, duck: 0 }, 2, note)
    const wet = (b: Float32Array, from: number, to: number) => {
      const d = new Float32Array(to - from)
      for (let i = from; i < to; i++) d[i - from] = b[i] - note(i)
      return rms(d, 0, d.length)
    }
    expect(wet(ducked.L, sec(0.6), sec(0.9))).toBeLessThan(wet(open.L, sec(0.6), sec(0.9)) * 0.3)
    expect(rms(ducked.L, sec(1.15), sec(1.3))).toBeGreaterThan(0.01)
    // at no mix the sound is untouched
    const dry = run(def, { mix: 0 }, 0.3, sine(440))
    for (let i = 0; i < dry.L.length; i += 89) expect(dry.L[i]).toBeCloseTo(sine(440)(i), 6)
  })
})
