# Report

What works, what is rough and what is missing, phase by phase. Kept honest on
purpose: "works" means it was exercised by a test or in a real browser, and
says which.

How things were checked:

- **Unit tests** (`npm test`): the audio engine runs in Node, so timing is
  checked to the exact sample.
- **Browser run** (`npm run check:browser`): the production build, served from
  a sub-path, driven in headless Chrome by Playwright with mouse, keyboard and
  touch emulation. Audio really runs there; levels and the tempo are read back
  from the engine.
- **Benchmark** (`npm run bench`): CPU cost and garbage produced per plugin
  and for a 16-track song.

What could not be checked in the build environment, and so is untested:

- **Real iPad Safari.** Touch was tested with Chrome's touch emulation at iPad
  size only. Safari has its own audio and storage quirks.
- **A hardware MIDI keyboard.** The Web MIDI code path has not seen a device.
- **Listening.** Nobody has heard this. Sounds were checked by measurement
  (level, pitch, decay, no runaway values), and the presets were designed from
  knowledge of the parameters, not by ear. Expect some to need tuning.

---

## Phase 1 — playable core

### Works

| Area | State | Checked by |
| --- | --- | --- |
| Transport: play, stop, record, loop, tempo, time signature, metronome, one-bar count-in, tap tempo | Works | unit tests, browser |
| Sample-accurate sequencing (notes, note-offs, loop wrap, tempo change, swing, any block size) | Works | 17 timing tests |
| Timeline: instrument and audio tracks, regions, move (also between tracks), resize, split, duplicate, loop a region, snap, zoom, loop range by dragging in the ruler | Works | browser (move, select), unit tests (split, duplicate) |
| Analog-style polysynth: 2 oscillators, sub, noise, unison, 4 filter types, 2 envelopes, LFO, glide, mono/legato, chorus; 40 presets | Works | sound tests (every preset, tuning, release), browser |
| Drum machine: 12 synthesized voices, 3 characters, 6 kits | Works | sound tests (every voice in every character sounds and decays) |
| Step sequencer: 8 to 32 steps, per-step velocity (drag up or down on a step), swing, up to 16 patterns, pattern order per region | Works | unit tests, browser |
| Piano roll: draw, move, resize, multi-select, velocity lane, quantize, delete | Works | browser (draw, move, undo, redo) |
| Input: computer keyboard as piano, on-screen keys (multi-touch, glide), drum pads | Works | browser (mouse, keyboard, touch emulation) |
| Input: MIDI keyboards through Web MIDI, sustain pedal | Written, **untested with hardware** | — |
| Recording what you play into a region, with latency compensation | Works | unit test, browser |
| Mixer: volume, pan, mute, solo, meters, master fader, master limiter with gain-reduction meter | Works | unit test (limiter), browser |
| Save and load (automatic, in the browser), one-file export and import (`.band`) | Works | browser (reload, export, import) |
| Song templates (5), preset browser with instant audition | Works | browser |
| User presets and drum kits: save, export, import, delete; song templates: save, export, delete | Works | browser (save, export) |
| Undo and redo for every project edit; knob drags are one step | Works | browser |
| Simple / Advanced view on every plugin | Works | browser |
| Installable, offline | Works in Chrome | browser (reload with the network off, then play) |
| Runs from any sub-path | Works | browser run uses `/some/sub/path/` |
| Touch targets of at least 44 px | Works | browser audit of every control |

### Performance

Measured in Node on one 2.1 GHz server core, which is slower than a current
laptop or iPad (`npm run bench`):

- 16 tracks (14 synths each playing a four-note chord every beat, 2 drum
  machines): about 20 % of one core, 5 times faster than real time.
- The audio path produces almost no garbage (about 0.1 MB per second for that
  song), so garbage collection does not interrupt playback. Getting there took
  a rewrite of the synth and drum voices: V8 allocates whenever a fractional
  number is stored in an object field or passed to a function it did not
  inline, so all running DSP state lives in typed arrays and all DSP works on
  whole blocks.

### Rough

- One tempo and one time signature per song. No tempo track.
- No copy and paste of notes; no multi-select of regions.
- Only audio regions can be trimmed from the left edge.
- In the piano roll, notes are small targets for a finger. Zoom in (pinch is
  not wired up; use the + button).
- The note you record is placed by the engine's clock minus the output latency
  the browser reports. If recorded notes land early or late, there is no
  offset setting for MIDI yet (there is one for audio, added in phase 2).
- Looping while recording notes overdubs into the same region; there is no
  take management.
- The playhead and meters are drawn from engine messages about 45 times a
  second, interpolated in between.
- Undo covers the song, not the view (selection, zoom, open panels).
- On a phone-sized screen the layout is usable but cramped. Phones were not a
  target.

### Missing

Nothing on the phase 1 list is absent. Things a user might expect that are
not there: tempo and signature changes within a song, note copy and paste,
region colours, track reordering by drag, track duplication.
