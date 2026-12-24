"""Builds the shipped sounds of the Marschbefehl starter (../sounds) as FLAC: own synthesised hits, own breaks, own voice lines.

    python3 make_sounds.py [--out DIR] drums breaks                 everything that is computed here, from this folder alone
    python3 make_sounds.py [--out DIR] --words KIT_FOLDER words     the three words of the night, cut from the kit they were played from
    python3 make_sounds.py [--out DIR] --tts URL voice              the fourteen commands, from a Qwen3-TTS server (voice "vesper")

Needs numpy, scipy and soundfile. The drum hits and breaks are physical models plus noise (instruments.py, breaks.py, render.py,
mischen.py); no recording goes in. The voice is a synthetic one designed from a text description, no real person."""
import argparse
import json
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt, resample_poly

sys.path.insert(0, str(Path(__file__).resolve().parent))
import instruments as I  # noqa: E402

SR = 48000
OUT = Path(__file__).resolve().parents[1] / 'sounds'
ARGS = argparse.Namespace(words=None, tts=None)


def save(name, x, peak_db=None, subtype='PCM_16'):
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[:, None]
    if peak_db is not None:
        x = x / np.abs(x).max() * 10 ** (peak_db / 20)
    sf.write(OUT / f'{name}.flac', x.astype(np.float32), SR, subtype=subtype, format='FLAC')


def trim(x, floor_db=-60, tail=0.02):
    a = np.abs(x) if x.ndim == 1 else np.abs(x).max(1)
    i = np.where(a > a.max() * 10 ** (floor_db / 20))[0]
    y = x[: min(len(x), i[-1] + int(tail * SR))].copy()
    k = min(len(y), 480)
    y[-k:] *= np.linspace(1, 0, k) if y.ndim == 1 else np.linspace(1, 0, k)[:, None]
    return y


def stereo(x, seed, width=0.12):
    """A little decorrelated room on one side, so hats and cymbals are not a point in the middle."""
    r = np.random.default_rng(seed)
    n = int(0.012 * SR)
    ir = r.standard_normal(n) * np.exp(-np.arange(n) / (0.003 * SR))
    ir /= np.sqrt((ir ** 2).sum())
    side = np.convolve(x, ir)[: len(x)] * width
    side = sosfilt(butter(2, 300, 'highpass', fs=SR, output='sos'), side)
    return np.stack([x + side, x - side], 1)


def noise_hit(seed, lo, hi, env, n):
    r = np.random.default_rng(seed)
    x = sosfilt(butter(2, [lo, hi], 'bandpass', fs=SR, output='sos'), r.standard_normal(n))
    return x * env


def clap():
    n = int(0.28 * SR)
    t = np.arange(n) / SR
    env = np.zeros(n)
    for d in (0.0, 0.009, 0.019):
        env += np.where(t >= d, np.exp(-(t - d) / 0.005), 0) * (t < d + 0.009)
    env += np.where(t >= 0.028, np.exp(-(t - 0.028) / 0.07), 0)
    return noise_hit(7, 900, 3200, env, n)


def shaker():
    n = int(0.11 * SR)
    t = np.arange(n) / SR
    env = (1 - np.exp(-t / 0.008)) * np.exp(-t / 0.028)
    return noise_hit(9, 5200, 12000, env, n)


def rng(i):
    return np.random.default_rng(100 + i)


def drums():
    kick = I.Kick(31, f0=50, punch=3.2, ptau=0.025, decay=0.2, click=1.4, drive=2.0)
    ghost = I.Snare(12, f0=212, ring=0.095, wire_tau=0.11, crack=1.0)
    crack = I.Snare(22, f0=232, ring=0.085, wire_tau=0.11, wire_lo=1700, wire_hi=9800, crack=1.2)
    back = I.Snare(42, f0=184, ring=0.13, wire_tau=0.16, body=1.6, crack=1.2, shell=0.4)
    hat, ride, crash = I.hat(13, 1.0), I.ride(14, 1.0, bell=0.12, length=0.8), I.crash(15)
    save('bd', trim(kick.hit(1.0, rng(1))), -7.0)
    save('sd0', trim(ghost.hit(0.6, rng(2))), -9.0)
    save('sd1', trim(crack.hit(0.95, rng(3))), -8.0)
    save('sd2', trim(back.hit(1.0, rng(4), rim=True)), -8.0)
    save('rim', trim(ghost.sidestick(0.9, rng(5))), -12.0)
    save('cp', trim(stereo(clap(), 1, 0.25)), -13.0)
    for name, f0, i in (('lt', 88, 6), ('mt', 122, 7), ('ht', 164, 8)):
        save(name, trim(I.Tom(16 + i, f0).hit(0.95, rng(i))), -10.0)
    save('oh0', trim(stereo(hat.hit(0.7, rng(9), length=0.30, decay=0.85), 2)), -14.0)
    save('oh1', trim(stereo(hat.hit(0.8, rng(10), length=0.45, decay=1.2), 3)), -12.0)
    save('rd', trim(stereo(ride.hit(0.75, rng(11), length=1.2, decay=0.8), 4)), -15.0)
    save('sh', trim(stereo(shaker(), 5, 0.3)), -17.0)
    save('cr', trim(stereo(crash.hit(0.95, rng(12), length=2.4), 6, 0.3), -52), -14.0)


