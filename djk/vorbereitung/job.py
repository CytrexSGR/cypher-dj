"""Priority queue of the preparation run: one SQLite file in the state folder, never a table of the media library.

A row is one track (its content sha). States: `offen` (waits), `laeuft` (a runner took it, `pid` says which), `fertig`, `fehler` (reason in `grund`),
`ohne_takt` (the analysis found no beat: ambient, free time; the file is fine, the reason stays in `grund`, counted apart from the errors),
`ohne_datei` (no reachable file now: a removable drive is off, retried when the track is added again) and `ausgeschlossen` (shown and counted, never run:
a root's `ohne` lists, an unknown ending or a length outside 90 s to 20 min). Priorities: `jetzt` 0, `ordner` 1, `set` 2, `zuletzt` 3, `bestand` 4;
a track added twice keeps the better one.

The exclusions are decided at insert time by a `Filter`: it reads the media library read-only (paths, reachability, length) and the root rules that
`python -m mediathek wurzeln --json` resolves from quellen.toml; the rules are not re-implemented here. Queue file and media library are separate files.

A package install has no media library: the command then reads the tracks from the catalogue djk-bibliothek built (`bibliothek_aus_katalog`).
There are no root rules then; the endings and the length limits hold.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Callable, Iterable, NamedTuple

PRIORITAETEN = {"jetzt": 0, "ordner": 1, "set": 2, "zuletzt": 3, "bestand": 4}
ZUSTAENDE = ("offen", "laeuft", "fertig", "fehler", "ohne_datei", "ausgeschlossen", "ohne_takt")
# reasons the analysis booked as `fehler` before the state `ohne_takt` existed (karte.nummeriere): the re-booking turns exactly these into it
OHNE_TAKT_GRUENDE = ("zu wenige Schlaege", "laengste Kette zu kurz", "keine Kette aus mindestens")
MIN_S, MAX_S = 90.0, 1200.0   # shorter or longer files are shown, not prepared (reason `laenge`)
# the formats the analysis chain accepts: werkstatt/lauf_bestand.ENDUNGEN plus ogg and wma, which ffmpeg decodes (library plan task 7 widens that list)
ENDUNGEN = (".mp3", ".flac", ".wav", ".aiff", ".aif", ".aifc", ".m4a", ".aac", ".ogg", ".wma")
_SHA = re.compile(r"^[0-9A-Za-z]{1,128}$")
_MID = re.compile(r"[0-9a-f]{16}")
_BLOCK = 500   # shas per IN query

SCHEMA = """
CREATE TABLE IF NOT EXISTS posten(sha TEXT PRIMARY KEY, pfad TEXT NOT NULL DEFAULT '', prioritaet INTEGER NOT NULL, zustand TEXT NOT NULL,
  versuche INTEGER NOT NULL DEFAULT 0, grund TEXT, stufe TEXT NOT NULL DEFAULT '', geaendert TEXT NOT NULL, pid INTEGER);
CREATE INDEX IF NOT EXISTS posten_naechste ON posten(zustand, prioritaet);
"""


class BibliothekFehler(Exception):
    """The media library cannot be read (absent, locked, not a library file)."""


class RegelFehler(Exception):
    """The root rules cannot be resolved (checkout absent, quellen.toml invalid)."""


@dataclass(frozen=True)
class Posten:
    sha: str
    pfad: str
    prioritaet: int
    zustand: str
    versuche: int
    grund: str | None
    stufe: str
    geaendert: str
    pid: int | None


def umbuchen_cli(argv: list[str]) -> int:
    """`python -m vorbereitung umbuchen-ohne-takt [--auftrag FILE] [--probe]`: books the old no-beat errors of the queue as `ohne_takt` (one JSON line
    `{gefunden, umgebucht}`). `--probe` counts only. Exit 0 done, 2 usage or the queue file does not exist (nothing is created)."""
    from . import paths as pfade
    p = _Parser(prog="python3 -m vorbereitung umbuchen-ohne-takt", description="Re-book old 'no beat' analysis errors as state ohne_takt (idempotent).")
    p.add_argument("--auftrag", help="the queue file (default: the one of this instance's state folder)")
    p.add_argument("--probe", action="store_true", help="only count what would be re-booked")
    a = p.parse_args(argv)
    datei = Path(a.auftrag) if a.auftrag else pfade.dateien()["auftrag"]
    if not datei.is_file():
        print(f"vorbereitung umbuchen-ohne-takt: no queue file at {datei}", file=sys.stderr)
        return 2
    print(json.dumps(Auftrag(datei).ohne_takt_umbuchen(nur_zaehlen=a.probe)))
    return 0


@dataclass(frozen=True)
class Wurzel:
    """What `mediathek wurzeln --json` says about one root: `ohne` are absolute folder paths, `ohne_ordner` folder names on any depth below the root,
    `ohne_endung` lower case endings with the dot."""
    pfad: str
    ohne: tuple[str, ...] = ()
    ohne_ordner: frozenset = frozenset()
    ohne_endung: frozenset = frozenset()


class Urteil(NamedTuple):
    zustand: str       # offen, ausgeschlossen or ohne_datei
    pfad: str
    grund: str | None  # ohne, format, laenge | nicht_erreichbar, kein_fundort | None


def jetzt() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def oeffne_lesend(pfad) -> sqlite3.Connection:
    """Read-only: a write attempt fails. Raises sqlite3.OperationalError when the file is absent."""
    return sqlite3.connect(f"{Path(pfad).resolve().as_uri()}?mode=ro", uri=True, timeout=30)


KATALOG_ERBAUER = "djk-bibliothek"   # bibliothek/catalog_build.py ERBAUER


def katalog_datei(db, env=None) -> Path:
    """The catalogue the page reads (ui/paths.ts katalogPfad): CYPHERDJ_KATALOG, else a test instance's own, else beside the library file."""
    e = os.environ if env is None else env
    if e.get("CYPHERDJ_KATALOG"):
        return Path(e["CYPHERDJ_KATALOG"])
    if e.get("CYPHERDJ_INSTANZ"):
        return Path(f"/dev/shm/cypherdj-{e['CYPHERDJ_INSTANZ']}/bibliothek/katalog.sqlite")
    return Path(os.path.realpath(Path(db).parent)) / "katalog.sqlite"


