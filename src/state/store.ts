import { produce } from 'immer'
import { useSyncExternalStore } from 'react'
import { newProject } from '../core/factory'
import type { Project, Track } from '../core/types'

type Listener = () => void

/**
 * The project store. The project is immutable; every edit produces a new
 * snapshot, and undo/redo walks a stack of snapshots.
 */
class Store {
  project: Project = newProject()
  private past: Project[] = []
  private future: Project[] = []
  private key = ''
  private keyTime = 0
  private listeners = new Set<Listener>()
  /** bumps on every change; used by autosave */
  rev = 0

  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => {
      this.listeners.delete(l)
    }
  }
  private emit() {
    this.rev++
    for (const l of this.listeners) l()
  }

  /**
   * Apply an edit. `key` merges a run of edits (a knob drag) into one undo step.
   * `undo: false` changes the project without adding an undo step.
   */
  update(fn: (p: Project) => void, opts?: { key?: string; undo?: boolean }) {
    const next = produce(this.project, (d) => {
      fn(d as Project)
    })
    if (next === this.project) return
    if (opts?.undo !== false) {
      const now = Date.now()
      const merge = !!opts?.key && opts.key === this.key && now - this.keyTime < 1200
      if (!merge) {
        this.past.push(this.project)
        if (this.past.length > 300) this.past.shift()
      }
      this.key = opts?.key ?? ''
      this.keyTime = now
      this.future = []
    }
    this.project = next
    this.emit()
  }

  /**
   * Take in a change made on another device (a shared song). It is not an undo step here; instead it is made to
   * every state Undo and Redo can go back to as well, so that undoing your own last edit does not also undo what
   * the other person did in the meantime.
   */
  remote(fn: (p: Project) => void) {
    const next = produce(this.project, (d) => void fn(d as Project))
    if (next === this.project) return
    const also = (list: Project[]) => list.slice(-60).map((s) => produce(s, (d) => void fn(d as Project)))
    this.past = also(this.past)
    this.future = also(this.future)
    this.project = next
    this.key = ''
    this.emit()
  }

  /** End a merged run so the next edit with the same key is a new undo step. */
  commit() {
    this.key = ''
  }

  canUndo = () => this.past.length > 0
  canRedo = () => this.future.length > 0

  undo() {
    const prev = this.past.pop()
    if (!prev) return
    this.future.push(this.project)
    this.project = prev
    this.key = ''
    this.emit()
  }
  redo() {
    const next = this.future.pop()
    if (!next) return
    this.past.push(this.project)
    this.project = next
    this.key = ''
    this.emit()
  }

  /** Replace the whole project (open / new) and clear history. */
  load(p: Project) {
    this.project = p
    this.past = []
    this.future = []
    this.key = ''
    this.emit()
  }

  track(id: string | null): Track | undefined {
    return id ? this.project.tracks.find((t) => t.id === id) : undefined
  }
}

export const store = new Store()

/** Subscribe a component to part of the project. The selector must return a stable value. */
export function useProject<T>(sel: (p: Project) => T): T {
  return useSyncExternalStore(store.subscribe, () => sel(store.project))
}
export function useHistory(): { undo: boolean; redo: boolean } {
  const undo = useSyncExternalStore(store.subscribe, store.canUndo)
  const redo = useSyncExternalStore(store.subscribe, store.canRedo)
  return { undo, redo }
}
