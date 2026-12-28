/** Edits shared by several components. */
import type { RecLoop, RecOver } from '../core/takes'
import { assignKit, DRUM_IDS, kitOf, voiceFor, type DrumKitData } from '../core/drumkit'
import { audioRefs, matchFiles, PACK_FILE, readPack, readSounds, renameAudio, SOUNDS_FILE, type PackInfo, type SoundsPack } from '../core/pack'
import { planPack } from '../core/soundpack'
import { installPack } from '../state/packs'
import { newZone } from '../core/sampler'
import { importItems, saveItem, type LibItem } from '../state/library'
import { getAudio } from '../state/audiostore'
import { pickFile, saveFile } from '../state/files'
import { builtinAudio } from '../core/drumkit'
import { host, NoRoom } from '../audio/host'
import { audioClip as audioClipOf, instTrack, midiClip, newTrack, patternClip } from '../core/factory'
import { chain, tuneToSong } from '../core/chains'
import { addLoop, KEY_DEFAULT, loopById, LOOPS, type AddedLoop, type Loop, type SongKey } from '../core/loops'
import { anyClip, changeInstrument, cloneClip, compatible, deleteClip, dropLanes, duplicateClip, duplicateTrack as dupTrack, findClip, findPlugin, findSlot, moveTrack as mvTrack, nudgeClip, pasteClip, removeTrack, rippleDelete, shiftClipTrack, splitAt, splitClip, trimClip } from '../core/ops'
import { barBeats, faderToGain, floorTo, gainToFader, patternBeats } from '../core/time'
import type { Clip, ID, PluginState, Project, SamplerZone, Track } from '../core/types'
import { defaults, toNorm } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { local } from '../state/claude'
import { flushSave } from '../state/projects'
import { store } from '../state/store'
import { askConfirm, askText, ui } from '../state/ui'
import { recordMove } from './autowrite'

export function setParam(trackId: ID, pluginId: ID, paramId: string, v: number) {
  const key = `param:${pluginId}:${paramId}`
  const was = findPlugin(store.project, trackId, pluginId)
  const def = was && getPlugin(was.type)?.params.find((d) => d.id === paramId)
  const before = was && def ? (was.params[paramId] ?? def.def) : v
  store.update(
    (p) => {
      const pl = findPlugin(p, trackId, pluginId)
      if (pl) pl.params[paramId] = v
    },
    { key },
  )
  if (def && !def.opts && trackId !== 'master') recordMove(trackId, `${pluginId}:${paramId}`, toNorm(def, v), toNorm(def, before), key)
}

/** Set a track's volume from a fader position 0..1. */
export function setTrackVol(trackId: ID, fader: number) {
  const key = 'vol:' + trackId
  const before = gainToFader(store.track(trackId)?.vol ?? 1)
  store.update((p) => void (p.tracks.find((t) => t.id === trackId)!.vol = faderToGain(fader)), { key })
  recordMove(trackId, 'mix:vol', fader, before, key)
}

/** Set a track's pan, -1..1. */
export function setTrackPan(trackId: ID, pan: number) {
  const key = 'pan:' + trackId
  const before = ((store.track(trackId)?.pan ?? 0) + 1) / 2
  store.update((p) => void (p.tracks.find((t) => t.id === trackId)!.pan = pan), { key })
  recordMove(trackId, 'mix:pan', (pan + 1) / 2, before, key)
}

export function applyPreset(trackId: ID, pluginId: ID, preset: { name: string; params: Record<string, number>; data?: unknown }) {
  store.update((p) => {
    const pl = findPlugin(p, trackId, pluginId)
    const def = pl && getPlugin(pl.type)
    if (!pl || !def) return
    pl.params = { ...defaults(def), ...preset.params }
    pl.preset = preset.name
    if (preset.data !== undefined) pl.data = preset.data
    // a drum kit is its recordings as well as its knobs: one with none of its own lets go of the last kit's
    else if (pl.type === 'drums') delete pl.data
  })
}

/**
 * Play a short example of a track's sound after one was picked: only if that is
 * wanted, the song is not playing, and the track has no music of its own yet
 * (a track with music is better judged by playing it).
 */
export function playExample(trackId: ID, kind: 'drums' | 'bass' | 'chord' | 'note' | 'fun') {
  const t = store.track(trackId)
  if (!ui.state.example || !t || host.playing) return
  if (t.clips.length > 0 || t.slots.some((c) => !!c)) return
  host.audition(trackId, kind)
}

/** Put a skin on the page. Remembered on this device. */
export function setSkin(skin: 'dark' | 'light') {
  document.documentElement.dataset.skin = skin
  // the browser's own bars (the address bar, the iPad's status bar) take the colour of the page
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', skin === 'light' ? '#e7dccb' : '#050505')
  local.set('musi.skin', skin)
  ui.set({ skin })
}