def bibliothek_aus_katalog(katalog, ziel, host: str) -> bool:
    """Writes the two media library tables that the selectors and the check read (`objekt`, `fundort`) into the new file `ziel`, from the tracks
    of a catalogue djk-bibliothek built. A file that leads out of the scanned folders through a link gets no place: the catalogue is data, not a
    licence to read any file (ui/vorbereit_source.ts). False when there is no such catalogue."""
    if not Path(katalog).is_file():
        return False
    try:
        con = oeffne_lesend(katalog)
        try:
            stand = dict(con.execute("SELECT schluessel, wert FROM stand"))
            if stand.get("erbauer") != KATALOG_ERBAUER:
                return False
            zeilen = con.execute("SELECT sha, pfad, dauer_s FROM katalog WHERE typ = 'track' AND pfad IS NOT NULL").fetchall()
        finally:
            con.close()
        wurzeln = [w["pfad"] for w in json.loads(stand["wurzeln"])]
    except (sqlite3.Error, ValueError, KeyError, TypeError):
        return False
    echte = [Path(os.path.realpath(w)) for w in wurzeln]
    aus = sqlite3.connect(ziel)
    try:
        aus.executescript("CREATE TABLE objekt(inhalt_sha256 TEXT PRIMARY KEY, dauer_s REAL);"
                          "CREATE TABLE fundort(host TEXT, pfad TEXT, inhalt_sha256 TEXT, wurzel TEXT, erreichbar INTEGER);")
        for sha, pfad, dauer in zeilen:
            aus.execute("INSERT OR IGNORE INTO objekt VALUES (?, ?)", (sha, dauer))
            da = os.path.isfile(pfad)
            if da and not any(Path(os.path.realpath(pfad)).is_relative_to(w) for w in echte):
                continue
            wurzel = max((w for w in wurzeln if pfad.startswith(w.rstrip("/") + "/")), key=len, default=None)
            aus.execute("INSERT INTO fundort VALUES (?, ?, ?, ?, ?)", (host, pfad, sha, wurzel, int(da)))
        aus.commit()
    finally:
        aus.close()
    return True


def regeln_aus_json(text: str) -> list[Wurzel]:
    try:
        d = json.loads(text)
        return [Wurzel(w["pfad"], tuple(w.get("ohne", ())), frozenset(w.get("ohne_ordner", ())), frozenset(e.lower() for e in w.get("ohne_endung", ())))
                for w in d["wurzeln"]]
    except (ValueError, KeyError, TypeError) as e:
        raise RegelFehler(f"the root list is not readable: {e}") from e


def mediathek_projekt(env=None) -> Path:
    e = os.environ if env is None else env
    return Path(e.get("CYPHERDJ_MEDIATHEK_PROJEKT") or Path.home() / "projects" / "cypher-mediathek")


