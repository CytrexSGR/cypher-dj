"""Kick ranking against a reference (P3-ref, task T2): which kicks of a list sound closest to the kick of a reference track.

Reference: one kick file, or a drums stem plus beat list (the kicks on beats 1 and 3 of the window, found with kick_messer.einsaetze;
their spectra are averaged as power, not as waveforms).
Features of every kick (mono, 48 kHz, aligned at the steepest rise in the first 50 ms, window 0 to 250 ms from there):
  spektrum     1/3-octave band levels, 27 bands from 31.5 Hz to 12.5 kHz
  hz           fundamental (referenz_groove: one implementation for the groove analysis and for this ranking)
  abkling_ms   time until the 30-150 Hz envelope (5 ms smoothing) falls 20 dB below its peak
Score (lower = closer): punkte = spektrum_db + W_STUFE * |abstand_st| + W_ABKLING * |log2(abkling / abkling_ref)|, where spektrum_db is the
RMS over the bands of (candidate - reference - its own median), so loudness does not count, and bands where both lie 60 dB below their
maximum are left out. abstand_st = candidate minus reference in semitones (signed: how far the candidate has to be retuned).

Command line:
  python -m werkstatt.kick_rang (--ref-datei KICK.wav | --ref-stem DRUMS.wav --raster RASTER.json [--fenster-takt N])
      --liste LISTE.json --aus RANG.json --anzahl N
  LISTE.json = ["/abs/a.wav", ...] (at most 2000). stdout: one JSON line, the short answer; --aus: the full file with every candidate and
  every skipped file with its reason. Errors: {"status": "fehler", "grund", "text"}, exit 2.
"""
import argparse
import json
import sys

import numpy as np
import soundfile as sf
from scipy import signal

from werkstatt import fa, kick_meter as kick_messer
from werkstatt import reference_groove as rg

SR = fa.SR
VERSION = 1
BAENDE_N = 27                        # 1/3-octave bands from 31.5 Hz ...
BAND_FC0 = 31.5                      # ... Hz up to 12.5 kHz
FENSTER_S = 0.250                    # spectrum window, starting VOR_S before the aligned onset
VOR_S = 0.005                        # pre-roll: the cut then lies before the kick, so a jitter of the onset of a millisecond changes nothing
AUSLAUF_S = 0.050                    # the last part of the window fades out (no click from the cut)
FFT = 1 << 15                        # zero-padded FFT: 1.5 Hz per bin, the 31.5 Hz band still gets bins
ANLAUF_S = 0.050                     # the onset is the steepest rise within this much of the start of a file
ABKLING_FENSTER_S = 0.450            # decay is measured over this long at most; not fallen by then = this value
ABKLING_DB = 20.0                    # the decay ends this far below the peak
ABKLING_BAND = (30, 150)             # Hz
ABKLING_GLATT_S = 0.005
MAX_DAUER_S = 2.0                    # a longer file is no single kick
STILL = 1e-4                         # peak below this: silent
BAND_UNTEN_DB = 60.0                 # bands where both spectra lie this far below their maximum are left out
W_STUFE = 1.5                        # weight of the pitch distance (points per semitone)
W_ABKLING = 10.0                     # weight of the decay ratio (points per octave of the ratio)
MAX_LISTE = 2000
MIN_REF_KICKS = 2                    # kicks needed for a reference from a stem

_FC = BAND_FC0 * 2.0 ** (np.arange(BAENDE_N) / 3.0)
_F = np.fft.rfftfreq(FFT, 1.0 / SR)
_BAND_IDX = [np.flatnonzero((_F >= fc / 2 ** (1 / 6)) & (_F < fc * 2 ** (1 / 6))) for fc in _FC]


def _anlauf(x):
    """Steepest rise of the kick envelope within the first ANLAUF_S of x (seconds), same envelope as kick_messer."""
    e = kick_messer.huelle(x[: int((ANLAUF_S + 0.15) * SR)])
    d = np.convolve(np.diff(e), np.ones(8) / 8, "same")[: int(ANLAUF_S * kick_messer.TAKT)]
    return float(np.argmax(d) + 0.5) / kick_messer.TAKT if len(d) and d.max() > 0 else 0.0


def _band_leistung(x, on_s):
    """Linear power per 1/3-octave band of the window from the onset on."""
    a = int(round((on_s - VOR_S) * SR))
    seg = np.zeros(int(FENSTER_S * SR))
    lo = max(0, a)
    teil = x[lo:a + len(seg)]
    seg[lo - a:lo - a + len(teil)] = teil
    n = int(AUSLAUF_S * SR)
    seg[-n:] *= 0.5 * (1 + np.cos(np.pi * np.arange(n) / n))
    p = np.abs(np.fft.rfft(seg, FFT)) ** 2
    return np.array([p[i].sum() for i in _BAND_IDX])


