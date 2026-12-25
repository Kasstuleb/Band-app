import { describe, expect, it } from 'vitest'
import { assignKit, builtinAudio, drumNames, voiceFor } from '../src/core/drumkit'
import { DRUM_NOTES } from '../src/core/time'
import { drums } from '../src/engine/instruments/drums'
import { defaults, type AudioData } from '../src/engine/plugin'

const SR = 48000

function render(dsp: ReturnType<typeof drums.create>, frames: number): Float32Array {
  const L = new Float32Array(frames)
  const R = new Float32Array(frames)
  for (let i = 0; i < frames; i += 128) dsp.process(L, R, i, Math.min(frames, i + 128))
  return L
}
const peak = (a: Float32Array, from = 0, to = a.length) => {
  let m = 0
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(a[i]))
  return m
}

function make(params: Record<string, number> = {}) {
  const dsp = drums.create(SR)
  const p = { ...defaults(drums), ...params }
  for (const k of Object.keys(p)) dsp.set(k, p[k])
  return dsp
}

/** One second of a 1 kHz tone at 44.1 kHz: a "recording" that cannot be mistaken for a synthesized drum. */
function tone(seconds = 1, sr = 44100): AudioData {
  const ch = new Float32Array(Math.round(seconds * sr))
  for (let i = 0; i < ch.length; i++) ch[i] = Math.sin((2 * Math.PI * 1000 * i) / sr) * 0.8
  return { ch: [ch], sr }
}

