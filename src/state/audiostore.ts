import { dbDel, dbGet, dbPut } from './db'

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

export async function putAudio(id: string, blob: Blob): Promise<void> {
  const d = await dir()
  if (d) {
    try {
      const fh = await d.getFileHandle(id, { create: true })
      const w = await fh.createWritable()
      await w.write(blob)
      await w.close()
      return
    } catch {
      /* fall through to IndexedDB */
    }
  }
  await dbPut('audio', id, blob)
}

export async function getAudio(id: string): Promise<Blob | undefined> {
  const d = await dir()
  if (d) {
    try {
      const fh = await d.getFileHandle(id)
      return await fh.getFile()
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