def lade_regeln(quellen=None, projekt=None, frist: float = 60.0) -> list[Wurzel]:
    """The root rules, through the media library's own command line. `quellen`: a quellen.toml, default the one the library tools find themselves."""
    projekt = Path(projekt) if projekt else mediathek_projekt()
    if not projekt.is_dir():
        raise RegelFehler("the media library tools are not installed here")
    py = projekt / ".venv" / "bin" / "python"
    befehl = [str(py) if py.exists() else sys.executable, "-m", "mediathek", "wurzeln", "--json"] + (["--quellen", str(quellen)] if quellen else [])
    try:
        r = subprocess.run(befehl, cwd=projekt, capture_output=True, text=True, timeout=frist, check=False)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise RegelFehler(f"the root list cannot be read: {e}") from e
    if r.returncode != 0:
        raise RegelFehler("the root list cannot be read: " + (r.stderr.strip().splitlines() or [f"exit {r.returncode}"])[-1][:160])
    return regeln_aus_json(r.stdout)


class _Fundort(NamedTuple):
    pfad: str
    wurzel: str | None
    erreichbar: bool


class Filter:
    """The insert-time check. `urteile(shas)` reads the media library (read-only) for this host's files and applies the root rules."""

    def __init__(self, db, regeln: Iterable[Wurzel], host: str | None = None):
        self.db = Path(db)
        self.regeln = list(regeln)
        self.host = host or socket.gethostname()

    def _wurzel(self, f: _Fundort) -> Wurzel | None:
        for w in self.regeln:
            if w.pfad == f.wurzel:
                return w
        unter = [w for w in self.regeln if (f.pfad + "/").startswith(w.pfad.rstrip("/") + "/")]
        return max(unter, key=lambda w: len(w.pfad)) if unter else None

    def _ausschluss(self, f: _Fundort) -> str | None:
        endung = Path(f.pfad).suffix.lower()
        w = self._wurzel(f)
        if w is not None:
            if any((f.pfad + "/").startswith(o.rstrip("/") + "/") for o in w.ohne):
                return "ohne"
            rel = Path(f.pfad).relative_to(w.pfad).parts[:-1] if (f.pfad + "/").startswith(w.pfad.rstrip("/") + "/") else ()
            if any(t in w.ohne_ordner for t in rel) or endung in {e.lower() for e in w.ohne_endung}:
                return "ohne"
        return None if endung in ENDUNGEN else "format"

    def beurteile(self, fundorte: list[_Fundort], dauer_s: float | None) -> Urteil:
        if not fundorte:
            return Urteil("ohne_datei", "", "kein_fundort")
        erlaubt = [f for f in fundorte if self._ausschluss(f) is None]
        if not erlaubt:
            return Urteil("ausgeschlossen", fundorte[0].pfad, "ohne" if any(self._ausschluss(f) == "ohne" for f in fundorte) else "format")
        if dauer_s is not None and not MIN_S <= dauer_s <= MAX_S:
            return Urteil("ausgeschlossen", erlaubt[0].pfad, "laenge")
        da = [f for f in erlaubt if f.erreichbar]
        return Urteil("offen", da[0].pfad, None) if da else Urteil("ohne_datei", erlaubt[0].pfad, "nicht_erreichbar")

    def urteile(self, shas: list[str]) -> dict[str, Urteil]:
        orte: dict[str, list[_Fundort]] = {s: [] for s in shas}
        dauer: dict[str, float | None] = {}
        try:
            con = oeffne_lesend(self.db)
        except sqlite3.Error as e:
            raise BibliothekFehler(f"the media library cannot be opened: {e}") from e
        try:
            for i in range(0, len(shas), _BLOCK):
                block = shas[i:i + _BLOCK]
                ph = ",".join("?" * len(block))
                for sha, pfad, wurzel, da, d in con.execute(
                        "SELECT f.inhalt_sha256, f.pfad, f.wurzel, f.erreichbar, o.dauer_s FROM fundort f "
                        f"LEFT JOIN objekt o ON o.inhalt_sha256 = f.inhalt_sha256 WHERE f.host = ? AND f.inhalt_sha256 IN ({ph}) ORDER BY f.pfad",
                        (self.host, *block)):
                    orte[sha].append(_Fundort(pfad, wurzel, da == 1))
                    dauer[sha] = d
        except sqlite3.Error as e:
            raise BibliothekFehler(f"the media library cannot be read: {e}") from e
        finally:
            con.close()
        return {s: self.beurteile(orte[s], dauer.get(s)) for s in shas}


def _prio(p) -> int:
    if isinstance(p, str):
        if p not in PRIORITAETEN:
            raise ValueError(f"unknown priority {p!r}")
        return PRIORITAETEN[p]
    if p not in PRIORITAETEN.values():
        raise ValueError(f"unknown priority {p!r}")
    return int(p)


