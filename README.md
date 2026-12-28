# MUSI

(Called Band until version 0.6. The address, the repository and your songs are the same as before.)

A music production app that runs in the browser: instruments, a drum machine,
recording, effects, a mixer and a clip launcher, in one page that installs
like an app and keeps working with no connection. No backend, no accounts:
songs and recordings stay on your device.

- Works in desktop Chrome and Edge (Windows, Mac) and in Safari on iPad.
- The instruments are synthesized in the browser. The only recordings the app
  ships are four small drum kits of public-domain samples (2.4 MB, see
  `public/kits/CREDITS.txt`); the sampler starts with a string sound of its own and
  plays your recordings and files.
- MIT licence.

## What is in it

- **Fun:** a box of 110 sound effects: horns and party blowers, comedy sounds,
  cartoon voices, body noises, farm, zoo and wild animals, crashes, and rain,
  wind and fire that last as long as a pad is held. Each on a pad of its own
  and never the same twice, or one sound spread over the keys to play a tune
  with (a cat piano, a fart organ). The Cartoon Voice effect turns a recorded
  voice into a chipmunk, a duck or a giant.
  Nearly all of them are real recordings, with several takes of most. The app
  fetches a recording from its own web address the first time a pad plays it
  and keeps it on the device; until one has arrived, and where there is no
  network, it makes the sound itself. `scripts/make_fun_pack.py` builds the
  pack from freely licensed collections, and Settings names every author.
- **Instruments:** keyboards (grand and upright pianos, tine and reed
  electric pianos, clavichord, harpsichord, vibraphone, marimba and other
  mallets), guitars and basses (nylon, steel-string, twelve-string, electric,
  fingered, picked and upright bass, harp, banjo), analog-style polysynth,
  six-operator FM synth, drawbar organ with rotating speaker, string machine,
  winds and brass (trumpet with mutes, flugelhorn, trombone, French horn, four
  saxophones, flute, clarinet, oboe, bassoon, and sections of them),
  drum machine with a step sequencer, and a sampler that slices and maps your
  own audio. All of them are synthesized or modelled, except the horns and
  the brushes kits, which play recordings of real ones.
- **A drummer:** pick one of thirty styles (a band's drummer, quiet playing
  with brushes and rim clicks, programmed beats, rhythms from elsewhere),
  slide a pad between simple and complex and between soft and loud, say how
  often to fill, and it writes the beat: four patterns and the order they
  play in, which you can then change by hand in the grid. Each style brings
  the kit it sounds right on, unless you chose a kit yourself.
- **Loops:** more than sixty ready-made parts (drums, bass, chords and tunes)
  in twelve sets whose parts fit together. They are notes and drum patterns,
  not recordings, so they follow the song's tempo and key, play on any sound,
  and can be edited once added. Listen first, then add one part or a whole
  set.
- **Recording:** microphone or audio interface, with a live waveform, latency
  compensation, trim, split, fades, loop and gain. Record with the loop on
  and every pass is kept as a take; record over something and both are kept
  as takes of one region (or the new one replaces the old, or is added to
  it: the arrow beside Record chooses). Record a few bars again in
  the middle of a take and only those get a new one; split a region and
  each part keeps its own takes. A recording can stop by itself where
  the loop ends. Recordings follow the song's tempo
  without changing pitch, and so can any audio file once you say its tempo.
- **Effects:** a guitar and bass amp with twelve amps and nine cabinets,
  overdrive, distortion, fuzz, octaver, filter and wah, compressor, gate,
  limiter, de-esser, transient shaper, pump (ducks on the beat, in time with
  the song), stereo tool, EQ, chorus, phaser, flanger, tremolo, doubler,
  clean delay, tape delay, plate, spring and hall reverb, bitcrusher, tape
  machine, three made for drums (Stutter, Slam Room, Tuned Ring), and
  one-click chains for vocals, guitar, bass, drums, keys and the
  whole mix. The Effects tab shows the path the sound takes as a row of
  boxes; "+" adds an effect at that point from a picker that says what each
  one does. There is a tuner for whatever is plugged in.
