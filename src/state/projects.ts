import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { migrate } from '../core/factory'
import { uid } from '../core/time'
import type { Project } from '../core/types'
import { host } from '../audio/host'
import { getAudio, persist, putAudio } from './audiostore'
import { dbAll, dbDel, dbGet, dbPut } from './db'
import { local } from './claude'
import { safeName, saveFile } from './files'
import { store } from './store'
import { ui } from './ui'

export interface ProjectMeta {
  id: string
  name: string
  modified: number
  tracks: number
  bpm: number
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const all = await dbAll<Project>('projects')
  return all.map((p) => ({ id: p.id, name: p.name, modified: p.modified, tracks: p.tracks.length, bpm: p.bpm })).sort((a, b) => b.modified - a.modified)
}

export async function saveProject(p: Project) {
  await dbPut('projects', p.id, { ...p, modified: Date.now() })
  local.set('band.last', p.id)
}

export async function loadProject(id: string): Promise<Project | null> {
  const p = await dbGet<Project>('projects', id)
  return p ? migrate(p) : null
}

export const deleteProject = (id: string) => dbDel('projects', id)
export const lastProjectId = () => local.get('band.last')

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

export async function flushSave() {
  clearTimeout(timer)
  if (!ui.state.started || savedRev === store.rev) return
  savedRev = store.rev
  try {
    await saveProject(store.project)
  } catch (err) {
    console.warn(err)
    ui.toast('Could not save. Storage may be full.')
  }
}

/** Open a project in the app. */
export function openProject(p: Project) {
  host.stop()
  const sel = p.tracks.find((t) => t.kind !== 'bus')
  p = { ...p, tracks: p.tracks.map((t) => (t.arm === (t === sel) ? t : { ...t, arm: t === sel })) }
  store.load(p)
  host.seek(0)
  const first = sel ?? p.tracks[0]
  ui.set({ selTrack: first?.id ?? null, selClip: first?.clips[0]?.id ?? null, started: true, dialog: null, pattern: 0 })
  savedRev = -1
  void flushSave()
}

// ---------------------------------------------------------------- one-file export / import

/** A project as one file: a zip with project.json and the audio it uses. */
export async function exportProject(p: Project) {
  const files: Record<string, Uint8Array> = { 'project.json': strToU8(JSON.stringify(p)) }
  for (const id of host.audioIds(p)) {
    const blob = await getAudio(id)
    if (blob) files['audio/' + id] = new Uint8Array(await blob.arrayBuffer())
  }
  const zip = zipSync(files, { level: 0 })
  return saveFile(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), safeName(p.name) + '.band')
}

export async function importProject(file: Blob): Promise<Project> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const json = files['project.json']
  if (!json) throw new Error('This is not a Band project file')
  const p = migrate(JSON.parse(strFromU8(json)) as Project)
  p.id = uid()
  for (const [name, data] of Object.entries(files)) {
    if (name.startsWith('audio/') && data.length) await putAudio(name.slice(6), new Blob([data as Uint8Array<ArrayBuffer>]))
  }
  await saveProject(p)
  return p
}