class Auftrag:
    """The queue file. Every call opens its own connection (WAL, busy timeout), so processes may share the file."""

    def __init__(self, pfad):
        self.pfad = Path(pfad)
        self.pfad.parent.mkdir(parents=True, exist_ok=True)
        con = self._con()
        try:
            con.execute("PRAGMA journal_mode=WAL")
            con.executescript(SCHEMA)
        finally:
            con.close()

    def _con(self) -> sqlite3.Connection:
        con = sqlite3.connect(self.pfad, timeout=60, isolation_level=None)
        con.execute("PRAGMA busy_timeout=60000")
        return con

    @staticmethod
    def _posten(z) -> Posten:
        return Posten(*z)

    _SPALTEN = "sha, pfad, prioritaet, zustand, versuche, grund, stufe, geaendert, pid"

    def zeile(self, sha: str) -> Posten | None:
        con = self._con()
        try:
            z = con.execute(f"SELECT {self._SPALTEN} FROM posten WHERE sha = ?", (sha,)).fetchone()
        finally:
            con.close()
        return self._posten(z) if z else None

    def fuege_hinzu(self, shas: Iterable[str], prioritaet, pruefung: Filter | None = None, neu: bool = False) -> dict:
        """Adds tracks. A track already there keeps the better priority; rows `offen`, `ausgeschlossen` and `ohne_datei` are judged again when a check is
        given (a drive came back, a rule changed), rows `laeuft`, `fertig`, `fehler` and `ohne_takt` keep their state. Answers the count of the asked
        tracks (`angefragt`), of new rows (`neu`), per state and, for excluded and unreachable ones, per reason (`gruende`).
        With `neu=True` a row in `fehler` or `ohne_takt` is requeued:
        its attempts and reason are cleared and, when a check is given, it is judged again like an open one; the count of those is `erneut`."""
        p = _prio(prioritaet)
        liste = list(dict.fromkeys(shas))
        for s in liste:
            if not _SHA.match(s):
                raise ValueError(f"not a content sha: {s!r}")
        urteile = pruefung.urteile(liste) if pruefung is not None and liste else {}
        angelegt = erneut = 0
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                for s in liste:
                    u = urteile.get(s)
                    alt = con.execute("SELECT prioritaet, zustand FROM posten WHERE sha = ?", (s,)).fetchone()
                    if alt is None:
                        z = u or Urteil("offen", "", None)
                        con.execute("INSERT INTO posten(sha, pfad, prioritaet, zustand, grund, geaendert) VALUES(?,?,?,?,?,?)",
                                    (s, z.pfad, p, z.zustand, z.grund, jetzt()))
                        angelegt += 1
                    elif neu and alt[1] in ("fehler", "ohne_takt"):
                        z = u or Urteil("offen", None, None)
                        con.execute("UPDATE posten SET prioritaet = ?, pfad = COALESCE(?, pfad), zustand = ?, grund = ?, versuche = 0, pid = NULL, "
                                    "geaendert = ? WHERE sha = ?", (min(p, alt[0]), z.pfad, z.zustand, z.grund, jetzt(), s))
                        erneut += 1
                    elif u is not None and alt[1] in ("offen", "ausgeschlossen", "ohne_datei"):
                        con.execute("UPDATE posten SET prioritaet = ?, pfad = ?, zustand = ?, grund = ?, geaendert = ? WHERE sha = ?",
                                    (min(p, alt[0]), u.pfad, u.zustand, u.grund, jetzt(), s))
                    elif p < alt[0]:
                        con.execute("UPDATE posten SET prioritaet = ?, geaendert = ? WHERE sha = ?", (p, jetzt(), s))
                antwort: dict = {"angefragt": len(liste), "neu": angelegt, **({"erneut": erneut} if erneut else {})}
                gruende: dict[str, int] = {}
                for i in range(0, len(liste), _BLOCK):
                    block = liste[i:i + _BLOCK]
                    for zustand, grund in con.execute(f"SELECT zustand, grund FROM posten WHERE sha IN ({','.join('?' * len(block))})", block):
                        antwort[zustand] = antwort.get(zustand, 0) + 1
                        if zustand in ("ausgeschlossen", "ohne_datei") and grund:
                            gruende[grund] = gruende.get(grund, 0) + 1
                if gruende:
                    antwort["gruende"] = gruende
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return antwort

    def naechste(self, n: int, pid: int | None = None) -> list[Posten]:
        """The next `n` open rows by priority, then insert order, marked `laeuft` with the runner's pid. Two runners never get the same row."""
        pid = os.getpid() if pid is None else pid
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                zeilen = con.execute("SELECT sha FROM posten WHERE zustand = 'offen' ORDER BY prioritaet, rowid LIMIT ?", (n,)).fetchall()
                t = jetzt()
                for (s,) in zeilen:
                    con.execute("UPDATE posten SET zustand = 'laeuft', pid = ?, geaendert = ? WHERE sha = ?", (pid, t, s))
                aus = [self._posten(con.execute(f"SELECT {self._SPALTEN} FROM posten WHERE sha = ?", (s,)).fetchone()) for (s,) in zeilen]
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return aus

    def zuruecksetzen_verwaiste(self, pid_lebt: Callable[[int], bool]) -> int:
        """Rows `laeuft` whose runner is gone go back to `offen`. Answers how many."""
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                tot = [s for s, pid in con.execute("SELECT sha, pid FROM posten WHERE zustand = 'laeuft'").fetchall() if pid is None or not pid_lebt(pid)]
                for s in tot:
                    con.execute("UPDATE posten SET zustand = 'offen', pid = NULL, geaendert = ? WHERE sha = ?", (jetzt(), s))
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return len(tot)

    def zurueck(self, sha: str) -> None:
        """Gives a row back unchanged in substance: `offen` again, no failure mark and no attempt counted (a stop, a pause, a window that ended)."""
        con = self._con()
        try:
            con.execute("UPDATE posten SET zustand = 'offen', pid = NULL, geaendert = ? WHERE sha = ? AND zustand = 'laeuft'", (jetzt(), sha))
        finally:
            con.close()

    def zuruecksetzen_fehler(self, shas: Iterable[str]) -> int:
        """Rows `fehler` among `shas` go back to `offen` with fresh attempts and no reason (the failure was the runner's, not the track's: the series
        brake). They go behind every other row, in the order given: the worst priority and a rowid past the last one, so the next run works past them
        instead of stopping on the same head of the queue again. Rows in any other state stay. Answers how many moved."""
        shas = list(shas)
        if not shas:
            return 0
        con = self._con()
        try:
            n = 0
            con.execute("BEGIN IMMEDIATE")
            try:
                letzte = con.execute("SELECT COALESCE(MAX(rowid), 0) FROM posten").fetchone()[0]
                for s in shas:
                    c = con.execute("UPDATE posten SET zustand = 'offen', versuche = 0, grund = NULL, stufe = '', pid = NULL, prioritaet = ?, rowid = ?, "
                                    "geaendert = ? WHERE sha = ? AND zustand = 'fehler'", (max(PRIORITAETEN.values()), letzte + 1, jetzt(), s)).rowcount
                    if c:
                        letzte += 1
                    n += c
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return n

    def wieder_oeffnen(self, shas: Iterable[str]) -> int:
        """Rows `fertig` among `shas` go back to `offen` (priority and path stay, no attempt is counted): a stage the run may take now is missing
        (`vorbereitung nachholen`). Rows in any other state stay. Answers how many moved."""
        shas = list(shas)
        con = self._con()
        try:
            n = 0
            con.execute("BEGIN IMMEDIATE")
            try:
                for i in range(0, len(shas), _BLOCK):
                    block = shas[i:i + _BLOCK]
                    n += con.execute(f"UPDATE posten SET zustand = 'offen', grund = NULL, pid = NULL, geaendert = ? WHERE zustand = 'fertig' "
                                     f"AND sha IN ({','.join('?' * len(block))})", [jetzt(), *block]).rowcount
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return n

    def nimm(self, sha: str, pid: int | None = None, prioritaet=None) -> Posten | None:
        """Takes one named row for a runner (`laeuft`, the pid marks it), optionally with a better priority. Rows `offen`, `fehler`, `fertig` and
        `ohne_datei` can be taken (a second look at a failed or finished track is allowed); a row that runs, is excluded or does not exist answers None."""
        pid = os.getpid() if pid is None else pid
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                z = con.execute("SELECT prioritaet, zustand FROM posten WHERE sha = ?", (sha,)).fetchone()
                if z is None or z[1] in ("laeuft", "ausgeschlossen"):
                    con.execute("COMMIT")
                    return None
                p = z[0] if prioritaet is None else min(z[0], _prio(prioritaet))
                con.execute("UPDATE posten SET zustand = 'laeuft', pid = ?, prioritaet = ?, grund = NULL, geaendert = ? WHERE sha = ?", (pid, p, jetzt(), sha))
                aus = self._posten(con.execute(f"SELECT {self._SPALTEN} FROM posten WHERE sha = ?", (sha,)).fetchone())
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return aus

    def wiederbeleben(self, datei_da: Callable[[str], bool]) -> int:
        """Rows `ohne_datei` whose recorded file exists again (a drive was plugged back in) go back to `offen`. Rows without a recorded path stay.
        Answers how many came back."""
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                da = [s for s, pfad in con.execute("SELECT sha, pfad FROM posten WHERE zustand = 'ohne_datei'").fetchall() if pfad and datei_da(pfad)]
                for s in da:
                    con.execute("UPDATE posten SET zustand = 'offen', grund = NULL, pid = NULL, geaendert = ? WHERE sha = ?", (jetzt(), s))
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return len(da)

    def _setze(self, sha: str, zustand: str, grund: str | None = None, stufe: str | None = None, versuch: bool = False) -> None:
        con = self._con()
        try:
            con.execute("UPDATE posten SET zustand = ?, grund = ?, stufe = COALESCE(?, stufe), versuche = versuche + ?, pid = NULL, geaendert = ? "
                        "WHERE sha = ?",
                        (zustand, grund[:160] if grund else None, stufe, 1 if versuch else 0, jetzt(), sha))
        finally:
            con.close()

    def fertig(self, sha: str) -> None:
        self._setze(sha, "fertig")

    def fehler(self, sha: str, grund: str, stufe: str | None = None) -> None:
        self._setze(sha, "fehler", grund, stufe, versuch=True)

    def ohne_datei(self, sha: str, grund: str = "nicht_erreichbar") -> None:
        self._setze(sha, "ohne_datei", grund)

    def ohne_takt(self, sha: str, grund: str, stufe: str | None = None) -> None:
        """The analysis found no beat in this track: not an error. The attempt counts, the reason stays."""
        self._setze(sha, "ohne_takt", grund, stufe, versuch=True)

    def ohne_takt_umbuchen(self, nur_zaehlen: bool = False) -> dict:
        """Re-books the rows that failed in the analysis with a no-beat reason (`OHNE_TAKT_GRUENDE`) from `fehler` to `ohne_takt`; reason, stage
        and attempts stay. Idempotent: a second call finds nothing. `nur_zaehlen` writes nothing. Answers `{"gefunden", "umgebucht"}`."""
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                treffer = [sha for sha, grund in con.execute("SELECT sha, grund FROM posten WHERE zustand = 'fehler' AND stufe = 'analyse'")
                           if any(g in (grund or "") for g in OHNE_TAKT_GRUENDE)]
                n = 0
                if not nur_zaehlen:
                    for sha in treffer:
                        n += con.execute("UPDATE posten SET zustand = 'ohne_takt', pid = NULL, geaendert = ? WHERE sha = ? AND zustand = 'fehler'",
                                         (jetzt(), sha)).rowcount
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()
        return {"gefunden": len(treffer), "umgebucht": n}

    def zaehle(self) -> dict[str, int]:
        con = self._con()
        try:
            z = dict(con.execute("SELECT zustand, COUNT(*) FROM posten GROUP BY zustand").fetchall())
        finally:
            con.close()
        return {s: z.get(s, 0) for s in ZUSTAENDE}


