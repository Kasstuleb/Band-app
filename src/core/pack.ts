/**
 * Recordings for the instruments that come with the app. They are not part of the app's code: each set is a "pack",
 * a `musi-pack.json` that names the recordings and the files it names. A pack reaches a device in one of two ways.
 * The app's own web address keeps a shelf of packs (`packs/catalog.json`, see readCatalog) and the app fetches just
 * the recordings a song plays, the first time it plays them, and keeps them. Or the player brings a pack in by hand,
 * as a zip. A song never says that it uses a pack: without one the instrument plays its own sound.
 *
 * The same two files are what a shared or a sold pack is made of, so that everything a later library needs (who made
 * it, under what licence, whether it is free) is already said here: see docs/PACKS.md.
 */
export const PACK_FILE = 'musi-pack.json'
export const CATALOG_FILE = 'catalog.json'

export interface PackInfo {
  /** the instrument it is for: the `pack.id` of its PluginDef */
  id: string
  name: string
  version: string
  /** what each recording is asked for by, and its path in the zip */
  files: Record<string, string>
  /** whatever the instrument has to know about the recordings */
  data?: unknown
  credits?: { what: string; by: string; licence: string; url: string }[]
  /** who put the pack together, the licence it is handed on under, and a line about it */
  by?: string
  licence?: string
  about?: string
  /**
   * Where recordings this device does not have yet are fetched from: the address of the pack's folder, ending in a
   * slash. Set by the app when a pack comes from a shelf; never read out of a pack.
   */
  base?: string
}

/** One pack on a shelf of packs. */
export interface CatalogEntry {
  id: string
  name: string
  version: string
  /** the pack's folder, from where the catalogue is; `musi-pack.json` is in it */
  path: string
  /** 'instrument': recordings for one of the app's own instruments, fetched as they are needed. 'sounds': instruments of its own, brought in whole. */
  kind: 'instrument' | 'sounds'
  /** 'premium' packs are listed but not handed out by the shelf itself: whoever sold them says where they are (state/packs.ts, `unlock`) */
  access: 'free' | 'premium'
  /** shown as it is: "4 €" */
  price?: string
  bytes?: number
  count?: number
  by?: string
  licence?: string
  about?: string
}

/** One recording, ready for the engine: a single channel of 16-bit samples, which takes half the room of floats. */
export interface PackSound {
  pcm: Int16Array
  sr: number
}
export type PackGet = (key: string) => PackSound | undefined

/** Read a musi-pack.json. Null when it is not one, or is from a later version of the app. */
export function readPack(text: string): PackInfo | null {
  let p: unknown
  try {
    p = JSON.parse(text)
  } catch {
    return null
  }
  if (!p || typeof p !== 'object') return null
  const o = p as Record<string, unknown>
  if (o.musiPack !== 1 || typeof o.id !== 'string' || !/^[a-z0-9-]+$/.test(o.id) || !o.files || typeof o.files !== 'object') return null
  const files: Record<string, string> = {}
  for (const [k, v] of Object.entries(o.files as Record<string, unknown>)) if (typeof v === 'string') files[k] = v
  if (!Object.keys(files).length) return null
  return {
    id: o.id,
    name: typeof o.name === 'string' ? o.name : o.id,
    version: String(o.version ?? '1'),
    files,
    data: o.data,
    credits: Array.isArray(o.credits) ? (o.credits as PackInfo['credits']) : [],
    ...(typeof o.by === 'string' ? { by: o.by } : {}),
    ...(typeof o.licence === 'string' ? { licence: o.licence } : {}),
    ...(typeof o.about === 'string' ? { about: o.about } : {}),
  }
}

/** Read a catalog.json: the packs on a shelf. Entries that make no sense are left out; null when it is not a catalogue at all. */
export function readCatalog(text: string): CatalogEntry[] | null {
  let c: unknown
  try {
    c = JSON.parse(text)
  } catch {
    return null
  }
  const o = c as { musiCatalog?: unknown; packs?: unknown } | null
  if (!o || typeof o !== 'object' || o.musiCatalog !== 1 || !Array.isArray(o.packs)) return null
  const out: CatalogEntry[] = []
  for (const e of o.packs as Record<string, unknown>[]) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !/^[a-z0-9-]+$/.test(e.id)) continue
    // a folder beside the catalogue, never somewhere else
    const path = typeof e.path === 'string' ? e.path : e.id + '/'
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\/$/.test(path) || path.split('/').includes('..')) continue
    const str = (k: string) => (typeof e[k] === 'string' ? { [k]: e[k] as string } : {})
    const num = (k: string) => (typeof e[k] === 'number' && isFinite(e[k] as number) ? { [k]: e[k] as number } : {})
    out.push({
      id: e.id,
      name: typeof e.name === 'string' ? e.name : e.id,
      version: String(e.version ?? '1'),
      path,
      kind: e.kind === 'sounds' ? 'sounds' : 'instrument',
      access: e.access === 'premium' ? 'premium' : 'free',
      ...str('price'),
      ...num('bytes'),
      ...num('count'),
      ...str('by'),
      ...str('licence'),
      ...str('about'),
    } as CatalogEntry)
  }
  return out
}

