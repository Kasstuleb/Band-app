import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { midiSupported } from '../audio/midi'
import { newPlugin } from '../core/factory'
import { dropLanes, findPlugin, fxList } from '../core/ops'
import { VibratoButton } from './Vibrato'
import { nearestNote } from '../core/pitch'
import type { ID, PluginState, Track } from '../core/types'
import { formatParam, type ParamDef, type PluginDef } from '../engine/plugin'
import { AMP_BASS, AMP_CABS, AMP_MODELS, AMP_NOTES } from '../engine/effects/drive'
import { effects, getPlugin } from '../engine/registry'
import { local } from '../state/claude'
import { pickFile } from '../state/files'
import { deleteItem, exportItem, importItems, saveItem, useLibrary, type LibItem } from '../state/library'
import { store, useProject } from '../state/store'
import { askConfirm, askText, ui, useUI } from '../state/ui'
import { audioRefs } from '../core/pack'
import { builtinAudio } from '../core/drumkit'
import { shareSound, applyPreset, AUDIO_TYPES, auditionKind, bringItems, importAudioFile, importDrumKit, keepItem, importSoundPack, playExample, setExample, setParam, setTrackChain } from './actions'
import { CHAIN_PRESETS, tuneToSong } from '../core/chains'
import { Choice, Icon, IconBtn, Knob, Seg, useFrame } from './controls'
import { SamplerEditor } from './SamplerEditor'
import { showLane } from './Automation'
import { toggleAutoWrite } from './autowrite'
import { PACK_TYPES } from './PackHint'
import { openMenu } from './ContextMenu'

// ---------------------------------------------------------------- parameters