/** Hear a drum step the moment it is tapped, or only when the playhead reaches it. Remembered on this device. */
export function setTapSound(on: boolean) {
  ui.set({ tapSound: on })
  local.set('band.tapSound', on ? '1' : '0')
}

/** Switch the example sound on or off, and remember it on this device. */
export function setExample(on: boolean) {
  ui.set({ example: on })
  local.set('band.example', on ? '1' : '0')
}

/** What a new recording does to one it lands on, and whether a recording stops where the loop ends. Remembered on this device. */
export function setRecOver(over: RecOver) {
  ui.set({ recOver: over })
  local.set('musi.recOver', over)
}
export function setRecLoop(loop: RecLoop) {
  ui.set({ recLoop: loop })
  local.set('musi.recLoop', loop)
}

/** The choices about recording, as a menu: under the Record button and in the Transport menu. */
export function recordMenu(): { label: string; checked?: boolean; sep?: boolean; hint?: string; onClick: () => void }[] {
  const { recOver, recLoop } = ui.state
  return [
    { label: 'Over a recording: keep both as takes', checked: recOver === 'takes', onClick: () => setRecOver('takes') },
    { label: 'Over a recording: replace it', checked: recOver === 'replace', onClick: () => setRecOver('replace') },
    { label: 'Over a recording: add to it', checked: recOver === 'layer', onClick: () => setRecOver('layer') },
    { label: 'Loop on: go round, each pass a take', checked: recLoop === 'round', sep: true, onClick: () => setRecLoop('round') },
    { label: 'Loop on: stop at the end of the loop', checked: recLoop === 'once', onClick: () => setRecLoop('once') },
  ]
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
  ui.set({ selTrack: id, selClip: null, dialog: null, panel: type === 'drums' ? 'editor' : type === 'fun' ? 'keys' : 'sound' })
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

/** The playhead, on the snap grid when there is one. */
function playheadBeat(): number {
  const g = ui.state.snap < 0 ? barBeats(store.project) : ui.state.snap
  return g > 0 ? Math.round(host.now() / g) * g : host.now()
}

/**
 * Cut at the playhead. The selected region when the playhead is inside it; otherwise whatever the playhead
 * crosses on the selected track; with `all`, on every track.
 */
export function splitAtPlayhead(all = false): boolean {
  const at = playheadBeat()
  const id = ui.state.selClip
  let made: ID[] = []
  store.update((p) => {
    if (!all && id) {
      const r = splitClip(p, id, at)
      if (r) made = [r]
    }
    if (!made.length) made = splitAt(p, at, all || !ui.state.selTrack ? undefined : [ui.state.selTrack])
  })
  if (!made.length) ui.toast(all ? 'Nothing under the playhead to cut' : 'Put the playhead inside a region to cut it')
  else if (made.length > 1) ui.toast(`Cut ${made.length} regions at the playhead`)
  return made.length > 0
}
export const splitSelectedClip = () => splitAtPlayhead()

/** Cut one region at a beat: what the scissors do. */
export function cutClipAt(clipId: ID, beat: number): boolean {
  let nid: ID | null = null
  store.update((p) => {
    nid = splitClip(p, clipId, beat)
  })
  return !!nid
}

/** Drop the part of the selected region before ('start') or after ('end') the playhead. */
export function trimSelectedClip(side: 'start' | 'end'): boolean {
  const id = ui.state.selClip
  if (!id) return false
  const at = playheadBeat()
  let kept: ID | null = null
  store.update((p) => {
    kept = trimClip(p, id, at, side)
  })
  if (!kept) ui.toast('Put the playhead inside the selected region to trim it')
  else ui.set({ selClip: kept })
  return !!kept
}

/** Delete the selected region and pull everything after it on the track up to close the gap. */
export function rippleDeleteSelectedClip(): boolean {
  const id = ui.state.selClip
  if (!id || !findClip(store.project, id)) return false
  store.update((p) => void rippleDelete(p, id))
  ui.set({ selClip: null })
  return true
}

/** Arrow keys on the timeline: left and right slide the selected region by a grid step (a bar with `big`), up and down change its track. */
export function nudgeSelectedClip(dx: number, dy: number, big: boolean): boolean {
  const id = ui.state.selClip
  if (!id || !findClip(store.project, id) || ui.state.view !== 'arrange') return false
  if (dx) {
    const bar = barBeats(store.project)
    const g = big ? bar : ui.state.snap < 0 ? bar : ui.state.snap || 0.0625
    store.update((p) => void nudgeClip(p, id, dx * g), { key: 'clip-nudge:' + id })
  } else if (dy) {
    let to: ID | null = null
    store.update((p) => {
      to = shiftClipTrack(p, id, dy > 0 ? -1 : 1)
    })
    if (to) ui.set({ selTrack: to })
  }
  return true
}

/** Step the playhead by a grid step, to line up a cut. */
export function stepPlayhead(dir: -1 | 1, big = false) {
  const bar = barBeats(store.project)
  const g = big ? bar : ui.state.snap < 0 ? bar : ui.state.snap || 0.25
  host.seek(Math.max(0, Math.round((host.now() + dir * g) / g) * g))
}

export function setTool(tool: 'select' | 'cut') {
  ui.set({ tool })
}

/** The kind of audition phrase that suits a preset category. */
export function auditionKind(type: string, cat?: string): 'drums' | 'bass' | 'chord' | 'note' | 'fun' {
  if (type === 'drums') return 'drums'
  // one horn plays a line; only a section plays chords
  if (type === 'winds') return cat === 'Sections' ? 'chord' : 'note'
  if (type === 'fun') return cat === 'Sound box' ? 'fun' : 'note'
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
    ui.toast(whyNot(err, 'That file could not be read as audio'), 4000)
  }
}