def _abkling(x, on_s, grenze_s=ABKLING_FENSTER_S):
    """Milliseconds from the onset until the 30-150 Hz envelope has fallen ABKLING_DB below its peak (grenze_s if it has not by then)."""
    a = int(round(on_s * SR))
    vor = int(0.1 * SR)
    seg = np.zeros(vor + int((grenze_s + 0.1) * SR))
    teil = x[max(0, a - vor):a + int((grenze_s + 0.1) * SR)]
    seg[vor - min(vor, a):vor - min(vor, a) + len(teil)] = teil
    env = fa.huellkurve(signal.sosfiltfilt(fa.sos_band(*ABKLING_BAND), seg))
    w = max(1, int(ABKLING_GLATT_S * SR))
    env = np.convolve(env, np.ones(w) / w, "same")
    s0 = vor
    k = s0 + int(np.argmax(env[s0:s0 + int(grenze_s * SR)]))
    unter = np.flatnonzero(env[k:s0 + int(grenze_s * SR)] < env[k] * 10 ** (-ABKLING_DB / 20))
    ende = (k + int(unter[0]) - s0) if len(unter) else int(grenze_s * SR)
    return 1000.0 * ende / SR


def _hz(x, on_s):
    """Fundamental through the groove analysis (it wants two windows: the same kick twice gives the same spectrum)."""
    return rg._kick_grund(x, [on_s, on_s], 1)


def _db(p):
    return 10 * np.log10(p + 1e-20)


def _merkmale(x, on_s):
    p = _band_leistung(x, on_s)
    h = _hz(x, on_s)
    return {"leistung": p, "hz": None if h is None else h["hz"], "note": None if h is None else h["note"], "abkling_ms": _abkling(x, on_s)}


def _spektrum_db(c, r):
    cd, rd = _db(c), _db(r)
    gueltig = ~((cd < cd.max() - BAND_UNTEN_DB) & (rd < rd.max() - BAND_UNTEN_DB))
    d = (cd - rd)[gueltig]
    if len(d) == 0:
        return float("inf")
    d = d - np.median(d)
    return float(np.sqrt(np.mean(d ** 2)))


def _bewerte(m, ref):
    st = 12 * np.log2(m["hz"] / ref["hz"]) if m["hz"] and ref["hz"] else 0.0
    ab = abs(np.log2(max(m["abkling_ms"], 1.0) / max(ref["abkling_ms"], 1.0)))
    sp = _spektrum_db(m["leistung"], ref["leistung"])
    return {"punkte": float(sp + W_STUFE * abs(st) + W_ABKLING * ab), "spektrum_db": sp, "abstand_st": float(st)}


def _lade_kick(pfad):
    """(mono signal, None) or (None, reason)."""
    try:
        info = sf.info(pfad)
    except Exception:
        return None, "unlesbar"
    if info.samplerate <= 0 or info.frames / info.samplerate > MAX_DAUER_S:
        return None, "zu_lang"
    try:
        x = fa.lade(pfad).mean(axis=1)
    except Exception:
        return None, "unlesbar"
    if len(x) == 0 or not np.all(np.isfinite(x)) or float(np.max(np.abs(x))) < STILL:
        return None, "stumm"
    return x, None


def referenz_aus_datei(pfad):
    x, grund = _lade_kick(pfad)
    if x is None:
        raise rg.Fehler("stem_fehlt", f"reference kick {pfad}: {grund}")
    m = _merkmale(x, _anlauf(x))
    return m, {"hz": m["hz"], "note": m["note"], "abkling_ms": round(m["abkling_ms"], 1), "quelle": f"datei {pfad}"}


