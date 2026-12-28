/**
 * Jamming: one song open on two (or a few) devices at once. One person starts a jam and gets a short code; the
 * others type it in. From then on every edit, every Play and Stop and every note played travels straight from
 * device to device. Nothing of the song is kept anywhere but on the devices themselves: the only thing that goes
 * through a server is the two devices finding each other.
 */
import { host } from '../audio/host'
import { builtinAudio } from '../core/drumkit'
import { apply, diff, fingerprint, shared, type Op } from '../core/sync'
import type { Project } from '../core/types'
import { getAudio, putAudio } from './audiostore'
import { flushSave } from './projects'
import { store } from './store'
import { ui } from './ui'

type Msg =
  | { t: 'hello'; v: number }
  | { t: 'song'; project: Project; playing: boolean; beat: number; at: number }
  | { t: 'ops'; ops: Op[] }
  | { t: 'need'; ids: string[] }
  | { t: 'audio'; id: string; i: number; n: number; type: string; data: ArrayBuffer }
  | { t: 'noaudio'; id: string }
  | { t: 'play'; beat: number; at: number }
  | { t: 'stop'; beat: number }
  | { t: 'seek'; beat: number; at: number }
  | { t: 'note'; track: string; note: number; vel: number; on: boolean }
  | { t: 'ping'; t0: number }
  | { t: 'pong'; t0: number; th: number }
  | { t: 'mark'; mark: string }
  | { t: 'at'; track: string | null }
  | { t: 'full' }
  | { t: 'bye' }

/** One open line to another device. */
export interface Line {
  send(m: unknown): void
  close(): void
}
/** A way for devices to find each other by code and open lines. */
export interface Meeting {
  /** Wait for others under this code. */
  hostRoom(code: string, on: LineEvents): Promise<() => void>
  /** Open a line to whoever is waiting under this code. */
  join(code: string, on: LineEvents): Promise<() => void>
}
export interface LineEvents {
  open(line: Line): void
  message(line: Line, m: unknown): void
  close(line: Line): void
  /** The meeting itself failed: no such code, no network. */
  error(why: 'none' | 'taken' | 'network'): void
}

const VERSION = 1
const MAX_GUESTS = 4
const CHUNK = 15_000
/** Letters and digits that cannot be mistaken for each other when read out across a room. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function newCode(): string {
  const r = new Uint32Array(5)
  crypto.getRandomValues(r)
  return [...r].map((x) => ALPHABET[x % ALPHABET.length]).join('')
}
/** What was typed, as a code: capitals, without spaces, with the look-alikes put right. */
export const tidyCode = (s: string) =>
  [...s.toUpperCase()]
    .filter((c) => ALPHABET.includes(c))
    .join('')
    .slice(0, 5)

class Jam {
  role: 'host' | 'guest' | null = null
  code = ''
  private lines = new Set<Line>()
  private leave: (() => void) | null = null
  /** the song as the others last heard of it */
  private sent: Project | null = null
  private timer = 0
  private unsub: (() => void) | null = null
  private beat = 0
  /** host clock minus this device's clock, in ms (0 on the host) */
  private offset = 0
  private bestTrip = Infinity
  private tick = 0
  /** audio asked for and not here yet */
  private wanted = new Set<string>()
  /** audio others asked this device for before it had it: id -> who */
  private owed = new Map<string, Set<Line>>()
  private parts = new Map<string, { n: number; got: number; data: ArrayBuffer[]; type: string }>()
  private misses = 0
  private lastEdit = 0
  private lastSel: string | null = null

  private now = () => Date.now() + this.offset

  private say(m: Msg, only?: Line, except?: Line) {
    if (only) return only.send(m)
    for (const l of this.lines) if (l !== except) l.send(m)
  }

