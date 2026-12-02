"""Groove analysis of a reference track from its separated stems (P3-ref, task T1).

From the drum and bass stem (plus optional other / vocals) and the beat list of the track it reads off what a producer needs to rebuild the feel:
  - structure per bar (which stems carry energy) and the sections intro / drop / break / drums / outro,
  - the drum pattern of a window on the 16th grid in four bands (kick, clap, hats, perc) with micro timing,
  - swing over the hit steps only, the kick fundamental, and the bass notes per 16th with micro timing, length and velocity,
  - from version 2 the melody notes (`melodie.noten`, same shape as `bass.noten`): one voice from the first of the other / vocals / piano
    stems that carries a line in the window (SwiftF0 + YIN curve of werkstatt.noten_netz, cut into notes here).

Micro timing has a zero point: the 16th grid of every bar is moved by the median kick onset of that bar (kick_messer.einsaetze), so all
`mikro_ms` are relative to the kick, not to the beat card. Without a kick the raster is the zero point (`anker` = "raster").

The beats are used exactly as given (no single BPM is assumed, a tempo drift is followed bar by bar).

Memory: the structure runs block by block in float32 with a causal filter (no whole-track float64 copy); everything else only looks at the
window (a few bars plus 1 s each side).

Command line:
  python -m werkstatt.reference_groove --stem drums=WAV --stem bass=WAV [--stem other=WAV] [--stem vocals=WAV] [--stem piano=WAV]
      --raster RASTER.json --aus GROOVE.json [--fenster-takt N] [--bass-takte K]
  RASTER.json = {"beats_s": [s0, s1, ...], "beat0": k0}: stem-file seconds of consecutive integer clip beats k0, k0+1, ...;
  a bar starts at every k with k % 4 == 0.
stdout: exactly one JSON line, the short answer (status "ok"), or {"status": "fehler", "grund", "text"} with exit code 2.
--aus: the full file (schema 1). Error reasons: stem_fehlt, raster_kurz, format_falsch.
"""
import argparse
import importlib.util
import json
import sys

import numpy as np
import soundfile as sf
from scipy import signal

from werkstatt import fa, kick_meter as kick_messer

VERSION = 2          # 2: melodie.noten (one-voice notes of the other / vocals / piano stem)
SR = fa.SR

# --- structure ---------------------------------------------------------------------------------------------------------
STRUKTUR_SPALTEN = ("kick", "hats", "drums", "bass", "other", "vocals")
BAND_KICK_STRUKTUR = (30, 150)       # Hz: kick energy of the drum stem
BAND_HATS_STRUKTUR = (6000, 16000)   # Hz: hat energy of the drum stem
BEZUG_PERZENTIL = 90                 # a column's loudness is measured against its own 90th percentile over the bars
AN_DB = -12.0                        # on = at most 12 dB below that reference
STILL_DB = -80.0                     # absolute floor (dB mean power per bar): a silent stem is never "on", whatever its reference
TAKTE_MIN = 2                        # a section run shorter than this is absorbed by the section before it
ABSCHNITTE_MAX = 24                  # sections in the short answer
BLOCK = 1 << 20                      # frames per block when streaming a stem

# --- window and pattern ------------------------------------------------------------------------------------------------
MIN_TAKTE = 8                        # fewer bars: raster_kurz
FENSTER_TAKTE = 16                   # default analysis window in bars
BASS_TAKTE = 8                       # default bars of bass tokens in the short answer
BAENDER = (("kick", (30, 150)), ("clap", (800, 3000)), ("hats", (6000, 16000)), ("perc", (300, 800)))   # pattern bands in Hz
ENV_RATE = 8000                      # Hz: envelope rate of the step analysis (same as kick_messer.TAKT)
SUCH = 0.4                           # search range of a step: +-0.4 step around the kick-anchored grid (the neighbours stay outside)
TREFFER = 0.3                        # strength relative to the band's strongest step: from here a step is a hit
X_STARK = 0.6                        # from here "x", between TREFFER and here "o"
STEIGUNG_MS = 1.0                    # smoothing of the envelope slope (ms)
ANKER_MIN = 0.25                     # share of beats with a measurable kick from which the kick is the zero point

# --- swing -------------------------------------------------------------------------------------------------------------
SWING_BAENDER = ("hats", "perc")     # preference order
SWING_MAD_MS = 5.0                   # sure = median absolute deviation of the timings of even and odd hits at most this

# --- kick fundamental --------------------------------------------------------------------------------------------------
KICK_FENSTER_S = (0.020, 0.120)      # analysis window after the kick onset: the sweep is over, the body still sounds
KICK_HZ = (35.0, 120.0)              # search range of the fundamental
KICK_FFT = 1 << 17                   # zero-padded FFT (0.37 Hz per bin)

