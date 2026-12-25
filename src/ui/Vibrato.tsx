import { newPlugin } from '../core/factory'
import { getPlugin } from '../engine/registry'
import { store, useProject } from '../state/store'
import { applyPreset, setParam } from './actions'

/** The track's Vibrato effect, if it has one. */
export const vibratoOf = (trackId: string) => store.project.tracks.find((t) => t.id === trackId)?.fx.find((f) => f.type === 'vibrato')

/** Turn vibrato on (adding the effect in front of the others the first time) or off. */
export function toggleVibrato(trackId: string) {
  store.update((p) => {
    const t = p.tracks.find((x) => x.id === trackId)
    if (!t) return
    const v = t.fx.find((f) => f.type === 'vibrato')
    if (v) v.bypass = !v.bypass
    else t.fx.unshift(newPlugin('vibrato', t.name.toLowerCase().includes('bass') ? 'Bass, slow and deep' : 'Gentle'))
  })
}

/**
 * One button for vibrato on any track, with its options beside it once it is on: a style, how deep and how fast.
 * It works the same on an instrument played from MIDI and on a recorded bass or voice. A keyboard's modulation
 * wheel moves the depth.
 */
export function VibratoButton({ trackId }: { trackId: string }) {
  const fx = useProject((p) => p.tracks.find((t) => t.id === trackId)?.fx.find((f) => f.type === 'vibrato'))
  const on = !!fx && !fx.bypass
  const def = getPlugin('vibrato')!
  return (
    <span className="vibrato-ctl">
      <button type="button" className={`btn small toggle ${on ? 'on' : ''}`} aria-pressed={on} title="Waver the pitch of this track. A MIDI keyboard's modulation wheel moves the depth." onClick={() => toggleVibrato(trackId)}>
        Vibrato
      </button>
      {on && fx ? (
        <>
          <select
            aria-label="Vibrato style"
            value={def.presets.some((p) => p.name === fx.preset) ? fx.preset : ''}
            onChange={(e) => {
              const pre = def.presets.find((p) => p.name === e.target.value)
              if (pre) applyPreset(trackId, fx.id, pre)
            }}
          >
            <option value="">Your own</option>
            {def.presets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          <label className="field vib-range">
            <span>Depth</span>
            <input type="range" min={0} max={100} step={1} value={fx.params.depth} aria-label="Vibrato depth" onChange={(e) => setParam(trackId, fx.id, 'depth', +e.target.value)} />
          </label>
          <label className="field vib-range">
            <span>Speed</span>
            <input type="range" min={0.5} max={12} step={0.1} value={fx.params.rate} aria-label="Vibrato speed" onChange={(e) => setParam(trackId, fx.id, 'rate', +e.target.value)} />
          </label>
        </>
      ) : null}
    </span>
  )
}
