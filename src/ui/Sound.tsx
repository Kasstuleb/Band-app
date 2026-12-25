import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { host } from '../audio/host'
import { midiSupported } from '../audio/midi'
import { newPlugin } from '../core/factory'
import { findPlugin, fxList } from '../core/ops'
import type { ID, PluginState, Track } from '../core/types'
import { formatParam, type ParamDef, type PluginDef } from '../engine/plugin'
import { effects, getPlugin } from '../engine/registry'
import { local } from '../state/claude'
import { pickFile } from '../state/files'
import { deleteItem, exportItem, importItems, saveItem, useLibrary, type LibItem } from '../state/library'
import { store, useProject } from '../state/store'
import { askConfirm, askText, ui, useUI } from '../state/ui'
import { applyPreset, auditionKind, importAudioFile, playExample, setExample, setParam, setTrackChain } from './actions'
import { CHAIN_PRESETS } from '../core/chains'
import { Choice, Icon, IconBtn, Knob, Seg, useFrame } from './controls'
import { SamplerEditor } from './SamplerEditor'
import { showLane } from './Automation'
import { toggleAutoWrite } from './autowrite'
import { openMenu } from './ContextMenu'

// ---------------------------------------------------------------- parameters

function ParamGrid({ trackId, plugin, def, color }: { trackId: ID; plugin: PluginState; def: PluginDef; color: string }) {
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
  const ctl = (p: ParamDef) => {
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
        size={adv ? 44 : 60}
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
  return (
    <div className={`params ${adv ? 'adv' : 'simple'}`}>
      {groups.map((g) => (
        <fieldset key={g.name} className="param-group">
          {g.name ? <legend>{g.name}</legend> : null}
          <div className="param-row">{g.params.map(ctl)}</div>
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
  await saveItem({ kind: 'preset', name, plugin: def.id, params: { ...plugin.params }, data: plugin.data })
  ui.toast(`Saved “${name}”`)
}

// ---------------------------------------------------------------- preset browser

function PresetList({ trackId, plugin, def }: { trackId: ID; plugin: PluginState; def: PluginDef }) {
  const lib = useLibrary()
  const [cat, setCat] = useState('All')
  const mine = lib.filter((i) => i.kind === 'preset' && i.plugin === def.id)
  const cats = useMemo(() => ['All', ...new Set(def.presets.map((p) => p.cat ?? 'Other')), ...(mine.length ? ['Yours'] : [])], [def, mine.length])
  const shown = cat === 'Yours' ? [] : def.presets.filter((p) => cat === 'All' || (p.cat ?? 'Other') === cat)
  const pick = (p: { name: string; params: Record<string, number>; data?: unknown; cat?: string }) => {
    applyPreset(trackId, plugin.id, p)
    playExample(trackId, auditionKind(def.id, p.cat))
  }
  const example = useUI((u) => u.example)
  return (
    <div className="presets">
      <label className="example-tick" title="A track that already has music stays quiet: press Play to hear the sound in the song.">
        <input type="checkbox" checked={example} onChange={(e) => setExample(e.target.checked)} />
        <span>Play an example when I pick a sound</span>
      </label>
      <div className="chips" role="group" aria-label="Preset category">
        {cats.map((c) => (
          <button type="button" key={c} className={`chip ${c === cat ? 'on' : ''}`} onClick={() => setCat(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="preset-list">
        {(cat === 'All' || cat === 'Yours' ? mine : []).map((it) => (
          <div key={it.id} className={`preset-item mine ${plugin.preset === it.name ? 'on' : ''}`}>
            <button type="button" className="preset-name" onClick={() => pick({ name: it.name, params: it.params ?? {}, data: it.data })}>
              {it.name}
            </button>
            <IconBtn icon="export" label={`Export ${it.name} as a file`} onClick={() => exportItem(it)} />
            <IconBtn icon="trash" label={`Delete ${it.name}`} onClick={async () => (await askConfirm(`Delete “${it.name}”?`)) && deleteItem(it.id)} />
          </div>
        ))}
        {shown.map((p) => (
          <button type="button" key={p.name} className={`preset-item ${plugin.preset === p.name ? 'on' : ''}`} onClick={() => pick(p)}>
            <span className="preset-name">{p.name}</span>
            {cat === 'All' && p.cat ? <span className="preset-cat">{p.cat}</span> : null}
          </button>
        ))}
      </div>
      <div className="preset-actions">
        <button type="button" className="btn small" onClick={() => savePreset(plugin, def)}>
          Save as…
        </button>
        <button
          type="button"
          className="btn small"
          onClick={async () => {
            const n = await importItems(await pickFile('.json,application/json', true))
            ui.toast(n ? `Imported ${n} item${n > 1 ? 's' : ''}` : 'Nothing to import in that file')
          }}
        >
          Import…
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- sound tab

export function SoundPanel({ track }: { track: Track }) {
  const plugin = track.inst
  const def = plugin ? getPlugin(plugin.type) : null
  if (track.kind === 'audio') return <AudioInput track={track} />
  if (!plugin || !def) return <div className="empty">This track has no instrument.</div>
  return (
    <div className="sound" style={{ '--c': track.color } as CSSProperties}>
      <PresetList trackId={track.id} plugin={plugin} def={def} />
      <div className="sound-main">
        <div className="toolbar">
          <strong className="plugin-name">{def.name}</strong>
          <span className="hint ellipsis">{plugin.preset}</span>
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
          <ParamGrid trackId={track.id} plugin={plugin} def={def} color={track.color} />
        </div>
      </div>
    </div>
  )
}

function AudioInput({ track }: { track: Track }) {
  const inputOn = useUI((s) => s.inputOn)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [lat, setLat] = useState(host.latencyMs)
  const bar = useRef<HTMLSpanElement>(null)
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
      {inputOn ? (
        <div className="form-row in-level" role="img" aria-label="Input level">
          <span className="in-level-name">Level</span>
          <span className="in-level-track">
            <span className="in-level-bar" ref={bar} />
          </span>
          <span className="hint">Play a note: the bar should move. If it stays still, the wrong device or input number is picked.</span>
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
  const [open, setOpen] = useState<string | null>(null)
  const dragId = useRef<string | null>(null)
  const [over, setOver] = useState<number>(-1)
  const all = effects()
  if (!list) return null
  const edit = (fn: (fx: PluginState[]) => void) =>
    store.update((p) => {
      const l = fxList(p, trackId)
      if (l) fn(l)
    })
  const add = (type: string) => {
    const pl = newPlugin(type)
    edit((fx) => void fx.push(pl))
    setOpen(pl.id)
  }
  const loadChain = (chain: PluginState[]) => {
    const fresh = chain.map((c) => ({ ...JSON.parse(JSON.stringify(c)), id: newPlugin(c.type).id }) as PluginState)
    edit((fx) => {
      fx.length = 0
      fx.push(...fresh)
    })
    setOpen(null)
  }
  const cats = [...new Set(all.map((e) => e.cat))]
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
              if (preset) loadChain(preset.build())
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
            if (n) {
              const it = await saveItem({ kind: 'chain', name: n, chain: JSON.parse(JSON.stringify(list)) as PluginState[] })
              ui.toast(`Saved “${it.name}”`)
            }
          }}
        >
          Save chain…
        </button>
        <ChainFiles chains={chains} />
      </div>
      <div className="fx-list">
        {list.length === 0 ? <div className="empty">No effects yet. Add one, or load a ready-made chain.</div> : null}
        {list.map((pl, i) => {
          const def = getPlugin(pl.type)
          if (!def) return null
          const isOpen = open === pl.id || list.length === 1
          return (
            <section
              key={pl.id}
              className={`fx-slot ${pl.bypass ? 'bypassed' : ''} ${over === i ? 'over' : ''}`}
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
                if (!id || id === pl.id) return
                edit((fx) => {
                  const from = fx.findIndex((f) => f.id === id)
                  if (from < 0) return
                  const [m] = fx.splice(from, 1)
                  fx.splice(i, 0, m)
                })
              }}
            >
              <header className="fx-head">
                <span className="fx-grip" draggable onDragStart={() => (dragId.current = pl.id)} onDragEnd={() => ((dragId.current = null), setOver(-1))} title="Drag to reorder" aria-hidden="true">
                  ⋮⋮
                </span>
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
                <button type="button" className="fx-title" onClick={() => setOpen(isOpen ? null : pl.id)} aria-expanded={isOpen}>
                  <strong>{def.name}</strong>
                  <span className="hint ellipsis">{pl.preset}</span>
                </button>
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
                {isOpen ? <ModeToggle trackId={trackId} plugin={pl} /> : null}
                <IconBtn icon="up" label="Move earlier" disabled={i === 0} onClick={() => edit((fx) => void fx.splice(i - 1, 0, fx.splice(i, 1)[0]))} />
                <IconBtn icon="down" label="Move later" disabled={i === list.length - 1} onClick={() => edit((fx) => void fx.splice(i + 1, 0, fx.splice(i, 1)[0]))} />
                <IconBtn icon="trash" label={`Remove ${def.name}`} onClick={() => edit((fx) => void fx.splice(i, 1))} />
              </header>
              {isOpen ? <ParamGrid trackId={trackId} plugin={pl} def={def} color={color} /> : null}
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
        onClick={async () => {
          const n = await importItems(await pickFile('.json,application/json', true))
          ui.toast(n ? `Imported ${n} item${n > 1 ? 's' : ''}` : 'Nothing to import in that file')
        }}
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
