import { exportMidi, midiToTracks, parseMidi } from '../core/midifile'
import { claudeRuntime } from '../state/claude'
import { pickFile, safeName, saveFile } from '../state/files'
import { store } from '../state/store'
import { ui } from '../state/ui'
import type { MenuItem } from './TopBar'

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
    const empty = !store.project.tracks.some((t) => t.clips.length > 0 || t.slots.some(Boolean))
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
  if (ok) ui.toast(claudeRuntime() ? 'MIDI file saved (inside a zip)' : 'MIDI file saved to your downloads')
}

export const EXTRA_MENU: MenuItem[] = [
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
]
