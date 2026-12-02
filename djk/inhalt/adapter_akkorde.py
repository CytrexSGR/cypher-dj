"""Chord adapter (slice 3, B1): the `akkorde` content in ARA terms.

`erkenne_datei` decodes the file (`key_energy.tonart.dekodiere`, 44.1 kHz mono) and runs `akkorde.erkenne` (numpy, scipy, Essentia). Like the key
adapter, the CLI starts this module as a child (`python -m inhalt.adapter_akkorde --pfad F --beats-json FILE [--cent C]`) with the interpreter
of `harmonie_python()` (the workshop environment); the beats go through a temp file, the answer is one JSON line `{"segmente": [...]}`.
This module imports only the standard library at the top, so it also runs in a bare interpreter.

`aus_antwort` turns segments into store entries. One table maps the Harte quality to ARA's 12-entry interval table. Roots and basses use the
chord spelling C Db D Eb E F F# G Ab A Bb B (the wheel's spelling, as in adapter_tonart) as circle-of-fifths index from C. `N` segments become gap
entries (all intervals 0, name `N.C.`, grundton and bass 0, konf null). `viertel` follows the tempo content; without one it is 0.0 (the rule of
adapter_tonart for source second 0 and the quarter kinds: `s` stays authoritative).
"""
from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import tempfile

from . import adapter_key as T

DJK = T.DJK
KIND_TIMEOUT_S = T.KIND_TIMEOUT_S

# Harte quality -> semitone set of the chord; ARA interval usage table (255 used) built from it
QUALITAETEN = {"maj": (0, 4, 7), "min": (0, 3, 7), "7": (0, 4, 7, 10), "maj7": (0, 4, 7, 11), "min7": (0, 3, 7, 10)}
INTERVALLE = {q: tuple(255 if i in iv else 0 for i in range(12)) for q, iv in QUALITAETEN.items()}
SUFFIX = {"maj": "", "min": "m", "7": "7", "maj7": "maj7", "min7": "m7"}
LUECKE_INTERVALLE = (0,) * 12
LUECKE_NAME = "N.C."

_KLASSE = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9,
           "A#": 10, "Bb": 10, "B": 11}
_NAME = ("C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")


def klasse(ton: str) -> int:
    """Pitch class 0..11 (C = 0) of a pitch name, sharps or flats."""
    return _KLASSE[ton]


def grundname(klasse_: int) -> str:
    return _NAME[klasse_ % 12]


def kreis(ton: str) -> int:
    """Circle-of-fifths index from C of a pitch name, spelled like `grundname`."""
    return T.kreis_index(grundname(klasse(ton)))


def akkord_name(wurzel: str, qualitaet: str, bass: str | None) -> str:
    """`C`, `Am`, `G7`, `Fmaj7`, `Dm7`; `C/E` when the bass differs from the root."""
    n = grundname(klasse(wurzel)) + SUFFIX[qualitaet]
    if bass is not None and klasse(bass) != klasse(wurzel):
        n += "/" + grundname(klasse(bass))
    return n


def _viertel(tempo, s: float) -> float:
    if not tempo or len(tempo) < 2:
        return 0.0
    from .time import sekunde_zu_viertel
    return sekunde_zu_viertel(tempo, s)


def aus_antwort(segmente, tempo=None) -> list:
    """Store entries `{grundton, bass, intervalle, name, s, viertel, konf}` of the detector's segments (one per segment, in order)."""
    aus = []
    for z in segmente:
        s = float(z["s"])
        if z["label"] == "N":
            aus.append({"grundton": 0, "bass": 0, "intervalle": list(LUECKE_INTERVALLE), "name": LUECKE_NAME, "s": s,
                        "viertel": _viertel(tempo, s), "konf": None})
            continue
        wurzel, _, q = z["label"].partition(":")
        bass = z.get("bass") or wurzel
        aus.append({"grundton": kreis(wurzel), "bass": kreis(bass), "intervalle": list(INTERVALLE[q]),
                    "name": akkord_name(wurzel, q, bass), "s": s, "viertel": _viertel(tempo, s),
                    "konf": None if z.get("konf") is None else float(z["konf"])})
    return aus


# ---- the harmony gate (erzeuger.HARMONIE_SCHWELLE) ----------------------------------------------------------------------------------

_DUR_STUFEN = {0: ("maj",), 2: ("min",), 4: ("min",), 5: ("maj",), 7: ("maj",), 9: ("min",)}
_MOLL_STUFEN = {0: ("min",), 5: ("min",), 7: ("min", "maj"), 8: ("maj",), 3: ("maj",), 10: ("maj",)}
_DREIKLANG = {"maj": "maj", "7": "maj", "maj7": "maj", "min": "min", "min7": "min"}


def harmonie_anteil(segmente, camelot: str | None) -> float | None:
    """The share of chord time (gaps left out) that is diatonic to the key `camelot` (major: I ii iii IV V vi; minor: i iv v VI III VII and the
    harmonic V; sevenths count as their triad). None without a key or without chord time. The last segment counts up to its `e`."""
    if not camelot:
        return None
    try:
        zahl, buchstabe = int(camelot[:-1]), camelot[-1].upper()
    except ValueError:
        return None
    moll = buchstabe == "A"
    tonika = ((zahl - 8) * 7 + (9 if moll else 0)) % 12      # 8B = C major, 8A = A minor, 9B = G major
    tab = _MOLL_STUFEN if moll else _DUR_STUFEN
    passt = zeit = 0.0
    for z in segmente:
        if z["label"] == "N":
            continue
        wurzel, _, q = z["label"].partition(":")
        d = max(0.0, float(z["e"]) - float(z["s"]))
        zeit += d
        if _DREIKLANG.get(q) in tab.get((klasse(wurzel) - tonika) % 12, ()):
            passt += d
    return passt / zeit if zeit > 0 else None


