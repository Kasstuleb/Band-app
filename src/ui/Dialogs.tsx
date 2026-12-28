import { FxPicker } from './Sound'
import { FadesDialog } from './Fades'
import { MoveDialog } from './Move'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { host } from '../audio/host'
import { initMidi, targetName } from '../audio/midi'
import { MidiLine } from './Keys'
import { COLORS, migrate, newPlugin, TEMPLATES } from '../core/factory'
import { jam, meeting, tidyCode } from '../state/jam'
import { uid } from '../core/time'
import type { Project } from '../core/types'
import { instruments } from '../engine/registry'
import { claudeRuntime } from '../state/claude'
import { installApp, openPermissions, revealFolder, useFolder } from '../state/desktop'
import { FOLDER_LABEL } from '../state/folder'
import { pickFile } from '../state/files'
import { deleteItem, exportItem, importItems, useLibrary } from '../state/library'
import { deleteProject, importProject, lastProjectId, listProjects, loadProject, openProject, type ProjectMeta } from '../state/projects'
import { store, useProject } from '../state/store'
import { applyUpdate, checkForUpdate } from '../state/update'
import { answerPrompt, askConfirm, ui, useUI } from '../state/ui'
import { addInstrumentTrack, addPlainTrack, changeTrackInstrument, addAmpTrack, AUDIO_TYPES, bringItems, importSoundPack, setSkin } from './actions'
import { importStems } from './menu'
import { Icon, IconBtn, Seg } from './controls'
import carpetArt from './art/carpet.webp'
import hatArt from './art/hat.webp'
import { PACK_TYPES } from './PackHint'
import { PackShelf } from './PackShelf'
import thumbArt from './art/thumb.webp'

export function Dialog({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose?: () => void; wide?: boolean }) {
  const close = onClose ?? (() => ui.set({ dialog: null }))
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  })
  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <IconBtn icon="close" label="Close" onClick={close} />
        </header>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  )
}

async function start(build: () => Project | Promise<Project | null>) {
  try {
    await host.start()
  } catch (err) {
    console.error(err)
    ui.toast('Audio could not start in this browser')
  }
  void initMidi()
  let p: Project | null = null
  try {
    p = await build()
  } catch (err) {
    console.warn(err)
  }
  if (p) openProject(p)
  else ui.toast('That song could not be read from this device.', 5000)
}

const when = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function TemplateTiles() {
  const lib = useLibrary()
  const mine = lib.filter((i) => i.kind === 'template' && i.project)
  return (
    <div className="tiles">
      {TEMPLATES.map((t, i) => (
        <button type="button" key={t.id} className="tile" style={{ '--c': COLORS[i % COLORS.length] } as CSSProperties} onClick={() => start(() => t.build())}>
          <strong>{t.name}</strong>
          <span>{t.desc}</span>
        </button>
      ))}
      {mine.map((t) => (
        <div key={t.id} className="tile mine" style={{ '--c': '#a39cae' } as CSSProperties}>
          <button
            type="button"
            className="tile-main"
            onClick={() =>
              start(() => {
                const p = migrate(JSON.parse(JSON.stringify(t.project)) as Project)
                p.id = uid()
                p.name = t.name
                p.created = p.modified = Date.now()
                return p
              })
            }
          >
            <strong>{t.name}</strong>
            <span>Your template</span>
          </button>
          <IconBtn icon="export" label={`Export template ${t.name}`} onClick={() => exportItem(t)} />
          <IconBtn icon="trash" label={`Delete template ${t.name}`} onClick={async () => (await askConfirm(`Delete the template “${t.name}”?`)) && deleteItem(t.id)} />
        </div>
      ))}
    </div>
  )
}

