import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { instTrack, midiClip, newProject, note } from '../src/core/factory'
import type { Project } from '../src/core/types'
import { setFolder, SongFolder, type DeskFs, type DeskShell } from '../src/state/folder'
import { adoptFolder, deleteProject, listProjects, loadProject, saveProject } from '../src/state/projects'

;(globalThis as unknown as { window: unknown }).window = globalThis

const enc = new TextEncoder()
const dec = new TextDecoder()
const ROOT = '~/Music/Band'

/** Just enough of a file system for these tests. */
function makeFs() {
  const files = new Map<string, Uint8Array>()
  const dirs = new Set<string>()
  const fs: DeskFs = {
    readFile: (async (path: string, encoding?: 'utf8') => {
      const f = files.get(path)
      if (!f) throw new Error('ENOENT: ' + path)
      return encoding ? dec.decode(f) : f.slice()
    }) as DeskFs['readFile'],
    async writeFile(path, data) {
      files.set(path, typeof data === 'string' ? enc.encode(data) : data.slice())
    },
    async appendFile(path, data) {
      const old = files.get(path) ?? new Uint8Array(0)
      const add = typeof data === 'string' ? enc.encode(data) : data
      const out = new Uint8Array(old.length + add.length)
      out.set(old)
      out.set(add, old.length)
      files.set(path, out)
    },
    async readdir(path) {
      return [...files.keys()].filter((p) => p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/')).map((p) => ({ name: p.slice(path.length + 1), isFile: true, isDirectory: false }))
    },
    async exists(path) {
      return files.has(path) || dirs.has(path)
    },
    async mkdir(path) {
      dirs.add(path)
    },
    async rename(from, to) {
      const f = files.get(from)
      if (!f) throw new Error('ENOENT: ' + from)
      files.delete(from)
      files.set(to, f)
    },
  }
  const trashed: string[] = []
  const shell: DeskShell = {
    async trashItem(path) {
      files.delete(path)
      trashed.push(path)
    },
    async showItemInFolder() {},
  }
  return { files, fs, shell, trashed }
}

function song(name: string): Project {
  const p = newProject(name)
  const t = instTrack('polysynth', undefined, 'Keys', 0)
  t.clips = [midiClip(0, 4, [note(0, 1, 60)])]
  p.tracks = [t]
  return p
}
const onDisk = (files: Map<string, Uint8Array>, name: string) => (JSON.parse(dec.decode(files.get(`${ROOT}/Songs/${name}.json`)!)) as { project: Project }).project
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => setFolder(null))

describe('moving from the app’s own storage to a folder', () => {
  it('copies the songs the app already holds, and keeps both in step afterwards', async () => {
    const a = song('First')
    const b = song('Second')
    await saveProject(a)
    await saveProject(b)
    const d = makeFs()
    const f = new SongFolder(d.fs, d.shell)
    await f.open()
    expect(await adoptFolder(f)).toBe(2)
    expect([...d.files.keys()].filter((p) => p.includes('/Songs/')).sort()).toEqual([`${ROOT}/Songs/First.json`, `${ROOT}/Songs/Second.json`])
    expect(onDisk(d.files, 'First').tracks[0].clips).toEqual(a.tracks[0].clips)
    // nothing to copy the second time
    const f2 = new SongFolder(d.fs, d.shell)
    await f2.open()
    expect(await adoptFolder(f2)).toBe(0)
    // a later save reaches the file as well
    await saveProject({ ...a, bpm: 97 })
    expect(onDisk(d.files, 'First').bpm).toBe(97)
    expect((await listProjects()).map((m) => m.name).sort()).toEqual(['First', 'Second'])
    await deleteProject(a.id)
    await deleteProject(b.id)
  })

  it('a song edited while the folder was not in use is copied over when it comes back', async () => {
    const a = song('Offline edit')
    const d = makeFs()
    const f = new SongFolder(d.fs, d.shell)
    await f.open()
    await adoptFolder(f)
    await saveProject(a)
    // permission lapses (a new version of the app): saves go to the app's storage only
    setFolder(null)
    await wait(5)
    await saveProject({ ...a, bpm: 141 })
    expect(onDisk(d.files, 'Offline edit').bpm).toBe(a.bpm)
    // permission is given again
    const f2 = new SongFolder(d.fs, d.shell)
    await f2.open()
    expect(await adoptFolder(f2)).toBe(1)
    expect(onDisk(d.files, 'Offline edit').bpm).toBe(141)
    expect((await loadProject(a.id))!.bpm).toBe(141)
    await deleteProject(a.id)
  })

  it('a file restored from a backup is used, and is not overwritten by the copy in the app', async () => {
    const a = song('Restored')
    const d = makeFs()
    const f = new SongFolder(d.fs, d.shell)
    await f.open()
    await adoptFolder(f)
    await saveProject({ ...a, bpm: 100 })
    const backup = d.files.get(`${ROOT}/Songs/Restored.json`)!.slice()
    await wait(5)
    await saveProject({ ...a, bpm: 180 })
    // the person puts yesterday's file back while the app is closed
    d.files.set(`${ROOT}/Songs/Restored.json`, backup)
    const f2 = new SongFolder(d.fs, d.shell)
    await f2.open()
    expect(await adoptFolder(f2)).toBe(0)
    expect((await loadProject(a.id))!.bpm).toBe(100)
    expect(onDisk(d.files, 'Restored').bpm).toBe(100)
    await deleteProject(a.id)
  })

  it('a song that exists only as a file shows up and opens', async () => {
    const other = song('From another Mac')
    const d = makeFs()
    d.files.set(`${ROOT}/Songs/From another Mac.json`, enc.encode(JSON.stringify({ band: 1, kind: 'song', project: { ...other, modified: 42 } })))
    const f = new SongFolder(d.fs, d.shell)
    await f.open()
    await adoptFolder(f)
    expect((await listProjects()).map((m) => m.name)).toContain('From another Mac')
    expect((await loadProject(other.id))!.name).toBe('From another Mac')
    await deleteProject(other.id)
    expect(d.trashed).toEqual([`${ROOT}/Songs/From another Mac.json`])
  })
})

describe('recordings move too', () => {
  it('audio a song uses is copied into the folder with it, and audio that is only in the folder is still found', async () => {
    const { putAudio, getAudio } = await import('../src/state/audiostore')
    const { audioClip, newTrack } = await import('../src/core/factory')
    const bytes = new Uint8Array(5000)
    bytes.set(enc.encode('RIFF'))
    bytes[4999] = 77
    await putAudio('take1', new Blob([bytes], { type: 'audio/wav' }))
    const p = song('With a take')
    const t = newTrack('audio', 'Voice', 1)
    t.clips = [audioClip(0, 'take1', 0.1, 'Take')]
    p.tracks.push(t)
    await saveProject(p)
    const d = makeFs()
    const f = new SongFolder(d.fs, d.shell)
    await f.open()
    await adoptFolder(f)
    expect(d.files.get(`${ROOT}/Audio/take1.wav`)!.length).toBe(5000)
    // a new recording made while the folder is in use goes straight there
    await putAudio('take2', new Blob([bytes], { type: 'audio/wav' }))
    expect(d.files.has(`${ROOT}/Audio/take2.wav`)).toBe(true)
    // audio that exists only as a file (the app's own storage lost it, or the folder came from another Mac)
    d.files.set(`${ROOT}/Audio/take3.wav`, bytes.slice())
    await f.scan()
    const back = await getAudio('take3')
    expect(back).toBeDefined()
    expect(new Uint8Array(await back!.arrayBuffer())[4999]).toBe(77)
  })
})
