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

Where it stands: all three phases are built, and the rough edges listed at
the end of phase 3 have been worked through (see "After phase 3: the rough
list" below), followed by a round on the first minutes of use ("After phase 3:
first use"). 185 unit tests and 252 browser checks pass in Chrome, and 19 more
in WebKit, the engine behind Safari. Not built: pitch
correction (the stretch goal). Not verified: anything that needs ears, an
iPad, or real MIDI and audio hardware (see the next list).

The phase sections below are kept as they were written. Where a later round
of work changed something they say, the line is marked "since fixed".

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
- No multi-select of regions. (Copy and paste of notes and regions: since
  added.)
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
- ~~On a phone-sized screen the layout is usable but cramped. Phones were not a
  target.~~ Since fixed: see "The phone layout" at the end.

### Missing

Nothing on the phase 1 list is absent. Things a user might expect that are
not there: tempo and signature changes within a song, reordering tracks by
dragging (they move up and down from the track menu). Since added: copy and
paste, track colours, track duplication.

---

## Phase 2 — recording and effects

### Works

| Area | State | Checked by |
| --- | --- | --- |
| Recording from a microphone or interface into an audio track; live waveform while recording; choice of input device and of input 1, 2, 1+2 or stereo | Works with Chrome's test microphone | browser (records, region appears at the record position, plays back) |
| Latency compensation: recordings are shifted earlier by the delay the browser reports, plus a manual trim in milliseconds | Works as designed; **the right trim value depends on the hardware and was not measured on a real interface** | browser (region offset), by reading the code |
| Input monitoring through the track's effects (for playing a guitar through the amp) | Written; needs real hardware to judge the delay | — |
| Audio regions: trim both ends, split, fade in and out, loop, gain, normalize; waveform editor and on the timeline | Works | browser (split, normalize, fade drag), unit test (split) |
| Audio files: drop onto the timeline or add from the track panel | Written, decoding is the browser's | — |
| 17 effects: equalizer, compressor, gate, limiter, de-esser, chorus, phaser, flanger, tremolo, doubler, tape delay, plate reverb, spring reverb, overdrive, fuzz, bitcrusher, amp | Work | 32 effect tests: each preset stays bounded and falls silent; behaviour tests for what each effect is supposed to do (EQ curve, compression ratio, gate, ceiling, echo time and tempo sync, reverb length, harmonics, bit depth, tremolo rate) |
| Guitar and bass amp: 4 amp models, tone stack, 4 cabinets or direct | Works | effect tests |
| One-click chains (14), including four vocal chains in the order high-pass, de-esser, compression, EQ, doubler, reverb | Work | unit test, browser |
| Per-track effect chains: add, remove, bypass, reorder by drag or with the arrows, Simple / Advanced per effect, presets per effect | Work | browser |
| Save, export, import your own chains | Save works; export and import share the preset code path | browser (save) |
| Sends and buses: reverb bus, echo bus, empty bus; send knob per bus on every track; route a track to a bus; master effects | Work | unit test (send feeds bus, tail continues), browser |
| Export: mixdown as WAV (16 or 24 bit), whole song or loop range, with reverb tails; stems as one WAV per track in a zip | Works | browser (file is opened and checked: channels, length, level) |
| Two recording templates: singer-songwriter, band | Build | unit test |

### Performance

With three effects on every one of the 16 tracks and a plate reverb on the
master, the song from phase 1 still renders about 5 times faster than real
time on the same slow core. No effect costs more than 1 % of that core, and
none produces garbage in the audio path.

### Rough

- **Pitch correction is not built.** It was the stretch goal and it did not
  fit.
- ~~The amp, overdrive and fuzz oversample only 2 times with a simple filter.
  At high gain on high notes some aliasing will be audible.~~ Since fixed.
- ~~The amp is mono: a stereo source comes out the same on both sides.~~ Fixed, see the last section.
- The cabinets are filter curves, not measured impulse responses.
- The spring reverb is a dispersion model with 32 all-pass sections per
  spring. It has the character, not the detail, of a real tank.
- ~~Looping is switched off while an audio track records (there are no
  takes).~~ Since fixed.
- Stems are rendered one track at a time, so a 16-track export takes 16
  passes. Each stem includes its sends and the master effects, so a limiter
  on the master reacts to each stem alone, not to the mix.
- Recordings are kept as 24-bit WAV in browser storage. Long sessions use a
  lot of it, and the browser decides how much there is.
- There is no latency calibration (play a click, record it, measure). You set
  the trim by ear.
- ~~Imported audio plays at its original speed whatever the song tempo; there
  is no time-stretching.~~ Since fixed for audio regions.
- No gain-reduction meters on the compressor, gate or de-esser.

### Missing

- Pitch correction (stretch goal).
- Comping: takes can be chosen whole, not cut together from pieces.
- Since added: time-stretch for audio regions, takes.

---

## Phase 3 — advanced

### Works

| Area | State | Checked by |
| --- | --- | --- |
| FM synth: 6 operators, 8 routings, feedback, per-operator ratio, fine tune, level, envelope and velocity; key scaling, vibrato, tremolo; 16 presets (electric pianos, bells, mallets, basses, brass, clav, organ, pad) | Works | unit tests (pitch, operator ratio, modulation adds overtones, bounded at full feedback in every routing, every preset ends in silence), browser |
| Drawbar organ: 91 shared tone generators, 9 drawbars, percussion, key click, vibrato / chorus, drive, rotating speaker with slow and fast speeds; 16 registrations | Works | unit tests (each drawbar at its pitch, percussion only on detached notes, speaker moves the stereo image, release), browser |
| String machine: three registers, tone filter, three-phase ensemble, phaser; 12 presets | Works | unit tests (tuning, octave registers, ensemble widens, envelope, ends in silence), browser |
| Sampler: load or drop a file, or use a recording from the song; trim; loop with a crossfade; root key, key range, level and tune per sound; equal slices or slices at each hit, laid out on keys and pads; several files as a kit; envelope, filter, velocity, one-shot and one-voice modes | Works | unit tests (pitch and transposition, other sample rates, loop, one-shot, slices, hit detection), browser (load, trim, undo, loop, slice, pads, survives a reload) |
| Automation: a lane per track for volume, pan or any numeric parameter of its instrument and effects; tap to add a point, drag, double-tap to remove; on/off and clear per lane | Works | unit tests (volume, pan, a filter, lane off, lane removed), browser (add, drag, hear the fade, change target, clear; touch) |
| MIDI learn: press and hold or right-click a knob, move a controller; links listed and removable in Settings | Works with simulated controller messages; **no real controller was used** | browser |
| Clip launcher: grid of tracks by scenes; clips start, switch and stop on the bar; scenes; stop all; MIDI, drum pattern and audio clips; copy a region to a slot and a slot to the timeline | Works | unit tests (starts on the next bar to the sample, loops, switches, stops, pattern chains, audio loops), browser (make, edit, launch, scene, stop; touch) |
| MIDI files: export the timeline as a type-1 file (loops and drum patterns written out as notes); import type 0 and 1 files as new tracks, with sounds chosen from the file's program numbers and drums mapped onto the drum machine | Works | unit tests (round trip, running status, type 0, bad files), browser (export, import, undo) |

### Found and fixed in this phase

- **Track lanes had no width.** Since the automation container was added in
  phase 2, the area behind the regions was zero pixels wide: the bar lines
  were invisible and double-tapping an empty spot to make a region did
  nothing. No check covered it, so it shipped in the phase 2 commit. Fixed,
  and there is now a check for both.
- **A note on the bar line could play twice when a launcher clip took over.**
  The engine code for the launcher was written in phase 1 but nothing could
  reach it until now. The new timing tests caught it; the hand-over is now
  split by sample index.

### Performance

**16 tracks in a real browser.** The browser run now ends with a 16-track
song (13 pads holding three-note chords, bass, lead, drum machine) playing in
headless Chrome. The audio thread used 15 to 20 % of real time on this
two-core machine and Chrome reported no underruns. That is evidence that the
target is met with room to spare, not proof for an iPad: it was one song, on
one machine, with no screen to draw. The app now measures this itself:
**Settings** shows the audio load, and a message appears if it stays above
85 %.

`npm run bench`, same slow core as before: the FM synth costs about 3.7 % of
it for six held notes, the organ 0.9 % (its cost does not grow with the number
of keys), the string machine 0.6 %. The 16-track song still renders 3 to 4
times faster than real time, with or without effects. On this shared machine
single blocks occasionally run past the 2.7 ms deadline; that needs checking
on real hardware, where each core is several times faster but the browser is
also drawing the screen.

### Rough

- **The FM synth is the least proven sound in the app.** Its presets were set
  by calculation. They measure plausibly (bright attack that mellows, right
  pitch, right decay times) but FM is unforgiving, and some will need tuning
  by ear. There is no rate scaling and no per-operator key scaling, and high
  notes with high ratios alias.
- The organ's rotating speaker is a simple model (two bands, Doppler and
  loudness, two virtual microphones). No cabinet colour, no leakage between
  tone wheels.
