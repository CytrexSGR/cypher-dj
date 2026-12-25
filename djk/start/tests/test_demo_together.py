#!/usr/bin/env python3
"""demo_together.py with a recording past the first segment cut: the recorder renames master.wav to master-01.wav and
continues in master-02.wav (<stem>.segmente.json), so the join has to read the segments as one file."""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np

SKRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "demo_together.py")
R = 48000


def ff(*args, daten=None):
    return subprocess.run(["ffmpeg", "-v", "error", "-y", *args], input=daten, check=True, capture_output=True).stdout


def schreibe(pfad, x):
    ff("-f", "f32le", "-ar", str(R), "-ac", "2", "-i", "-", "-c:a", "pcm_f32le", pfad, daten=np.repeat(x, 2).tobytes())


def mono8k(pfad):
    return np.frombuffer(ff("-i", pfad, "-map", "a:0", "-ac", "1", "-ar", "8000", "-f", "f32le", "-"), dtype=np.float32)


def test_segmented_recording_is_joined():
    with tempfile.TemporaryDirectory() as d:
        x = (np.random.default_rng(1).standard_normal(40 * R) * 0.1).astype(np.float32)
        schreibe(f"{d}/master-01.wav", x[:20 * R])
        schreibe(f"{d}/master-02.wav", x[20 * R:])
        json.dump({"rate": R, "kanaele": 2, "gesamt_samples": 40 * R, "segmente": [
            {"datei": "master-01.wav", "start_sample": 0, "samples": 20 * R},
            {"datei": "master-02.wav", "start_sample": 20 * R, "samples": 20 * R}]}, open(f"{d}/master.segmente.json", "w"))
        json.dump({"frames": 40 * R}, open(f"{d}/master.wav.json", "w"))
        schreibe(f"{d}/obs.wav", x[17 * R:28 * R])   # the OBS sound: 17 s in, across the cut at 20 s
        ff("-f", "lavfi", "-i", "color=c=black:s=64x64:r=10:d=11", "-i", f"{d}/obs.wav", "-c:v", "mpeg4", "-c:a", "pcm_s16le",
           "-shortest", f"{d}/obs.mkv")
        r = subprocess.run([sys.executable, SKRIPT, f"{d}/obs.mkv", f"{d}/master.wav", f"{d}/demo.mp4"], capture_output=True, text=True)
        assert r.returncode == 0, r.stdout + r.stderr
        assert abs(json.loads(r.stdout)["versatz_s"] - 17.0) < 0.01, r.stdout
        a, v = mono8k(f"{d}/demo.mp4"), mono8k(f"{d}/obs.mkv")
        for von in (1, 6):   # before and after the cut: the sound of the result is the recording, at the same place
            u, w = a[von * 8000:(von + 2) * 8000], v[von * 8000:(von + 2) * 8000]
            assert len(u) == len(w) and float(np.dot(u, w) / np.sqrt(np.dot(u, u) * np.dot(w, w))) > 0.9
        assert sorted(os.listdir(d)) == ["demo.mp4", "master-01.wav", "master-02.wav", "master.segmente.json", "master.wav.json",
                                         "obs.mkv", "obs.wav"]   # no joined copy stays on disk


if __name__ == "__main__":
    test_segmented_recording_is_joined()
    print("ok")