# --- bass --------------------------------------------------------------------------------------------------------------
BASS_BAND = (30, 400)                # Hz: as midi_aus_stem.BASS_BAND
BASS_SUCH_S = 0.040                  # onset refinement: steepest envelope rise this far around the grid
BASS_GLATT_S = 0.020                 # RMS window of the bass envelope: wider than the beating of fundamental and 2nd harmonic (about 19 ms at 52 Hz)
BASS_ENDE = 0.30                     # a note ends where the envelope falls to this share of its top
BASS_SCHRITT = 0.25                  # beat grid of the notes
BASS_NACH = 3                        # 16ths of tail after the bar in the slice: the cut and the cyclic wrap of bass_x stay clear of the bar
BASS_ANSATZ_S = 0.010                # window of the power curve for the onset time
BASS_ANSATZ_ANTEIL = 0.20            # onset = where the power has risen this share (10 ms window = one power ripple of a 50 Hz sine; 50 % lands ~6 ms late)
BASS_ANSTIEG = 1.3                   # a real attack lifts the envelope: top within 40 ms after the onset at least this much above the level just before it
BASS_LEISE = 1e-4                    # peak below this: the bass is silent

# --- melody (one voice, from the first of these stems that yields notes in the window) ---------------------------------
MELODIE_STEMS = ("other", "vocals", "piano")
MELODIE_MIN_NOTEN = 4                # fewer notes in the window: the stem carries no melody, the next stem is tried
MELODIE_GLATT = 7                    # frames of the median filter over the pitch curve (hop 256 = 5.3 ms): 37 ms
MELODIE_LUECKE = 4                   # unvoiced frames that do not end a note
MELODIE_MIN_FR = 5                   # a pitch segment shorter than this many frames is merged into its neighbour (26 ms)
MELODIE_SPLIT_ANSTIEG = 2.0          # a same-pitch note is split where the envelope rises to this multiple of its recent minimum
MELODIE_SPLIT_ABSTAND_FR = 15        # ... but not earlier than this after the start of the note (80 ms)
MELODIE_ANSATZ_ANTEIL = 0.20         # onset = where the envelope reaches this share of its peak (as the bass)


class Fehler(Exception):
    def __init__(self, grund, text):
        super().__init__(text)
        self.grund, self.text = grund, text


# =================================================================================================================== beats / bars
def _beat_raster(pfad):
    try:
        r = json.load(open(pfad))
        beats = np.asarray(r["beats_s"], dtype=float)
        beat0 = int(r["beat0"])
    except Exception as e:
        raise Fehler("format_falsch", f"RASTER.json unreadable: {e}")
    if beats.ndim != 1 or len(beats) < 5 or not np.all(np.isfinite(beats)) or np.any(np.diff(beats) <= 0):
        raise Fehler("format_falsch", "beats_s must be a rising list of seconds")
    return beats, beat0


def _takte(beats, beat0, dauer_s):
    """(first index with k % 4 == 0, number of complete bars inside the audio)."""
    i0 = (-beat0) % 4
    n = 0
    while i0 + 4 * n + 4 < len(beats) and beats[i0 + 4 * n + 4] <= dauer_s + 1e-3:
        n += 1
    return i0, n


def _schritt_zeiten(b5):
    """16 step times of a bar from its 5 beat times (linear inside a beat)."""
    b5 = np.asarray(b5, dtype=float)
    return np.concatenate([b5[j] + np.arange(4) / 4.0 * (b5[j + 1] - b5[j]) for j in range(4)])


# =================================================================================================================== structure
def _takt_leistung(pfad, kanten_smp, filter_liste):
    """Mean power per bar for each filter (None = unfiltered), streamed block by block (float32 reading, causal sos filter with state)."""
    n = len(kanten_smp) - 1
    acc = np.zeros((len(filter_liste), n))
    zi = [None if s is None else np.zeros((s.shape[0], 2)) for s in filter_liste]
    pos = 0
    with sf.SoundFile(pfad) as f:
        while True:
            blk = f.read(BLOCK, dtype="float32", always_2d=True)
            if len(blk) == 0:
                break
            x = blk.mean(axis=1).astype(np.float64)
            takt = np.searchsorted(kanten_smp, np.arange(pos, pos + len(x)), side="right") - 1
            gut = (takt >= 0) & (takt < n)
            for k, s in enumerate(filter_liste):
                y = x
                if s is not None:
                    y, zi[k] = signal.sosfilt(s, x, zi=zi[k])
                if gut.any():
                    acc[k] += np.bincount(takt[gut], weights=y[gut] ** 2, minlength=n)[:n]
            pos += len(x)
    return acc / np.maximum(1, np.diff(kanten_smp))


def _struktur(stems, kanten_s):
    kanten = np.rint(np.asarray(kanten_s) * SR).astype(np.int64)
    n = len(kanten) - 1
    db = {}
    if "drums" in stems:
        p = _takt_leistung(stems["drums"], kanten, [fa.sos_band(*BAND_KICK_STRUKTUR), fa.sos_band(*BAND_HATS_STRUKTUR), None])
        db["kick"], db["hats"], db["drums"] = (10 * np.log10(p[i] + 1e-12) for i in range(3))
    for name in ("bass", "other", "vocals"):
        if name in stems:
            db[name] = 10 * np.log10(_takt_leistung(stems[name], kanten, [None])[0] + 1e-12)
    for name in STRUKTUR_SPALTEN:
        db.setdefault(name, np.full(n, -120.0))
    bezug = {c: float(np.percentile(db[c], BEZUG_PERZENTIL)) for c in STRUKTUR_SPALTEN}
    an = {c: (db[c] > STILL_DB) & (db[c] - bezug[c] > AN_DB) for c in STRUKTUR_SPALTEN}
    return db, bezug, an


