"""Workshop chain adapter (slice 1, task 8; C6, C9): `tempo`, `beats` and `takte` of a source from the workshop's analysis (`material.json`).

The analysis store (`ablage.fest("analyse")`, a test instance has its own shm folder) holds `<sha[:16]>/material.json` per analysed file. When the
file is absent the adapter runs `werkstatt.einzeln --quelle FILE --bestand <analyse> --nur-analyse` as a child with the same interpreter and the
working directory `djk/workshop` (the chain needs its heavy dependencies; the call is the one the page already makes). `--werkstatt-modul` of the
CLI replaces the module (a name run with `-m`, or a `.py` file run as a script), which is how the tests stub the chain.

Mapping (material `tempo_karte_quelle` = `[[s, quell_beat]]`, `raster`): `tempo` pairs `{s, viertel: quell_beat}`; `beats` one entry per map
point `{s, eins, konf: pulsklarheit}` where `eins` is true when `(quell_beat - erste_eins_quell_beat)` is a multiple of the bar length `taktart`;
the first `eins` beat gets `konf` 0.0 when `raster.erste_eins_unsicher` is not `false` (absent counts as unsure), else 1.0; `takte` one entry `{zaehler: taktart, nenner: 4, s, viertel: erste_eins_quell_beat}`, `s` through the map. A map with fewer than two points gives
no tempo and no bars (an empty list: the caller writes grade `initial`). Producer `werkstatt.kette`, version = the material's schema number.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from . import generator as E
from .time import viertel_zu_sekunde

DJK = Path(__file__).resolve().parents[1]
EINZELN_MODUL = "werkstatt.single"
EINZELN_TIMEOUT_S = 3600


class WerkstattFehler(Exception):
    """The chain could not give a material; `grund` is a short text for the CLI line."""

    def __init__(self, grund: str):
        super().__init__(grund)
        self.grund = grund


def material_pfad(sha: str, analyse) -> Path:
    return Path(analyse) / sha[:16] / "material.json"


def lies_material(sha: str, analyse):
    """The material of `sha` in the analysis store, or None. The full sha is checked against the material's source record; another file under
    the same 16 characters is a refusal, never a quiet answer."""
    p = material_pfad(sha, analyse)
    if not p.is_file():
        return None
    try:
        m = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError) as ex:
        raise WerkstattFehler(f"material.json unreadable: {type(ex).__name__}") from ex
    if (m.get("quelle") or {}).get("sha256") != sha:
        raise WerkstattFehler("material.json belongs to another source (same 16 characters, other sha)")
    return m


def _befehl(modul: str, pfad, analyse) -> list:
    args = ["--quelle", str(pfad), "--bestand", str(analyse), "--nur-analyse"]
    return [sys.executable, modul, *args] if str(modul).endswith(".py") else [sys.executable, "-m", modul, *args]


def beschaffe_material(sha: str, pfad, analyse, modul: str | None = None, timeout_s: float = EINZELN_TIMEOUT_S) -> dict:
    """The material of the source: from the store, else after running the analysis child. Raises WerkstattFehler."""
    m = lies_material(sha, analyse)
    if m is not None:
        return m
    Path(analyse).mkdir(parents=True, exist_ok=True)
    try:
        r = subprocess.run(_befehl(modul or EINZELN_MODUL, pfad, analyse), cwd=str(DJK / "workshop"), capture_output=True, text=True,
                           timeout=timeout_s)
    except subprocess.TimeoutExpired as ex:
        raise WerkstattFehler(f"workshop analysis timed out after {timeout_s:g} s") from ex
    zeilen = [z for z in r.stdout.splitlines() if z.strip()]
    antwort = {}
    if zeilen:
        try:
            antwort = json.loads(zeilen[-1])
        except ValueError:
            antwort = {}
    if r.returncode != 0 or antwort.get("status") not in ("neu", "vorhanden", "analysiert"):
        raise WerkstattFehler(f"workshop analysis failed: {antwort.get('grund') or 'exit ' + str(r.returncode)}"[:300])
    m = lies_material(sha, analyse)
    if m is None:
        raise WerkstattFehler("workshop analysis ran but left no material.json")
    return m


def kette_version(material: dict) -> str:
    """The workshop version the material records: its schema number."""
    return str(material.get("schema", 1))


def _ganz_vielfaches(wert: float, schritt: float) -> bool:
    r = wert % schritt
    return min(r, schritt - r) < 1e-6


def aus_material(material: dict) -> dict:
    """{"tempo": [...], "beats": [...], "takte": [...]} entries from a material (lists may be empty). Positions are not repaired: a map that is not
    strictly increasing fails the contract check at the write and is reported there."""
    karte = material["tempo_karte_quelle"]
    raster = material["raster"]
    takt = int(raster.get("taktart") or 4)
    eins = float(raster.get("erste_eins_quell_beat") or 0)
    klar = raster.get("pulsklarheit")
    tempo = [{"s": float(s), "viertel": float(b)} for s, b in karte] if len(karte) >= 2 else []
    beats = [{"s": float(s), "eins": _ganz_vielfaches(float(b) - eins, float(takt)), "konf": None if klar is None else float(klar)}
             for s, b in karte]
    # D3: the first downbeat carries the workshop's "bar one unsure" as konf; a card without the field (before 2026-10-11) counts as unsure
    erste = next((b for b in beats if b["eins"]), None)
    if erste is not None:
        erste["konf"] = 0.0 if raster.get("erste_eins_unsicher") is not False else 1.0
    takte = []
    if tempo:
        takte = [{"zaehler": takt, "nenner": 4, "s": max(0.0, viertel_zu_sekunde(tempo, eins)), "viertel": eins}]
    return {"tempo": tempo, "beats": beats, "takte": takte}