function ProjectList({ limit }: { limit?: number }) {
  const [list, setList] = useState<ProjectMeta[] | null>(null)
  const folderState = useUI((s) => s.folder)
  const refresh = () => listProjects().then(setList, () => setList([]))
  // the list is read again when the songs folder comes into use
  useEffect(() => void refresh(), [folderState])
  if (!list) return null
  if (!list.length) return <p className="hint">Songs you make are saved on this device and listed here.</p>
  return (
    <ul className="project-list">
      {list.slice(0, limit ?? 999).map((m) => (
        <li key={m.id}>
          <button type="button" className="project-open" onClick={() => start(() => loadProject(m.id))}>
            <strong>{m.name || 'Untitled song'}</strong>
            <span>
              {m.tracks} track{m.tracks === 1 ? '' : 's'}, {m.bpm} bpm, {when(m.modified)}
            </span>
          </button>
          <IconBtn
            icon="trash"
            label={`Delete ${m.name}`}
            onClick={async () => {
              if (await askConfirm(folderState === 'on' ? `Delete “${m.name}”? Its file moves to the Trash.` : `Delete “${m.name}” from this device? This cannot be undone.`)) {
                await deleteProject(m.id).catch((err) => {
                  console.warn(err)
                  ui.toast(`“${m.name}” could not be deleted.`, 5000)
                })
                void refresh()
              }
            }}
          />
        </li>
      ))}
    </ul>
  )
}

const openFile = async () => {
  const [f] = await pickFile('.musi,.band,.zip,application/octet-stream')
  if (!f) return
  try {
    const p = await importProject(f)
    await start(() => p)
  } catch (err) {
    ui.toast(err instanceof Error ? err.message : 'Could not open that file')
  }
}

/** First screen. Any choice here is the user gesture that lets audio start. */
export function Start() {
  const last = lastProjectId()
  const install = useUI((s) => s.install)
  const folderState = useUI((s) => s.folder)
  const inClaude = !!claudeRuntime()
  return (
    <div className="start gt">
      <div className="gt-wrap">
        <div className="gt-top" aria-hidden="true">
          <span>N° 01</span>
          <span>A studio for songs</span>
          <span className="gt-kicker">Synths / drums / tape</span>
          <span className="gt-star">✱</span>
        </div>
        <div className="gt-hero">
          <div className="gt-art poster-art" aria-hidden="true">
            <img className="gt-carpet" src={carpetArt} alt="" />
            <svg className="gt-marks" aria-hidden="true" focusable="false" viewBox="0 0 600 520" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
              <path d="M330 26c40-6 96 3 150-4 30-3 60 2 96-2" strokeWidth="1.6" />
              <path d="M286 190l44 46M332 188l-48 50M308 182l2 62M278 214l62-2" strokeWidth="2.2" />
              <path d="M590 96c5 70-6 150 3 224 4 40-3 92 2 150" strokeWidth="1.4" />
              <path d="M356 118l28 0-9-8m9 8l-9 8" strokeWidth="1.8" />
            </svg>
          </div>
          <h1>musi</h1>
          <div className="gt-art gt-figs" aria-hidden="true">
            <img className="gt-hat" src={hatArt} alt="" />
            <span className="gt-inset">
              <img src={thumbArt} alt="" />
            </span>
          </div>
          <div className="gt-say">
            <p className="gt-lede">Make a song with synths, drum machines and your own recordings.</p>
            <p className="gt-note">{inClaude ? 'Everything stays on this device.' : 'Everything stays on this device, and it works without a connection.'}</p>
          </div>
        </div>
        <div className="gt-grid">
          <section className="gt-card gt-carry">
            <h2>Carry on</h2>
            {last ? (
              <button type="button" className="btn primary big" onClick={() => start(async () => (await loadProject(last)) ?? TEMPLATES[0].build())}>
                <Icon n="play" /> Open the last song
              </button>
            ) : null}
            <ProjectList limit={6} />
            <div className="gt-actions">
              <button type="button" className="btn" onClick={openFile}>
                <Icon n="import" /> Open a song file…
              </button>
              {install === 'available' || install === 'installed' ? (
                <button type="button" className="btn" onClick={() => void installApp()}>
                  <Icon n="export" /> {install === 'installed' ? 'Open the MUSI app' : 'Install MUSI as an app'}
                </button>
              ) : null}
            </div>
            <FolderNote state={folderState} inClaude={inClaude} />
          </section>
          <section className="gt-card gt-new">
            <h2>Start a new song</h2>
            <TemplateTiles />
          </section>
        </div>
      </div>
    </div>
  )
}

