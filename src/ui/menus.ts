/** What the right-click (or long-press) menus offer. */
import { blendPartner } from '../core/fades'
import { crossfadeSelected } from './Fades'
import { host } from '../audio/host'
import { COLORS } from '../core/factory'
import { setFollow } from '../core/follow'
import { anyClip, compatible, findClip } from '../core/ops'
import { movable } from '../core/transpose'
import { setNoteTake, setTake } from '../core/takes'
import type { ID } from '../core/types'
import { pickFile } from '../state/files'
import { store } from '../state/store'
import { ui } from '../state/ui'
import {
  addRegion,
  AUDIO_TYPES,
  confirmDeleteTrack,
  copiedClip,
  copySelectedClip,
  cutSelectedClip,
  deleteSelectedClip,
  duplicateSelectedClip,
  duplicateTrack,
  importAudioFile,
  moveTrack,
  pasteCopiedClip,
  renameClip,
  renameTrack,
  selectClip,
  selectTrack,
  sendSelectedToLauncher,
  splitSelectedClip,
  rippleDeleteSelectedClip,
  trimSelectedClip,
} from './actions'
import { toggleAutomation } from './Automation'
import { toggleAutoWrite } from './autowrite'
import { key, type CtxItem } from './ContextMenu'


/** A region on the timeline. */
export function clipMenu(clipId: ID, trackId: ID): CtxItem[] {
  selectClip(clipId, trackId)
  const f = findClip(store.project, clipId)
  if (!f) return []
  const c = f.clip
  const loops = c.kind !== 'pattern'
  const looped = c.kind !== 'pattern' && c.loop > 0
  const partner = blendPartner(store.project, clipId)
  return [
    { label: 'Edit', icon: 'pencil', onClick: () => ui.set({ panel: 'editor' }) },
    { label: 'Rename…', onClick: () => void renameClip(clipId) },
    { label: 'Volume and fades…', sep: true, onClick: () => ui.set({ dialog: 'fades' }) },
    ...(movable(f.track) ? [{ label: 'Move up or down…', icon: 'updown', onClick: () => ui.set({ dialog: 'move', moveScope: 'region' }) } as CtxItem] : []),
    ...(partner ? [{ label: `Crossfade with ${(partner.a.id === clipId ? partner.b : partner.a).name}`, onClick: () => void crossfadeSelected() } as CtxItem] : []),
    { label: 'Split at the playhead', icon: 'split', hint: key('E'), sep: true, onClick: splitSelectedClip },
    { label: 'Trim the start to the playhead', icon: 'trimL', hint: '[', onClick: () => void trimSelectedClip('start') },
    { label: 'Trim the end to the playhead', icon: 'trimR', hint: ']', onClick: () => void trimSelectedClip('end') },
    { label: 'Duplicate', icon: 'copy', hint: key('D'), onClick: duplicateSelectedClip },
    { label: 'Copy', hint: key('C'), onClick: copySelectedClip },
    { label: 'Cut', hint: key('X'), onClick: cutSelectedClip },
    ...(loops
      ? [
          {
            label: 'Loop when stretched',
            icon: 'loop',
            checked: looped,
            sep: true,
            onClick: () =>
              store.update((p) => {
                const g = findClip(p, clipId)
                if (g && g.clip.kind !== 'pattern') g.clip.loop = g.clip.loop > 0 ? 0 : g.clip.len
              }),
          } as CtxItem,
        ]
      : []),
    ...(c.kind === 'audio'
      ? [
          {
            label: 'Follow the tempo',
            checked: !!c.follow,
            sep: !loops,
            onClick: () =>
              store.update((p) => {
                const g = findClip(p, clipId)
                if (g && g.clip.kind === 'audio') setFollow(g.clip, !g.clip.follow, p.bpm)
              }),
          } as CtxItem,
        ]
      : []),
    // notes recorded over notes: which recording plays
    ...(c.kind === 'midi' && c.takes && c.takes.length > 1
      ? c.takes.map(
          (_, i): CtxItem => ({
            label: `Take ${i + 1}`,
            checked: (c.take ?? c.takes!.length - 1) === i,
            sep: i === 0,
            onClick: () =>
              store.update((p) => {
                const g = findClip(p, clipId)
                if (g && g.clip.kind === 'midi') setNoteTake(g.clip, i)
              }),
          }),
        )
      : []),
    // a loop recording: which pass to keep
    ...(c.kind === 'audio' && c.takes && c.takes.length > 1
      ? c.takes.slice(0, 12).map(
          (_, i): CtxItem => ({
            label: `Take ${i + 1}`,
            checked: (c.take ?? 0) === i,
            sep: i === 0,
            onClick: () =>
              store.update((p) => {
                const g = findClip(p, clipId)
                if (g && g.clip.kind === 'audio') setTake(g.clip, i, p.bpm)
              }),
          }),
        )
      : []),
    { label: 'Copy to a clip slot', icon: 'grid', sep: !loops || (c.kind === 'audio' && !!c.takes && c.takes.length > 1), onClick: sendSelectedToLauncher },
    { label: 'Delete', icon: 'trash', hint: '⌫', danger: true, sep: true, onClick: deleteSelectedClip },
    { label: 'Delete and close the gap', icon: 'ripple', hint: '⇧⌫', danger: true, onClick: () => void rippleDeleteSelectedClip() },
  ]
}

