/**
 * Makes the sound a new sampler starts with, using the app's own string machine, so it belongs to nobody else:
 *   node scripts/node-run.mjs scripts/make_starter.ts
 * One held C4, with a loop made seamless by blending its end into the stretch before its start.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { instTrack, newProject } from '../src/core/factory'
import { encodeWav } from '../src/core/wav'
import { BLOCK, Engine, projectMessages } from '../src/engine/engine'

const SR = 44100
const LEN = 4 // seconds; the loop below is the one in src/core/sampler.ts
const LOOP_START = 1.5
const LOOP_END = 3.9
const BLEND = 1

const p = newProject()
const t = instTrack('strings', 'Classic String Ensemble', 'Strings', 0)
p.tracks = [t]
const engine = new Engine(SR, () => {})
for (const m of projectMessages(p)) engine.handle(m)
engine.handle({ t: 'noteOn', id: t.id, note: 60, vel: 100 })
const n = SR * LEN
const ch = [new Float32Array(n), new Float32Array(n)]
const bl = new Float32Array(BLOCK)
const br = new Float32Array(BLOCK)
for (let at = 0; at < n; at += BLOCK) {
  engine.process(bl, br, null, null, BLOCK)
  const k = Math.min(BLOCK, n - at)
  ch[0].set(bl.subarray(0, k), at)
  ch[1].set(br.subarray(0, k), at)
}
const end = Math.round(LOOP_END * SR)
const len = end - Math.round(LOOP_START * SR)
const blend = BLEND * SR
let top = 0
for (const c of ch) {
  const src = c.slice()
  // equal-power, since the two stretches are not in step with each other; after the loop the sound simply goes on from its start
  for (let i = 0; i < blend; i++) {
    const a = ((i / blend) * Math.PI) / 2
    c[end - blend + i] = src[end - blend + i] * Math.cos(a) + src[end - blend + i - len] * Math.sin(a)
  }
  for (let i = end; i < n; i++) c[i] = src[i - len] * (1 - (i - end) / (n - end))
  for (const v of c) top = Math.max(top, Math.abs(v))
}
for (const c of ch) for (let i = 0; i < n; i++) c[i] *= 0.7 / top
mkdirSync('public/sounds', { recursive: true })
writeFileSync('public/sounds/soft-strings.wav', new Uint8Array(encodeWav(ch, SR, 16)))
console.log('peak before levelling', top.toFixed(3))