/** On the start screen: where songs are kept, and the way to keep them as files in the installed app. */
function FolderNote({ state, inClaude }: { state: 'none' | 'ask' | 'denied' | 'on' | 'error'; inClaude: boolean }) {
  if (state === 'on') {
    return (
      <p className="hint">
        Your songs are files in {FOLDER_LABEL} on this Mac.{' '}
        <button type="button" className="btn small" onClick={revealFolder}>
          Show in Finder
        </button>
      </p>
    )
  }
  if (state === 'ask') {
    return (
      <>
        <button type="button" className="btn" onClick={() => void useFolder(true)}>
          <Icon n="folder" /> Keep my songs in a folder on this Mac
        </button>
        <p className="hint">Claude will ask whether MUSI may use files on this computer. MUSI only reads and writes inside {FOLDER_LABEL}. Until then, songs are kept inside the app and may not last for ever.</p>
      </>
    )
  }
  if (state === 'denied') {
    return (
      <>
        <button type="button" className="btn" onClick={() => void openPermissions()}>
          <Icon n="folder" /> Allow file access…
        </button>
        <p className="hint">File access is switched off, so songs are kept inside the app and may not last for ever. Allow it to keep them as files in {FOLDER_LABEL}.</p>
      </>
    )
  }
  if (!inClaude) return null
  return <p className="hint">{state === 'error' ? `MUSI could not use ${FOLDER_LABEL}. ` : ''}Songs made here are kept by Claude on this device and may not last for ever. Use the menu’s “Save a copy as file” for anything you want to keep.</p>
}

function Settings() {
  const links = useProject((p) => p.midiMap)
  const [usage, setUsage] = useState('')
  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => {
      if (e.usage !== undefined) setUsage(`${(e.usage / 1e6).toFixed(1)} MB used${e.quota ? ` of about ${(e.quota / 1e9).toFixed(1)} GB` : ''}`)
    })
  }, [])
  const [load, setLoad] = useState(host.load)
  useEffect(() => {
    const iv = window.setInterval(() => setLoad(host.load), 1000)
    return () => window.clearInterval(iv)
  }, [])
  const skin = useUI((s) => s.skin)
  const install = useUI((s) => s.install)
  const folderState = useUI((s) => s.folder)
  const inClaude = !!claudeRuntime()
  const ctx = host.ctx
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
  return (
    <Dialog title="Settings">
      <dl className="info">
        <dt>Look</dt>
        <dd>
          <Seg
            label="Skin"
            value={skin}
            onChange={(v) => setSkin(v)}
            options={[
              { v: 'dark', label: 'Dark', title: 'Near-black, with glows of colour' },
              { v: 'light', label: 'Light', title: 'Warm paper and ink' },
            ]}
          />
        </dd>
        <dt>Audio</dt>
        <dd>{ctx ? `${ctx.sampleRate} Hz, about ${Math.round(((ctx as AudioContext & { outputLatency?: number }).outputLatency || ctx.baseLatency || 0) * 1000)} ms output delay` : 'Not started'}</dd>
        <dt>Audio load</dt>
        <dd>{ctx ? `${Math.round(load * 100)}% of what this device can play in real time` : 'Not started'}</dd>
        <dt>MIDI keyboards</dt>
        <dd>
          <MidiLine />
        </dd>
        <dt>Controller links</dt>
        <dd>
          {Object.keys(links).length ? (
            <ul className="links">
              {Object.entries(links).map(([cc, tgt]) => (
                <li key={cc}>
                  <span>
                    Controller {cc.replace('cc', '')} moves {targetName(tgt)}
                  </span>
                  <IconBtn icon="close" label={`Remove the link from controller ${cc.replace('cc', '')}`} onClick={() => store.update((p) => void delete p.midiMap[cc])} />
                </li>
              ))}
            </ul>
          ) : (
            'None yet. Right-click a knob (or press and hold it), choose “Link a MIDI controller”, then move a knob or slider on your controller.'
          )}
        </dd>
        <dt>Storage</dt>
        <dd>
          {folderState === 'on' ? (
            <>
              Songs, recordings and presets are kept as files in {FOLDER_LABEL} on this Mac.{' '}
              <button type="button" className="btn small" onClick={revealFolder}>
                Show in Finder
              </button>
            </>
          ) : (
            <>
              {usage || 'Songs and recordings are kept on this device.'}
              {inClaude ? ' Inside Claude this storage is not guaranteed to last.' : ''}
              {folderState === 'ask' ? (
                <>
                  {' '}
                  <button type="button" className="btn small" onClick={() => void useFolder(true)}>
                    Keep my songs in a folder on this Mac
                  </button>
                </>
              ) : folderState === 'denied' ? (
                <>
                  {' '}
                  <button type="button" className="btn small" onClick={() => void openPermissions()}>
                    Allow file access…
                  </button>
                </>
              ) : inClaude ? (
                ' Save a copy as a file for anything you want to keep.'
              ) : null}
            </>
          )}
        </dd>
        <dt>Recorded sounds</dt>
        <dd>
          <PackShelf />
        </dd>
        <dt>Installed</dt>
        <dd>
          {inClaude ? (
            install === 'inside' ? (
              'Running as an app installed from Claude.'
            ) : install === 'available' || install === 'installed' ? (
              <button type="button" className="btn small" onClick={() => void installApp()}>
                {install === 'installed' ? 'Open the MUSI app' : 'Install MUSI as an app'}
              </button>
            ) : (
              'Running inside Claude. To get MUSI as an app with its own window, open this page in the Claude desktop app and choose “Install as app”.'
            )
          ) : standalone ? (
            'Running as an installed app.'
          ) : (
            'Running in the browser. Use “Install” in the address bar (Chrome, Edge) or Share, then “Add to Home Screen” (iPad) or File, then “Add to Dock” (Safari on Mac).'
          )}
        </dd>
        <dt>Version</dt>
        <dd>
          <UpdateRow />
        </dd>
      </dl>
      <div className="form-row">
        <button
          type="button"
          className="btn"
          onClick={() => void bringItems()}
        >
          <Icon n="import" /> Import presets, kits, chains or templates…
        </button>
      </div>
      <p className="hint">Open source under the MIT licence. Most sounds are built in your browser as you play; the recorded ones are credited in Settings.</p>
    </Dialog>
  )
}

