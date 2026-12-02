"""Loudness adapter (slice 1, task 8; C9): the `lautheit` content of a source.

`lufs_integriert` and `true_peak_db` come from `material["lautheit_quelle"]` (`lufs_integriert`, `echtspitze_dbtp`) when the material has them, else
from `werkstatt.lautheit.lautheit` on the decoded file (48 kHz stereo, the same BS.1770 chain as the workshop). `lufs_je_takt` is measured per
bar over the downbeats of the beats layer just written: the window of bar i runs from downbeat i to downbeat i+1 (only complete bars; a bar
that is silent is null), ungated, like `werkstatt.lautheit.lufs_je_takt` but through the real bar boundaries, so a tempo map does not skew it.
Without a beats layer the list is empty. Heavy parts (ffmpeg, scipy through werkstatt.fa) are imported and run only here, lazily, and sit behind
`lade_stereo48` / `k_filter` so a test can replace them.
"""
from __future__ import annotations

import math
import subprocess
import sys
from pathlib import Path

from . import generator as E

DJK = Path(__file__).resolve().parents[1]
SR = 48000


def lade_stereo48(pfad):
    """The file as float64 (n, 2) at 48 kHz (ffmpeg)."""
    import numpy as np
    roh = subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(pfad), "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(roh, dtype=np.float32).astype(np.float64).reshape(-1, 2)


def _werkstatt():
    for p in (str(DJK), str(DJK / "workshop")):
        if p not in sys.path:
            sys.path.insert(0, p)
    from werkstatt import fa, loudness as lautheit
    return fa, lautheit


def k_filter(x):
    return _werkstatt()[0].k_filter(x)


def lufs_je_takt(z, taktanfaenge_s, sr: int | None = None) -> list:
    """Ungated loudness per complete bar. `z` is the K-weighted signal (n, 2); `taktanfaenge_s` the downbeat seconds in order. One value per
    pair of neighbouring downbeats; null for a silent bar or a bar that reaches past the signal."""
    import numpy as np
    sr = sr or SR
    werte = []
    for a_s, b_s in zip(taktanfaenge_s, taktanfaenge_s[1:]):
        a, b = int(round(a_s * sr)), int(round(b_s * sr))
        if b <= a or b > len(z):
            werte.append(None)
            continue
        ms = float(np.mean(z[a:b] ** 2, axis=0).sum())
        werte.append(None if ms <= 1e-12 else round(-0.691 + 10.0 * math.log10(ms), 2))
    return werte


def aus_material(material, beats_eintraege, pfad) -> list:
    """The one `lautheit` entry. `material` may be None (no analysis yet): the integrated values are then measured on the file.
    `beats_eintraege`: the entries of the beats layer, or None."""
    lq = (material or {}).get("lautheit_quelle")
    x = None
    if lq and lq.get("lufs_integriert") is not None:
        lufs, peak = lq["lufs_integriert"], lq.get("echtspitze_dbtp")
    else:
        x = lade_stereo48(pfad)
        d = _werkstatt()[1].lautheit(x)
        lufs, peak = d["lufs_integriert"], d["echtspitze_dbtp"]
    anfaenge = [e["s"] for e in (beats_eintraege or []) if e["eins"]]
    je_takt = []
    if len(anfaenge) >= 2:
        x = lade_stereo48(pfad) if x is None else x
        je_takt = lufs_je_takt(k_filter(x), anfaenge)
    return [{"lufs_integriert": float(lufs), "true_peak_db": None if peak is None else float(peak), "lufs_je_takt": je_takt}]