- **Mixing a region:** every region has its own volume, a fade in and a fade
  out (the Fades button, or right-click a region). Overlap two regions and
  Crossfade blends one into the other with the loudness kept even. For
  volume that changes anywhere along a track, draw it as a line under the
  track.
- **Arranging:** timeline with regions, piano roll, automation lanes for any
  parameter (draw them, or switch on "Record moves" and turn the knob while
  the song plays), sends and buses, and a clip launcher for jamming with
  loops; press Record there and the jam is written to the timeline.
- **Like a desktop app:** a menu bar (File, Edit, Track, Region, Transport,
  View, Help), right-click menus everywhere (press and hold on a touch
  screen), a label with name and key when the mouse rests on a button, copy,
  cut, paste, undo and redo, and its own window and Dock icon once installed.
- **Files:** songs as one `.musi` file (older `.band` files still open), WAV mixdown and stems, MIDI files in
  and out, and your own presets, kits, effect chains and templates as files.
- **Playing:** MIDI keyboards and controllers (with MIDI learn) where the
  browser has Web MIDI, the computer keyboard, and on-screen keys and pads
  everywhere.

Every control has a Simple view with a few big knobs and an Advanced view with
everything.

## Updates

Nobody downloads MUSI a second time. Every copy (the web page, the page added
to a home screen, and the downloaded Mac, Windows, iPhone and iPad apps) loads
MUSI from the web address and keeps it on the device for offline use. Each
time it is opened online it looks for a newer build and fetches it in the
background. When one has arrived, a bar in the bottom corner says "A new
version of MUSI is ready" with a **Reload now** button: the song is saved
first, then the new version loads. **Later** puts the bar away; the new
version is then used the next time MUSI is opened.

**Settings → Version** (in the File menu, or under the menu button on a touch
screen) shows which version a device has and has a **Check for a new
version** button, for asking at once.

The one exception is a change to the window round MUSI in a downloaded app
(its icon, permissions or the MIDI bridge on iPhone and iPad). That needs the
new file from the Releases page, or pressing Play again in Xcode. The copy
installed from Claude is updated from Claude: close it and open it again.

## Several songs

MUSI keeps as many songs as you like on the device. The **Home** button at the
left of the top bar (or **File → All songs**) leaves the song you are in,
which is saved first, and shows the list of your songs next to the templates:
start a new one, open another, or delete one. A song is renamed by typing in
its name in the top bar. **File → Save a copy as file** writes a song to a
file, to keep or to open on another device.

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
3. MUSI now has its own window and an icon in the Dock, Launchpad or Start
   menu.

**Mac, Safari** (macOS 14 Sonoma or later)

1. Open the page.
2. **File → Add to Dock**.

Safari cannot see MIDI keyboards, as a page or from the Dock. To play MUSI
from a MIDI keyboard on a Mac, use Chrome or Edge. Everything else works in
Safari, and the computer keyboard plays notes (A W S E D F …).

**iPad**

1. Open the page in Safari.
2. Tap **Share**, then **Add to Home Screen**.
3. Start MUSI from the new icon. Safari on iPad and iPhone gives web pages no
   way to see a MIDI keyboard, so play with the keys on screen or with a
   typing keyboard paired to the iPad (A S D F G H J K are the white keys; on
   a drum track they are the drums).

Your songs are stored by the browser for that address. Use **Menu → Save a
copy as file** to keep backups or move a song to another device.

## As an app inside Claude

The same build also runs as a Claude artifact, and the Claude desktop app can
install an artifact as an app with its own window and Dock icon. MUSI notices
when it is running there and adapts.

**In the installed app** MUSI can keep your music as ordinary files. Click
**Keep my songs in a folder on this Mac** on the start screen (or in
Settings). Claude asks once whether MUSI may use files on the computer; MUSI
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

## MUSI as a downloaded app

