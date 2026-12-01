"""Synthetic stems with a known groove for the reference analysis tests (shared by test_referenz_groove and test_kick_rang).

Everything is generated at 48 kHz, mono float32, so the true answer is known: which 16th carries which hit, how far each hit
is shifted, which bass note sits where. No audio is checked in.

Sounds (plan P3-ref section 6): kick = sine sweep from 150 Hz down to f0 (tau 10 ms) with a 120 ms body decay and a 3 ms fade-in;
hat = high-passed noise of 30 ms; clap = band noise 800-1800 Hz; bass = sine plus 2nd harmonic with a 5 ms attack.
"""
import numpy as np
import soundfile as sf
from scipy import signal

SR = 48000
KICK_START_HZ = 150.0      # where the sweep starts
KICK_TAU_S = 0.010         # sweep time constant
KICK_BODY_S = 0.120        # body decay time constant
KICK_FADE_S = 0.003        # fade-in against clicks
RNG_SEED = 7


def beat_liste(takte, bpm=124.0, start_s=0.5, bpm_ende=None):
    """Consecutive beat times (s) for `takte` bars plus the closing beat (4 * takte + 1 values).
    bpm_ende: the tempo ramps linearly over the beats from bpm to bpm_ende (tempo drift)."""
    n = 4 * takte
    bpm_je = np.linspace(bpm, bpm if bpm_ende is None else bpm_ende, n)
    return start_s + np.r_[0.0, np.cumsum(60.0 / bpm_je)]


def schritt_zeit(beats, takt, schritt):
    """Time (s) of 16th `schritt` (0..15) of bar `takt` (0-based) on the given beat list (linear inside a beat)."""
    i = 4 * takt + schritt // 4
    if i + 1 >= len(beats):
        return float(beats[-1])
    return float(beats[i] + (schritt % 4) / 4.0 * (beats[i + 1] - beats[i]))


def _kick(f0, harm_db, abkling_s=KICK_BODY_S):
    t = np.arange(int((0.45 if abkling_s <= KICK_BODY_S else 1.6) * SR)) / SR
    phase = 2 * np.pi * (f0 * t + (KICK_START_HZ - f0) * KICK_TAU_S * (1 - np.exp(-t / KICK_TAU_S)))
    y = np.sin(phase)
    if harm_db is not None:
        y = y + 10 ** (harm_db / 20.0) * np.sin(2 * phase)
    return 0.8 * y * np.exp(-t / abkling_s) * np.minimum(1.0, t / KICK_FADE_S)


def _hut(rng):
    n = int(0.030 * SR)
    t = np.arange(n) / SR
    roh = signal.sosfilt(signal.butter(4, 7000, "highpass", fs=SR, output="sos"), rng.standard_normal(n))
    return 0.25 * roh * np.exp(-t / 0.010) * np.minimum(1.0, t / 0.0005)


def _klatsche(rng):
    n = int(0.090 * SR)
    t = np.arange(n) / SR
    roh = signal.sosfilt(signal.butter(4, [800, 1800], "bandpass", fs=SR, output="sos"), rng.standard_normal(n))
    return 1.2 * roh * np.exp(-t / 0.030) * np.minimum(1.0, t / 0.001)


def _bass(midi, dauer_s):
    f = 440.0 * 2 ** ((midi - 69) / 12.0)
    n = int(round(dauer_s * SR))
    t = np.arange(n) / SR
    y = np.sin(2 * np.pi * f * t) + 0.4 * np.sin(4 * np.pi * f * t)
    ein = np.minimum(1.0, t / 0.005)
    aus = np.minimum(1.0, (n / SR - t) / 0.005)
    return 0.5 * y * ein * aus


def _addiere(x, klang, zeit_s):
    a = int(round(zeit_s * SR))
    if a < 0 or a >= len(x):
        return
    e = min(len(x), a + len(klang))
    x[a:e] += klang[:e - a]