- The sampler does not stretch time: a sample played higher is shorter. Slices
  keep their length when the tempo changes. No velocity layers, no reverse.
- The sampler editor is tall. In the default panel height you scroll to reach
  the knobs; drag the panel taller.
- Hit detection for slicing has one fixed sensitivity. It found the hits in
  the test recording; dense or soft material will need the equal-slice
  buttons or hand-trimming.
- ~~Automation is drawn, not recorded: moving a knob during playback does not
  write a lane.~~ Since fixed. Lines between points are straight. One lane is
  shown per track at a time. While a lane is on, it overrides the knob during
  playback, and the knob on screen does not follow it.
- Lanes are not removed when their effect is removed (they show as
  "(removed)" and do nothing).
- The clip launcher has no recording into slots and no per-clip launch
  settings (always the next bar). ~~Clips are not part of the WAV or MIDI
  export; copy them to the timeline first.~~ Since fixed: Record in the Clips
  view writes what is launched onto the timeline.
- MIDI import takes the first tempo and time signature only, ignores
  controllers and pitch bend, and puts each track in one long region. Drum
  notes outside the twelve drum-machine voices are mapped to the nearest one
  or dropped.
- MIDI learn covers plugin knobs. Mixer faders and transport cannot be
  linked from the interface yet.

### Missing

- Pitch correction (phase 2 stretch goal).
- Since added: recording automation from knob movements; time-stretching for
  audio regions (not for the sampler).
- A native Mac package. The app installs from its web page as a PWA (its own
  window, Dock icon, offline), which is what the brief asked for.

---

## After phase 3: the rough list

The report at the end of phase 3 listed five rough edges. This round worked
through them and added right-click menus and the keyboard habits of a desktop
app.

### Works

| Area | State | Checked by |
| --- | --- | --- |
| Right-click menus on regions, empty lane, track headers, mixer strips, drum rows, clip slots, knobs and piano-roll notes; a click outside only closes the menu; arrow keys and Escape work in it; the browser's own menu never shows | Works | browser (50 checks) |
| The same menus on a touch screen by press and hold; a drag still drags | Works **in Chrome's touch emulation, not on an iPad** | browser |
| Copy, cut and paste of regions and of notes (Ctrl or ⌘ + C, X, V), select all, arrow keys nudge notes, Ctrl or ⌘ + S saves now | Works | browser |
| Tracks: duplicate (sound, effects, regions, automation), move up and down, rename, colour, delete with a question when there is music on it; a ⋯ button on every track for those without a right button | Works | browser, unit tests |
| The window is named after the song | Works | by reading the code |
| **Record moves.** A switch in the timeline toolbar (also in knob and track menus). While the song plays, moving a knob, a fader, a pan knob or a linked MIDI controller writes the move into that control's lane; holding it still keeps writing; letting go gives the old curve back. The move and its lane are one undo step | Works; controller moves share the code but were **not tried with a real controller** | 7 unit tests (what the lane holds, what playback reads between two writes), browser (knob, fader, held knob, undo) |
| **Cleaner distortion.** Amp, overdrive and fuzz now run 4 times oversampled through half-band filters and read the average of the curve between samples (antiderivative anti-aliasing) | Works | unit tests that measure it, see the table below |
| **Loop recording with takes.** The loop keeps running while audio records. Each pass is a take in the one recorded file; the region plays one, and the others are in the editor (earlier / later) and in the region's menu | Works with Chrome's test microphone | unit tests (cutting into takes, the recording has no gap across the loop point, to the sample), browser (three passes, pick, play) |
| **Audio follows the tempo.** A region can follow the song: it keeps its place and length in bars and plays from a time-stretched copy at the same pitch. Recordings follow by default. For a file you brought in, say its tempo or how many bars it is. Exports use the same stretched audio | Works | unit tests (length, pitch, level, timing of hits, stereo, and hits on the beat at 120 land on the beat at 150 through the engine), browser (tempo change, copy made, plays, switch off, fit to bars) |
| **Clips in exports.** Record in the Clips view writes what you launch onto the timeline: one region per stretch a clip played, looping where it went round. From there it is edited, mixed down and exported like anything else. Recording can be switched on while clips are already playing | Works | 9 unit tests (the engine reports each start, switch and stop on its bar; regions, loops, what was underneath gives way; MIDI export contains the notes), browser (record, launch, switch, stop, undo) |

### Measured

Aliasing of the distortion effects. A sine is played through the effect at
full gain; whatever comes out between 100 Hz and 16 kHz that is not a
harmonic of that sine is aliasing. In dB relative to the harmonics, lower is
better, for a note at 1.3 kHz / at 4 kHz:

| Effect | Before | Now |
| --- | --- | --- |
| Overdrive, full drive | −39 / −24 | −95 / −62 |
| Fuzz, full gain | −28 / −21 | −63 / −56 |
| Amp, cleanest model | −92 / −44 | −99 / −73 |
| Amp, the three driven models | −28 to −60 / −22 to −38 | −57 to −76 / −64 to −70 |

It costs CPU: the amp went from under 1 % to between 3 and 5 % of the slow
benchmark core, overdrive and fuzz to between 2 and 3 %.

Time-stretching one minute of stereo audio takes about half a second on the
same slow core, in a worker, so the screen does not freeze.

### Found and fixed in this round

- **A mono microphone was recorded twice as loud as it came in.** The default
  input setting, "Inputs 1 + 2 (mono)", added the two inputs. A mono
  microphone arrives on both, so it was doubled and could clip. It is now the
  average. Recordings made before this are unchanged.
- **A toolbar could push the whole app wider than the window.** Found when the
  audio editor's toolbar grew. The page now has one column that cannot
  outgrow the window.
- **The playhead could jump back for a moment after being moved.** A position
  report already on its way from the audio thread overwrote the new place. A
  paste straight after a seek could land at the old position. Found by a
  browser check that failed once under load.

### Rough

- **Time-stretching is WSOLA**, the simple, fast kind. It keeps the pitch and
  the length exactly, and a sharp hit lands within about 15 thousandths of a
  second of its place. It is at its best within about a third of the original
  tempo; further out, and on dense material such as full mixes and busy
  drums, expect flutter and doubled hits. Nobody has listened to it yet.
- While the tempo is being changed, audio that follows is silent until its
  new copy is ready (a fraction of a second for a short file).
- The sampler still does not stretch. Slices follow the tempo because notes
  trigger them; a long sample held on one key does not.
- Audio that was brought in does not follow until you say its tempo. There is
  no tempo detection.
- Takes are chosen whole. There is no comping (cutting the best parts of
  several takes together); to do that by hand, duplicate the region, pick a
  different take in each copy and trim them.
- Take 1 of a recording that began partway through the loop is shorter than
  the others and starts where recording began.
- Recorded moves are stored as straight lines between the positions the
  control reported, thinned where they lie on one line. A very fast flick is
  only as fine as the screen's pointer events, about 60 a second.
- Record moves works for tracks. The master fader and master effects have no
  automation lanes.
- Catching clips: a region ends where recording stopped, not on a bar. If
  the microphone is on and an audio track is armed, that track records a take
  alongside.
- The distortion is cleaner, not perfect: the fuzz at full gain still has
  aliasing about 56 dB under a 4 kHz note.
- Tracks move up and down from the menu; they cannot be dragged into a new
  order.

### Not checked

- All of the above on a real iPad, with a real microphone and interface, and
  by ear. In particular: press and hold on iPad Safari, which handles long
  presses differently from Chrome's emulation, and the sound of the
  time-stretch and of the new distortion.

---

## After phase 3: first use

This round came from a first try of the app in Safari on a Mac, with an empty
song and the drum grid: the grid sat squeezed against the left edge, a beat
made in it did not play until it was put on the timeline by hand, buttons did
not say what they were, and menus were missing things a desktop app has. A
second note said a keyboard that plays in GarageBand did nothing here.

### Works

