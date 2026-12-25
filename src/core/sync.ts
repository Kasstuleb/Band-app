/**
 * Keeping one song the same on two devices. A change is found by comparing the song before and after, and sent as
 * a short list of steps; things are named by their id, not by where they stand in a list, so that two people
 * working on different notes, regions or tracks at the same moment do not undo each other.
 */
import type { Project } from './types'

/** One step on the way to a thing: a key of an object, or the member of a list with this id. */
export type Seg = string | { id: string }

export type Op =
  /** put a value under a key (the last step of the path) */
  | { p: Seg[]; set: unknown }
  /** take a key away */
  | { p: Seg[]; del: true }
  /** add a thing with an id to the end of the list at the path */
  | { p: Seg[]; ins: { id: string } }
  /** take the thing with this id out of the list at the path */
  | { p: Seg[]; rm: string }
  /** the order the list at the path is in, by id */
  | { p: Seg[]; order: string[] }

/** What each device keeps to itself: who is armed to record, and what is plugged in. */
const OWN = new Set(['arm', 'monitor', 'input'])
const own = (path: Seg[], key: string) => path.length === 2 && path[0] === 'tracks' && OWN.has(key)

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** A list whose members can be told apart by id. An empty list counts: it may be about to get its first member. */
const keyed = (a: unknown[]): a is { id: string }[] => a.every((x) => isObj(x) && typeof x.id === 'string' && x.id !== '')

function walk(a: unknown, b: unknown, path: Seg[], out: Op[]) {
  if (a === b) return
  if (Array.isArray(a) && Array.isArray(b)) {
    if ((a.length || b.length) && keyed(a) && keyed(b)) {
      const inA = new Map(a.map((x) => [x.id, x]))
      const inB = new Set(b.map((x) => x.id))
      const kept: string[] = []
      for (const x of a) {
        if (inB.has(x.id)) kept.push(x.id)
        else out.push({ p: path, rm: x.id })
      }
      for (const x of b) {
        const was = inA.get(x.id)
        if (was) walk(was, x, [...path, { id: x.id }], out)
        else {
          out.push({ p: path, ins: x })
          kept.push(x.id)
        }
      }
      if (kept.some((id, i) => b[i].id !== id)) out.push({ p: path, order: b.map((x) => x.id) })
      return
    }
    // a list of plain values (the steps of a drum row, the order of patterns): the places that changed travel,
    // or the whole list when it has grown or shrunk
    if (a.length === b.length) for (let i = 0; i < a.length; i++) walk(a[i], b[i], [...path, String(i)], out)
    else out.push({ p: path, set: b })
    return
  }
  if (isObj(a) && isObj(b)) {
    // a key that holds nothing is the same as no key: that is how it arrives on the other side
    for (const k of Object.keys(a)) if (a[k] !== undefined && b[k] === undefined && !own(path, k)) out.push({ p: [...path, k], del: true })
    for (const k of Object.keys(b)) {
      if (own(path, k) || b[k] === undefined) continue
      if (a[k] === undefined) out.push({ p: [...path, k], set: b[k] })
      else walk(a[k], b[k], [...path, k], out)
    }
    return
  }
  out.push({ p: path, set: b })
}

/** The steps that turn one state of the song into another. Empty when nothing that is shared has changed. */
export function diff(a: Project, b: Project): Op[] {
  const out: Op[] = []
  walk(a, b, [], out)
  return out
}

function find(root: unknown, path: Seg[]): unknown {
  let at: unknown = root
  for (const s of path) {
    if (at === null || at === undefined) return undefined
    if (typeof s === 'string') at = (at as Record<string, unknown>)[s]
    else at = Array.isArray(at) ? at.find((x) => isObj(x) && x.id === s.id) : undefined
  }
  return at
}

/**
 * Carry out steps on a song (a draft that may be changed in place). A step whose place is gone, because the other
 * person deleted the thing it was about, is passed over. Returns how many were carried out.
 */
export function apply(p: Project, ops: Op[]): number {
  let done = 0
  for (const op of ops) {
    if ('set' in op || 'del' in op) {
      const key = op.p[op.p.length - 1]
      const parent = find(p, op.p.slice(0, -1))
      if (!isObj(parent) && !Array.isArray(parent)) continue
      if (typeof key !== 'string') {
        // the whole of a thing in a list is replaced
        if (!Array.isArray(parent) || !('set' in op)) continue
        const i = parent.findIndex((x) => isObj(x) && x.id === key.id)
        if (i < 0) continue
        parent[i] = op.set
      } else if ('del' in op) delete (parent as Record<string, unknown>)[key]
      else (parent as Record<string, unknown>)[key] = op.set
      done++
      continue
    }
    const list = find(p, op.p)
    if (!Array.isArray(list)) continue
    if ('ins' in op) {
      // the same thing arriving twice (both made it, or it was sent again) stays one thing
      const i = list.findIndex((x) => isObj(x) && x.id === op.ins.id)
      if (i >= 0) list[i] = op.ins
      else list.push(op.ins)
    } else if ('rm' in op) {
      const i = list.findIndex((x) => isObj(x) && x.id === op.rm)
      if (i < 0) continue
      list.splice(i, 1)
    } else {
      const rank = new Map(op.order.map((id, i) => [id, i]))
      // things the sender did not know of keep their places after the ones it did
      const at = (x: unknown) => (isObj(x) && typeof x.id === 'string' ? (rank.get(x.id) ?? op.order.length) : op.order.length)
      const sorted = [...list].sort((x, y) => at(x) - at(y))
      list.splice(0, list.length, ...sorted)
    }
    done++
  }
  return done
}

/** The song as the other device gets it at the start: nobody armed, nothing monitored. */
export function shared(p: Project): Project {
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, arm: false, monitor: false })) }
}

/** A short mark of everything that is shared in a song. Two devices with the same mark have the same song. */
export function fingerprint(p: Project): string {
  const text = JSON.stringify(p, function (this: unknown, k, v) {
    // `this` is the object the key is in; a track is told by its clips and patterns
    if (OWN.has(k) && isObj(this) && 'clips' in this && 'patterns' in this) return undefined
    if (isObj(v)) {
      // the same things said in another order are still the same things
      const o: Record<string, unknown> = {}
      for (const key of Object.keys(v).sort()) o[key] = v[key]
      return o
    }
    return v
  })
  let h1 = 0x811c9dc5
  let h2 = 0x1b873593
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13)
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + text.length.toString(36)
}