/** An empty spot on a track's lane. */
export function laneMenu(trackId: ID, beat: number): CtxItem[] {
  selectTrack(trackId)
  const t = store.track(trackId)
  if (!t) return []
  const c = copiedClip()
  const items: CtxItem[] = []
  if (t.kind === 'inst') items.push({ label: 'New region here', icon: 'plus', onClick: () => void addRegion(trackId, beat) })
  if (t.kind === 'audio')
    items.push({
      label: 'Add an audio file here…',
      icon: 'import',
      onClick: async () => {
        for (const f of await pickFile(AUDIO_TYPES, true)) await importAudioFile(f, f.name, trackId, beat)
      },
    })
  items.push({ label: 'Paste', hint: key('V'), disabled: !c || !compatible(c, t), onClick: () => void pasteCopiedClip(trackId, beat) })
  items.push({ label: 'Move the playhead here', sep: true, onClick: () => host.seek(beat) })
  return items
}

/** A track: its header in the timeline or its strip in the mixer. */
export function trackMenu(trackId: ID): CtxItem[] {
  selectTrack(trackId)
  const p = store.project
  const i = p.tracks.findIndex((t) => t.id === trackId)
  const t = p.tracks[i]
  if (!t) return []
  const set = (fn: (t: (typeof p.tracks)[number]) => void) =>
    store.update((d) => {
      const x = d.tracks.find((y) => y.id === trackId)
      if (x) fn(x)
    })
  const canUp = i > 0 && (p.tracks[i - 1].kind === 'bus') === (t.kind === 'bus')
  const canDown = i < p.tracks.length - 1 && (p.tracks[i + 1].kind === 'bus') === (t.kind === 'bus')
  return [
    { label: 'Rename…', onClick: () => void renameTrack(trackId) },
    { label: 'Change instrument…', icon: 'keys', disabled: t.kind !== 'inst', onClick: () => ui.set({ dialog: 'instrument' }) },
    { label: 'Move its music up or down…', icon: 'updown', disabled: !movable(t), onClick: () => ui.set({ dialog: 'move', moveScope: 'track' }) },
    { label: 'Duplicate track', icon: 'copy', onClick: () => duplicateTrack(trackId) },
    { label: 'Move up', icon: 'up', disabled: !canUp, onClick: () => moveTrack(trackId, -1) },
    { label: 'Move down', icon: 'down', disabled: !canDown, onClick: () => moveTrack(trackId, 1) },
    { label: 'Colour', sep: true, colors: { list: COLORS, current: t.color, onPick: (c) => set((x) => void (x.color = c)) } },
    { label: 'Mute', checked: t.mute, sep: true, onClick: () => set((x) => void (x.mute = !x.mute)) },
    { label: 'Solo', checked: t.solo, onClick: () => set((x) => void (x.solo = !x.solo)) },
    {
      label: 'Show automation',
      icon: 'auto',
      checked: !!ui.state.autoLane[trackId],
      onClick: () => {
        ui.set({ view: 'arrange' })
        toggleAutomation(trackId)
      },
    },
    { label: 'Record moves while the song plays', checked: ui.state.autoWrite, onClick: () => toggleAutoWrite() },
    { label: 'Sound', icon: 'wave', sep: true, disabled: t.kind === 'bus', onClick: () => ui.set({ panel: 'sound' }) },
    { label: 'Effects', icon: 'mixer', onClick: () => ui.set({ panel: 'fx' }) },
    { label: 'New track…', icon: 'plus', sep: true, onClick: () => ui.set({ dialog: 'addTrack' }) },
    { label: 'Delete track', icon: 'trash', danger: true, onClick: () => void confirmDeleteTrack(trackId) },
  ]
}

/** The empty space under the tracks, or beside the mixer strips. */
export function tracksMenu(): CtxItem[] {
  const c = copiedClip()
  const sel = store.track(ui.state.selTrack)
  return [
    { label: 'New track…', icon: 'plus', onClick: () => ui.set({ dialog: 'addTrack' }) },
    {
      label: 'Add an audio file…',
      icon: 'import',
      onClick: async () => {
        for (const f of await pickFile(AUDIO_TYPES, true)) await importAudioFile(f, f.name)
      },
    },
    { label: 'Paste', hint: key('V'), sep: true, disabled: !c || !sel || !compatible(c, sel), onClick: () => void pasteCopiedClip() },
  ]
}

/** A clip in the launcher grid. */
export function slotMenu(trackId: ID, index: number, actions: { launch: () => void; toTimeline: () => void; remove: () => void }): CtxItem[] {
  const k = `slot:${trackId}:${index}`
  ui.set({ selTrack: trackId, selClip: k })
  if (!anyClip(store.project, k)) return []
  return [
    { label: 'Start', icon: 'play', onClick: actions.launch },
    { label: 'Edit', icon: 'pencil', onClick: () => ui.set({ panel: 'editor' }) },
    { label: 'Rename…', onClick: () => void renameClip(k) },
    ...(movable(store.track(trackId)!) ? [{ label: 'Move up or down…', icon: 'updown', onClick: () => ui.set({ dialog: 'move', moveScope: 'region' }) } as CtxItem] : []),
    { label: 'Copy', hint: key('C'), sep: true, onClick: copySelectedClip },
    { label: 'Copy to the timeline', onClick: actions.toTimeline },
    { label: 'Delete', icon: 'trash', danger: true, sep: true, onClick: actions.remove },
  ]
}