def _aufloesen(con: sqlite3.Connection, mids: Iterable[str]) -> dict[str, str | None]:
    """16 character prefixes of content shas to the full sha; None when no object or more than one has the prefix."""
    aus: dict[str, str | None] = {}
    for m in mids:
        if not _MID.fullmatch(m):
            aus[m] = None
            continue
        # hex digits sort below "g", so this range is exactly "starts with m" and uses the primary key
        treffer = [r[0] for r in con.execute("SELECT inhalt_sha256 FROM objekt WHERE inhalt_sha256 >= ? AND inhalt_sha256 < ? LIMIT 2", (m, m + "g"))]
        aus[m] = treffer[0] if len(treffer) == 1 else None
    return aus


def _lies_mids(db, mids: list[str]) -> list[str]:
    con = oeffne_lesend(db)
    try:
        aufgeloest = _aufloesen(con, mids)
    finally:
        con.close()
    for m in mids:
        if aufgeloest[m] is None:
            raise KeyError(m)
    return [aufgeloest[m] for m in mids]  # type: ignore[misc]


# --- choosing the tracks of a folder, a set or the whole stock (read-only on the media library) ------------------------------------------------

def _lesend(db) -> sqlite3.Connection:
    try:
        return oeffne_lesend(db)
    except sqlite3.Error as e:
        raise BibliothekFehler(f"the media library cannot be opened: {e}") from e