function Help() {
  return (
    <Dialog title="Keys and shortcuts">
      <dl className="info keys-help">
        <dt>Space</dt>
        <dd>Play or stop</dd>
        <dt>R</dt>
        <dd>Record</dd>
        <dt>Enter</dt>
        <dd>Back to the start (or the loop start)</dd>
        <dt>M</dt>
        <dd>Metronome on or off</dd>
        <dt>A S D F G H J K L</dt>
        <dd>Play the white keys of the selected instrument. W E T Y U O P are the black keys.</dd>
        <dt>Z and X</dt>
        <dd>Octave down and up</dd>
        <dt>C and V</dt>
        <dd>Play softer and louder</dd>
        <dt>Ctrl or ⌘ + Z</dt>
        <dd>Undo. Add Shift to redo.</dd>
        <dt>Delete</dt>
        <dd>Remove the selected notes or region</dd>
        <dt>Ctrl or ⌘ + D</dt>
        <dd>Duplicate the selected region or notes</dd>
        <dt>Ctrl or ⌘ + C, X, V</dt>
        <dd>Copy, cut and paste the selected region or notes. Regions paste at the playhead on the selected track.</dd>
        <dt>Ctrl or ⌘ + E</dt>
        <dd>Cut at the playhead: the selected region, or whatever the playhead crosses on the selected track. Add Shift to cut every track. Ctrl or ⌘ + K does the same.</dd>
        <dt>B</dt>
        <dd>Scissors: tap or click a region to cut it right there. B again or Esc brings the pointer back.</dd>
        <dt>[ and ]</dt>
        <dd>Trim the selected region: [ drops what is before the playhead, ] what is after it.</dd>
        <dt>Shift + Delete</dt>
        <dd>Delete the selected region and close the gap it leaves on its track</dd>
        <dt>, and .</dt>
        <dd>Step the playhead back and forward by one grid step, to line up a cut. Add Shift for a bar.</dd>
        <dt>- and =</dt>
        <dd>Zoom the timeline out and in. On a trackpad, pinch; on a touch screen, spread two fingers. Two fingers moved together scroll.</dd>
        <dt>Ctrl or ⌘ + A</dt>
        <dd>Select every note in the piano roll</dd>
        <dt>Alt or ⌥ + up and down</dt>
        <dd>Bring the selected notes, or the whole selected region, up or down a half step. Add Shift for an octave.</dd>
        <dt>Arrow keys</dt>
        <dd>Move the selected notes: left and right by one grid step, up and down by a semitone. Add Shift for an octave. With no notes selected they move the selected region: left and right along its track (Shift for a bar), up and down to the next track.</dd>
        <dt>Right-click</dt>
        <dd>A menu for whatever is under the pointer: regions, tracks, notes, clips, drum rows and knobs. On a touch screen, press and hold.</dd>
        <dt>Ctrl or ⌘ + wheel</dt>
        <dd>Zoom the timeline or the piano roll</dd>
        <dt>Strings</dt>
        <dd>In the Keys tab, Strings lays the instrument out as strings and frets. Tap to pluck, drag across to strum, slide along a string to bend the note. Each sound gets its own strings: nylon, steel, bass, banjo, a harp to sweep across, and more. An Apple Pencil plays louder the harder it presses, and with Vibrato on, laid flatter it brings the vibrato in.</dd>
        <dt>Winds and brass</dt>
        <dd>
          A wind track has its own view in the Keys tab. How high you touch a note is how hard it is blown; slide up or down to swell and fade. Slide to another note to slur. Flick down as you let go for a fall, up for a doit. Start, End
          and Tone choose how notes begin, end and sound; brass has mutes. On a MIDI keyboard, notes that overlap are slurred, and the pitch wheel bends them. Load real sounds brings in the MUSI-winds sound pack, once per device: then the notes are recordings of real horns.
        </dd>
        <dt>Drummer</dt>
        <dd>On a drum track, switch the editor from Grid to Drummer: pick a style, drag the dot between simple and complex and between soft and loud. It writes patterns A to D; open the grid to change any hit.</dd>
        <dt>Loops</dt>
        <dd>The Loops tab has ready-made parts that follow the song’s tempo and key. Press play on one to hear it (with the song, if the song is playing), then Add. “Add all parts” brings in a whole set.</dd>
        <dt>Fades and blending</dt>
        <dd>Select a region and press Fades for its own volume, fade in and fade out. Drag two regions so that they overlap and Crossfade blends one into the other. For volume that changes anywhere, draw it under the track with Automation.</dd>
        <dt>Clips</dt>
        <dd>In the Clips view, tap a clip to start it on the next bar and a scene number to start a whole row. Press Record there and what you launch is written to the timeline, ready to edit and export.</dd>
        <dt>Automation</dt>
        <dd>Tap the lane to add a point, drag a point to move it, double-tap a point to remove it. Or switch on “Record moves”, press play and move a knob or a fader: the move is written for you.</dd>
        <dt>Drum grid</dt>
        <dd>Tap a step to switch it on and hear it. The green play button at its left loops the pattern by itself while you build it. Your first beat on a track is put on the timeline for you.</dd>
        <dt>Menus</dt>
        <dd>With a mouse: the menu bar along the top, and a right-click on almost anything. On a touch screen: the menu button, and press and hold. Rest the mouse on a button to see its name and its key.</dd>
        <dt>Another instrument</dt>
        <dd>Track ▸ Change instrument, or the button in Sound. The track keeps its music.</dd>
        <dt>MIDI keyboards</dt>
        <dd>They work in Chrome and Edge on a computer. Safari, on a Mac, iPad or iPhone, cannot see them: there, play the keys on screen or your computer keyboard.</dd>
        <dt>Takes</dt>
        <dd>Record audio with the loop on and every pass is kept as a take. Pick the one to keep in the region’s menu or in the editor.</dd>
        <dt>Tempo</dt>
        <dd>Recordings follow the song’s tempo. For a file you brought in, open it in the editor, switch on “Follow tempo” and say its tempo or how many bars it is.</dd>
        <dt>Ctrl or ⌘ + S</dt>
        <dd>Save now. MUSI also saves by itself as you work.</dd>
        <dt>Knobs</dt>
        <dd>Drag up or down. Hold Shift for fine steps. Double-click to reset. Right-click (or press and hold) to automate it or link a MIDI controller.</dd>
      </dl>
    </Dialog>
  )
}

