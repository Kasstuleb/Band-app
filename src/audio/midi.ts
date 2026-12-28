/** Web MIDI input. Optional: where the API is missing (Safari, iPad, iPhone) the app says so and the other ways of playing carry on. */
import { fromNorm } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { faderToGain } from '../core/time'
import { store } from '../state/store'
import { newPlugin } from '../core/factory'
import { claudeRuntime, local } from '../state/claude'
import { ui } from '../state/ui'
import { Pedal } from '../core/pedal'
import { playableNote } from '../core/playable'
import { host } from './host'

/** The sustain pedal: which notes it holds, and on which track. */
const pedal = new Pedal((track, note) => host.noteOff(track, note))
pedal.flipped = local.get('band.pedalFlip') === '1'
if (pedal.flipped) ui.set({ pedalFlip: true })
let seenAt = 0
/** key held on the MIDI keyboard -> the note it started, which is another one where the instrument has no sound on that key */
const started = new Map<number, number>()

const showPedal = () => ui.set({ pedal: pedal.down, pedalSuspect: pedal.suspect && pedal.down, pedalFlip: pedal.flipped })

/**
 * Let go of the pedal and of every note a MIDI keyboard is holding. The
 * message that says "pedal up" or "key up" can go missing: the keyboard is
 * unplugged, a Bluetooth link drops, the tablet goes to sleep. So this runs
 * whenever that may have happened, and when Stop is pressed.
 */
export function releasePedal() {
  pedal.release()
  showPedal()
}

/** For a pedal wired the other way round (it holds when it is up). Remembered on this device. */
export function flipPedal(flipped: boolean) {
  pedal.flip(flipped)
  local.set('band.pedalFlip', flipped ? '1' : '0')
  showPedal()
}

/** The track a keyboard plays: the selected instrument, or failing that the first instrument in the song. */
const target = () => host.midiTarget()

/** Apply a normalized 0..1 value to a learn target "trackId|pluginId|paramId". */
export function applyTarget(tgt: string, norm: number, key: string) {
  const [trackId, pluginId, paramId] = tgt.split('|')
  const before = moved.before(trackId, pluginId, paramId)
  apply(trackId, pluginId, paramId, norm, key)
  if (before !== null) moved.record(trackId, pluginId === 'mix' ? `mix:${paramId}` : `${pluginId}:${paramId}`, norm, before, key)
}

/**
 * Set by the interface: lets a controller move be recorded into automation
 * the same way a move on screen is.
 */
export const moved: {
  before: (trackId: string, pluginId: string, paramId: string) => number | null
  record: (trackId: string, target: string, v: number, before: number, key: string) => void
} = { before: () => null, record: () => {} }

function apply(trackId: string, pluginId: string, paramId: string, norm: number, key: string) {
  store.update(
    (p) => {
      if (trackId === 'master' && pluginId === 'mix') {
        p.master.vol = faderToGain(norm)
        return
      }
      const t = p.tracks.find((x) => x.id === trackId)
      if (!t && trackId !== 'master') return
      if (pluginId === 'mix' && t) {
        if (paramId === 'vol') t.vol = faderToGain(norm)
        else if (paramId === 'pan') t.pan = norm * 2 - 1
        return
      }
      const list = t ? [t.inst, ...t.fx] : p.master.fx
      const pl = list.find((x) => x && x.id === pluginId)
      if (!pl) return
      const d = getPlugin(pl.type)?.params.find((x) => x.id === paramId)
      if (d) pl.params[paramId] = fromNorm(d, norm)
    },
    { key },
  )
}

/** Events already handled: a keyboard may be listened to in two ways at once, and must still play each note once. */
const handled = new WeakSet<object>()
/** What has come in, for the readout in Settings: how many messages, and the last one. */
export const midiSeen = { count: 0, last: '' }

/** Where the pitch wheel stands, in semitones. */
let wheel = 0