The files are on the repository's **Releases** page, under "MUSI apps":
<https://github.com/Kasstuleb/Band-app/releases/tag/apps>. Each app is a
window round the same MUSI that is on the web. It fetches MUSI the first time
it is opened, keeps it for offline use, and picks up new versions by itself,
so an installed app never has to be downloaded again when MUSI changes. Songs
are kept inside each app, separately from the browser's.

None of these is signed with a paid Apple or Microsoft certificate, so each
system asks for a confirmation once.

**Mac** (`MUSI-mac-arm64.dmg` for Macs with Apple's own chips, `x64` for
older Intel Macs)

1. Open the .dmg and drag MUSI to Applications.
2. Open MUSI. The Mac says it cannot check it. Close that message.
3. Open **System Settings → Privacy & Security**, scroll down to "MUSI was
   blocked", and click **Open Anyway**. This is needed only once.
4. MIDI keyboards work as soon as they are plugged in. A Bluetooth keyboard
   is connected first in the Mac's **Audio MIDI Setup** app.

**Windows** (`MUSI-Setup.exe`)

1. Run it. Windows shows "Windows protected your PC": click **More info**,
   then **Run anyway**.
2. MUSI installs and opens, and is in the Start menu from then on.

**iPhone and iPad** (`MUSI-iOS-Xcode-project.zip`)

Apple does not allow apps on an iPhone or iPad from a downloaded file. An app
gets there through the App Store or TestFlight (both need Apple's paid
developer programme), or straight from Xcode on your own Mac, which is free
and lasts seven days at a time:

1. On the Mac, install **Xcode** from the App Store and open it once.
2. Unzip the project and open `MUSI.xcodeproj`.
3. **Xcode → Settings → Accounts**: add your Apple ID.
4. Click **MUSI** at the top of the left column, then the **Signing &
   Capabilities** tab. Choose your name under **Team**. If Xcode says the
   identifier is taken, change `io.github.kasstuleb.band` to anything of your
   own, such as `com.yourname.band`.
5. Connect the iPhone or iPad by cable and tap Trust on it. On the device,
   switch on **Settings → Privacy & Security → Developer Mode** (it restarts).
6. Choose the device at the top of the Xcode window and press the Play
   button. The first time, the device asks you to trust yourself: **Settings
   → General → VPN & Device Management → your Apple ID → Trust**.
7. After seven days the app stops opening: connect the device and press Play
   again. Songs are kept. With the paid programme this becomes a year, and
   TestFlight can put the app on other people's devices.

In this app MIDI keyboards work: USB ones when plugged in, Bluetooth ones
from the **Bluetooth keyboards…** button in the Keys tab. This app has been
compiled but not run on a device by its author.

## Jamming: one song on two devices

**Jam** in the top bar shares the open song. One person starts the jam and
gets a five-character code; the other opens MUSI, taps Jam and types it. From
then on the song is the same on both devices: notes, takes, mixer moves,
Play and Stop all arrive on the other device as they happen, and notes one
person plays are heard on the other. Undo takes back your own changes only.
When the jam ends, each device keeps the song.

- The devices find each other through the public PeerJS meeting point
  (`0.peerjs.com`), so both need the internet to connect. After that they talk
  directly (WebRTC). The song and recordings are not stored on any server.
- There is always some delay between two devices, a few hundredths of a second
  on one Wi-Fi network and more across the internet. Play starts in step on both,
  but two people will not hear each other's live notes tightly enough to play
  a fast part in unison. Recording against the song on your own device is exact.
- Up to four devices can join one jam.
- `?jam=here` in the address makes two windows of one browser meet without any
  network. The checks use this. The route over the internet has been built
  against the PeerJS documentation but could not be run where this was written.

## On a phone

On a phone one thing fills the screen at a time, as in GarageBand: **Tracks**,
**Keys**, **Edit**, **Sound** or **Mix**. An iPad and a computer keep tracks
and editors side by side as before.

