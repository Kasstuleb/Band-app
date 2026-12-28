import { beforeEach, describe, expect, it, vi } from 'vitest'

const saved = vi.hoisted(() => ({ files: new Map<string, Blob>(), arrive: null as (() => void) | null, fail: false }))
vi.mock('../src/state/audiostore', () => ({
  getAudio: async (id: string) => {
    if (id === 'gone') return undefined
    // storage that takes its time
    await new Promise<void>((r) => (saved.arrive = r))
    return new Blob(['x'])
  },
  getAudioLocal: async () => undefined,
  putAudio: async () => {},
  putAudioLocal: async () => {},
  delAudio: async () => {},
  persist() {},
}))
vi.mock('../src/state/files', () => ({
  safeName: (s: string) => s,
  saveFile: async (b: Blob, name: string) => {
    if (saved.fail) throw new Error('no room for the file')
    saved.files.set(name, b)
    return true
  },
}))

import { exportAudio } from '../src/audio/exporter'
import { host } from '../src/audio/host'
import { audioClip, newProject, newTrack } from '../src/core/factory'
import type { RenderJob } from '../src/engine/render.worker'
import { exportProject } from '../src/state/projects'
import { store } from '../src/state/store'

let jobs: RenderJob[] = []
class FakeWorker {
  onmessage: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(job: RenderJob) {
    jobs.push(job)
    setTimeout(() => {
      this.onmessage?.({ data: { t: 'pass', index: 0, name: 'Song', ch: [new Float32Array(8), new Float32Array(8)] } })
      this.onmessage?.({ data: { t: 'done' } })
    }, 0)
  }
  terminate() {}
}

const open = (...ids: string[]) => {
  const t = newTrack('audio', 'Voice', 0)
  t.clips = ids.map((id, i) => audioClip(i * 4, id, 1, id))
  store.load({ ...newProject('Song'), tracks: [t] })
}
const mix = () => exportAudio({ what: 'mix', range: 'song', bits: 16, onProgress() {} })

beforeEach(() => {
  jobs = []
  saved.files.clear()
  saved.fail = false
  saved.arrive = null
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('Worker', FakeWorker)
  host.buffers.clear()
  host.node = { port: { postMessage() {} } } as unknown as AudioWorkletNode
  host.ctx = {
    sampleRate: 48000,
    decodeAudioData: async () => ({ numberOfChannels: 1, length: 8, sampleRate: 48000, duration: 1, getChannelData: () => new Float32Array(8) }),
  } as unknown as AudioContext
})

describe('exporting', () => {
  it('waits for a recording that is still being read, so that it is in the mix', async () => {
    open('take')
    ;(host as unknown as { ensureAudio(p: unknown): void }).ensureAudio(store.project)
    const done = mix()
    setTimeout(() => saved.arrive?.(), 20)
    await done
    expect(jobs[0].audio.map((a) => a.id)).toEqual(['take'])
  })

  it('a recording that is not on this device is said to be missing from the mix, and from the song file', async () => {
    open('gone')
    expect((await mix()).missing).toBe(1)
    expect(await exportProject(store.project)).toEqual({ ok: true, missing: 1 })
  })

  it('a file that cannot be written ends the export with a message, not with a bar that never moves', async () => {
    open('gone')
    saved.fail = true
    await expect(Promise.race([mix(), new Promise((r) => setTimeout(() => r('hangs'), 500))])).rejects.toThrow('no room for the file')
  })
})
