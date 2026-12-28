import { dbDel, dbGet, dbPut } from './db'
import { folder } from './folder'

/**
 * Storage for recordings and imported audio. Uses the origin-private file
 * system where it can be written from the page, IndexedDB blobs otherwise.
 */
let dirP: Promise<FileSystemDirectoryHandle | null> | null = null

function dir(): Promise<FileSystemDirectoryHandle | null> {
  if (!dirP) {
    dirP = (async () => {
      try {
        if (!navigator.storage?.getDirectory) return null
        const root = await navigator.storage.getDirectory()
        const d = await root.getDirectoryHandle('audio', { create: true })
        // Older Safari has OPFS but no createWritable on the main thread.
        const probe = await d.getFileHandle('.probe', { create: true })
        if (typeof (probe as FileSystemFileHandle).createWritable !== 'function') return null
        return d
      } catch {
        return null
      }
    })()
  }
  return dirP
}

/** Store audio, and copy it into the songs folder when one is in use. */
export async function putAudio(id: string, blob: Blob): Promise<void> {
  let kept = false
  let failure: unknown
  try {
    await putLocal(id, blob)
    kept = true
  } catch (err) {
    failure = err
  }
  const f = folder()
  if (f) {
    try {
      await f.putAudio(id, blob)
      kept = true
    } catch (err) {
      failure = err
      console.warn('Could not copy audio into the folder', err)
    }
  }
  if (!kept) throw failure
}

export async function getAudio(id: string): Promise<Blob | undefined> {
  let blob: Blob | undefined
  try {
    blob = await getLocal(id)
  } catch {
    /* storage unavailable: try the folder */
  }
  if (blob) return blob
  const f = folder()
  blob = f ? await f.getAudio(id) : undefined
  // keep a copy inside the app too, so the next start does not depend on the folder
  if (blob) void putLocal(id, blob).catch(() => {})
  return blob
}

/** The copy kept inside the app's own storage, whatever the folder has. */
export const getAudioLocal = (id: string) => getLocal(id).catch(() => undefined)

/** Store audio inside the app only, never in the songs folder. */
export const putAudioLocal = (id: string, blob: Blob) => putLocal(id, blob)

async function putLocal(id: string, blob: Blob): Promise<void> {
  const d = await dir()
  if (d) {
    try {
      const fh = await d.getFileHandle(id, { create: true })
      const w = await fh.createWritable()
      try {
        await w.write(blob)
        await w.close()
      } catch (err) {
        await w.abort?.().catch(() => {})
        throw err
      }
      return
    } catch {
      // no room, say. The file is there all the same, and empty: it must not hide the copy that goes into IndexedDB
      await d.removeEntry(id).catch(() => {})
    }
  }
  await dbPut('audio', id, blob)
}

async function getLocal(id: string): Promise<Blob | undefined> {
  const d = await dir()
  if (d) {
    try {
      const fh = await d.getFileHandle(id)
      const file = await fh.getFile()
      // an empty one is still being written, or never was
      if (file.size) return file
    } catch {
      /* not in OPFS */
    }
  }
  return dbGet<Blob>('audio', id)
}

export async function delAudio(id: string): Promise<void> {
  const d = await dir()
  if (d) {
    try {
      await d.removeEntry(id)
    } catch {
      /* ignore */
    }
  }
  await dbDel('audio', id)
}

/** Ask the browser not to evict our data. */
export function persist() {
  navigator.storage?.persist?.().catch(() => {})
}