/** Whether version `a` of a pack is later than `b`: "2" after "1", "1.10" after "1.9"; anything else by the letters. */
export function laterVersion(a: string, b: string): boolean {
  const pa = a.split('.')
  const pb = b.split('.')
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0'
    const y = pb[i] ?? '0'
    if (x === y) continue
    const nx = Number(x)
    const ny = Number(y)
    if (isFinite(nx) && isFinite(ny)) return nx > ny
    return x > y
  }
  return false
}

/**
 * Find the recordings of a pack among the files that were picked. A Mac opens a zip by itself, so they may also come
 * as loose files out of its folder: then the last part of the path has to do.
 */
export function matchFiles<T>(info: PackInfo, root: string, have: Map<string, T>): Map<string, T> {
  const byName = new Map<string, T>()
  for (const [path, v] of have) byName.set(path.split('/').pop()!, v)
  const out = new Map<string, T>()
  for (const [key, path] of Object.entries(info.files)) {
    const f = have.get(root + path) ?? byName.get(path.split('/').pop()!)
    if (f) out.set(key, f)
  }
  return out
}

/** One channel of 16-bit samples from what the browser decoded. */
export function toPcm(ch: Float32Array[]): Int16Array {
  const n = ch[0]?.length ?? 0
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    let x = 0
    for (const c of ch) x += c[i]
    x /= ch.length
    out[i] = Math.round(Math.max(-1, Math.min(1, x)) * 32767)
  }
  return out
}

// ------------------------------------------------------------------ sounds of one's own, handed on

/**
 * A pack of a player's own sounds: sampled instruments and drum kits as they are kept under "Your sounds", with the
 * sound files they play. One zip, `musi-sounds.json` and the files it names; another MUSI opens it with "Import
 * sound pack" and has the sounds under "Your sounds" too. The same words say who made it and what may be done with
 * it as in a pack for the app's own instruments, so that a library of shared packs can list both alike.
 */
export const SOUNDS_FILE = 'musi-sounds.json'

export interface SoundsPack {
  name: string
  by?: string
  licence?: string
  about?: string
  /** the sounds: what "Save as" keeps of an instrument (its kind, its settings, and which file every key or drum plays) */
  sounds: { name: string; plugin: string; params: Record<string, number>; data?: unknown }[]
  /** the sound files, by the name the sounds call them: their path in the zip */
  audio: Record<string, string>
}

/** Every sound file a sound's `data` names (its `audioId`s), in the order met. */
export function audioRefs(data: unknown, out: string[] = []): string[] {
  if (!data || typeof data !== 'object') return out
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (k === 'audioId' && typeof v === 'string' && v) {
      if (!out.includes(v)) out.push(v)
    } else if (v && typeof v === 'object') audioRefs(v, out)
  }
  return out
}

/** A copy of a sound's `data` with every sound file called by another name. */
export function renameAudio<T>(data: T, names: Record<string, string>): T {
  if (Array.isArray(data)) return data.map((x) => renameAudio(x, names)) as T
  if (!data || typeof data !== 'object') return data
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) out[k] = k === 'audioId' && typeof v === 'string' && names[v] ? names[v] : renameAudio(v, names)
  return out as T
}

/** Read a musi-sounds.json. Null when it is not one. Nothing in it is trusted further than its shape. */
export function readSounds(text: string): SoundsPack | null {
  let p: unknown
  try {
    p = JSON.parse(text)
  } catch {
    return null
  }
  const o = p as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || o.musiSounds !== 1 || !Array.isArray(o.sounds)) return null
  const sounds: SoundsPack['sounds'] = []
  for (const s of o.sounds as Record<string, unknown>[]) {
    if (!s || typeof s.name !== 'string' || typeof s.plugin !== 'string' || !/^[a-z0-9-]+$/.test(s.plugin)) continue
    const params: Record<string, number> = {}
    if (s.params && typeof s.params === 'object') for (const [k, v] of Object.entries(s.params as Record<string, unknown>)) if (typeof v === 'number' && isFinite(v)) params[k] = v
    sounds.push({ name: s.name.slice(0, 80), plugin: s.plugin, params, data: s.data })
  }
  if (!sounds.length) return null
  const audio: Record<string, string> = {}
  if (o.audio && typeof o.audio === 'object') for (const [k, v] of Object.entries(o.audio as Record<string, unknown>)) if (typeof v === 'string' && !v.split('/').includes('..')) audio[k] = v
  const str = (k: string) => (typeof o[k] === 'string' ? { [k]: (o[k] as string).slice(0, 300) } : {})
  return { name: typeof o.name === 'string' ? o.name.slice(0, 80) : 'Sound pack', ...str('by'), ...str('licence'), ...str('about'), sounds: sounds.slice(0, 64), audio }
}
