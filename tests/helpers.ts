import { instTrack, midiClip, newProject, note, patternClip } from '../src/core/factory'
import type { Project, Track } from '../src/core/types'
import { BLOCK, Engine, projectMessages, type FromEngine } from '../src/engine/engine'
import type { PluginDef, PluginDSP } from '../src/engine/plugin'
import { registerPlugin } from '../src/engine/registry'

export interface ProbeEvent {
  sample: number
  on: boolean
  note: number
  vel: number
}

/** The log the probe instrument writes to. One log per test: call resetProbe() first. */
export let probeLog: ProbeEvent[] = []
export function resetProbe() {
  probeLog = []
}

/**
 * A test instrument that produces no sound. It counts every frame it is asked to
 * render and logs each note event with the exact sample at which it arrived.
 */
class Probe implements PluginDSP {
  pos = 0
  set() {}
  noteOn(note: number, vel: number) {
    probeLog.push({ sample: this.pos, on: true, note, vel })
  }
  noteOff(note: number) {
    probeLog.push({ sample: this.pos, on: false, note, vel: 0 })
  }
  process(_L: Float32Array, _R: Float32Array, from: number, to: number) {
    this.pos += to - from
  }
}

const probe: PluginDef = { id: 'probe', name: 'Probe', kind: 'inst', cat: 'Test', desc: '', params: [], presets: [], create: () => new Probe() }
registerPlugin(probe)

export function probeTrack(name = 'Probe'): Track {
  const t = instTrack('polysynth', undefined, name, 0)
  t.inst = { id: 'probe-' + name, type: 'probe', params: {}, bypass: false, preset: '', adv: false }
  return t
}

export function makeEngine(p: Project, sr = 48000): { engine: Engine; msgs: FromEngine[] } {
  const msgs: FromEngine[] = []
  const engine = new Engine(sr, (m) => msgs.push(m))
  for (const m of projectMessages(p)) engine.handle(m)
  return { engine, msgs }
}

/** Render `frames` frames in blocks of `block` and return the stereo output. */
export function render(engine: Engine, frames: number, block = BLOCK): { L: Float32Array; R: Float32Array } {
  const L = new Float32Array(frames)
  const R = new Float32Array(frames)
  const bl = new Float32Array(BLOCK)
  const br = new Float32Array(BLOCK)
  let done = 0
  while (done < frames) {
    const n = Math.min(block, frames - done)
    engine.process(bl, br, null, null, n)
    L.set(bl.subarray(0, n), done)
    R.set(br.subarray(0, n), done)
    done += n
  }
  return { L, R }
}

export const ons = () => probeLog.filter((e) => e.on)
export const offs = () => probeLog.filter((e) => !e.on)

export { instTrack, midiClip, newProject, note, patternClip }