def _etiketten(an):
    """Section label per bar: drop = kick and bass; break = kick off after a kick was heard; drums = kick without bass between drops;
    intro = leading run before any drop or break; outro = everything after the last drop."""
    kick, bass = an["kick"], an["bass"]
    n = len(kick)
    drops = np.flatnonzero(kick & bass)
    letzter = int(drops[-1]) if len(drops) else None
    lab, kick_gehoert, vorn = [], False, True
    for b in range(n):
        if letzter is not None and b > letzter:
            lab.append("outro")
        elif kick[b] and bass[b]:
            lab.append("drop")
            vorn = False
        elif not kick[b]:
            lab.append("break" if kick_gehoert else "intro")
            vorn = vorn and not kick_gehoert
        else:
            lab.append("intro" if vorn else "drums")
        kick_gehoert = kick_gehoert or bool(kick[b])
    return lab


def _laeufe(lab):
    out = []
    for i, art in enumerate(lab):
        if out and out[-1][2] == art:
            out[-1][1] = i
        else:
            out.append([i, i, art])
    return out


def _abschnitte(lab, an):
    """Runs of equal labels; runs shorter than TAKTE_MIN go to the run before (the first one to the run after)."""
    lab = list(lab)
    while True:
        lf = _laeufe(lab)
        kurz = [k for k, (a, e, _) in enumerate(lf) if e - a + 1 < TAKTE_MIN]
        if not kurz or len(lf) == 1:
            break
        k = kurz[0]
        a, e, _ = lf[k]
        ziel = lf[k - 1][2] if k > 0 else lf[k + 1][2]
        for i in range(a, e + 1):
            lab[i] = ziel
    out = []
    for a, e, art in _laeufe(lab):
        namen = [c for c in ("kick", "hats", "bass", "other", "vocals") if an[c][a:e + 1].mean() >= 0.5]
        if not an["kick"][a:e + 1].mean() >= 0.5 and not an["hats"][a:e + 1].mean() >= 0.5 and an["drums"][a:e + 1].mean() >= 0.5:
            namen.insert(0, "drums")
        out.append({"von": a + 1, "bis": e + 1, "art": art, "an": " ".join(namen)})
    return out


def _fenster(abschnitte, n, fenster_takte):
    """Window (0-based first bar, end exclusive): the middle of the longest drop, else of the longest kick section, else the start."""
    N = min(fenster_takte, n)
    for arten in (("drop",), ("drums", "intro", "outro")):
        kand = [a for a in abschnitte if a["art"] in arten and "kick" in a["an"].split()]
        if kand:
            s = max(kand, key=lambda a: a["bis"] - a["von"])
            lg = s["bis"] - s["von"] + 1
            if lg >= N:
                w0 = s["von"] - 1 + (lg - N) // 2
                return w0, w0 + N
            return s["von"] - 1, min(n, s["von"] - 1 + (lg if lg >= 4 else N))   # a very short section: take the bars after it as well
    return 0, N


# =================================================================================================================== window analysis
def _lies(pfad, t0, t1):
    with sf.SoundFile(pfad) as f:
        a = int(round(t0 * SR))
        f.seek(min(a, f.frames))
        x = f.read(int(round((t1 - t0) * SR)), dtype="float32", always_2d=True).mean(axis=1).astype(np.float64)
    return x


