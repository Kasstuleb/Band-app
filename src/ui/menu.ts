import { exportMidi, midiToTracks, parseMidi } from '../core/midifile'
import { host } from '../audio/host'
import { shortcuts } from '../audio/keyboard'
import { findClip } from '../core/ops'
import { claudeRuntime } from '../state/claude'
import { pickFile, safeName, saveFile } from '../state/files'
import { exportProject, flushSave, importProject, openProject } from '../state/projects'
import { store } from '../state/store'
import { askText, ui, type Panel } from '../state/ui'
import { addRegion, AUDIO_TYPES, importAudioFile, importSoundPack, keepItem, missingText, zoomBy, goHome, recordMenu, setSkin } from './actions'
import { key, MAC, type CtxItem } from './ContextMenu'
import { PACK_TYPES } from './PackHint'
import { clipMenu, trackMenu } from './menus'

/** Features that arrive in later phases switch themselves on here. */
export const LAUNCHER = true

/** Add the tracks of a Standard MIDI File to the song. An empty song also takes the file's tempo. */
export async function importMidiFile(file: Blob, fileName = '') {
  try {
    const song = parseMidi(new Uint8Array(await file.arrayBuffer()))
    const tracks = midiToTracks(song, store.project.tracks.length)
    if (!tracks.length) {
      ui.toast('No notes found in that MIDI file')
      return
    }
    // (a recording that is running keeps the tempo it was begun in)
    const empty = !host.recording && !store.project.tracks.some((t) => t.clips.length > 0 || t.slots.some(Boolean))
    store.update((p) => {
      if (empty) {
        p.bpm = song.bpm
        p.sigNum = song.sigNum
        p.sigDen = song.sigDen
        const title = song.name || fileName.replace(/\.[^.]+$/, '')
        if (title && /^(Untitled song|New song)$/.test(p.name)) p.name = title.slice(0, 60)
      }
      p.tracks.push(...tracks)
    })
    ui.set({ view: 'arrange', selTrack: tracks[0].id, selClip: tracks[0].clips[0]?.id ?? null })
    const n = `${tracks.length} track${tracks.length === 1 ? '' : 's'}`
    ui.toast(empty ? `Imported ${n} at ${Math.round(song.bpm)} bpm` : `Imported ${n}. The song keeps its own tempo.`)
  } catch (err) {
    ui.toast(err instanceof Error && err.message ? err.message : 'That file could not be read as MIDI')
  }
}

export async function exportMidiFile() {
  const p = store.project
  if (!p.tracks.some((t) => t.kind === 'inst' && t.clips.length)) {
    ui.toast('There are no notes on the timeline to export yet')
    return
  }
  const ok = await saveFile(new Blob([exportMidi(p) as BlobPart], { type: 'audio/midi' }), safeName(p.name) + '.mid')
  if (ok && !claudeRuntime()) ui.toast('MIDI file saved to your downloads')
}

// ---------------------------------------------------------------- the menus

