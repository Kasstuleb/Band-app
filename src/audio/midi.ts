/** Web MIDI input. Optional: where the API is missing (iPad Safari) this does nothing. */
import { fromNorm } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { faderToGain } from '../core/time'
import { store } from '../state/store'
import { ui } from '../state/ui'
import { host } from './host'

let started = false
let sustain = false
const sustained = new Set<number>()

function target(): string | null {
  const t = store.track(ui.state.selTrack)
  return t && t.kind === 'inst' ? t.id : null
}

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

function onMessage(e: MIDIMessageEvent) {
  const d = e.data
  if (!d || d.length < 2) return
  const cmd = d[0] & 0xf0
  const d1 = d[1]
  const d2 = d[2] ?? 0
  if (cmd === 0x90 && d2 > 0) {
    sustained.delete(d1)
    host.noteOn(target(), d1, d2)
  } else if (cmd === 0x80 || cmd === 0x90) {
    if (sustain) sustained.add(d1)
    else host.noteOff(target(), d1)
  } else if (cmd === 0xb0) {
    if (d1 === 64) {
      sustain = d2 >= 64
      if (!sustain) {
        for (const n of sustained) host.noteOff(target(), n)
        sustained.clear()
      }
      return
    }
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
    if (tgt) applyTarget(tgt, d2 / 127, 'midi-' + cc)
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

export async function initMidi() {
  if (started || !midiSupported()) return
  started = true
  try {
    const access = await navigator.requestMIDIAccess()
    const hook = () => {
      const names: string[] = []
      access.inputs.forEach((inp) => {
        inp.onmidimessage = onMessage
        names.push(inp.name ?? 'MIDI input')
      })
      ui.set({ midiInputs: names })
    }
    hook()
    access.onstatechange = hook
  } catch {
    /* permission denied or unsupported: on-screen and computer keyboard still work */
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
 * Web MIDI; Chrome and Edge on a computer do.
 */
export function midiHelp(): string {
  if (midiSupported()) return ''
  const ua = navigator.userAgent
  const touchApple = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  if (touchApple) return 'Browsers on iPad and iPhone cannot see MIDI keyboards, so a connected keyboard will not play here. Play the keys on screen, or open Band in Chrome on a computer to use the keyboard.'
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua)) return 'Safari cannot see MIDI keyboards. Open Band in Chrome or Edge to play with one. Your computer keyboard and the keys on screen work here.'
  return 'This browser cannot see MIDI keyboards here. Chrome and Edge can. Your computer keyboard and the keys on screen work everywhere.'
}