- **Held upright:** a slim bar at the top, play and record at the bottom by
  your thumb, and the five tabs under them. The keys are two short keyboards,
  one octave above the other.
- **On its side:** the tabs are a rail at the left and everything else is one
  bar, so the keyboard, the timeline and a whole bar of drum steps get the
  full height. The mixer is a row for each track.
- **The song:** tap the tempo by the transport (or the song's name) for its
  name, tempo, time signature, metronome and count-in.
- **Tracks:** the headers are a narrow strip of names. The arrow beside the
  plus opens them out to mute, solo and record-enable; press and hold a name
  for the track's menu. Loops, and the menu with automation, snap, zoom and
  the clips, are at the right of the toolbar.
- **Sound** is three pages: **Sounds** (the list to pick from), **Controls**
  (the knobs) and **Effects**. The name at the top of Keys, Edit and Sound is
  the track they are about: tap it for another track.
- **Menus** come up from the bottom as a sheet when the phone is upright, and
  open as a two-column panel beside the tabs when it is on its side.
- **More** at the end of the note, beat and recording tools opens the ones
  used less often (quantize, octave shift, swing, pitch and so on). Nothing in
  a toolbar runs off the side.
- **The start page** shows "Start a new song" as soon as the app opens.

## Two players on one device

**Two players** in the Keys tab splits it into two keyboards or drum pads, each
on its own track. Both record at once. A MIDI keyboard can be pinned to a
track, so one person plays it while the other plays the screen.

## Drum kits

Besides the drum-machine kits there are hand percussion, big drums, found
sounds, beatbox, 8-bit, digital and glitch kits, and the Showpieces: film
trailer hits, water, singing metal, a factory, tabla and outer space (all
synthesized, in `src/engine/instruments/drumhits.ts`), and seven recorded ones (Rehearsal Room,
Garage, Dead Seventies, Big Room Rock, a quiet Coffee House kit, and a jazz kit played with brushes,
firmly and softly). The arrow beside a drum in the step
grid gives that one drum the sound of any other kit. **Kit from files…** in the Sound tab
makes a kit from your own WAV, MP3, FLAC or OGG files, or from a zip of them:
files are matched to drums by their names (kick, snare, hat, tom…). Any single
drum can be swapped from its row menu in the step grid. Free packs that work
well: the Karoryfer kits, VSCO 2 Community Edition, and any pack of one-shot
drum hits.

**Effects for these drums**, above the knobs in a drum track's Sound tab, puts
a whole chain on the drums in one tap.

**Sounds, side by side.** The name of a track's sound, in the Sound tab and in
the Keys tab, is a button. It opens every sound of the instrument as tiles
over the tracks, sorted into kinds. The panel underneath stays as it is, so
with the keys open each sound can be tried the moment it is picked.

**Your own sounds, handed on.** The export arrow beside a sound under *Your
sounds* saves it with its sound files as one `.musipack.zip`. Anyone with MUSI
opens it with *File > Import sound pack*. `docs/PACKS.md` has the formats, and
what a library of shared or sold packs would need.

## Moving music up or down

**Up / down** above the tracks (or the menu of a region or a track, or Edit)
moves one region, a track, the looped bars or the whole song by a half step, an
octave, or a note of the key. The arrows in the piano roll do the same for the
selected notes, or for all of them when none is selected. With a keyboard: Alt
(⌥) with up or down for a half step, and Shift as well for an octave. Drums
stay as they are. Recordings move too, up to an octave either way, and keep
their length; far from where they were sung, voices sound unnatural.

## Playing from a keyboard

- **A MIDI keyboard** works where the browser has Web MIDI: Chrome and Edge
  on a Mac or PC. The Keys tab says whether one is connected, shows a light
  when notes arrive, and says what to do if the browser was told to refuse.
  It plays the selected instrument, or the first instrument when none is
  selected.
- **Safari has no Web MIDI**, on the Mac, iPad or iPhone, and neither has the
  copy of MUSI inside Claude. On a Mac there is a third-party Safari
  extension that adds it; on an iPad there are browser apps made for MIDI
  web pages. MUSI uses Web MIDI wherever it finds it, so it should work in
  those, but neither has been tried.
- **A typing keyboard** plays everywhere, including one paired with an iPad.
  Keys go by their place on the keyboard, so any language setting works.

## Strings, for fingers and a pen

In the Keys tab, **Piano / Strings** turns the keys of any instrument into
strings and frets, low string at the bottom. The choice is kept on the
device.

The strings follow the sound that is picked:

| Sound | Strings |
| --- | --- |
| Nylon guitar | three pale nylon strings and three silver-wound ones |
| Steel-string guitar | two plain steel strings and four bronze-wound ones |
| Twelve-string, mandolin | strings in pairs (the mandolin has four pairs, tuned in fifths) |
| Electric guitar | thin steel and nickel strings, block markers |
| Bass guitar | four thick wound strings |
| Upright bass | four thick strings and no frets |
| Banjo | five strings on a pale head; the short fifth string starts at the fifth fret |
| Harp | upright strings in the notes of the song's key, the key note red and the fourth blue, as on a real harp. Drag across for a glissando |
| String Machine | four strings in fifths and no frets: a violin, or a cello when the sound is set an octave down |
| Synths and everything else | six thin lit lines |

- **Tap** a string to pluck it at that fret; the strip at the left is the
  open string.
- **Drag across** the strings to strum. The faster the drag, the louder. The
  strings ring until the finger lifts.
- **Slide along** a string and the note bends with the finger (Guitars and
  Basses, String Machine, Synth, Sampler). A finger resting on a fret is in
  tune. The other instruments step from fret to fret.
- **Apple Pencil** (or any pen that reports pressure): the harder it presses,
  the louder the pluck. On the String Machine and the Sampler a held note
  swells and sinks with the pressure. With Vibrato on, the pen held upright
  plays without it and laid flatter brings it in, up to the depth set.

Slides, swells and the pen's vibrato are recorded with the note they were
played on, and drawn in it as a line in the note editor. The note's menu can
take them out again.

## Winds and brass

**Winds & Brass** is one instrument with twelve horns in it: trumpet,
flugelhorn, trombone, French horn, soprano, alto, tenor and baritone sax,
flute, clarinet, oboe and bassoon.

**The sound.** The notes are recordings of real horns: each note's own
attack, then the held note for as long as you hold it, with a softer or a
louder take depending on the breath. Nobody has to bring anything in: the
app fetches the notes of a horn from its own web address the first time a
track plays that horn, and keeps them on the device. **Settings > Recorded
sounds** fetches all of them at once, for playing without a network. (A copy
of MUSI that has no shelf of packs beside it, such as the one inside Claude,
still takes the pack as a zip: **Load real sounds…** or *File > Import sound
pack*.) The recordings are kept on the `sound-packs` branch, away from the
code; `scripts/winds_pack.py` builds the pack
from two freely licensed collections, the Versilian Studios Chamber Orchestra
2 Community Edition (CC0) and MTG Solo Sax by the Music Technology Group,
Universitat Pompeu Fabra (CC BY 4.0, SFZ by kinwie).

The recordings come with their hiss taken out, and the sound is a clean one
as it comes. **Breath** puts air beside the tone when it is wanted, and the
**Breathy** tone is airy however the knob stands. **Loose** is how unsteady
the player is: at nothing every note is dead steady, turned up the pitch
drifts a little and a section is never quite together.

Until a note has arrived, and for anything nobody recorded, each note is built from
the harmonics the real instrument gives off, which change with the breath as
they do on a real one. A song is the same either way and never says which it
used. Not recorded: the flugelhorn (the trumpet's soft takes, darkened), the
cup mute, and mutes on trombone (the open horn through a filter).

What you can play with:

| | Choices |
| --- | --- |
| **Start** of a note | As played (soft keys start softly, hard ones with an accent), Soft, Tongued, Accent, Scoop (up from below), Rip |
| **End** of a note | Natural, Short, Fall (drops away), Doit (lifts), Fade |
| **Tone** | Clean, Breathy (a sax subtone, an airy flute), Growl, Flutter-tongue |
| **Mute** (brass) | Open, Harmon, Cup, Straight |
| **Players** | One, or a section of two to four who are never quite together |

A note played while another is still held is slurred: the pitch moves over
and the breath carries on, with no new attack. So on a MIDI keyboard, play
legato for a slur and lift between notes to tongue them. The pitch wheel
bends the note, the modulation wheel is the player's vibrato. Vibrato comes
in late on a long note, as jazz players use it.

In the Keys tab a wind track gets a view of its own instead of piano keys
(**Piano / Trumpet** switches between them):

- A strip for every note, low on the left. **How high you touch it is how
  hard it is blown.** Slide up or down while it sounds to swell or fade.
- **Slide to another note** to slur to it. A new finger tongues a new note.
- **Flick downwards as you let go** for a fall, upwards for a doit.
- With an Apple Pencil, pressure is breath.
- **All / In key** shows every note or only the notes of the song's key.
- Above the notes lies the instrument, showing the valves, the slide position
  or the keys of the note that is sounding.

Breath, bends and flicks are recorded with the note they were played on, as
on the strings; the start, end and tone are settings of the track.

## Playing a guitar or bass through the amps

1. Plug the guitar or bass into an audio interface, and the interface into
   the computer or iPad. (A guitar cannot go straight into a microphone or
   headphone socket.)
2. **Add track → Guitar, through an amp** (or **Bass, through an amp**).
   Allow the microphone when the browser asks: that permission covers every
   audio input.
3. In the Sound tab, pick the interface under **Device**. Play: the Level bar
   should move. If the interface has several inputs, choose the one the
   guitar is in under **Record from**.
4. Put on headphones and press **Hear yourself**. Change the amp under **Amp
   and effects**, or everything in the Effects tab.
5. To record, press the red dot on the track and then Record.

On an iPad the interface becomes the input as soon as it is plugged in.
Playing through a browser adds a short delay between the string and the
sound; a wired interface and headphones keep it smallest.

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

## Keeping it to yourselves

The app has no accounts and no server: songs live only on the device they
were made on, and move between devices as `.musi` files. So there is nothing
of yours on the internet to protect. What you may still want is for the link
to open only for the people you gave it to. Two free ways:

**A shared passphrase (simplest).** In the repository on GitHub, open
**Settings → Secrets and variables → Actions → New repository secret**, name
it `BAND_PASSPHRASE`, and type the passphrase as its value. Then run the
deploy again (push anything, or **Actions → Build and deploy → Run
workflow**). From then on the site asks for the passphrase once on each
device and remembers it. To change it, change the secret and deploy again;
to remove the screen, delete the secret.

This is a door, not a vault: it keeps out anyone who merely has the link, but
the app's files are still public (a determined person could read them, or
build their own copy from this repository), and only a hash of the passphrase
is in them, so pick more than a short word.

**A real login in front of the site.** Host the same build on Cloudflare
Pages (free) and put Cloudflare Access in front of it, with a rule naming the
email addresses that may enter; each person signs in with a code sent to
their email. The repository can then be private too. This takes some setting
up in the Cloudflare dashboard and nothing in the app changes.

Either way everyone gets updates the same way as now: see "Updates" below.

## Checks

```sh
npm test               # unit tests: timing, scheduling, instruments, effects, drummer, loops, fades, MIDI files, edits, takes, packs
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

The interface is set in Helvetica Neue where the device has it, with Inter
bundled for where it does not, and DM Mono for labels (both SIL Open Font
License 1.1, through `@fontsource`). The recorded drum kits are public
domain (CC0); `public/kits/CREDITS.txt` names where they came from.
Runtime dependencies: React, Immer, fflate, PeerJS (all MIT).
