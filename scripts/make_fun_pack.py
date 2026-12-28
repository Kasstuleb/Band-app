#!/usr/bin/env python3
"""Makes the sound pack of the Fun instrument: MUSI-fun.zip, with real recordings for its pads.

    pip install numpy scipy soundfile        (and ffmpeg on the path)
    python3 -I scripts/make_fun_pack.py <folder for downloads> <where to put MUSI-fun.zip>

The recordings are never part of this repository. The script fetches them from the public collections in
funpack/takes.py, at a fixed version, cuts and trims each take, evens out how loud they are, makes the held ones
loop, and writes them with a musi-pack.json (src/core/pack.ts) that also names every author and licence. funpack/credits.json also
says where a licence was read: on the recording's own page, or in the credits of the collection it was fetched from.
"""
import json
import math
import re
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / 'funpack'))

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from scipy import signal  # noqa: E402

from takes import SOURCES, TAKES  # noqa: E402

SR = 44100
VERSION = '1'
# how loud the loudest tenth of a second of a take is, after a rough ear curve; weather sits behind the music
LOUD = 0.17
SOFTER = {'Rain': 0.9, 'Stream': 0.9, 'Night': 0.9, 'Mosquito': 0.8, 'Bee': 0.9, 'Cricket': 0.8, 'Mouse': 0.8, 'Drips': 0.8,
          'Tiny toot': 0.8, 'Kiss': 0.8}


def run(*cmd):
    return subprocess.run(cmd, check=True, capture_output=True)


def split_cut(cut):
    """'X:file@1-2|rate=1.5' -> ('X:file', (1, 2) or None, {'rate': 1.5})"""
    head, *opts = cut.split('|')
    m = re.fullmatch(r'(.*?)(?:@([\d.]+)-([\d.]+))?', head)
    return m[1], (float(m[2]), float(m[3])) if m[2] else None, {k: float(v) for k, v in (o.split('=') for o in opts)}


def parts_of(take):
    """A take as [(at, cut)], and what it says about holding."""
    if isinstance(take, str):
        return [(0, take)], {}
    hold = take[-1] if isinstance(take[-1], dict) else {}
    items = take[:-1] if hold else take
    return [x if isinstance(x, tuple) else (0, x) for x in items], hold


