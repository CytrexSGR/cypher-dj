"""Key and tuning adapter (slice 1, task 8; C6): `tonarten` and `stimmung` in ARA terms.

Two paths:
- `erkenne_datei` / the child: key_energy (mode `offen`, M22) on the file for the key and `werkstatt.stimmung.eigen` for the tuning. Both need
  the Essentia / keyfinder environment, so the CLI starts this module as a child (`python -m inhalt.adapter_key --pfad F`) with the
  interpreter named by the environment variable `CYPHERDJ_MIK_PYTHON` (default `~/cypher-dj/cues/venv-mik/bin/python`, the interpreter the
  bench used; without it the workshop, see `mik_python`). The child prints one JSON line on stdout; everything else goes to stderr. Nothing is
  installed.
- `aus_material`: key and tuning from the workshop's material.json (`werkstatt.stimmung`), the fallback and the offline path.

One table maps Camelot codes to ARA's key description (circle-of-fifths root from C, 12-entry interval table, name); `tests/test_adapter_key.py`
round-trips all 24 keys. A minor key uses ARA's natural minor table. The spelling follows the Camelot wheel (2B F sharp major, 3B D flat
major, 2A E flat minor, 1A G sharp minor). The module imports only the standard library at the top, so it also runs in a bare interpreter.
"""
from __future__ import annotations

import json
import math
import os
import subprocess
import sys
from pathlib import Path

from . import generator as E

DJK = Path(__file__).resolve().parents[1]
MIK_PYTHON_ENV = "CYPHERDJ_MIK_PYTHON"
MIK_PYTHON_STANDARD = Path.home() / "cypher-dj/cues/venv-mik/bin/python"
KIND_TIMEOUT_S = 900

# ARA interval usage table: index = chromatic interval to the root, 255 used, 0 unused
INTERVALLE_DUR = (255, 0, 255, 0, 255, 255, 0, 255, 0, 255, 0, 255)
INTERVALLE_MOLL = (255, 0, 255, 255, 0, 255, 0, 255, 255, 0, 255, 0)

_BUCHSTABE = {"C": 0, "G": 1, "D": 2, "A": 3, "E": 4, "B": 5, "F": -1}


def kreis_index(grundname: str) -> int:
    """Circle-of-fifths index from C of a spelled tonic ("F" -1, "Bb" -2, "C#" 7, "Eb" -3)."""
    i = _BUCHSTABE[grundname[0]]
    for z in grundname[1:]:
        i += 7 if z == "#" else -7
    return i


# Camelot number -> tonic of the major key (B) and of the minor key (A), spelled like the wheel
_DUR_NAMEN = {1: "B", 2: "F#", 3: "Db", 4: "Ab", 5: "Eb", 6: "Bb", 7: "F", 8: "C", 9: "G", 10: "D", 11: "A", 12: "E"}
_MOLL_NAMEN = {1: "G#", 2: "Eb", 3: "Bb", 4: "F", 5: "C", 6: "G", 7: "D", 8: "A", 9: "E", 10: "B", 11: "F#", 12: "C#"}

# code -> (grundton, moll, name)
CAMELOT: dict[str, tuple[int, bool, str]] = {}
for _n in range(1, 13):
    CAMELOT[f"{_n}B"] = (kreis_index(_DUR_NAMEN[_n]), False, f"{_DUR_NAMEN[_n]} major")
    CAMELOT[f"{_n}A"] = (kreis_index(_MOLL_NAMEN[_n]), True, f"{_MOLL_NAMEN[_n]} minor")

_KLASSE_ZU_CAMELOT = {((g * 7) % 12, moll): code for code, (g, moll, _) in CAMELOT.items()}


def eintrag_aus_camelot(code):
    """The fields {grundton, intervalle, name} of a `tonarten` entry for a Camelot code, or None for no or an unknown code."""
    z = CAMELOT.get(code.strip().upper()) if isinstance(code, str) else None
    if z is None:
        return None
    g, moll, name = z
    return {"grundton": g, "intervalle": list(INTERVALLE_MOLL if moll else INTERVALLE_DUR), "name": name}