def breaks():
    import render
    with tempfile.TemporaryDirectory() as tmp:
        render.main([], tmp)
        for f in sorted(Path(tmp).glob('*.wav')):
            x, sr = sf.read(f, always_2d=True)
            assert sr == SR and len(x) == 271059, (f, sr, len(x))
            save('break_' + f.stem.split('_')[0], x)


def words():
    if ARGS.words is None:
        sys.exit('words: --words KIT_FOLDER is needed')
    rec = Path(ARGS.words)
    kit = json.loads((rec / 'kit.json').read_text())
    by = {k['name']: k for k in kit['klaenge']}
    for w in ('dont', 'dontbenice', 'dirty'):
        x = np.fromfile(rec / by[f'{w}:0']['datei'], dtype='<f4').reshape(-1, 2)
        save(f'word_{w}', x)


LINES = {'march': 'March.', 'keep': 'Keep marching.', 'order': "That's an order.", 'left': 'Left.', 'right': 'Right.',
         'wakeup': 'Wake up!', 'run': 'Run!', 'move': 'Move!', 'lose': 'Lose control.', 'again': 'Here we go again.',
         'breathe': 'Breathe.', 'down': 'Come down with me.', 'under': 'Deep... underground.', 'dismissed': 'Dismissed.'}


def voice():
    raw = Path(tempfile.gettempdir()) / 'marschbefehl-tts'   # kept between runs: the server is asked once per line
    raw.mkdir(exist_ok=True)
    for name, text in LINES.items():
        p = raw / f'{name}.wav'
        if not p.exists():
            if ARGS.tts is None:
                sys.exit('voice: --tts URL is needed')
            body = json.dumps({'text': text, 'language': 'english', 'stimme': 'vesper'}).encode()
            req = urllib.request.Request(ARGS.tts, data=body, headers={'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=180) as r:
                p.write_bytes(r.read())
        x, sr = sf.read(p)
        x = x.mean(1) if x.ndim > 1 else x
        if sr != SR:
            x = resample_poly(x, SR, sr)
        x = sosfilt(butter(2, 130, 'highpass', fs=SR, output='sos'), x)
        e = np.sqrt(np.convolve(x * x, np.ones(480) / 480, 'same'))
        i = np.where(e > e.max() * 10 ** (-32 / 20))[0]
        x = x[max(0, i[0] - 240): i[-1] + 1200]
        x = np.tanh(2.2 * x / np.abs(x).max())
        k = 720
        x[-k:] *= np.linspace(1, 0, k)
        x[:48] *= np.linspace(0, 1, 48)
        x *= 0.7 / np.abs(x).max()
        save(f'voice_{name}', x)
        print(name, round(len(x) / SR, 2), 's')


def main(argv=None):
    global OUT, ARGS
    p = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    p.add_argument('--out', type=Path, default=OUT)
    p.add_argument('--words', help='kit folder that holds dont, dontbenice and dirty')
    p.add_argument('--tts', help='URL of the speech route of a Qwen3-TTS server')
    p.add_argument('steps', nargs='+', choices=('drums', 'breaks', 'words', 'voice'))
    ARGS = p.parse_args(argv)
    OUT = ARGS.out
    OUT.mkdir(parents=True, exist_ok=True)
    for step in ARGS.steps:
        globals()[step]()
    print('files', len(list(OUT.glob('*.flac'))), 'bytes', sum(f.stat().st_size for f in OUT.glob('*.flac')))


if __name__ == '__main__':
    main()
