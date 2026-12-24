/** Edits shared by several components. */
import { host } from '../audio/host'
import { audioClip as audioClipOf, instTrack, midiClip, newTrack, patternClip } from '../core/factory'
import { cloneClip, deleteClip, duplicateClip, findClip, findPlugin, findSlot, removeTrack, splitClip } from '../core/ops'
import { barBeats, floorTo, patternBeats } from '../core/time'
import type { ID, PluginState } from '../core/types'
import { defaults } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { store } from '../state/store'
import { ui } from '../state/ui'

export function setParam(trackId: ID, pluginId: ID, paramId: string, v: number) {
  store.update(
    (p) => {
      const pl = findPlugin(p, trackId, pluginId)
      if (pl) pl.params[paramId] = v
    },
    { key: `param:${pluginId}:${paramId}` },
  )
}

export function applyPreset(trackId: ID, pluginId: ID, preset: { name: string; params: Record<string, number>; data?: unknown }) {
  store.update((p) => {
    const pl = findPlugin(p, trackId, pluginId)
    const def = pl && getPlugin(pl.type)
    if (!pl || !def) return
    pl.params = { ...defaults(def), ...preset.params }
    pl.preset = preset.name
    if (preset.data !== undefined) pl.data = preset.data
  })
}

/** Record-enable one track and no other: the red dot follows the selection. */
export function armOnly(id: ID | null) {
  const cur = store.project.tracks
  if (!cur.some((t) => t.arm !== (t.id === id && t.kind !== 'bus'))) return
  store.update((p) => p.tracks.forEach((t) => void (t.arm = t.id === id && t.kind !== 'bus')), { undo: false })
}

export function selectTrack(id: ID | null) {
  if (ui.state.selTrack === id) return
  const t = store.track(id)
  const keep = t?.clips.some((c) => c.id === ui.state.selClip)
  ui.set({ selTrack: id, selClip: keep ? ui.state.selClip : null })
  if (t) armOnly(id)
}

export function selectClip(clipId: ID | null, trackId?: ID) {
  ui.set({ selClip: clipId, ...(trackId ? { selTrack: trackId } : {}) })
  if (trackId) armOnly(trackId)
}

export function addInstrumentTrack(type: string, preset?: string) {
  const def = getPlugin(type)
  if (!def) return
  let id = ''
  store.update((p) => {
    const n = p.tracks.filter((t) => t.inst?.type === type).length
    const t = instTrack(type, preset, n ? `${def.name} ${n + 1}` : def.name, p.tracks.length)
    id = t.id
    const firstBus = p.tracks.findIndex((x) => x.kind === 'bus')
    if (firstBus >= 0) p.tracks.splice(firstBus, 0, t)
    else p.tracks.push(t)
  })
  ui.set({ selTrack: id, selClip: null, dialog: null, panel: type === 'drums' ? 'editor' : 'sound' })
  armOnly(id)
}

export function addPlainTrack(kind: 'audio' | 'bus', fx?: PluginState[], name?: string) {
  let id = ''
  store.update((p) => {
    const n = p.tracks.filter((t) => t.kind === kind).length
    const t = newTrack(kind, name ?? (kind === 'audio' ? `Audio ${n + 1}` : `Bus ${n + 1}`), p.tracks.length)
    if (fx) t.fx = fx
    id = t.id
    const firstBus = p.tracks.findIndex((x) => x.kind === 'bus')
    if (kind !== 'bus' && firstBus >= 0) p.tracks.splice(firstBus, 0, t)
    else p.tracks.push(t)
  })
  ui.set({ selTrack: id, selClip: null, dialog: null, panel: kind === 'audio' ? 'sound' : 'fx' })
  armOnly(id)
  return id
}

export function deleteTrack(id: ID) {
  store.update((p) => removeTrack(p, id))
  if (ui.state.selTrack === id) ui.set({ selTrack: store.project.tracks[0]?.id ?? null, selClip: null })
}

/** Create an empty region on a track at a beat (or at the playhead). */
export function addRegion(trackId: ID, at?: number): ID | null {
  const t = store.track(trackId)
  if (!t || t.kind !== 'inst') return null
  let id: ID | null = null
  store.update((p) => {
    const tr = p.tracks.find((x) => x.id === trackId)
    if (!tr) return
    const bar = barBeats(p)
    const start = floorTo(at ?? host.now(), bar)
    const drum = tr.inst?.type === 'drums'
    const c = drum ? patternClip(Math.max(0, start), bar, [Math.min(ui.state.pattern, Math.max(0, tr.patterns.length - 1))]) : midiClip(Math.max(0, start), bar)
    tr.clips.push(c)
    id = c.id
  })
  if (id) ui.set({ selClip: id, selTrack: trackId, panel: 'editor' })
  return id
}

export function deleteSelectedClip(): boolean {
  const id = ui.state.selClip
  if (!id || !findClip(store.project, id)) return false
  store.update((p) => deleteClip(p, id))
  ui.set({ selClip: null })
  return true
}

export function duplicateSelectedClip(): boolean {
  const id = ui.state.selClip
  if (!id) return false
  let nid: ID | null = null
  store.update((p) => {
    nid = duplicateClip(p, id)
  })
  if (nid) ui.set({ selClip: nid })
  return !!nid
}

