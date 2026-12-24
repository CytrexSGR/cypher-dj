"""The stage list of the preparation run: the single source of what a track needs, in which order, and how each step is run.

Every stage answers three questions: is it done (`fertig`, read from the stores and caches only, never from a journal), what is the command
(`befehl`, an argument list, no shell), and may the night run take it (`nacht`). A stage whose producer version rose is not done. The
commands are run by `kind.py` (one child process, one transient service per stage), this module starts nothing.

Order and dependencies: `pruefen` (decodable file, `pruefen.py`) first, then `analyse` (the analysis store), `eins` (bar one re-evaluation of an older analysis)
and `inhalt` (the content layers) after it, the two waveform caches (which need only a decodable file), the structure suggestion `abschnitte`
and finally `render`. `render` is never nightly (decision 3: the stems do not fit on the disks), `abschnitte` and `eins` are
(ABSCHNITTE_NACHTS since 2026-12-16, EINS_NACHTS since 2026-12-19). A row that ended `fertig` is not looked at again:
`python3 -m vorbereitung nachholen` opens the rows that lack such a stage.
"""
from __future__ import annotations

import json
import os
import struct
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import ablage as _tabelle   # the storage table package djk/ablage
from ablage import workshop as _werkstatt

from . import paths as pfade, pruefen

DJK = Path(__file__).resolve().parents[1]

# Producer versions. The material schema of the workshop chain is also the version of the layers tempo, beats and takte (kette_version).
MATERIAL_SCHEMA = 1
WELLE_CUE_VERSION = 1       # djk/cues/wave.ts VERSION of the .welle header
WELLE_SEITE_VERSION = 1     # djk/ui/waveform.py header "DJKW" version
EINS_MARKE = "erste_eins_stimmen"   # field of `raster` that the bar one rule of 2026-12-02 writes; there is no version field
EINS_NACHTS = True          # on since 2026-12-19: 50-track sample on a copy, 50 of 50 unchanged (~/messungen/2026-12-19-bibliothek/eins-probe/)
ABSCHNITTE_NACHTS = True    # a config value, not code: the owner accepted the section detection on 2026-12-16
FAEDEN = 4                  # torch threads of the analysis child: the measurements (store, 3 jobs) were made with 4

KOSTEN = {"pruefen": 0.2, "analyse": 4.6, "eins": 0.5, "inhalt": 2.0, "welle_cue": 0.3, "welle_seite": 0.25, "abschnitte": 0.7, "render": 12.9}

# the seven kinds of the stage `inhalt` in the order the producer runs them, and for each the producers and versions of the current code;
# a layer of any other producer (the fallback of the key child, an import) counts as done: it is not computed again and again.
INHALT_ARTEN = ("tempo", "beats", "takte", "tonarten", "stimmung", "lautheit", "akkorde")


def _erzeuger() -> dict[str, dict[str, str]]:
    from inhalt import generator as E
    kette = {E.KETTE_ERZEUGER: str(MATERIAL_SCHEMA)}
    return {"tempo": kette, "beats": kette, "takte": kette,
            "tonarten": {E.TONART_ERZEUGER: E.TONART_VERSION}, "stimmung": {E.STIMMUNG_ERZEUGER: E.STIMMUNG_VERSION},
            "lautheit": {E.LAUTHEIT_ERZEUGER: E.LAUTHEIT_VERSION}, "akkorde": {E.AKKORDE_ERZEUGER: E.AKKORDE_VERSION},
            "abschnitte": {E.ABSCHNITTE_ERZEUGER: E.ABSCHNITTE_VERSION}}


def _python_vorgabe(env: dict) -> str:
    """CYPHERDJ_PYTHON, else the workshop next to the code, else the user's workshop (`cypher-dj workshop`), else the venv of the repo root,
    else this interpreter (the order of ui/workshop.ts)."""
    repo_venv = DJK.parent / ".venv" / "bin" / "python"
    return _werkstatt.job_python(env, DJK) or (str(repo_venv) if repo_venv.exists() else sys.executable)


