"""Cut the recorded drum kits down to size: python3 scripts/make_kits.py <stargate-sample-pack folder>

The recordings come from the Stargate sample pack (https://github.com/stargatedaw/stargate-sample-pack), which
gathers public-domain (CC0) sounds: Karoryfer Samples' Big Rusty Drums, Unruly Drums and Swirly Drums, Versilian
Studios' VSCO 2 CE, and CC0 uploads to freesound.org. Each one is mixed to mono, trimmed to where the hit starts,
faded out at a sensible length and written as a 16-bit WAV into public/kits.
"""
import pathlib, struct, sys, wave
import numpy as np

SRC = pathlib.Path(sys.argv[1])
OUT = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'kits'

# name -> (file in the pack, seconds kept, seconds of fade at the end)
PICKS = {
    # the rehearsal room kit
    'kick-24': ('karoryfer/kicks/kick_Szpaderski_24_dampened.wav', 0.9, 0.25),
    'snare-pearl': ('karoryfer/snares/snare_Pearl_alumunum_14x8.wav', 1.1, 0.35),
    'clap-hands': ('freesound/drums/clap/493707__bastianpusch__handclap01.wav', 0.5, 0.1),
    'rim-timbale': ('freesound/drums/rimshot/533089__sassaby__timbales-high-rimshot-macho.wav', 0.45, 0.2),
    'hat-closed': ('karoryfer/hihats/hihat_BRD_closed.wav', 0.5, 0.2),
    'hat-open': ('karoryfer/hihats/hihat_BRD_open.wav', 2.2, 0.9),
    'tom-18': ('karoryfer/toms/tom_Szpaderski_18.wav', 1.5, 0.5),
    'tom-15': ('karoryfer/toms/tom_Szpaderski_15.wav', 1.4, 0.5),
    'tom-14': ('karoryfer/toms/tom_Szpaderski_14.wav', 1.3, 0.5),
    'ride-22': ('karoryfer/cymbals/ride_BRD_22.wav', 3.2, 1.6),
    'crash-17': ('karoryfer/cymbals/crash_BRD_17.wav', 4.2, 2.2),
    'jingles': ('karoryfer/percussion/canvas_head_drum_with_jingles_14.wav', 1.0, 0.5),
    # the garage kit
    'kick-20': ('karoryfer/kicks/kick_Polmuz_mod_20_clean.wav', 0.9, 0.3),
    'snare-12': ('karoryfer/snares/snare_12x5.wav', 1.0, 0.35),
    'clap-group': ('freesound/drums/clap/509526__synthnisse__claps.wav', 0.33, 0.06),
    'hat-tight': ('karoryfer/hihats/hihat_BRD_tight.wav', 0.4, 0.15),
    'tom-22': ('karoryfer/toms/tom_RMIF_22.wav', 1.6, 0.6),
    'cowbell': ('sgossner/VCSO-2-CE/Percussion/Cowbell1_Hit_v1_rr1_Sum.wav', 0.7, 0.25),
    'crash-16': ('karoryfer/cymbals/crash_UD_16.wav', 4.0, 2.2),
}


def read(path):
    with wave.open(str(path)) as w:
        n, ch, sw, sr = w.getnframes(), w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(n)
    if sw == 2:
        a = np.frombuffer(raw, '<i2').astype(np.float64) / 32768
    elif sw == 3:
        b = np.frombuffer(raw, np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        a = np.where(v >= 1 << 23, v - (1 << 24), v).astype(np.float64) / (1 << 23)
    else:
        raise SystemExit(f'{path}: {sw * 8}-bit is not handled')
    return a.reshape(-1, ch).mean(axis=1), sr


for name, (rel, keep, fade) in PICKS.items():
    x, sr = read(SRC / rel)
    assert sr == 44100, rel
    peak = np.abs(x).max()
    # start a few milliseconds before the first moment that is clearly the hit
    first = int(np.argmax(np.abs(x) > peak * 0.02))
    x = x[max(0, first - int(sr * 0.003)):]
    x = x[: int(keep * sr)].copy()
    f = min(len(x), int(fade * sr))
    x[len(x) - f:] *= np.linspace(1, 0, f) ** 2
    x[: 32] *= np.linspace(0, 1, 32)
    x *= 0.89 / np.abs(x).max()
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2')
    with wave.open(str(OUT / f'{name}.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    print(f'{name:14s} {len(x) / sr:4.2f} s  {len(pcm) * 2 // 1024:4d} KB  rms {20 * np.log10(np.sqrt((x ** 2).mean())):5.1f} dB')
