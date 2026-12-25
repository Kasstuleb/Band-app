# Band — plan

A browser-based music production app (DAW). As easy and fun as a beginner
music app, with room to grow into deeper synthesis, editing and mixing.
Installs as a PWA, works fully offline, no backend, no accounts.

Targets: desktop Chrome / Edge (Windows, Mac) and iPad Safari.

## Principles

1. **One engine, three hosts.** All sound comes from a single pure-TypeScript
   `Engine` class with no browser dependencies. The same class runs
   - inside an `AudioWorkletProcessor` for real-time playback,
   - inside a Web Worker for faster-than-real-time export (mixdown, stems),
   - inside Node for unit tests (timing is tested sample-accurately).
2. **The sequencer lives on the audio thread.** The engine holds a copy of the
   song and schedules notes itself, splitting each render block at event
   boundaries, so timing is sample-accurate and does not depend on main-thread
   timers.
3. **Everything is a plugin.** Instruments and effects implement one internal
   interface (descriptor with parameters and presets, DSP factory, state
   save/load). The UI for a plugin is generated from its descriptor, so a new
   module needs no bespoke UI.
4. **The project is one immutable document.** Every edit goes through
   `store.update()`, which produces a new snapshot (Immer). Undo/redo is a
   stack of snapshots; continuous gestures (knob drags) coalesce into one step.
5. **No assets to licence.** Every sound is synthesized. No samples, no fonts,
   no third-party artwork. Names describe character, not products.

## Architecture

```
src/
  core/            data model and pure logic (no DOM, no audio)
    types.ts         Project, Track, Clip, Note, Pattern, PluginState
    time.ts          beats <-> samples, bars, snapping, swing
    ops.ts           project edit operations (add track, split clip, quantize…)
    factory.ts       new project / track / clip builders, song templates
    midifile.ts      Standard MIDI File import / export
    wav.ts           WAV encoder
  engine/          audio thread (pure TS, runs in worklet / worker / Node)
    engine.ts        transport, sequencing, tracks, buses, mixer, metering
    plugin.ts        the plugin interface + parameter helpers
    registry.ts      list of all plugins
    dsp/             oscillators, filters, envelopes, delay lines
    instruments/     polysynth, drums, fm, sampler, organ, strings
    effects/         eq, dynamics, modulation, delay, reverb, drive, amp, vocal
    worklet.ts       AudioWorkletProcessor wrapper around Engine
    render.worker.ts offline renderer (mixdown / stems)
  audio/           main-thread side of the engine
    host.ts          AudioContext, worklet node, project -> engine sync,
                     microphone input, audio file decoding, recording
    midi.ts          Web MIDI input (optional), MIDI learn
    keyboard.ts      computer keyboard as piano
  state/
    store.ts         project store with undo/redo
    ui.ts            selection, zoom, open panels (not undoable)
    db.ts            IndexedDB: projects, user presets, settings
    audiostore.ts    recordings: OPFS where available, IndexedDB otherwise
    library.ts       user presets / kits / chains / templates, file import-export
    projectfile.ts   whole project as one .band file (zip: json + audio)
  ui/              React components
    App, TopBar, Arrange, PianoRoll, StepSeq, AudioEditor, PluginPanel,
    FxChain, Mixer, Keys, Launcher, dialogs, controls (Knob, Fader, Meter)
  sw.ts            service worker source (precache everything, cache-first)
```

### Engine

- Block size 128 frames. Transport position is `anchorBeat + samplesSinceAnchor
  / samplesPerBeat`, re-anchored on seek, tempo change and loop wrap, so there
  is no cumulative drift.
- Each block: compute beat window `[b0, b1)`. If the loop end falls inside the
  window the block is split there. For each instrument track, note-ons inside
  the window are looked up statelessly from the clips (binary search), turned
  into sample offsets, and the instrument is rendered in segments between
  events. Note-offs are kept in a per-track pending list so edits during
  playback never leave notes hanging.
- Signal flow per track: instrument or audio clips (+ monitored input) →
  insert effects → fader/pan → output (master or a bus) and post-fader sends.
  Buses: effects → fader → master. Master: effects → volume → limiter.
- Engine → UI at ~30 Hz: position, meters, recorded notes, recorded audio.
- Automation is evaluated at block rate and applied through `setParam`.

### Plugin interface

```ts
interface PluginDef {
  id: string; name: string; kind: 'instrument' | 'effect';
  params: ParamDef[];            // id, name, range, default, curve, group, macro
  presets: Preset[];             // factory presets
  create(sampleRate: number): PluginDSP;
}
interface PluginDSP {
  setParam(id: string, value: number): void;
  process(L: Float32Array, R: Float32Array, from: number, to: number): void;
  noteOn?(note: number, velocity: number): void;
  noteOff?(note: number): void;
  allNotesOff?(): void;
  setTempo?(bpm: number): void;
  setData?(data: unknown, audio: AudioPool): void;   // non-numeric state (samples…)
}
```

