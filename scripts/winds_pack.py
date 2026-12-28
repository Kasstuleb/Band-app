#!/usr/bin/env python3
"""
Builds the Winds & Brass sound pack (MUSI-winds.zip) from freely licensed recordings.

The recordings are NOT part of this repository and must not be added to it. This script fetches them from where their
makers publish them, picks the held notes, and for each one: makes it mono, cuts the silence before it, measures its
exact pitch, finds a stretch of the held note that can go round and round without a seam, and writes it as FLAC next
to a list (musi-pack.json) that tells the instrument what each file is.

    python3 scripts/winds_pack.py --src /somewhere/big --out MUSI-winds.zip

Needs git, ffmpeg and numpy. The sources (about 5.5 GB to fetch):
  - Versilian Studios Chamber Orchestra 2 Community Edition, CC0        github.com/sgossner/VSCO-2-CE
  - MTG Solo Sax, Music Technology Group (UPF), CC BY 4.0, SFZ by kinwie  github.com/sfzinstruments/MTG.SoloSax
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile

import numpy as np

SR = 44100
# --raw leaves the hiss of the recordings in (see clean)
RAW = False
SOURCES = {
    'VSCO-2-CE': ('https://github.com/sgossner/VSCO-2-CE', '52ceb8232052f43e60090dbdccc6eff7d0252ac2'),
    'MTG.SoloSax': ('https://github.com/sfzinstruments/MTG.SoloSax', 'b494d256549b3d088fdec176ce82867f8a1f58b2'),
}
CREDITS = [
    {
        'what': 'Trumpet (open, Harmon mute, straight mute), trombone, French horn, flute, clarinet, oboe, bassoon',
        'by': 'Versilian Studios Chamber Orchestra 2 Community Edition, Sam Gossner and contributors',
        'licence': 'CC0 1.0',
        'url': 'https://github.com/sgossner/VSCO-2-CE',
    },
    {
        'what': 'Soprano, alto, tenor and baritone saxophone',
        'by': 'Music Technology Group, Universitat Pompeu Fabra (MTG Solo Sax; SFZ by kinwie). The notes were cut, tuned and looped for MUSI.',
        'licence': 'CC BY 4.0',
        'url': 'https://github.com/sfzinstruments/MTG.SoloSax',
    },
]

# horn (the instrument's "model" number in src/core/winds.ts) -> sets of recordings
VSCO = [
    # horn, set, folder, lowest and highest note kept
    (0, 'open', 'Brass/Trumpet/sus'),
    (0, 'harmon', 'Brass/Trumpet/harmonM-sus'),
    (0, 'straight', 'Brass/Trumpet/straightM-sus'),
    (2, 'open', 'Brass/Tenor Trombone/sus'),
    (3, 'open', 'Brass/F Horn/sus'),
    (3, 'stopped', 'Brass/F Horn/mute'),
    (8, 'open', 'Woodwinds/Flute/susNV'),
    (9, 'open', 'Woodwinds/Clarinet/susLong'),
    (10, 'open', 'Woodwinds/Oboe/Sus'),
    (11, 'open', 'Woodwinds/Bassoon/sus'),
]
MTG = [(4, 'sop', 'pf'), (5, 'alt', 'pf'), (6, 'ten', 'pf'), (7, 'bar', 'pmf')]
SEMI = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def fetch(src):
    for name, (url, sha) in SOURCES.items():
        d = os.path.join(src, name)
        if os.path.isdir(d):
            continue
        print('fetching', url, file=sys.stderr)
        os.makedirs(d)
        run = lambda *a: subprocess.run(['git', '-C', d, *a], check=True)
        run('init', '-q')
        run('remote', 'add', 'origin', url)
        run('fetch', '-q', '--depth', '1', 'origin', sha)
        run('checkout', '-q', 'FETCH_HEAD')


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def envelope(x, hop):
    n = len(x) // hop
    return np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-20)


def pitch(x):
    """The period of a held note, in samples (not a whole number), or 0."""
    n = min(len(x), 16384)
    seg = x[:n] * np.hanning(n)
    spec = np.fft.rfft(seg, 2 * n)
    ac = np.fft.irfft(np.abs(spec) ** 2)[:n]
    if ac[0] <= 0:
        return 0.0
    # take the windowing out, so that every period counts the same
    w = np.fft.irfft(np.abs(np.fft.rfft(np.hanning(n), 2 * n)) ** 2)[:n]
    ac = ac / np.maximum(w, 1e-9 * w[0])
    ac /= ac[0]
    lo, hi = int(SR / 2500), int(SR / 28)
    top = ac[lo:hi].max()
    lag = 0
    for i in range(lo, hi):
        if ac[i] > 0.88 * top and ac[i] >= ac[i - 1] and ac[i] >= ac[i + 1]:
            lag = i
            break
    if not lag:
        return 0.0

    def peak(i):
        a, b, c = ac[i - 1], ac[i], ac[i + 1]
        d = a - 2 * b + c
        return i + (0.5 * (a - c) / d if d else 0)

    t = peak(lag)
    # many periods on, the same peak says it more exactly
    for m in (4, 16, 48):
        if m * t > n * 0.45:
            break
        c = int(round(m * t))
        i = c - 3 + int(np.argmax(ac[c - 3 : c + 4]))
        t = peak(i) / m
    return t


def clean(x, f0, att):
    """
    Takes the hiss out from between the harmonics of a held note: the room, the microphone and most of the air beside
    the tone. What a recording has of these comes up with every soft take that is brought to full strength, and is
    heard as a steady hiss under the horn. The instrument has a Breath control that puts air back for whoever wants it.

    The hiss is measured where the note is not: in the gaps between its harmonics, over the whole held stretch. Each
    moment of each frequency then keeps what stands clear of that, and whatever is no louder than the hiss goes down
    by 15 dB (never to nothing: a gate that shuts is heard as it opens and closes). The start of the note is let off
    more lightly, since the burst of a tongue is noise that belongs there.
    """
    n = 2048
    while n < 8192 and f0 * n / SR < 10:
        n *= 2
    hop = n // 4
    win = np.hanning(n + 1)[:n]
    pad = np.concatenate([np.zeros(n), x, np.zeros(n)])
    count = 1 + (len(pad) - n) // hop
    idx = np.arange(n)[None, :] + hop * np.arange(count)[:, None]
    spec = np.fft.rfft(pad[idx] * win, axis=1)
    power = np.abs(spec) ** 2
    hz = np.fft.rfftfreq(n, 1 / SR)
    k = hz / f0
    gap = (np.abs(k - np.round(k)) > 0.3) | (k < 0.6)
    # frames of the held note (the padding in front shifts everything by n)
    t = (np.arange(count) * hop - n + n / 2) / SR
    held = t > att / SR
    if held.sum() < 4 or gap.sum() < 8:
        return x
    floor = np.median(power[held][:, gap], axis=0)
    noise = np.interp(hz, hz[gap], floor)
    # the hiss changes slowly with frequency: even it out over about a harmonic's width
    w = max(3, int(round(f0 * n / SR)) | 1)
    noise = np.convolve(np.pad(noise, w // 2, mode='edge'), np.ones(w) / w, mode='valid')
    # a median of something that swings sits under its mean; 2.5 times covers that and the swing itself
    g = np.clip(1 - 2.5 * noise[None, :] / (power + 1e-30), 0.0, 1.0)
    # gains that flicker from frame to frame are heard as a twitter: lean each on its neighbours in time and frequency
    g = (np.roll(g, 1, axis=0) + 2 * g + np.roll(g, -1, axis=0)) / 4
    g[0], g[-1] = g[1], g[-2]
    g = (np.pad(g, ((0, 0), (1, 1)), mode='edge')[:, :-2] + 2 * g + np.pad(g, ((0, 0), (1, 1)), mode='edge')[:, 2:]) / 4
    lowest = 10 ** (-15 / 20)
    g = lowest + (1 - lowest) * g
    # the start keeps more of its air
    light = np.clip(1 - (t - (att / SR - 0.06)) / 0.12, 0, 1)[:, None] * 0.6
    g = g + (1 - g) * light
    out = np.zeros(len(pad))
    norm = np.zeros(len(pad))
    frames = np.fft.irfft(spec * g, n, axis=1) * win
    for i in range(count):
        out[i * hop : i * hop + n] += frames[i]
        norm[i * hop : i * hop + n] += win * win
    out = out / np.maximum(norm, 1e-9)
    return out[n : n + len(x)]


def prepare(path, label):
    x = decode(path)
    hop = 220
    env = envelope(x, hop)
    top = env.max()
    if top < 1e-4:
        return None
    # the start: just before the note first shows
    on = int(np.argmax(env > top * 0.02))
    start = max(0, on * hop - 260)
    x = x[start:]
    env = env[on:]
    held = np.nonzero(env > top * 0.3)[0]
    first, last = held[0], held[-1]
    if (last - first) * hop < 0.7 * SR:
        print('  too short, left out:', label, file=sys.stderr)
        return None
    level = np.median(env[first + (last - first) // 4 : last - (last - first) // 4])
    att = int(np.argmax(env >= 0.8 * level)) * hop + int(0.1 * SR)
    att = max(att, int(0.16 * SR))
    ok = np.nonzero(env >= 0.72 * level)[0]
    rel = ok[-1] * hop - int(0.08 * SR)
    t = pitch(x[att + int(0.05 * SR) :][: 16384])
    if t <= 0 or rel - att < 0.45 * SR:
        print('  no steady stretch, left out:', label, file=sys.stderr)
        return None
    # rumble of the room under the note is not part of it, and would come up with the soft takes
    spec = np.fft.rfft(x)
    hz = np.fft.rfftfreq(len(x), 1 / SR)
    edge = np.clip((hz - 0.45 * SR / t) / (0.3 * SR / t), 0, 1)
    x = np.fft.irfft(spec * edge * edge * (3 - 2 * edge), len(x))
    if not RAW:
        x = clean(x, SR / t, att)
    # the stretch that goes round: up to 2.2 s of the held note, taken where it is most even
    fine = envelope(x, 441)
    smooth_n = 8
    fine = np.convolve(fine, np.ones(smooth_n) / smooth_n, mode='same')
    le, ls, worst = 0, 0, 1e9
    for want in (2.2, 1.5, 1.0, 0.6):
        n = int(min(want * SR, rel - att))
        for a0 in range(att, min(rel - n, att + int(1.0 * SR)) + 1, 2205):
            e = fine[a0 // 441 : (a0 + n) // 441]
            swing = e.max() / max(e.min(), 1e-9)
            if swing < worst - 0.02:
                worst, ls, le = swing, a0, a0 + n
        if worst < 1.5:
            break
    # ...and what unevenness is left is mostly taken out, so that it does not come round again and again
    gain = np.ones(len(x))
    env_at = np.interp(np.arange(len(x)), (np.arange(len(fine)) + 0.5) * 441, fine)
    level = np.median(fine[ls // 441 : le // 441])
    flat = np.clip((level / np.maximum(env_at, 1e-9)) ** 0.8, 0.5, 2.5)
    fade = np.clip((np.arange(len(x)) - (att - int(0.08 * SR))) / (0.2 * SR), 0, 1)
    x = x * (1 + (flat - 1) * fade)
    # a whole number of periods long, and ending where the wave looks most like it did at the start
    w = int(min(6 * t, 0.03 * SR)) + 8
    a = x[ls - w : ls]
    periods = int((le - ls) / t)
    best, at = -2.0, le
    for per in range(periods - 3, periods + 1):
        c = ls + int(round(per * t))
        for e in range(c - int(t / 2) - 1, c + int(t / 2) + 2):
            if e > len(x) or e - w < ls:
                continue
            b = x[e - w : e]
            r = float(np.dot(a, b) / (np.sqrt(np.dot(a, a) * np.dot(b, b)) + 1e-12))
            if r > best:
                best, at = r, e
    le = at
    xf = int(min(0.3 * SR, (le - ls) * 0.4, ls))
    out = x[:le].copy()
    ramp = np.linspace(0, 1, xf, endpoint=False)
    out[le - xf : le] = out[le - xf : le] * (1 - ramp) + x[ls - xf : ls] * ramp
    rms = float(np.sqrt(np.mean(out[ls:le] ** 2)))
    peak = float(np.abs(out).max())
    out = out * (0.9 / peak)
    return {
        'pcm': np.round(out * 32767).astype('<i2'),
        'hz': SR / t,
        'a': round(att / SR, 4),
        'ls': round(ls / SR, 5),
        'le': round(le / SR, 5),
        # what brings the held note to the same strength in every file
        'g': round(0.1 / (rms * 0.9 / peak), 4),
        'fit': round(best, 3),
        'swing': round(worst, 2),
    }


def vsco_files(root, folder):
    d = os.path.join(root, 'VSCO-2-CE', folder)
    for f in sorted(os.listdir(d)):
        m = re.search(r'_([A-G])(#?)(-?\d)_v(\d)', f)
        if not m or not f.lower().endswith('.wav'):
            continue
        # the names are an octave below the usual: "C3" is middle C
        note = (int(m.group(3)) + 2) * 12 + SEMI[m.group(1)] + (1 if m.group(2) else 0)
        yield os.path.join(d, f), note, int(m.group(4))


def mtg_files(root, code, layers):
    d = os.path.join(root, 'MTG.SoloSax', 'MTG Solo Saxophones')
    for li, layer in enumerate(layers):
        with open(os.path.join(d, 'Data', f'{code}_{layer}_rr1.txt')) as fh:
            for line in fh:
                k = re.search(r'\bkey=(\d+)', line)
                s = re.search(r'sample=(\S+)\.\$EXT', line)
                if k and s:
                    yield os.path.join(d, 'Samples', s.group(1) + '.flac'), int(k.group(1)), li


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True, help='a folder outside the repository for the fetched recordings')
    ap.add_argument('--out', default='MUSI-winds.zip')
    ap.add_argument('--only', default='', help='horn numbers to build, for a quick try: 0,6')
    ap.add_argument('--raw', action='store_true', help='leave the hiss of the recordings in')
    ap.add_argument('--folder', default='', help='also write the pack unzipped into this folder, for putting on the web')
    args = ap.parse_args()
    global RAW
    RAW = args.raw
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    for p in (args.src, args.out):
        if os.path.abspath(p).startswith(here + os.sep):
            sys.exit('Keep the recordings and the pack outside the repository: it is public.')
    fetch(args.src)
    only = {int(v) for v in args.only.split(',') if v}
    jobs = []
    for horn, name, folder in VSCO:
        found = list(vsco_files(args.src, folder))
        levels = sorted({v for _, _, v in found})
        for path, note, v in found:
            jobs.append((horn, name, path, note, levels.index(v), len(levels)))
    for horn, code, layers in MTG:
        for path, note, li in mtg_files(args.src, code, layers):
            jobs.append((horn, 'open', path, note, li, len(layers)))
    horns = {}
    files = {}
    tmp = tempfile.mkdtemp()
    with zipfile.ZipFile(args.out, 'w', zipfile.ZIP_STORED) as z:
        for horn, name, path, note, layer, of in jobs:
            if only and horn not in only:
                continue
            label = os.path.basename(path)
            r = prepare(path, label)
            if not r:
                continue
            got = 69 + 12 * np.log2(r['hz'] / 440)
            if abs(got - note) > 0.8:
                print(f'  {label}: named {note}, sounds {got:.2f}; left out', file=sys.stderr)
                continue
            key = f'{horn}.{name}.{note}.{layer}'
            rel = f"winds-{horn}-{name}-{note}-{layer}.flac"
            raw = os.path.join(tmp, 'a.raw')
            out = os.path.join(tmp, 'a.flac')
            r['pcm'].tofile(raw)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', raw, '-compression_level', '8', out], check=True)
            z.write(out, rel)
            files[key] = rel
            # l: where this recording sits between the softest (0) and the loudest (1) of its note
            zone = {'k': key, 'n': note, 'hz': round(r['hz'], 3), 'l': round(layer / max(1, of - 1), 3), 'a': r['a'], 'ls': r['ls'], 'le': r['le'], 'g': r['g']}
            horns.setdefault(str(horn), {}).setdefault(name, []).append(zone)
            print(f"{key:22s} {r['hz']:8.2f} Hz {got - note:+.2f}  loop {r['ls']:.2f}-{r['le']:.2f}  fit {r['fit']:.3f}  swing {r['swing']:.2f}  g {r['g']:.2f}")
        for sets in horns.values():
            for zs in sets.values():
                zs.sort(key=lambda q: (q['n'], q['l']))
        pack = {'musiPack': 1, 'id': 'winds', 'name': 'Winds & Brass, recorded', 'version': 2, 'files': files, 'data': {'horns': horns}, 'credits': CREDITS}
        z.writestr('musi-pack.json', json.dumps(pack, separators=(',', ':')))
        z.writestr('CREDITS.txt', '\n\n'.join(f"{c['what']}\n{c['by']}\n{c['licence']}  {c['url']}" for c in CREDITS) + '\n')
    print(f'{len(files)} notes, {os.path.getsize(args.out) / 1e6:.1f} MB -> {args.out}')
    if args.folder:
        with zipfile.ZipFile(args.out) as z:
            z.extractall(args.folder)


if __name__ == '__main__':
    main()