def fetch(root):
    """The files, each collection in a folder of its own. Only what is used is downloaded. -> {'X:file': path}"""
    wanted = {}
    for takes in TAKES.values():
        for take in takes:
            for _, cut in parts_of(take)[0]:
                key = split_cut(cut)[0]
                wanted.setdefault(SOURCES[key.split(':', 1)[0]][:2], set()).add(key)

    def one(item):
        (repo, commit), keys = item
        d = root / repo.replace('/', '_')
        if not (d / '.git').exists():
            run('git', 'init', '-q', str(d))
            run('git', '-C', str(d), 'remote', 'add', 'origin', f'https://github.com/{repo}')
            run('git', '-C', str(d), 'config', 'remote.origin.promisor', 'true')
            run('git', '-C', str(d), 'config', 'remote.origin.partialclonefilter', 'blob:none')
        if subprocess.run(['git', '-C', str(d), 'cat-file', '-e', commit], capture_output=True).returncode:
            run('git', '-C', str(d), 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', commit)
        listing = run('git', '-C', str(d), 'ls-tree', '-r', '--name-only', '-z', commit).stdout.decode().split('\0')
        by_stem = {}
        for p in listing:
            if re.search(r'\.(wav|flac|ogg|mp3|m4a)$', p):
                by_stem.setdefault(p.rsplit('.', 1)[0], []).append(p)
        got, need = {}, []
        for key in sorted(keys):
            a, name = key.split(':', 1)
            stem = '/'.join(x for x in (SOURCES[a][2], name) if x)
            while re.search(r'[^/]+/\.\./', stem):
                stem = re.sub(r'[^/]+/\.\./', '', stem, count=1)
            found = by_stem.get(stem, [])
            if len(found) != 1:
                raise SystemExit(f'{key}: found {found} in {repo}')
            got[key] = d / found[0]
            if not got[key].exists():
                need.append(found[0])
        if need:
            run('git', '-C', str(d), 'checkout', '-q', commit, '--', *need)
        return got

    out = {}
    with ThreadPoolExecutor(6) as ex:
        for got in ex.map(one, wanted.items()):
            out.update(got)
    return out


def decode(path):
    raw = run('ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-').stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def fades(x, a, b):
    x = x.copy()
    na, nb = min(len(x), int(a * SR)), min(len(x), int(b * SR))
    if na:
        x[:na] *= np.sin(np.linspace(0, math.pi / 2, na))
    if nb:
        x[-nb:] *= np.cos(np.linspace(0, math.pi / 2, nb))
    return x


def level(x, ms=10):
    """RMS over a short window, one value a sample"""
    n = max(1, int(SR * ms / 1000))
    c = np.cumsum(np.concatenate([[0], x * x]))
    return np.sqrt(np.maximum(0, np.convolve(x * x, np.ones(n) / n, 'same'))) if len(x) < 4 * n else np.sqrt(
        np.maximum(0, (c[np.minimum(len(x), np.arange(len(x)) + n // 2)] - c[np.maximum(0, np.arange(len(x)) - n // 2)]) / n))


def trim(x):
    """Start right where the sound starts (a pad has to answer at once), end where it has died away."""
    e = level(x)
    top = e.max()
    loud = np.nonzero(e > top * 10 ** (-32 / 20))[0]
    end = np.nonzero(e > top * 10 ** (-48 / 20))[0]
    a = max(0, loud[0] - int(0.004 * SR))
    return x[a:min(len(x), end[-1] + int(0.02 * SR))], a


def make_cut(cut, files, cache, trimmed=True):
    key, span, o = split_cut(cut)
    if key not in cache:
        cache[key] = decode(files[key])
    x = cache[key]
    if span:
        x = x[int(span[0] * SR):int(span[1] * SR)]
    # rumble and offset under what the recording is about
    x = signal.sosfiltfilt(signal.butter(2, o.get('hp', 35), 'high', fs=SR, output='sos'), x)
    if 'lp' in o:
        x = signal.sosfiltfilt(signal.butter(2, o['lp'], 'low', fs=SR, output='sos'), x)
    off = 0
    if trimmed:
        x, off = trim(x)
    if o.get('rate', 1) != 1:
        up, down = 1000, round(1000 * o['rate'])
        g = math.gcd(up, down)
        x = signal.resample_poly(x, up // g, down // g)
        off = off / o['rate']
    x = fades(x, 0.002, o.get('fade', 0.03))
    x = x / (np.abs(x).max() or 1)
    if 'push' in o:
        x = np.tanh(x * o['push']) / math.tanh(o['push'])
    return x * o.get('g', 1), off / SR


def weighted_loudness(x):
    """The loudest 100 ms, with the ear's deafness for lows and its liking for 2-5 kHz put in roughly."""
    sos = signal.butter(1, 250, 'high', fs=SR, output='sos')
    y = signal.sosfilt(sos, x)
    b = signal.sosfilt(signal.butter(1, [1800, 6000], 'band', fs=SR, output='sos'), x)
    y = y + 0.6 * b
    return float(level(y, 100).max())


def make_loop(x, a, b):
    """Make x go round from b to a without a seam: find the two places that look most alike, then blend them."""
    a, b = int(a * SR), int(b * SR)
    fade = int(min(0.4, (b - a) / SR * 0.25, a / SR * 0.9) * SR)
    w = min(2048, fade)
    ref = x[a - w:a]
    lo, hi = max(a + 2 * w, b - int(0.03 * SR)), min(len(x), b + int(0.03 * SR))
    win = x[lo - w:hi]
    num = signal.correlate(win, ref, 'valid')
    den = np.sqrt(np.maximum(1e-12, signal.correlate(win * win, np.ones(w), 'valid') * (ref @ ref)))
    r = num / den
    k = int(np.argmax(r))
    b = lo + k
    fade = min(fade, a, b - a)
    t = np.linspace(0, 1, fade)
    # alike: the parts add up as waves; not alike (rain): as noise
    alike = max(0.0, float(r[k]))
    s, c = np.sin(t * math.pi / 2), np.cos(t * math.pi / 2)
    n = np.sqrt(s * s + c * c + 2 * alike * s * c)
    y = x.copy()
    y[b - fade:b] = x[b - fade:b] * c / n + x[a - fade:a] * s / n
    # what is read just past the seam, between two samples, has to be the start again
    m = min(4, len(x) - b)
    y[b:b + m] = x[a:a + m]
    return y, a / SR, b / SR, alike


def pitch_of(x):
    """The note a take is on, in Hz, if it has one: where most of its loud moments agree. 0 if it has none."""
    w, hop = 4096, 1024
    found = []
    win = np.fft.irfft(np.abs(np.fft.rfft(np.hanning(w), 2 * w)) ** 2)[:w // 2]
    win = win / win[0]
    for i in range(0, max(1, len(x) - w), hop):
        s = x[i:i + w]
        if len(s) < w:
            s = np.pad(s, (0, w - len(s)))
        rms = np.sqrt((s * s).mean())
        s = s * np.hanning(w)
        ac = np.fft.irfft(np.abs(np.fft.rfft(s, 2 * w)) ** 2)
        r = ac[:w // 2] / win / (ac[0] or 1)
        lo, hi = SR // 2600, SR // 60
        seg = r[lo:hi]
        pk = signal.find_peaks(seg)[0]
        if not len(pk) or seg[pk].max() < 0.75:
            continue
        # the shortest period that is nearly as good as the best: not an octave too low
        k = next(p for p in pk if seg[p] > 0.88 * seg[pk].max())
        y0, y1, y2 = seg[k - 1:k + 2]
        found.append((SR / (lo + k + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2)), rms * y1))
    if not found:
        return 0
    f, wgt = np.log2([a for a, _ in found]), np.array([b for _, b in found])
    centre = max(f, key=lambda c: wgt[np.abs(f - c) < 0.06].sum())
    near = np.abs(f - centre) < 0.08
    if wgt[near].sum() < 0.45 * wgt.sum():
        return 0
    return float(2 ** np.average(f[near], weights=wgt[near]))


def build(name, take, files, cache):
    parts, hold = parts_of(take)
    if len(parts) == 1:
        x, off = make_cut(parts[0][1], files, cache)
    else:
        off, x, end = 0, np.zeros(0), 0
        for at, cut in parts:
            y, _ = make_cut(cut, files, cache)
            i = (end + int(float(at[3:] or 0) * SR)) if isinstance(at, str) else int(at * SR)
            # 'end' is the end of the first one; what follows is all placed from there
            if len(x) == 0:
                end = len(y)
            if i + len(y) > len(x):
                x = np.pad(x, (0, i + len(y) - len(x)))
            x[i:i + len(y)] += y
    info = {}
    if 'loop' in hold:
        a, b = (t - off for t in hold['loop'])
        x, a, b, alike = make_loop(x, a, b)
        info['loop'] = [round(a, 7), round(b, 7)]
        if 'rel' in hold:
            info['rel'] = round(max(0, hold['rel'] - off), 4)
        else:
            info['fade'] = hold['fade']
            x = x[:int(b * SR) + 64]  # nothing after the loop is ever heard
        info['_alike'] = round(alike, 2)
    x = x / np.abs(x).max() * 0.89
    g = LOUD * SOFTER.get(name, 1) / weighted_loudness(x)
    # a click is loud only for an instant: do not blow it up
    info['g'] = round(min(g, 0.95), 3)
    p = hold.get('hz') or pitch_of(x)
    if p:
        info['hz'] = round(p, 1)
    return x, info


def main():
    root, out = Path(sys.argv[1]), Path(sys.argv[2])
    root.mkdir(parents=True, exist_ok=True)
    credits = json.loads((HERE / 'funpack' / 'credits.json').read_text())
    files = fetch(root)
    missing = [k for k in files if k not in credits]
    if missing:
        raise SystemExit('no credit for ' + ', '.join(missing))

    def sound(item):
        name, takes = item
        cache = {}
        return name, [build(name, t, files, cache) for t in takes]

    with ThreadPoolExecutor(4) as ex:
        made = list(ex.map(sound, TAKES.items()))
    index, data, seen = {}, {}, {}
    total = 0
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix('.part')
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_STORED) as z:
        for name, takes in made:
            slug = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')
            data[name] = []
            for i, (x, info) in enumerate(takes):
                key = f'{slug}-{i + 1}'
                index[key] = f'fun/{key}.flac'
                wav = root / f'{key}.flac'
                sf.write(wav, x, SR, subtype='PCM_16', format='FLAC')
                z.write(wav, index[key])
                wav.unlink()
                total += len(x) / SR
                alike = info.pop('_alike', '')
                data[name].append({'k': key, **info})
                print(f'{key:20s} {len(x) / SR:6.2f}s g {info["g"]:.2f} {info.get("hz", "")!s:>7} {info.get("loop", "")} {alike} {info.get("rel", info.get("fade", ""))}')
        for k in files:
            for c in credits[k]:
                seen[c['url']] = {x: c[x] for x in ('what', 'by', 'licence', 'url')}
        pack = {'musiPack': 1, 'id': 'fun', 'name': 'Fun: real sounds', 'version': VERSION, 'files': index,
                'data': {'sounds': data}, 'credits': sorted(seen.values(), key=lambda c: c['url'])}
        z.writestr('musi-pack.json', json.dumps(pack, ensure_ascii=False, indent=1))
        lines = [f"{c['what']}, by {c['by']}. {c['licence']}. {c['url']}" for c in pack['credits']]
        z.writestr('CREDITS.txt', 'The recordings in this pack, cut, trimmed and levelled for MUSI. Thank you!\n\n' + '\n'.join(lines) + '\n')
    tmp.replace(out)
    print(f'{len(index)} takes of {len(data)} sounds, {total:.0f} s, {out.stat().st_size / 1e6:.1f} MB, {len(seen)} recordings credited')


if __name__ == '__main__':
    main()
