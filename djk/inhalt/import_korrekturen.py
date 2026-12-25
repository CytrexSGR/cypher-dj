"""One-time import of the workshop's corrections (`<bestand>/<mid>/korrekturen.jsonl`) into the correction overlay (spec C5), and the
same step as a write-through: the workshop calls `importiere_material` after it appended a line.

Mapping per line (schema contract/schemas/korrektur.schema.json); the full sha comes from `material.json` `quelle.sha256`, a material without one
is skipped and counted. Positions are source beats; `material.json` `tempo_karte_quelle` (`[[s, beat], ...]`) places them in time. Where the store
has detected beats, a line changes those (flags, or a shift of the range); only without them the pieces are built from the map's beat times.
- `raster`: a `beats` piece over the range with the beat seconds shifted by `versatz_ms` (the workshop's rule, werkstatt/chain.py
  `wende_raster_an`: the shift is scaled by the local source period over the period of the named version's base tempo).
- `eins`: a `takte` piece (bar 1 at the declared beat, then every fourth beat) and a `beats` piece (downbeat flags moved) over the whole track, as the workshop applies it.
- `hotcue`, `urteil`, and lines that cannot be mapped (no versatz, no declared beat): not content, counted as `uebersprungen`.
Grade `justiert`, `von` from the line. Lines are replayed in order, so the beat state of a piece is the state after that line.
Idempotent: `<inhalt>/.import_korrekturen.json` records `{mid: lines handled}`; a run imports only the lines after that. A line that the store
refuses stops that material (counted in `fehler`) and is tried again on the next run.

CLI: `python -m inhalt.import_korrekturen [--bestand D] [--material MID] [--trocken]` (cwd djk) prints one JSON summary line. The page server runs it
with `--material` after it wrote a bar one correction.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import sys
from pathlib import Path

import numpy as np

from . import storage as _ablage
from . import access as _zugang
from .storage import InhaltFehler

LEDGER = ".import_korrekturen.json"
_MID = re.compile(r"^[0-9a-f]{16}$")
_SHA = re.compile(r"^[0-9a-f]{64}$")
_FASSUNG = re.compile(r"^([1-9][0-9]*)_r([1-9][0-9]*)$")
_EPS = 1e-6


def _summe(a: dict, b: dict) -> dict:
    return {k: a.get(k, 0) + b.get(k, 0) for k in ("importiert", "uebersprungen", "ohne_sha", "fehler")}


def _lies_ledger(pfad: Path) -> dict:
    try:
        return json.loads(pfad.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def _schreibe_ledger(pfad: Path, x: dict) -> None:
    tmp = pfad.with_name(f"{pfad.name}.{os.getpid()}.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(x, sort_keys=True, indent=1) + "\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, pfad)


def _zeilen(material_ordner: Path) -> list:
    p = material_ordner / "korrekturen.jsonl"
    if not p.exists():
        return []
    return [json.loads(z) for z in p.read_text(encoding="utf-8").splitlines() if z.strip()]


def _basis_bpm(fassung) -> float | None:
    m = _FASSUNG.match(fassung or "")
    return int(m.group(1)) / 1000.0 if m else None


class _Zustand:
    """The beat state of one material while its lines are replayed in order."""

    def __init__(self, material: dict):
        karte = material["tempo_karte_quelle"]
        self.s = np.array([p[0] for p in karte], dtype=float)
        self.q = np.array([p[1] for p in karte], dtype=float)
        self.s0 = self.s.copy()
        self.per = np.gradient(self.s, self.q) if len(self.s) >= 2 else np.full(len(self.s), 0.5)
        self.eins = int(material["raster"]["erste_eins_quell_beat"]) % 4

    def maske(self, ab, bis):
        return (self.q >= (-np.inf if ab is None else ab)) & (self.q < (np.inf if bis is None else bis))

    def grenzen(self, ab, bis):
        """The source seconds of the range's edges (original map; None is the whole side of the map and never beyond it: a map can start late)."""
        von = max(0.0, float(self.s0[0]) - 1e-3) if ab is None else float(np.interp(ab, self.q, self.s0))
        bis_s = float(self.s0[-1]) + 1e-3 if bis is None else float(np.interp(bis, self.q, self.s0))
        return von, bis_s

    def ist_eins(self, q) -> bool:
        r = round(float(q))
        return abs(float(q) - r) < _EPS and int(r) % 4 == self.eins


def _stueck(art, bereich, eintraege, grad_von, wurzel, sha):
    return _zugang.schreibe_korrektur(sha, art, bereich, eintraege, "justiert", grad_von, wurzel)