function onMessage(e: MIDIMessageEvent) {
  if (e && typeof e === 'object') {
    if (handled.has(e)) return
    handled.add(e)
  }
  // add-on implementations differ in where they put the bytes
  const loose = e as unknown as { data?: ArrayLike<number>; detail?: { data?: ArrayLike<number> }; receivedData?: ArrayLike<number> }
  const d = loose.data ?? loose.detail?.data ?? loose.receivedData
  if (!d || d.length < 2) return
  midiSeen.count++
  midiSeen.last = Array.from(d as ArrayLike<number>).slice(0, 3).map((b) => (b & 0xff).toString(16).padStart(2, '0')).join(' ')
  // let the interface show that something is arriving (a few times a second at most)
  const now = Date.now()
  if (now - seenAt > 300) {
    seenAt = now
    ui.set({ midiAt: now })
  }
  const cmd = d[0] & 0xf0
  const d1 = d[1]
  const d2 = d[2] ?? 0
  if (cmd === 0x90 && d2 > 0) {
    const t = target()
    if (!t) return
    const note = playableNote(store.track(t)?.inst, d1)
    started.set(d1, note)
    pedal.noteOn(t, note)
    host.noteOn(t, note, d2)
    // a wheel that is held off centre bends the new note too
    if (wheel !== 0) host.touch(t, note, wheel, 1)
  } else if (cmd === 0x80 || cmd === 0x90) {
    const note = started.get(d1) ?? d1
    started.delete(d1)
    pedal.noteOff(note, target())
  } else if (cmd === 0xe0) {
    // the pitch wheel bends the notes that are held, up to two semitones either way, on instruments that can bend
    wheel = Math.max(-2, (((d2 << 7) | d1) - 8192) / 4096)
    const t = target()
    if (t) for (const note of started.values()) host.touch(t, note, wheel, 1)
  } else if (cmd === 0xb0) {
    if (d1 === 64) {
      pedal.pedal(d2)
      showPedal()
      return
    }
    // "all sound off" and "all notes off": what a keyboard's own panic button sends
    if (d1 === 120 || d1 === 123) return releasePedal()
    const cc = 'cc' + d1
    const learn = ui.state.learn
    if (learn) {
      store.update((p) => {
        for (const k of Object.keys(p.midiMap)) if (p.midiMap[k] === learn) delete p.midiMap[k]
        p.midiMap[cc] = learn
      })
      ui.set({ learn: null })
      ui.toast(`Linked to controller ${d1}`)
      return
    }
    const tgt = store.project.midiMap[cc]
    if (tgt) return applyTarget(tgt, d2 / 127, 'midi-' + cc)
    // the modulation wheel, unless it is linked to something else, is the vibrato of the track being played:
    // the first push switches it on, and all the way back is none at all
    if (d1 === 1) {
      const id = target()
      const t = id ? store.project.tracks.find((x) => x.id === id) : undefined
      if (!t) return
      // a wind instrument has a vibrato of its own, the player's: the wheel is that
      if (t.inst?.type === 'winds') return applyTarget(`${t.id}|${t.inst.id}|vib`, d2 / 127, 'midi-' + cc)
      let v = t.fx.find((f) => f.type === 'vibrato')
      if (!v && d2 === 0) return
      if (!v || v.bypass) {
        store.update((p) => {
          const tr = p.tracks.find((x) => x.id === id)
          if (!tr) return
          const have = tr.fx.find((f) => f.type === 'vibrato')
          if (have) have.bypass = false
          else tr.fx.unshift({ ...newPlugin('vibrato'), preset: '' })
        })
        v = store.project.tracks.find((x) => x.id === id)?.fx.find((f) => f.type === 'vibrato')
      }
      if (v) applyTarget(`${t.id}|${v.id}|depth`, d2 / 127, 'midi-' + cc)
    }
  }
}

/** Handle raw MIDI bytes as if a connected device had sent them (used by the browser checks). */
export function feedMidi(bytes: number[]) {
  onMessage({ data: new Uint8Array(bytes) } as unknown as MIDIMessageEvent)
}

