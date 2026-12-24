/**
 * Performance and allocation report, run in plain Node (the same V8 as Chrome):
 *   npm run bench
 * 1. CPU cost and garbage produced by every plugin.
 * 2. A 16-track song rendered through the whole engine.
 */
import inspector from 'node:inspector'
import { drawPattern, instTrack, midiClip, newPlugin, newProject, note, patternClip } from '../src/core/factory'
import { BLOCK, Engine, projectMessages } from '../src/engine/engine'
import { defaults, type PluginDef } from '../src/engine/plugin'
import { PLUGINS } from '../src/engine/registry'

const SR = 48000
/** npm run bench -- fm,organ  limits the plugin table to those ids and skips the engine run */
const ONLY = (process.argv[2] ?? '').split(',').filter(Boolean)
const session = new inspector.Session()
session.connect()

function sampleAlloc<T>(fn: () => T): Promise<{ bytes: number; top: string }> {
  return new Promise((resolve) => {
    session.post('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }, () => {
      fn()
      session.post('HeapProfiler.stopSampling', (_e, res) => {
        const agg: Record<string, number> = {}
        const walk = (n: inspector.HeapProfiler.SamplingHeapProfileNode) => {
          const k = n.callFrame.functionName || '(anonymous)'
          agg[k] = (agg[k] ?? 0) + n.selfSize
          n.children.forEach(walk)
        }
        walk(res.profile.head)
        const sorted = Object.entries(agg).sort((a, b) => b[1] - a[1])
        resolve({ bytes: sorted.reduce((a, b) => a + b[1], 0), top: sorted[0]?.[1] > 20000 ? sorted[0][0] : '' })
      })
    })
  })
}

function runPlugin(def: PluginDef, params: Record<string, number>, seconds: number) {
  const dsp = def.create(SR)
  for (const [k, v] of Object.entries({ ...defaults(def), ...params })) dsp.set(k, v)
  dsp.tempo?.(120)
  const L = new Float32Array(BLOCK)
  const R = new Float32Array(BLOCK)
  const notes = def.id === 'drums' ? [36, 38, 42, 46, 49, 39] : [48, 52, 55, 59, 60, 64]
  const blocks = Math.round((SR * seconds) / BLOCK)
  for (let i = 0; i < blocks; i++) {
    if (def.kind === 'inst') {
      if (i % 190 === 0) for (const n of notes) dsp.noteOn?.(n, 100)
      if (i % 190 === 150) for (const n of notes) dsp.noteOff?.(n)
      L.fill(0)
      R.fill(0)
    } else {
      for (let j = 0; j < BLOCK; j++) {
        const t = i * BLOCK + j
        L[j] = (Math.sin(t * 0.021) * 0.4 + Math.sin(t * 0.33) * 0.2) * (t % 24000 < 16000 ? 1 : 0.05)
        R[j] = L[j]
      }
    }
    dsp.process(L, R, 0, BLOCK)
  }
}

async function plugins() {
  console.log('\nPlugins: 6 notes held (instruments) or a stereo signal (effects), heaviest preset\n')
  console.log('plugin'.padEnd(26) + 'preset'.padEnd(28) + '% of a core'.padStart(12) + 'garbage KB/s'.padStart(14))
  for (const def of PLUGINS) {
    if (def.id === 'sampler' || (ONLY.length && !ONLY.includes(def.id))) continue
    let worst = { name: '', cpu: 0, kb: 0, top: '' }
    for (const pre of def.presets.length ? def.presets : [{ name: '(default)', params: {} }]) {
      runPlugin(def, pre.params, 2) // warm up
      const t0 = performance.now()
      runPlugin(def, pre.params, 6)
      const cpu = (performance.now() - t0) / 60
      if (cpu > worst.cpu) worst = { name: pre.name, cpu, kb: 0, top: '' }
    }
    const pre = def.presets.find((p) => p.name === worst.name)
    const a = await sampleAlloc(() => runPlugin(def, pre?.params ?? {}, 10))
    worst.kb = a.bytes / 10 / 1024
    console.log(def.name.padEnd(26) + worst.name.padEnd(28) + worst.cpu.toFixed(2).padStart(12) + worst.kb.toFixed(0).padStart(14) + (a.top ? `   (${a.top})` : ''))
  }
}

function song(fx: boolean) {
  const p = newProject()
  const presets = ['Warm Analog Pad', 'Synthwave Bass', 'Classic Saw Lead', 'Analog Strings', 'Pluck Keys', 'Dream Chorus Pad', 'Round Analog Bass', 'Bell Keys']
  for (let i = 0; i < 14; i++) {
    const t = instTrack('polysynth', presets[i % presets.length], 'Synth ' + i, i)
    const notes = []
    for (let b = 0; b < 16; b++) for (const k of [0, 4, 7, 11]) notes.push(note(b, 0.9, 48 + (i % 5) * 2 + k, 90))
    t.clips = [midiClip(0, 16, notes)]
    if (fx) {
      for (const type of ['eq', 'compressor', i % 2 ? 'chorus' : 'tapedelay']) {
        try {
          t.fx.push(newPlugin(type))
        } catch {
          /* effect not built yet */
        }
      }
    }
    p.tracks.push(t)
  }
  for (let i = 0; i < 2; i++) {
    const d = instTrack('drums', 'Club Punch Kit', 'Drums ' + i, 14 + i)
    d.patterns = [drawPattern('A', { kick: 'x...x...x...x...', snare: '....x.......x...', chat: 'xxxxxxxxxxxxxxxx', ohat: '..x...x...x...x.' })]
    d.clips = [patternClip(0, 16, [0])]
    p.tracks.push(d)
  }
  if (fx) {
    try {
      p.master.fx.push(newPlugin('plate'))
    } catch {
      /* effect not built yet */
    }
  }
  p.loop = { on: true, start: 0, end: 16 }
  return p
}

async function engine() {
  console.log('\nWhole engine: 16 tracks (14 synths playing four-note chords every beat, 2 drum machines)\n')
  for (const fx of [false, true]) {
    const p = song(fx)
    const eng = new Engine(SR)
    for (const m of projectMessages(p)) eng.handle(m)
    eng.handle({ t: 'play', beat: 0 })
    const L = new Float32Array(BLOCK)
    const R = new Float32Array(BLOCK)
    const run = (sec: number) => {
      let worst = 0
      const n = Math.round((SR * sec) / BLOCK)
      for (let i = 0; i < n; i++) {
        const t = performance.now()
        eng.process(L, R, null, null, BLOCK)
        const d = performance.now() - t
        if (d > worst) worst = d
      }
      return worst
    }
    run(4)
    const t0 = performance.now()
    const worst = run(20)
    const ms = performance.now() - t0
    const a = await sampleAlloc(() => run(10))
    const budget = (BLOCK / SR) * 1000
    console.log(
      `${fx ? 'with 3 effects per track + reverb' : 'instruments only'.padEnd(33)}  ${(ms / 200).toFixed(1)}% of a core (${(20000 / ms).toFixed(1)}x real time), ` +
        `slowest block ${worst.toFixed(2)} ms of a ${budget.toFixed(2)} ms budget, garbage ${(a.bytes / 10 / 1024).toFixed(0)} KB/s`,
    )
  }
}

await plugins()
if (!ONLY.length) await engine()
session.disconnect()