/** Song files: new, open, save, import, export. Also what the song menu button shows on a touch screen. */
export function fileMenu(): CtxItem[] {
  return [
    { label: 'All songs', icon: 'home', onClick: () => void goHome() },
    { label: 'New song…', icon: 'plus', onClick: () => ui.set({ dialog: 'new' }) },
    { label: 'Open song…', icon: 'folder', onClick: () => ui.set({ dialog: 'open' }) },
    { label: 'Jam together…', icon: 'loop', onClick: () => ui.set({ dialog: 'jam' }) },
    { label: 'Save now', icon: 'save', hint: key('S'), onClick: () => void shortcuts.onSave?.() },
    {
      label: 'Save a copy as file',
      icon: 'export',
      sep: true,
      onClick: async () => {
        await flushSave()
        try {
          const { ok, missing } = await exportProject(store.project)
          if (ok && missing) ui.toast(`Saved. ${missingText(missing)}`, 7000)
          else if (ok && !claudeRuntime()) ui.toast('Song file saved to your downloads')
        } catch (err) {
          console.warn(err)
          ui.toast('The song file could not be made. The song may be too long for the memory of this device.', 6000)
        }
      },
    },
    {
      label: 'Open a song file…',
      icon: 'import',
      onClick: async () => {
        const [f] = await pickFile('.musi,.band,.zip,application/octet-stream')
        if (!f) return
        try {
          openProject(await importProject(f))
          ui.toast('Song imported')
        } catch (err) {
          ui.toast(err instanceof Error ? err.message : 'Could not open that file')
        }
      },
    },
    {
      label: 'Save as template…',
      icon: 'save',
      onClick: async () => {
        const n = await askText('Name this template', store.project.name)
        if (!n) return
        const p = JSON.parse(JSON.stringify(store.project)) as typeof store.project
        for (const t of p.tracks) {
          t.clips = t.clips.filter((c) => c.kind !== 'audio')
          t.slots = t.slots.map((c) => (c && c.kind === 'audio' ? null : c))
        }
        await keepItem({ kind: 'template', name: n, project: p }, `Template “${n}” saved`)
      },
    },
    { label: 'Export audio (WAV)…', icon: 'wave', sep: true, onClick: () => ui.set({ dialog: 'export' }) },
    { label: 'Export MIDI file', icon: 'note', onClick: () => void exportMidiFile() },
    {
      label: 'Import MIDI file…',
      icon: 'note',
      onClick: async () => {
        const f = (await pickFile('.mid,.midi,audio/midi,audio/x-midi'))[0]
        if (f) await importMidiFile(f, f.name)
      },
    },
    {
      label: 'Import audio file…',
      icon: 'import',
      onClick: async () => {
        for (const f of await pickFile(AUDIO_TYPES, true)) await importAudioFile(f, f.name)
      },
    },
    {
      label: 'Import sound pack…',
      icon: 'import',
      onClick: async () => {
        const files = await pickFile(PACK_TYPES, true)
        if (files.length) await importSoundPack(files)
      },
    },
    { label: 'Bring in a GarageBand or Logic song…', icon: 'import', onClick: () => ui.set({ dialog: 'stems' }) },
    { label: 'Settings', icon: 'gear', sep: true, onClick: () => ui.set({ dialog: 'settings' }) },
    { label: 'Keys and shortcuts', icon: 'help', onClick: () => ui.set({ dialog: 'help' }) },
  ]
}

/** Undo, and the clipboard. These do what the same keys do: they act on what is selected, notes, a region or a drum pattern. */
export function editMenu(): CtxItem[] {
  const h = { undo: store.canUndo(), redo: store.canRedo() }
  return [
    { label: 'Undo', icon: 'undo', hint: key('Z'), disabled: !h.undo, onClick: () => store.undo() },
    { label: 'Redo', icon: 'redo', hint: MAC ? '⇧⌘Z' : 'Ctrl+Y', disabled: !h.redo, onClick: () => store.redo() },
    { label: 'Cut', hint: key('X'), sep: true, onClick: () => void (shortcuts.onCut?.() || ui.toast('Select a region or some notes first')) },
    { label: 'Copy', icon: 'copy', hint: key('C'), onClick: () => void (shortcuts.onCopy?.() || ui.toast('Select a region or some notes first')) },
    { label: 'Paste', hint: key('V'), onClick: () => void (shortcuts.onPaste?.() || ui.toast('Nothing to paste here. Copy a region or some notes first.')) },
    { label: 'Duplicate', hint: key('D'), onClick: () => void (shortcuts.onDuplicate?.() || ui.toast('Select a region or some notes first')) },
    { label: 'Delete', icon: 'trash', hint: MAC ? '⌫' : 'Del', onClick: () => void (shortcuts.onDelete?.() || ui.toast('Select a region or some notes first')) },
    { label: 'Move the song up or down…', icon: 'updown', sep: true, onClick: () => ui.set({ dialog: 'move', moveScope: 'song' }) },
    { label: 'Select all', hint: key('A'), sep: true, onClick: () => void (shortcuts.onSelectAll?.() || ui.toast('Open a region in the editor to select its notes')) },
  ]
}

