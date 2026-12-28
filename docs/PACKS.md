# Sound packs

How recorded sounds reach MUSI, how players hand sounds to each other, and what is in place for a library of
shared and sold packs later. The code is in `src/core/pack.ts` (the formats, no browser in it), `src/state/packs.ts`
(what a device has and fetches) and `src/audio/packs.ts` (handing recordings to the sound engine).

## Two kinds of pack

**For one of the app's own instruments** (Winds & Brass, Fun). A folder with a `musi-pack.json` and the recordings
it names:

```json
{
  "musiPack": 1,
  "id": "winds",                      // the instrument it is for
  "name": "Winds & Brass, recorded",
  "version": "2",
  "files": { "6.open.60.0": "winds-6-open-60-0.flac" },
  "data": { },                        // whatever the instrument has to know about the recordings
  "by": "…", "licence": "CC0 1.0", "about": "…",
  "credits": [{ "what": "…", "by": "…", "licence": "…", "url": "…" }]
}
```

A song never names a pack. The instrument plays a recording when the device has it and builds the note when not, so
a song opens everywhere.

**Sounds of a player's own** (a sampled instrument, a drum kit of their files). One zip, `Name.musipack.zip`, with a
`musi-sounds.json` and the sound files:

```json
{
  "musiSounds": 1,
  "name": "My piano", "by": "Iris", "licence": "…", "about": "…",
  "sounds": [{ "name": "My piano", "plugin": "sampler", "params": { }, "data": { "zones": [{ "audioId": "s1" }] } }],
  "audio": { "s1": "audio/s1" }
}
```

The export arrow beside a sound under **Your sounds** makes one; **File > Import sound pack** opens one, and the
sounds are under Your sounds on that device too.

Besides these, Import sound pack takes any zip or folder of WAV, MP3, M4A, FLAC, OGG or AIFF files, with or without
an `.sfz` file (`src/core/soundpack.ts`).

## The shelf

A shelf is a folder on the web with a `catalog.json` and a folder for each pack:

```json
{
  "musiCatalog": 1,
  "packs": [
    { "id": "winds", "name": "…", "version": "2", "path": "winds/", "kind": "instrument",
      "access": "free", "bytes": 57291935, "count": 516, "by": "…", "licence": "…", "about": "…" }
  ]
}
```

MUSI reads the shelf at `packs/` beside the app (or at `VITE_PACKS_URL`, set when the app is built). For every free
pack of kind `instrument` it reads the pack's list, and from then on fetches each recording the first time a song
plays it and keeps it on the device. A later version on the shelf replaces an earlier one on the device; a device
never goes back to an earlier one. **Settings > Recorded sounds** shows what there is, fetches all of a pack for
playing without a network, and names who recorded what.

MUSI's own shelf is the `sound-packs` branch of this repository. The deploy copies it to `packs/` beside the app.
To change a pack: build it again (`scripts/winds_pack.py`, `scripts/make_fun_pack.py`), replace its folder on that
branch, and raise `version` in its `musi-pack.json` and in `catalog.json`. Nothing on that branch is fetched by a
visitor until a song plays it, and the service worker does not precache it.

## What is ready for shared and sold packs, and what is not

Ready, in the formats above and in the code:

- Every pack says who made it, under what licence, and a line about it. The app shows this.
- A catalogue entry is `free` or `premium`, with a `price` to show. Premium packs are listed (`useShelf()`), and are
  not handed out by the shelf itself: `setUnlock()` in `src/state/packs.ts` takes a function that, for a catalogue
  entry, answers with the address this player may fetch it from, or with nothing. Nothing is set, so nothing premium
  is fetched.
- `kind: "sounds"` is in the catalogue for packs of whole instruments (the `musi-sounds.json` kind). The app lists
  them and does not install them from a shelf yet: that is one function, since opening one from a file already works.
- More than one shelf needs `readShelf()` called once per address. It is written for that.

Not there, and not possible in an app that is only files on a web server:

- **Accounts.** Knowing who someone is, across their devices.
- **Uploads.** Somewhere to put a pack, a limit on its size, a check that it is a pack, and a way to take one down.
  Every uploader has to state that the sounds are theirs to share and under which licence; there has to be a way
  to report a pack; and someone has to answer reports. Samples copied from commercial libraries are the usual
  trouble.
- **Payments and the right to a pack.** A payment provider, a record of who bought what, and download addresses
  that only work for the buyer and only for a while (signed addresses). In a web app the buyer's device ends up
  with the plain sound files, as with any sample pack that is sold: what is sold is convenience and a licence.
- **Apple's rules.** A MUSI distributed through the App Store has to sell digital goods through Apple's in-app
  purchase, and Apple keeps a share. The web app and the app installed from the web page are free of this.

A small server covers all four. The pieces already used by other projects of this account (a database with sign-in
and file storage, such as Supabase, or Cloudflare R2 with a Worker) are enough: a table of packs, a table of
purchases, storage for the files, and three addresses: list packs, upload a pack, and "where may I fetch this one".
The app's side of each is in place or small.