@dataclass(frozen=True)
class Kontext:
    """The places a stage reads and writes; one per run, built once (`vorgabe`) or by hand in tests."""
    analyse: Path               # analysis store: <analyse>/<sha[:16]>/material.json
    inhalt: Path                # content store: <inhalt>/<sha[:2]>/<sha>/<kind>.json
    cdj_welle: Path             # <cdj register>/welle: the sha-keyed waveform the CDJ export reads first
    seite_welle: Path           # the page's waveform cache: datei-v2-<sha>.welle
    sicherung: Path             # backups of the bar one re-evaluation
    python: str                 # interpreter of the workshop
    node: str = "node"
    djk: Path = DJK
    bestand: Path | None = None  # the deck store (only render and abschnitte read it)
    pruefung: Path | None = None  # verdict records of stage `pruefen`; None switches the stage off (it counts as done), as in hand-built test contexts

    def ordner(self, stufe: "Stufe") -> Path:
        """Working folder of the command: the Python modules are found from there."""
        return self.djk / "workshop" if stufe.arbeit == "werkbank" else self.djk

    @classmethod
    def vorgabe(cls, instanz: str | None = None, env=None) -> "Kontext":
        """The places of the live studio (instanz ""), a test instance (a letter, its own folders below /dev/shm) or the process (None)."""
        e = dict(os.environ if env is None else env)
        if instanz is not None:
            e["CYPHERDJ_INSTANZ"] = instanz
        i = e.get("CYPHERDJ_INSTANZ", "") or ""
        home = Path(e.get("HOME") or os.path.expanduser("~"))
        seite = home / ".cache" / "cypherdj" / "welle" if i == "" else Path(f"/dev/shm/cypherdj-{i}/welle")   # welleCacheVorgabe in ui/paths.ts
        return cls(analyse=_tabelle.fest("analyse", e), inhalt=_tabelle.ordner("inhalt", e), cdj_welle=_tabelle.ordner("cdj", e) / "welle",
                   seite_welle=seite, sicherung=pfade.zustand_ordner(None, e) / "eins-sicherung", python=_python_vorgabe(e),
                   bestand=_tabelle.ordner("bestand", e), pruefung=pfade.zustand_ordner(None, e) / "pruefung")


@dataclass(frozen=True)
class Stufe:
    name: str
    version: str
    nacht: bool
    kosten_s_je_min: float                                 # CPU seconds per minute of audio
    braucht: tuple[str, ...]
    fertig: Callable[[str, str, Kontext], bool]
    befehl: Callable[[str, str, Kontext], list[str]]
    speicher_mb: int                                       # expected peak of the child; its hard cap is the unit's MemoryMax
    arbeit: str = "djk"                                    # working folder: "djk" or "werkbank" (djk/workshop)


# --- reading the stores -------------------------------------------------------------------------------------------------------------

def _mid(sha: str) -> str:
    return sha[:16]


