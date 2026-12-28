import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { builtinAudio } from '../core/drumkit'
import { migrate } from '../core/factory'
import { uid } from '../core/time'
import type { Project } from '../core/types'
import { host } from '../audio/host'
import { getAudio, getAudioLocal, persist, putAudio } from './audiostore'
import { dbAll, dbDel, dbGet, dbPut } from './db'
import { local } from './claude'
import { safeName, saveFile } from './files'
import { folder, pickCopy, setFolder, type SongFolder } from './folder'
import { store } from './store'
import { ui } from './ui'

export interface ProjectMeta {
  id: string
  name: string
  modified: number
  tracks: number
  bpm: number
}

const meta = (p: Project): ProjectMeta => ({ id: p.id, name: p.name, modified: p.modified, tracks: p.tracks.length, bpm: p.bpm })

/**
 * Songs are kept in the app's own storage and, when a folder on the computer
 * is in use, as files there too. `stamps` remembers the save time last written
 * into each file, which is how a file replaced outside the app is noticed.
 */
let stamps: Record<string, number> = {}
function noteStamp(id: string, modified: number | null) {
  if (modified === null) delete stamps[id]
  else stamps[id] = modified
  void dbPut('kv', 'folder.stamps', stamps).catch(() => {})
}
let warned = false
function folderTrouble(err: unknown) {
  console.warn('Could not write to the songs folder', err)
  if (warned) return
  warned = true
  ui.toast('MUSI could not write to its folder just now. Your song is still saved inside the app.', 6000)
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const byId = new Map<string, ProjectMeta>()
  try {
    for (const p of await dbAll<Project>('projects')) byId.set(p.id, meta(p))
  } catch {
    /* the app's own storage is unavailable: the folder may still have songs */
  }
  const f = folder()
  if (f) for (const m of f.list()) if (pickCopy(byId.get(m.id), m, stamps[m.id]) === m) byId.set(m.id, m)
  return [...byId.values()].sort((a, b) => b.modified - a.modified)
}

export async function saveProject(p: Project) {
  const stamped = { ...p, modified: Date.now() }
  let kept = false
  let failure: unknown
  try {
    await dbPut('projects', p.id, stamped)
    kept = true
  } catch (err) {
    failure = err
  }
  const f = folder()
  if (f) {
    try {
      await f.save(stamped)
      noteStamp(p.id, stamped.modified)
      kept = true
    } catch (err) {
      failure = err
      folderTrouble(err)
    }
  }
  if (!kept) throw failure
  local.set('band.last', p.id)
}

export async function loadProject(id: string): Promise<Project | null> {
  let stored: Project | null = null
  try {
    stored = (await dbGet<Project>('projects', id)) ?? null
  } catch {
    /* fall back to the folder */
  }
  let onDisk: Project | null = null
  const f = folder()
  if (f?.has(id)) {
    try {
      onDisk = await f.load(id)
    } catch (err) {
      console.warn('Could not read the song file', err)
    }
  }
  const p = pickCopy(stored, onDisk, stamps[id])
  return p ? migrate(p) : null
}

export async function deleteProject(id: string) {
  await dbDel('projects', id).catch(() => {})
  await folder()?.remove(id)
  noteStamp(id, null)
}
export const lastProjectId = () => local.get('band.last')

/**
 * Start keeping songs in a folder. Songs and audio the app already holds are
 * copied there, unless the folder has its own, newer or replaced, version.
 * Returns how many songs were copied.
 */
export async function adoptFolder(f: SongFolder): Promise<number> {
  stamps = (await dbGet<Record<string, number>>('kv', 'folder.stamps').catch(() => undefined)) ?? {}
  setFolder(f)
  let all: Project[] = []
  try {
    all = await dbAll<Project>('projects')
  } catch {
    /* nothing stored in the app */
  }
  let copied = 0
  for (const p of all) {
    try {
      const disk = f.modified(p.id)
      if (disk < 0 || (disk === stamps[p.id] && disk < p.modified)) {
        await f.save(p)
        noteStamp(p.id, p.modified)
        copied++
      }
      for (const id of host.audioIds(p)) {
        if (f.hasAudio(id)) continue
        const blob = await getAudioLocal(id)
        if (blob) await f.putAudio(id, blob)
      }
    } catch (err) {
      console.warn('Could not copy a song into the folder', err)
    }
  }
  return copied
}

let timer = 0
let savedRev = -1
/** Save the open project shortly after every change. */
export function initAutosave() {
  persist()
  store.subscribe(() => {
    if (!ui.state.started) return
    clearTimeout(timer)
    timer = window.setTimeout(flushSave, 700)
  })
  window.addEventListener('pagehide', () => void flushSave())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flushSave()
  })
}

let saving: Promise<boolean> = Promise.resolve(true)
/** Save now what has changed. Resolves when it is kept: true, or false when it could not be (the player has been told). */
export function flushSave(): Promise<boolean> {
  clearTimeout(timer)
  // nothing new since the last save, which may still be under way
  if (!ui.state.started || savedRev === store.rev) return saving
  const rev = (savedRev = store.rev)
  saving = saveProject(store.project).then(
    () => true,
    (err) => {
      console.warn(err)
      ui.toast('Could not save. Storage may be full.')
      // not saved after all: the next look tries again, edit or no edit
      if (savedRev === rev) savedRev = -1
      return false
    },
  )
  return saving
}

/** Open a project in the app. */
export function openProject(p: Project) {
  host.stop()
  // the song that was open, with whatever was changed in the last second
  void flushSave()
  const sel = p.tracks.find((t) => t.kind !== 'bus')
  p = { ...p, tracks: p.tracks.map((t) => (t.arm === (t === sel) ? t : { ...t, arm: t === sel })) }
  store.load(p)
  host.seek(0)
  const first = sel ?? p.tracks[0]
  ui.set({ selTrack: first?.id ?? null, selClip: first?.clips[0]?.id ?? null, started: true, dialog: null, browser: false, pattern: 0 })
  savedRev = -1
  void flushSave()
}

// ---------------------------------------------------------------- one-file export / import

/** A project as one file: a zip with project.json and the audio it uses. `missing` counts the recordings that are not on this device. */
export async function exportProject(p: Project): Promise<{ ok: boolean; missing: number }> {
  let missing = 0
  const files: Record<string, Uint8Array> = { 'project.json': strToU8(JSON.stringify(p)) }
  for (const id of host.audioIds(p)) {
    const blob = await getAudio(id)
    if (blob) files['audio/' + id] = new Uint8Array(await blob.arrayBuffer())
    // the sounds that come with the app are fetched when they are wanted, here or wherever the song is opened
    else if (!builtinAudio(id)) missing++
  }
  const zip = zipSync(files, { level: 0 })
  return { ok: await saveFile(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), safeName(p.name) + '.musi'), missing }
}

export async function importProject(file: Blob): Promise<Project> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const json = files['project.json']
  if (!json) throw new Error('This is not a MUSI project file')
  const p = migrate(JSON.parse(strFromU8(json)) as Project)
  p.id = uid()
  for (const [name, data] of Object.entries(files)) {
    if (name.startsWith('audio/') && data.length) await putAudio(name.slice(6), new Blob([data as Uint8Array<ArrayBuffer>]))
  }
  await saveProject(p)
  return p
}