def _fundorte(db, host: str, wurzeln: list[str]) -> dict[str, list[tuple[str, str]]]:
    """root path -> [(sha, path)] of this host's reachable files, ordered by path."""
    aus: dict[str, list[tuple[str, str]]] = {w: [] for w in wurzeln}
    if not wurzeln:
        return aus
    con = _lesend(db)
    try:
        ph = ",".join("?" * len(wurzeln))
        for sha, pfad, wurzel in con.execute(
                f"SELECT inhalt_sha256, pfad, wurzel FROM fundort WHERE host = ? AND erreichbar = 1 AND inhalt_sha256 IS NOT NULL AND wurzel IN ({ph}) "
                "ORDER BY pfad", (host, *wurzeln)):
            aus[wurzel].append((sha, pfad))
    except sqlite3.Error as e:
        raise BibliothekFehler(f"the media library cannot be read: {e}") from e
    finally:
        con.close()
    return aus


def waehle_ordner(db, wurzel_pfad: str, host: str | None = None) -> list[str]:
    """The reachable tracks that the scan filed under this root on this host, ordered by path. Tracks of a root nested in it stay with that root."""
    return list(dict.fromkeys(s for s, _ in _fundorte(db, host or socket.gethostname(), [wurzel_pfad])[wurzel_pfad]))


