/** Mixdown and stem export: renders in a Worker, then saves WAV files. */
import { zipSync } from 'fflate'
import { songEnd } from '../core/time'
import { encodeWav } from '../core/wav'
import { projectMessages } from '../engine/engine'
import type { RenderJob, RenderMsg } from '../engine/render.worker'
import { safeName, saveFile } from '../state/files'
import { store } from '../state/store'
import { host } from './host'
import { packMessages } from './packs'

export interface ExportOptions {
  what: 'mix' | 'stems'
  range: 'song' | 'loop'
  bits: 16 | 24
  onProgress: (fraction: number) => void
}

/** Render the open song and download the result. Resolves with the file name, and how many of its recordings are not on this device. */
export async function exportAudio(opts: ExportOptions): Promise<{ name: string; missing: number }> {
  // a song opened a moment ago may still be reading its recordings
  await host.audioReady()
  // audio that follows the tempo is rendered from its stretched copies, so those must exist first
  await host.fitsReady()
  const p = host.playProject()
  const sr = host.ctx?.sampleRate ?? 48000
  const start = opts.range === 'loop' ? p.loop.start : 0
  const end = opts.range === 'loop' ? p.loop.end : songEnd(p)
  if (end <= start + 0.01) throw new Error('There is nothing to export yet. Add a region first.')
  const audio: RenderJob['audio'] = []
  const missing = [...host.audioIds(store.project)].filter((id) => !host.buffers.has(id)).length
  for (const id of host.audioIds(p)) {
    const buf = host.buffers.get(id)
    if (!buf) continue
    const ch: Float32Array[] = []
    for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) ch.push(buf.getChannelData(c))
    audio.push({ id, ch, sr: buf.sampleRate })
  }
  const tracks = p.tracks.filter((t) => t.kind !== 'bus' && !t.mute && t.clips.length)
  const job: RenderJob = {
    sr,
    // the recordings go in first, so that every instrument has them from its first note
    setup: [...(await packMessages(p, host.ctx ?? new OfflineAudioContext(1, 1, sr))), ...projectMessages(p)],
    audio,
    start,
    end,
    tailSec: 8,
    passes: opts.what === 'mix' ? [{ name: p.name, solo: null }] : tracks.map((t, i) => ({ name: `${String(i + 1).padStart(2, '0')} ${t.name}`, solo: t.id })),
  }
  if (!job.passes.length) throw new Error('No tracks with regions to export.')
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../engine/render.worker.ts', import.meta.url), { type: 'module' })
    const files: Record<string, Uint8Array> = {}
    worker.onerror = (e) => {
      worker.terminate()
      reject(new Error(e.message || 'The export failed'))
    }
    const fail = (err: unknown) => {
      worker.terminate()
      reject(err instanceof Error ? err : new Error('The export failed'))
    }
    const hear = (m: RenderMsg) => {
      if (m.t === 'progress') opts.onProgress(m.done)
      else if (m.t === 'pass') files[safeName(m.name) + '.wav'] = new Uint8Array(encodeWav(m.ch, sr, opts.bits))
      else if (m.t === 'error') {
        worker.terminate()
        reject(new Error(m.message))
      } else if (m.t === 'done') {
        worker.terminate()
        const names = Object.keys(files)
        let name: string
        let blob: Blob
        if (opts.what === 'mix') {
          name = names[0]
          blob = new Blob([files[name] as Uint8Array<ArrayBuffer>], { type: 'audio/wav' })
        } else {
          name = safeName(p.name) + ' stems.zip'
          blob = new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
        }
        opts.onProgress(1)
        saveFile(blob, name).then((ok) => (ok ? resolve({ name, missing }) : reject(new Error('The file was not saved'))), fail)
      }
    }
    worker.onmessage = (e: MessageEvent<RenderMsg>) => {
      try {
        hear(e.data)
      } catch (err) {
        // a long song can be more than the memory of the device holds as one file
        fail(err)
      }
    }
    worker.postMessage(job)
  })
}
