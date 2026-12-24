#!/usr/bin/env python3
"""synth_track.py OUT [--bpm 125] [--minutes 5]: a synthesized four-on-the-floor track in A minor for the release checks of preparation.

Kick on every beat, clap on two and four, an offbeat hat, a sixteenth bass line and a pad over Am F C G. The first and last sixteen bars
are without bass and pad, so there is something to find as sections. No recording is used. OUT ends in .wav, .flac or .mp3 (the last two are
encoded with ffmpeg). Ground truth: tempo as given, bar one on the first sample, A minor (8A). Needs numpy.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

SR = 44100
CHORDS = ((220.00, 261.63, 329.63), (174.61, 220.00, 261.63), (196.00, 261.63, 329.63), (196.00, 246.94, 293.66))   # Am F C G
BASS = (55.00, 43.65, 65.41, 49.00)                                                                                # A F C G


def track(bpm: float, minutes: float) -> np.ndarray:
    beat = 60.0 / bpm
    bars = int(minutes * 60 / (4 * beat))
    total = int(round(bars * 4 * beat * SR))
    out = np.zeros(total + SR)
    rng = np.random.default_rng(7)

    def put(t, x):
        a = int(round(t * SR))
        out[a:a + len(x)] += x[: len(out) - a]

    n = np.arange(int(0.35 * SR)) / SR
    kick = 0.9 * np.sin(2 * np.pi * (48 * n + 110 / 28 * (1 - np.exp(-28 * n)))) * np.exp(-n * 9)
    clap = 0.25 * rng.standard_normal(int(0.12 * SR)) * np.exp(-np.arange(int(0.12 * SR)) / SR * 35)
    hat = 0.12 * np.diff(rng.standard_normal(int(0.05 * SR) + 1)) * np.exp(-np.arange(int(0.05 * SR)) / SR * 90)
    m = np.arange(int(beat / 4 * SR * 0.9)) / SR
    pads = []
    for chord in CHORDS:
        k = np.arange(int(4 * beat * SR)) / SR
        env = np.minimum(1, k / 0.05) * np.minimum(1, (4 * beat - k) / 0.1)
        pads.append(0.05 * env * sum(np.sin(2 * np.pi * f * h * k) / h for f in chord for h in (1, 2)))
    for bar in range(bars):
        t0 = bar * 4 * beat
        chord = bar % 4
        full = 16 <= bar < bars - 16
        for i in range(4):
            put(t0 + i * beat, kick)
            put(t0 + (i + 0.5) * beat, hat)
            if i in (1, 3):
                put(t0 + i * beat, clap)
        if full:
            put(t0, pads[chord])
            for s in range(16):
                if s % 4 == 0:
                    continue                                           # the kick has the beat
                f = BASS[chord] * (2 if s % 8 == 7 else 1)
                put(t0 + s * beat / 4, 0.3 * np.tanh(3 * np.sin(2 * np.pi * f * m)) * np.exp(-m * 6) * np.minimum(1, m / 0.004))
    out = out[:total]
    return 0.89 * out / np.max(np.abs(out))


def write(path: Path, x: np.ndarray) -> None:
    wav = path if path.suffix == ".wav" else path.with_name(path.stem + ".tmp.wav")
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(np.repeat((x * 32767).astype("<i2"), 2).tobytes())
    if wav != path:
        codec = ["-c:a", "libmp3lame", "-b:a", "320k"] if path.suffix == ".mp3" else []
        subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(wav), *codec, str(path)], check=True)
        wav.unlink()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("--bpm", type=float, default=125.0)
    ap.add_argument("--minutes", type=float, default=5.0)
    a = ap.parse_args(argv)
    if a.out.suffix not in (".wav", ".flac", ".mp3"):
        ap.error("OUT must end in .wav, .flac or .mp3")
    write(a.out, track(a.bpm, a.minutes))
    return 0


if __name__ == "__main__":
    sys.exit(main())