def _material(sha: str, ctx: Kontext) -> dict | None:
    try:
        m = json.loads((ctx.analyse / _mid(sha) / "material.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return m if isinstance(m, dict) and m.get("material_id", _mid(sha)) == _mid(sha) else None


def _schicht_fertig(sha: str, art: str, ctx: Kontext) -> bool:
    """The detected layer of a kind exists (grade `erkannt`, or `initial` when the producer ran and found nothing) and is not of an older
    version of the current producer."""
    from inhalt import access as zugang
    from inhalt.storage import InhaltFehler
    try:
        u = zugang.lies(sha, art, schicht="erkannt", wurzel=ctx.inhalt)
    except InhaltFehler:
        return False
    if u is None:
        return False
    aktuell = _erzeuger()[art].get(u["erzeuger"]["name"])
    return aktuell is None or aktuell == u["erzeuger"]["version"]


def _eins_veraltet(sha: str, ctx: Kontext) -> bool:
    """The bar line layer `takte` (made by the workshop chain) starts on another quarter than the bar one the material holds now. That happens when
    the stage `eins` rewrote the material after the layers were made: `beats` (the bar one flags), `takte`, and what is derived from them (loudness
    per bar, chords) belong to the old bar one. Without a material, without entries or from another producer nothing is compared."""
    from inhalt import access as zugang
    from inhalt.storage import InhaltFehler
    m = _material(sha, ctx)
    if m is None or not isinstance(m.get("raster"), dict):
        return False
    try:
        u = zugang.lies(sha, "takte", schicht="erkannt", wurzel=ctx.inhalt)
        eins = float(m["raster"].get("erste_eins_quell_beat") or 0)
        if u is None or u["erzeuger"]["name"] not in _erzeuger()["takte"] or not u.get("eintraege"):
            return False
        return abs(float(u["eintraege"][0]["viertel"]) - eins) > 1e-6
    except (InhaltFehler, KeyError, TypeError, ValueError):
        return False


def _fehlende_arten(sha: str, ctx: Kontext) -> list[str]:
    if _eins_veraltet(sha, ctx):
        return list(INHALT_ARTEN)
    return [a for a in INHALT_ARTEN if not _schicht_fertig(sha, a, ctx)]


def _kopf_ok(datei: Path, kopf: struct.Struct, kopfgroesse: int, magie, version: int, spalte: int) -> bool:
    """A waveform file with a valid header of the current version whose length matches its frame count (the check of dekodiereKopf).
    Header fields in order: magic, version, then the frame count at index 3 in both formats."""
    try:
        b = datei.read_bytes()
    except OSError:
        return False
    if len(b) < kopfgroesse:
        return False
    t = kopf.unpack_from(b)
    return t[0] == magie and t[1] == version and len(b) == kopfgroesse + t[3] * spalte


_CUE_KOPF = struct.Struct("<IHHIIIfHH")   # magic, version, columns, frames, rate, frame samples, duration, crossovers; padded to 32 bytes
_SEITE_KOPF = struct.Struct("<4sIII")     # "DJKW", version, hop, columns


def _cue_ok(datei: Path) -> bool:
    return _kopf_ok(datei, _CUE_KOPF, 32, 0x574B4A44, WELLE_CUE_VERSION, 6)


def _seite_ok(datei: Path) -> bool:
    return _kopf_ok(datei, _SEITE_KOPF, _SEITE_KOPF.size, b"DJKW", WELLE_SEITE_VERSION, 4)


# --- the stages ---------------------------------------------------------------------------------------------------------------------

def _pruefen_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    return ctx.pruefung is None or pruefen.ist_gut(ctx.pruefung, sha)


def _pruefen_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    if ctx.pruefung is None:
        return []
    return [ctx.python, "-m", "vorbereitung.pruefen", "--datei", pfad, "--sha", sha, "--ziel", str(ctx.pruefung)]


def _analyse_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    m = _material(sha, ctx)
    return m is not None and isinstance(m.get("schema"), int) and m["schema"] >= MATERIAL_SCHEMA


def _analyse_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    return [ctx.python, "-m", "werkstatt.single", "--quelle", pfad, "--bestand", str(ctx.analyse), "--nur-analyse", "--ohne-abschnitte",
            "--faeden", str(FAEDEN)]


def _eins_log(sha: str, ctx: Kontext) -> Path:
    return ctx.sicherung / f"{_mid(sha)}.jsonl"


def _eins_handkorrektur(sha: str, ctx: Kontext) -> bool:
    """`lauf_eins_ablage --nur` never touches a source corrected by hand, so it never writes the marker there; it logs `handkorrektur`."""
    try:
        zeilen = _eins_log(sha, ctx).read_text(encoding="utf-8").splitlines()
    except OSError:
        return False
    for z in zeilen:
        try:
            if json.loads(z).get("status") == "handkorrektur":
                return True
        except (ValueError, AttributeError):
            continue
    return False


def _eins_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    m = _material(sha, ctx)
    if m is None:
        return False
    return (isinstance(m.get("raster"), dict) and EINS_MARKE in m["raster"]) or _eins_handkorrektur(sha, ctx)


def _eins_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    return [ctx.python, "-m", "werkstatt.run_one_storage", "--nur", _mid(sha), "--ablage", str(ctx.analyse), "--schreiben",
            "--sicherung", str(ctx.sicherung), "--log", str(_eins_log(sha, ctx))]


def _inhalt_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    return not _fehlende_arten(sha, ctx)


def _inhalt_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    arten = _fehlende_arten(sha, ctx) or list(INHALT_ARTEN)
    return [ctx.python, "-m", "inhalt.run", "--sha", sha, "--pfad", pfad, "--arten", ",".join(arten), "--analyse", str(ctx.analyse),
            "--wurzel", str(ctx.inhalt)]


def _welle_cue_ziel(sha: str, ctx: Kontext) -> Path:
    return ctx.cdj_welle / f"{sha}.welle"


def _welle_cue_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    return _cue_ok(_welle_cue_ziel(sha, ctx))


def _welle_cue_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    return [ctx.node, str(ctx.djk / "cues" / "wave.ts"), pfad, str(_welle_cue_ziel(sha, ctx))]


def _welle_seite_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    return _seite_ok(ctx.seite_welle / f"datei-v2-{sha}.welle")


def _welle_seite_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    return [ctx.node, str(ctx.djk / "ui" / "wave_page.ts"), "--datei", pfad, "--sha", sha, "--cache", str(ctx.seite_welle)]


def _abschnitte_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    return _schicht_fertig(sha, "abschnitte", ctx)


def _abschnitte_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    # the material: the deck store's once the track was rendered (its audio copy and bar one corrections lie there), else the analysis store's,
    # which holds no copy of the audio: the source file is named then
    gerendert = ctx.bestand is not None and (ctx.bestand / _mid(sha) / "material.json").is_file()
    return [ctx.python, "-m", "werkstatt.run_abschnitte", "--material", _mid(sha), "--wurzel", str(ctx.inhalt),
            *(["--bestand", str(ctx.bestand)] if gerendert else ["--bestand", str(ctx.analyse), "--quelle", pfad])]


def _render_fertig(sha: str, pfad: str, ctx: Kontext) -> bool:
    return ctx.bestand is not None and (ctx.bestand / _mid(sha)).is_dir()


def _render_befehl(sha: str, pfad: str, ctx: Kontext) -> list[str]:
    b = [ctx.python, "-m", "werkstatt.single", "--quelle", pfad]
    return b + (["--bestand", str(ctx.bestand)] if ctx.bestand else [])


def _stufen() -> tuple[Stufe, ...]:
    k = KOSTEN
    return (
        Stufe("pruefen", pruefen.VERSION, True, k["pruefen"], (), _pruefen_fertig, _pruefen_befehl, 1024),
        Stufe("analyse", str(MATERIAL_SCHEMA), True, k["analyse"], ("pruefen",), _analyse_fertig, _analyse_befehl, 6144, "werkbank"),
        Stufe("eins", "1", EINS_NACHTS, k["eins"], ("analyse",), _eins_fertig, _eins_befehl, 4096, "werkbank"),
        Stufe("inhalt", "1", True, k["inhalt"], ("analyse",), _inhalt_fertig, _inhalt_befehl, 3072),
        Stufe("welle_cue", str(WELLE_CUE_VERSION), True, k["welle_cue"], ("pruefen",), _welle_cue_fertig, _welle_cue_befehl, 512),
        Stufe("welle_seite", str(WELLE_SEITE_VERSION), True, k["welle_seite"], ("pruefen",), _welle_seite_fertig, _welle_seite_befehl, 512),
        Stufe("abschnitte", "3", ABSCHNITTE_NACHTS, k["abschnitte"], ("analyse",), _abschnitte_fertig, _abschnitte_befehl, 2048, "werkbank"),
        Stufe("render", "1", False, k["render"], ("analyse",), _render_fertig, _render_befehl, 8192, "werkbank"),
    )


STUFEN: tuple[Stufe, ...] = _stufen()


def stufe(name: str) -> Stufe:
    for s in STUFEN:
        if s.name == name:
            return s
    raise KeyError(f"unknown stage: {name}")


def nacht_stufen() -> tuple[Stufe, ...]:
    """The stages the night run may take, in order. `render` never, `abschnitte` and `eins` only while their switches say so."""
    return tuple(s for s in STUFEN if s.nacht and s.name != "render")


def bereit(sha: str, pfad: str, ctx: Kontext, nacht: bool = True) -> list[Stufe]:
    """The stages of one track that are not done and whose dependencies are done, in list order. `nacht` False also offers the stages that
    only run on demand (`eins`, `abschnitte`); `render` is the page's own PREPARE and never listed here."""
    erledigt = {s.name for s in STUFEN if s.fertig(sha, pfad, ctx)}
    wahl = nacht_stufen() if nacht else tuple(s for s in STUFEN if s.name != "render")
    return [s for s in wahl if s.name not in erledigt and all(b in erledigt for b in s.braucht)]