# ---- the detection on a file ----------------------------------------------------------------------------------------------------------

def erkenne_datei(pfad, beats_s, cent) -> list:
    """Decode the file and run the detector (needs the key environment: Essentia, scipy, ffmpeg). Returns the detector's segments."""
    os.environ["OMP_NUM_THREADS"] = "1"
    for p in (str(DJK), str(DJK / "workshop")):
        if p not in sys.path:
            sys.path.insert(0, p)
    from key_energy import key as ke

    from . import akkorde
    return akkorde.erkenne(ke.dekodiere(pfad, 44100), beats_s, cent)


def erkenne_datei_mit_tonart(pfad, beats_s, cent) -> tuple[list, str | None]:
    """As `erkenne_datei`, plus the key of the shipped detector (key_energy, mode of erzeuger.TONART_MODUS) on the same decode, for the harmony
    gate of a source that has no key in the store yet. The key is not written: the library's own key stays the deck's key source."""
    os.environ["OMP_NUM_THREADS"] = "1"
    for p in (str(DJK), str(DJK / "workshop")):
        if p not in sys.path:
            sys.path.insert(0, p)
    from key_energy import key as ke

    from . import akkorde
    from . import generator as E
    x = ke.dekodiere(pfad, 44100)
    return akkorde.erkenne(x, beats_s, cent), ke.tonart_signal(x, 44100, modus=E.TONART_MODUS)["camelot"]


HARMONIE_PYTHON_ENV = "CYPHERDJ_HARMONIE_PYTHON"


def harmonie_python() -> str:
    """The chord child's interpreter: `CYPHERDJ_HARMONIE_PYTHON`, else the workshop environment (`CYPHERDJ_PYTHON`, as tools/alles.sh and
    tools/fast.py name it; the CI image sets /opt/werkstatt-venv), else `djk/workshop/.venv`, else the key environment. The detector needs no libKeyFinder, and the gate key
    of mode `offen` does not either (keyfinder only adds to the key's confidence, not to its Camelot code)."""
    env = os.environ.get(HARMONIE_PYTHON_ENV) or os.environ.get("CYPHERDJ_PYTHON")
    if env:
        return env
    w = DJK / "workshop" / ".venv" / "bin" / "python"
    return str(w) if w.is_file() else T.mik_python()


def im_kind(pfad, beats_s, cent, python: str | None = None, skript: str | None = None, timeout_s: float = KIND_TIMEOUT_S, mit_tonart: bool = False):
    """Run the detection as a child with `harmonie_python()` and return its segments; with `mit_tonart` the pair (segments,
    camelot or None) where the child also ran the key detector (`--mit-tonart`). `skript` replaces this module in the child (a test stub, run as
    a script with the same arguments). Raises RuntimeError with a short reason."""
    py = python or harmonie_python()
    if not os.path.isfile(py):
        raise RuntimeError(f"key interpreter missing: {py} (set {T.MIK_PYTHON_ENV})")
    with tempfile.NamedTemporaryFile("w", suffix=".json", prefix="beats-", delete=False) as f:
        json.dump([float(b) for b in beats_s], f)
        beats_datei = f.name
    try:
        cmd = [py, str(skript), "--pfad", str(pfad), "--beats-json", beats_datei] if skript \
            else [py, "-m", "inhalt.adapter_akkorde", "--pfad", str(pfad), "--beats-json", beats_datei]
        if cent is not None:
            cmd += ["--cent", repr(float(cent))]
        if mit_tonart:
            cmd.append("--mit-tonart")
        try:
            r = subprocess.run(cmd, cwd=str(DJK), capture_output=True, text=True, timeout=timeout_s)
        except subprocess.TimeoutExpired as ex:
            raise RuntimeError(f"chord child timed out after {timeout_s:g} s") from ex
    finally:
        try:
            os.unlink(beats_datei)
        except OSError:
            pass
    zeilen = [z for z in r.stdout.splitlines() if z.strip()]
    if r.returncode != 0 or not zeilen:
        letzte = " ".join(r.stderr.split()[-12:])
        raise RuntimeError(f"chord child exit {r.returncode}: {letzte}"[:300])
    try:
        antwort = json.loads(zeilen[-1])
    except ValueError as ex:
        raise RuntimeError("chord child answered no JSON") from ex
    seg = antwort.get("segmente") if isinstance(antwort, dict) else None
    if not isinstance(seg, list) or not seg:
        raise RuntimeError("chord child answer has no segments")
    if mit_tonart:
        c = antwort.get("camelot")
        return seg, c if isinstance(c, str) and c else None
    return seg


def main(argv=None) -> int:
    """Child entry; stdout is exactly one JSON line."""
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--pfad", required=True)
    ap.add_argument("--beats-json", required=True)
    ap.add_argument("--cent", type=float, default=None)
    ap.add_argument("--mit-tonart", action="store_true")
    a = ap.parse_args(argv)
    with open(a.beats_json, encoding="utf-8") as f:
        beats = json.load(f)
    if a.cent is not None and not math.isfinite(a.cent):
        a.cent = None
    echt = os.dup(1)
    os.dup2(2, 1)             # libraries talk on stdout too; the answer line is the only thing that reaches the real one
    try:
        if a.mit_tonart:
            seg, camelot = erkenne_datei_mit_tonart(a.pfad, beats, a.cent)
            antwort = {"segmente": seg, "camelot": camelot}
        else:
            antwort = {"segmente": erkenne_datei(a.pfad, beats, a.cent)}
    finally:
        sys.stdout.flush()
        os.dup2(echt, 1)
        os.close(echt)
    sys.stdout.write(json.dumps(antwort, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