/** A readable name for a learn target "trackId|pluginId|paramId". */
export function targetName(tgt: string): string {
  const [trackId, pluginId, paramId] = tgt.split('|')
  const p = store.project
  const t = p.tracks.find((x) => x.id === trackId)
  const who = trackId === 'master' ? 'Whole song' : (t?.name ?? 'Removed track')
  if (pluginId === 'mix') return `${who}: ${paramId === 'pan' ? 'pan' : 'volume'}`
  const pl = (t ? [t.inst, ...t.fx] : p.master.fx).find((x) => x && x.id === pluginId)
  const def = pl && getPlugin(pl.type)
  const d = def?.params.find((x) => x.id === paramId)
  return def && d ? `${who}: ${def.name === who ? '' : def.name + ', '}${d.name.toLowerCase()}` : `${who}: removed control`
}

type Access = MIDIAccess & { addEventListener?: MIDIAccess['addEventListener'] }
let access: Access | null = null
let asking = false
let poll = 0

/** Listen on every input there is now. Called again whenever a keyboard is plugged in or taken out. */
function hook() {
  if (!access) return
  const names: string[] = []
  const take = (inp: MIDIInput) => {
    inp.onmidimessage = onMessage
    // some implementations only send events to listeners, others only call the property: do both (a note is still played once)
    const el = inp as MIDIInput & { __band?: boolean }
    if (!el.__band && typeof inp.addEventListener === 'function') {
      try {
        inp.addEventListener('midimessage', onMessage as EventListener)
        el.__band = true
      } catch {
        /* the property alone will have to do */
      }
    }
    // some add-on implementations only deliver once the port has been opened
    void (inp as MIDIInput & { open?: () => Promise<unknown> }).open?.()?.catch?.(() => {})
    names.push(inp.name || 'MIDI keyboard')
  }
  // very old add-on implementations give the inputs as a function that returns a list
  const raw = access.inputs as unknown
  const inputs = (typeof raw === 'function' ? (raw as () => unknown)() : raw) as { forEach?: (fn: (i: MIDIInput) => void) => void; values?: () => Iterable<MIDIInput> }
  try {
    if (typeof inputs.forEach === 'function') inputs.forEach(take)
    else if (typeof inputs.values === 'function') for (const i of inputs.values()) take(i)
  } catch {
    /* an input that will not open is left out */
  }
  if (names.join('|') !== ui.state.midiInputs.join('|')) {
    // a keyboard that has gone cannot say "pedal up" or "key up" any more
    if (ui.state.midiInputs.some((n) => !names.includes(n))) releasePedal()
    ui.set({ midiInputs: names })
  }
}

// Stop lets go of the pedal too, so there is always a way out from inside the app
host.onPanic.push(releasePedal)
if (typeof document !== 'undefined') {
  // while the app is out of sight (another app, a locked or sleeping tablet) messages from the keyboard may never arrive
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releasePedal()
  })
  window.addEventListener('pagehide', releasePedal)
}

/**
 * Ask the browser for MIDI and start listening. Safe to call again: after a
 * refusal, after a browser add-on has made MIDI appear, or just to look for a
 * keyboard that was plugged in late.
 */
