import { blendPartner, clipFades, clipGain, crossfade, gainText, setClipFade, setClipGain } from '../core/fades'
import { findClip } from '../core/ops'
import { barBeats, clipBeats } from '../core/time'
import { store, useProject } from '../state/store'
import { ui, useUI } from '../state/ui'
import { showLane } from './Automation'
import { Dialog } from './Dialogs'

/** Fader position 0..1 to a region volume: silent at the bottom, 0 dB at three quarters, +6 dB at the top. */
const toGain = (x: number) => (x <= 0 ? 0 : Math.pow(10, ((x - 0.75) * (x < 0.75 ? 48 : 24)) / 20))
const toPos = (g: number) => {
  if (g <= 0.0011) return 0
  const db = 20 * Math.log10(g)
  return Math.max(0, Math.min(1, db < 0 ? 0.75 + db / 48 : 0.75 + db / 24))
}

/** A length in beats as a person would say it. */
function beatsText(b: number, bar: number): string {
  if (b < 0.01) return 'none'
  const bars = b / bar
  if (bars >= 1) return `${Math.round(bars * 100) / 100} ${bars === 1 ? 'bar' : 'bars'}`
  return `${Math.round(b * 100) / 100} ${b === 1 ? 'beat' : 'beats'}`
}

/** Blend the selected region with the one that overlaps it, and say what was done. */
export function crossfadeSelected(): boolean {
  const id = ui.state.selClip
  if (!blendPartner(store.project, id)) {
    ui.toast('To blend two regions, drag one so that it overlaps the other (on another track, or two audio regions on one track). The crossfade covers the overlap.', 5200)
    return false
  }
  let said = ''
  store.update((p) => {
    const x = crossfade(p, id)
    if (x) said = `${x.a.name} now fades out as ${x.b.name} fades in, over ${beatsText(x.overlap, barBeats(p))}.`
  })
  if (said) ui.toast(said, 3600)
  return !!said
}

/** One region's volume, fade in and fade out, with a crossfade when another region overlaps it. */
export function FadesDialog() {
  const sel = useUI((s) => s.selClip)
  // the whole song: what can be blended with what depends on every track
  const song = useProject((p) => p)
  const found = findClip(song, sel)
  const bpm = song.bpm
  const bar = barBeats(song)
  const partner = blendPartner(song, sel)
  if (!found) {
    return (
      <Dialog title="Volume and fades">
        <p className="hint">Select a region on the timeline first.</p>
      </Dialog>
    )
  }
  const { clip, track } = found
  const len = clipBeats(clip, bpm)
  const fades = clipFades(clip, bpm)
  const gain = clipGain(clip)
  const edit = (fn: (c: typeof clip, bpm: number) => void, key: string) =>
    store.update(
      (p) => {
        const f = findClip(p, clip.id)
        if (f) fn(f.clip, p.bpm)
      },
      { key },
    )
  const step = len > 16 ? 0.5 : 0.25
  const other = partner ? (partner.a.id === clip.id ? partner.b : partner.a) : null
  return (
    <Dialog title={`Volume and fades: ${clip.name}`}>
      <div className="fades">
        <label className="fade-row">
          <span className="fade-name">Volume</span>
          <input
            className="range"
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={toPos(gain)}
            aria-label="Region volume"
            aria-valuetext={gainText(gain)}
            onChange={(e) => edit((c) => setClipGain(c, toGain(Number(e.target.value))), 'region-gain')}
            onPointerUp={() => store.commit()}
            onDoubleClick={() => edit((c) => setClipGain(c, 1), 'region-gain')}
          />
          <output>{gainText(gain)}</output>
        </label>
        <label className="fade-row">
          <span className="fade-name">Fade in</span>
          <input className="range" type="range" min={0} max={len} step={step} value={fades.in} aria-label="Fade in" aria-valuetext={beatsText(fades.in, bar)} onChange={(e) => edit((c, t) => setClipFade(c, 'in', Number(e.target.value), t), 'region-fade-in')} onPointerUp={() => store.commit()} />
          <output>{beatsText(fades.in, bar)}</output>
        </label>
        <label className="fade-row">
          <span className="fade-name">Fade out</span>
          <input className="range" type="range" min={0} max={len} step={step} value={fades.out} aria-label="Fade out" aria-valuetext={beatsText(fades.out, bar)} onChange={(e) => edit((c, t) => setClipFade(c, 'out', Number(e.target.value), t), 'region-fade-out')} onPointerUp={() => store.commit()} />
          <output>{beatsText(fades.out, bar)}</output>
        </label>
        <div className="row fade-quick" role="group" aria-label="Quick fades">
          <button type="button" className="btn small" onClick={() => edit((c, t) => setClipFade(c, 'in', Math.min(bar, len / 2), t), '')}>
            Fade in over a bar
          </button>
          <button type="button" className="btn small" onClick={() => edit((c, t) => setClipFade(c, 'out', Math.min(bar, len / 2), t), '')}>
            Fade out over a bar
          </button>
          <button
            type="button"
            className="btn small"
            disabled={fades.in === 0 && fades.out === 0 && Math.abs(gain - 1) < 1e-4}
            onClick={() =>
              edit((c, t) => {
                setClipFade(c, 'in', 0, t)
                setClipFade(c, 'out', 0, t)
                setClipGain(c, 1)
              }, '')
            }
          >
            Reset
          </button>
        </div>
        <div className="fade-blend">
          <h3>Blend with another region</h3>
          {partner && other ? (
            <>
              <p className="hint">
                {other.name} overlaps this region by {beatsText(partner.overlap, bar)}. A crossfade fades {partner.a.name} out while {partner.b.name} fades in, over exactly that stretch, keeping the loudness even.
              </p>
              <button type="button" className="btn primary" onClick={() => void crossfadeSelected()}>
                Crossfade with {other.name}
              </button>
            </>
          ) : (
            <p className="hint">Drag another region so that it overlaps this one (on another track, or two audio regions on the same track), then come back: a Crossfade button appears here.</p>
          )}
        </div>
        <div className="fade-blend">
          <h3>Volume that changes along the song</h3>
          <p className="hint">For rises, dips and rides anywhere on {track.name}, draw the volume as a line under the track: tap to add a point, drag points up and down.</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              showLane(track.id, 'mix:vol')
              ui.set({ dialog: null, view: 'arrange' })
            }}
          >
            Draw volume on {track.name}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