| Area | State | Checked by |
| --- | --- | --- |
| The drum grid fills the width of its panel; steps share the width, stay at least finger-sized, and the grid scrolls only when there are more steps than fit | Works | browser, Chrome and WebKit |
| A beat plays as it is made: tapping a step sounds it; the first hit on a track puts the beat on the timeline at bars 1 to 4 (and loops it when it is the first thing in the song), so Space plays it at once | Works | 3 unit tests, browser |
| A play button in the grid loops one pattern by itself, with a light on the step that sounds. Edits are heard on the next pass. Hits are handed to the engine with their exact moment on the audio clock | Works | 3 unit tests (exact frame at any block size), browser (hits exactly two beats apart round the loop) |
| Space always plays and stops. Before, with a step focused, it switched that step off instead | Fixed | browser |
| Hover labels: rest the mouse on any icon button, or reach it with Tab, and its name and key show | Works | browser |
| Every button, field, slider, region, canvas and picture has a name for screen readers | Works on the screens the check visits (start, tracks, piano roll, drum grid, sound, effects, keys, mixer, clips, five dialogs) | browser check that lists anything unnamed |
| Menu bar where there is a mouse: File, Edit, Track, Region, Transport, View, Help, with keys shown; move along the bar or use the arrow keys to go from menu to menu. On a touch screen the menu button leads to the same seven menus | Works | browser, both |
| Right-click additions: steps (loud, medium, soft, off, fill, clear), the pattern (copy, paste, clear, delete), the empty space under the tracks and beside the mixer strips (new track, audio file, paste), tracks (change instrument, new track) | Works | browser |
| Change a track's instrument and keep its music. A drum machine that becomes a synth keeps its beat as notes | Works | 3 unit tests, browser |
| Empty editors offer a button that makes the first region, or adds an audio file | Works | browser |
| Where MIDI keyboards cannot work, the Keys panel and Settings say so and say what does | Works | browser with Safari's and an iPad's name |

### MIDI keyboards, Safari and iPad

A keyboard that plays in GarageBand does nothing in Band when Band runs in
Safari. Safari has no Web MIDI, on the Mac or on iPad and iPhone, so the page
never hears the keyboard. This is the browser's limit, not a bug that can be
fixed in the app. On a Mac, Chrome and Edge do hear it. On an iPad no ordinary
browser does. The keys on screen and the computer keyboard play everywhere,
and the app now says all this in the Keys panel instead of staying silent.

### Tried in WebKit for the first time

Until now every browser check ran in Chrome only. `scripts/webkit_check.py`
now runs 19 checks in WebKit 26.6, the engine behind Safari, with a mouse and
with a touch screen under an iPad's name: the app starts, the audio engine
loads, a beat is made and heard, a pattern loops, the keys on screen and the
computer keyboard play, menus and hover labels work. All pass. This is WebKit
on Linux, which is not Safari on a Mac or an iPad: it shares the engine but
not the system audio, the silent switch or the touch handling of a real iPad.

### Rough

- The step light and the hits of a looping pattern are scheduled about a sixth
  of a second ahead, so a tempo change is heard a moment late, and a step
  switched off just before it sounds may still sound once.
- The first beat is always put at bars 1 to 4. If something is already there
  on that track it is not placed, and the "Put this beat on the timeline"
  button does it by hand.
- Changing a drum machine into another instrument turns its patterns into
  notes for good (undo brings them back, changing back to a drum machine does
  not).
- Hover labels show for icon buttons and anything with a description, not for
  every drum step and piano key, which would be more noise than help.
- Regions have names for screen readers but cannot be reached with Tab; the
  timeline, the piano roll and the waveforms are still mouse and touch only.

### Compared with GarageBand

The aim stated in this round was a baseline at least as good as GarageBand.
It is not there, and some of the gap cannot be closed by more work on this
kind of app alone:

- **No library of loops and no sampled instruments.** Every sound is
  synthesized. There is no recorded piano, guitar, strings or drum kit, and
  no loop browser. This is the largest gap for a beginner.
- **No Drummer or other player that writes parts for you**, and no chord
  strips or other smart instruments.
- **MIDI keyboards only in Chrome and Edge on a computer** (see above).
- No tuner, no notation view, no lessons, no pitch or timing correction for
  recordings, no tempo or key changes within a song, no MP3 or AAC export.
- Tracks cannot be dragged into a new order, regions cannot be selected
  several at a time, takes cannot be comped.

Where it is level or ahead: the step sequencer, automation of every knob with
recorded moves, a clip launcher on the desktop, the depth of the synths, and
that it runs from a link on any computer without installing.

### Not checked

- Real Safari on a Mac, a real iPad, real MIDI and audio hardware, and
  listening by ear, as before.

---

## After phase 3: sounds, a drummer, loops and blending

Asked for: more keyboard sounds, a drummer, more instruments, a loop library,
guitar amps and other effects, more ways to mix; then, part way through,
fades in and out, a crossfade between two parts, volume changes anywhere, and
a login that is simple and free.

### Works

- **Keyboards** (new instrument): grand and upright piano, tine and reed
  electric piano, clavichord, harpsichord, vibraphone, marimba, glockenspiel,
  music box; 23 presets. **Guitars and Basses** (new instrument): nylon,
  steel-string, twelve-string, electric, muted electric, fingered, picked and
  upright bass, harp, banjo; 16 presets. An empty song now starts with the
  grand piano.
- **Drummer:** a Grid / Drummer switch on every drum track. Sixteen styles, a
  pad from simple to complex and soft to loud (mouse, touch or arrow keys),
  a Fills knob, "Another take", and a button for the tempo the style suits.
  It writes patterns A to D, the swing, and an eight-bar region; changes are
  heard while the song plays; the grid shows the result for hand edits; undo
  works.
- **Loops:** 68 loops (22 drums, 12 bass, 22 chords, 12 tunes and arpeggios)
  in twelve sets plus ten extra drum loops. Search, filter by kind and style, see each loop's shape, hear it on
  its own sound (alone, or in step with the song if the song is playing),
  add it at the playhead, or add a whole set. A Key and a
  major/minor/as-written choice for the song. Loops become ordinary note
  regions, or drum patterns the drummer and the grid can change.
- **Effects:** Hall Reverb, Filter and Wah, Pump, Stereo Tool, Tape Machine,
  Transient Shaper; four more amps (small tweed, chiming top boost, modern
  high gain, clean solid-state bass), three more cabinets, 13 more amp
  settings; 12 more one-click chains. Effects can now know where the song is,
  so Pump and tempo filter sweeps land on the beat every time.
- **Region volume, fades, crossfade:** every region (notes and beats too) has
  a volume, a fade in and a fade out, set in the Fades dialog and drawn on
  the region. Crossfade finds the overlapping region and fades one out as the
  other comes in, at even loudness. The dialog also opens the track's volume
  line for changes anywhere.
- **Passphrase screen:** off unless the site is built with a passphrase (a
  GitHub secret). See the README.

### Measured

- Unit tests: 257, all passing. New ones cover the drummer (every style
  well-formed, complexity only adds, fills land at the bar end), the loops
  (every part well-formed, in range, in the scale of the key in three keys,
  bass and chords of a set agreeing bar by bar, transposition, swing matching
  the drums), the new effects (hall decay time within a few dB of the knob,
  filter responses, pump depth on the beat inside the engine at 100 bpm,
  stereo tool arithmetic, tape saturation and hiss gating, transient shaper),
  the amps (all eight distinct; old songs keep their amp and cabinet), and
  fades (gain curve, equal power across a crossfade, heard through the
  engine with no click).
- Chrome: 296 checks, all passing (44 new). WebKit: 25, all passing (6 new).
- Cost on the slow test core: Keyboards 2 to 3 % a voice group, Guitars and
  Basses under 1 %, Hall Reverb 1.1 %, Tape Machine 2.9 %, the rest under
  1 %. The 16-track run is unchanged.

### Found and fixed in this round

- Overdrive, fuzz and the amp made one loud click when first switched in: the
  anti-aliased shaper began from a wrong starting value. It now starts as if
  silence had been playing. This was there since the rough-list round.
- Audio fades were straight lines, which dip in the middle of a crossfade.
  They are now a quarter sine (equal power). Long audio fades in songs made
  before sound a little fuller half way; short ones are the same to the ear.
- The Loops panel scrolled its search bar away with the list.

### Rough

- **Nobody has listened to any of this.** The checks measure pitch, decay,
  spectra, levels and timing. They cannot say that the piano is pleasant, the
  drummer grooves or a loop is a good tune. Expect some sounds and parts to
  need changing once heard.
- The new instruments are models, not recordings. The piano reads as a piano;
  it will not be mistaken for a sampled concert grand. The guitars are
  plucked-string models: good for picked and strummed parts, with no slides,
  bends or fret noise.
- The drummer has sixteen styles and one bar of groove per pattern. Swing
  only moves every second sixteenth note, so there is no shuffle, triplet,
  six-eight or jazz ride feel. In three-four it plays the first twelve steps
  of a four-four beat, which is not a real three-four beat.
