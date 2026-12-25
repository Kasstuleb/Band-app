# Band

A music production app that runs in the browser: instruments, a drum machine,
recording, effects, a mixer and a clip launcher, in one page that installs
like an app and keeps working with no connection. No backend, no accounts:
songs and recordings stay on your device.

- Works in desktop Chrome and Edge (Windows, Mac) and in Safari on iPad.
- Every built-in sound is synthesized in the browser. The app ships no
  samples; the sampler plays your own recordings and files.
- MIT licence.

## What is in it

- **Instruments:** analog-style polysynth, six-operator FM synth, drawbar
  organ with rotating speaker, string machine, drum machine with a step
  sequencer, and a sampler that slices and maps your own audio.
- **Recording:** microphone or audio interface, with a live waveform, latency
  compensation, trim, split, fades, loop and gain. Record with the loop on
  and every pass is kept as a take. Recordings follow the song's tempo
  without changing pitch, and so can any audio file once you say its tempo.
- **Effects:** EQ, compressor, gate, limiter, de-esser, chorus, phaser,
  flanger, tremolo, doubler, tape delay, plate and spring reverb, overdrive,
  fuzz, bitcrusher, a guitar and bass amp with cabinets, and one-click chains
  for vocals, guitar, bass and drums.
- **Arranging:** timeline with regions, piano roll, automation lanes for any
  parameter (draw them, or switch on "Record moves" and turn the knob while
  the song plays), sends and buses, and a clip launcher for jamming with
  loops; press Record there and the jam is written to the timeline.
- **Like a desktop app:** a menu bar (File, Edit, Track, Region, Transport,
  View, Help), right-click menus everywhere (press and hold on a touch
  screen), a label with name and key when the mouse rests on a button, copy,
  cut, paste, undo and redo, and its own window and Dock icon once installed.
- **Files:** songs as one `.band` file, WAV mixdown and stems, MIDI files in
  and out, and your own presets, kits, effect chains and templates as files.
- **Playing:** MIDI keyboards and controllers (with MIDI learn) where the
  browser has Web MIDI, the computer keyboard, and on-screen keys and pads
  everywhere.

Every control has a Simple view with a few big knobs and an Advanced view with
everything.

## Install it as an app

Open **<https://kasstuleb.github.io/Band-app/>** once while online. After that
first visit it starts offline. (A fork has its own address, shown under
**Settings → Pages**.)

**Mac or Windows, Chrome or Edge**

1. Open the page.
2. Click the install icon at the right end of the address bar (a screen with a
   down arrow), or open the browser menu and choose **Cast, save and share →
   Install page as app** (Chrome) or **Apps → Install this site as an app**
   (Edge).
3. Band now has its own window and an icon in the Dock, Launchpad or Start
   menu.

**Mac, Safari** (macOS 14 Sonoma or later)

1. Open the page.
2. **File → Add to Dock**.

Safari cannot see MIDI keyboards, as a page or from the Dock. To play Band
from a MIDI keyboard on a Mac, use Chrome or Edge. Everything else works in
Safari, and the computer keyboard plays notes (A W S E D F …).

**iPad**

1. Open the page in Safari.
2. Tap **Share**, then **Add to Home Screen**.
3. Start Band from the new icon. Web MIDI is not available on iPad, so use the
   on-screen keys and pads (or a Bluetooth keyboard for the typing-keys piano).

Your songs are stored by the browser for that address. Use **Menu → Save a
copy as file** to keep backups or move a song to another device.

## As an app inside Claude

The same build also runs as a Claude artifact, and the Claude desktop app can
install an artifact as an app with its own window and Dock icon. Band notices
when it is running there and adapts.

**In the installed app** Band can keep your music as ordinary files. Click
**Keep my songs in a folder on this Mac** on the start screen (or in
Settings). Claude asks once whether Band may use files on the computer; Band
only reads and writes inside `~/Music/Band`:

```
Music/Band/
  Songs/      one .json file per song
  Audio/      recordings and audio files the songs use
  Library/    your presets, effect chains and templates
  Exports/    WAV, MIDI and song files you export, as plain files
```

Songs already in the app are copied there. From then on every save goes to
the file as well, a deleted song goes to the Trash, and a file you restore
from a backup is picked up the next time the app starts. Claude asks for the
permission again after each new version of the app; until you answer, songs
are kept inside the app and copied over afterwards.

**Limits inside Claude, installed or not:**

- It does not start offline, and MIDI keyboards cannot be used.
- Without the folder, songs are stored by Claude's viewer and are not
  guaranteed to last, and exported WAV and MIDI files arrive inside a zip.

The GitHub Pages install has none of these limits.

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or later.

```sh
git clone https://github.com/<user>/<repo>.git
cd <repo>
npm install
npm run dev        # development server with hot reload
npm run build      # static build in ./dist
npm run preview    # serve the build locally
```

The build is fully static and uses only relative URLs, so `dist/` can be
dropped into any folder of any web server. `node scripts/serve.mjs 8080
/any/sub/path/` serves it from a sub-path to prove the point.

A page must be served over `https://` or from `localhost` for audio worklets,
offline support and microphone access to work. Opening `index.html` straight
from disk will not work.

## Put it on GitHub Pages

This repository is live at <https://kasstuleb.github.io/Band-app/>.

For a fork or a copy:

1. Push the repository to GitHub.
2. Every push to `main` runs `.github/workflows/deploy.yml`: it runs the
   tests, builds, and publishes `dist/` to a branch called `gh-pages`.
3. GitHub serves that branch at `https://<user>.github.io/<repo>/`. If the
   address shows nothing after a few minutes, open **Settings → Pages** and
   choose **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`.

## Checks

```sh
npm test               # unit tests: timing, scheduling, instruments, effects, MIDI files, edits
npm run bench          # CPU cost and garbage per plugin, 16-track engine run
npm run check:browser  # end-to-end run in headless Chrome (needs Python + Playwright)
python3 scripts/webkit_check.py   # a shorter run in WebKit, the engine behind Safari
                                  # (first: python3 -m playwright install webkit)
```

The browser run needs `pip install playwright` and a Chrome binary; set
`CHROME=/path/to/chrome` if it is not at `/usr/bin/google-chrome`. On a Mac:

```sh
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run check:browser
```

## How it is built

- TypeScript, React, Vite.
- One audio engine written as plain TypeScript (`src/engine`). The same class
  runs in an AudioWorklet for playback, in a Worker for export, and in Node
  for tests. The sequencer lives inside the engine, so note timing is
  sample-accurate and independent of the UI thread.
- Every instrument and effect implements one plugin interface
  (`src/engine/plugin.ts`): a descriptor with parameters and presets, and a
  DSP factory. The UI for a plugin is generated from its descriptor. To add a
  module, write the file and add it to `src/engine/registry.ts`.
- Projects are plain JSON in IndexedDB; recordings go to the origin-private
  file system where the browser allows writing it, IndexedDB otherwise.
- A hand-written service worker precaches the whole build.

See [PLAN.md](PLAN.md) for the architecture and [REPORT.md](REPORT.md) for what
works, what is rough and what is missing.

## Licence and credits

MIT, see [LICENSE](LICENSE).

The interface typeface is [Bricolage Grotesque](https://github.com/ateliertriay/bricolage),
SIL Open Font License 1.1, bundled through `@fontsource-variable/bricolage-grotesque`.
Runtime dependencies: React, Immer, fflate (all MIT).
