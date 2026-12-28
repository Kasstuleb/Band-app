/** The recordings brought in on this device for the app's own instruments: see core/pack.ts. */
import { useSyncExternalStore } from 'react'
import type { PackInfo } from '../core/pack'
import { delAudio, getAudioLocal, putAudioLocal } from './audiostore'
import { dbGet, dbKeys, dbPut } from './db'

const KEY = 'pack:'
let packs: Record<string, PackInfo> = {}
let ready: Promise<void> | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())

/** Where one recording is kept. A new version of a pack has files of its own, so a half-finished import harms nothing. */
export const packAudioId = (p: PackInfo, key: string) => `pack-${p.id}-${encodeURIComponent(p.version)}-${encodeURIComponent(key)}`

/** Read which packs this device has. Quick the second time. */
export function packsReady(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      try {
        const keys = (await dbKeys('kv')).filter((k) => k.startsWith(KEY))
        for (const k of keys) {
          const p = await dbGet<PackInfo>('kv', k)
          if (p) packs = { ...packs, [p.id]: p }
        }
      } catch {
        /* storage unavailable: no packs */
      }
      tell()
    })()
  }
  return ready
}
export const packOf = (id: string): PackInfo | undefined => packs[id]
export function onPacks(l: () => void) {
  listeners.add(l)
  return () => void listeners.delete(l)
}
/** The pack this device has for an instrument, or undefined. */
export const usePack = (id: string) => useSyncExternalStore(onPacks, () => packs[id])

/** Keep a pack on this device, in place of an earlier version of it. Throws when there is no room. */
export async function installPack(p: PackInfo, files: Map<string, Blob>): Promise<void> {
  await packsReady()
  const old = packs[p.id]
  // only what really came along is promised to the instrument
  const kept: PackInfo = { ...p, files: Object.fromEntries(Object.entries(p.files).filter(([k]) => files.has(k))) }
  for (const [key, blob] of files) await putAudioLocal(packAudioId(p, key), blob)
  await dbPut('kv', KEY + p.id, kept)
  packs = { ...packs, [p.id]: kept }
  if (old) {
    const now = new Set(Object.keys(kept.files).map((k) => packAudioId(kept, k)))
    for (const k of Object.keys(old.files)) if (!now.has(packAudioId(old, k))) await delAudio(packAudioId(old, k)).catch(() => {})
  }
  tell()
}

export const packBlob = (p: PackInfo, key: string) => getAudioLocal(packAudioId(p, key))
