"""Cut the brushes kits: python3 scripts/make_brush_kits.py <folder with karoryfer.swirly-drums in it>

The recordings are Karoryfer Samples' Swirly Drums (https://github.com/sfzinstruments/karoryfer.swirly-drums, public
domain, CC0): a jazz kit played with brushes, every drum at a dozen strengths. Two strengths of each are taken: one
played firmly ("brush-...") and one played softly ("hush-..."), because a soft brush stroke is another sound, not a
quieter one. Each is trimmed to where the stroke starts, ended where it has died away into the room, and written as a
16-bit WAV into public/kits, like the other recorded kits (make_kits.py).

Only the files named below are fetched (about 6 MB), at a fixed version.
"""
import pathlib, subprocess, sys, wave
import numpy as np

SRC = pathlib.Path(sys.argv[1]) / 'karoryfer.swirly-drums'
OUT = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'kits'
REPO = 'https://github.com/sfzinstruments/karoryfer.swirly-drums'
COMMIT = 'c40dafe0011cb2e54c0c220ff0fa308a11fc60f5'
SR = 44100

# name -> (file, most seconds kept, how far below its peak the stroke is taken to be over (dB), peak it is brought to)
# a swirl is cut out of a long stir: (file, from, to)
PICKS = {
    'brush-kick': ('kick_buzz/buzz_kick_with_snare_buzz_vl6_rr1.wav', 0.6, 40, 0.89),
    'brush-snare': ('snare_main/snare_hit_vl8_rr1_top.wav', 0.9, 40, 0.89),
    'brush-edge': ('snare_edge/snare_edge_vl6_rr1_top.wav', 0.5, 38, 0.8),
    'brush-hat': ('hat_closed/hh_closed_vl7_rr1.wav', 0.45, 38, 0.8),
    'brush-hat-open': ('hat_open/hh_open_vl8_rr1.wav', 1.6, 36, 0.8),
    'brush-hat-foot': ('hat_foot/hh_foot_vl5_rr1.wav', 0.4, 38, 0.7),
    'brush-ride': ('ride/ride_vl9_rr1.wav', 2.6, 34, 0.8),
    'brush-crash': ('crash/crash_vl8_rr1.wav', 3.2, 34, 0.85),
    'brush-tom-floor': ('tom_floor/tom_floor_vl7_rr1.wav', 1.3, 38, 0.89),
    'brush-tom-mid': ('tom_mlow/tom_mlow_vl7_rr1.wav', 1.2, 38, 0.89),
    'brush-tom-high': ('tom_mhi/tom_mhi_vl6_rr1.wav', 1.1, 38, 0.89),
    'brush-swirl': ('snare_stir/stir_dl2_rr1.wav', 1.5, 0, 0.6),
    # the same kit played softly: lower peaks, so that the kit is as quiet as it sounds
    'hush-kick': ('kick_buzz/buzz_kick_with_snare_buzz_vl4_rr1.wav', 0.55, 34, 0.6),
    'hush-snare': ('snare_main/snare_hit_vl5_rr1_top.wav', 0.8, 34, 0.55),
    'hush-edge': ('snare_edge/snare_edge_vl4_rr1_top.wav', 0.45, 32, 0.5),
    'hush-hat': ('hat_closed/hh_closed_vl5_rr1.wav', 0.4, 32, 0.5),
    'hush-hat-open': ('hat_open/hh_open_vl6_rr1.wav', 1.3, 30, 0.5),
    'hush-ride': ('ride/ride_vl6_rr1.wav', 2.2, 30, 0.5),
    'hush-tom-floor': ('tom_floor/tom_floor_vl5_rr1.wav', 1.2, 32, 0.6),
    'hush-tom-mid': ('tom_mlow/tom_mlow_vl5_rr1.wav', 1.1, 32, 0.6),
    'hush-tom-high': ('tom_mhi/tom_mhi_vl4_rr1.wav', 1.0, 32, 0.6),
}


def fetch():
    git = lambda *a: subprocess.run(['git', '-C', str(SRC), *a], check=True, capture_output=True)
    if not (SRC / '.git').exists():
        SRC.mkdir(parents=True, exist_ok=True)
        git('init', '-q')
        git('remote', 'add', 'origin', REPO)
    if subprocess.run(['git', '-C', str(SRC), 'cat-file', '-e', COMMIT], capture_output=True).returncode:
        git('fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', COMMIT)
    need = ['Samples/' + p[0] for p in PICKS.values() if not (SRC / 'Samples' / p[0]).exists()]
    if need:
        git('checkout', '-q', COMMIT, '--', *need)


def read(path):
    with wave.open(str(path)) as w:
        n, ch, sw, sr = w.getnframes(), w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(n)
    assert sw == 2 and sr == SR, path
    return (np.frombuffer(raw, '<i2').astype(np.float64) / 32768).reshape(-1, ch).mean(axis=1)


def level(x, ms=12):
    n = int(SR * ms / 1000)
    return np.sqrt(np.convolve(x * x, np.ones(n) / n, mode='same'))


fetch()
for name, (rel, keep, floor, peak) in PICKS.items():
    x = read(SRC / 'Samples' / rel)
    if floor == 0:
        # one stroke out of a long stir: the loudest second and a half, faded at both ends
        e = level(x, 400)
        mid = int(np.argmax(e))
        a = max(0, mid - int(keep * SR / 2))
        x = x[a : a + int(keep * SR)].copy()
        f = int(0.3 * SR)
        x[:f] *= np.linspace(0, 1, f) ** 2
        x[-f:] *= np.linspace(1, 0, f) ** 2
    else:
        top = np.abs(x).max()
        first = int(np.argmax(np.abs(x) > top * 0.03))
        x = x[max(0, first - int(SR * 0.003)) :]
        e = level(x)
        # over when it has sunk this far: what comes after is the room and the microphone, which would be heard as hiss
        loud = np.nonzero(e > e.max() * 10 ** (-floor / 20))[0]
        end = min(len(x), int(keep * SR), loud[-1] + int(0.05 * SR))
        x = x[:end].copy()
        f = max(64, int(len(x) * 0.45))
        x[len(x) - f :] *= np.linspace(1, 0, f) ** 2
        x[:32] *= np.linspace(0, 1, 32)
    x *= peak / np.abs(x).max()
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2')
    with wave.open(str(OUT / f'{name}.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    tail = x[int(len(x) * 0.9) :]
    print(f'{name:18s} {len(x) / SR:5.2f} s  tail {20 * np.log10(np.sqrt(np.mean(tail ** 2)) / peak + 1e-9):6.1f} dB under the peak')
