"""Two safeguards of the preparation runner, both born from the night of 2026-12-09 (9 448 tracks booked as `fehler` in under three hours).

That night the live checkout was pulled while the run worked. The runner held stage `pruefen` of version 1 in memory, the children it started
afterwards ran the new code and wrote records of version 2, so the runner's `fertig` never found "its" version: `kein_ergebnis`, two attempts, track
`fehler`, half a second per track. Nothing in the runner knew that its own code had changed, and nothing noticed that every track failed alike.

Code fingerprint (`fingerabdruck`): a sha256 over the sources the runner is made of, taken when it starts and asked again before every child and
every booking of a failure. A changed fingerprint means that the stage versions in memory may no longer be the ones the children write.
Series brake (`Serie`): N tracks in a row that fail in the same stage for the same reason, and the reason is no finding about the file
(`ist_dateibefund`: the reason codes of `pruefen.py`, and for the other stages the reasons `pflege.ist_kaputt` reads as a broken file), mean the cause
lies in the runner or its environment, not in the tracks. Findings about files neither count nor break a series; a track that comes through breaks it.
`run.py` acts on both: it stops, gives the rows back to `offen` (behind all others, so the next run works past them) and ends with its own exit code.
The series is remembered with the time of that first halt (`serien.json` of the state folder, keyed by fingerprint, stage and reason). The timer starts
the runner again a few minutes later, so for `SERIE_FRIST_S` after the first halt one such failure is enough to stop again: nothing is booked and the
queue is not used up. Only later is a second series booked as failed tracks and the run goes on, and only when the reason can lie in the track (a time
limit, memory, a crash of the child). A reason that lies in the runner (`LAEUFER_GRUENDE`, e.g. the incident's `kein_ergebnis`) stops every time and
books nothing. A stage that gets through ends the memory of its series (`serie_vergessen`).
"""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path

DJK = Path(__file__).resolve().parents[1]

SERIE_VORGABE = 20          # tracks in a row that fail alike before the run stops (`--serie N`, 0 switches the brake off)
SERIEN_DATEI = "serien.json"   # in the state folder: the series that stopped a run, with the code fingerprint it ran under
SERIEN_GEMERKT = 16         # series kept in that file
SERIE_FRIST_S = 12 * 3600   # this long after its first halt a remembered series is not booked as failed tracks: every run stops again
SERIE_MERKEN = 8            # fingerprints a restarted runner remembers (so a pull back and forth cannot make a loop)

# sources outside the package whose constants are stage versions the runner compares (`stufen._erzeuger`)
CODE_EXTRA = ("inhalt/generator.py",)

# reasons that name the state of the file, not of the runner: a broken file fails the same way in a runner that works (`pruefen.py`)
DATEIBEFUNDE = frozenset({"decode_fehler", "abgeschnitten", "ffprobe_fehler", "kein_audio", "leer", "datei_fehlt"})
# reasons that lie in the runner or its tools, never in a track: a series of them stops the run every time (`grund_art` of the reason)
LAEUFER_GRUENDE = frozenset({"kein_ergebnis", "werkzeug_fehlt", "kein_befehl", "start", "code_geaendert"})


def code_dateien(wurzel: Path | None = None) -> list[Path]:
    """The sources that make up the runner: every module of the package `vorbereitung` (not its tests) and the producer versions of the stages."""
    w = Path(wurzel) if wurzel is not None else DJK
    return sorted((w / "vorbereitung").glob("*.py")) + [w / r for r in CODE_EXTRA if (w / r).is_file()]


def fingerabdruck(wurzel: Path | None = None) -> str:
    """sha256 over names and contents of `code_dateien`. A file that cannot be read counts as a different content (a pull in the middle)."""
    w = Path(wurzel) if wurzel is not None else DJK
    h = hashlib.sha256()
    for p in code_dateien(w):
        try:
            inhalt = p.read_bytes()
        except OSError:
            inhalt = b"\0unlesbar"
        h.update(f"{p.relative_to(w).as_posix()}\0{len(inhalt)}\0".encode() + inhalt)
    return h.hexdigest()