/** What to say about a sound file that could not be brought in: there was no room for it, or else `unread`. */
export const whyNot = (err: unknown, unread: string) => (err instanceof NoRoom ? err.message : unread)

/** Recordings a file was made without. */
export const missingText = (n: number) => `${n} recording${n === 1 ? ' is' : 's are'} not on this device, so ${n === 1 ? 'it is' : 'they are'} not in the file.`

/** Keep something for reuse, and say that it is kept, or that it could not be. */
export async function keepItem(item: Parameters<typeof saveItem>[0], said = `Saved “${item.name}”`): Promise<void> {
  try {
    await saveItem(item)
    ui.toast(said)
  } catch (err) {
    console.warn(err)
    ui.toast(`“${item.name}” could not be saved. This device may have no room left.`, 5000)
  }
}

/** Bring in presets, kits, effect chains or templates from the files they were exported to. */
export async function bringItems(): Promise<void> {
  const files = await pickFile('.json,application/json', true)
  if (!files.length) return
  try {
    const n = await importItems(files)
    ui.toast(n ? `Imported ${n} item${n > 1 ? 's' : ''}` : 'Nothing to import in that file')
  } catch (err) {
    console.warn(err)
    ui.toast('That could not be kept. This device may have no room left.', 5000)
  }
}

// ---------------------------------------------------------------- clip launcher

export const MAX_SCENES = 16

