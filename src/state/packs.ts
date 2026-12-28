/**
 * The recordings this device has, or can get, for the app's own instruments: see core/pack.ts.
 *
 * They come from two places. A pack brought in by hand (a zip) is kept whole. A pack on the app's shelf on the web is
 * known by its list alone, and each recording is fetched the first time something plays it and then kept, so nobody
 * has to bring anything in and nobody waits for sixty megabytes they may never play.
 */
import { useSyncExternalStore } from 'react'
import { CATALOG_FILE, PACK_FILE, laterVersion, readCatalog, readPack, type CatalogEntry, type PackInfo } from '../core/pack'
import { delAudio, getAudioLocal, putAudioLocal } from './audiostore'
import { dbGet, dbKeys, dbPut } from './db'

const KEY = 'pack:'
let packs: Record<string, PackInfo> = {}
let ready: Promise<void> | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())

/** Where one recording is kept. A new version of a pack has files of its own, so a half-finished import harms nothing. */
export const packAudioId = (p: PackInfo, key: string) => `pack-${p.id}-${encodeURIComponent(p.version)}-${encodeURIComponent(key)}`

/**
 * The shelf of packs: a folder beside the app, unless the build names another (VITE_PACKS_URL, an address ending in a
 * slash). Null where there is no page to be beside (tests) or nothing may be fetched.
 */
export function shelfUrl(): string | null {
  try {
    const set = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PACKS_URL
    if (typeof document === 'undefined' || typeof fetch !== 'function') return null
    const u = new URL(set || './packs/', document.baseURI)
    return /^https?:$/.test(u.protocol) ? u.href : null
  } catch {
    return null
  }
}

/** The browser says there is no network (where it says nothing, there may be one). */
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false

/** Read which packs this device has, then ask the shelf what there is. Quick the second time. */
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
      const shelf = shelfUrl()
      if (shelf) askShelf(shelf)
    })()
  }
  return ready
}

/** Read the shelf, and when that does not work (no network, or a bad one) again when the network or the player comes back. */
export function askShelf(shelf: string) {
  let asked = 0
  let busy = false
  const again = () => {
    // coming back to the app many times in a row is not a reason to ask as often
    if (busy || document.visibilityState === 'hidden' || Date.now() - asked < 15000) return
    void ask()
  }
  const online = () => {
    asked = 0
    again()
  }
  const listen = (on: boolean) => {
    const f = on ? 'addEventListener' : 'removeEventListener'
    window[f]('online', online)
    document[f]('visibilitychange', again)
  }
  const ask = async () => {
    busy = true
    asked = Date.now()
    const ok = !offline() && (await readShelf(shelf))
    busy = false
    listen(!ok)
  }
  void ask()
}

export const packOf = (id: string): PackInfo | undefined => packs[id]
export function onPacks(l: () => void) {
  listeners.add(l)
  return () => void listeners.delete(l)
}
/** The pack this device has for an instrument, or undefined. */
export const usePack = (id: string) => useSyncExternalStore(onPacks, () => packs[id])

async function forget(old: PackInfo, now: PackInfo) {
  const keep = new Set(Object.keys(now.files).map((k) => packAudioId(now, k)))
  for (const k of Object.keys(old.files)) if (!keep.has(packAudioId(old, k))) await delAudio(packAudioId(old, k)).catch(() => {})
}

/** Keep a pack on this device, in place of an earlier version of it. Throws when there is no room. */
export async function installPack(p: PackInfo, files: Map<string, Blob>): Promise<void> {
  await packsReady()
  const old = packs[p.id]
  // only what really came along is promised to the instrument; unless the same pack is on the shelf, which has the rest
  const onShelf = !!old?.base && old.version === p.version
  const kept: PackInfo = onShelf ? { ...p, files: old.files, base: old.base } : { ...p, files: Object.fromEntries(Object.entries(p.files).filter(([k]) => files.has(k))) }
  for (const [key, blob] of files) await putAudioLocal(packAudioId(p, key), blob)
  await dbPut('kv', KEY + p.id, kept)
  packs = { ...packs, [p.id]: kept }
  if (old) await forget(old, kept)
  tell()
}

// ------------------------------------------------------------------ the shelf on the web

let shelfList: CatalogEntry[] = []
/** The packs the shelf lists, premium ones included. */
export const useShelf = () => useSyncExternalStore(onPacks, () => shelfList)

