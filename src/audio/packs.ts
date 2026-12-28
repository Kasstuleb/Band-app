/** Hands the engine the recordings the song's instruments play (core/pack.ts), a few at a time, and only those it needs. */
import { toPcm, type PackInfo, type PackSound } from '../core/pack'
import type { PluginState, Project } from '../core/types'
import type { ToEngine } from '../engine/engine'
import { defaults } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { packBlob, packOf, packsReady } from '../state/packs'

/** Recordings that no track plays any more are let go once this many bytes are held. */
const ROOM = 96e6
const AT_ONCE = 6
/** A recording that could not be had (no network, say) is asked for again after this long, when something still plays it. */
const AGAIN = 15000

/** The recordings a set of instruments plays, by pack. */
export function packKeys(insts: (PluginState | null | undefined)[], pack: (id: string) => PackInfo | undefined = packOf): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const inst of insts) {
    const def = inst ? getPlugin(inst.type) : undefined
    const info = def?.pack && pack(def.pack.id)
    if (!inst || !def?.pack || !info) continue
    const keys = def.pack.need ? def.pack.need({ ...defaults(def), ...inst.params }, info.data) : Object.keys(info.files)
    const set = out.get(info.id) ?? new Set<string>()
    for (const k of keys) if (info.files[k]) set.add(k)
    out.set(info.id, set)
  }
  return out
}
const instsOf = (p: Project) => p.tracks.map((t) => t.inst)

async function read(ctx: BaseAudioContext, info: PackInfo, key: string): Promise<PackSound | null> {
  try {
    const blob = await packBlob(info, key)
    if (!blob) return null
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer())
    return { pcm: toPcm(Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c))), sr: buf.sampleRate }
  } catch (err) {
    console.warn('Could not load a recording', info.id, key, err)
    return null
  }
}

interface Held {
  info: PackInfo
  /** bytes of each recording the engine has; 0 while it is on its way */
  keys: Map<string, number>
  /** when each recording that could not be had was last tried */
  missed: Map<string, number>
}

export class PackFeed {
  private held = new Map<string, Held>()
  private ctx: () => BaseAudioContext | null
  private post: (m: ToEngine, transfer?: Transferable[]) => void
  constructor(ctx: () => BaseAudioContext | null, post: (m: ToEngine, transfer?: Transferable[]) => void) {
    this.ctx = ctx
    this.post = post
  }

  /** The engine is new and has nothing yet. */
  reset() {
    this.held.clear()
  }

  /** See that the engine has, or is getting, what these instruments play. */
  want(p: Project, also?: PluginState | null) {
    for (const [id, keys] of packKeys([...instsOf(p), also])) {
      const info = packOf(id)!
      let h = this.held.get(id)
      if (!h || h.info !== info) {
        h = { info, keys: new Map(), missed: new Map() }
        this.held.set(id, h)
        this.post({ t: 'pack', id, data: info.data, files: {}, fresh: true })
      }
      const now = Date.now()
      const todo = [...keys].filter((k) => !h.keys.has(k) && now - (h.missed.get(k) ?? -AGAIN) >= AGAIN)
      if (!todo.length) continue
      this.makeRoom(h, keys)
      for (const k of todo) h.keys.set(k, 0)
      void this.load(h, todo)
    }
  }

  private makeRoom(h: Held, keep: Set<string>) {
    let sum = 0
    for (const n of h.keys.values()) sum += n
    if (sum < ROOM) return
    const drop = [...h.keys].filter(([k, n]) => n > 0 && !keep.has(k)).map(([k]) => k)
    for (const k of drop) h.keys.delete(k)
    if (drop.length) this.post({ t: 'pack', id: h.info.id, data: h.info.data, files: {}, drop })
  }

  private async load(h: Held, keys: string[]) {
    for (let i = 0; i < keys.length; i += AT_ONCE) {
      const ctx = this.ctx()
      if (!ctx) return
      const part = keys.slice(i, i + AT_ONCE)
      const got = await Promise.all(part.map((k) => read(ctx, h.info, k)))
      // another version came in meanwhile
      if (this.held.get(h.info.id) !== h) return
      const files: Record<string, PackSound> = {}
      got.forEach((s, j) => {
        if (!s) {
          // not to be had just now: the instrument builds the note, and the next look at the song asks again
          h.keys.delete(part[j])
          h.missed.set(part[j], Date.now())
          return
        }
        h.missed.delete(part[j])
        files[part[j]] = s
        h.keys.set(part[j], s.pcm.byteLength)
      })
      if (Object.keys(files).length) this.post({ t: 'pack', id: h.info.id, data: h.info.data, files }, Object.values(files).map((f) => f.pcm.buffer))
    }
  }
}

/** Everything a song's instruments play out of their packs, as messages for an engine that renders it to a file. */
export async function packMessages(p: Project, ctx: BaseAudioContext): Promise<ToEngine[]> {
  await packsReady()
  const out: ToEngine[] = []
  for (const [id, keys] of packKeys(instsOf(p))) {
    const info = packOf(id)!
    const files: Record<string, PackSound> = {}
    const all = [...keys]
    for (let i = 0; i < all.length; i += AT_ONCE) {
      const part = all.slice(i, i + AT_ONCE)
      const got = await Promise.all(part.map((k) => read(ctx, info, k)))
      got.forEach((s, j) => s && (files[part[j]] = s))
    }
    out.push({ t: 'pack', id, data: info.data, files, fresh: true })
  }
  return out
}