  private events(): LineEvents {
    return {
      open: (line) => {
        if (this.role === 'host') {
          if (this.lines.size >= MAX_GUESTS) {
            line.send({ t: 'full' } satisfies Msg)
            line.close()
            return
          }
          this.lines.add(line)
          // the newcomer gets the song as it is this moment
          this.flush()
          this.say({ t: 'song', project: shared(store.project), playing: host.playing, beat: host.now(), at: this.now() }, line)
          this.people()
          ui.toast('Someone joined your jam')
        } else {
          this.lines.add(line)
          line.send({ t: 'hello', v: VERSION } satisfies Msg)
          for (let i = 0; i < 5; i++) window.setTimeout(() => this.say({ t: 'ping', t0: Date.now() }), i * 250)
        }
      },
      message: (line, m) => this.got(line, m as Msg),
      close: (line) => {
        if (!this.lines.delete(line)) return
        host.jamHush()
        for (const set of this.owed.values()) set.delete(line)
        if (this.role === 'guest') {
          this.end()
          ui.toast('The jam has ended. The song stays on this device.', 5000)
        } else {
          this.people()
          ui.toast('Someone left your jam')
        }
      },
      error: (why) => {
        const role = this.role
        this.end()
        ui.toast(
          why === 'none'
            ? 'No jam with that code. Check the code, and that the other device still has the jam open.'
            : why === 'taken'
              ? 'That code is in use. Start the jam again for a new one.'
              : role === 'host'
                ? 'The jam could not be started: no connection to the meeting point. Both devices need the internet to find each other.'
                : 'The jam could not be reached. Both devices need the internet to find each other.',
          7000,
        )
      },
    }
  }

  private people() {
    ui.set({ jam: this.role ? { role: this.role, code: this.code, people: this.lines.size, state: this.role === 'guest' && !this.sent ? 'joining' : 'on' } : null })
  }

  /** Share the open song: others join with the code. */
  async start(meeting: Meeting): Promise<void> {
    if (this.role) return
    this.role = 'host'
    this.code = newCode()
    this.offset = 0
    ui.set({ jam: { role: 'host', code: this.code, people: 0, state: 'opening' } })
    this.leave = await meeting.hostRoom(this.code, this.events())
    if (this.role !== 'host') return void this.leave?.()
    this.watch()
    this.people()
  }

  /** Join someone's jam. The song that is open here is saved first, then theirs takes its place. */
  async join(meeting: Meeting, code: string): Promise<void> {
    if (this.role) return
    this.role = 'guest'
    this.code = code
    ui.set({ jam: { role: 'guest', code, people: 0, state: 'joining' } })
    try {
      await flushSave()
    } catch {
      /* it autosaves as you work */
    }
    this.leave = await meeting.join(code, this.events())
    if (this.role !== 'guest') this.leave?.()
  }

  /** Leave the jam. Everyone keeps the song as it stands. */
  end() {
    if (!this.role) return
    this.say({ t: 'bye' })
    for (const l of this.lines) l.close()
    this.lines.clear()
    this.leave?.()
    this.leave = null
    this.unsub?.()
    this.unsub = null
    window.clearTimeout(this.timer)
    window.clearInterval(this.tick)
    this.timer = 0
    host.jam = null
    host.jamHush()
    this.role = null
    this.sent = null
    this.wanted.clear()
    this.owed.clear()
    this.parts.clear()
    this.bestTrip = Infinity
    ui.set({ jam: null, jamTrack: null })
  }

  /** From here on, what happens on this device is passed on. */
  private watch() {
    this.sent = store.project
    this.unsub?.()
    this.unsub = store.subscribe(() => {
      this.lastEdit = Date.now()
      if (!this.timer) this.timer = window.setTimeout(() => this.flush(), 50)
    })
    host.jam = {
      transport: (kind, beat, wait) => {
        if (kind === 'play') this.say({ t: 'play', beat, at: this.now() + wait * 1000 })
        else if (kind === 'stop') this.say({ t: 'stop', beat })
        else this.say({ t: 'seek', beat, at: this.now() })
      },
      note: (track, note, vel, on) => this.say({ t: 'note', track, note, vel, on }),
    }
    window.clearInterval(this.tick)
    this.tick = window.setInterval(() => this.everySoOften(), 4000)
  }

