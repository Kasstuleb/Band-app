# MUSI sound packs

The recordings MUSI's own instruments play. This branch holds no code. The deploy of the app
(`.github/workflows/deploy.yml` on `main`) copies it to `packs/` beside the app, where the app fetches the
recordings a song needs, one at a time, the first time they are played.

- `catalog.json` lists the packs (the format is in `docs/PACKS.md` on `main`).
- `winds/` is built by `scripts/winds_pack.py`, `fun/` by `scripts/make_fun_pack.py`. To change a pack, run its
  script again, replace its folder here, and raise its version in its `musi-pack.json` and in `catalog.json`.

Every recording is free to hand on: CC0 1.0, or CC BY 4.0 with its maker named. The makers are listed in each
pack's `musi-pack.json` (`credits`) and shown in the app under Settings, Recorded sounds.