function ParamGrid({ trackId, plugin, def, color, roomy = false }: { trackId: ID; plugin: PluginState; def: PluginDef; color: string; roomy?: boolean }) {
  const learn = useUI((s) => s.learn)
  const adv = plugin.adv
  const groups = useMemo(() => {
    if (!adv) {
      const macros = def.params.filter((p) => p.macro)
      return [{ name: '', params: macros.length ? macros : def.params.slice(0, 8) }]
    }
    const out: { name: string; params: ParamDef[] }[] = []
    for (const p of def.params) {
      const g = p.group ?? ''
      let grp = out.find((x) => x.name === g)
      if (!grp) out.push((grp = { name: g, params: [] }))
      grp.params.push(p)
    }
    return out
  }, [def, adv])
  const ctl = (p: ParamDef, big = false) => {
    const v = plugin.params[p.id] ?? p.def
    const label = adv ? p.name : (p.macro ?? p.name)
    const target = `${trackId}|${plugin.id}|${p.id}`
    if (p.opts) return <Choice key={p.id} def={p} value={v} label={label} onChange={(x) => setParam(trackId, plugin.id, p.id, x)} />
    return (
      <Knob
        key={p.id}
        def={p}
        value={v}
        label={label}
        size={roomy ? (adv ? 58 : big ? 88 : 84) : adv ? 44 : big ? 68 : 60}
        color={color}
        learning={learn === target}
        onChange={(x) => setParam(trackId, plugin.id, p.id, x)}
        onEnd={() => store.commit()}
        onMenu={(at) => {
          const linked = Object.entries(store.project.midiMap).find(([, t]) => t === target)?.[0]
          openMenu(
            at,
            [
              {
                label: `Reset to ${formatParam(p, p.def)}`,
                onClick: () => {
                  setParam(trackId, plugin.id, p.id, p.def)
                  store.commit()
                },
              },
              ...(trackId !== 'master'
                ? [
                    {
                      label: 'Automate this',
                      icon: 'auto',
                      onClick: () => {
                        ui.set({ view: 'arrange' })
                        showLane(trackId, `${plugin.id}:${p.id}`)
                      },
                    },
                    { label: 'Record moves while the song plays', checked: ui.state.autoWrite, onClick: () => toggleAutoWrite() },
                  ]
                : []),
              learn === target
                ? { label: 'Stop waiting for a controller', icon: 'link', sep: true, onClick: () => ui.set({ learn: null }) }
                : {
                    label: 'Link a MIDI controller…',
                    icon: 'link',
                    sep: true,
                    disabled: !midiSupported(),
                    onClick: () => {
                      ui.set({ learn: target })
                      ui.toast('Now move a knob or slider on your MIDI controller', 5000)
                    },
                  },
              ...(linked ? [{ label: `Remove the link to controller ${linked.replace('cc', '')}`, onClick: () => store.update((d) => void delete d.midiMap[linked]) }] : []),
            ],
            label,
          )
        }}
      />
    )
  }
  if (def.id === 'amp' && !adv) {
    // the amp is chosen by what it is like, not from a list of names; its knobs are laid out as on the front of an amp
    const model = Math.round(plugin.params.model ?? 0)
    const cab = Math.round(plugin.params.cab ?? 0)
    const knob = (id: string) => {
      const p = def.params.find((x) => x.id === id)
      return p ? ctl(p, true) : null
    }
    const pick = (id: string, v: number) => {
      setParam(trackId, plugin.id, id, v)
      store.commit()
    }
    return (
      <div className="amp-face">
        <div className="amp-models" role="radiogroup" aria-label="Amp">
          {AMP_MODELS.map((m, k) => (
            <button type="button" key={m} role="radio" aria-checked={k === model} className={`amp-model ${k === model ? 'on' : ''}`} ref={k === model ? (el) => el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) : undefined} onClick={() => pick('model', k)}>
              <strong>{m}</strong>
              <span>{AMP_NOTES[k]}</span>
              {AMP_BASS[k] ? <em>Bass</em> : null}
            </button>
          ))}
        </div>
        <div className="amp-knobs">
          {knob('gain')}
          {knob('bass')}
          {knob('mid')}
          {knob('treble')}
          {knob('presence')}
          {knob('master')}
        </div>
        <div className="amp-cabs" role="radiogroup" aria-label="Speaker cabinet">
          <span className="amp-cabs-name">Speaker</span>
          {AMP_CABS.map((c, k) => (
            <button type="button" key={c} role="radio" aria-checked={k === cab} className={`chip ${k === cab ? 'on' : ''}`} onClick={() => pick('cab', k)}>
              {c}
            </button>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className={`params ${adv ? 'adv' : 'simple'} ${roomy ? 'roomy' : ''}`}>
      {groups.map((g) => (
        <fieldset key={g.name} className="param-group">
          {g.name ? <legend>{g.name}</legend> : null}
          <div className="param-row">{g.params.map((p) => ctl(p))}</div>
        </fieldset>
      ))}
    </div>
  )
}

function ModeToggle({ trackId, plugin }: { trackId: ID; plugin: PluginState }) {
  return (
    <Seg
      label="Controls"
      value={plugin.adv ? 'adv' : 'simple'}
      onChange={(v) =>
        store.update(
          (p) => {
            const pl = findPlugin(p, trackId, plugin.id)
            if (pl) pl.adv = v === 'adv'
          },
          { undo: false },
        )
      }
      options={[
        { v: 'simple', label: 'Simple', title: 'A few big knobs' },
        { v: 'adv', label: 'Advanced', title: 'Every control' },
      ]}
    />
  )
}

async function savePreset(plugin: PluginState, def: PluginDef) {
  const name = await askText(def.id === 'drums' ? 'Name this drum kit' : 'Name this preset', plugin.preset && !def.presets.some((p) => p.name === plugin.preset) ? plugin.preset : '')
  if (!name) return
  await keepItem({ kind: 'preset', name, plugin: def.id, params: { ...plugin.params }, data: plugin.data })
}

// ---------------------------------------------------------------- preset browser

const MINE = 'Your sounds'

/** The sounds of an instrument, sorted into kinds, and what picking one does: the same for the list and for the big browser. */
function usePresets(trackId: ID, plugin: PluginState, def: PluginDef) {
  const lib = useLibrary()
  const [cat, setCat] = useState('All')
  const mine = lib.filter((i) => i.kind === 'preset' && i.plugin === def.id)
  // the instruments a sound pack becomes: their own sounds have a place here before there are any, saying how to get them
  const ownSounds = def.id === 'drums' || def.id === 'sampler'
  const cats = useMemo(() => ['All', ...(mine.length || ownSounds ? [MINE] : []), ...new Set(def.presets.map((p) => p.cat ?? 'Other'))], [def, mine.length, ownSounds])
  const now = cats.includes(cat) ? cat : 'All'
  const shown = now === MINE ? [] : def.presets.filter((p) => now === 'All' || (p.cat ?? 'Other') === now)
  const pick = (p: { name: string; params: Record<string, number>; data?: unknown; cat?: string }) => {
    applyPreset(trackId, plugin.id, p)
    playExample(trackId, auditionKind(def.id, p.cat))
  }
  return { cat: now, setCat, cats, mine, ownSounds, shown, pick }
}

/** The name of the sound a track plays, as a button that opens the big browser of sounds. */
export function SoundName({ track }: { track: Track }) {
  const open = useUI((u) => u.browser)
  if (!track.inst) return null
  return (
    <button type="button" className={`btn small sound-name ${open ? 'on' : ''}`} aria-pressed={open} title="All the sounds of this instrument, side by side. The keys stay live while it is open, to try each one." onClick={() => ui.set({ browser: !open, view: 'arrange' })}>
      <Icon n="grid" size={15} />
      <span className="ellipsis">{track.inst.preset || 'Sounds'}</span>
    </button>
  )
}

/**
 * Every sound of the selected track's instrument, as large tiles over the tracks. The panel underneath stays as it is,
 * so with the keys open a sound can be tried the moment it is picked.
 */
export function SoundBrowser() {
  const selTrack = useUI((u) => u.selTrack)
  const track = useProject((p) => p.tracks.find((t) => t.id === selTrack))
  const plugin = track?.inst
  const def = plugin ? getPlugin(plugin.type) : null
  useEffect(() => {
    // a dialog on top of it is what Escape closes first
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !ui.state.dialog && ui.set({ browser: false })
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  // a track with no instrument has no sounds to show
  useEffect(() => {
    if (!track || !plugin || !def) ui.set({ browser: false })
  }, [track, plugin, def])
  if (!track || !plugin || !def) return null
  return <BrowserBody key={track.id + def.id} track={track} plugin={plugin} def={def} />
}

function BrowserBody({ track, plugin, def }: { track: Track; plugin: PluginState; def: PluginDef }) {
  const { cat, setCat, cats, mine, shown, pick } = usePresets(track.id, plugin, def)
  const example = useUI((u) => u.example)
  const panel = useUI((u) => u.panel)
  // under "All" the sounds stand in their kinds, each under its heading, so a long list still reads at a glance
  const groups = useMemo(() => {
    const out: { name: string; items: typeof shown }[] = []
    for (const p of shown) {
      const g = cat === 'All' ? (p.cat ?? 'Other') : ''
      let grp = out.find((x) => x.name === g)
      if (!grp) out.push((grp = { name: g, items: [] }))
      grp.items.push(p)
    }
    return out
  }, [shown, cat])
  const own = cat === 'All' || cat === MINE ? mine : []
  return (
    <section className="sound-browser" style={{ '--c': track.color } as CSSProperties} aria-label={`Sounds of ${def.name}`}>
      <header className="sb-head">
        <strong className="sb-title">
          {track.name}
          {def.name !== track.name ? <span className="hint">{def.name}</span> : null}
        </strong>
        <div className="chips sb-cats" role="group" aria-label="Kind of sound">
          {cats.map((c) => (
            <button type="button" key={c} className={`chip ${c === cat ? 'on' : ''}`} aria-pressed={c === cat} onClick={() => setCat(c)}>
              {c}
            </button>
          ))}
        </div>
        <span className="grow" />
        <label className="example-tick" title="A track that already has music stays quiet: press Play to hear the sound in the song.">
          <input type="checkbox" checked={example} onChange={(e) => setExample(e.target.checked)} />
          <span>Play an example</span>
        </label>
        {panel !== 'keys' ? (
          <button type="button" className="btn small" title="Open the keys underneath, to try each sound yourself" onClick={() => ui.set({ panel: 'keys' })}>
            Keys
          </button>
        ) : null}
        {track.kind === 'inst' ? (
          <button type="button" className="btn small" title="Give this track another instrument and keep its music" onClick={() => ui.set({ dialog: 'instrument' })}>
            Change instrument
          </button>
        ) : null}
        <button type="button" className="btn small primary" onClick={() => ui.set({ browser: false })}>
          Done
        </button>
      </header>
      <div className="sb-scroll">
        {own.length ? (
          <>
            <h3 className="sb-kind">{MINE}</h3>
            <div className="sb-grid">
              {own.map((it) => (
                <button type="button" key={it.id} className={`sb-tile ${plugin.preset === it.name ? 'on' : ''}`} aria-pressed={plugin.preset === it.name} onClick={() => pick({ name: it.name, params: it.params ?? {}, data: it.data })}>
                  {it.name}
                </button>
              ))}
            </div>
          </>
        ) : cat === MINE ? (
          <p className="hint sb-none">Nothing here yet. “Save as…” in the Sound tab keeps the sound you have made; “Import sound pack” in the File menu brings in your own.</p>
        ) : null}
        {groups.map((g) => (
          <div key={g.name}>
            {g.name ? <h3 className="sb-kind">{g.name}</h3> : null}
            <div className="sb-grid">
              {g.items.map((p) => (
                <button type="button" key={p.name} className={`sb-tile ${plugin.preset === p.name ? 'on' : ''}`} aria-pressed={plugin.preset === p.name} onClick={() => pick(p)}>
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function PresetList({ trackId, plugin, def }: { trackId: ID; plugin: PluginState; def: PluginDef }) {
  const { cat, setCat, cats, mine, ownSounds, shown, pick } = usePresets(trackId, plugin, def)
  const example = useUI((u) => u.example)
  return (
    <div className="presets">
      <label className="example-tick" title="A track that already has music stays quiet: press Play to hear the sound in the song.">
        <input type="checkbox" checked={example} onChange={(e) => setExample(e.target.checked)} />
        <span>Play an example when I pick a sound</span>
      </label>
      <div className="chips" role="group" aria-label="Preset category">
        {cats.map((c) => (
          <button type="button" key={c} className={`chip ${c === cat ? 'on' : ''}`} aria-pressed={c === cat} onClick={() => setCat(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="preset-list">
        {cat === MINE && ownSounds ? (
          <div className="own-sounds">
            <p className="hint">{mine.length ? 'Your saved kits and the sounds you brought in. They are here in every song on this device.' : 'Nothing here yet. Pick a zip of sounds, and every folder in it becomes an instrument.'}</p>
            <button
              type="button"
              className="btn small primary"
              onClick={async () => {
                const files = await pickFile(PACK_TYPES, true)
                if (files.length) await importSoundPack(files)
              }}
            >
              {mine.length ? 'Bring in more sounds…' : 'Bring in your sounds…'}
            </button>
          </div>
        ) : null}
        {(cat === 'All' || cat === MINE ? mine : []).map((it) => (
          <div key={it.id} className={`preset-item mine ${plugin.preset === it.name ? 'on' : ''}`}>
            <button type="button" className="preset-name" onClick={() => pick({ name: it.name, params: it.params ?? {}, data: it.data })}>
              {it.name}
            </button>
            <IconBtn icon="export" label={`Export ${it.name} as a file`} onClick={() => (audioRefs(it.data).some((id) => !builtinAudio(id)) ? void shareSound(it) : void exportItem(it))} />
            <IconBtn icon="trash" label={`Delete ${it.name}`} onClick={async () => (await askConfirm(`Delete “${it.name}”?`)) && deleteItem(it.id)} />
          </div>
        ))}
        {shown.map((p) => (
          <button type="button" key={p.name} className={`preset-item ${plugin.preset === p.name ? 'on' : ''}`} aria-pressed={plugin.preset === p.name} onClick={() => pick(p)}>
            <span className="preset-name">{p.name}</span>
            {cat === 'All' && p.cat ? <span className="preset-cat">{p.cat}</span> : null}
          </button>
        ))}
      </div>
      <div className="preset-actions">
        <button type="button" className="btn small" onClick={() => savePreset(plugin, def)}>
          Save as…
        </button>
        {def.id === 'drums' ? (
          <button
            type="button"
            className="btn small"
            title="Make a kit from your own sound files, or a zip of them. Files are matched to drums by name: kick, snare, hat, tom, crash…"
            onClick={async () => {
              const files = await pickFile(AUDIO_TYPES + ',.zip,application/zip', true)
              if (files.length) await importDrumKit(trackId, files)
            }}
          >
            Kit from files…
          </button>
        ) : null}
        <button
          type="button"
          className="btn small"
          onClick={() => void bringItems()}
        >
          Import…
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- sound tab

export function SoundPanel({ track }: { track: Track }) {
  const phone = useUI((u) => u.phone)
  const plugin = track.inst
  const def = plugin ? getPlugin(plugin.type) : null
  if (track.kind === 'audio') return <AudioInput track={track} />
  if (!plugin || !def) return <div className="empty">This track has no instrument.</div>
  return (
    <div className={`sound ${plugin.adv || def.id === 'sampler' ? '' : 'roomy'}`} style={{ '--c': track.color } as CSSProperties}>
      <PresetList trackId={track.id} plugin={plugin} def={def} />
      <div className="sound-main">
        <div className="toolbar">
          <strong className="plugin-name">{def.name}</strong>
          {phone ? <span className="hint ellipsis">{plugin.preset}</span> : <SoundName track={track} />}
          <span className="grow" />
          {track.kind === 'inst' ? (
            <button type="button" className="btn small" title="Give this track another instrument and keep its music" onClick={() => ui.set({ dialog: 'instrument' })}>
              Change instrument
            </button>
          ) : null}
          <ModeToggle trackId={track.id} plugin={plugin} />
        </div>
        <div className="sound-scroll">
          {def.id === 'sampler' ? <SamplerEditor track={track} plugin={plugin} /> : null}
          {def.id === 'drums' ? <DrumEffects track={track} /> : null}
          <ParamGrid trackId={track.id} plugin={plugin} def={def} color={track.color} />
        </div>
      </div>
    </div>
  )
}

const chainPrint = (fx: PluginState[]) => fx.map((f) => `${f.type}:${f.preset}`).join('|')
const DRUM_CHAINS = CHAIN_PRESETS.filter((c) => c.name.startsWith('Drums:')).map((c) => ({ name: c.name, desc: c.desc, print: chainPrint(c.build()) }))

/** One tap puts a whole chain of effects on the drums, and plays them through it. */
function DrumEffects({ track }: { track: Track }) {
  const now = chainPrint(track.fx)
  const own = track.fx.length > 0 && !DRUM_CHAINS.some((c) => c.print === now)
  const choose = async (name: string | null) => {
    if (own && !(await askConfirm('Replace the effects you have on this track?'))) return
    if (name) setTrackChain(track.id, name)
    else
      store.update((p) => {
        const t = p.tracks.find((x) => x.id === track.id)
        if (!t) return
        t.fx = []
        dropLanes(t)
      })
    playExample(track.id, 'drums')
  }
  return (
    <fieldset className="param-group drum-fx">
      <legend>Effects for these drums</legend>
      <div className="drum-fx-row" role="radiogroup" aria-label="Effects for these drums">
        <button type="button" role="radio" aria-checked={!track.fx.length} className={`chip ${track.fx.length ? '' : 'on'}`} onClick={() => void choose(null)}>
          None
        </button>
        {DRUM_CHAINS.map((c) => (
          <button type="button" key={c.name} role="radio" aria-checked={c.print === now} title={c.desc} className={`chip ${c.print === now ? 'on' : ''}`} onClick={() => void choose(c.name)}>
            {c.name.slice(7, 8).toUpperCase() + c.name.slice(8)}
          </button>
        ))}
        {own ? (
          <button type="button" className="chip on" title="Open the Effects tab" onClick={() => ui.set({ panel: 'fx' })}>
            Your own
          </button>
        ) : null}
      </div>
    </fieldset>
  )
}

/** A tuner for whatever is plugged in: play one string, and it names the note and shows how far off it is. */
function Tuner() {
  const [on, setOn] = useState(false)
  const [note, setNote] = useState<{ name: string; octave: number; cents: number } | null>(null)
  const last = useRef(0)
  const held = useRef(0)
  useFrame((t) => {
    if (!on || t - last.current < 90) return
    last.current = t
    const hz = host.inputPitch()
    if (hz > 0) {
      held.current = t
      setNote(nearestNote(hz))
    } else if (t - held.current > 1200) setNote(null)
  })
  const cents = note?.cents ?? 0
  const good = !!note && Math.abs(cents) <= 4
  return (
    <div className="form-row tuner">
      <button type="button" className={`btn ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setOn(!on)}>
        Tuner
      </button>
      {on ? (
        <>
          <span className={`tuner-note ${good ? 'good' : ''}`} aria-live="polite">
            {note ? note.name : '–'}
            {note ? <sub>{note.octave}</sub> : null}
          </span>
          <span className="tuner-scale" role="img" aria-label={note ? (good ? `${note.name}, in tune` : `${note.name}, ${Math.abs(cents)} cents ${cents < 0 ? 'flat' : 'sharp'}`) : 'Waiting for a note'}>
            <span className="tuner-mid" />
            {note ? <span className={`tuner-needle ${good ? 'good' : ''}`} style={{ left: `${50 + Math.max(-50, Math.min(50, cents))}%` }} /> : null}
          </span>
          <span className="hint">{note ? (good ? 'In tune.' : cents < 0 ? 'Too low: tighten the string.' : 'Too high: loosen the string.') : 'Play one open string.'}</span>
        </>
      ) : null}
    </div>
  )
}

function AudioInput({ track }: { track: Track }) {
  const inputOn = useUI((s) => s.inputOn)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [lat, setLat] = useState(host.latencyMs)
  const bar = useRef<HTMLSpanElement>(null)
  /** only the first input gives any sound */
  const [one, setOne] = useState(false)
  const set = (fn: (t: Track) => void) =>
    store.update(
      (p) => {
        const t = p.tracks.find((x) => x.id === track.id)
        if (t) fn(t)
      },
      { undo: false },
    )
  const refresh = async () => {
    try {
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'))
    } catch {
      setDevices([])
    }
  }
  // the list of inputs is there whenever the panel is, and follows what is plugged in and pulled out
  useEffect(() => {
    if (!inputOn) return
    void refresh()
    const md = navigator.mediaDevices
    md?.addEventListener?.('devicechange', refresh)
    return () => md?.removeEventListener?.('devicechange', refresh)
  }, [inputOn])
  // a level light: is anything arriving from the input at all
  useFrame(() => {
    const el = bar.current
    if (!el) return
    const lvl = host.inputLevel()
    if (host.oneInput() !== one) setOne(!one)
    const db = lvl > 0.00001 ? 20 * Math.log10(lvl) : -100
    el.style.width = `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`
    el.style.background = lvl > 0.97 ? 'var(--rec)' : '#7ddc6e'
  })
  const using = host.inputName()
  const current = devices.find((d) => d.label && d.label === using)?.deviceId ?? local.get('band.input') ?? ''
  const amped = track.fx.some((f) => f.type === 'amp')
  return (
    <div className="audio-in">
      <h3>Playing and recording on “{track.name}”</h3>
      <p className="hint">
        A microphone works as it is. A guitar or bass needs an audio interface (the small box between the instrument and the computer or iPad): plug it in, turn the input on, and pick it under Device. Then “Hear yourself” plays it through this track’s amp and effects.
      </p>
      <div className="form-row">
        <button
          type="button"
          className={`btn ${inputOn ? 'on' : 'primary'}`}
          onClick={async () => {
            if (await host.enableInput()) await refresh()
          }}
        >
          <Icon n="mic" /> {inputOn ? 'Input is on' : 'Turn on microphone / interface'}
        </button>
        {inputOn ? (
          <label className="field">
            <span>Device</span>
            <select aria-label="Input device" value={current} onChange={(e) => void host.enableInput(e.target.value).then(refresh)}>
              {devices.length === 0 ? <option value="">{using || 'The system’s input'}</option> : null}
              {devices.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Input ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="field">
          <span>Record from</span>
          <select value={track.input} onChange={(e) => set((t) => void (t.input = Number(e.target.value)))}>
            <option value={0}>Inputs 1 + 2 (mono)</option>
            <option value={1}>Input 1</option>
            <option value={2}>Input 2</option>
            <option value={3}>Inputs 1 and 2 (stereo)</option>
          </select>
        </label>
      </div>
      {inputOn && one && track.input >= 2 ? (
        <p className="hint" role="status">
          Nothing arrives at input 2. Either nothing is plugged in there, or this browser passes on only the first input of the interface, as Safari does on an iPad, iPhone and Mac. Plug into input 1{track.input === 2 ? ' and pick it here' : ''}.
        </p>
      ) : null}
      {inputOn ? <Tuner /> : null}
      {inputOn ? (
        <div className="form-row in-level" role="img" aria-label="Input level">
          <span className="in-level-name">Level</span>
          <span className="in-level-track">
            <span className="in-level-bar" ref={bar} />
          </span>
          <span className="hint">Sing or play your loudest part: the bar should go well past the middle without turning red. If it stays still, the wrong device or input number is picked.</span>
        </div>
      ) : null}
      <div className="form-row">
        <button type="button" className={`btn ${track.arm ? 'on' : ''}`} aria-pressed={track.arm} onClick={() => set((t) => void (t.arm = !t.arm))}>
          <span className="dot" /> Record-enable
        </button>
        <button
          type="button"
          className={`btn ${track.monitor ? 'on' : ''}`}
          aria-pressed={track.monitor}
          title="Hear the input through this track's amp and effects while you play. Use headphones: with a microphone and loudspeakers it howls."
          onClick={async () => {
            if (!track.monitor && !(await host.enableInput())) return
            set((t) => void (t.monitor = !t.monitor))
          }}
        >
          Hear yourself
        </button>
        <label className="field">
          <span>Amp and effects</span>
          <select aria-label="Amp and effects for this track" value="" onChange={(e) => e.target.value && setTrackChain(track.id, e.target.value)}>
            <option value="">{amped ? 'Change the amp…' : 'Choose an amp or a chain…'}</option>
            {['Guitar', 'Bass', 'Vocal'].map((g) => (
              <optgroup key={g} label={g}>
                {CHAIN_PRESETS.filter((c) => c.name.startsWith(g + ':')).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name.slice(g.length + 2)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      <div className="form-row">
        <button
          type="button"
          className="btn"
          onClick={async () => {
            for (const f of await pickFile('audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.aif,.aiff', true)) await importAudioFile(f, f.name, track.id)
          }}
        >
          <Icon n="import" /> Add an audio file at the playhead…
        </button>
        <label className="field">
          <span>Latency trim</span>
          <input
            type="number"
            value={lat}
            min={-100}
            max={300}
            step={1}
            onChange={(e) => {
              const v = Number(e.target.value) || 0
              setLat(v)
              host.setLatencyMs(v)
            }}
          />
          <span>ms</span>
        </label>
      </div>
      <p className="hint">
        To record: press the red dot on the track, then Record. Recordings are shifted earlier by the output delay the browser reports ({Math.round((host.latency() - host.latencyMs / 1000) * 1000)} ms right now) plus the trim above. If takes sound late against the click, raise the trim; if early, lower it.
      </p>
    </div>
  )
}

export function FxChain({ trackId, color, name }: { trackId: ID; color: string; name: string }) {
  const list = useProject((p) => fxList(p, trackId))
  const lib = useLibrary()
  const chains = lib.filter((i) => i.kind === 'chain')
  // open or shut by hand; until then the amp is open (it is what a guitar chain is about) and the rest are shut
  // one effect is open at a time, so its controls get the whole width; null = all shut, undefined = not chosen yet
  const [openId, setOpenId] = useState<string | undefined>(undefined)
  const setOpen = (id: string | null) => id && setOpenId(id)
  const want = useUI((u) => u.fxOpen)
  useEffect(() => {
    if (!want) return
    setOpenId(want)
    ui.set({ fxOpen: null })
    window.setTimeout(() => document.getElementById('fx-' + want)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30)
  }, [want])
  const dragId = useRef<string | null>(null)
  const [over, setOver] = useState<number>(-1)
  const all = effects()
  if (!list) return null
  const edit = (fn: (fx: PluginState[]) => void) =>
    store.update((p) => {
      const l = fxList(p, trackId)
      if (l) fn(l)
      const t = p.tracks.find((x) => x.id === trackId)
      if (t) dropLanes(t)
    })
  const add = (type: string) => {
    const [pl] = tuneToSong([newPlugin(type)], store.project.key)
    edit((fx) => void fx.push(pl))
    setOpen(pl.id)
  }
  const loadChain = (chain: PluginState[]) => {
    const fresh = chain.map((c) => ({ ...JSON.parse(JSON.stringify(c)), id: newPlugin(c.type).id }) as PluginState)
    edit((fx) => {
      fx.length = 0
      fx.push(...fresh)
    })
    setOpenId(undefined)
  }
  const cats = [...new Set(all.map((e) => e.cat))]
  // until one is picked the amp is open (it is what a guitar chain is about), or else the first effect
  const shown = openId !== undefined && list.some((f) => f.id === openId) ? openId : (list.find((f) => f.type === 'amp') ?? list[0])?.id
  const moveTo = (id: string, i: number) =>
    edit((fx) => {
      const from = fx.findIndex((f) => f.id === id)
      if (from < 0 || from === i) return
      const [m] = fx.splice(from, 1)
      fx.splice(i, 0, m)
    })
  return (
    <div className="fx" style={{ '--c': color } as CSSProperties}>
      <div className="toolbar">
        <strong className="plugin-name">Effects on {name}</strong>
        <label className="field">
          <span>Add</span>
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) add(e.target.value)
            }}
          >
            <option value="">Choose an effect…</option>
            {cats.map((c) => (
              <optgroup key={c} label={c}>
                {all
                  .filter((e) => e.cat === c)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Chain</span>
          <select
            value=""
            onChange={(e) => {
              const v = e.target.value
              if (!v) return
              const preset = CHAIN_PRESETS.find((c) => c.name === v)
              const mine = chains.find((c) => c.id === v)
              if (preset) loadChain(tuneToSong(preset.build(), store.project.key))
              else if (mine?.chain) loadChain(mine.chain)
            }}
          >
            <option value="">Load a ready-made chain…</option>
            <optgroup label="One-click chains">
              {CHAIN_PRESETS.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </optgroup>
            {chains.length ? (
              <optgroup label="Yours">
                {chains.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
        <span className="grow" />
        <button
          type="button"
          className="btn small"
          disabled={!list.length}
          onClick={async () => {
            const n = await askText('Name this effect chain')
            if (n) await keepItem({ kind: 'chain', name: n, chain: JSON.parse(JSON.stringify(list)) as PluginState[] })
          }}
        >
          Save chain…
        </button>
        <ChainFiles chains={chains} />
      </div>
      <nav className="fx-path" aria-label="The path the sound takes, left to right">
        <span className="fx-end">{trackId === 'master' ? 'All tracks' : name}</span>
        {list.map((pl, i) => {
          const def = getPlugin(pl.type)
          if (!def) return null
          return (
            <span className="fx-step" key={pl.id}>
              <button type="button" className="fx-plus" aria-label={`Add an effect before ${def.name}`} title="Add an effect here" onClick={() => ui.set({ dialog: 'fxpick', fxAt: { track: trackId, at: i } })}>
                +
              </button>
              <button
                type="button"
                className={`fx-chip ${pl.bypass ? 'off' : ''} ${pl.id === shown ? 'open' : ''} ${over === i ? 'over' : ''}`}
                title={`${def.name}: ${pl.bypass ? 'switched off' : pl.preset || 'on'}. Tap to see its controls, drag to change the order.`}
                aria-pressed={pl.id === shown}
                onClick={() => ui.set({ fxOpen: pl.id })}
                draggable
                onDragStart={() => (dragId.current = pl.id)}
                onDragEnd={() => ((dragId.current = null), setOver(-1))}
                onDragOver={(e) => {
                  if (dragId.current) {
                    e.preventDefault()
                    setOver(i)
                  }
                }}
                onDragLeave={() => setOver(-1)}
                onDrop={() => {
                  const id = dragId.current
                  dragId.current = null
                  setOver(-1)
                  if (id && id !== pl.id) moveTo(id, i)
                }}
              >
                <span className="fx-led" aria-hidden="true" />
                {pl.type === 'amp' ? 'Amp' : def.name}
              </button>
            </span>
          )
        })}
        <button type="button" className="btn small fx-add" onClick={() => ui.set({ dialog: 'fxpick', fxAt: { track: trackId, at: list.length } })}>
          + Add effect
        </button>
        <span className="fx-end">{trackId === 'master' ? 'Speakers' : 'Mixer'}</span>
        {trackId === 'master' ? null : <VibratoButton trackId={trackId} />}
      </nav>
      <div className="fx-list">
        {list.length === 0 ? <div className="empty">No effects yet. Press “Add effect”, or load a ready-made chain.</div> : null}
        {list.map((pl, i) => {
          const def = getPlugin(pl.type)
          if (!def) return null
          if (pl.id !== shown) return null
          return (
            <section key={pl.id} id={'fx-' + pl.id} className={`fx-slot open ${pl.bypass ? 'bypassed' : ''}`}>
              <header className="fx-head">
                <IconBtn
                  icon="power"
                  label={pl.bypass ? `Turn ${def.name} on` : `Bypass ${def.name}`}
                  on={!pl.bypass}
                  onClick={() =>
                    store.update((p) => {
                      const x = findPlugin(p, trackId, pl.id)
                      if (x) x.bypass = !x.bypass
                    })
                  }
                />
                <div className="fx-title">
                  <strong>{def.name}</strong>
                  <span className="hint ellipsis">{pl.preset}</span>
                </div>
                {def.presets.length > 1 ? (
                  <select
                    aria-label={`${def.name} preset`}
                    value={pl.preset}
                    onChange={(e) => {
                      const pr = def.presets.find((x) => x.name === e.target.value)
                      if (pr) applyPreset(trackId, pl.id, pr)
                    }}
                  >
                    {def.presets.some((x) => x.name === pl.preset) ? null : <option value={pl.preset}>{pl.preset || 'Custom'}</option>}
                    {def.presets.map((x) => (
                      <option key={x.name} value={x.name}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                <ModeToggle trackId={trackId} plugin={pl} />
                <IconBtn icon="left" label="Move earlier in the path" disabled={i === 0} onClick={() => edit((fx) => void fx.splice(i - 1, 0, fx.splice(i, 1)[0]))} />
                <IconBtn icon="right" label="Move later in the path" disabled={i === list.length - 1} onClick={() => edit((fx) => void fx.splice(i + 1, 0, fx.splice(i, 1)[0]))} />
                <IconBtn icon="trash" label={`Remove ${def.name}`} onClick={() => edit((fx) => void fx.splice(i, 1))} />
              </header>
              <p className="fx-desc">{def.desc}</p>
              <ParamGrid trackId={trackId} plugin={pl} def={def} color={color} roomy />
            </section>
          )
        })}
      </div>
    </div>
  )
}

function ChainFiles({ chains }: { chains: LibItem[] }) {
  return (
    <>
      <button
        type="button"
        className="btn small"
        onClick={() => void bringItems()}
      >
        Import…
      </button>
      {chains.length ? (
        <select
          aria-label="Export or delete a saved chain"
          value=""
          onChange={async (e) => {
            const [act, id] = e.target.value.split(':')
            const it = chains.find((c) => c.id === id)
            if (!it) return
            if (act === 'x') exportItem(it)
            else if (await askConfirm(`Delete “${it.name}”?`)) await deleteItem(it.id)
          }}
        >
          <option value="">Your chains…</option>
          {chains.map((c) => (
            <optgroup key={c.id} label={c.name}>
              <option value={`x:${c.id}`}>Export as file</option>
              <option value={`d:${c.id}`}>Delete</option>
            </optgroup>
          ))}
        </select>
      ) : null}
    </>
  )
}


/** Groups for the effect picker: what the effect is for, in the words a player would use. */
const PICK_GROUPS: { name: string; hint: string; cats: string[] }[] = [
  { name: 'Made for drums', hint: 'Rolls and fills by themselves, a room that slams shut, and drums that ring in key.', cats: ['Drums'] },
  { name: 'Amps and distortion', hint: 'The sound of a guitar or bass amp, and everything that makes it dirtier.', cats: ['Drive'] },
  { name: 'Pitch and filter', hint: 'Octaves, wah and sweeps.', cats: ['Pitch', 'Filter'] },
  { name: 'Movement', hint: 'Chorus, phaser, tremolo: effects that make the sound move.', cats: ['Modulation'] },
  { name: 'Echo and room', hint: 'Repeats, and the space the sound sits in.', cats: ['Space'] },
  { name: 'Level and tone', hint: 'Even out, tidy up and shape the sound.', cats: ['Dynamics', 'Tone', 'Mixing'] },
]

/** Choose an effect to add, from tiles that say what each one does. It goes where the "+" that opened this was. */
export function FxPicker() {
  const at = useUI((u) => u.fxAt)
  const all = effects()
  if (!at) return null
  const add = (type: string) => {
    const [pl] = tuneToSong([newPlugin(type)], store.project.key)
    store.update((p) => {
      const l = fxList(p, at.track)
      if (l) l.splice(Math.max(0, Math.min(l.length, at.at)), 0, pl)
    })
    ui.set({ dialog: null, fxAt: null, fxOpen: pl.id })
  }
  // the ones made for drums come first on a drum machine, and last on everything else
  const drums = store.track(at.track)?.inst?.type === 'drums'
  const groups = drums ? PICK_GROUPS : [...PICK_GROUPS.slice(1), PICK_GROUPS[0]]
  return (
    <div className="fx-pick">
      {groups.map((g) => {
        const items = all.filter((e) => g.cats.includes(e.cat)).sort((x, y) => Number(y.id === 'amp') - Number(x.id === 'amp'))
        if (!items.length) return null
        return (
          <section key={g.name} aria-label={g.name}>
            <h3>{g.name}</h3>
            <p className="hint">{g.hint}</p>
            <div className="tiles">
              {items.map((e) => (
                <button type="button" key={e.id} className="tile" onClick={() => add(e.id)}>
                  <strong>{e.name}</strong>
                  <span>{e.desc}</span>
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