  /** Send what has changed here since the last time. */
  private flush() {
    window.clearTimeout(this.timer)
    this.timer = 0
    if (!this.sent || this.sent === store.project) return
    const ops = diff(this.sent, store.project)
    this.sent = store.project
    if (ops.length) this.say({ t: 'ops', ops })
  }

  private everySoOften() {
    if (!this.lines.size) return
    if (this.role === 'guest') {
      this.say({ t: 'ping', t0: Date.now() })
      // when nothing has moved for a moment, check that both devices still have the same song
      if (this.sent && !this.timer && Date.now() - this.lastEdit > 2500) this.say({ t: 'mark', mark: fingerprint(store.project) })
    }
    const sel = ui.state.selTrack
    if (sel !== this.lastSel) {
      this.lastSel = sel
      this.say({ t: 'at', track: sel })
    }
    this.askForAudio()
  }

  /** Where the other device's Play has got to by now, given when it was pressed. */
  private caughtUp(beat: number, at: number): number {
    const p = store.project
    let b = beat + (Math.max(0, this.now() - at) / 1000) * (p.bpm / 60)
    if (p.loop.on && p.loop.end > p.loop.start + 0.01 && beat < p.loop.end && b >= p.loop.end) b = p.loop.start + ((b - p.loop.start) % (p.loop.end - p.loop.start))
    return b
  }

  private got(from: Line, m: Msg) {
    if (!this.lines.has(from)) return
    switch (m.t) {
      case 'hello':
        if (m.v !== VERSION) ui.toast('The other device has another version of MUSI. Update both, or the jam may go wrong.', 6000)
        break
      case 'full':
        this.end()
        ui.toast('That jam is full.')
        break
      case 'song': {
        // the song the jam is in: it opens here, as a song of this device from now on
        const mine = new Map(store.project.id === m.project.id ? store.project.tracks.map((t) => [t.id, t]) : [])
        const p: Project = { ...m.project, tracks: m.project.tracks.map((t) => ({ ...t, arm: mine.get(t.id)?.arm ?? false, monitor: mine.get(t.id)?.monitor ?? false })) }
        const first = !this.sent
        host.jam = null
        if (first) {
          host.stop()
          store.load(p)
          ui.set({ started: true, selTrack: p.tracks.find((t) => t.kind === 'inst')?.id ?? p.tracks[0]?.id ?? null, selClip: null })
          void host.start().catch(() => {})
        } else store.remote((d) => void Object.assign(d, p))
        this.watch()
        this.sent = store.project
        this.people()
        this.askForAudio()
        if (m.playing) window.setTimeout(() => host.jamPlay(this.caughtUp(m.beat, m.at)), 400)
        if (first) ui.toast('You are in the jam. Everything either of you does shows up on both devices.', 5000)
        break
      }
      case 'ops': {
        if (!this.sent) break
        // what was changed here and not sent yet goes first, so both sides apply things in the same order
        this.flush()
        store.remote((d) => void apply(d, m.ops))
        this.sent = store.project
        if (this.role === 'host') this.say(m, undefined, from)
        this.askForAudio()
        break
      }
      case 'mark': {
        if (this.role !== 'host' || this.timer || Date.now() - this.lastEdit < 2500) break
        if (fingerprint(store.project) === m.mark) this.misses = 0
        // out of step twice running (two edits crossed in a way that could not be merged): the host's song is the song
        else if (++this.misses >= 2) {
          this.misses = 0
          this.say({ t: 'song', project: shared(store.project), playing: false, beat: host.now(), at: this.now() }, from)
        }
        break
      }
      case 'play': {
        const wait = m.at - this.now()
        if (wait > 30) window.setTimeout(() => host.jamPlay(m.beat), wait)
        else host.jamPlay(this.caughtUp(m.beat, m.at))
        if (this.role === 'host') this.say(m, undefined, from)
        break
      }
      case 'stop':
        host.jamStop(m.beat)
        if (this.role === 'host') this.say(m, undefined, from)
        break
      case 'seek':
        host.jamSeek(host.playing ? this.caughtUp(m.beat, m.at) : m.beat)
        if (this.role === 'host') this.say(m, undefined, from)
        break
      case 'note':
        host.jamNote(m.track, m.note, m.vel, m.on)
        if (this.role === 'host') this.say(m, undefined, from)
        break
      case 'ping':
        this.say({ t: 'pong', t0: m.t0, th: Date.now() }, from)
        break
      case 'pong': {
        // the quickest round trip gives the best idea of how far apart the two clocks are
        const trip = Date.now() - m.t0
        if (trip < this.bestTrip) {
          this.bestTrip = trip
          this.offset = m.th + trip / 2 - Date.now()
        }
        break
      }
      case 'at':
        ui.set({ jamTrack: m.track })
        break
      case 'need':
        for (const id of m.ids) void this.sendAudio(id, from)
        break
      case 'noaudio':
        this.wanted.delete(m.id)
        break
      case 'audio':
        void this.takeAudio(m, from)
        break
      case 'bye':
        from.close()
        break
    }
  }