/** New track, and everything for the selected one. */
export function trackBarMenu(): CtxItem[] {
  const id = ui.state.selTrack
  const t = id && id !== 'master' ? store.track(id) : null
  const add: CtxItem = { label: 'New track…', icon: 'plus', onClick: () => ui.set({ dialog: 'addTrack' }) }
  if (!t) return [add, { label: 'Select a track for more', disabled: true, sep: true }]
  // the selected track's own menu, without its second "New track…"
  return [add, ...trackMenu(t.id).filter((it) => it.label !== 'New track…').map((it, i) => (i === 0 ? { ...it, sep: true } : it))]
}

/** New region, and everything for the selected one. */
export function regionBarMenu(): CtxItem[] {
  const tid = ui.state.selTrack
  const t = tid && tid !== 'master' ? store.track(tid) : null
  const sel = ui.state.selClip
  const f = sel ? findClip(store.project, sel) : null
  const add: CtxItem = { label: 'New region at the playhead', icon: 'plus', disabled: !t || t.kind !== 'inst', onClick: () => t && void addRegion(t.id) }
  if (!f) return [add, { label: 'Select a region for more', disabled: true, sep: true }]
  return [add, ...clipMenu(f.clip.id, f.track.id).map((it, i) => (i === 0 ? { ...it, sep: true } : it))]
}

/** Which part of the app is showing. */
export function viewMenu(): CtxItem[] {
  const v = ui.state.view
  const panel = ui.state.panel
  const show = (p: Exclude<Panel, null>) => () => {
    if (ui.state.view === 'mixer') ui.set({ view: 'arrange' })
    ui.set({ panel: ui.state.panel === p ? null : p })
  }
  const full = !!document.fullscreenElement
  const items: CtxItem[] = [
    // on a phone the editors are screens of their own, so the tracks and the clips are shown without one
    { label: 'Tracks', checked: v === 'arrange', onClick: () => ui.set({ view: 'arrange', panel: ui.state.phone ? null : (ui.state.panel ?? 'editor') }) },
    { label: 'Mixer', checked: v === 'mixer', onClick: () => ui.set({ view: 'mixer', panel: null }) },
    ...(LAUNCHER ? [{ label: 'Clips', checked: v === 'launcher', onClick: () => ui.set({ view: 'launcher', panel: ui.state.phone ? null : (ui.state.panel ?? 'editor') }) } as CtxItem] : []),
    { label: 'Editor', checked: panel === 'editor', sep: true, onClick: show('editor') },
    { label: 'Sound', checked: panel === 'sound', onClick: show('sound') },
    { label: 'Effects', checked: panel === 'fx', onClick: show('fx') },
    { label: 'Keys', checked: panel === 'keys', onClick: show('keys') },
    { label: 'Loops', checked: panel === 'loops', onClick: show('loops') },
    { label: 'Dark skin', checked: ui.state.skin === 'dark', sep: true, onClick: () => setSkin('dark') },
    { label: 'Light skin', checked: ui.state.skin === 'light', onClick: () => setSkin('light') },
    { label: 'Zoom in', icon: 'plus', sep: true, onClick: () => zoomBy(1.4) },
    { label: 'Zoom out', icon: 'minus', onClick: () => zoomBy(1 / 1.4) },
  ]
  if (document.documentElement.requestFullscreen)
    items.push({
      label: 'Full screen',
      checked: full,
      sep: true,
      onClick: () => void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => ui.toast('This window cannot go full screen')),
    })
  return items
}