def _vorhandene_beats(sha: str, wurzel) -> list | None:
    """The merged beats of the store (detected or inherited layer plus the pieces so far); None when nothing was detected."""
    m = _zugang.lies(sha, "beats", wurzel=wurzel)
    if not m or not (m.get("geerbt") or _zugang.lies(sha, "beats", "erkannt", wurzel)):
        return None
    return m["eintraege"] or None


def _viertel_je_beat(t, st: _Zustand):
    """The quarter position of every beat of the store: read off the map inside its span, counted on beat by beat outside it (the store can hold
    a longer analysis than the material's map). None when the map covers fewer than two of the beats."""
    if len(st.s) < 2:
        return None
    halb = float(np.median(np.diff(st.s))) / 2.0
    ii = np.nonzero((t >= st.s[0] - halb) & (t <= st.s[-1] + halb))[0]
    if len(ii) < 2:
        return None
    roh = np.interp(t[ii], st.s, st.q)
    schritt = float(roh[-1] - roh[0]) / (len(ii) - 1)
    teil = 0.5 if schritt < 0.75 else 1.0
    v = np.zeros(len(t))
    v[ii] = np.round(roh / teil) * teil
    schritt = round(schritt / teil) * teil
    a, b = ii[0], ii[-1]
    v[:a] = v[a] - (a - np.arange(a)) * schritt
    v[b + 1:] = v[b] + np.arange(1, len(t) - b) * schritt
    return v


def _takte(z: dict, st: _Zustand, sha: str, wurzel, bereich, sekunden, viertel) -> None:
    takte = [{"zaehler": 4, "nenner": 4, "s": round(float(s), 6), "viertel": float(q)} for s, q in zip(sekunden, viertel) if st.ist_eins(q)]
    if takte:
        _stueck("takte", bereich, takte, z["von"], wurzel, sha)


def _auf_vorhandene(z: dict, st: _Zustand, sha: str, wurzel, trocken: bool, beats: list, v) -> bool:
    """A line applied to the beats the store already has: `eins` only moves their downbeat flags, `raster` only shifts those of its range. Taking the
    map's beat times instead leaves the old beat a few milliseconds beside the new one where the two differ."""
    t = np.array([e["s"] for e in beats], dtype=float)
    if z["art"] == "eins":
        idx, neu = np.arange(len(t)), t
        eins = [st.ist_eins(q) for q in v]
    else:
        ab, bis = z["ab_quell_beat"], z["bis_quell_beat"]
        idx = np.nonzero((v >= (-np.inf if ab is None else ab)) & (v < (np.inf if bis is None else bis)))[0]
        versatz = z["versatz_ms"] / 1000.0 * np.interp(v[idx], st.q, st.per) / (60.0 / _basis_bpm(z["fassung"]))
        neu = np.maximum(0.0, t[idx] + versatz)
        eins = [bool(beats[i]["eins"]) for i in idx]
    if len(idx) == 0:
        return False
    if trocken:
        return True
    rand = 1e-3 if z["art"] == "eins" else _EPS
    bereich = [max(0.0, float(min(t[idx[0]], neu[0])) - rand), float(max(t[idx[-1]], neu[-1])) + rand]
    stueck = [{"s": round(float(s), 6), "eins": e, "konf": beats[i].get("konf")} for i, s, e in zip(idx, neu, eins)]
    _stueck("beats", bereich, stueck, z["von"], wurzel, sha)
    if z["art"] == "eins":
        _takte(z, st, sha, wurzel, bereich, t, v)
    return True