export async function initMidi(): Promise<void> {
  if (!midiSupported()) return void ui.set({ midi: 'none' })
  if (access) {
    hook()
    return void ui.set({ midi: 'on' })
  }
  if (asking) return
  asking = true
  ui.set({ midi: 'asking' })
  try {
    access = (await navigator.requestMIDIAccess()) as Access
    hook()
    access.onstatechange = hook
    try {
      access.addEventListener?.('statechange', hook)
    } catch {
      /* the property alone will have to do */
    }
    // not every implementation says when a keyboard appears: look again every couple of seconds
    if (!poll) poll = window.setInterval(hook, 2000)
    ui.set({ midi: 'on' })
  } catch (e) {
    const name = (e as { name?: string } | null)?.name
    ui.set({ midi: name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked' : 'failed' })
  } finally {
    asking = false
  }
}

/** Web MIDI exists and this page is allowed to use it (a sandboxed frame may forbid it). */
export const midiSupported = () => {
  if (!('requestMIDIAccess' in navigator)) return false
  const doc = document as Document & { featurePolicy?: { allowsFeature?(f: string): boolean } }
  try {
    return doc.featurePolicy?.allowsFeature ? doc.featurePolicy.allowsFeature('midi') : true
  } catch {
    return true
  }
}

/**
 * Why a MIDI keyboard cannot be used in this browser, and what does work, or ''
 * when MIDI is available. Safari, on the Mac and on iPad and iPhone, has no
 * Web MIDI; Chrome and Edge on a computer do. Inside Claude the page is not
 * allowed to use it.
 */
export function midiHelp(): string {
  if (midiSupported()) return ''
  const ua = navigator.userAgent
  const touchApple = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  if (claudeRuntime()) return 'Inside Claude this app is not allowed to see MIDI keyboards. For a MIDI keyboard, open the web version of MUSI in Chrome or Edge. The computer keyboard and the keys on screen work here.'
  if (touchApple) return 'Safari on iPad and iPhone gives web pages no way to see a MIDI keyboard, so one that is connected will not play here. A typing keyboard does: A S D F G H J K are the white keys. Or play the keys on screen, or use Chrome on a computer for the MIDI keyboard.'
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua)) return 'Safari cannot see MIDI keyboards. Open MUSI in Chrome or Edge to play with one. Your computer keyboard and the keys on screen work here.'
  return 'This browser cannot see MIDI keyboards here. Chrome and Edge can. Your computer keyboard and the keys on screen work everywhere.'
}

/** What to tell someone about MIDI right now, and whether a button to try (again) makes sense. */
export function midiStatus(state: string, inputs: string[]): { text: string; action: string } {
  if (!midiSupported()) return { text: midiHelp(), action: '' }
  if (state === 'blocked') return { text: 'This browser has been told not to let MUSI use MIDI keyboards. Click the icon at the left end of the address bar, allow MIDI devices for this site, then try again.', action: 'Try again' }
  if (state === 'asking') return { text: 'Waiting for the browser: it is asking whether MUSI may use MIDI devices. Choose Allow.', action: '' }
  if (state === 'failed') return { text: 'The browser could not start MIDI. Close other apps that use the keyboard, then try again.', action: 'Try again' }
  if (state !== 'on') return { text: 'A MIDI keyboard can play the selected instrument.', action: 'Connect a MIDI keyboard' }
  if (!inputs.length) return { text: 'No MIDI keyboard found. Plug it in and switch it on; a Bluetooth one has to be connected in the system’s own MIDI settings first.', action: 'Look again' }
  return { text: `MIDI keyboard: ${inputs.join(', ')}. It plays the selected instrument.`, action: '' }
}

/** Everything known about MIDI in this browser, in one line a person can read out or copy. */
export function midiReport(): string {
  const has = 'requestMIDIAccess' in navigator
  const raw = access ? (access.inputs as unknown) : null
  let n = -1
  try {
    const m = (typeof raw === 'function' ? (raw as () => unknown)() : raw) as { size?: number; length?: number } | null
    n = m ? (m.size ?? m.length ?? -1) : -1
  } catch {
    n = -1
  }
  return [
    `Web MIDI in this browser: ${has ? 'yes' : 'no'}`,
    `allowed for this page: ${midiSupported() ? 'yes' : 'no'}`,
    `state: ${ui.state.midi}`,
    `keyboards: ${ui.state.midiInputs.length ? ui.state.midiInputs.join(', ') : n >= 0 ? `none listed (${n})` : 'none'}`,
    `messages received: ${midiSeen.count}${midiSeen.last ? `, last ${midiSeen.last}` : ''}`,
    `plays: ${store.track(host.playTarget())?.name ?? 'no instrument track'}`,
    `sound: ${host.ctx?.state ?? 'not started'}`,
  ].join(' · ')
}