def referenz_aus_stem(stem, raster, fenster_takte):
    """Kicks on beats 1 and 3 of the window of the drums stem (the window logic is the one of the groove analysis)."""
    try:
        info = sf.info(stem)
    except Exception as e:
        raise rg.Fehler("stem_fehlt", f"drums stem unreadable: {e}")
    if info.samplerate != SR:
        raise rg.Fehler("format_falsch", f"stem must be {SR} Hz")
    beats, beat0 = rg._beat_raster(raster)
    i0, n = rg._takte(beats, beat0, info.frames / SR)
    if n < 4:
        raise rg.Fehler("raster_kurz", f"{n} bars in the stem, at least 4 needed")
    kanten = beats[i0:i0 + 4 * n + 1:4]
    db, bezug, an = rg._struktur({"drums": stem}, kanten)
    w0, w1 = rg._fenster(rg._abschnitte(rg._etiketten(an), an), n, fenster_takte)
    t_a, t_b = max(0.0, float(kanten[w0]) - 1.0), min(info.frames / SR, float(kanten[w1]) + 1.0)
    x = rg._lies(stem, t_a, t_b)
    rel = np.concatenate([beats[i0 + 4 * j:i0 + 4 * j + 4] for j in range(w0, w1)]) - t_a
    ons = kick_messer.einsaetze(x, rel)
    wahl = [float(ons[4 * j + k]) for j in range(w1 - w0) for k in (0, 2) if np.isfinite(ons[4 * j + k])]
    if len(wahl) < MIN_REF_KICKS:
        raise rg.Fehler("stem_fehlt", "no kicks found in the reference window")
    schlag = float(np.median(np.diff(beats[i0:i0 + 4 * n + 1])))
    grenze = min(ABKLING_FENSTER_S, 0.9 * schlag)
    p = np.mean([_band_leistung(x, t) for t in wahl], axis=0)       # average as power
    h = rg._kick_grund(x, wahl, w1 - w0)
    ab = float(np.median([_abkling(x, t, grenze) for t in wahl]))
    m = {"leistung": p, "hz": None if h is None else h["hz"], "note": None if h is None else h["note"], "abkling_ms": ab}
    return m, {"hz": m["hz"], "note": m["note"], "abkling_ms": round(ab, 1), "quelle": f"stem takt {w0 + 1}-{w1}, {len(wahl)} kicks"}


def rangliste(ref, pfade):
    """(ranked list, skipped list) for the candidate files."""
    ok, uebersprungen = [], []
    for p in pfade:
        x, grund = _lade_kick(p)
        if x is None:
            uebersprungen.append({"pfad": p, "grund": grund})
            continue
        try:
            m = _merkmale(x, _anlauf(x))
            e = {"pfad": p, **_bewerte(m, ref), "hz": m["hz"], "note": m["note"], "abkling_ms": round(m["abkling_ms"], 1)}
        except Exception as ex:
            uebersprungen.append({"pfad": p, "grund": f"fehler: {ex}"})
            continue
        ok.append(e)
    ok.sort(key=lambda e: e["punkte"])
    return ok, uebersprungen


def _runde(e):
    return {**e, "punkte": round(e["punkte"], 2), "spektrum_db": round(e["spektrum_db"], 2), "abstand_st": round(e["abstand_st"], 2)}


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise rg.Fehler("format_falsch", message)


def main(argv=None):
    ap = _Parser(prog="kick_rang", add_help=False)
    ap.add_argument("--ref-datei")
    ap.add_argument("--ref-stem")
    ap.add_argument("--raster")
    ap.add_argument("--fenster-takt", type=int, default=rg.FENSTER_TAKTE)
    ap.add_argument("--liste", required=True)
    ap.add_argument("--aus", required=True)
    ap.add_argument("--anzahl", type=int, default=8)
    try:
        a = ap.parse_args(argv)
        if bool(a.ref_datei) == bool(a.ref_stem) or (a.ref_stem and not a.raster):
            raise rg.Fehler("format_falsch", "give --ref-datei, or --ref-stem together with --raster")
        try:
            pfade = json.load(open(a.liste))
            assert isinstance(pfade, list) and all(isinstance(p, str) for p in pfade) and len(pfade) <= MAX_LISTE
        except Exception:
            raise rg.Fehler("format_falsch", f"LISTE.json must be a list of at most {MAX_LISTE} paths")
        ref, ref_aus = referenz_aus_datei(a.ref_datei) if a.ref_datei else referenz_aus_stem(a.ref_stem, a.raster, max(4, a.fenster_takt))
        rang, uebersprungen = rangliste(ref, pfade)
        voll = {"schema": 1, "version": VERSION, "referenz": ref_aus, "gelesen": len(rang), "uebersprungen": uebersprungen,
                "rang": [_runde(e) for e in rang],
                "parameter": {"w_stufe": W_STUFE, "w_abkling": W_ABKLING, "band_unten_db": BAND_UNTEN_DB, "abkling_db": ABKLING_DB}}
        with open(a.aus, "w") as f:
            json.dump(voll, f, ensure_ascii=False)
        kurz = {"status": "ok", "version": VERSION, "referenz": ref_aus, "gelesen": len(rang), "uebersprungen": len(uebersprungen),
                "uebersprungen_erste": uebersprungen[:5], "rang": [_runde(e) for e in rang[:max(1, a.anzahl)]]}
    except rg.Fehler as e:
        sys.stdout.write(json.dumps({"status": "fehler", "grund": e.grund, "text": e.text}) + "\n")
        return 2
    sys.stdout.write(json.dumps(kurz, ensure_ascii=False, separators=(",", ":")) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
