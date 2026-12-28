import { useRef, useState, type CSSProperties } from 'react'
import { applyDrummer, DRUMMER_DEFAULT, DRUMMER_GROUPS, DRUMMER_STYLES, drummerStyle, type DrummerSettings } from '../core/drummer'
import type { Track } from '../core/types'
import { defaults, P } from '../engine/plugin'
import { getPlugin } from '../engine/registry'
import { store, useProject } from '../state/store'
import { ui } from '../state/ui'
import { Knob } from './controls'

const FILLS = P('fills', 'Fills', 0, 1, 0.5, { unit: '%' })

/**
 * The drummer's controls: a style, a pad for how busy and how loud, and how
 * often to fill. Every change rewrites the track's patterns A to D at once, so
 * with the song or the pattern playing the change is heard as it is made.
 */
export function DrummerPanel({ track, clipKey }: { track: Track; clipKey: string | null }) {
  const bpm = useProject((p) => p.bpm)
  const pad = useRef<HTMLDivElement>(null)
  const on = !!track.drummer
  const s: DrummerSettings = track.drummer ?? DRUMMER_DEFAULT
  const style = drummerStyle(s.style)

  const [group, setGroup] = useState<string>(on ? style.group : 'All')
  const autoKit = s.autoKit !== false
  /** what the box about the kit was set to before there was a drummer to remember it */
  const [kitFirst, setKitFirst] = useState<boolean | null>(null)
  // the kit is the drummer's to change for as long as nobody else chose it: the one a new track comes with, or the one it put on
  const kitIsOurs = !!track.inst && track.inst.preset === (track.drummer?.kit ?? 'Deep Analog Kit')

  const write = (next: Partial<DrummerSettings>, key?: string) => {
    let region: string | null = null
    const hadRegion = track.clips.some((c) => c.kind === 'pattern')
    store.update(
      (p) => {
        const t = p.tracks.find((x) => x.id === track.id)
        if (!t) return
        const now = { ...(t.drummer ?? DRUMMER_DEFAULT), ...next }
        // a new style brings the kit it sounds right on: a brushed ballad on a drum machine is not a brushed ballad
        const def = getPlugin('drums')
        const kit = def?.presets.find((k) => k.name === drummerStyle(now.style).kit)
        const ours = !!t.inst && t.inst.preset === (t.drummer?.kit ?? 'Deep Analog Kit')
        if (kit && def && t.inst && now.autoKit !== false && (next.style !== undefined || next.autoKit === true) && (ours || next.autoKit === true)) {
          now.kit = kit.name
          if (t.inst.preset !== kit.name) {
            t.inst.params = { ...defaults(def), ...kit.params }
            t.inst.preset = kit.name
            if (kit.data !== undefined) t.inst.data = kit.data
            else delete t.inst.data
          }
        }
        // the box about the kit is about the kit: a beat that was changed by hand stays as it is
        if (next.autoKit !== undefined && next.style === undefined) t.drummer = now
        else region = applyDrummer(p, t, now, clipKey)
      },
      { key },
    )
    if (region && !hadRegion) {
      ui.set({ selClip: region })
      ui.toast('The drummer’s part is on the timeline, bars 1 to 8. Press Space to hear it.', 4000)
    }
  }

  const move = (e: React.PointerEvent) => {
    const r = pad.current?.getBoundingClientRect()
    if (!r) return
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const y = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))
    write({ complexity: Math.round(x * 100) / 100, loudness: Math.round(y * 100) / 100 }, 'drummer-pad')
  }

  return (
    <div className="drummer" style={{ '--c': track.color } as CSSProperties}>
      <div className="drummer-pick">
      <div className="chips drummer-groups" role="group" aria-label="Kind of drumming">
        {['All', ...DRUMMER_GROUPS].map((g) => (
          <button type="button" key={g} className={`chip ${g === group ? 'on' : ''}`} aria-pressed={g === group} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <div className="drummer-styles" role="group" aria-label="Drummer style">
        {DRUMMER_STYLES.filter((st) => group === 'All' || st.group === group).map((st) => (
          <button type="button" key={st.id} className={on && st.id === s.style ? 'on' : ''} aria-pressed={on && st.id === s.style} onClick={() => write({ style: st.id, ...(!on && kitFirst !== null ? { autoKit: kitFirst } : {}) })}>
            <strong>{st.name}</strong>
            <span>{st.desc}</span>
          </button>
        ))}
      </div>
      </div>
      <div className="drummer-feel">
        <div className="drummer-pad-wrap">
          <span className="pad-label top">Loud</span>
          <span className="pad-label bottom">Soft</span>
          <span className="pad-label left">Simple</span>
          <span className="pad-label right">Complex</span>
          <div
            className="drummer-pad"
            ref={pad}
            role="slider"
            tabIndex={0}
            aria-label="Drummer feel. Left to right: simple to complex. Bottom to top: soft to loud."
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(s.complexity * 100)}
            aria-valuetext={`${Math.round(s.complexity * 100)}% complex, ${Math.round(s.loudness * 100)}% loud`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              move(e)
            }}
            onPointerMove={(e) => {
              if (e.buttons || e.pointerType === 'touch') move(e)
            }}
            onPointerUp={() => store.commit()}
            onPointerCancel={() => store.commit()}
            onKeyDown={(e) => {
              const d = e.shiftKey ? 0.1 : 0.05
              const k = e.key
              if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'ArrowUp' && k !== 'ArrowDown') return
              e.preventDefault()
              e.stopPropagation()
              const cx = Math.min(1, Math.max(0, s.complexity + (k === 'ArrowRight' ? d : k === 'ArrowLeft' ? -d : 0)))
              const ly = Math.min(1, Math.max(0, s.loudness + (k === 'ArrowUp' ? d : k === 'ArrowDown' ? -d : 0)))
              write({ complexity: Math.round(cx * 100) / 100, loudness: Math.round(ly * 100) / 100 }, 'drummer-pad')
            }}
          >
            <span className="drummer-puck" style={{ left: `${s.complexity * 100}%`, top: `${(1 - s.loudness) * 100}%` }} />
          </div>
        </div>
      </div>
      <div className="drummer-more">
        <Knob def={FILLS} value={s.fills} size={56} onChange={(v) => write({ fills: v }, 'drummer-fills')} onEnd={() => store.commit()} />
        <button type="button" className="btn small" title="The same settings, played a little differently" onClick={() => write({ seed: s.seed + 1 })}>
          Another take{on && s.seed > 1 ? ` · ${s.seed}` : ''}
        </button>
        {on && Math.abs(bpm - style.bpm) > 8 ? (
          <button type="button" className="btn small" title={`${style.name} feels best around ${style.bpm} beats per minute`} onClick={() => store.update((p) => void (p.bpm = style.bpm))}>
            Set tempo to {style.bpm}
          </button>
        ) : null}
        <label className="example-tick drummer-kit" title={`Each style has a kit it sounds right on: ${style.name} is played on the ${style.kit}. A kit you pick yourself in the Sound tab is left alone.`}>
          <input type="checkbox" checked={on || kitFirst === null ? autoKit && kitIsOurs : kitFirst} onChange={(e) => (on ? write({ autoKit: e.target.checked }) : setKitFirst(e.target.checked))} />
          <span>The style picks the kit</span>
        </label>
        <p className="hint">{on ? 'The drummer writes patterns A to D and the order they play in. Open the grid to change any hit by hand.' : 'Pick a style and the drummer writes this track’s beat. Patterns A to D are replaced; undo brings them back.'}</p>
      </div>
    </div>
  )
}