def _ordner_teile(wurzel_pfad: str, pfad: str) -> tuple[str, ...]:
    try:
        return PurePosixPath(pfad).relative_to(wurzel_pfad).parts[:-1]
    except ValueError:
        return ()


def waehle_bestand(db, wurzeln: list[tuple[str, str]], host: str | None = None, reihenfolge: Iterable[str] = ()) -> list[str]:
    """Every reachable track of the given track roots `(name, path)`, one entry per sha, in the order the night should take them. Order: the names of
    `reihenfolge` first, in their order (a name matches a root name or any folder name below the root); then the roots in the given order; inside a
    root the folder with the most tracks first, files that lie directly in the root last; inside a folder by path."""
    genannt = list(reihenfolge)
    orte = _fundorte(db, host or socket.gethostname(), [p for _, p in wurzeln])
    gruppe: dict[tuple[int, str | None], int] = {}
    eintraege = []
    for wi, (name, wp) in enumerate(wurzeln):
        for sha, pfad in orte[wp]:
            teile = _ordner_teile(wp, pfad)
            g = (wi, teile[0] if teile else None)
            gruppe[g] = gruppe.get(g, 0) + 1
            rang = next((i for i, n in enumerate(genannt) if n == name or n in teile), len(genannt))
            eintraege.append((rang, g, pfad, sha))
    eintraege.sort(key=lambda e: (e[0], e[1][0], e[1][1] is None, -gruppe[e[1]], e[1][1] or "", e[2]))
    return list(dict.fromkeys(e[3] for e in eintraege))