/** Pick another instrument for the selected track. */
function ChangeInstrument() {
  const id = useUI((s) => s.selTrack)
  const track = useProject((p) => p.tracks.find((t) => t.id === id) ?? null)
  if (!track || track.kind !== 'inst') {
    return (
      <Dialog title="Change instrument">
        <p className="hint">Select an instrument track first.</p>
      </Dialog>
    )
  }
  const cur = track.inst?.type
  return (
    <Dialog title={`Instrument for ${track.name}`}>
      <p className="hint">The track keeps its regions, effects and mix. {cur === 'drums' ? 'Its beats become ordinary notes.' : ''}</p>
      <div className="tiles">
        {instruments().map((d, i) => (
          <button
            type="button"
            key={d.id}
            className={`tile ${d.id === cur ? 'current' : ''}`}
            aria-pressed={d.id === cur}
            style={{ '--c': COLORS[i % COLORS.length] } as CSSProperties}
            onClick={() => (d.id === cur ? ui.set({ dialog: null }) : changeTrackInstrument(track.id, d.id))}
          >
            <strong>{d.name}</strong>
            <span>{d.id === cur ? 'Playing now. ' : ''}{d.desc}</span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}

/** How a GarageBand or Logic song gets here with its sounds intact, and the button that takes the exported files. */
function StemsDialog() {
  return (
    <Dialog title="Bring in a GarageBand or Logic song">
      <p className="hint">
        MUSI cannot open a GarageBand or Logic project itself: those files only play with Apple's own instruments and effects. What does carry over, sounding exactly as it did, is each track saved as audio. Then every part is on its
        own track here, ready to mix, cut and add to.
      </p>
      <ol className="steps">
        <li>
          <strong>With Logic Pro (Mac or iPad):</strong> open the GarageBand song in Logic, then choose Export, All Tracks as Audio Files. Every track is saved as its own file, all the same length.
        </li>
        <li>
          <strong>With GarageBand alone:</strong> press Solo on one track, then Share, Export Song to Disk (on iPad: Share, Song). Do that for each track. Start every export from the beginning of the song so they line up.
        </li>
        <li>
          <strong>Notes you want to keep changing:</strong> from Logic, also export the regions as a MIDI file. Here they become instrument tracks you can edit and give any sound.
        </li>
        <li>Choose all the exported files below, or one zip of them. Then set the tempo to the song's tempo.</li>
      </ol>
      <div className="row end">
        <button
          type="button"
          className="btn primary"
          onClick={async () => {
            const files = await pickFile(AUDIO_TYPES + ',.mid,.midi,audio/midi,.zip,application/zip', true)
            if (files.length) await importStems(files)
          }}
        >
          <Icon n="import" /> Choose the exported files…
        </button>
      </div>
    </Dialog>
  )
}

function AddTrack() {
  return (
    <Dialog title="Add a track">
      <div className="tiles">
        {instruments().map((d, i) => (
          <button type="button" key={d.id} className="tile" style={{ '--c': COLORS[i % COLORS.length] } as CSSProperties} onClick={() => addInstrumentTrack(d.id)}>
            <strong>{d.name}</strong>
            <span>{d.desc}</span>
          </button>
        ))}
        <button type="button" className="tile" style={{ '--c': COLORS[6] } as CSSProperties} onClick={() => addPlainTrack('audio')}>
          <strong>Audio</strong>
          <span>Record a microphone, or drop in audio files.</span>
        </button>
        <button type="button" className="tile" style={{ '--c': COLORS[0] } as CSSProperties} onClick={() => void addAmpTrack('guitar')}>
          <strong>Guitar, through an amp</strong>
          <span>Plug a guitar into your audio interface and play it through the amps and effects. Records too.</span>
        </button>
        <button type="button" className="tile" style={{ '--c': COLORS[4] } as CSSProperties} onClick={() => void addAmpTrack('bass')}>
          <strong>Bass, through an amp</strong>
          <span>The same for a bass guitar, with a bass amp and cabinet.</span>
        </button>
        <button
          type="button"
          className="tile"
          style={{ '--c': COLORS[7] } as CSSProperties}
          onClick={() => {
            addPlainTrack('bus', [newPlugin('plate', 'Send (all wet)')], 'Reverb')
            ui.set({ view: 'mixer', panel: null })
            ui.toast('Turn up the Reverb knob on any track to send it there', 5000)
          }}
        >
          <strong>Reverb bus</strong>
          <span>One shared reverb. Each track gets a knob for how much to send to it.</span>
        </button>
        <button
          type="button"
          className="tile"
          style={{ '--c': COLORS[4] } as CSSProperties}
          onClick={() => {
            addPlainTrack('bus', [newPlugin('tapedelay', 'Warm echo', )].map((p) => ({ ...p, params: { ...p.params, mix: 1 } })), 'Echo')
            ui.set({ view: 'mixer', panel: null })
            ui.toast('Turn up the Echo knob on any track to send it there', 5000)
          }}
        >
          <strong>Echo bus</strong>
          <span>One shared tape echo for the tracks that send to it.</span>
        </button>
        <button type="button" className="tile" style={{ '--c': COLORS[5] } as CSSProperties} onClick={() => addPlainTrack('bus')}>
          <strong>Empty bus</strong>
          <span>A group or shared effect chain of your own. Route tracks to it in the mixer.</span>
        </button>
        <button
          type="button"
          className="tile"
          style={{ '--c': COLORS[1] } as CSSProperties}
          onClick={async () => {
            const files = await pickFile(PACK_TYPES, true)
            if (files.length) await importSoundPack(files)
          }}
        >
          <strong>From a sound pack…</strong>
          <span>A zip or folder of samples. Each folder in it becomes an instrument: a drum kit, a keyboard of sampled notes, or pads. SFZ packs too.</span>
        </button>
        <button type="button" className="tile" style={{ '--c': COLORS[3] } as CSSProperties} onClick={() => ui.set({ dialog: 'stems' })}>
          <strong>From GarageBand or Logic…</strong>
          <span>Bring in a song's tracks as audio, sounding as they did, each on its own track.</span>
        </button>
      </div>
    </Dialog>
  )
}

function Prompt() {
  const p = useUI((s) => s.prompt)
  const [v, setV] = useState('')
  useEffect(() => setV(p?.value ?? ''), [p])
  useEffect(() => {
    if (!p) return
    // before anyone else hears it: what lies under the question stays open
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      answerPrompt(null)
    }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [p])
  if (!p) return null
  const text = p.value !== null
  return (
    <div className="overlay top" onPointerDown={(e) => e.target === e.currentTarget && answerPrompt(null)}>
      <form
        className="dialog small"
        role="alertdialog"
        aria-modal="true"
        aria-label={p.title}
        onSubmit={(e) => {
          e.preventDefault()
          answerPrompt(text ? v.trim() || null : '')
        }}
      >
        <div className="dialog-body">
          <p className="prompt-title">{p.title}</p>
          {text ? <input autoFocus value={v} onChange={(e) => setV(e.target.value)} aria-label={p.title} /> : null}
          <div className="form-row end">
            <button type="button" className="btn" onClick={() => answerPrompt(null)}>
              Cancel
            </button>
            <button type="submit" className={`btn ${text ? 'primary' : 'danger'}`} autoFocus={!text}>
              {p.ok}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

/** Settings: which version this is, and a way to ask for a newer one now. */
function UpdateRow() {
  const ready = useUI((s) => s.update)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  if (claudeRuntime()) return <>MUSI {__APP_VERSION__}. This copy changes when it is updated in Claude: close it and open it again to get the newest.</>
  if (ready) {
    return (
      <>
        MUSI {__APP_VERSION__}. A newer one has arrived.{' '}
        <button type="button" className="btn small primary" onClick={() => void applyUpdate()}>
          Reload now
        </button>
      </>
    )
  }
  return (
    <>
      MUSI {__APP_VERSION__}.{' '}
      <button
        type="button"
        className="btn small"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setSaid('Looking…')
          const a = await checkForUpdate()
          setBusy(false)
          setSaid(
            a === 'latest'
              ? `MUSI ${__APP_VERSION__} is the newest version.`
              : a === 'offline'
                ? 'Could not look: this device seems to be offline.'
                : a === 'none'
                  ? 'Nothing is kept on this device yet, so every opening loads the newest version.'
                  : '',
          )
        }}
      >
        Check for a new version
      </button>{' '}
      <span role="status">{said || 'MUSI also looks by itself every time it is opened online.'}</span>
    </>
  )
}

/** A newer build has been fetched: say so, and stay until it is used. */
function UpdateBar() {
  const ready = useUI((s) => s.update)
  const [later, setLater] = useState(false)
  if (!ready || later) return null
  return (
    <div className="update-bar" role="status">
      <span>A new version of MUSI is ready.</span>
      <button type="button" className="btn primary" onClick={() => void applyUpdate()}>
        Reload now
      </button>
      <button type="button" className="btn" onClick={() => setLater(true)}>
        Later
      </button>
    </div>
  )
}

function JamDialog() {
  const j = useUI((s) => s.jam)
  const [code, setCode] = useState('')
  const go = async (fn: () => Promise<void>) => {
    try {
      await host.start()
    } catch {
      /* the jam still works for editing; sound starts on the next tap */
    }
    void fn()
  }
  return (
    <Dialog title="Jam together">
      {!j ? (
        <>
          <p className="hint">Two devices, one song. Everything either of you plays, records or changes shows up on both, as it happens.</p>
          <div className="jam-choice">
            <button type="button" className="btn primary" onClick={() => void go(() => jam.start(meeting()))}>
              Start a jam with this song
            </button>
            <span className="jam-or">or join one</span>
            <form
              className="jam-join"
              onSubmit={(e) => {
                e.preventDefault()
                if (code.length === 5) void go(() => jam.join(meeting(), code))
              }}
            >
              <input className="jam-code-in" aria-label="Jam code" placeholder="CODE" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(tidyCode(e.target.value))} />
              <button type="submit" className="btn" disabled={code.length !== 5}>
                Join
              </button>
            </form>
          </div>
          <p className="hint small">
            Joining opens the other person's song here and keeps a copy on this device. Both devices need the internet to find each other; after that they talk to each other directly and the song is not stored anywhere else. Over the internet there is always a small delay, so
            playing tightly in time with each other works best with the metronome on.
          </p>
        </>
      ) : (
        <>
          {j.state === 'opening' ? <p className="hint">Getting a code…</p> : null}
          {j.state === 'joining' ? <p className="hint">Looking for the jam {j.code}…</p> : null}
          {j.state === 'on' && j.role === 'host' ? (
            <>
              <p className="hint">On the other device: open MUSI, choose Jam and type this code.</p>
              <div className="jam-code" aria-label="Jam code">
                {j.code}
              </div>
              <p className="hint">{j.people === 0 ? 'Waiting for someone to join…' : j.people === 1 ? 'One other device is in the jam.' : `${j.people} other devices are in the jam.`}</p>
            </>
          ) : null}
          {j.state === 'on' && j.role === 'guest' ? <p className="hint">You are in the jam {j.code}. The song is on both devices and stays on this one when the jam ends.</p> : null}
          <div className="form-row">
            <button type="button" className="btn" onClick={() => (jam.end(), ui.set({ dialog: null }))}>
              {j.role === 'host' ? 'End the jam' : 'Leave the jam'}
            </button>
            <button type="button" className="btn primary" onClick={() => ui.set({ dialog: null })}>
              Done
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}

export function Dialogs({ extra }: { extra?: ReactNode }) {
  const dialog = useUI((s) => s.dialog)
  const toast = useUI((s) => s.toast)
  return (
    <>
      <UpdateBar />
      {dialog === 'new' ? (
        <Dialog title="New song" wide>
          <TemplateTiles />
        </Dialog>
      ) : null}
      {dialog === 'open' ? (
        <Dialog title="Open a song">
          <ProjectList />
          <div className="form-row">
            <button type="button" className="btn" onClick={openFile}>
              <Icon n="import" /> Open a song file…
            </button>
          </div>
        </Dialog>
      ) : null}
      {dialog === 'addTrack' ? <AddTrack /> : null}
      {dialog === 'instrument' ? <ChangeInstrument /> : null}
      {dialog === 'fades' ? <FadesDialog /> : null}
      {dialog === 'move' ? <MoveDialog /> : null}
      {dialog === 'fxpick' ? (
        <Dialog title="Add an effect" wide onClose={() => ui.set({ dialog: null, fxAt: null })}>
          <FxPicker />
        </Dialog>
      ) : null}
      {dialog === 'jam' ? <JamDialog /> : null}
      {dialog === 'stems' ? <StemsDialog /> : null}
      {dialog === 'settings' ? <Settings /> : null}
      {dialog === 'help' ? <Help /> : null}
      {extra}
      <Prompt />
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </>
  )
}
