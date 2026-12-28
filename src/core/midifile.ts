/** Standard MIDI files: write a song out, read one in. */
import { instTrack, midiClip, note } from './factory'
import { DRUM_NOTES, patternBeats, stepBeat } from './time'
import type { Project, Track } from './types'

const PPQ = 480

// ------------------------------------------------------------------ writing

class Bytes {
  a: number[] = []
  u8(v: number) {
    this.a.push(v & 255)
  }
  u16(v: number) {
    this.a.push((v >> 8) & 255, v & 255)
  }
  u32(v: number) {
    this.a.push((v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255)
  }
  str(s: string) {
    for (let i = 0; i < s.length; i++) this.a.push(s.charCodeAt(i) & 255)
  }
  /** variable-length quantity */
  vlq(v: number) {
    v = Math.max(0, Math.round(v))
    const out = [v & 127]
    while ((v >>= 7)) out.unshift((v & 127) | 128)
    this.a.push(...out)
  }
  text(type: number, s: string) {
    const b = new TextEncoder().encode(s)
    this.u8(0xff)
    this.u8(type)
    this.vlq(b.length)
    this.a.push(...b)
  }
}

interface Ev {
  tick: number
  /** 0 = note off first, then note on, at the same tick */
  order: number
  data: number[]
}

/** All notes a track plays on the timeline, in beats: regions, loops and drum patterns flattened. */
export function trackNotes(t: Track): { start: number; len: number; pitch: number; vel: number }[] {
  const out: { start: number; len: number; pitch: number; vel: number }[] = []
  for (const c of t.clips) {
    if (c.kind === 'midi') {
      const cycle = c.loop > 0 ? c.loop : c.len
      for (let k = 0; k * cycle < c.len - 1e-6; k++) {
        const end = Math.min(c.len, (k + 1) * cycle)
        for (const n of c.notes) {
          const s = k * cycle + n.start
          if (n.start >= cycle || s >= end - 1e-6) continue
          out.push({ start: c.start + s, len: Math.max(0.01, Math.min(n.len, end - s)), pitch: n.pitch, vel: n.vel })
        }
        if (c.loop <= 0) break
      }
    } else if (c.kind === 'pattern') {
      let at = -(c.phase ?? 0)
      const chain = c.chain.length ? c.chain : [0]
      for (let k = 0; at < c.len - 1e-6 && k < 4096; k++) {
        const p = t.patterns[chain[k % chain.length]]
        if (!p) break
        for (let v = 0; v < p.lanes.length; v++) {
          for (let s = 0; s < p.steps; s++) {
            const vel = p.lanes[v][s]
            if (!vel) continue
            const b = at + stepBeat(s, t.swing)
            if (b > -1e-6 && b < c.len - 1e-6) out.push({ start: c.start + b, len: 0.12, pitch: DRUM_NOTES[v] ?? 36, vel })
          }
        }
        at += patternBeats(p)
      }
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** The song's instrument tracks that have notes, as a type-1 Standard MIDI File. */
export function exportMidi(p: Project): Uint8Array {
  const chunks: number[][] = []
  // conductor track: name, tempo, time signature
  const c = new Bytes()
  c.vlq(0)
  c.text(3, p.name)
  c.vlq(0)
  c.u8(0xff)
  c.u8(0x51)
  c.u8(3)
  const us = Math.round(60000000 / p.bpm)
  c.u8(us >> 16)
  c.u8(us >> 8)
  c.u8(us)
  c.vlq(0)
  c.u8(0xff)
  c.u8(0x58)
  c.u8(4)
  c.u8(p.sigNum)
  c.u8(Math.round(Math.log2(p.sigDen)))
  c.u8(24)
  c.u8(8)
  c.vlq(0)
  c.u8(0xff)
  c.u8(0x2f)
  c.u8(0)
  chunks.push(c.a)

  let melodic = 0
  for (const t of p.tracks) {
    if (t.kind !== 'inst') continue
    const notes = trackNotes(t)
    if (!notes.length) continue
    const drums = t.inst?.type === 'drums'
    let ch = 9
    if (!drums) {
      ch = melodic % 15
      if (ch >= 9) ch++
      melodic++
    }
    const evs: Ev[] = []
    for (const n of notes) {
      const on = Math.round(n.start * PPQ)
      const off = Math.max(on + 1, Math.round((n.start + n.len) * PPQ))
      const pitch = Math.max(0, Math.min(127, n.pitch))
      evs.push({ tick: on, order: 1, data: [0x90 | ch, pitch, Math.max(1, Math.min(127, Math.round(n.vel)))] })
      evs.push({ tick: off, order: 0, data: [0x80 | ch, pitch, 0] })
    }
    evs.sort((a, b) => a.tick - b.tick || a.order - b.order)
    const b = new Bytes()
    b.vlq(0)
    b.text(3, t.name)
    let last = 0
    for (const e of evs) {
      b.vlq(e.tick - last)
      last = e.tick
      b.a.push(...e.data)
    }
    b.vlq(0)
    b.u8(0xff)
    b.u8(0x2f)
    b.u8(0)
    chunks.push(b.a)
  }

  const f = new Bytes()
  f.str('MThd')
  f.u32(6)
  f.u16(1)
  f.u16(chunks.length)
  f.u16(PPQ)
  for (const ch of chunks) {
    f.str('MTrk')
    f.u32(ch.length)
    for (let i = 0; i < ch.length; i++) f.a.push(ch[i])
  }
  return new Uint8Array(f.a)
}

// ------------------------------------------------------------------ reading

export interface MidiNote {
  /** beats (quarter notes) */
  start: number
  len: number
  pitch: number
  vel: number
}
export interface MidiTrack {
  name: string
  drums: boolean
  /** General MIDI program number, -1 if the file does not say */
  program: number
  notes: MidiNote[]
}
export interface MidiSong {
  name: string
  bpm: number
  sigNum: number
  sigDen: number
  tracks: MidiTrack[]
}

/** Read a Standard MIDI File (type 0 or 1). Throws if the data is not one. */
export function parseMidi(data: Uint8Array): MidiSong {
  let pos = 0
  const need = (n: number) => {
    if (pos + n > data.length) throw new Error('The MIDI file ends too early')
  }
  const u8 = () => (need(1), data[pos++])
  const u16 = () => (need(2), (data[pos++] << 8) | data[pos++])
  const u32 = () => (need(4), ((data[pos++] << 24) | (data[pos++] << 16) | (data[pos++] << 8) | data[pos++]) >>> 0)
  const tag = () => (need(4), String.fromCharCode(data[pos++], data[pos++], data[pos++], data[pos++]))
  const vlq = () => {
    let v = 0
    for (let i = 0; i < 4; i++) {
      const b = u8()
      v = (v << 7) | (b & 127)
      if (!(b & 128)) break
    }
    return v
  }
  if (tag() !== 'MThd') throw new Error('Not a MIDI file')
  const hlen = u32()
  u16() // format
  const ntrk = u16()
  const div = u16()
  pos += hlen - 6
  if (div & 0x8000) throw new Error('MIDI files timed in video frames are not supported')
  const ppq = div || 480

  const song: MidiSong = { name: '', bpm: 120, sigNum: 4, sigDen: 4, tracks: [] }
  let gotTempo = false
  let gotSig = false
  const dec = new TextDecoder()

  for (let t = 0; t < ntrk && pos < data.length; t++) {
    const id = tag()
    const size = u32()
    if (id !== 'MTrk') {
      // skip chunks we do not know
      pos += size
      t--
      continue
    }
    const end = pos + size
    let tick = 0
    let status = 0
    let name = ''
    // one output track per MIDI channel in this chunk (type-0 files put everything in one chunk)
    const byCh = new Map<number, MidiTrack>()
    const open = new Map<number, { tick: number; vel: number }[]>()
    const chTrack = (ch: number) => {
      let m = byCh.get(ch)
      if (!m) {
        m = { name: '', drums: ch === 9, program: -1, notes: [] }
        byCh.set(ch, m)
      }
      return m
    }
    const noteOff = (ch: number, pitch: number) => {
      const key = ch * 128 + pitch
      const st = open.get(key)
      const o = st?.shift()
      if (!o) return
      chTrack(ch).notes.push({ start: o.tick / ppq, len: Math.max(1 / 64, (tick - o.tick) / ppq), pitch, vel: o.vel })
    }
    while (pos < end && pos < data.length) {
      tick += vlq()
      let b = u8()
      if (b < 0x80) {
        // running status: this byte is data
        pos--
        b = status
      } else if (b < 0xf0) status = b
      const type = b & 0xf0
      const ch = b & 15
      if (b === 0xff) {
        const mt = u8()
        const len = vlq()
        need(len)
        if (mt === 0x51 && len === 3 && !gotTempo) {
          const us = (data[pos] << 16) | (data[pos + 1] << 8) | data[pos + 2]
          if (us > 0) song.bpm = Math.round((60000000 / us) * 100) / 100
          gotTempo = true
        } else if (mt === 0x58 && len >= 2 && !gotSig) {
          song.sigNum = data[pos] || 4
          song.sigDen = 1 << data[pos + 1]
          gotSig = true
        } else if (mt === 0x03 && !name) name = dec.decode(data.subarray(pos, pos + len)).trim()
        pos += len
        if (mt === 0x2f) break
      } else if (b === 0xf0 || b === 0xf7) {
        pos += vlq()
      } else if (type === 0x90) {
        const pitch = u8()
        const vel = u8()
        if (vel === 0) noteOff(ch, pitch)
        else {
          const key = ch * 128 + pitch
          let st = open.get(key)
          if (!st) open.set(key, (st = []))
          st.push({ tick, vel })
        }
      } else if (type === 0x80) {
        const pitch = u8()
        u8()
        noteOff(ch, pitch)
      } else if (type === 0xc0) {
        const m = chTrack(ch)
        const prog = u8()
        if (m.program < 0) m.program = prog
      } else if (type === 0xd0) u8()
      else if (type === 0xa0 || type === 0xb0 || type === 0xe0) {
        u8()
        u8()
      } else {
        // not a status byte we know and no running status to fall back on
        throw new Error('The MIDI file is damaged')
      }
    }
    // notes left hanging end where the track ends
    for (const [key, st] of open) for (const o of st) chTrack(key >> 7).notes.push({ start: o.tick / ppq, len: Math.max(1 / 64, (tick - o.tick) / ppq), pitch: key & 127, vel: o.vel })
    pos = end
    if (t === 0 && name && !song.name) song.name = name
    const made = [...byCh.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])
    for (const m of made) {
      if (!m.notes.length) continue
      m.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
      m.name = name && made.length === 1 ? name : m.drums ? 'Drums' : name ? `${name} ${song.tracks.length + 1}` : `Track ${song.tracks.length + 1}`
      song.tracks.push(m)
    }
  }
  if (![1, 2, 4, 8, 16].includes(song.sigDen) || song.sigNum < 1 || song.sigNum > 16) {
    song.sigNum = 4
    song.sigDen = 4
  }
  song.bpm = Math.min(300, Math.max(30, song.bpm))
  return song
}

/** General MIDI drum notes mapped onto the twelve voices of the drum machine. */
const GM_DRUM: Record<number, number> = {
  35: 36, 36: 36, 37: 37, 38: 38, 39: 39, 40: 38, 41: 41, 42: 42, 43: 41, 44: 42, 45: 45, 46: 46, 47: 45, 48: 48, 49: 49, 50: 48,
  51: 49, 52: 49, 53: 49, 54: 70, 55: 49, 56: 56, 57: 49, 59: 49, 69: 70, 70: 70, 82: 70,
}

/** Pick an instrument and sound for a General MIDI program number. */
function soundFor(program: number): [string, string | undefined] {
  if (program < 0) return ['polysynth', 'Soft Analog Keys']
  if (program < 6) return ['fm', '80s Electric Piano']
  if (program < 8) return ['fm', 'Digital Clav']
  if (program < 16) return ['fm', program === 12 || program === 13 ? 'Marimba' : 'Crystal Bells']
  if (program < 24) return ['organ', 'Jazz Trio']
  if (program < 32) return ['polysynth', 'Pluck Keys']
  if (program < 40) return ['polysynth', 'Round Analog Bass']
  if (program < 56) return ['strings', 'Classic String Ensemble']
  if (program < 72) return ['polysynth', 'Synth Brass']
  if (program < 88) return ['polysynth', 'Soft Sine Lead']
  if (program < 96) return ['polysynth', 'Warm Analog Pad']
  return ['polysynth', 'Soft Analog Keys']
}

/** Turn a parsed MIDI file into tracks, each with one region holding its notes. */
export function midiToTracks(song: MidiSong, firstIndex = 0): Track[] {
  const out: Track[] = []
  const bar = (song.sigNum * 4) / song.sigDen
  for (const m of song.tracks.slice(0, 32)) {
    const [type, preset] = m.drums ? ['drums', undefined] : soundFor(m.program)
    const t = instTrack(type, preset, m.name.slice(0, 32) || 'Track', firstIndex + out.length)
    let end = 0
    const notes = []
    for (const n of m.notes) {
      const pitch = m.drums ? GM_DRUM[n.pitch] : n.pitch
      if (pitch === undefined) continue
      notes.push(note(n.start, m.drums ? Math.min(n.len, 0.25) : n.len, pitch, n.vel))
      end = Math.max(end, n.start + n.len)
    }
    if (!notes.length) continue
    t.clips = [midiClip(0, Math.max(bar, Math.ceil(end / bar - 1e-6) * bar), notes, t.name)]
    out.push(t)
  }
  return out
}