Saved state of a plugin instance is `{ type, params, data }`; presets are the
same shape, so presets, drum kits and effect chains are plain JSON files.

### Storage

- Projects, user presets, settings: IndexedDB.
- Recordings and imported audio: OPFS when writable, otherwise IndexedDB blobs.
- Export/import: a project is one `.band` file (zip with `project.json` and
  the audio files). Presets, kits, chains and templates export as `.json`.

### PWA / hosting

- Vite `base: './'`, relative manifest, relative service-worker scope: the
  build runs from any sub-path.
- The service worker precaches every built file and serves cache-first, so the
  app starts offline after the first visit.
- `.github/workflows/deploy.yml` tests, builds and deploys to GitHub Pages.

## Phase checklist

### Phase 1 — playable core
- [x] Project scaffold, PWA shell, service worker, GitHub Pages workflow
- [x] Engine: transport (play, stop, record, loop, tempo, time signature), metronome, count-in
- [x] Arrangement timeline: MIDI + audio tracks, regions, snap, zoom
- [x] Analog-style polysynth (2 osc + sub + noise, filter, 2 env, LFO, unison), 30+ presets
- [x] Drum machine: 3 synthesized kits, 16-step sequencer, swing, per-step velocity, pattern chaining
- [x] Piano roll: draw, move, resize, velocity, quantize
- [x] Input: MIDI keyboards, computer keyboard, on-screen keys and pads
- [x] Mixer: volume, pan, mute, solo, meters, master limiter
- [x] Save/load projects, export/import a project as one file
- [x] Song templates, preset browser with instant audition
- [x] Undo/redo, Simple/Advanced toggle, user presets with file export/import
- [x] Tests: timing, scheduling, loop wrap, swing, undo; 16-track render benchmark

### Phase 2 — recording and effects
- [x] Record from mic / interface, live waveform, latency compensation
- [x] Audio region editing: trim, split, fade, loop, gain
- [x] Effects: EQ, compressor, gate, limiter, chorus, phaser, flanger, tremolo,
      tape delay, plate reverb, spring reverb, overdrive, fuzz, bitcrusher
- [x] Guitar/bass amp: amp models + cabinet simulation
- [x] One-click vocal chains (high-pass, de-esser, compression, EQ, doubler, reverb)
- [x] Sends, buses, per-track effect chains with drag reordering, saved chains
- [x] Export mixdown and stems as WAV (offline render)
- [ ] Stretch: pitch correction (not built)

### Phase 3 — advanced
- [x] 6-operator FM synth with 80s-style presets
- [x] Sampler: drop audio, slice, map across keys, loop, envelope
- [x] Organ and string-machine instruments
- [x] Automation lanes for any parameter
- [x] MIDI learn
- [x] Clip-launcher view
- [x] MIDI file import/export

### After phase 3 — the rough list
- [x] Right-click and press-and-hold menus; copy, cut, paste; track duplicate, move, colour
- [x] Record automation from knob, fader and controller moves
- [x] Amp, overdrive, fuzz: 4x oversampling and anti-aliased shaping
- [x] Loop recording with takes
- [x] Audio regions follow the tempo (time-stretch)
- [x] Launched clips recorded onto the timeline, and so into exports

### After phase 3 — first use
- [x] Drum grid fills its panel; beats sound as they are made; a pattern loops by itself
- [x] First beat goes onto the timeline by itself
- [x] Hover labels and names for every control
- [x] Menu bar (File, Edit, Track, Region, Transport, View, Help) and fuller right-click menus
- [x] Change a track's instrument
- [x] Say why a MIDI keyboard does nothing in Safari and on iPad
- [x] A check run in WebKit, the engine behind Safari

After phase 3, sounds and blending:

- [x] Keyboards: pianos, electric pianos, clavichord, harpsichord, mallets (modelled)
- [x] Guitars and Basses: plucked strings (modelled)
- [x] A drummer: sixteen styles, simple to complex, soft to loud, fills
- [x] Loop library: sets of parts that follow the song's tempo and key
- [x] Hall reverb, filter and wah, pump, stereo tool, tape machine, transient shaper
- [x] Four more amps, three more cabinets
- [x] Effects can follow the song position (pump, tempo sweeps)
- [x] A volume, fade in and fade out on every region; crossfades between overlapping regions
- [x] Optional passphrase screen for a hosted copy

Each phase ends with: tests green, production build run in a real browser,
fixes, a commit, and a report in `REPORT.md` (what works, what is rough, what
is missing).