- Loops are all four bars of four-four and all notes (no audio loops, by
  design: nothing here is a recording). Parts of one set fit; parts from
  different sets share the key but not the chords, so some pairs clash.
  Turning a major set minor works by steps of the scale and can sound odd.
  There is no dragging a loop onto the timeline: only Add. A loop being
  auditioned is silent while another track is soloed.
- The first loop added to an empty song sets the song's tempo to the loop's
  (it says so; undo puts it back).
- A fade on a note or beat region shapes the whole track for that stretch,
  before the effects. So two note regions on one track cannot be crossfaded
  with each other (use two tracks), and notes played live on that track
  while the song runs are shaped too. After a fade out the track stays down
  for two beats, then comes back over one.
- Fades are set with sliders in a dialog, not by dragging on the region, and
  the curve cannot be chosen. Crossfade needs the overlap made by hand.
- Pump and tempo sweeps follow the song only while it plays; stopped, they
  keep time by themselves.
- Tape Machine with wobble on delays its track by 6 ms.
- The amps are voicings of one design (filters, one or two anti-aliased
  shapers, tone stack, a cabinet as an EQ curve), not circuit models.
- The passphrase screen keeps out people who only have the link. The app's
  files stay public and hold a hash of the passphrase; someone who reads the
  code can get past it. The deploy step was not run here with a real GitHub
  secret: the hashing is checked by a unit test and a locked build was tried
  in Chrome.

### Missing

- From "more ways to mix, edit and produce": selecting several regions at
  once, dragging tracks to reorder them, a compressor keyed from another
  track, pitch correction, a chord track, groups.
- Audio loops, a drummer for three-four and six-eight, more drum kits.
- MIDI keyboards in Safari and on iPad and iPhone (see "first use").

### Not checked

- Real Safari, a real iPad or iPhone, a Windows PC, a real MIDI keyboard or
  audio interface, and how any of it sounds through speakers.
- The app as installed from Claude, after this round.

## After phase 3: keyboards that would not play

Reported: a keyboard that plays in GarageBand, and in a keyboard page in
Safari, does not play Band on the iPad, nor with the keyboard on the
computer. What kind of keyboard it is was not said.

### What was wrong in the app

- MIDI was asked for once, silently. If the browser asked for permission and
  the answer was no (or the question was missed), nothing ever said so.
- A typing keyboard was read by letter, not by place: a keyboard set to
  another alphabet played nothing.
- On a drum track most typing keys were silent (they sent notes no drum
  answers to), and with no instrument track selected no key sounded at all.

### Changed