def _huelle(x, band):
    f = signal.sosfiltfilt(fa.sos_band(*band), x)
    env = fa.huellkurve(f)
    w = max(1, int(0.002 * SR))
    return np.convolve(env, np.ones(w) / w, "same")[:: SR // ENV_RATE]


def _anstieg(e, a, z):
    """Strongest slope of e[a:z] and its (fractional) index: the point of steepest rise, as kick_messer does for the kick."""
    a = max(0, a)
    z = min(len(e), z)
    if z - a < 8:
        return 0.0, None
    d = np.diff(e[a:z])
    w = max(1, int(STEIGUNG_MS / 1000 * ENV_RATE))
    d = np.convolve(d, np.ones(w) / w, "same")
    k = int(np.argmax(d))
    if d[k] <= 0:
        return 0.0, None
    f = 0.0
    if 0 < k < len(d) - 1:
        q = d[k - 1] - 2 * d[k] + d[k + 1]
        f = 0.5 * (d[k - 1] - d[k + 1]) / q if q != 0 else 0.0
    return float(d[k]), a + k + 0.5 + f


def _muster(env, grid, schritt_s):
    """grid: (bars, 16) kick-anchored step times in s of the segment. Returns strength and time (s) per bar and step."""
    nb = grid.shape[0]
    R, T = np.zeros((nb, 16)), np.full((nb, 16), np.nan)
    for b in range(nb):
        r = SUCH * schritt_s[b]
        for s in range(16):
            st, idx = _anstieg(env, int((grid[b, s] - r) * ENV_RATE), int((grid[b, s] + r) * ENV_RATE))
            if idx is not None:
                R[b, s], T[b, s] = st, idx / ENV_RATE
    return R, T


def _band_ergebnis(name, band, R, T, grid):
    med = np.median(R, axis=0)
    ref = float(med.max())
    if ref <= 1e-9:
        return {"name": name, "hz": list(band), "muster": "." * 16, "staerke": [0.0] * 16, "treffer": [False] * 16,
                "mikro": [None] * 16, "streuung": [None] * 16, "ms": [[] for _ in range(16)]}
    rel = med / ref
    ms = [[] for _ in range(16)]
    for s in range(16):
        for b in range(R.shape[0]):
            if R[b, s] >= TREFFER * ref and np.isfinite(T[b, s]):
                ms[s].append((T[b, s] - grid[b, s]) * 1000.0)
    treffer = [bool(rel[s] >= TREFFER and ms[s]) for s in range(16)]
    zeichen = "".join(("x" if rel[s] >= X_STARK else "o") if treffer[s] else "." for s in range(16))
    mikro = [float(np.median(ms[s])) if treffer[s] else None for s in range(16)]
    streu = [float(np.median(np.abs(np.asarray(ms[s]) - np.median(ms[s])))) if treffer[s] else None for s in range(16)]
    return {"name": name, "hz": list(band), "muster": zeichen, "staerke": [float(v) for v in rel], "treffer": treffer,
            "mikro": mikro, "streuung": streu, "ms": ms}


def _swing(baender, schritt_ms):
    """Swing over hit steps only: (result or None, reason or None)."""
    gefunden_treffer = gefunden_gerade = False
    for name in SWING_BAENDER:
        b = baender[name]
        if not any(b["treffer"]):
            continue
        gefunden_treffer = True
        ger = [s for s in range(0, 16, 2) if b["treffer"][s]]
        ung = [s for s in range(1, 16, 2) if b["treffer"][s]]
        if not ung:
            continue
        if not ger:
            gefunden_gerade = True
            continue
        med_g = float(np.median([b["mikro"][s] for s in ger]))
        med_u = float(np.median([b["mikro"][s] for s in ung]))
        mad = 0.0
        for gruppe, m in ((ger, med_g), (ung, med_u)):
            alle = np.concatenate([b["ms"][s] for s in gruppe])
            mad = max(mad, float(np.median(np.abs(alle - np.median(alle)))))
        sicher = len(ger) >= 2 and len(ung) >= 2 and mad <= SWING_MAD_MS
        return {"prozent": round(50.0 * (1.0 + (med_u - med_g) / schritt_ms), 1), "ms": round(med_u - med_g, 1), "band": name,
                "sicher": bool(sicher)}, None
    if not gefunden_treffer:
        return None, "keine_treffer"
    return None, "keine_geraden_16tel" if gefunden_gerade else "keine_ungeraden_16tel"


def _kick_grund(x, onsets_s, nb):
    """Fundamental of the kick: mean power spectrum of the separate windows after the onsets, peak in KICK_HZ, parabolic interpolation."""
    spek, n = np.zeros(KICK_FFT // 2 + 1), 0
    for t in onsets_s:
        a, z = int((t + KICK_FENSTER_S[0]) * SR), int((t + KICK_FENSTER_S[1]) * SR)
        if a < 0 or z > len(x):
            continue
        seg = x[a:z] * np.hanning(z - a)
        spek += np.abs(np.fft.rfft(seg, KICK_FFT)) ** 2
        n += 1
    if n < 2 or spek.max() <= 0:
        return None
    f = np.fft.rfftfreq(KICK_FFT, 1.0 / SR)
    lo, hi = np.searchsorted(f, KICK_HZ[0]), np.searchsorted(f, KICK_HZ[1])
    k = lo + int(np.argmax(spek[lo:hi]))
    y0, y1, y2 = np.log(spek[k - 1] + 1e-30), np.log(spek[k] + 1e-30), np.log(spek[k + 1] + 1e-30)
    q = y0 - 2 * y1 + y2
    hz = float(f[k] + (0.5 * (y0 - y2) / q if q != 0 else 0.0) * (f[1] - f[0]))
    m = 69 + 12 * np.log2(hz / 440.0)
    mi = int(round(m))
    return {"hz": round(hz, 2), "note": _name(mi), "cent": int(round((m - mi) * 100)), "fenster_takte": nb}


_NAMEN = "C C# D D# E F F# G G# A A# B".split()


def _name(midi):
    return f"{_NAMEN[midi % 12]}{midi // 12 - 1}"


# =================================================================================================================== bass
def _bass_noten(x, t_a, bar_beats, off_bar, bar0):
    """Notes of the window: bass_x per bar (the bar plus one 16th of pre-roll so a note on the downbeat is not lost to the cyclic wrap),
    real onset = steepest rise of the RMS envelope near the grid, length until the envelope falls to BASS_ENDE of its top."""
    from werkstatt import midi_off_stem as mas
    f = signal.sosfiltfilt(fa.sos_band(*BASS_BAND), x)
    w = max(1, int(BASS_GLATT_S * SR))
    env = np.sqrt(np.maximum(0.0, np.convolve(f * f, np.ones(w) / w, "same")))     # wide RMS: no ripple, for attack check and length
    wn = max(1, int(BASS_ANSATZ_S * SR))
    en = np.convolve(f * f, np.ones(wn) / wn, "same")         # narrow power: for the onset time (a wide window smears it by several ms)
    d = np.convolve(np.diff(en), np.ones(48) / 48, "same")
    roh = []
    for bi, b5 in enumerate(bar_beats):
        schritt_s = (b5[4] - b5[0]) / 16.0
        a, z = int(round((b5[0] - schritt_s) * SR)), int(round((b5[4] + BASS_NACH * schritt_s) * SR))
        if a < 0 or z > len(x):
            continue
        grid = _schritt_zeiten(b5) + off_bar[bi]
        for n in mas.bass_x(x[a:z], 4.25 + BASS_NACH * BASS_SCHRITT):
            if n["beat"] < 0.25 - 1e-6 or n["beat"] >= 4.25 - 1e-6:
                continue                     # the pre-roll step belongs to the bar before, the tail to the bar after
            s = int(round((n["beat"] - 0.25) * 4)) % 16
            r = min(BASS_SUCH_S, SUCH * schritt_s)
            i0, i1 = int((grid[s] - r) * SR), int((grid[s] + r) * SR)
            if i1 - i0 < 4 or i0 < 0 or i1 >= len(d):
                continue
            k = i0 + int(np.argmax(d[i0:i1]))
            k0 = max(0, k - int(0.030 * SR))                   # onset = point where the power has risen a fifth of the way from the valley before to the top after
            tal = k0 + int(np.argmin(en[k0:k + 1]))
            gipfel = float(en[k:k + int(0.040 * SR)].max())
            halb = en[tal] + BASS_ANSATZ_ANTEIL * (gipfel - en[tal])
            k = tal + int(np.argmax(en[tal:k + int(0.040 * SR)] >= halb))
            vor = float(env[max(0, k - int(0.025 * SR)):max(1, k - int(0.005 * SR))].min())
            if float(env[k:k + int(0.040 * SR)].max()) < BASS_ANSTIEG * max(vor, 1e-9):
                continue                     # no attack here: a sustained note, the cut or the cyclic wrap of bass_x, not an onset
            roh.append({"takt": bar0 + bi + 1, "schritt": s, "ton": int(n["ton"]), "on": k / SR, "i": k,
                        "versatz_ms": (k / SR - grid[s]) * 1000.0, "beat_s": (b5[4] - b5[0]) / 4.0})
    roh.sort(key=lambda n: n["on"])
    if not roh:
        return []
    spitzen = []
    for j, n in enumerate(roh):
        nxt = roh[j + 1]["i"] - int(0.010 * SR) if j + 1 < len(roh) else len(env)
        bis = min(nxt, n["i"] + int(8 * n["beat_s"] * SR), len(env))
        top = float(env[n["i"]:min(bis, n["i"] + int(0.05 * SR))].max()) if bis > n["i"] else 0.0
        spitzen.append(top)
        unter = np.flatnonzero(env[n["i"] + int(0.010 * SR):bis] < BASS_ENDE * top) if top > 0 else []
        ende = n["i"] + int(0.010 * SR) + int(unter[0]) if len(unter) else bis
        lg = max(BASS_SCHRITT, round((ende - n["i"]) / SR / n["beat_s"] / BASS_SCHRITT) * BASS_SCHRITT)
        n["laenge"] = float(lg)
    gross = max(spitzen) or 1.0
    out = []
    for n, top in zip(roh, spitzen):
        out.append({"takt": n["takt"], "beat": n["schritt"] / 4.0, "ton": n["ton"], "name": _name(n["ton"]), "laenge": n["laenge"],
                    "versatz_ms": round(float(n["versatz_ms"]), 1), "vel": int(np.clip(round(127 * np.sqrt(top / gross)), 1, 127))})
    return out


def _bass_zeilen(noten, takte):
    """Token string per bar: note name on the onset step, "=" while held, "-" silent."""
    zeilen = []
    for t in takte:
        tok = ["-"] * 16
        for n in sorted((n for n in noten if n["takt"] == t), key=lambda n: n["beat"]):
            s = int(round(n["beat"] * 4))
            tok[s] = n["name"]
            for j in range(s + 1, min(16, s + max(1, int(round(n["laenge"] * 4))))):
                if tok[j] == "-":
                    tok[j] = "="
        zeilen.append(" ".join(tok))
    return zeilen


# =================================================================================================================== melody
def _melodie_stuecke(f0, env):
    """One voice from a pitch curve (cents, 0 = unvoiced) and an envelope of the same frames: list of (first frame, end frame, MIDI pitch).
    Voiced runs (gaps up to MELODIE_LUECKE frames bridged) are median filtered, cut where the rounded pitch changes (segments shorter than
    MELODIE_MIN_FR join their longer neighbour), and a same-pitch run is cut where the envelope jumps up again (a repeated note)."""
    stimmhaft = f0 > 0
    n = len(f0)
    laeufe, i = [], 0
    while i < n:
        if not stimmhaft[i]:
            i += 1
            continue
        j, letzt = i, i
        while j < n and (stimmhaft[j] or j - letzt <= MELODIE_LUECKE):
            if stimmhaft[j]:
                letzt = j
            j += 1
        laeufe.append((i, letzt + 1))
        i = letzt + 1 + MELODIE_LUECKE + 1
    stuecke = []
    for a, z in laeufe:
        idx = np.arange(a, z)
        m = np.interp(idx, idx[stimmhaft[a:z]], f0[a:z][stimmhaft[a:z]]) / 100.0
        m = signal.medfilt(m, MELODIE_GLATT if len(m) >= MELODIE_GLATT else 1)
        q = np.round(m).astype(int)
        seg = []                                            # run length encoding [start, end, pitch]
        for k, v in enumerate(q):
            if seg and seg[-1][2] == v:
                seg[-1][1] = k + 1
            else:
                seg.append([k, k + 1, int(v)])
        while len(seg) > 1:
            kurz_i = [k for k, g in enumerate(seg) if g[1] - g[0] < MELODIE_MIN_FR]
            if not kurz_i:
                break
            k = min(kurz_i, key=lambda k: seg[k][1] - seg[k][0])
            nb = [d for d in (k - 1, k + 1) if 0 <= d < len(seg)]
            d = max(nb, key=lambda d: seg[d][1] - seg[d][0])
            lo, hi = min(k, d), max(k, d)
            seg[lo:hi + 1] = [[seg[lo][0], seg[hi][1], seg[d][2]]]
            ok = [seg[0]]
            for g in seg[1:]:
                if g[2] == ok[-1][2]:
                    ok[-1][1] = g[1]
                else:
                    ok.append(g)
            seg = ok
        for s0, s1, ton in seg:
            start = a + s0
            for k in range(a + s0 + MELODIE_SPLIT_ABSTAND_FR, a + s1):
                if k - start >= MELODIE_SPLIT_ABSTAND_FR and env[k] >= MELODIE_SPLIT_ANSTIEG * max(float(env[max(start, k - 8):k].min()), 1e-9) \
                        and env[k] >= env[k - 1]:
                    stuecke.append((start, k, ton))
                    start = k
            stuecke.append((start, a + s1, ton))
    return stuecke


def _melodie_noten(x, bar_beats, off_bar, bar0):
    """One-voice notes of the window from one stem (the SwiftF0 + YIN pitch curve of werkstatt.noten_netz, cut by _melodie_stuecke), in the
    shape of the bass notes: takt, beat (16th grid), ton, name, laenge (beats), versatz_ms against the kick-anchored grid, vel.
    Onset = the first frame of the note, moved back to where the envelope reaches MELODIE_ANSATZ_ANTEIL of its peak (at most 10 frames earlier)."""
    from werkstatt import notes_net as noten_netz
    hop = noten_netz.HOP
    f0, _ = noten_netz.swiftf0_yin(x.astype(np.float32), SR)
    n = len(f0)
    # envelope per frame: RMS over 2 hops around the frame centre
    e2 = np.concatenate([[0.0], np.cumsum(x.astype(np.float64) ** 2)])
    c = np.arange(n) * hop
    a, z = np.clip(c - hop, 0, len(x)), np.clip(c + hop, 0, len(x))
    env = np.sqrt((e2[z] - e2[a]) / np.maximum(1, z - a))
    stuecke = _melodie_stuecke(f0, env)
    if not stuecke:
        return []
    grid = np.concatenate([_schritt_zeiten(b5) + off_bar[j] for j, b5 in enumerate(bar_beats)])
    schritt = np.array([(b5[4] - b5[0]) / 16.0 for b5 in bar_beats for _ in range(16)])
    roh, vorher_ende = [], 0
    for s0, s1, ton in sorted(stuecke):
        gipfel = float(env[s0:min(s1, s0 + 12)].max())
        k = s0
        for kk in range(max(vorher_ende, s0 - 10), s0 + 1):         # never back into the sound of the note before
            if env[kk] >= MELODIE_ANSATZ_ANTEIL * gipfel:
                k = kk
                break
        vorher_ende = s1
        t = k * hop / SR
        i = int(np.argmin(np.abs(grid - t)))
        if abs(grid[i] - t) > 0.5 * schritt[i] + 1e-9 or (i in (0, len(grid) - 1) and abs(grid[i] - t) > 0.5 * schritt[i]):
            continue
        roh.append({"i": i, "t": t, "ton": int(ton), "ende": s1 * hop / SR, "versatz_ms": (t - grid[i]) * 1000.0,
                    "top": float(env[s0:s1].mean())})
    roh.sort(key=lambda r: (r["i"], -r["top"]))
    einzel = []
    for r in roh:                                            # two onsets on one 16th: the louder (first in this order) stays
        if not einzel or einzel[-1]["i"] != r["i"]:
            einzel.append(r)
    gross = max(r["top"] for r in einzel) or 1.0
    out = []
    for j, r in enumerate(einzel):
        beat_s = (bar_beats[r["i"] // 16][4] - bar_beats[r["i"] // 16][0]) / 4.0
        lg = max(BASS_SCHRITT, round((r["ende"] - r["t"]) / beat_s / BASS_SCHRITT) * BASS_SCHRITT)
        if j + 1 < len(einzel):
            lg = min(lg, max(BASS_SCHRITT, (einzel[j + 1]["i"] - r["i"]) * BASS_SCHRITT))
        out.append({"takt": bar0 + r["i"] // 16 + 1, "beat": (r["i"] % 16) / 4.0, "ton": r["ton"], "name": _name(r["ton"]),
                    "laenge": float(min(lg, 4.0)), "versatz_ms": round(float(r["versatz_ms"]), 1),
                    "vel": int(np.clip(round(127 * np.sqrt(r["top"] / gross)), 1, 127))})
    return out


# =================================================================================================================== the analysis
def analysiere(stems, beats, beat0, fenster_takte=FENSTER_TAKTE, bass_takte=BASS_TAKTE):
    """Returns (short answer, full file)."""
    if "drums" not in stems or "bass" not in stems:
        raise Fehler("stem_fehlt", "drums and bass are needed")
    try:
        infos = {k: sf.info(p) for k, p in stems.items()}
    except Exception as e:
        raise Fehler("stem_fehlt", f"stem unreadable: {e}")
    if any(i.samplerate != SR for i in infos.values()):
        raise Fehler("format_falsch", f"stems must be {SR} Hz")
    dauer = min(i.frames for i in infos.values()) / SR
    i0, n = _takte(beats, beat0, dauer)
    if n < MIN_TAKTE:
        raise Fehler("raster_kurz", f"{n} bars in the stems, at least {MIN_TAKTE} needed")
    kanten_s = beats[i0:i0 + 4 * n + 1:4]
    db, bezug, an = _struktur(stems, kanten_s)
    abschn = _abschnitte(_etiketten(an), an)
    w0, w1 = _fenster(abschn, n, fenster_takte)
    nb = w1 - w0

    t_a = max(0.0, float(kanten_s[w0]) - 1.0)
    t_b = min(dauer, float(kanten_s[w1]) + 1.0)
    x_dr = _lies(stems["drums"], t_a, t_b)
    bar_beats = [beats[i0 + 4 * (w0 + j): i0 + 4 * (w0 + j) + 5] - t_a for j in range(nb)]
    beats_rel = np.concatenate([b[:4] for b in bar_beats])
    schritt_s = np.array([(b[4] - b[0]) / 16.0 for b in bar_beats])
    bpm = 60.0 / float(np.median(np.concatenate([np.diff(b) for b in bar_beats])))

    # zero point: the kick of each bar
    ons = kick_messer.einsaetze(x_dr, beats_rel)
    diff = ons - beats_rel
    fin = np.isfinite(diff)
    glob = float(np.median(diff[fin])) if fin.any() else 0.0
    off_bar = np.array([float(np.median(diff[4 * j:4 * j + 4][fin[4 * j:4 * j + 4]])) if fin[4 * j:4 * j + 4].any() else glob for j in range(nb)])
    anker = "kick" if fin.mean() >= ANKER_MIN else "raster"
    if anker == "raster":
        off_bar[:], glob = 0.0, 0.0
    grid = np.array([_schritt_zeiten(b) + off_bar[j] for j, b in enumerate(bar_beats)])

    baender = {}
    for name, band in BAENDER:
        R, T = _muster(_huelle(x_dr, band), grid, schritt_s)
        baender[name] = _band_ergebnis(name, band, R, T, grid)
    clap = baender["clap"]["staerke"]
    eins = (clap[0] + clap[8]) > (clap[4] + clap[12]) and any(baender["clap"]["treffer"])
    swing, swing_grund = _swing(baender, 60000.0 / bpm / 4)
    kick = _kick_grund(x_dr, [ons[4 * j + k] for j in range(nb) for k in (0, 2) if np.isfinite(ons[4 * j + k])], nb) if fin.any() else None

    # bass
    bass, bass_grund, noten = None, None, []
    if importlib.util.find_spec("essentia") is None:
        bass_grund = "essentia_fehlt"
    else:
        x_b = _lies(stems["bass"], t_a, t_b)
        if len(x_b) == 0 or float(np.max(np.abs(x_b))) < BASS_LEISE:
            bass_grund = "still"
        else:
            noten = _bass_noten(x_b, t_a, bar_beats, off_bar, w0)
            if not noten:
                bass_grund = "still"
    if noten:
        takte = list(range(w0 + 1, w0 + 1 + min(bass_takte, nb)))
        pos = {}
        for nt in noten:
            pos.setdefault(nt["beat"] % 1.0, []).append(nt["versatz_ms"])
        mik = {f"{p:g}": (int(round(float(np.median(pos[p])))) if p in pos else None) for p in (0.0, 0.25, 0.5, 0.75)}
        bass = {"takte": _bass_zeilen(noten, takte), "mikro_ms": mik}

    # melody: the first of other / vocals / piano with a one-voice line in the window (only when a stem was given)
    melodie, melodie_grund, mnoten = None, None, []
    gegeben = [k for k in MELODIE_STEMS if k in stems]
    if not gegeben:
        melodie_grund = "stem_fehlt"
    else:
        melodie_grund = "keine_melodie"
        for k in gegeben:
            x_m = _lies(stems[k], t_a, t_b)
            if len(x_m) == 0 or float(np.max(np.abs(x_m))) < BASS_LEISE:
                continue
            try:
                kand = _melodie_noten(x_m, bar_beats, off_bar, w0)
            except Exception as e:                           # no SwiftF0 / onnxruntime: say so, the rest of the file stays valid
                if type(e).__name__ == "NetzFehlt" or isinstance(e, ImportError):
                    melodie_grund = "netz_fehlt"
                    break
                raise
            if len(kand) >= MELODIE_MIN_NOTEN:
                mnoten, melodie_grund = kand, None
                takte_m = list(range(w0 + 1, w0 + 1 + min(bass_takte, nb)))
                melodie = {"stem": k, "noten_zahl": len(kand), "takte": _bass_zeilen(kand, takte_m)}
                break

    runde = lambda v: None if v is None else int(round(v))
    kurz = {"status": "ok", "version": VERSION, "tempo_bpm": round(bpm, 2), "takte": n,
            "eins_hinweis": "eins_verdacht" if eins else None,
            "abschnitte": abschn[:ABSCHNITTE_MAX], "abschnitte_weitere": max(0, len(abschn) - ABSCHNITTE_MAX),
            "fenster": {"von_takt": w0 + 1, "bis_takt": w1},
            "drums": {"muster": {k: baender[k]["muster"] for k, _ in BAENDER},
                      "mikro_ms": {k: [runde(v) for v in baender[k]["mikro"]] for k, _ in BAENDER},
                      "kick_versatz_ms": round(glob * 1000.0, 1), "anker": anker},
            "swing": swing}
    if swing is None:
        kurz["swing_grund"] = swing_grund
    kurz["kick"] = None if kick is None else {k: kick[k] for k in ("hz", "note", "cent")}
    kurz["bass"] = bass
    if bass is None:
        kurz["bass_grund"] = bass_grund
    kurz["melodie"] = melodie
    if melodie is None:
        kurz["melodie_grund"] = melodie_grund

    voll = json.loads(json.dumps(kurz))
    voll["schema"] = 1
    voll["abschnitte"] = abschn
    voll["abschnitte_weitere"] = 0
    voll["struktur"] = {"spalten": list(STRUKTUR_SPALTEN), "db_je_takt": {c: [round(float(v), 1) for v in db[c]] for c in STRUKTUR_SPALTEN},
                        "bezug_db": {c: round(bezug[c], 1) for c in STRUKTUR_SPALTEN},
                        "an_je_takt": {c: [bool(v) for v in an[c]] for c in STRUKTUR_SPALTEN}, "takte_min": TAKTE_MIN}
    voll["drums"]["baender"] = [{"name": k, "hz": list(b), "staerke": [round(v, 2) for v in baender[k]["staerke"]],
                                 "mikro_ms": [None if v is None else round(v, 1) for v in baender[k]["mikro"]],
                                 "streuung_ms": [None if v is None else round(v, 1) for v in baender[k]["streuung"]]} for k, b in BAENDER]
    if kick is not None:
        voll["kick"] = kick
    if bass is not None:
        voll["bass"]["noten"] = noten
    if melodie is not None:
        voll["melodie"]["noten"] = mnoten
    voll["parameter"] = {"an_db": AN_DB, "schwellen": {"treffer": TREFFER, "x": X_STARK, "swing_mad_ms": SWING_MAD_MS, "still_db": STILL_DB},
                         "version": VERSION}
    return kurz, voll


# =================================================================================================================== command line
class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Fehler("format_falsch", message)


def main(argv=None):
    ap = _Parser(prog="referenz_groove", add_help=False)
    ap.add_argument("--stem", action="append", default=[])
    ap.add_argument("--raster", required=True)
    ap.add_argument("--aus", required=True)
    ap.add_argument("--fenster-takt", type=int, default=FENSTER_TAKTE)
    ap.add_argument("--bass-takte", type=int, default=BASS_TAKTE)
    try:
        a = ap.parse_args(argv)
        stems = {}
        for s in a.stem:
            name, _, pfad = s.partition("=")
            if name not in ("drums", "bass", "other", "vocals", "piano") or not pfad:
                raise Fehler("format_falsch", f"--stem {s}: expected drums|bass|other|vocals|piano=WAV")
            stems[name] = pfad
        beats, beat0 = _beat_raster(a.raster)
        for k in [k for k in stems if k in MELODIE_STEMS]:
            try:
                sf.info(stems[k])
            except Exception:
                del stems[k]
        kurz, voll = analysiere(stems, beats, beat0, max(4, a.fenster_takt), max(1, a.bass_takte))
        with open(a.aus, "w") as f:
            json.dump(voll, f, ensure_ascii=False)
    except Fehler as e:
        sys.stdout.write(json.dumps({"status": "fehler", "grund": e.grund, "text": e.text}) + "\n")
        return 2
    sys.stdout.write(json.dumps(kurz, ensure_ascii=False, separators=(",", ":")) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
