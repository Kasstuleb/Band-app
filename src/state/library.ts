import { useSyncExternalStore } from 'react'
import { uid } from '../core/time'
import type { PluginState, Project } from '../core/types'
import { dbAll, dbDel, dbPut } from './db'
import { safeName, saveFile } from './files'
import { folder } from './folder'

/** Things the user saved for reuse: presets (and drum kits), effect chains, song templates. */
export interface LibItem {
  id: string
  kind: 'preset' | 'chain' | 'template'
  name: string
  created: number
  /** preset: plugin type and state */
  plugin?: string
  params?: Record<string, number>
  data?: unknown
  /** chain: the effects in order */
  chain?: PluginState[]
  /** template: a whole project (without recordings) */
  project?: Project
}

let items: LibItem[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export async function loadLibrary() {
  let list: LibItem[] = []
  try {
    list = await dbAll<LibItem>('library')
  } catch {
    /* the app's own storage is unavailable */
  }
  const f = folder()
  if (f) {
    try {
      const onDisk = await f.listItems<LibItem>()
      const ids = new Set(onDisk.map((i) => i.id))
      // what the folder does not have yet is copied there
      for (const it of list) if (!ids.has(it.id)) await f.saveItem(it).catch(() => {})
      list = [...onDisk, ...list.filter((i) => !ids.has(i.id))]
    } catch (err) {
      console.warn('Could not read the library folder', err)
    }
  }
  items = list.sort((a, b) => a.name.localeCompare(b.name))
  emit()
}

export function useLibrary(): LibItem[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => items,
  )
}

export async function saveItem(item: Omit<LibItem, 'id' | 'created'> & { id?: string }) {
  const full: LibItem = { ...item, id: item.id ?? uid(), created: Date.now() }
  let kept = false
  let failure: unknown
  try {
    await dbPut('library', full.id, full)
    kept = true
  } catch (err) {
    failure = err
  }
  const f = folder()
  if (f) {
    try {
      await f.saveItem(full)
      kept = true
    } catch (err) {
      failure = err
    }
  }
  if (!kept) throw failure
  items = [...items.filter((i) => i.id !== full.id), full].sort((a, b) => a.name.localeCompare(b.name))
  emit()
  return full
}

export async function deleteItem(id: string) {
  await dbDel('library', id).catch(() => {})
  await folder()?.removeItem(id)
  items = items.filter((i) => i.id !== id)
  emit()
}

const EXT: Record<LibItem['kind'], string> = { preset: 'musipreset', chain: 'musichain', template: 'musitemplate' }

export function exportItem(item: LibItem) {
  const blob = new Blob([JSON.stringify({ band: 1, ...item }, null, 1)], { type: 'application/json' })
  return saveFile(blob, `${safeName(item.name)}.${EXT[item.kind]}.json`)
}

/** Import one or more exported items. Returns how many were added. Throws when one could not be kept. */
export async function importItems(files: File[]): Promise<number> {
  let n = 0
  for (const f of files) {
    let raw: LibItem | LibItem[]
    try {
      raw = JSON.parse(await f.text()) as LibItem | LibItem[]
    } catch {
      continue // not one of ours
    }
    for (const it of Array.isArray(raw) ? raw : [raw]) {
      if (!it || !it.kind || !it.name) continue
      await saveItem({ ...it, id: uid() })
      n++
    }
  }
  return n
}
