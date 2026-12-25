import { beforeEach, describe, expect, it } from 'vitest'
import { instTrack, midiClip, newProject, note } from '../src/core/factory'
import type { Project } from '../src/core/types'
import { audioExt, fileNameFor, pickCopy, setFolder, SongFolder, type DeskFs, type DeskShell } from '../src/state/folder'

// the storage modules expect a browser; in these tests there is none, which
// also stands in for "the app's own storage is unavailable"
;(globalThis as unknown as { window: unknown }).window = globalThis

const enc = new TextEncoder()
const dec = new TextDecoder()

/** A stand-in for the desktop file API: files in memory, errors named as the real one names them. */
class FakeFs implements DeskFs {
  files = new Map<string, Uint8Array>()
  dirs = new Set<string>()
  appends = 0
  /** when set, every write is refused with this code */
  refuse = ''
  private no(path: string) {
    return new Error(`ENOENT: no such file or directory, '${path}'`)
  }
  private guard() {
    if (this.refuse) throw new Error(`${this.refuse}: refused`)
  }
  readFile(path: string, encoding: 'utf8'): Promise<string>
  readFile(path: string): Promise<Uint8Array>
  async readFile(path: string, encoding?: 'utf8'): Promise<string | Uint8Array> {
    const f = this.files.get(path)
    if (!f) throw this.no(path)
    return encoding ? dec.decode(f) : f.slice()
  }
  async writeFile(path: string, data: string | Uint8Array) {
    this.guard()
    this.files.set(path, typeof data === 'string' ? enc.encode(data) : data.slice())
  }
  async appendFile(path: string, data: string | Uint8Array) {
    this.guard()
    this.appends++
    const old = this.files.get(path) ?? new Uint8Array(0)
    const add = typeof data === 'string' ? enc.encode(data) : data
    const out = new Uint8Array(old.length + add.length)
    out.set(old)
    out.set(add, old.length)
    this.files.set(path, out)
  }
  async readdir(path: string) {
    if (!this.dirs.has(path)) throw this.no(path)
    const out = new Map<string, { name: string; isFile: boolean; isDirectory: boolean }>()
    for (const p of this.files.keys()) if (p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/')) out.set(p, { name: p.slice(path.length + 1), isFile: true, isDirectory: false })
    for (const d of this.dirs) if (d.startsWith(path + '/') && !d.slice(path.length + 1).includes('/')) out.set(d, { name: d.slice(path.length + 1), isFile: false, isDirectory: true })
    return [...out.values()]
  }
  async exists(path: string) {
    return this.files.has(path) || this.dirs.has(path)
  }
  async mkdir(path: string) {
    this.guard()
    const parts = path.split('/')
    for (let i = 1; i <= parts.length; i++) this.dirs.add(parts.slice(0, i).join('/'))
  }
  async rename(from: string, to: string) {
    this.guard()
    const f = this.files.get(from)
    if (!f) throw this.no(from)
    this.files.delete(from)
    this.files.set(to, f)
  }
  names(dir: string) {
    return [...this.files.keys()].filter((p) => p.startsWith(dir + '/')).map((p) => p.slice(dir.length + 1)).sort()
  }
}
class FakeShell implements DeskShell {
  trashed: string[] = []
  shown: string[] = []
  constructor(private fs: FakeFs) {}
  async trashItem(path: string) {
    if (!this.fs.files.has(path)) throw new Error('ENOENT: nothing there')
    this.fs.files.delete(path)
    this.trashed.push(path)
  }
  async showItemInFolder(path: string) {
    this.shown.push(path)
  }
}

const ROOT = '~/Music/Band'
function song(name: string, modified = 1000): Project {
  const p = newProject(name)
  const t = instTrack('polysynth', undefined, 'Keys', 0)
  t.clips = [midiClip(0, 4, [note(0, 1, 60), note(1, 1, 64)])]
  p.tracks = [t]
  p.modified = modified
  return p
}

let fs: FakeFs
let shell: FakeShell
let f: SongFolder
beforeEach(async () => {
  fs = new FakeFs()
  shell = new FakeShell(fs)
  f = new SongFolder(fs, shell)
  await f.open()
  setFolder(null)
})

describe('songs folder', () => {
  it('sets up its folders and a note that explains them, once', async () => {
    for (const d of ['Songs', 'Audio', 'Library/Presets', 'Library/Effect chains', 'Library/Templates', 'Exports']) expect(fs.dirs.has(`${ROOT}/${d}`), d).toBe(true)
    expect(dec.decode(fs.files.get(`${ROOT}/About this folder.txt`)!)).toContain('MUSI keeps your music in this folder')
    fs.files.set(`${ROOT}/About this folder.txt`, enc.encode('my own notes'))
    await new SongFolder(fs, shell).open()
    expect(dec.decode(fs.files.get(`${ROOT}/About this folder.txt`)!)).toBe('my own notes')
    expect(f.list()).toEqual([])
  })

  it('writes a song as one file named after it, and reads it back whole', async () => {
    const p = song('Night Drive')
    await f.save(p)
    expect(fs.names(`${ROOT}/Songs`)).toEqual(['Night Drive.json'])
    expect(f.list()).toEqual([{ id: p.id, name: 'Night Drive', modified: 1000, tracks: 1, bpm: p.bpm }])
    expect(await f.load(p.id)).toEqual(p)
    // a second app start finds it by reading the folder
    const again = new SongFolder(fs, shell)
    await again.open()
    expect(again.list().map((m) => m.name)).toEqual(['Night Drive'])
    expect(await again.load(p.id)).toEqual(p)
  })

  it('a renamed song takes its file along and leaves nothing behind', async () => {
    const p = song('Draft')
    await f.save(p)
    await f.save({ ...p, name: 'Final mix', modified: 2000 })
    expect(fs.names(`${ROOT}/Songs`)).toEqual(['Final mix.json'])
    expect(shell.trashed).toEqual([])
    expect((await f.load(p.id))!.name).toBe('Final mix')
  })

  it('two songs with the same name get two files', async () => {
    const a = song('Idea')
    const b = song('Idea')
    await f.save(a)
    await f.save(b)
    await f.save({ ...a, modified: 3000 })
    expect(fs.names(`${ROOT}/Songs`)).toEqual(['Idea (2).json', 'Idea.json'])
    expect((await f.load(a.id))!.id).toBe(a.id)
    expect((await f.load(b.id))!.id).toBe(b.id)
  })

  it('saves of one song land in order even when they overlap', async () => {
    const p = song('Busy')
    await Promise.all([f.save({ ...p, modified: 1 }), f.save({ ...p, modified: 2 }), f.save({ ...p, modified: 3 })])
    expect((await f.load(p.id))!.modified).toBe(3)
    expect(fs.names(`${ROOT}/Songs`)).toEqual(['Busy.json'])
  })

  it('a copy made in the Finder becomes a song of its own', async () => {
    const p = song('Loop')
    await f.save(p)
    fs.files.set(`${ROOT}/Songs/Loop copy.json`, fs.files.get(`${ROOT}/Songs/Loop.json`)!.slice())
    await f.scan()
    const ids = f.list().map((m) => m.id)
    expect(ids.length).toBe(2)
    expect(new Set(ids).size).toBe(2)
    expect(ids).toContain(p.id)
    const other = ids.find((i) => i !== p.id)!
    expect((await f.load(other))!.id).toBe(other)
  })

  it('leaves files it cannot read alone', async () => {
    await f.save(song('Good'))
    fs.files.set(`${ROOT}/Songs/broken.json`, enc.encode('{"project": {"id": '))
    fs.files.set(`${ROOT}/Songs/notes.json`, enc.encode('{"hello": 1}'))
    fs.files.set(`${ROOT}/Songs/.DS_Store`, new Uint8Array([0, 1, 2]))
    await f.scan()
    expect(f.list().map((m) => m.name)).toEqual(['Good'])
    expect(fs.files.has(`${ROOT}/Songs/broken.json`)).toBe(true)
  })

  it('deleting a song moves its file to the Trash', async () => {
    const p = song('Old one')
    await f.save(p)
    await f.remove(p.id)
    expect(shell.trashed).toEqual([`${ROOT}/Songs/Old one.json`])
    expect(f.list()).toEqual([])
    expect(await f.load(p.id)).toBeNull()
  })

  it('makes safe file names from any title', () => {
    expect(fileNameFor('A/B: C? "D"')).toBe('A B C D')
    expect(fileNameFor('  ..hidden  ')).toBe('hidden')
    expect(fileNameFor('')).toBe('Untitled')
    expect(fileNameFor('x'.repeat(300)).length).toBe(80)
    expect(fileNameFor('Öö õhtu 夜')).toBe('Öö õhtu 夜')
  })
})

describe('audio in the folder', () => {
  it('stores a long recording in pieces and reads back the same bytes', async () => {
    const bytes = new Uint8Array(9 * 1024 * 1024 + 123)
    bytes.set(enc.encode('RIFF'))
    for (let i = 4; i < bytes.length; i += 4099) bytes[i] = i & 255
    await f.putAudio('rec1', new Blob([bytes]))
    expect(fs.names(`${ROOT}/Audio`)).toEqual(['rec1.wav'])
    expect(fs.appends).toBe(2)
    const back = await f.getAudio('rec1')
    expect(back!.type).toBe('audio/wav')
    const got = new Uint8Array(await back!.arrayBuffer())
    expect(got.length).toBe(bytes.length)
    let same = true
    for (let i = 0; i < got.length; i += 997) if (got[i] !== bytes[i]) same = false
    expect(same).toBe(true)
    // found again after a restart, and not written twice
    const again = new SongFolder(fs, shell)
    await again.open()
    expect(again.hasAudio('rec1')).toBe(true)
    await again.putAudio('rec1', new Blob([new Uint8Array(10)]))
    expect(fs.files.get(`${ROOT}/Audio/rec1.wav`)!.length).toBe(bytes.length)
  })

  it('names files by what they are', () => {
    const b = (s: string) => enc.encode(s.padEnd(12, ' '))
    expect(audioExt('audio/wav', b(''))).toBe('wav')
    expect(audioExt('audio/mpeg', b(''))).toBe('mp3')
    expect(audioExt('audio/x-m4a', b(''))).toBe('m4a')
    expect(audioExt('', b('RIFF'))).toBe('wav')
    expect(audioExt('', b('fLaC'))).toBe('flac')
    expect(audioExt('', b('OggS'))).toBe('ogg')
    expect(audioExt('', b('ID3'))).toBe('mp3')
    expect(audioExt('', b('    ftypM4A '))).toBe('m4a')
    expect(audioExt('', b('????'))).toBe('audio')
  })

  it('a missing file is simply not there', async () => {
    expect(await f.getAudio('nope')).toBeUndefined()
  })
})

describe('library and exports in the folder', () => {
  it('keeps presets, chains and templates as files in their own folders', async () => {
    await f.saveItem({ id: 'p1', kind: 'preset', name: 'Fat bass' } as never)
    await f.saveItem({ id: 'c1', kind: 'chain', name: 'My vocal' } as never)
    await f.saveItem({ id: 't1', kind: 'template', name: 'Live set' } as never)
    expect(fs.names(`${ROOT}/Library`)).toEqual(['Effect chains/My vocal.json', 'Presets/Fat bass.json', 'Templates/Live set.json'])
    const again = new SongFolder(fs, shell)
    await again.open()
    expect((await again.listItems()).map((i) => i.id).sort()).toEqual(['c1', 'p1', 't1'])
    await again.saveItem({ id: 'p1', kind: 'preset', name: 'Fatter bass' } as never)
    expect(fs.names(`${ROOT}/Library/Presets`)).toEqual(['Fatter bass.json'])
    await again.removeItem('c1')
    expect(shell.trashed).toEqual([`${ROOT}/Library/Effect chains/My vocal.json`])
  })

  it('exports are plain files and never overwrite an earlier one', async () => {
    const a = await f.exportFile('Song.wav', new Blob([new Uint8Array([1, 2, 3])]))
    const b = await f.exportFile('Song.wav', new Blob([new Uint8Array([4, 5])]))
    expect(a).toBe(`${ROOT}/Exports/Song.wav`)
    expect(b).toBe(`${ROOT}/Exports/Song (2).wav`)
    expect([...fs.files.get(a)!]).toEqual([1, 2, 3])
    expect([...fs.files.get(b)!]).toEqual([4, 5])
    await f.reveal(b)
    expect(shell.shown).toEqual([b])
  })
})

describe('choosing between the copy in the app and the file', () => {
  const s = (modified: number) => ({ modified })
  it('uses whichever exists', () => {
    expect(pickCopy(null, s(5), undefined)).toEqual(s(5))
    expect(pickCopy(s(5), null, 5)).toEqual(s(5))
    expect(pickCopy(null, null, undefined)).toBeNull()
  })
  it('the newer one wins, the file on a tie', () => {
    const file = s(10)
    const app = s(10)
    expect(pickCopy(app, file, 10)).toBe(file)
    expect(pickCopy(s(20), file, 10)).toEqual(s(20)) // a save that never reached the folder
    expect(pickCopy(s(5), file, 10)).toBe(file)
  })
  it('a file replaced outside the app wins even when it is older', () => {
    const restored = s(3)
    expect(pickCopy(s(20), restored, 10)).toBe(restored)
  })
})

describe('songs through the app when only the folder can store them', () => {
  it('lists, saves, opens and deletes songs from the folder alone', async () => {
    const projects = await import('../src/state/projects')
    expect(await projects.adoptFolder(f)).toBe(0)
    const p = song('Only on disk')
    await projects.saveProject(p)
    expect(fs.names(`${ROOT}/Songs`)).toEqual(['Only on disk.json'])
    const list = await projects.listProjects()
    expect(list.map((m) => [m.id, m.name])).toEqual([[p.id, 'Only on disk']])
    const back = await projects.loadProject(p.id)
    expect(back!.tracks[0].clips[0]).toEqual(p.tracks[0].clips[0])
    await projects.deleteProject(p.id)
    expect(await projects.listProjects()).toEqual([])
    expect(shell.trashed).toEqual([`${ROOT}/Songs/Only on disk.json`])
  })

  it('says so when a song could be saved nowhere', async () => {
    const projects = await import('../src/state/projects')
    await projects.adoptFolder(f)
    fs.refuse = 'EPERM'
    await expect(projects.saveProject(song('Lost'))).rejects.toThrow()
    fs.refuse = ''
    await projects.saveProject(song('Kept'))
    expect(fs.names(`${ROOT}/Songs`)).toEqual(['Kept.json'])
  })
})