def waehle_set(db, sets_ordner, name: str) -> tuple[list[str], int]:
    """The tracks of a set, found by folder name (slug) or by its name, in the set's order. Answers (shas, count of posten the library does not know)."""
    ordner = Path(sets_ordner)
    gefunden = None
    for d in sorted(ordner.iterdir()) if ordner.is_dir() else []:
        datei = d / "set.json"
        try:
            inhalt = json.loads(datei.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(inhalt, dict) and (d.name == name or str(inhalt.get("name", "")).casefold() == name.casefold()):
            gefunden = inhalt
            break
    if gefunden is None:
        raise KeyError(name)
    mids = list(dict.fromkeys(p["material_id"] for p in gefunden.get("posten", []) if isinstance(p, dict) and p.get("art") == "track"
                              and isinstance(p.get("material_id"), str) and _MID.fullmatch(p["material_id"])))
    con = _lesend(db)
    try:
        aufgeloest = _aufloesen(con, mids)
    except sqlite3.Error as e:
        raise BibliothekFehler(f"the media library cannot be read: {e}") from e
    finally:
        con.close()
    return list(dict.fromkeys(s for s in aufgeloest.values() if s)), sum(1 for s in aufgeloest.values() if s is None)


def lade_reihenfolge(ordner=None) -> list[str]:
    """The configured order of names for `--bestand`: `reihenfolge.json` in the state folder, a list or {"reihenfolge": [...]}; absent means none."""
    from . import paths as pfade
    datei = Path(ordner) / "reihenfolge.json" if ordner else pfade.zustand_ordner() / "reihenfolge.json"
    try:
        d = json.loads(datei.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as e:
        raise ValueError(f"{datei}: {e}") from e
    d = d.get("reihenfolge") if isinstance(d, dict) else d
    if not isinstance(d, list) or not all(isinstance(n, str) for n in d):
        raise ValueError(f"{datei}: expected a list of names")
    return d


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        print(f"vorbereitung auftrag: {message}", file=sys.stderr)
        raise SystemExit(2)


def _parser() -> argparse.ArgumentParser:
    p = _Parser(prog="python3 -m vorbereitung auftrag", description="Put tracks into the preparation queue.")
    p.add_argument("--prioritaet", required=True, choices=sorted(PRIORITAETEN, key=PRIORITAETEN.get))
    q = p.add_mutually_exclusive_group(required=True)
    q.add_argument("--sha-datei", help="a file with one content sha per line")
    q.add_argument("--sha", nargs="+")
    q.add_argument("--mid", nargs="+", help="16 character prefixes of content shas, resolved through the media library")
    q.add_argument("--ordner", metavar="NAME", help="the reachable tracks of the track root NAME of quellen.toml")
    q.add_argument("--set", metavar="NAME", help="the tracks of a set (folder name or name)")
    q.add_argument("--bestand", action="store_true", help="every reachable track of the track roots of this host, in the configured order")
    p.add_argument("--db", help="the media library file (default: the storage table)")
    p.add_argument("--quellen", help="quellen.toml (default: the one the media library tools find)")
    p.add_argument("--host", help="the host whose files count (default: this host)")
    p.add_argument("--reihenfolge", help="with --bestand: names (roots or folders) to take first, comma separated; default: reihenfolge.json "
                   "of the state folder")
    p.add_argument("--ohne-pruefung", action="store_true", help="skip the exclusion check (tests and tools that already checked)")
    p.add_argument("--neu", action="store_true", help="also put tracks whose preparation failed back into the queue (attempts start again)")
    return p


def _waehle(a, db: str) -> tuple[list[str], dict]:
    """The shas the selector of the call names, and extra facts for the answer. Raises KeyError (unknown name), OSError, ValueError, BibliothekFehler."""
    if a.sha_datei:
        return [z.strip() for z in Path(a.sha_datei).read_text(encoding="utf-8").splitlines() if z.strip()], {}
    if a.sha:
        return a.sha, {}
    if a.mid:
        return _lies_mids(db, a.mid), {}
    host = a.host or socket.gethostname()
    if a.set:
        import ablage
        shas, unbekannt = waehle_set(db, ablage.ordner("sammlungen"), a.set)
        return shas, ({"unbekannt": unbekannt} if unbekannt else {})
    from quellen.file import lies, pfad_fuer
    import ablage
    wurzeln = lies(a.quellen or ablage.fest("quellen")).wurzeln
    if a.ordner:
        w = next((w for w in wurzeln if w.name == a.ordner and w.art == "track" and pfad_fuer(w, host)), None)
        if w is None:
            raise KeyError(a.ordner)
        return waehle_ordner(db, pfad_fuer(w, host), host), {}
    namen = [n.strip() for n in a.reihenfolge.split(",") if n.strip()] if a.reihenfolge is not None else lade_reihenfolge()
    return waehle_bestand(db, [(w.name, pfad_fuer(w, host)) for w in wurzeln if w.art == "track" and pfad_fuer(w, host)], host, namen), {}


def cli(argv: list[str]) -> int:
    """Exit: 0 done (one JSON line on stdout), 2 usage, 3 media library, quellen file or root rules unusable (nothing queued),
    4 unknown track, folder or set."""
    a = _parser().parse_args(argv)
    db = a.db or str(__import__("ablage").fest("mediathek"))
    with tempfile.TemporaryDirectory(prefix="vorbereitung-katalog-") as tmp:
        regeln = None
        if not Path(db).exists():
            ersatz = Path(tmp) / "bibliothek.sqlite"
            if bibliothek_aus_katalog(katalog_datei(db), ersatz, a.host or socket.gethostname()):
                db, regeln = str(ersatz), []
        return _ausfuehren(a, db, regeln)


def _ausfuehren(a, db: str, regeln: list[Wurzel] | None) -> int:
    """`cli` with the library file chosen; `regeln` None: the root rules of the media library are asked."""
    from quellen.file import QuellenFehler
    from . import paths as pfade
    try:
        shas, mehr = _waehle(a, db)
    except (OSError, ValueError) as e:
        print(f"vorbereitung auftrag: {e}", file=sys.stderr)
        return 2
    except KeyError as e:
        was = "set" if a.set else "folder" if a.ordner else "track"
        print(f"vorbereitung auftrag: unknown {was} {e.args[0]!r}" + (" (a name that is not a track root of this host)" if a.ordner else ""), file=sys.stderr)
        return 4
    except (BibliothekFehler, sqlite3.Error) as e:
        print(f"vorbereitung auftrag: unknown track or media library not readable: {e}", file=sys.stderr)
        return 3
    except QuellenFehler as e:   # quellen.toml unreadable or invalid
        print(f"vorbereitung auftrag: {e}", file=sys.stderr)
        return 3
    pruefung = None
    if not a.ohne_pruefung:
        try:
            oeffne_lesend(db).close()
            pruefung = Filter(db, lade_regeln(a.quellen) if regeln is None else regeln, host=a.host)
        except (sqlite3.Error, RegelFehler) as e:
            print(f"vorbereitung auftrag: the media library or its root rules cannot be read, nothing queued: {e}", file=sys.stderr)
            return 3
    try:
        antwort = Auftrag(pfade.dateien()["auftrag"]).fuege_hinzu(shas, a.prioritaet, pruefung, neu=a.neu)
    except BibliothekFehler as e:
        print(f"vorbereitung auftrag: media library: {e}", file=sys.stderr)
        return 3
    except ValueError as e:
        print(f"vorbereitung auftrag: {e}", file=sys.stderr)
        return 2
    print(json.dumps({**antwort, **mehr}))
    return 0