# the fingerprint the process was started with: taken as soon as this module is imported, which `vorbereitung/__init__.py` does before any stage module
# is loaded, so a pull that lands while the process starts up cannot pass for "the code I started with"
START = fingerabdruck()


def ist_dateibefund(art: str, stufe: str = "", grund: str = "") -> bool:
    """True for a reason that names the state of a file. `art`: the kind of the reason (`lauf.grund_art`). With `stufe` and the whole `grund`, the reasons
    of later stages count too that `pflege.ist_kaputt` reads as a broken file (ffmpeg's `Invalid data found`, `moov atom not found`); in `pruefen` every
    reason would pass that test, so there only the codes of `pruefen.py` are findings."""
    if art in DATEIBEFUNDE:
        return True
    if not grund or stufe in ("", "pruefen"):
        return False
    from . import pflege            # late: this module is imported first, before the stage modules
    return pflege.ist_kaputt(stufe, grund)


def ist_laeufer_grund(art: str) -> bool:
    return art in LAEUFER_GRUENDE


def _serien_lesen(ordner: Path) -> list[dict]:
    try:
        d = json.loads((Path(ordner) / SERIEN_DATEI).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [z for z in d if isinstance(z, dict)] if isinstance(d, list) else []


def serie_bekannt(ordner: Path, code: str, stufe: str, art: str) -> dict | None:
    """The remembered series of this stage and reason under this fingerprint (`zeit` of its first halt, `zahl` of tracks), else None. A file that
    cannot be read says None (stop, never book)."""
    return next((z for z in _serien_lesen(ordner) if (z.get("code"), z.get("stufe"), z.get("grund")) == (code, stufe, art)), None)


def serie_alt(satz: dict) -> bool:
    """True when the first halt of the remembered series lies at least `SERIE_FRIST_S` back. A time that cannot be read counts as young."""
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(satz["zeit"])).total_seconds() >= SERIE_FRIST_S
    except (KeyError, TypeError, ValueError):
        return False


def serie_merken(ordner: Path, code: str, stufe: str, art: str, zeit: str, zahl: int) -> None:
    """Notes a series that stopped a run; one already noted keeps its first time. A file that cannot be written is no reason to stop the stop."""
    if serie_bekannt(ordner, code, stufe, art) is None:
        neu = {"code": code, "stufe": stufe, "grund": art, "zeit": zeit, "zahl": zahl}
        _serien_schreiben(ordner, (_serien_lesen(ordner) + [neu])[-SERIEN_GEMERKT:])


def serie_vergessen(ordner: Path, stufe: str) -> None:
    """Stage `stufe` got through: the series that stopped runs there are over."""
    liste = _serien_lesen(ordner)
    rest = [z for z in liste if z.get("stufe") != stufe]
    if len(rest) != len(liste):
        _serien_schreiben(ordner, rest)


def _serien_schreiben(ordner: Path, liste: list[dict]) -> None:
    ziel = Path(ordner) / SERIEN_DATEI
    tmp = ziel.with_name(f"{ziel.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(json.dumps(liste, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, ziel)
    except OSError:
        pass


class Serie:
    """Counts failed tracks in the order they were booked. `fehler` answers the shas of the series when it reaches `n` (and starts counting again),
    else None; `sofort` (a remembered series whose reason is still there) needs only this one. `erfolg` (a track came through) ends a series.
    Not thread-safe: the runner calls it under its lock."""

    def __init__(self, n: int):
        self.n = int(n)
        self._schluessel: tuple[str, str] | None = None
        self._shas: list[str] = []

    def fehler(self, sha: str, stufe: str, art: str, grund: str = "", sofort: bool = False) -> list[str] | None:
        if self.n <= 0 or ist_dateibefund(art, stufe, grund):
            return None
        if self._schluessel != (stufe, art):
            self._schluessel, self._shas = (stufe, art), []
        self._shas.append(sha)
        if len(self._shas) < self.n and not sofort:
            return None
        aus, self._shas = self._shas, []
        return aus

    def erfolg(self) -> None:
        self._schluessel, self._shas = None, []