/** Playing and recording, for those who look for them in a menu. */
export function transportMenu(): CtxItem[] {
  const p = store.project
  return [
    { label: host.playing ? 'Stop' : 'Play', icon: host.playing ? 'stop' : 'play', hint: 'Space', onClick: () => host.toggle() },
    { label: ui.state.recording ? 'Stop recording' : 'Record', icon: 'rec', hint: 'R', onClick: () => void host.record() },
    { label: 'Back to the start', icon: 'start', hint: MAC ? '↩' : 'Enter', onClick: () => host.seek(p.loop.on ? p.loop.start : 0) },
    { label: 'Loop', checked: p.loop.on, sep: true, onClick: () => store.update((d) => void (d.loop.on = !d.loop.on), { undo: false }) },
    { label: 'Metronome', checked: p.metro, hint: 'M', onClick: () => store.update((d) => void (d.metro = !d.metro), { undo: false }) },
    { label: 'Count in before recording', checked: p.countIn, onClick: () => store.update((d) => void (d.countIn = !d.countIn), { undo: false }) },
    ...recordMenu().map((m, i) => ({ ...m, sep: i === 0 || m.sep })),
  ]
}

export function helpMenu(): CtxItem[] {
  return [
    { label: 'Keys and shortcuts', icon: 'help', onClick: () => ui.set({ dialog: 'help' }) },
    { label: 'Settings', icon: 'gear', onClick: () => ui.set({ dialog: 'settings' }) },
  ]
}

/** The menu bar, left to right. */
export const MENUS: { id: string; label: string; items: () => CtxItem[] }[] = [
  { id: 'file', label: 'File', items: fileMenu },
  { id: 'edit', label: 'Edit', items: editMenu },
  { id: 'track', label: 'Track', items: trackBarMenu },
  { id: 'region', label: 'Region', items: regionBarMenu },
  { id: 'transport', label: 'Transport', items: transportMenu },
  { id: 'view', label: 'View', items: viewMenu },
  { id: 'help', label: 'Help', items: helpMenu },
]


/**
 * Bring in a song made elsewhere (GarageBand, Logic, any other program) from what it exported: every audio file
 * becomes a track of its own starting at bar 1, so the tracks line up as they did, and a MIDI file brings its
 * notes as instrument tracks. A zip of such files works too.
 */
export async function importStems(picked: File[]) {
  const files: { name: string; blob: Blob }[] = []
  for (const f of picked) {
    if (/\.zip$/i.test(f.name)) {
      const { unzipSync } = await import('fflate')
      try {
        for (const [path, data] of Object.entries(unzipSync(new Uint8Array(await f.arrayBuffer())))) {
          const name = path.split('/').pop() ?? path
          if (!name.startsWith('._') && !path.includes('__MACOSX') && data.length && /\.(wav|wave|mp3|m4a|aac|ogg|flac|aif|aiff|mid|midi)$/i.test(name)) files.push({ name, blob: new Blob([data as Uint8Array<ArrayBuffer>]) })
        }
      } catch {
        ui.toast('That zip could not be opened.')
      }
    } else files.push({ name: f.name, blob: f })
  }
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const before = store.project.tracks.length
  // the MIDI file first: into an empty song it brings the tempo, which the audio then sits on
  for (const f of files) if (/\.midi?$/i.test(f.name)) await importMidiFile(f.blob, f.name)
  let audio = 0
  for (const f of files) {
    if (/\.midi?$/i.test(f.name)) continue
    const n = store.project.tracks.length
    await importAudioFile(f.blob, f.name, undefined, 0)
    if (store.project.tracks.length > n) audio++
  }
  const made = store.project.tracks.length - before
  if (!made) return ui.toast('Nothing in there could be read. Export the tracks as WAV, AIFF, MP3 or M4A files.', 6000)
  host.seek(0)
  ui.set({ dialog: null, view: 'arrange' })
  ui.toast(`${made} track${made === 1 ? '' : 's'} brought in${audio ? ', each starting at bar 1' : ''}. Set the tempo to the song's so the bars line up.`, 7000)
}