describe('drum kits of recordings', () => {
  it('file names say which drum they are', () => {
    expect(voiceFor('Kick_01.wav')).toBe('kick')
    expect(voiceFor('BD-heavy.wav')).toBe('kick')
    expect(voiceFor('snare_rimshot.wav')).toBe('rim')
    expect(voiceFor('Snare Tight.aif')).toBe('snare')
    expect(voiceFor('HiHat_Closed.wav')).toBe('chat')
    expect(voiceFor('hihat open 2.wav')).toBe('ohat')
    expect(voiceFor('OpenHat.wav')).toBe('ohat')
    expect(voiceFor('HH Open.wav')).toBe('ohat')
    expect(voiceFor('HH_Cl.wav')).toBe('chat')
    expect(voiceFor('Oh yeah.wav')).toBe('ohat')
    expect(voiceFor('Floor Tom.wav')).toBe('ltom')
    expect(voiceFor('tom_hi.wav')).toBe('htom')
    expect(voiceFor('Rack Tom 2.wav')).toBe('mtom')
    expect(voiceFor('Crash 16.wav')).toBe('cym')
    expect(voiceFor('ride_bell.wav')).toBe('bell')
    expect(voiceFor('tambourine.wav')).toBe('shk')
    expect(voiceFor('handclap.flac')).toBe('clap')
    expect(voiceFor('zzz.wav')).toBeNull()
  })

  it('files are shared out: named ones to their drum, the rest to the drums left over', () => {
    const plan = assignKit(['pack/snare a.wav', 'pack/snare b.wav', 'pack/kick.wav', 'pack/weird.wav'])
    const by = Object.fromEntries(plan.map((x) => [x.voice, x.file]))
    expect(by.kick).toBe('pack/kick.wav')
    expect(by.snare).toBe('pack/snare a.wav')
    // the second snare and the unnamed sound take the first free pads
    expect(by.clap).toBe('pack/snare b.wav')
    expect(by.rim).toBe('pack/weird.wav')
    // more files than drums: twelve are placed
    expect(assignKit(Array.from({ length: 20 }, (_, i) => `s${i}.wav`)).length).toBe(12)
  })

  it('a kit can rename its drums, and built-in audio says where it is', () => {
    const names = drumNames({ names: { bell: 'Ride' } })
    expect(names[9]).toBe('Ride')
    expect(names[0]).toBe('Kick')
    expect(drumNames(undefined)[9]).toBe('Cowbell')
    expect(builtinAudio('kit-kick-24')).toBe('./kits/kick-24.wav')
    expect(builtinAudio('abc123')).toBeNull()
  })

  it('every recorded kit names files that are shipped', () => {
    const shipped = new Set(Object.keys(import.meta.glob('../public/kits/*.wav')).map((f) => './kits/' + f.split('/').pop()))
    expect(shipped.size).toBeGreaterThan(10)
    for (const p of drums.presets) {
      const samples = (p.data as { samples?: Record<string, { audioId: string }> } | undefined)?.samples ?? {}
      for (const s of Object.values(samples)) expect(shipped.has(builtinAudio(s.audioId)!), `${p.name}: ${s.audioId}`).toBe(true)
    }
    expect(drums.presets.filter((p) => p.cat === 'Recorded').length).toBeGreaterThanOrEqual(4)
    expect(drums.presets.length).toBeGreaterThanOrEqual(20)
  })

  it('a drum with a recording plays the recording; the others stay synthesized', () => {
    const dsp = make()
    const pool = new Map<string, AudioData>([['a', tone()]])
    dsp.data!({ samples: { snare: { audioId: 'a' } } }, pool)
    dsp.noteOn!(DRUM_NOTES[1], 127)
    const out = render(dsp, SR)
    // the tone is still going strong after 0.8 s; a synthesized snare has long gone
    expect(peak(out, SR * 0.8, SR * 0.85)).toBeGreaterThan(0.1)
    // played at the file's own speed: about 1000 cycles in the second
    let cross = 0
    for (let i = 4800; i < 9600; i++) if (out[i - 1] <= 0 && out[i] > 0) cross++
    expect(cross).toBeGreaterThan(98)
    expect(cross).toBeLessThan(102)
    const kick = make({ kick_decay: 0 })
    kick.data!({ samples: { snare: { audioId: 'a' } } }, pool)
    kick.noteOn!(DRUM_NOTES[0], 127)
    const k = render(kick, SR)
    expect(peak(k, 0, 4800)).toBeGreaterThan(0.1)
    expect(peak(k, SR * 0.9, SR)).toBeLessThan(0.02)
  })

  it('Decay cuts a recording short, Tune changes its pitch, and a closed hat ends the open one', () => {
    const pool = new Map<string, AudioData>([['a', tone(2)]])
    const short = make({ snare_decay: 0.1 })
    short.data!({ samples: { snare: { audioId: 'a' } } }, pool)
    short.noteOn!(DRUM_NOTES[1], 127)
    expect(peak(render(short, SR), SR * 0.5, SR * 0.6)).toBeLessThan(0.005)

    const up = make({ snare_tune: 12 })
    up.data!({ samples: { snare: { audioId: 'a' } } }, pool)
    up.noteOn!(DRUM_NOTES[1], 127)
    const o = render(up, SR / 2)
    let cross = 0
    for (let i = 4800; i < 9600; i++) if (o[i - 1] <= 0 && o[i] > 0) cross++
    expect(cross).toBeGreaterThan(196)
    expect(cross).toBeLessThan(204)

    const hats = make()
    hats.data!({ samples: { ohat: { audioId: 'a' }, chat: { audioId: 'a' } } }, pool)
    hats.noteOn!(DRUM_NOTES[5], 127)
    render(hats, 4800)
    hats.set('chat_lvl', 0)
    hats.noteOn!(DRUM_NOTES[4], 127)
    const after = render(hats, SR / 2)
    expect(peak(after, SR * 0.2, SR * 0.3)).toBeLessThan(0.005)
  })

  it('a kit whose audio has not arrived yet falls back to the synthesized drum, and takes the recording when it comes', () => {
    const dsp = make()
    const pool = new Map<string, AudioData>()
    dsp.data!({ samples: { kick: { audioId: 'late' } } }, pool)
    dsp.noteOn!(DRUM_NOTES[0], 127)
    expect(peak(render(dsp, 4800))).toBeGreaterThan(0.1)
    pool.set('late', tone())
    dsp.data!({ samples: { kick: { audioId: 'late' } } }, pool)
    dsp.noteOn!(DRUM_NOTES[0], 127)
    const out = render(dsp, SR)
    expect(peak(out, SR * 0.8, SR * 0.85)).toBeGreaterThan(0.1)
  })
})