def drums_spur(beats, takte, muster, f0=55.0, harm_db=None, versatz_ms=None, ungerade_hat_ms=0.0):
    """Mono drum stem. muster(takt) -> {"kick": [steps], "clap": [steps], "hats": [steps]} (steps 0..15, missing = none).
    versatz_ms: {"kick"|"clap"|"hats": ms} moves every hit of that instrument (positive = later).
    ungerade_hat_ms: extra delay of the hats on odd 16ths (swing), in ms."""
    rng = np.random.default_rng(RNG_SEED)
    versatz_ms = versatz_ms or {}
    x = np.zeros(int((beats[-1] + 1.0) * SR), dtype=np.float64)
    kick, hut, klatsche = _kick(f0, harm_db), _hut(rng), _klatsche(rng)
    for b in range(takte):
        m = muster(b)
        for s in m.get("kick", []):
            _addiere(x, kick, schritt_zeit(beats, b, s) + versatz_ms.get("kick", 0.0) / 1000.0)
        for s in m.get("clap", []):
            _addiere(x, klatsche, schritt_zeit(beats, b, s) + versatz_ms.get("clap", 0.0) / 1000.0)
        for s in m.get("hats", []):
            extra = ungerade_hat_ms if s % 2 else 0.0
            _addiere(x, hut, schritt_zeit(beats, b, s) + (versatz_ms.get("hats", 0.0) + extra) / 1000.0)
    return x.astype(np.float32)


def bass_spur(beats, takte, noten, versatz_ms=0.0):
    """Mono bass stem. noten(takt) -> [(step, midi, laenge_in_16teln)]; versatz_ms moves the onsets (late = positive).
    The note ends where it should (onset + length), so the length stays what the list says."""
    x = np.zeros(int((beats[-1] + 1.0) * SR), dtype=np.float64)
    for b in range(takte):
        for s, midi, lg in noten(b):
            t0 = schritt_zeit(beats, b, s)
            dauer = schritt_zeit(beats, b, s + lg)
            _addiere(x, _bass(midi, dauer - t0), t0 + versatz_ms / 1000.0)
    return x.astype(np.float32)


def fuell_spur(beats, takte, an, hz=(220.0, 330.0)):
    """Mono pad (stand-in for other / vocals): steady sine pair in the bars where an(takt) is true."""
    x = np.zeros(int((beats[-1] + 1.0) * SR), dtype=np.float64)
    for b in range(takte):
        if not an(b):
            continue
        a, e = int(beats[4 * b] * SR), int(beats[4 * b + 4] * SR)
        t = np.arange(e - a) / SR
        x[a:e] += sum(0.15 * np.sin(2 * np.pi * f * t) for f in hz)
    return x.astype(np.float32)


def kick_datei(pfad, f0=58.0, abkling_s=KICK_BODY_S, pegel_db=0.0, vorlauf_s=0.0, harm_db=None):
    """One kick as a mono WAV (kick ranking tests): f0, body decay, level in dB, silence before the kick."""
    k = _kick(f0, harm_db, abkling_s) * 10 ** (pegel_db / 20.0)
    x = np.r_[np.zeros(int(vorlauf_s * SR)), k].astype(np.float32)
    sf.write(str(pfad), x, SR, subtype="FLOAT")
    return str(pfad)


def hat_datei(pfad):
    """One closed hat as a mono WAV: the candidate that is no kick."""
    x = np.r_[np.zeros(int(0.005 * SR)), _hut(np.random.default_rng(RNG_SEED))].astype(np.float32)
    sf.write(str(pfad), x, SR, subtype="FLOAT")
    return str(pfad)


def schreibe(pfad, x):
    sf.write(str(pfad), np.stack([x, x], 1), SR, subtype="FLOAT")
    return str(pfad)


def raster_datei(pfad, beats, beat0=0):
    import json
    pfad.write_text(json.dumps({"beats_s": [float(b) for b in beats], "beat0": int(beat0)}))
    return str(pfad)


# --- ready-made patterns -------------------------------------------------------------------------------------------
def muster_vierviertel(_takt):
    """Kick 0/4/8/12, clap 4/12, hats on the off-beat 8ths 2/6/10/14 (test 2 of the plan)."""
    return {"kick": [0, 4, 8, 12], "clap": [4, 12], "hats": [2, 6, 10, 14]}


def muster_hats16(_takt):
    """Kick 0/4/8/12 and hats on every 16th (swing tests)."""
    return {"kick": [0, 4, 8, 12], "hats": list(range(16))}


def noten_fis_gis(_takt):
    """F#1 on step 2 (3 steps long), G#1 on step 10 (6 steps long) in every bar (test 6)."""
    return [(2, 30, 3), (10, 32, 6)]