  /** Ask for recordings the song uses that are not on this device. */
  private async askForAudio() {
    if (!this.lines.size) return
    const ids: string[] = []
    for (const id of host.audioIds(store.project)) {
      if (this.wanted.has(id) || builtinAudio(id) || host.buffers.has(id)) continue
      if (await getAudio(id)) {
        host.gotAudio(id)
        continue
      }
      this.wanted.add(id)
      ids.push(id)
    }
    if (!ids.length) return
    // a guest asks the host; the host asks everyone, and whoever made the recording answers
    this.say({ t: 'need', ids })
  }

  private async sendAudio(id: string, to: Line) {
    const blob = await getAudio(id).catch(() => null)
    if (!blob) {
      // on its way here from another device: when it comes, it is passed on. Otherwise: ask again in a moment
      if (this.role === 'host' && this.wanted.has(id)) {
        let set = this.owed.get(id)
        if (!set) this.owed.set(id, (set = new Set()))
        set.add(to)
      } else this.say({ t: 'noaudio', id }, to)
      return
    }
    const data = await blob.arrayBuffer()
    const n = Math.max(1, Math.ceil(data.byteLength / CHUNK))
    for (let i = 0; i < n; i++) {
      if (!this.lines.has(to)) return
      this.say({ t: 'audio', id, i, n, type: blob.type, data: data.slice(i * CHUNK, (i + 1) * CHUNK) }, to)
      // a long recording goes in a steady stream, not all at once
      if (i % 24 === 23) await new Promise((r) => window.setTimeout(r, 20))
    }
  }

  private async takeAudio(m: Extract<Msg, { t: 'audio' }>, from: Line) {
    let part = this.parts.get(m.id)
    if (!part) this.parts.set(m.id, (part = { n: m.n, got: 0, data: [], type: m.type }))
    if (part.data[m.i]) return
    part.data[m.i] = m.data
    if (++part.got < part.n) return
    this.parts.delete(m.id)
    this.wanted.delete(m.id)
    const sound = new Blob(part.data, { type: part.type || 'audio/wav' })
    try {
      await putAudio(m.id, sound)
    } catch (err) {
      console.warn(err)
      ui.toast('There is no room left on this device to keep a recording from the jam. It plays for as long as the song is open.', 6000)
    }
    host.gotAudio(m.id, sound)
    const owed = this.owed.get(m.id)
    this.owed.delete(m.id)
    if (owed) for (const l of owed) if (l !== from) void this.sendAudio(m.id, l)
  }
}

export const jam = new Jam()

// ---------------------------------------------------------------- how devices find each other