def camelot_aus_eintrag(e) -> str | None:
    """The inverse: the Camelot code of a key entry (root and interval table), None when it is neither a major nor a natural minor key."""
    moll = list(e["intervalle"]) == list(INTERVALLE_MOLL)
    if not moll and list(e["intervalle"]) != list(INTERVALLE_DUR):
        return None
    return _KLASSE_ZU_CAMELOT.get(((e["grundton"] * 7) % 12, moll))


def camelot_aus_klasse(tonhoehenklasse: int, moll: bool) -> str:
    """Camelot code of a pitch class 0..11 (C = 0) and the mode."""
    return _KLASSE_ZU_CAMELOT[(int(tonhoehenklasse) % 12, bool(moll))]


def stimmung_eintrag(cent):
    """The `stimmung` entry for a tuning reading in cents from 440 Hz: equal temperament shifted as a whole (no per-note deviation)."""
    return {"a4_hz": 440.0 * 2 ** (float(cent) / 1200.0), "cent": [0] * 12, "grundton": 0, "name": "equal temperament"}


def _tonart_eintrag(code, viertel=0.0):
    e = eintrag_aus_camelot(code)
    return None if e is None else {**e, "s": 0.0, "viertel": viertel}


def _viertel_bei_null(tempo):
    """The quarter position of source second 0 through the tempo content (0.0 without one); `s` stays authoritative."""
    if not tempo or len(tempo) < 2:
        return 0.0
    from .time import sekunde_zu_viertel
    return sekunde_zu_viertel(tempo, 0.0)


# ---- path 2: from the material of the workshop ---------------------------------------------------------------------------------------------

def aus_material(material: dict, tempo=None) -> dict:
    """{"tonarten": [entry] or [], "stimmung": [entry] or []} from `material["tonart"]`. A null Camelot code (or one that is no key) gives no key
    entry, a null tuning gives no tuning entry: the caller writes grade `initial` for an empty list. `tempo` (the tempo content entries, optional)
    only places the quarter field."""
    ta = material.get("tonart") or {}
    e = _tonart_eintrag(ta.get("camelot"), _viertel_bei_null(tempo))
    cent = ta.get("stimmung_cent")
    return {"tonarten": [e] if e else [],
            "stimmung": [stimmung_eintrag(cent)] if isinstance(cent, (int, float)) and math.isfinite(cent) else []}


# ---- path 1: key_energy and the own tuning estimator on the file -------------------------------------------------------------------------

def erkenne(x44, x48, ke, st) -> dict:
    """The detection on decoded audio. `x44` mono float32 at 44.1 kHz for key_energy, `x48` mono float64 at 48 kHz for the tuning estimator; `ke` is
    the module key_energy.tonart, `st` the module werkstatt.stimmung (passed in so a test can stub both). Mode `offen`: `tonart_signal` gives the
    five votes, `entscheide` takes the major route when edma and the votes bgate and braw agree (bench M22: this is what finds the major tracks)."""
    t = ke.tonart_signal(x44, 44100, modus=E.TONART_MODUS)
    cent, r = st.eigen(x48)
    return {"camelot": t["camelot"], "grundton": int(t["grundton"]), "moll": bool(t["moll"]), "konfidenz": float(t["konfidenz"]),
            "staerke_edma": float(t["staerke_edma"]), "stimmen": t["stimmen"], "modus": t["modus"],
            "cent": None if cent is None else float(cent), "r": None if r is None else float(r)}


def erkenne_datei(pfad) -> dict:
    """Decode the file and run `erkenne` (needs the key_energy environment: Essentia, scipy, ffmpeg)."""
    os.environ["OMP_NUM_THREADS"] = "1"
    for p in (str(DJK), str(DJK / "workshop")):
        if p not in sys.path:
            sys.path.insert(0, p)
    import numpy as np
    from key_energy import key as ke
    from werkstatt import tuning as st
    x44 = ke.dekodiere(pfad, 44100)
    x48 = ke.dekodiere(pfad, 48000).astype(np.float64)
    return erkenne(x44, x48, ke, st)


