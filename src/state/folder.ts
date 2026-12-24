/**
 * Songs as ordinary files in a folder on the computer.
 *
 * Used when Band runs as a desktop app installed from Claude and has been
 * allowed to use files. Layout, under ~/Music/Band:
 *
 *   Songs/<Song name>.json          one file per song (notes, sounds, mix)
 *   Audio/<id>.wav (or .mp3 ...)    recordings and imported audio the songs use
 *   Library/Presets|Effect chains|Templates/<name>.json
 *   Exports/                        WAV, MIDI and song files you export
 *
 * The class only talks to the small file interface below, so it can be tested
 * with a stand-in for the real one.
 */
import type { Project } from '../core/types'

/** The part of the desktop file API that is used here (shapes as Claude documents them). */
export interface DeskFs {
  readFile(path: string, encoding: 'utf8'): Promise<string>
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: string | Uint8Array, encoding?: 'utf8'): Promise<void>
  appendFile(path: string, data: string | Uint8Array): Promise<void>
  readdir(path: string): Promise<{ name: string; isFile: boolean; isDirectory: boolean }[]>
  exists(path: string): Promise<boolean>
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>
  rename(from: string, to: string): Promise<void>
}
export interface DeskShell {
  trashItem(path: string): Promise<void>
  showItemInFolder(path: string): Promise<void>
}

export interface SongMeta {
  id: string
  name: string
  modified: number
  tracks: number
  bpm: number
}

/** Anything with an id, a kind and a name can be kept in the library folder. */
export interface FolderItem {
  id: string
  kind: 'preset' | 'chain' | 'template'
  name: string
}

export const FOLDER = '~/Music/Band'
/** How the folder is named to the person. */
export const FOLDER_LABEL = 'Music ▸ Band'
const CHUNK = 4 * 1024 * 1024
const KIND_DIR: Record<FolderItem['kind'], string> = { preset: 'Presets', chain: 'Effect chains', template: 'Templates' }

const ABOUT = `Band keeps your music in this folder.

Songs         One file per song: the notes, sounds and mix.
Audio         Recordings and audio files your songs use. A song refers to
              these by name, so keep this folder next to Songs.
Library       Presets, drum kits, effect chains and templates you saved.
Exports       WAV, MIDI and song files you exported.

You can back this folder up or copy it to another Mac. To send one song to
someone, use "Save a copy as file" in Band's menu: that makes a single file
with the song and its audio together.

Deleting a song in Band moves its file to the Trash.
`

/** A file name made from a title: no characters a file system dislikes, not too long. */
export function fileNameFor(title: string): string {
  const s = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 80)
    .trim()
  return s || 'Untitled'
}

