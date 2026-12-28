/**
 * Recordings for the instruments that come with the app. They are not part of the app (its code is public and not
 * every recording may be handed on that way), so the player brings them in once on each device, as a zip with a
 * `musi-pack.json` in it. A song never says that it uses a pack: without one the instrument plays its own sound.
 */
export const PACK_FILE = 'musi-pack.json'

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
  }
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