/** Across the internet: PeerJS's public meeting point introduces the devices, which then talk directly (WebRTC). */
export const overInternet: Meeting = {
  async hostRoom(code, on) {
    const { Peer } = await import('peerjs')
    const peer = new Peer('musi-jam-' + code)
    const lines = new Map<unknown, Line>()
    peer.on('connection', (conn) => {
      const line: Line = { send: (m) => conn.open && conn.send(m), close: () => conn.close() }
      lines.set(conn, line)
      conn.on('open', () => on.open(line))
      conn.on('data', (d) => on.message(line, d))
      conn.on('close', () => on.close(line))
      conn.on('error', () => on.close(line))
    })
    peer.on('error', (e) => {
      const type = (e as { type?: string }).type
      if (type === 'unavailable-id') on.error('taken')
      else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed' || type === 'browser-incompatible') on.error('network')
    })
    // the meeting point drops out now and then; the lines that are open do not need it, new guests do
    peer.on('disconnected', () => !peer.destroyed && peer.reconnect())
    return () => peer.destroy()
  },
  async join(code, on) {
    const { Peer } = await import('peerjs')
    const peer = new Peer()
    let opened = false
    peer.on('open', () => {
      const conn = peer.connect('musi-jam-' + code, { reliable: true, serialization: 'binary' })
      const line: Line = { send: (m) => conn.open && conn.send(m), close: () => conn.close() }
      conn.on('open', () => {
        opened = true
        on.open(line)
      })
      conn.on('data', (d) => on.message(line, d))
      conn.on('close', () => on.close(line))
      conn.on('error', () => on.close(line))
      window.setTimeout(() => !opened && !peer.destroyed && on.error('none'), 12_000)
    })
    peer.on('error', (e) => {
      const type = (e as { type?: string }).type
      if (opened) return
      on.error(type === 'peer-unavailable' ? 'none' : 'network')
    })
    return () => peer.destroy()
  },
}

/**
 * Between windows of one browser, with no network at all. This is how the jam is tested end to end; it is also what
 * `?jam=here` in the address uses, for trying a jam out in two windows on one computer.
 */
export const betweenWindows: Meeting = {
  async hostRoom(code, on) {
    const ch = new BroadcastChannel('musi-jam-' + code)
    const lines = new Map<string, Line>()
    ch.onmessage = (e) => {
      const { from, to, kind, body } = e.data as { from: string; to: string; kind: 'open' | 'msg' | 'close'; body?: unknown }
      if (to !== 'host') return
      if (kind === 'open') {
        const line: Line = { send: (m) => ch.postMessage({ from: 'host', to: from, kind: 'msg', body: m }), close: () => (ch.postMessage({ from: 'host', to: from, kind: 'close' }), lines.delete(from), on.close(line)) }
        lines.set(from, line)
        ch.postMessage({ from: 'host', to: from, kind: 'open' })
        on.open(line)
      } else {
        const line = lines.get(from)
        if (!line) return
        if (kind === 'msg') on.message(line, body)
        else {
          lines.delete(from)
          on.close(line)
        }
      }
    }
    return () => {
      for (const id of lines.keys()) ch.postMessage({ from: 'host', to: id, kind: 'close' })
      ch.close()
    }
  },
  async join(code, on) {
    const ch = new BroadcastChannel('musi-jam-' + code)
    const me = Math.random().toString(36).slice(2)
    let open = false
    const line: Line = { send: (m) => ch.postMessage({ from: me, to: 'host', kind: 'msg', body: m }), close: () => (open && ch.postMessage({ from: me, to: 'host', kind: 'close' }), open && ((open = false), on.close(line))) }
    ch.onmessage = (e) => {
      const { to, kind, body } = e.data as { to: string; kind: 'open' | 'msg' | 'close'; body?: unknown }
      if (to !== me) return
      if (kind === 'open') {
        open = true
        on.open(line)
      } else if (kind === 'msg') on.message(line, body)
      else if (open) {
        open = false
        on.close(line)
      }
    }
    ch.postMessage({ from: me, to: 'host', kind: 'open' })
    window.setTimeout(() => !open && on.error('none'), 3000)
    return () => {
      if (open) ch.postMessage({ from: me, to: 'host', kind: 'close' })
      ch.close()
    }
  },
}

/** The way to meet that this page uses. */
export const meeting = (): Meeting => (new URLSearchParams(location.search).get('jam') === 'here' ? betweenWindows : overInternet)