export function splitSelectedClip(): boolean {
  const id = ui.state.selClip
  if (!id) return false
  const snap = ui.state.snap
  const at = snap > 0 ? Math.round(host.now() / snap) * snap : host.now()
  let nid: ID | null = null
  store.update((p) => {
    nid = splitClip(p, id, at)
  })
  if (!nid) ui.toast('Put the playhead inside the region to split it')
  return !!nid
}

/** The kind of audition phrase that suits a preset category. */
export function auditionKind(type: string, cat?: string): 'drums' | 'bass' | 'chord' | 'note' {
  if (type === 'drums') return 'drums'
  if (cat === 'Bass') return 'bass'
  if (cat === 'Pad' || cat === 'Strings' || cat === 'Keys' || cat === 'Organ' || cat === 'Brass') return 'chord'
  return 'note'
}

/** Put an audio file on an audio track as a region. */
export async function importAudioFile(file: Blob, name: string, trackId?: ID, at?: number) {
  try {
    const { id, buf } = await host.importAudio(file)
    let tid = trackId && store.track(trackId)?.kind === 'audio' ? trackId : undefined
    if (!tid) tid = addPlainTrack('audio', undefined, name.replace(/\.[^.]+$/, '').slice(0, 24) || undefined)
    const start = Math.max(0, at ?? host.now())
    let cid = ''
    store.update((p) => {
      const t = p.tracks.find((x) => x.id === tid)
      if (!t) return
      const c = audioClipOf(start, id, buf.duration, name.replace(/\.[^.]+$/, ''))
      cid = c.id
      t.clips.push(c)
    })
    ui.set({ selTrack: tid, selClip: cid })
  } catch (err) {
    console.warn(err)
    ui.toast('That file could not be read as audio')
  }
}

// ---------------------------------------------------------------- clip launcher

export const MAX_SCENES = 16

/** Copy the selected timeline region into the first free launcher slot of its track. */
export function sendSelectedToLauncher(): boolean {
  const f = findClip(store.project, ui.state.selClip)
  if (!f) return false
  let made = -1
  store.update((p) => {
    const g = findClip(p, f.clip.id)
    if (!g) return
    const c = cloneClip(g.clip)
    c.start = 0
    if (c.kind === 'midi') {
      if (c.loop > 0) c.len = c.loop
      c.loop = 0
      c.notes = c.notes.filter((n) => n.start < c.len)
    }
    const slots = g.track.slots
    let i = 0
    while (i < p.scenes && slots[i]) i++
    if (i >= p.scenes) {
      if (p.scenes >= MAX_SCENES) return
      p.scenes++
    }
    while (slots.length <= i) slots.push(null)
    slots[i] = c
    made = i
  })
  if (made < 0) ui.toast('Every clip slot on this track is full')
  else ui.toast(`Copied to clip slot ${made + 1}. Open Clips to play it.`)
  return made >= 0
}

/** Copy a launcher clip onto the timeline at the playhead. */
export function slotToTimeline(key: string): boolean {
  const f = findSlot(store.project, key)
  if (!f) return false
  let id = ''
  store.update((p) => {
    const g = findSlot(p, key)
    if (!g) return
    const c = cloneClip(g.clip)
    const bar = barBeats(p)
    c.start = Math.max(0, floorTo(host.now(), bar))
    if (c.kind === 'pattern') c.len = Math.max(bar, c.chain.reduce((a, i) => a + (g.track.patterns[i] ? patternBeats(g.track.patterns[i]) : bar), 0))
    g.track.clips.push(c)
    id = c.id
  })
  if (id) ui.toast('Copied to the timeline at the playhead')
  return !!id
}

/** Fill an empty launcher slot with a new clip that suits the track. */
export async function fillSlot(trackId: ID, index: number, pick: () => Promise<File[]>) {
  const t = store.track(trackId)
  if (!t || t.kind === 'bus') return
  let audio: { id: ID; dur: number; name: string } | null = null
  if (t.kind === 'audio') {
    const f = (await pick())[0]
    if (!f) return
    try {
      const { id, buf } = await host.importAudio(f)
      audio = { id, dur: buf.duration, name: f.name.replace(/\.[^.]+$/, '').slice(0, 24) }
    } catch {
      ui.toast('That file could not be read as audio')
      return
    }
  }
  store.update((p) => {
    const tr = p.tracks.find((x) => x.id === trackId)
    if (!tr) return
    const bar = barBeats(p)
    while (tr.slots.length <= index) tr.slots.push(null)
    if (audio) tr.slots[index] = audioClipOf(0, audio.id, audio.dur, audio.name)
    else if (tr.inst?.type === 'drums') {
      const pi = index % Math.max(1, tr.patterns.length)
      tr.slots[index] = patternClip(0, bar, [pi], `Beat ${tr.patterns[pi]?.name ?? ''}`.trim())
    } else tr.slots[index] = midiClip(0, bar, [], `Clip ${index + 1}`)
  })
  ui.set({ selTrack: trackId, selClip: `slot:${trackId}:${index}`, panel: t.kind === 'audio' ? ui.state.panel : 'editor' })
}