def mik_python() -> str:
    """The interpreter of the key_energy environment: `CYPHERDJ_MIK_PYTHON`, else `$CYPHERDJ_MIK/bin/python` (the variable key_energy itself
    reads for keyfinder-stdin; the CI image sets it to /opt/mik), else ~/cypher-dj/cues/venv-mik/bin/python; where that does not exist, the
    workshop (next to the code, else the one `cypher-dj workshop` set up): it has Essentia, and key_energy works without keyfinder-stdin."""
    if os.environ.get(MIK_PYTHON_ENV):
        return os.environ[MIK_PYTHON_ENV]
    if os.environ.get("CYPHERDJ_MIK"):
        return str(Path(os.environ["CYPHERDJ_MIK"]) / "bin" / "python")
    if MIK_PYTHON_STANDARD.is_file():
        return str(MIK_PYTHON_STANDARD)
    if str(DJK) not in sys.path:
        sys.path.append(str(DJK))
    from ablage import workshop
    return workshop.installed_python(None, DJK) or str(MIK_PYTHON_STANDARD)


def im_kind(pfad, python: str | None = None, skript: str | None = None, timeout_s: float = KIND_TIMEOUT_S) -> dict:
    """Run the detection as a child with the interpreter of the key_energy environment and return its answer. `skript` replaces this module in the
    child (a test stub: a file run as a script). Raises RuntimeError with a short reason when the interpreter is missing, the child fails, or the
    answer is no JSON object."""
    py = python or mik_python()
    if not os.path.isfile(py):
        raise RuntimeError(f"key interpreter missing: {py} (set {MIK_PYTHON_ENV})")
    cmd = [py, str(skript), "--pfad", str(pfad)] if skript else [py, "-m", "inhalt.adapter_key", "--pfad", str(pfad)]
    try:
        r = subprocess.run(cmd, cwd=str(DJK), capture_output=True, text=True, timeout=timeout_s)
    except subprocess.TimeoutExpired as ex:
        raise RuntimeError(f"key child timed out after {timeout_s:g} s") from ex
    zeilen = [z for z in r.stdout.splitlines() if z.strip()]
    if r.returncode != 0 or not zeilen:
        letzte = " ".join(r.stderr.split()[-12:])
        raise RuntimeError(f"key child exit {r.returncode}: {letzte}"[:300])
    try:
        antwort = json.loads(zeilen[-1])
    except ValueError as ex:
        raise RuntimeError("key child answered no JSON") from ex
    if not isinstance(antwort, dict) or "camelot" not in antwort:
        raise RuntimeError("key child answer has no key")
    return antwort


def aus_antwort(antwort: dict, tempo=None) -> dict:
    """{"tonarten": [...], "stimmung": [...], "r_klein": bool} from the child's answer. The key is the Camelot code of the answer; a tuning
    reading of None gives no tuning entry. `r_klein`: R missing or below `STIMMUNG_R_MIN` (the reading is still written)."""
    e = _tonart_eintrag(antwort.get("camelot"), _viertel_bei_null(tempo))
    cent, r = antwort.get("cent"), antwort.get("r")
    cent_ok = isinstance(cent, (int, float)) and math.isfinite(cent)
    return {"tonarten": [e] if e else [], "stimmung": [stimmung_eintrag(cent)] if cent_ok else [],
            "r_klein": cent_ok and not (isinstance(r, (int, float)) and r >= E.STIMMUNG_R_MIN)}


def main(argv=None) -> int:
    """Child entry: `python -m inhalt.adapter_key --pfad FILE`; stdout is exactly one JSON line."""
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--pfad", required=True)
    a = ap.parse_args(argv)
    echt = os.dup(1)
    os.dup2(2, 1)             # libraries talk on stdout too; the answer line is the only thing that reaches the real one
    try:
        antwort = erkenne_datei(a.pfad)
    finally:
        sys.stdout.flush()
        os.dup2(echt, 1)
        os.close(echt)
    sys.stdout.write(json.dumps(antwort, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