/** Set the tempo of the song. Not while something is being recorded: what is played to one tempo would be written down as if it was played to the other. */
export function setTempo(bpm: number, key?: string): boolean {
  const to = Math.round(Math.min(300, Math.max(30, bpm)) * 10) / 10
  if (to === store.project.bpm) return true
  if (host.recording) {
    ui.toast('The tempo stays as it is while you record. Stop first, then change it.')
    return false
  }
  store.update((p) => void (p.bpm = to), { key })
  return true
}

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
    } else delete c.phase // a clip slot plays its round from the beginning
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
    } catch (err) {
      ui.toast(whyNot(err, 'That file could not be read as audio'), 4000)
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

// ---------------------------------------------------------------- copy and paste (regions)

let copied: Clip | null = null
export const copiedClip = () => copied
/** What the last copy was, so paste knows what to paste: a region, or notes in the piano roll. */
export const clipboard: { kind: 'clip' | 'notes' | 'pattern' | null } = { kind: null }

export function copySelectedClip(): boolean {
  const f = anyClip(store.project, ui.state.selClip)
  if (!f) return false
  copied = cloneClip(f.clip)
  clipboard.kind = 'clip'
  ui.toast(`Copied “${f.clip.name}”`)
  return true
}

export function cutSelectedClip(): boolean {
  if (!findClip(store.project, ui.state.selClip)) return false
  if (!copySelectedClip()) return false
  deleteSelectedClip()
  return true
}

/** Paste the copied region on a track (the selected one by default) at a beat (the playhead by default). */
export function pasteCopiedClip(trackId?: ID | null, at?: number): boolean {
  const c = copied
  const tid = trackId ?? ui.state.selTrack
  if (!c || !tid) return false
  const t = store.track(tid)
  if (!t || !compatible(c, t)) {
    ui.toast(c.kind === 'audio' ? 'Audio can only be pasted on an audio track' : c.kind === 'pattern' ? 'A beat can only be pasted on a drum machine track' : 'Notes can only be pasted on an instrument track')
    return true
  }
  const snap = ui.state.snap < 0 ? barBeats(store.project) : ui.state.snap
  const beat = at ?? host.now()
  let id: ID | null = null
  store.update((p) => {
    id = pasteClip(p, c, tid, snap > 0 ? Math.round(beat / snap) * snap : beat)
  })
  if (id) ui.set({ selClip: id, selTrack: tid })
  return !!id
}

// ---------------------------------------------------------------- tracks

export function duplicateTrack(id: ID) {
  let nid: ID | null = null
  store.update((p) => {
    nid = dupTrack(p, id)
  })
  if (nid) ui.set({ selTrack: nid, selClip: null })
}

export function moveTrack(id: ID, dir: -1 | 1) {
  store.update((p) => void mvTrack(p, id, dir))
}

export async function renameTrack(id: ID) {
  const t = store.track(id)
  if (!t) return
  const name = (await askText('Rename track', t.name, 'Rename'))?.trim()
  if (name) store.update((p) => void (p.tracks.find((x) => x.id === id)!.name = name))
}

export async function confirmDeleteTrack(id: ID) {
  const t = store.track(id)
  if (!t) return
  const busy = t.clips.length > 0 || t.slots.some(Boolean)
  if (busy && !(await askConfirm(`Delete the track “${t.name}” and everything on it?`))) return
  deleteTrack(id)
}

/** Rename a region on the timeline or a clip in the launcher. */
export async function renameClip(key: string) {
  const f = anyClip(store.project, key)
  if (!f) return
  const name = (await askText('Rename', f.clip.name, 'Rename'))?.trim()
  if (name)
    store.update((p) => {
      const g = anyClip(p, key)
      if (g) g.clip.name = name
    })
}

/** Paste the copied region into a launcher slot. */
export function pasteIntoSlot(trackId: ID, index: number): boolean {
  const c = copied
  const t = store.track(trackId)
  if (!c || !t || !compatible(c, t)) return false
  store.update((p) => {
    const tr = p.tracks.find((x) => x.id === trackId)
    if (!tr) return
    const copy = cloneClip(c)
    copy.start = 0
    if (copy.kind === 'midi') {
      if (copy.loop > 0) copy.len = copy.loop
      copy.loop = 0
    } else delete copy.phase
    if (copy.kind === 'pattern') copy.chain = copy.chain.map((i) => Math.min(i, tr.patterns.length - 1))
    while (tr.slots.length <= index) tr.slots.push(null)
    tr.slots[index] = copy
  })
  ui.set({ selTrack: trackId, selClip: `slot:${trackId}:${index}` })
  return true
}

/** Give a track another instrument, keeping its music, and let it be heard. */
export function changeTrackInstrument(trackId: ID, type: string) {
  const def = getPlugin(type)
  const t = store.track(trackId)
  if (!def || !t || t.kind !== 'inst') return
  const wasDrums = t.inst?.type === 'drums'
  let changed = false
  store.update((p) => {
    const x = p.tracks.find((y) => y.id === trackId)
    if (x) changed = changeInstrument(x, type)
  })
  ui.set({ dialog: null })
  if (!changed) return
  ui.set({ selTrack: trackId, panel: type === 'drums' && !store.track(trackId)?.clips.length ? 'editor' : 'sound' })
  ui.toast(wasDrums && type !== 'drums' ? `${t.name} now plays ${def.name}. Its beats were kept as notes.` : `${t.name} now plays ${def.name}. Its regions were kept.`, 3500)
  window.setTimeout(() => playExample(trackId, type === 'drums' ? 'drums' : type === 'fun' ? 'fun' : 'chord'), 80)
}

/** Zoom the timeline in or out by a factor. */
export function zoomBy(f: number) {
  ui.set({ zoom: Math.min(160, Math.max(6, ui.state.zoom * f)) })
}

/** File types offered when picking an audio file. */
export const AUDIO_TYPES = 'audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.aif,.aiff'

// ---------------------------------------------------------------- loops

/** The first loop of a song brings its tempo and its bars, but not into a recording that is running. */
function keepTime(p: Project, add: () => AddedLoop | null): AddedLoop | null {
  const { bpm, loop } = p
  const r = add()
  if (!r || !host.recording) return r
  p.bpm = bpm
  p.loop = loop
  return { ...r, tempo: null }
}

/**
 * Put a loop from the library into the song at the playhead: on a track that
 * already has its sound, on the selected track (keeping that track's sound),
 * or on a new track.
 */
export function addLoopToSong(l: Loop, how: 'auto' | 'selected' | 'new' = 'auto'): boolean {
  const sel = how === 'selected' ? ui.state.selTrack : null
  if (how === 'selected') {
    const t = store.track(sel)
    if (!t || t.kind !== 'inst') {
      ui.toast('Select an instrument track first')
      return false
    }
    if ((t.inst?.type === 'drums') !== (l.kind === 'drums')) {
      ui.toast(l.kind === 'drums' ? 'A drum loop needs a drum machine track' : 'This loop has notes: it needs an instrument that plays notes, not the drum machine')
      return false
    }
  }
  let r: AddedLoop | null = null
  store.update((p) => {
    r = keepTime(p, () => addLoop(p, l, host.now(), sel, how === 'new'))
  })
  const done = r as AddedLoop | null
  if (!done) return false
  ui.set({ selClip: done.clip, selTrack: done.track })
  armOnly(done.track)
  const bar = Math.floor(done.at / barBeats(store.project) + 1e-6) + 1
  const where = done.newTrack ? `on a new track, ${store.track(done.track)?.name ?? ''}` : `on ${store.track(done.track)?.name ?? 'its track'}`
  ui.toast(`${l.name} is at bar ${bar} ${where}.${done.tempo ? ` The tempo is now ${done.tempo} to suit it.` : ''}`, 3600)
  return true
}

/** Put every loop of a set into the song, side by side from the same bar. */
export function addLoopSet(set: string): boolean {
  const loops = LOOPS.filter((l) => l.set === set)
  if (!loops.length) return false
  let first: AddedLoop | null = null
  let tempo: number | null = null
  store.update((p) => {
    const at = host.now()
    for (const l of loops) {
      const r = keepTime(p, () => addLoop(p, l, at))
      if (r && !first) first = r
      if (r?.tempo) tempo = r.tempo
    }
  })
  const done = first as AddedLoop | null
  if (!done) return false
  ui.set({ selClip: done.clip, selTrack: done.track })
  armOnly(done.track)
  ui.toast(`${set}: ${loops.length} parts added, each on its own track.${tempo ? ` The tempo is now ${tempo}.` : ''} Press Space to hear them together.`, 4200)
  return true
}

/** Set the key that loops are added in. A loop being heard starts again in the new key. */
export function setSongKey(key: Partial<SongKey>) {
  store.update((p) => {
    p.key = { ...(p.key ?? KEY_DEFAULT), ...key }
  })
  const playing = host.auditioning()
  const l = playing ? loopById(playing) : undefined
  if (l) host.startLoop(l)
}

// ---------------------------------------------------------------- guitar and bass

/**
 * A track for a guitar or a bass played through the app: an audio track with
 * an amp already on it, ready to record. It turns the input on and opens the
 * place where the interface is picked. Hearing yourself is left to a button,
 * because with a microphone and loudspeakers it would howl.
 */
export async function addAmpTrack(kind: 'guitar' | 'bass') {
  const name = kind === 'guitar' ? 'Guitar' : 'Bass'
  const id = addPlainTrack('audio', chain(kind === 'guitar' ? 'Guitar: clean chime' : 'Bass: tight and round'), name)
  ui.set({ panel: 'sound' })
  const ok = await host.enableInput()
  ui.toast(ok ? `Pick the input your ${kind} is plugged into under Device, then press “Hear yourself”. Use headphones.` : `The ${kind} track is ready. Turn the input on to play through it.`, 6000)
  return id
}

/** Put a ready-made amp and effects chain on a track, in place of what is there. */
export function setTrackChain(trackId: ID, name: string) {
  const fx = tuneToSong(chain(name), store.project.key)
  if (!fx.length) return
  store.update((p) => {
    const t = p.tracks.find((x) => x.id === trackId)
    if (!t) return
    t.fx = fx
    dropLanes(t)
  })
  ui.toast(`${name}: change it under Effects`)
}

// ---------------------------------------------------------------- back to the songs

/** Leave the song for the start screen, where a new one is begun or another opened. The song is saved first. */
export async function goHome() {
  host.stop()
  host.stopPreview()
  host.stopLoop()
  if (!(await flushSave()) && !(await askConfirm('This song could not be saved: there may be no room left on this device. Leave it all the same, and lose the last changes?', 'Leave'))) return
  ui.set({ started: false, dialog: null })
}

// ---------------------------------------------------------------- drum kits made of sound files

const AUDIO_EXT = /\.(wav|wave|mp3|m4a|aac|ogg|flac|aif|aiff)$/i

/** The sound files in what was picked: the files themselves, and those inside any zip among them. Null when a zip is broken. */
async function soundFiles(picked: File[]): Promise<{ name: string; blob: Blob }[] | null> {
  const out: { name: string; blob: Blob }[] = []
  for (const f of picked) {
    if (/\.zip$/i.test(f.name)) {
      const { unzipSync } = await import('fflate')
      let inside: Record<string, Uint8Array>
      try {
        inside = unzipSync(new Uint8Array(await f.arrayBuffer()))
      } catch {
        return null
      }
      for (const [path, data] of Object.entries(inside)) {
        const name = path.split('/').pop() ?? path
        // a Mac zip carries a hidden twin of every file
        if (AUDIO_EXT.test(name) && !name.startsWith('._') && !path.includes('__MACOSX') && data.length) out.push({ name, blob: new Blob([data as Uint8Array<ArrayBuffer>]) })
      }
    } else if (AUDIO_EXT.test(f.name) || f.type.startsWith('audio/')) out.push({ name: f.name, blob: f })
  }
  return out
}

/**
 * Make a drum kit from sound files (or a zip of them): each goes to the drum its name says ("kick", "snare",
 * "hat open"...), the rest fill the drums that are left. Drums that get no file keep their synthesized sound.
 */
export async function importDrumKit(trackId: ID, picked: File[]): Promise<void> {
  const files = await soundFiles(picked)
  if (!files) return ui.toast('That zip could not be opened.', 5000)
  if (!files.length) return ui.toast('No sound files in there. A kit is made of WAV, MP3, M4A, FLAC or AIFF files, or a zip of them.', 5000)
  const plan = assignKit(files.map((f) => f.name))
  const samples: NonNullable<DrumKitData['samples']> = {}
  let failed = 0
  let why = 'Those files could not be read as sound.'
  for (const { voice, file } of plan) {
    const f = files.find((x) => x.name === file)
    if (!f) continue
    try {
      const { id } = await host.importAudio(f.blob)
      samples[voice] = { audioId: id }
    } catch (err) {
      why = whyNot(err, why)
      failed++
    }
  }
  const got = Object.keys(samples)
  if (!got.length) return ui.toast(why, 5000)
  const zip = picked.find((f) => /\.zip$/i.test(f.name))
  const name = zip ? zip.name.replace(/\.zip$/i, '') : 'Kit from files'
  store.update((p) => {
    const pl = p.tracks.find((t) => t.id === trackId)?.inst
    if (!pl || pl.type !== 'drums') return
    pl.data = { samples }
    pl.preset = name
    // a recording plays as it was recorded until its knobs are turned
    for (const v of got) {
      pl.params[v + '_decay'] = 0.5
      pl.params[v + '_tone'] = 0.5
      pl.params[v + '_tune'] = 0
    }
  })
  const left = files.length - plan.length
  ui.toast(`${got.length} drum${got.length > 1 ? 's' : ''} now play your files${left > 0 ? `; ${left} more did not fit on the twelve pads` : ''}${failed ? `; ${failed} could not be read` : ''}. “Save as…” keeps the kit.`, 6000)
}

/** Give one drum a sound file of its own, or (with no file) its built-in sound back. */
export async function setDrumSample(trackId: ID, voice: number, file: Blob | null): Promise<void> {
  const id = DRUM_IDS[voice]
  let audioId = ''
  if (file) {
    try {
      audioId = (await host.importAudio(file)).id
    } catch (err) {
      return ui.toast(whyNot(err, 'That file could not be read as sound.'), 4000)
    }
  }
  store.update((p) => {
    const pl = p.tracks.find((t) => t.id === trackId)?.inst
    if (!pl || pl.type !== 'drums') return
    const kit = kitOf(pl.data)
    const samples = { ...(kit.samples ?? {}) }
    const names = { ...(kit.names ?? {}) }
    delete names[id]
    if (audioId) {
      samples[id] = { audioId }
      pl.params[id + '_decay'] = 0.5
      pl.params[id + '_tone'] = 0.5
      pl.params[id + '_tune'] = 0
    } else delete samples[id]
    pl.data = { samples, names }
  })
}

/** Give one drum the sound of another kit: 0 is the kit's own, 1 and up the characters. A recording on it is taken off. */
export function setDrumSource(trackId: ID, voice: number, src: number): void {
  const id = DRUM_IDS[voice]
  store.update((p) => {
    const pl = p.tracks.find((t) => t.id === trackId)?.inst
    if (!pl || pl.type !== 'drums') return
    pl.params[id + '_src'] = src
    const kit = kitOf(pl.data)
    const samples = { ...(kit.samples ?? {}) }
    const names = { ...(kit.names ?? {}) }
    delete samples[id]
    delete names[id]
    pl.data = { samples, names }
  })
}

/** Recordings for instruments that come with the app: kept on this device, and heard at once in every song. */
async function installOwn(own: { info: PackInfo; root: string }[], blobs: Map<string, Blob>): Promise<void> {
  const done: string[] = []
  for (const { info, root } of own) {
    const files = matchFiles(info, root, blobs)
    if (!files.size) {
      ui.toast(`${info.name}: its sound files did not come along. Pick the zip itself, or everything in its folder.`, 7000)
      continue
    }
    ui.toast(`Bringing in ${info.name}…`, 4000)
    try {
      await installPack(info, files)
      done.push(info.name)
    } catch {
      ui.toast(`${info.name} could not be kept. This device may be short of space.`, 7000)
    }
  }
  if (done.length) {
    ui.set({ dialog: null })
    ui.toast(`${done.join(' and ')} ${done.length > 1 ? 'are' : 'is'} on this device now, in all your songs.`, 6000)
  }
}

/**
 * Hand a sound of one's own on: the instrument as it is kept under "Your sounds", with the sound files it plays, as one
 * file that another MUSI opens with "Import sound pack" (core/pack.ts, SoundsPack).
 */
export async function shareSound(item: LibItem): Promise<void> {
  if (item.kind !== 'preset' || !item.plugin) return
  const by = await askText('Who made this sound? (Shown to whoever opens it. Leave empty to say nothing.)', local.get('musi.packBy') ?? '', 'Make the file')
  if (by === null) return
  if (by.trim()) local.set('musi.packBy', by.trim())
  const { zipSync, strToU8 } = await import('fflate')
  const files: Record<string, Uint8Array> = {}
  const audio: Record<string, string> = {}
  const names: Record<string, string> = {}
  let n = 0
  let missing = 0
  for (const id of audioRefs(item.data)) {
    // the sounds that come with the app are in every copy of it: they keep their names
    if (builtinAudio(id)) continue
    const blob = await getAudio(id).catch(() => undefined)
    if (!blob) {
      missing++
      continue
    }
    const key = `s${++n}`
    names[id] = key
    audio[key] = `audio/${key}`
    files[audio[key]] = new Uint8Array(await blob.arrayBuffer())
  }
  const pack: SoundsPack & { musiSounds: 1 } = {
    musiSounds: 1,
    name: item.name,
    ...(by.trim() ? { by: by.trim() } : {}),
    sounds: [{ name: item.name, plugin: item.plugin, params: item.params ?? {}, data: renameAudio(item.data, names) }],
    audio,
  }
  files[SOUNDS_FILE] = strToU8(JSON.stringify(pack))
  const ok = await saveFile(new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `${item.name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'Sound'}.musipack.zip`)
  if (ok) ui.toast(missing ? `Saved, but ${missing} of its sound files could not be found on this device.` : 'Saved. Anyone with MUSI opens it with “Import sound pack” in the File menu.', 6000)
}

/** Sounds someone handed on (shareSound): each goes under "Your sounds", with its files. */
async function installSounds(pack: SoundsPack, root: string, zip: Record<string, Uint8Array>): Promise<void> {
  const names: Record<string, string> = {}
  for (const [key, path] of Object.entries(pack.audio)) {
    const data = zip[root + path]
    if (!data) continue
    try {
      names[key] = (await host.importAudio(new Blob([data as Uint8Array<ArrayBuffer>]))).id
    } catch {
      /* not sound after all: the sound that wanted it plays without */
    }
  }
  const made: string[] = []
  for (const s of pack.sounds) {
    if (!getPlugin(s.plugin)) continue
    try {
      await saveItem({ kind: 'preset', name: s.name, plugin: s.plugin, params: s.params, data: renameAudio(s.data, names) })
    } catch (err) {
      console.warn(err)
      return ui.toast(`“${s.name}” could not be saved. This device may have no room left.`, 6000)
    }
    made.push(s.name)
  }
  if (!made.length) return ui.toast('Nothing in that pack is for an instrument this version of MUSI has.', 6000)
  ui.set({ dialog: null })
  ui.toast(`${made.slice(0, 3).join(', ')}${made.length > 3 ? '…' : ''}${pack.by ? `, by ${pack.by},` : ''} ${made.length > 1 ? 'are' : 'is'} under “Your sounds” now: add a track of that instrument and look in its sounds.`, 8000)
}

/**
 * Bring in a sound pack: a zip (or a handful of files) of samples. Every folder in it becomes an instrument track:
 * a drum kit, a keyboard that plays the sampled notes across the keys, or pads. An .sfz file in the pack decides
 * its own layout. Each one is also kept in the library, so that it is there in other songs.
 */
export async function importSoundPack(picked: File[]): Promise<void> {
  const blobs = new Map<string, Blob>()
  const sfz: Record<string, string> = {}
  let packName = 'Sound pack'
  /** packs for the app's own instruments, and the folder of the zip each is in */
  const own: { info: PackInfo; root: string }[] = []
  const note = (path: string, text: string) => {
    const info = readPack(text)
    if (info) own.push({ info, root: path.slice(0, path.length - PACK_FILE.length) })
  }
  for (const f of picked) {
    if (/\.zip$/i.test(f.name)) {
      packName = f.name.replace(/\.zip$/i, '')
      const { unzipSync, strFromU8 } = await import('fflate')
      let inside: Record<string, Uint8Array>
      try {
        inside = unzipSync(new Uint8Array(await f.arrayBuffer()))
      } catch {
        return ui.toast('That zip could not be opened.', 5000)
      }
      // sounds another player handed on
      const shared = Object.keys(inside).find((k) => (k.split('/').pop() ?? k) === SOUNDS_FILE && !k.includes('__MACOSX'))
      const sounds = shared ? readSounds(strFromU8(inside[shared])) : null
      if (shared && sounds) return installSounds(sounds, shared.slice(0, shared.length - SOUNDS_FILE.length), inside)
      for (const [path, data] of Object.entries(inside)) {
        const name = path.split('/').pop() ?? path
        if (name.startsWith('._') || path.includes('__MACOSX') || !data.length) continue
        if (AUDIO_EXT.test(name)) blobs.set(path, new Blob([data as Uint8Array<ArrayBuffer>]))
        else if (/\.sfz$/i.test(name)) sfz[path] = strFromU8(data)
        else if (name === PACK_FILE) note(path, strFromU8(data))
      }
    } else if (/\.sfz$/i.test(f.name)) sfz[f.name] = await f.text()
    else if (f.name === PACK_FILE) note(f.name, await f.text())
    else if (AUDIO_EXT.test(f.name) || f.type.startsWith('audio/')) blobs.set(f.name, f)
  }
  if (own.length) return installOwn(own, blobs)
  if (!blobs.size) return ui.toast('No sound files in there. A sound pack is a zip of WAV, MP3, M4A, FLAC or AIFF files, with or without an .sfz file.', 6000)
  const plan = planPack([...blobs.keys()], sfz, packName).slice(0, 12)
  ui.toast(`Reading ${plan.length} instrument${plan.length > 1 ? 's' : ''} from ${packName}…`, 4000)
  const audio = new Map<string, { id: ID; dur: number; sr: number }>()
  let why = 'Those files could not be read as sound.'
  const load = async (file: string) => {
    if (audio.has(file)) return audio.get(file)
    try {
      const { id, buf } = await host.importAudio(blobs.get(file)!)
      audio.set(file, { id, dur: buf.duration, sr: buf.sampleRate })
    } catch (err) {
      // a file that is not sound after all, or no room for it
      why = whyNot(err, why)
    }
    return audio.get(file)
  }
  const made: Track[] = []
  let kept = true
  for (const inst of plan) {
    let track: Track | null = null
    const index = store.project.tracks.length + made.length
    if (inst.kind === 'drums') {
      const samples: NonNullable<DrumKitData['samples']> = {}
      const names: Record<string, string> = {}
      for (const { voice, file } of assignKit(inst.files)) {
        const a = await load(file)
        if (!a) continue
        samples[voice] = { audioId: a.id }
        // a drum that got a sound its name does not fit is called what the file is called
        if (voiceFor(file.split('/').pop() ?? file) !== voice) names[voice] = (file.split('/').pop() ?? file).replace(/\.[a-z0-9]+$/i, '').slice(0, 14)
      }
      if (!Object.keys(samples).length) continue
      track = instTrack('drums', undefined, inst.name, index)
      const pl = track.inst!
      pl.data = { samples, names }
      pl.preset = inst.name
      for (const v of Object.keys(samples)) {
        pl.params[v + '_decay'] = 0.5
        pl.params[v + '_tone'] = 0.5
        pl.params[v + '_tune'] = 0
      }
    } else {
      const zones: SamplerZone[] = []
      for (const z of inst.zones) {
        const a = await load(z.file)
        if (!a) continue
        const zone = newZone(a.id, (z.file.split('/').pop() ?? z.file).replace(/\.[a-z0-9]+$/i, ''), a.dur)
        zone.root = z.root
        zone.lo = z.lo
        zone.hi = z.hi
        zone.tune = z.tune ?? 0
        zone.gain = z.gain ?? 1
        if (z.loop && z.loop[1] > z.loop[0]) {
          zone.loop = true
          zone.loopStart = Math.min(a.dur, z.loop[0] / a.sr)
          zone.loopEnd = Math.min(a.dur, z.loop[1] / a.sr)
        }
        zones.push(zone)
      }
      if (!zones.length) continue
      track = instTrack('sampler', undefined, inst.name, index)
      track.inst!.data = { zones }
      track.inst!.preset = inst.name
    }
    made.push(track)
    const pl = track.inst!
    await saveItem({ kind: 'preset', name: inst.name, plugin: pl.type, params: { ...pl.params }, data: pl.data }).catch(() => (kept = false))
  }
  if (!made.length) return ui.toast(why, 5000)
  store.update((p) => {
    const firstBus = p.tracks.findIndex((x) => x.kind === 'bus')
    p.tracks.splice(firstBus >= 0 ? firstBus : p.tracks.length, 0, ...made)
  })
  ui.set({ selTrack: made[0].id, selClip: null, view: 'arrange', panel: 'keys', dialog: null })
  const names = made.map((t) => t.name)
  ui.toast(`${made.length} new track${made.length > 1 ? 's' : ''} from ${packName}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}.${kept ? ' They are in your presets too.' : ' There was no room to keep them in your presets.'}`, 7000)
}