def _eine_zeile(z: dict, st: _Zustand, sha: str, wurzel, trocken: bool) -> bool:
    """Applies one line to the state and writes its pieces. True: imported, False: not content or not mappable."""
    art = z["art"]
    # the store's beats and their quarter positions, taken before a raster line moves the map
    beats = None if trocken or art not in ("raster", "eins") else _vorhandene_beats(sha, wurzel)
    v = None if beats is None else _viertel_je_beat(np.array([e["s"] for e in beats], dtype=float), st)
    if art == "raster":
        if z["versatz_ms"] is None:
            return False
        basis = _basis_bpm(z["fassung"])
        if basis is None:
            return False
        drin = st.maske(z["ab_quell_beat"], z["bis_quell_beat"])
        st.s[drin] += z["versatz_ms"] / 1000.0 * st.per[drin] / (60.0 / basis)
    elif art == "eins":
        if z["ab_quell_beat"] is None:
            return False
        st.eins = int(round(z["ab_quell_beat"])) % 4
        # the workshop applies `eins` to the whole track (ab_quell_beat is only the reference beat), so the piece covers every beat
        drin = st.maske(None, None)
    else:
        return False
    if v is not None:
        return _auf_vorhandene(z, st, sha, wurzel, trocken, beats, v)
    idx = np.nonzero(drin)[0]
    if len(idx) == 0:
        return False
    von, bis = st.grenzen(None, None) if art == "eins" else st.grenzen(z["ab_quell_beat"], z["bis_quell_beat"])
    # the times as they are written (rounded, never before the file's start): the range has to hold exactly these
    sek = np.maximum(0.0, np.round(st.s[idx], 6))
    von = max(0.0, min(von, float(sek[0])))
    bis = max(bis, float(sek[-1]) + _EPS)
    if trocken:
        return True
    beats = [{"s": float(s), "eins": st.ist_eins(st.q[i]), "konf": None} for s, i in zip(sek, idx)]
    _stueck("beats", [von, bis], beats, z["von"], wurzel, sha)
    if art == "eins":
        _takte(z, st, sha, wurzel, [von, bis], sek, st.q[idx])
    return True


def importiere_material(material_ordner, wurzel=None, trocken: bool = False) -> dict:
    """Imports the lines after the recorded count. Summary: {importiert, uebersprungen, ohne_sha, fehler}."""
    mo = Path(material_ordner)
    aus = {"importiert": 0, "uebersprungen": 0, "ohne_sha": 0, "fehler": 0}
    mpfad = mo / "material.json"
    if not mpfad.is_file():
        aus["ohne_sha"] = 1
        return aus
    material = json.loads(mpfad.read_text(encoding="utf-8"))
    sha = ((material.get("quelle") or {}).get("sha256"))
    if not isinstance(sha, str) or not _SHA.match(sha):
        aus["ohne_sha"] = 1
        return aus
    zeilen = _zeilen(mo)
    w = _ablage._wurzel(wurzel)
    ledger_pfad = w / LEDGER
    if trocken:
        w_lock = None
    else:
        w.mkdir(parents=True, exist_ok=True)
        w_lock = open(w / (LEDGER + ".lock"), "w")
        fcntl.flock(w_lock, fcntl.LOCK_EX)
    try:
        ledger = _lies_ledger(ledger_pfad)
        fertig = int(ledger.get(mo.name, 0))
        if fertig >= len(zeilen):
            return aus
        st = _Zustand(material)
        geschafft = fertig
        for i, z in enumerate(zeilen):
            neu = i >= fertig
            try:
                ok = _eine_zeile(z, st, sha, wurzel, trocken or not neu)
            except (InhaltFehler, ValueError, KeyError) as e:
                if not neu:
                    continue
                print(f"import_korrekturen: {mo.name} line {i + 1}: {e}", file=sys.stderr)
                aus["fehler"] += 1
                break
            if neu:
                aus["importiert" if ok else "uebersprungen"] += 1
                geschafft = i + 1
        if not trocken and geschafft != fertig:
            ledger[mo.name] = geschafft
            _schreibe_ledger(ledger_pfad, ledger)
        return aus
    finally:
        if w_lock is not None:
            w_lock.close()


def importiere_bestand(bestand, wurzel=None, trocken: bool = False) -> dict:
    aus = {"materialien": 0, "importiert": 0, "uebersprungen": 0, "ohne_sha": 0, "fehler": 0, "trocken": bool(trocken)}
    b = Path(bestand)
    for mo in sorted(p for p in b.iterdir() if _MID.match(p.name) and p.is_dir()) if b.is_dir() else []:
        if not (mo / "korrekturen.jsonl").exists():
            continue
        aus["materialien"] += 1
        aus.update(_summe(aus, importiere_material(mo, wurzel, trocken)))
    return aus


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m inhalt.import_korrekturen", description=__doc__.split("\n")[0])
    ap.add_argument("--bestand", help="the analysis store (default: the storage table's `bestand`)")
    ap.add_argument("--inhalt", help="the content store (default: the storage table's `inhalt`)")
    ap.add_argument("--material", help="only this material of the analysis store (16 hex characters)")
    ap.add_argument("--trocken", action="store_true", help="count only, write nothing")
    a = ap.parse_args(argv)
    bestand = a.bestand or str(_ablage._tabelle.ordner("bestand"))
    if a.material is None:
        r = importiere_bestand(bestand, a.inhalt, a.trocken)
    elif _MID.match(a.material):
        r = importiere_material(Path(bestand) / a.material, a.inhalt, a.trocken)
    else:
        ap.error("--material: 16 hex characters")
    print(json.dumps(r, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