/**
 * Who answers for packs that are not free: given a shelf entry, the address of the folder its files can be fetched
 * from by this player (one that carries their right to it), or null. Nothing is sold yet, so nothing answers; a shop
 * sets this once it exists (docs/PACKS.md).
 */
export let unlock: (entry: CatalogEntry) => Promise<string | null> = async () => null
export function setUnlock(fn: typeof unlock) {
  unlock = fn
}

async function text(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { cache: 'no-cache' })
    return r.ok ? await r.text() : null
  } catch {
    return null
  }
}

/** Take a pack from the shelf as this device's, unless what the device has is as new or newer. */
export async function adopt(info: PackInfo, base: string): Promise<boolean> {
  const old = packs[info.id]
  if (old && laterVersion(old.version, info.version)) return false
  const now: PackInfo = { ...info, base }
  if (old && old.version === now.version && old.base === base && Object.keys(old.files).length === Object.keys(now.files).length) return false
  try {
    await dbPut('kv', KEY + now.id, now)
  } catch {
    /* no storage: it is fetched again next time */
  }
  packs = { ...packs, [now.id]: now }
  if (old) void forget(old, now)
  tell()
  return true
}

/** Ask the shelf what packs there are, and adopt the free ones that are for the app's own instruments. False when not all of it could be read. */
export async function readShelf(shelf: string): Promise<boolean> {
  const cat = await text(shelf + CATALOG_FILE)
  const list = cat ? readCatalog(cat) : null
  if (!list) return false
  shelfList = list
  tell()
  let all = true
  for (const e of list) {
    if (e.kind !== 'instrument') continue
    const base = e.access === 'free' ? shelf + e.path : await unlock(e).catch(() => null)
    if (!base) continue
    const old = packs[e.id]
    // the list of a pack is only read when it is news
    if (old && old.base === base && old.version === e.version) continue
    if (old && laterVersion(old.version, e.version)) continue
    const t = await text(base + PACK_FILE)
    if (!t) all = false
    const info = t ? readPack(t) : null
    if (info && info.id === e.id) await adopt({ ...info, by: info.by ?? e.by, licence: info.licence ?? e.licence, about: info.about ?? e.about }, base)
  }
  return all
}

let busy: Record<string, number> = {}
/** How many recordings of a pack are on their way to this device right now. */
export const usePackBusy = (id: string) => useSyncExternalStore(onPacks, () => busy[id] ?? 0)
const count = (id: string, d: number) => {
  busy = { ...busy, [id]: Math.max(0, (busy[id] ?? 0) + d) }
  tell2()
}
// the count changes many times a second while a horn arrives: those who listen hear of it at most ten times
let told = 0
function tell2() {
  if (told) return
  told = setTimeout(() => {
    told = 0
    tell()
  }, 100) as unknown as number
}

const fetching = new Map<string, Promise<Blob | undefined>>()

/** One recording: from this device if it is here, or else from the shelf, and then it is here. */
export async function packBlob(p: PackInfo, key: string): Promise<Blob | undefined> {
  const id = packAudioId(p, key)
  const have = await getAudioLocal(id)
  if (have || !p.base || !p.files[key] || offline()) return have
  let job = fetching.get(id)
  if (!job) {
    job = (async () => {
      count(p.id, 1)
      try {
        const r = await fetch(p.base + p.files[key].split('/').map(encodeURIComponent).join('/'))
        if (!r.ok) return undefined
        const blob = await r.blob()
        // kept for next time; a device with no room still plays it now
        await putAudioLocal(id, blob).catch(() => {})
        return blob
      } catch {
        return undefined
      } finally {
        count(p.id, -1)
        fetching.delete(id)
      }
    })()
    fetching.set(id, job)
  }
  return job
}

/** Whether a recording is on this device already. */
export const packHas = async (p: PackInfo, key: string) => !!(await getAudioLocal(packAudioId(p, key)))

/**
 * Fetch every recording of a pack, for playing where there is no network. `step` hears how far it is.
 * Returns how many are on the device at the end.
 */
export async function keepAll(id: string, step?: (done: number, of: number) => void): Promise<number> {
  const p = packs[id]
  if (!p) return 0
  const keys = Object.keys(p.files)
  let done = 0
  let got = 0
  const next = async () => {
    for (;;) {
      const k = keys[done++]
      if (k === undefined) return
      // one that could be fetched but not kept, on a device with no room left, is not on it
      if ((await packBlob(p, k)) && (await packHas(p, k))) got++
      step?.(Math.min(done, keys.length), keys.length)
    }
  }
  await Promise.all([next(), next(), next(), next()])
  return got
}