- The Keys tab and Settings show where MIDI stands: connected (with the
  keyboard's name and a light when notes arrive), no keyboard found, refused
  (with what to do, and Try again), or not possible in this browser (with
  what is). Connecting can be retried at any time.
- Typing keys go by place on the keyboard, falling back to the letter where
  the browser gives no place. On a drum track they are the drums. With no
  instrument selected, keys and MIDI play the first instrument.
- Web MIDI supplied by an add-on or a special browser is used as found,
  including older shapes of it.

### Checked

- Chrome, with a stand-in keyboard in place of the browser's MIDI: found and
  named at start, plays, the light shows, refusal is reported and recovers,
  typing keys in the cases above. 11 checks.
- WebKit, as an iPad: a paired typing keyboard plays; with MIDI given to the
  page, the keyboard is found and plays. 2 checks.

### A guitar or bass that could not be connected

Reported with the above: the microphone worked, a bass or guitar could not be
connected to use the amps and effects.

- The list of inputs only appeared right after pressing "Turn on", and was
  gone the next time the panel was opened, so with the microphone already on
  there was no visible way to pick an interface. It is now always there while
  the input is on, and follows what is plugged in.
- There was no track made for it. Add track now has "Guitar, through an amp"
  and "Bass, through an amp": an audio track with an amp chain, the input
  turned on, and the panel for picking the device open.
- New in that panel: a Level bar (is anything arriving), "Hear yourself"
  (was "Monitor"), and an amp chooser. Hearing yourself is not switched on
  automatically, because with a microphone and loudspeakers it would howl.
- Checked in Chrome with its stand-in input: 9 checks. Not checked with a
  real interface or guitar, and not on an iPad. The delay between string and
  sound in a browser was not measured on real hardware.

### The example sound

Reported: picking another sound for a track that already has music played an
example phrase over it. The example now plays only on a track with nothing on
it yet and only while the song is stopped, and a tick in the sound list
("Play an example when I pick a sound") switches it off altogether; the
choice is remembered on the device. Three Chrome checks.

### Still true, and not fixable in the app

- Safari on iPad and iPhone gives a web page no way to see a MIDI keyboard.
  If the keyboard is a MIDI keyboard, Band in Safari on the iPad cannot hear
  it, and Chrome on an iPad is the same engine underneath. The way round is
  a browser app from the App Store that gives pages MIDI (there are free
  ones); Band uses whatever Web MIDI it finds, so it should play there, but
  this was not tried on a device. Failing that, Band would have to be wrapped
  in a small native iPad app, which was not built.
- The copy inside Claude is not allowed MIDI either.
- None of this was tried with a real keyboard, iPad or Mac.

## After phase 3: amps and effects that are easier to use

Reported: a MIDI browser app on the iPad sees the keyboard but Band inside it
does not play; guitar and bass have too few amps and effects, and the effects
are clumsy to use; fix whatever bugs can be found.

### MIDI inside an add-on browser

Not reproduced: there is no such device here. What could make a keyboard that
the browser sees stay silent in Band was closed off:

- Band listened only through a property on each keyboard; some
  implementations only send events to listeners. It now does both, and still
  plays each note once.
- Band looked for keyboards once, when MIDI was allowed, and again only when
  told of a change; some implementations fill the list a moment later and
  tell nobody. It now looks again every two seconds.
- Messages are read wherever the bytes are put.
- A "Details" button on the MIDI line (Keys tab and Settings) shows what the
  browser has, the keyboards listed, how many messages arrived and the last
  one, which track they play, and whether sound is running. If it still does
  not play, that line says where it stops.

Checked with two stand-in keyboards in Chrome and one in WebKit (15 + 1
checks), including one that only sends events and turns up late. Not checked
in the browser app itself.

### Amps and effects

- Three pedals: Distortion (four kinds, one for bass that keeps the lows
  clean), Octaver (an octave below, two below, one above), Delay (clean
  repeats, tempo, ping-pong, ducking). Four more amps (jazz combo, seventies
  stack, driven bass stack, modern bass), two more cabinets; twelve amps and
  nine cabinets in all, 30 amp settings, ten more chains.
- The effects panel now shows the path the sound takes as a row of boxes,
  from the track to the mixer. Tap a box to see that effect; tap a "+"
  between two boxes to add one exactly there. Adding opens a picker with
  every effect described in a sentence, grouped by what it is for.
- The amp opens by itself and is chosen by tapping a card that says what
  each amp is like; speakers likewise; its six knobs are laid out as on an
  amp. The Advanced view is unchanged.
- A tuner in the guitar and bass input panel: it names the note of a string
  and shows flat or sharp. Tested on synthetic strings from a bass's low E to
  a guitar's high E (within 2 cents), with an overtone louder than the note,
  and on silence and noise.

### Bugs looked for

- About 1,900 random clicks, key presses and menu choices over five songs in
  Chrome: no exception, no console error, no blank screen.
- Found by reading: a loop being tried out was silent while any track was
  soloed. Fixed.
- Found while building: the first version of the amp front called itself
  without end and blanked the screen; caught by looking, before it shipped.

### Rough

- The new pedals and amps are, like the rest, not listened to. The octaver
  follows one note at a time and stumbles on chords and on the very lowest
  bass notes.
- The tuner was not tried on a real instrument. It needs the input turned on
  and one string at a time.
- The path strip does not reorder by dragging; the grip in the list below
  still does that.

## After phase 3: downloadable apps and a Home button

Asked for: files to install Band as an ordinary app on a Mac, a PC, an iPad
and an iPhone, and a way out of a song to start another.

### Works

- **Home.** A Home button at the left of the top bar, and "All songs" in the
  File menu, stop playback, save the song and show the list of songs and the
  templates. Checked in Chrome: the song is in the list, a new one can be
  started, and the first opens again as it was left.
- **Top bar on narrow screens.** Below 1150 px it used to scroll sideways
  with no sign that there was more, which hid the Tracks / Mixer / Clips
  switch on an iPad held upright. It now wraps to a second row. Checked at
  820 px and 1024 px.
- **Mac and Windows apps.** `desktop/` is a small shell that opens the live
  Band in its own window, with its own browser engine, so Web MIDI is there
  on both. A workflow builds `Band-mac-arm64.dmg`, `Band-mac-x64.dmg` and
  `Band-Setup.exe` and puts them in the "Band apps" release. All three were
  built on GitHub's machines.
- **iPhone and iPad app.** `ios/` is a native shell round the same page with
  a bridge from the system's MIDI to the page, since Apple's browser engine
  has no Web MIDI. The workflow compiles it for the simulator and publishes
  the Xcode project as a zip.
- **Updates.** The shells hold no copy of Band. They load it from the web
  address and the service worker keeps it for offline use, so a change pushed
  to the repository reaches every installed app the next time it is opened
  online.

### Not checked

- None of the four apps was opened by me. The Mac and Windows ones were built
  but not launched: no Mac or PC here. The iOS one was compiled but never run,
  on a simulator or a device, so its MIDI bridge is untested code.
- None is signed with a paid certificate. The Mac and Windows each ask for a
  confirmation the first time; the README has the steps.

### Rough

- An iPhone or iPad cannot install an app from a file. The free way is
  through Xcode on a Mac with an Apple ID, and it has to be repeated every
  seven days. The lasting way is Apple's paid developer programme.
- The shells need the internet the first time they are opened.

## After phase 3: updates you can see, and phone-sized screens

Asked: how an installed copy is updated.

### Works

- **Updates.** The notice that a new version had arrived was a line of text
  that vanished after six seconds and had no button, and the iPhone and iPad
  app has no reload of its own, so there was no clear way to apply one there.
  It is now a bar that stays, with **Reload now** (saves the song, then
  reloads) and **Later**. Settings shows the version and has **Check for a
  new version**. A copy left open for days looks again when it comes back to
  the front. Checked in Chrome against a real second build: the bar appears,
  the song survives, the new build loads and is kept for offline use.
- **Phones.** Found while checking the bar: on a phone the tracks were hidden
  entirely, upright and sideways, because the editors kept their 340 px. On a
  phone on its side a song now opens on its tracks, and an opened editor takes
  the whole space under the top bars until it is hidden again. Upright, the
  editors start lower so two tracks stay in sight, the tab row keeps icons
  and only the open tab's word, and the menu bar fits. Choosing the last tab
  used to slide the whole app sideways; nothing can do that now. Checked at
  390 x 780 and 844 x 390 in Chrome and WebKit.

### Rough

- An upright phone is still cramped: the top bars take four rows. Sideways
  is the better way to hold it.
- The update bar was tried in Chrome only, not inside the downloaded apps.

## After phase 3: running as a Claude artifact

The build also runs inside Claude's artifact viewer, which is a sandboxed
frame, and the Claude desktop app can install an artifact as a Mac app.

### Works

| Area | State | Checked by |
| --- | --- | --- |
| Starts, plays and saves files inside Claude's viewer | Works | an emulation of the viewer: app starts, audio engine runs, Claude's save dialog appears |
| In the installed app: songs, audio and library as files in `~/Music/Band`, after one permission | Works **against a stand-in for Claude's file access, not the real desktop app** | 24 unit tests with an in-memory file system and database; 14 browser checks that drive the whole app with the stand-in |
| Songs the app already held are copied into the folder; later saves go to both | Works, same caveat | unit tests, browser |
| A song renamed in the app renames its file; a deleted one goes to the Trash | Works, same caveat | unit tests, browser |
| With the app's own storage empty, songs and their audio are listed, opened and played from the folder | Works, same caveat | browser (a fresh profile given only the folder) |
| A file restored from a backup wins over the newer copy inside the app; an edit made while the folder was unavailable is copied over when it returns | Works, same caveat | unit tests |
| Exports as plain `.wav`, `.mid` and `.band` files in the folder, shown in the Finder | Works, same caveat | browser |

### Not checked

- **Anything in the real installed app.** The file code was written from
  Claude's published description of its desktop interface and tested against
  a stand-in built from the same description. If the real thing differs, the
  app falls back to keeping songs inside itself and says so; it should not
  lose anything, but this is the least proven part of the whole project.
- The "Install Band as an app" button, the Dock icon and recording from a
  microphone there.
- Large recordings. Audio is written in 4 MB pieces, but Claude limits how
  big a file an app may read back in one go and the limit is not published.
  A long take that exceeds it would still be in the folder, and inside the
  app, but could not be re-read from the folder alone.

### Limits

- No offline start and no MIDI keyboards inside Claude (the frame forbids
  both).
- Claude asks for the file permission again after every new version of the
  app.
- The permission Claude offers is broad: it is described to the person as
  letting the app run programs and change files. Band uses it only to read
  and write inside `~/Music/Band`.
- Audio is never deleted from the folder, so `Audio` grows as you record.
- A song is its `.json` file plus the files in `Audio` it refers to. To hand
  someone a single file, use "Save a copy as file".

## Strings view, touch and pen

The Keys tab can show an instrument as strings and frets (`src/ui/Strings.tsx`, numbers in `src/core/fretboard.ts`).
Instruments got a way to be bent and pressed while a note sounds (`touch` in `src/engine/plugin.ts`).

### Works

| What | Checked by |
| --- | --- |
| Tap, strum and slide; six, four or four-in-fifths strings by instrument; octave buttons | unit tests, browser check `strings` |
| Each kind of instrument has its own strings and board: nylon, steel, twelve-string, mandolin, electric, bass, upright bass, banjo with its short string, harp, violin, cello, synth | unit tests, browser check `strings`, screenshots |
| A slide really moves the pitch on Guitars and Basses, String Machine, Synth and Sampler, and comes back in tune | unit tests (pitch measured) |
| Pen pressure to pluck strength, pen pressure to swell (String Machine, Sampler), pen lean to vibrato depth | unit tests, browser check with made-up pen events |
| iPad and iPhone sizes, both skins: no overlap, nothing cut off | screenshots |

### Not checked

- **No real Apple Pencil or iPad was used.** The pen events in the checks are made up. How much pressure a Pencil
  really reports, and how far it leans when held normally, decide whether the loudness and the vibrato feel right;
  the numbers are in `penVelocity`, `penSwell` and `penLean`.
- A pen's note starts 16 ms after it lands, because its first report carries almost no pressure. Whether that is
  felt as late has to be tried by hand.

### Rough

- ~~Slides, swells and the pen's vibrato are not recorded and are not sent to the other device in a jam.~~ They are recorded now (last section); they are still not sent live in a jam.
- The piano, electric pianos, FM synth and organ cannot bend; a slide steps through the frets on them.
- Two players side by side still get piano keys only.
- On a phone held sideways the six strings are about 28 points apart, closer than a fingertip.
- There are no chord strips or scales as in GarageBand; every fret is a semitone.
- The strings are drawn, not photographed, and the board is black in both skins (a banjo's is pale). Whether that reads
  as "real strings" on an iPad screen is a matter of taste that only Siri can judge.
- The harp has no bending and only the notes of the song's key; a note outside the key needs the piano keys.
- Which board a sound gets is read from its settings (the model of Guitars and Basses, the octave of the String
  Machine). A mandolin is told from a twelve-string by the name of the preset.

## The MUSI update (0.6.0)

New name, a dark and a light skin, and these changes:

- **Loop bar**: drag its middle to move it, its ends to resize it, tap it to turn the loop on or off.
- **Drum steps**: "Hear taps" chooses whether a step sounds when you tap it or only when the playhead reaches it.
- **Effects**: one effect is open at a time and gets the whole panel; the path strip above it selects and reorders.
- **Two players** on one device, each on their own track, recording together.
- **Drum kits**: four recorded kits, ten more synthesized ones, kits from your own files.
- **Jam**: one song open on two to five devices (see the README).

What is rough or not proven:

- The jam has only been run between two windows of one browser. The connection over the internet (PeerJS) could not be
  reached from where this was built, so it has not been run for real.
- Some networks (mobile carriers, strict company Wi-Fi) do not let two devices talk directly. There the jam
  may not connect: it then depends on the public relay that PeerJS provides, which comes with no promises.
- When two people change the same thing in the same instant, one wins. If the two songs drift apart the host's version
  replaces the guest's within a few seconds.
- The iOS and desktop shell changes (name, icon, stay awake, MIDI) were not compiled here.

### Moving sections, and more drums

- **Up / down** for a region, a track, the looped bars or the whole song. A move that would push any note or recording
  out of range does nothing and says so, so parts never drift apart.
- **Ten Showpiece kits** from six new families of synthesized drums, and three effects for drums (Stutter, Slam Room,
  Tuned Ring) with nine new one-tap chains.
- Not proven: nobody has listened to the new kits and effects yet, and nothing here was tried on a real iPad or iPhone.
  A recorded voice moved more than a few half steps sounds unnatural, because its formants move with it.

## The phone layout

A phone now gets a layout of its own (README, "On a phone"): one screen at a time behind five tabs, play and record by
the thumb when upright, a rail of tabs and one bar when on its side. An iPad and a desktop are laid out as before; the
switch is the short side of the screen (460 px or less).

Checked in headless Chrome with touch emulation at 320 x 568, 375 x 667, 390 x 780, 440 x 956 and the same on their
sides (`python3 scripts/browser_check.py small`): every bar fits, every button in the bars is at least 44 px, each tab
fills the screen, nothing scrolls the page sideways, and a tablet and a desktop are unchanged.

A second round followed the first try on a real phone ("not very comfortable", "some things don't fit"). Every screen
was tapped through again at iPhone sizes with the notch and the home bar imitated (Chrome's
`Emulation.setSafeAreaInsetsOverride`: 59 px top and 34 px bottom upright, 59 px at each side on its side), as the
installed app and as Safari with its bars showing. What that found, and what changed:

- Menus opened under the notch and ran off the bottom on its side. They are now a sheet from the bottom (upright) or a
  two-column panel beside the rail (on its side), inside the safe area, with 48 px rows.
- Six toolbars were cut off mid-word and slid sideways with nothing to show it. Toolbars now wrap, and the long ones
  (notes, beat, recording) keep one everyday row and fold the rest behind "More".
- The sound panel squeezed a three-row list above the knobs. It is now three pages: Sounds, Controls, Effects.
- The start page hid "Start a new song" below the first screen upright, and sat under the notch on its side.
- iOS zooms the page when a field with type under 16 px is tapped. Text fields are 16 px on a phone, and the page is
  held at its own size (`maximum-scale=1`; pinch-zoom of the page was already off).
- Upright, the mixer's last strip was cut off; with two tracks the whole mixer is now in view, also on an iPhone SE.

What is rough or not proven:

- **Not run on a real iPhone, nor in Safari's own engine** (WebKit could not be installed where this was written).
  The notch and the home bar were imitated in Chrome, which is close but not the same thing.
- On its side the notch is on one side only, but iOS reports the same inset for both, so a strip the width of the
  notch stays empty at the other side.
- A track's menu is longer than an upright screen and scrolls.
- Drum steps are narrower than a fingertip (about 30 px upright, 26 px on its side) so that half a bar, or a whole one,
  fits. They are as tall as before.
- Piano roll rows are 24 px on a phone (17 px elsewhere): easier to hit, still small.
- On its side, a track's sends to buses sit on a second line of its mixer row.
- Two players is not offered upright: two keyboards side by side need the width.
- The MIDI line above the keys shows only once a keyboard is connected; the rest of it is in Settings.

## Winds and brass

One instrument, twelve horns (`src/engine/instruments/winds.ts`), a playing view of its own (`src/ui/Winds.tsx`,
numbers in `src/core/winds.ts`). Two sources of sound under the same controls. With the `winds` sound pack on the
device (built by `scripts/winds_pack.py`, 516 recorded notes, about 60 MB, never part of the repository) a note is a
recording: its attack, then a looped stretch of the held note, one take at a time out of two to four by breath.
Otherwise, and where nothing was recorded, every note is a sum of harmonics whose strengths follow the breath. On top
of both: late vibrato, a pitch that is never still, slurs, scoops, falls, doits, growl and flutter.

### Works

| What | Checked by |
| --- | --- |
| In tune; brighter as well as louder when blown harder; a clarinet's missing even harmonics; a flute's plain tone; the Harmon mute's thin sound | unit tests (spectra measured) |
| Soft, tongued and accented starts; scoop; fall and doit, by setting or by a flick; slurs between overlapping notes and back again | unit tests (level and pitch measured) |
| Breath changed while a note sounds; growl and flutter; sections and chords | unit tests |
| The view: height is breath, sliding swells, sliding across slurs, a flick is a fall, choices are kept in the song, All / In key, octave buttons, piano keys one tap away | browser check `winds` |
| Valves, slide positions and woodwind fingerings shown for the sounding note | unit tests, browser check |
| iPad sizes and a phone upright and sideways: nothing off screen, strips at least 30 points wide | browser check `winds`, screenshots |
| Recorded notes: played in tune whatever pitch the file is at, on and between the recorded notes; held far past the end of the file; soft and loud takes by breath, also while a note is held; as loud as the built sound; slurs between recordings without clicks; the built sound when nothing is loaded or nothing is near | unit tests (a made-up pack of plain tones) |
| The real pack: every note within 45 cents of its name before correction and corrected after; no clicks in eleven rendered phrases; held notes stay within about 3 dB over seven seconds on most horns | measured on renders while building; not a kept test, since the recordings are not in the repository |
| The pack is offered in the Keys tab, comes in from a zip, and is then what is heard | browser check `winds` (a made-up pack) |
| Pitch wheel bends held notes (any instrument that can bend); modulation wheel is the horn's own vibrato | by reading only |

### Not checked

- **Nobody has listened to it.** Not the built sound and not the recorded one: loops, levels and tuning were set by
  measurement, not by ear. A recorded note that sounds wrong (a loop that wobbles, a take that sticks out) is fixed in
  `scripts/winds_pack.py`, and the pack is built again.
- The 60 MB pack was brought into desktop Chrome only (2 s). An iPad has to unpack it in memory; whether Safari
  manages has not been tried.
- No real iPad, iPhone, Pencil or MIDI keyboard was used. The flick speed for a fall (`flickEnd`) and the height to
  breath curve (`heightVelocity`) are guesses.

### Rough

- The recordings are orchestral and study takes, not a jazz soloist: single held notes, cleanly played. What makes a
  line sound like a person (how one note leans into the next, half-valves, a real growl) is still imitated on top.
- Recorded sparsely: the Harmon and straight mutes and the open trumpet have a note every three to five semitones
  in two takes, so most notes are a neighbour shifted in pitch. The saxes have every semitone.
- Not recorded at all, and done with a filter or by borrowing: flugelhorn, cup mute, mutes on trombone. A stopped
  horn stands in for every mute on the French horn.
- Vibrato on a recording is the pitch moved, not a player's vibrato; growl and flutter are tremors laid over it.
- When the breath grows past what a take was played with, the next take fades in under it over a twentieth of a
  second. Two takes are never held together (their pitches beat), so a slow swell has a seam in it.
- Slurs faster than about 40 ms between different recordings can click: a voice has room for two, not three.
- ~~Breath changes, bends and flicked falls are live only: they are not recorded and not sent in a jam.~~ They are recorded now (last section); they are still not sent live in a jam.
- Start, end and tone are settings of the whole track, not of single notes, so one recorded line cannot mix scoops
  and plain starts (except by how hard and how joined the notes are played).
- The fingerings are the basic ones (no alternates, a simplified low end for the woodwinds). The pictures are
  drawn flat and lie on their side.
- Two players side by side still get piano keys only.
- On V8 the sound code allocates a little memory per voice and block (about 16 bytes); the cause was not found.


## Clean horns, packs that arrive by themselves, quiet drums, takes (0.7.0)

Asked for after playing the winds and the Fun box on an iPad: less hiss, the recordings without bringing zips in,
a more comfortable way to choose sounds, drums that are not all drum machines, a playhead that can be moved, and
recording that does not punish letting go late.

### Works

| What | Checked by |
| --- | --- |
| Winds, built sound: no hiss at all with Breath at nothing; as it comes, the hiss is 40 to 55 dB under the tone (it was 17 to 35 dB, and 3 dB on the flute); Breath turned up and the Breathy tone are as airy as before | unit test `is clean unless breath is asked for`; measured on every horn |
| Winds, recordings: hiss between the harmonics taken out when the pack is built (`clean` in `scripts/winds_pack.py`), 6 to 10 dB less on every horn and mute, the tone itself within 0.35 dB | measured on the built pack against the pack before; not a kept test, the recordings are not on `main` |
| Breath adds air to recorded notes too, so there is one control for both sources | by reading; unit tests of recorded notes still pass |
| The knob called Human is called Loose | browser check `winds` |
| Packs from the app's own address: the catalogue is read, a pack is known by its list, each recording is fetched the first time it is played and kept; a later version replaces an earlier one; nothing is fetched twice; with no network the built sound plays and the recording is asked for again later | unit tests `packs from the shelf on the web`; a run in Chrome against a build with the packs beside it (52 trumpet notes in under a second, none on the second visit) |
| The packs themselves: 516 wind notes (57 MB) and 258 Fun takes (22 MB) on the `sound-packs` branch, copied beside the app by the deploy; not precached | the deploy step has not run yet: it runs when this is merged |
| Settings, Recorded sounds: what there is, "Keep all of it on this device", who recorded what | a run in Chrome |
| The sound browser: every sound of the instrument as tiles over the tracks, by kind, opened from the name of the sound in the Sound and Keys tabs; the panel under it stays live; Escape and Done close it | a run in Chrome at 1180x820 and 820x1180, screenshots |
| The sounds list in the Sound tab stands in columns with whole names (twelve in view where there were three) | screenshots |
| A button that makes the editors tall and small again | by eye |
| Thirty drummer styles in four kinds (Band, Quiet, Beats, World); a style brings its kit unless the player chose one; softly played is properly soft (hardest hit 34 of 127 at nothing, it was 52) | unit tests; browser check `more`; peaks measured: the quiet styles 6 to 10 dB under Rock |
| Three more recorded kits: Brushes, Quiet Brushes (the same jazz kit played softly), Coffee House | they load and sound in Chrome; cut by `scripts/make_brush_kits.py` |
| The playhead has a handle; the bar numbers move it, at a touch and while dragging; only the strip under them draws a loop; a finger has to travel 12 points before a tap on the loop strip becomes a drag | a run in Chrome with touch on |
| Recording over a recording: both kept as takes of one region (sound and notes), or the new one in its place, or added; the passes of a loop are takes of their own for notes too; takes made at different times keep their own file, level and place | unit tests `recording over something that is there`; a run in Chrome for notes |
| A recording that stops by itself where the loop ends: on the sample, nothing recorded past it, a held note ends there, the playhead goes back to the start of the loop | unit test with the engine; a run in Chrome |
| A sound of one's own saved with its files as one `.musipack.zip`, and opened on another device | unit tests of the format; the two ends were not run against each other in a browser |

### Not checked

- **Nobody has listened to any of it.** The hiss was measured, not heard. Whether the cleaned recordings sound
  natural, whether 15 dB is the right amount, and whether the brushes sit well in a song are for ears.
- No real iPad: the handle of the playhead, the browser of sounds and the fetching of packs over a real network
  were tried in desktop Chrome with touch switched on.
- Fetching a pack in Safari, and how an iPad's storage takes 80 MB of recordings.
- Takes of sound recorded at different times were tested as data only: no microphone was used.
- The Fun pack was built as before; its recordings were not cleaned or listened to.

### Rough

- A take of notes is the whole region as it was. Recording over the second half of a region and then picking the
  earlier take brings back the whole earlier region, not only that half.
- ~~A region of notes keeps at most eight takes; older ones are dropped without a word.~~ Fixed, see the last section.
- With "replace", the old sound is cut away where the new one lies and is gone from the track (undo brings it back).
- The engine stops a recording at the end of the loop only when recording began inside the loop.
- ~~The drummer changes the kit only while the kit is the one a track came with or one the drummer chose. A kit
  whose knobs were turned, but which still has its name, is taken for the drummer's and replaced.~~ Fixed, see the last section.
- ~~Styles are written for four beats in a bar. In three they play their first twelve steps, as before.~~ Fixed, see the last section.
- The catalogue lists premium packs and packs of whole instruments, and nothing installs either from a shelf yet.
  `docs/PACKS.md` says what is there and what a library of shared or sold packs needs.
- The sound browser is not on a phone: there the sounds already have a screen of their own.
- The copy of MUSI inside Claude cannot fetch from a shelf: there the zips are still brought in by hand.


## Bug sweep after 0.7.0

A read through the code of 0.7.0 and what it touches, with the hours spent on what an iPad player would hit first:
recording, takes, saving, packs. No feature was added and nothing looks different. The tests named here failed before
their fix and pass after it, except where it says otherwise.

### Found and fixed

Recording and takes (`tests/recording.test.ts` runs the real host against the real engine; `tests/takes.test.ts`)

| What you would have seen | Cause | Test |
| --- | --- | --- |
| Count-in on, playhead at the end of the loop, Record: it counts in and never records | the loop jumped back during the count-in, so the place to begin was never reached | `with a count-in and the playhead at the end of the loop` |
| Looping, a part first played in the second round lands in the wrong place | rounds were counted from where recording began, not from the loop | `a part first played in the second pass` |
| Loop switched on or off while recording: notes gone, or a voice cut into takes that are not takes | the loop was looked at once, when recording began | `the loop switched on while notes…`, `…switched off while a voice…`, `…each pass is a take` |
| Notes played along with the count-in turn up in the recording | nothing told them from the recording | `played only while it counted in` |
| Record pressed again at once: the beginning of the second recording is missing | the first was still being saved and its place was emptied afterwards | `recording again while the last recording is still being saved` |
| Playhead moved while recording: everything after it lies in the wrong place | the recording did not know the song had jumped | `the playhead moved while a voice…`, `…moved back while notes…` |
| Playhead dragged while recording: a trail of scraps on the track | every step of the drag was a recording of its own | browser `fingers` |
| Replace, begun before a region: the old notes stay under the new ones | only regions that began inside were looked at | `replace, begun before a region of notes`, `replace: a region that begins a hair before` |
| A region with takes was moved, trimmed, looped out or moved up in pitch: picking another take puts it out of time, at the wrong pitch, or without its loop | a take kept its own place and length, and the change was made to the one playing only | five tests in `takes.test.ts` |
| A region with note takes is split, or moved up: the takes not playing are lost from one half, or stay at the old pitch | only the playing take was split or moved | `split: each half has its own half`, `the take that is not playing goes along` |
| Notes recorded over a later round of a looped region are silent; a long note reaching in is erased whole | they were written past the end of the round; erasing knew only whole notes | `notes played over a later round`, `a long note that only reaches into` |
| After a phone call or an unplugged interface, Record records silence | the ended input was kept | `an input that has gone` |
| The microphone cannot be opened and the message does not say why; when sound fails to start once, it stays silent until the app is closed | one message for every reason; the failed start was remembered | `says why`, `when it fails once` |

Sound

| What you would have seen | Cause | Test |
| --- | --- | --- |
| A click when a recording is stopped, when the playhead is moved, when the loop goes round, when a recording repeats, when a clip of sound goes round or is stopped, when a region is deleted while playing | the sound was cut from one sample to the next. The step is now spread over a few thousandths of a second; what is not cut is untouched | `tests/declick.test.ts` (seven) |

Saving, files and packs (`tests/storage.test.ts`, `tests/export.test.ts`)

| What you would have seen | Cause | Test |
| --- | --- | --- |
| Device nearly full: a recording is an empty region the next day | the file was begun, could not be written, and the empty file counted as saved | three tests |
| Device full, then room again: the song is not saved until it is edited again; "Saved" said when it was not | the failure was forgotten | `a store that is full says so` |
| After iPadOS closed the storage behind the app, nothing saves any more | the closed connection was used for ever | `goes on after the system closed the database` |
| Another song opened quickly: the last edit of the first is gone | it was not waited for | two tests |
| A new version arrives while the app is open: parts of the open page do not load | the files of the old version were cleared at once | `a page still open on the version before` |
| "Keep all of it on this device" counts recordings that were not kept | it counted what was fetched | `counts what is really on the device` |
| Export begun just after opening a song: recordings are missing from the mix, without a word | it did not wait for them | two tests |
| Export that cannot be written: a bar that never moves | the failure went nowhere | `a file that cannot be written` |

On screen (browser checks `sweep` and `fingers`, new)

| What you would have seen | Cause |
| --- | --- |
| The playhead's handle, where the loop begins (so in most songs, at bar 1), moves the start of the loop instead | the end of the loop reached up over the lower half of the handle |
| Tempo typed as 92,5 is ignored. The number pad of an iPhone set to Estonian, German or French has only a comma | only a point was understood |
| The tempo of a recording cannot be typed over | "9" is not a tempo, so it was put back before the "5" came |
| Two thumbs on the drum grid: a step does not switch off | one finger's step was forgotten when the other came down |
| A key struck again with a second finger before the first is up goes silent | the first finger ended the note of both |
| A drag the iPad takes away (a palm, a swipe from the edge): the next move and that one undo together; the edge of the editors follows the mouse by itself | the end of the drag was not dealt with |
| The three dots of a track are hard to hit with a finger (28 by 24) | they now answer on 46 by about 38, and look the same |
| Windows, German or French keyboard: some piano keys switch the metronome or the octave instead | shortcuts went by the letter, the piano by the place of the key |
| Enter presses the last button clicked, instead of going back to the start; Escape in a question is not Cancel; Delete reaches the region behind a question | the keys were not kept to what is on top |
| The big sound browser covers the mixer, or is open in the next song; Escape closes it from under a dialog | it was open whatever was shown |
| The drummer: ticking "The style picks the kit" writes a new beat over one changed by hand, or cannot be ticked | the box ran the whole drummer |
| A broken zip, a sound or a file that cannot be kept, a song left that could not be saved: no word, or the wrong one | the failure was dropped, or called something else |
| Tracks from a sound pack stand under the buses | they were put at the end |
| Windows: the right button on an automation lane draws a point | every button drew |

Fixed without a test, because they need a disk that fails at one exact moment or a second device: a jam recording that
arrives when there is no room; a drummer pad whose touch is taken away; the message for a song in the list that
cannot be read or deleted; an update that waits for the song to be saved; a song file too big for memory; the drawing
of a recording while it is made, over several rounds.

### Found, not fixed

- Recordings of deleted songs and regions stay on the device for good. Clearing them safely means looking through
  every song, every undo step and the jam; a mistake there deletes a recording.
- ~~A tempo changed in the middle of a recording is not followed: the recording is placed by the tempo at its end.~~ The tempo now stays put while recording.
- A recording that is missing from the device is looked for again after every edit. It costs a little time, no sound.
- ~~If the list of packs cannot be fetched when the app opens, it is not asked for again until the app is opened again.~~ Fixed, see the last section.
- A track armed within the last moment before the loop goes round can miss that one round.
- ~~In 2/8 the drummer writes two bars where it means one: a pattern has at least eight steps.~~ Fixed, see the last section.
- Smaller than 44 points: the name of a sound in a track's header (22 high, there is no room between it and the
  buttons), the kinds of sound and Piano / Strings (38 and 40 high), and on a phone the drum steps and pattern
  letters (26 to 40 wide, chosen so that half a bar fits). Making them bigger changes the layout.

### Needs a decision

All five were settled afterwards: the first stays as it is, the others are in the last section.

- **Another track selected while recording** ends the recording on the first one, because selecting a track arms it.
  Should a recording go on until Stop?
- **Recording over two regions** with "takes": the new one becomes a take of one of them, and the other sounds along
  with it. The same when it covers less than half of a region.
- **Fades stay on the region** when another take is picked. A fade made for one take may not suit the next.
- **A drum loop from the library** brings its kit, and the drummer then takes that kit for one you chose and does not
  change it with the style.
- **The name of the song on an iPad lying down** shows two letters ("SY…"): the bar is full. Something else would have
  to give way.

### Looked at and found sound

- A voice and keys recorded at the same time, with takes, replace and add, with the loop off, round and once, the
  tempo changed and a region faded in between: both in place, and undo and redo pass through every state (nine tests).
- All 42 instruments and effects at the ends of their knobs, knobs jumping, very slow and very fast tempo, keys from
  all over the keyboard: no broken numbers, nothing running away (a throwaway run, not a kept test; the sampler had no
  sound in it). Notes that hang after stop, loop, edit, panic or pedal: by reading, and the older tests.
- The ready-made songs of four earlier versions, back to the first: they open, play, and go out as MIDI (also a
  throwaway run). No song saved by a person was at hand.
- The drummer in 3/4, 6/8, 7/8, 12/8 and 5/4: the order fits the region (a throwaway run). That an old song with a kit
  of its own keeps it: by reading.
- The ruler: a tap lands under the finger with snap off and on, zoomed all the way in and out, scrolled.
- Packs: nothing is fetched twice, two tracks on one pack, switching horns quickly, a version change with a song open
  (by reading, and the older tests).
- Export, the song file, the folder and the jam all take the files of takes that are not playing (by reading).
- Nothing off screen, no page wider or taller than the screen, at the sizes below.

### What was run where

| | |
| --- | --- |
| Run in Chrome on Linux, with touch | iPad 1180x820 and 820x1180, iPhone 390x844 and 844x390, Android 412x915 and 360x800: every screen opened and measured; the gestures of `fingers` at 1180x820 |
| Run in Chrome on Linux, mouse and typing keyboard | PC sizes 1366x768 and 1280x720; `sweep` and all the older browser checks |
| Only read for | Windows itself, Edge (the same engine as Chrome), a real Android phone |
| Not run at all | Safari and Firefox. Neither engine can be installed where this was done, so `scripts/webkit_check.py` did not run either; what differs in them was looked for in the code only |

Nobody has listened: clicks were measured, not heard. No real microphone, interface, MIDI keyboard, phone call or full
disk was used; those were imitated.


## Rough edges after the bug sweep

The lists of rough points above, gone through again for the ones that were most like mistakes, and the four open
questions of the bug sweep that were for changing something. Songs saved before open as they did; what is new in the file is
only written where it is used.

### What changed

| What you would have noticed | Now | Checked by |
| --- | --- | --- |
| A stereo sound through the amp came out in the middle | the amp plays the two sides apart. One side alone costs what it did; two different sides cost up to twice as much | `effects2.test.ts` |
| Safari hands a mono microphone over as two inputs, the second silent: the recording was half as loud as it should be, or on the left only | an input that has been silent to the last bit for a second is left out | `level.test.ts` |
| With input 2 chosen, and a browser that delivers only one, silence and no reason | the Sound tab says that nothing arrives at input 2 | `recording.test.ts` |
| Slides, bends, swells, breath and flicks were heard while playing and gone from the recording | they are kept in the note, drawn in it as a line, moved and copied with it, and can be taken out from the note's menu | `hand.test.ts`, `recording.test.ts` |
| Recorded notes were moved early by the delay of the microphone too | only by the delay of what was heard | `recording.test.ts` |
| Recording over two regions as takes: the second sounded along | each region gets its own part of the recording as a take | `takes.test.ts`, browser `rough` |
| A few bars recorded again in the middle of a long take either lay on top of it or silenced the rest | the long one is cut there: the new bars are a take, and what is before and after still plays | the same |
| A fade made for one take was used for all | each take has its own | `takes.test.ts` |
| Splitting a region threw its takes away | each half keeps its half of every take, so the best of both can be picked | `takes.test.ts` |
| Notes recorded over two regions all went into the first | each goes where it was played; more than eight takes are kept | `takes.test.ts` |
| A looped recording, or a beat, that was split in the middle of a round played the wrong thing after the cut | it goes on from the same place. The same for a looped recording whose start is dragged | `split.test.ts` |
| The tempo changed while recording put the recording out of time | it stays, and a message says so. The first loop added to a song while recording leaves tempo and loop alone too | browser `rough` |
| The drummer in 3/4 and 6/8 played a cut-off bar of four | 3/4 has a last beat that leads on; 6/8, 9/8 and 12/8 are counted in threes with the snare in its place, and the step grid is shaded that way. 3/8, 2/8 and very long bars stay with the bar lines | `drummer.test.ts`, browser `rough` |
| The drummer replaced a kit whose knobs had been turned, and never replaced one a loop had brought | a kit you picked or changed is yours; one that came with a loop is the drummer's | `drummer.test.ts`, `loops.test.ts` |
| The song's name on an iPad on its side: two letters | seven or eight; the buttons keep their order and height | browser `rough` |
| Automation of an effect that was taken off stayed as "(removed)" | it goes with the effect | `ops.test.ts` |
| Opened with no network, the packs were not looked for again | they are, when the network or the player comes back | `pack.test.ts` |

### What to know about songs that exist

- A stereo sound through an amp is wider than it was. A mono sound is the same to the sample.
- New voice recordings in Safari can be up to twice as loud (6 dB) as older ones in the same song.
- Notes recorded before have no slides in them; those were never written down.
- A drummer part in 3/4 or 6/8 stays as it was until something about the drummer is changed.

### Not checked

- Nothing was heard, and no iPad, iPhone or Mac was used. That Safari gives a mono microphone a silent second input,
  and only the first input of an interface, is from WebKit's own bug list
  ([281978](https://bugs.webkit.org/show_bug.cgi?id=281978), [210231](https://bugs.webkit.org/show_bug.cgi?id=210231)),
  not from a device. The level was tried with a made-up microphone.
- How the drummer's 3/4 and 6/8 feel: read from the grids, not listened to.

### Found, not fixed

- Recording in true stereo, or from input 2 of an interface, in Safari: the browser does not hand it over.
- Slides and swells are not in an exported MIDI file, and are not sent live to the other device in a jam. The notes
  they belong to are, and once recorded they come along with the song.
- Where a recording is cut between two regions there is a fade of a few thousandths of a second at the cut.
- With notes, a take is still the whole region as it was, also when only a part was played again.
- Loops from the library keep their length of four beats to a bar in songs that are not in four.