/** The file extension for stored audio, from its type or its first bytes. */
export function audioExt(type: string, head: Uint8Array): string {
  const t = type.toLowerCase()
  if (t.includes('wav')) return 'wav'
  if (t.includes('mpeg') || t.includes('mp3')) return 'mp3'
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a'
  if (t.includes('ogg')) return 'ogg'
  if (t.includes('flac')) return 'flac'
  if (t.includes('aif')) return 'aiff'
  const tag = String.fromCharCode(...head.subarray(0, 4))
  if (tag === 'RIFF') return 'wav'
  if (tag === 'fLaC') return 'flac'
  if (tag === 'OggS') return 'ogg'
  if (tag === 'FORM') return 'aiff'
  if (tag.startsWith('ID3') || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'mp3'
  if (String.fromCharCode(...head.subarray(4, 8)) === 'ftyp') return 'm4a'
  return 'audio'
}

const MIME: Record<string, string> = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', aiff: 'audio/aiff' }

interface SongEntry extends SongMeta {
  file: string
}

export class SongFolder {
  private songs = new Map<string, SongEntry>()
  private audio = new Map<string, string>()
  private items = new Map<string, string>()
  /** one write at a time per song, so a slow save cannot land after a newer one */
  private queue = new Map<string, Promise<void>>()

  constructor(
    private fs: DeskFs,
    private shell: DeskShell | null,
    readonly root = FOLDER,
  ) {}

  private dir(name: string) {
    return `${this.root}/${name}`
  }

  /** Make the folders if needed and read what is there. */
  async open() {
    for (const d of ['Songs', 'Audio', 'Library', 'Exports']) await this.fs.mkdir(this.dir(d), { recursive: true })
    for (const d of Object.values(KIND_DIR)) await this.fs.mkdir(this.dir('Library/' + d), { recursive: true })
    const about = `${this.root}/About this folder.txt`
    if (!(await this.fs.exists(about).catch(() => true))) await this.fs.writeFile(about, ABOUT, 'utf8').catch(() => {})
    await this.scan()
  }

  /** Read the folder again: picks up files added, restored or removed outside the app. */
  async scan() {
    this.songs.clear()
    this.audio.clear()
    this.items.clear()
    const songs = (await this.fs.readdir(this.dir('Songs'))).filter((e) => e.isFile && e.name.endsWith('.json')).sort((a, b) => a.name.localeCompare(b.name))
    for (const e of songs) {
      const path = this.dir('Songs/' + e.name)
      try {
        const p = (JSON.parse(await this.fs.readFile(path, 'utf8')) as { project?: Project }).project
        if (!p || typeof p.id !== 'string' || !Array.isArray(p.tracks)) continue
        let id = p.id
        if (this.songs.has(id)) {
          // the same song twice: a copy made in the Finder. It becomes a song of its own.
          id = `${p.id}-${Math.random().toString(36).slice(2, 8)}`
          await this.fs.writeFile(path, JSON.stringify({ band: 1, kind: 'song', project: { ...p, id } }), 'utf8')
        }
        this.songs.set(id, { id, name: p.name, modified: p.modified ?? 0, tracks: p.tracks.length, bpm: p.bpm, file: e.name })
      } catch {
        /* not a song file, or damaged: leave it alone */
      }
    }
    for (const e of await this.fs.readdir(this.dir('Audio'))) {
      if (!e.isFile || e.name.startsWith('.') || e.name.endsWith('.part')) continue
      const dot = e.name.indexOf('.')
      this.audio.set(dot < 0 ? e.name : e.name.slice(0, dot), e.name)
    }
    for (const d of Object.values(KIND_DIR)) {
      for (const e of await this.fs.readdir(this.dir('Library/' + d)).catch(() => [])) {
        if (!e.isFile || !e.name.endsWith('.json')) continue
        const path = this.dir(`Library/${d}/${e.name}`)
        try {
          const it = JSON.parse(await this.fs.readFile(path, 'utf8')) as FolderItem
          if (it && typeof it.id === 'string' && it.kind && it.name && !this.items.has(it.id)) this.items.set(it.id, path)
        } catch {
          /* skip */
        }
      }
    }
  }

  // ------------------------------------------------------------------ songs

  list(): SongMeta[] {
    return [...this.songs.values()].map(({ id, name, modified, tracks, bpm }) => ({ id, name, modified, tracks, bpm }))
  }
  has(id: string) {
    return this.songs.has(id)
  }
  /** The save time recorded inside the song's file, or -1 if the folder has no such song. */
  modified(id: string) {
    return this.songs.get(id)?.modified ?? -1
  }

  /** A free file name for a song title, keeping the name the song already has if it still fits. */
  private nameFor(id: string, title: string): string {
    const base = fileNameFor(title)
    const taken = new Set([...this.songs.values()].filter((e) => e.id !== id).map((e) => e.file.toLowerCase()))
    let name = base + '.json'
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).json`
    return name
  }

  /** Write a song. A renamed song takes its file with it. */
  save(p: Project): Promise<void> {
    const prev = this.queue.get(p.id) ?? Promise.resolve()
    const next = prev.catch(() => {}).then(() => this.write(p))
    this.queue.set(p.id, next)
    return next
  }

  private async write(p: Project) {
    const old = this.songs.get(p.id)
    const file = this.nameFor(p.id, p.name)
    const path = this.dir('Songs/' + file)
    // a renamed song takes its file along
    if (old && old.file !== file) await this.fs.rename(this.dir('Songs/' + old.file), path).catch(() => {})
    // write beside the file and swap it in, so a crash cannot leave half a song
    const tmp = path + '.tmp'
    await this.fs.writeFile(tmp, JSON.stringify({ band: 1, kind: 'song', project: p }), 'utf8')
    await this.fs.rename(tmp, path)
    this.songs.set(p.id, { id: p.id, name: p.name, modified: p.modified, tracks: p.tracks.length, bpm: p.bpm, file })
  }

  async load(id: string): Promise<Project | null> {
    const e = this.songs.get(id)
    if (!e) return null
    const p = (JSON.parse(await this.fs.readFile(this.dir('Songs/' + e.file), 'utf8')) as { project: Project }).project
    return { ...p, id }
  }

  /** Move a song's file to the Trash. */
  async remove(id: string) {
    const e = this.songs.get(id)
    if (!e) return
    this.songs.delete(id)
    await this.trash(this.dir('Songs/' + e.file))
  }

  private async trash(path: string) {
    if (!this.shell) return
    try {
      await this.shell.trashItem(path)
    } catch {
      /* already gone, or this disk has no Trash: the file stays where it is */
    }
  }

  // ------------------------------------------------------------------ audio

  hasAudio(id: string) {
    return this.audio.has(id)
  }

  /** Store a recording or imported file. Large files go in pieces. */
  async putAudio(id: string, blob: Blob) {
    if (this.audio.has(id)) return
    const bytes = new Uint8Array(await blob.arrayBuffer())
    if (!bytes.length) return
    const name = `${id}.${audioExt(blob.type, bytes)}`
    const path = this.dir('Audio/' + name)
    const part = path + '.part'
    await this.fs.writeFile(part, bytes.slice(0, CHUNK))
    for (let at = CHUNK; at < bytes.length; at += CHUNK) await this.fs.appendFile(part, bytes.slice(at, at + CHUNK))
    await this.fs.rename(part, path)
    this.audio.set(id, name)
  }

  async getAudio(id: string): Promise<Blob | undefined> {
    const name = this.audio.get(id)
    if (!name) return undefined
    try {
      const bytes = await this.fs.readFile(this.dir('Audio/' + name))
      return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: MIME[name.split('.').pop() ?? ''] ?? 'application/octet-stream' })
    } catch {
      // missing, or larger than the app may read in one go
      return undefined
    }
  }

  // ------------------------------------------------------------------ library

  async listItems<T extends FolderItem>(): Promise<T[]> {
    const out: T[] = []
    for (const [id, path] of this.items) {
      try {
        out.push({ ...(JSON.parse(await this.fs.readFile(path, 'utf8')) as T), id })
      } catch {
        /* skip */
      }
    }
    return out
  }
  hasItem(id: string) {
    return this.items.has(id)
  }

  async saveItem(item: FolderItem) {
    const dir = this.dir('Library/' + KIND_DIR[item.kind])
    const old = this.items.get(item.id)
    const taken = new Set([...this.items.entries()].filter(([id]) => id !== item.id).map(([, p]) => p.toLowerCase()))
    const base = fileNameFor(item.name)
    let path = `${dir}/${base}.json`
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${dir}/${base} (${n}).json`
    if (old && old !== path) await this.fs.rename(old, path).catch(() => {})
    await this.fs.writeFile(path, JSON.stringify({ band: 1, ...item }, null, 1), 'utf8')
    this.items.set(item.id, path)
  }

  async removeItem(id: string) {
    const path = this.items.get(id)
    if (!path) return
    this.items.delete(id)
    await this.trash(path)
  }

  // ------------------------------------------------------------------ exports

  /** Write an exported file into Exports, never over an existing one. Returns its path. */
  async exportFile(name: string, data: Blob): Promise<string> {
    const dot = name.lastIndexOf('.')
    const stem = fileNameFor(dot > 0 ? name.slice(0, dot) : name)
    const ext = dot > 0 ? name.slice(dot) : ''
    let path = this.dir(`Exports/${stem}${ext}`)
    for (let n = 2; await this.fs.exists(path); n++) path = this.dir(`Exports/${stem} (${n})${ext}`)
    const bytes = new Uint8Array(await data.arrayBuffer())
    await this.fs.writeFile(path, bytes.slice(0, CHUNK))
    for (let at = CHUNK; at < bytes.length; at += CHUNK) await this.fs.appendFile(path, bytes.slice(at, at + CHUNK))
    return path
  }

  /** Show a file, or the Songs folder, in the Finder. */
  async reveal(path?: string) {
    await this.shell?.showItemInFolder(path ?? this.dir('Songs'))
  }
}

let active: SongFolder | null = null
/** The folder in use, or null when songs live only in the browser's storage. */
export const folder = () => active
export function setFolder(f: SongFolder | null) {
  active = f
}

/**
 * Which of two copies of a song to use: the one kept in the app's own storage
 * or the one in the folder. `stamp` is the save time the app last wrote into
 * the folder's file (undefined if it never wrote it).
 *
 * - The file no longer carries that time: it was replaced outside the app
 *   (restored from a backup, copied from another Mac), so the file wins.
 * - Otherwise the newer one wins, and the file wins a tie.
 */
export function pickCopy<T extends { modified: number }>(stored: T | null | undefined, onDisk: T | null | undefined, stamp: number | undefined): T | null {
  if (!stored) return onDisk ?? null
  if (!onDisk) return stored
  if (stamp !== undefined && onDisk.modified !== stamp) return onDisk
  return onDisk.modified >= stored.modified ? onDisk : stored
}
