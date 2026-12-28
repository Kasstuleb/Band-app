import { useState } from 'react'
import { exportAudio } from '../audio/exporter'
import { formatPos, songEnd } from '../core/time'
import { claudeRuntime } from '../state/claude'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { missingText } from './actions'
import { Seg } from './controls'
import { Dialog } from './Dialogs'

function ExportDialog() {
  const loop = useProject((p) => p.loop)
  const [what, setWhat] = useState<'mix' | 'stems'>('mix')
  const [range, setRange] = useState<'song' | 'loop'>('song')
  const [bits, setBits] = useState<16 | 24>(24)
  const [progress, setProgress] = useState(-1)
  const busy = progress >= 0
  const p = store.project
  const end = songEnd(p)
  return (
    <Dialog title="Export audio" onClose={busy ? () => {} : undefined}>
      <div className="form-row">
        <Seg
          label="What to export"
          value={what}
          onChange={setWhat}
          options={[
            { v: 'mix', label: 'The mix', title: 'One stereo file of the whole song' },
            { v: 'stems', label: 'Each track', title: 'One file per track (stems), in a zip' },
          ]}
        />
        <Seg
          label="Range"
          value={range}
          onChange={setRange}
          options={[
            { v: 'song', label: `Whole song (to ${formatPos(end, p)})` },
            { v: 'loop', label: `Loop (${formatPos(loop.start, p)} to ${formatPos(loop.end, p)})` },
          ]}
        />
        <Seg
          label="Quality"
          value={bits}
          onChange={setBits}
          options={[
            { v: 24, label: '24-bit' },
            { v: 16, label: '16-bit' },
          ]}
        />
      </div>
      <p className="hint">
        {what === 'mix'
          ? 'A WAV file of everything you hear, through the master effects and limiter. Reverb and echo tails are kept.'
          : 'A zip with one WAV per track. Each stem goes through its own effects, its sends and the master, so the stems add up to the mix. Muted tracks are left out.'}
      </p>
      {busy ? (
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <div style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      ) : null}
      <div className="form-row end">
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setProgress(0)
            try {
              const { name, missing } = await exportAudio({ what, range, bits, onProgress: setProgress })
              ui.set({ dialog: null })
              if (missing) ui.toast(`Saved ${name}. ${missingText(missing)}`, 7000)
              else if (!claudeRuntime()) ui.toast(`Saved ${name} to your downloads`)
            } catch (err) {
              ui.toast(err instanceof Error ? err.message : 'The export failed', 5000)
            }
            setProgress(-1)
          }}
        >
          {busy ? 'Exporting…' : what === 'mix' ? 'Export WAV' : 'Export stems'}
        </button>
      </div>
    </Dialog>
  )
}

/** Dialogs added after phase 1. */
export function ExtraDialogs() {
  const dialog = useUI((s) => s.dialog)
  return dialog === 'export' ? <ExportDialog /> : null
}
