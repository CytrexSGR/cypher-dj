"""The runner of the preparation run: takes tracks from the queue and runs each one's missing stages, one capped child process per stage.

Command line: `python3 -m vorbereitung lauf [--jobs N] [--bis HH:MM] [--nacht] [--max N] [--stufen a,b] [--serie N] [--einmal SHA]`.

One runner at a time (an exclusive `flock` on `lauf.lock`, released by the kernel when the process dies). A started runner then stops stray children of
a dead predecessor, puts the rows of the dead runner back to `offen`, brings back rows whose file is there again, sets up the slice, and works:
`jobs` workers each take the next row by priority, look at the stores (`Stufe.fertig`, never a journal) and run what is missing in list order. A stage
gets two attempts; the second failure ends the row as `fehler` with a short reason and the next track runs. A failed stage skips the stages that need it
and not the others. A track without a detectable beat (the analysis child says `ohne_takt:` on its last line, `single.py`) is no failure: one attempt,
no series count, the row ends as `ohne_takt` (counted apart from `fehler` in `stand.json`, the journal and the morning line), unless another stage of the
same track failed for real. Every 2 s, and before every child start, the silence gate (`quiet.py`) is asked: when it turns, every child is ended (within
5 s) and its row goes back to `offen`; nothing is half written because the producers write by temp name and rename. SIGTERM, the pause file and the end
of the window (`--bis`) stop the run the same way and exit 0. `stand.json` (atomic) tells the page what runs; `lauf.jsonl` is the report's journal.
After every finished stage the runner also updates the track's row of the readiness index (`pflege.Index`, table `bereit` in the queue file); that index is
a cache, so a write that fails is noted once in the journal (`index_fehler`) and never stops the run.

Two safeguards (`sicherung.py`, the night of 2026-12-09): the runner takes a fingerprint of its own code when it starts and asks again before every child and
before booking a failure. When the code on disk changed, no new track starts, a child that runs is let finish, a track whose stage fails or has no
result is given back to `offen` without an attempt (the stage versions in memory are not the ones the children write any more), the journal says
`code_geaendert` and the run ends with `RC_CODE`; `cli` then starts the same command again in the same process (`os.execve`, same window, once per
fingerprint; a stop asked for from outside, SIGTERM, the pause file or the end of the window, wins over that: no restart). The fingerprint a run
compares with is `sicherung.START`, taken when the package was imported, before any stage module. The morning line (`letzte_nacht`) of a restarted run
adds up the pieces: the counters travel in `CYPHERDJ_LAUF_VORHER`. And when `--serie N` (default 20) tracks in a row fail in the same stage for the same
reason and the reason is no finding about the file (`sicherung.ist_dateibefund`), the run stops with `RC_SERIE`: those N rows go back to `offen` with
fresh attempts, behind all other rows (`Auftrag.zuruecksetzen_fehler`), the readiness index and the journal reading forget their broken mark, the journal
says `serienfehler` with every sha, `stand.json` carries `halt`. For 12 hours after that first halt every further run stops again at the first track that
fails that way, books nothing and keeps the halt line; after that a series under the same fingerprint is booked as failed and the run goes on
(`serie_wiederholt`), unless the reason lies in the runner (`kein_ergebnis`, a missing tool): that stops every time. A stage that gets through ends
the memory of its series and the halt line of an earlier run; a run that does no track keeps that line as long
as one of its tracks still waits.

`--einmal SHA` runs one queued track at priority `jetzt` and answers one JSON line; it does not ask the silence gate (somebody asked for exactly this
track: the page's PREPARE does not ask either), but it does honour the pause file. While a runner holds the lock it only raises the track's priority.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from . import job as _auftrag
from . import kind, paths as pfade, pflege, sicherung, stages as stufen
from . import quiet as _ruhe_modul
from .job import Auftrag, Posten

RC_LAEUFT = 3        # another runner holds the lock ("vorbereitung_laeuft")
RC_SCHEIBE = 5       # the slice could not be set up as the plan relies on it
RC_CODE = 6          # the code on disk changed while the run worked ("code_geaendert"); `cli` starts the runner again
OHNE_TAKT = "ohne_takt:"   # the reason line of a child whose track has no detectable beat (werkstatt/single.py)
RC_SERIE = 7         # N tracks in a row failed alike ("serienfehler"): the rows are open again, a person looks at the cause
VERSUCHE = 2         # attempts per stage
VORHER = "CYPHERDJ_LAUF_VORHER"      # the counters of the pieces of a night before a restart (JSON, `Lauf.bisherige`)
GRUND_MAX = 160
_exec = os.execve    # seam: tests replace it, the real call replaces the process image
_UHRZEIT = re.compile(r"([01]\d|2[0-3]):([0-5]\d)")


# --- small pure helpers -------------------------------------------------------------------------------------------------------------------

def waehle_stufen(namen: str) -> tuple[stufen.Stufe, ...]:
    """The stages named on the command line (comma separated), in list order. Empty: the stages the night may take. `render` is never run here
    (it is the page's own PREPARE); an unknown name raises ValueError."""
    if not namen.strip():
        return stufen.nacht_stufen()
    gewollt = [n.strip() for n in namen.split(",") if n.strip()]
    for n in gewollt:
        if n == "render":
            raise ValueError("stage render runs on demand only (page PREPARE, proj_stems), never from the runner")
        try:
            stufen.stufe(n)
        except KeyError as e:
            raise ValueError(str(e.args[0])) from e
    return tuple(s for s in stufen.STUFEN if s.name in gewollt)


def bis_aus(text: str | None, jetzt: datetime) -> datetime | None:
    """`HH:MM` is that time of today (local time; one that is already past stays past and the run does nothing), `YYYY-MM-DDTHH:MM` an absolute
    time (for a window that crosses midnight). None: no end."""
    if text is None:
        return None
    m = _UHRZEIT.fullmatch(text)
    if m:
        return jetzt.replace(hour=int(m.group(1)), minute=int(m.group(2)), second=0, microsecond=0)
    try:
        return datetime.strptime(text, "%Y-%m-%dT%H:%M")
    except ValueError as e:
        raise ValueError(f"bad time {text!r}: use HH:MM or YYYY-MM-DDTHH:MM") from e


def streuner_namen(namen: list[str], instanz: str = "") -> list[str]:
    """The child units of this instance among unit names: `cypherdj-vorbereitung-kind-<n>.service` live, `...-kind-<n>-<i>.service` for a test
    instance. The runner units (`-nacht`, `-jetzt`) are not children and never match."""
    muster = re.compile(r"cypherdj-vorbereitung-kind-\d+" + (f"-{re.escape(instanz)}" if instanz else "") + r"\.service")
    return [n for n in namen if muster.fullmatch(n)]


def streuner_stoppen(instanz: str = "") -> int:
    """Stops child units of this instance that a dead runner left behind (one by one, never the slice: the runner itself lies in it). Answers how many."""
    try:
        r = subprocess.run(["systemctl", "--user", "list-units", "--all", "--plain", "--no-legend", "--type=service", "cypherdj-vorbereitung-kind-*"],
                           capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.SubprocessError):
        return 0
    gefunden = streuner_namen([z.split()[0] for z in r.stdout.splitlines() if z.strip()], instanz)
    zahl = 0
    for n in gefunden:
        try:
            if subprocess.run(["systemctl", "--user", "stop", n], capture_output=True, timeout=30).returncode == 0:
                zahl += 1
        except (OSError, subprocess.SubprocessError):
            pass
    return zahl


def eigene_einheit() -> str | None:
    """The name of the transient runner unit this process runs in (read from its cgroup), else None: a plain shell, a test."""
    try:
        letzter = Path("/proc/self/cgroup").read_text().strip().splitlines()[-1].rsplit("/", 1)[-1]
    except (OSError, IndexError):
        return None
    return letzter if re.fullmatch(r"cypherdj-vorbereitung(-[a-z][a-z0-9]*)*\.service", letzter) else None


def _iso(t: datetime | None) -> str | None:
    return t.isoformat(timespec="seconds") if t else None


def _utc_jetzt() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _kurz(text: str) -> str:
    return text.strip().replace("\n", " ")[:GRUND_MAX]


def grund_art(grund: str) -> str:
    """The kind of a failure reason for the morning summary: a reason code stays, `Type: message` becomes `Type`, else the text before the first colon
    or digit (a file name or a number inside a reason must not make every failure its own kind)."""
    kopf = re.split(r"[:\d]", (grund or "").strip(), maxsplit=1)[0].strip()
    return (kopf if kopf else (grund or "").strip().split(" ")[0] or "unbekannt")[:60]


def vorher_aus(text: str | None) -> dict:
    """The counters a restarted run hands on (`Lauf.bisherige` as JSON). Anything that does not read as such gives {}: the night then counts from here."""
    try:
        d = json.loads(text or "")
        von = datetime.fromisoformat(str(d["von"]))
        zahlen = {k: max(0, int(d.get(k, 0))) for k in ("fertig", "fehler", "ohne_datei", "ohne_takt")}
        gruende = {str(k): int(n) for k, n in (d.get("gruende") or {}).items() if int(n) > 0}
        aktiv_s, pausiert_s = max(0.0, float(d.get("aktiv_s", 0))), max(0.0, float(d.get("pausiert_s", 0)))
        return {"von": von, **zahlen, "gruende": gruende, "aktiv_s": aktiv_s, "pausiert_s": pausiert_s}
    except (ValueError, KeyError, TypeError, AttributeError):
        return {}


# --- the runner ---------------------------------------------------------------------------------------------------------------------------------

class Lauf:
    """One run. `ordner`: the state folder (queue, state file, journal, lock, pause file); `ctx`: the places of the stores; `liste`: the stages to run
    (default: the night's stages). Seams for tests: `ruhe` (the gate, a function giving a `ruhe.Urteil`), `starte` (child start), `scheibe` (slice setup),
    `streuner` (stray cleanup), `laeufer` (the runner's own unit name, for BindsTo), `uhr` (a clock giving `datetime`). `index`: keep the readiness index
    up to date (default), `index_liste`: the stages it reads (default all of the stage list; tests with fake stages hand in theirs). `serie`: the length of
    a series of alike failures that stops the run (0: off). `code`: gives the fingerprint of the code on disk (default `sicherung.fingerabdruck`;
    the start value is then `sicherung.START`).
    `vorher`: the counters of the pieces of this night before a restart (`vorher_aus`)."""

    def __init__(self, ordner: Path, ctx: stufen.Kontext, *, instanz: str = "", liste: tuple[stufen.Stufe, ...] | None = None, jobs: int = 1,
                 bis: datetime | None = None, nacht: bool = False, max_tracks: int | None = None, ruhe: Callable | None = None,
                 starte: Callable | None = None, scheibe: Callable | None = None, streuner: Callable[[], int] | None = None,
                 laeufer: str | None = ..., uhr: Callable[[], datetime] = datetime.now, takt_s: float = 2.0, index: bool = True,
                 index_liste: tuple[stufen.Stufe, ...] | None = None, serie: int = sicherung.SERIE_VORGABE, code: Callable[[], str] | None = None,
                 vorher: dict | None = None):
        self.ordner = Path(ordner)
        self.ordner.mkdir(parents=True, exist_ok=True)
        self.ctx = ctx
        self.instanz = instanz
        self.liste = tuple(liste) if liste is not None else stufen.nacht_stufen()
        self.jobs = max(1, int(jobs))
        self.bis = bis
        self.nacht = nacht
        self.max_tracks = max_tracks
        self.takt_s = takt_s
        self._uhr = uhr
        self._ruhe = ruhe or (lambda: _ruhe_modul.pruefe(instanz, pause=self.ordner / pfade.PAUSE))
        self._starte = starte or kind.starte
        self._scheibe = scheibe or (lambda: kind.scheibe_einrichten(instanz))
        self._streuner = streuner or (lambda: streuner_stoppen(instanz))
        self._laeufer = eigene_einheit() if laeufer is ... else laeufer
        self.q = Auftrag(self.ordner / pfade.AUFTRAG)
        self._m = threading.RLock()                  # everything below
        self._jl = threading.Lock()                  # journal appends
        self._stop = threading.Event()               # the run ends
        self._halt = threading.Event()               # children must end: a stop, or the gate turned (pause)
        self._pause_grund: str | None = None
        self._pause_seit = 0.0
        self._pausiert_s = 0.0
        self._einmal = False                         # `--einmal`: the gate is not asked
        self._start_mono = time.monotonic()
        self._start_zeit = self._uhr()
        self._aktuell: dict[str, dict] = {}
        self._gehalten: set[str] = set()             # rows this runner holds as `laeuft`
        self._genommen = 0
        self._fertig_n = 0
        self._fehler_n = 0
        self._ohne_datei_n = 0
        self._ohne_takt_n = 0
        self._gruende: dict[str, int] = {}           # failed tracks of this run by kind of reason
        self._stufenlog: list[dict] = []
        alt = self._alter_stand()
        self._letzte_nacht = alt.get("letzte_nacht")
        halt = alt.get("halt")
        self._alter_halt = halt if isinstance(halt, dict) and halt.get("art") == "serienfehler" else None    # until that stage gets through again
        shas = alt.get("halt_shas")                  # the tracks of the halt line: it also goes once none of them waits any more
        self._halt_shas: set[str] = {s for s in shas if isinstance(s, str)} if self._alter_halt and isinstance(shas, list) else set()
        self._index_liste = tuple(index_liste) if index_liste is not None else stufen.STUFEN
        self._index: pflege.Index | None = None
        self._index_an = bool(index)
        self._index_gesagt = False
        self._serie = sicherung.Serie(serie)
        self._serie_info: dict | None = None         # set when the brake stopped the run: {stufe, grund, zahl, zeit}
        self._code = code or sicherung.fingerabdruck
        self.code_start = self._code() if code is not None else sicherung.START      # what this process was started with
        self._vorher = vorher or {}
        self._fremder_stopp = False                  # SIGTERM, the pause file or the end of the window: a stop that no restart may undo
        self.code_neu: str | None = None             # the fingerprint that differs, once seen

    # -- files ---------------------------------------------------------------------------------------------------------------------------------

    def _alter_stand(self) -> dict:
        try:
            d = json.loads((self.ordner / pfade.STAND).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return d if isinstance(d, dict) else {}

    def _journal(self, **zeile) -> None:
        zeile = {"zeit": _utc_jetzt(), **zeile}
        with self._jl:
            fd = os.open(self.ordner / pfade.JOURNAL, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
            try:
                os.write(fd, (json.dumps(zeile, ensure_ascii=False) + "\n").encode("utf-8"))
            finally:
                os.close(fd)

    def _stand_schreiben(self, laeuft: bool = True) -> None:
        z = self.q.zaehle()
        with self._m:
            aktiv_s = time.monotonic() - self._start_mono - self._pausiert_s - (time.monotonic() - self._pause_seit if self._pause_grund else 0.0)
            stand = {"laeuft": laeuft, "pid": os.getpid() if laeuft else None, "seit": _iso(self._start_zeit), "bis": _iso(self.bis), "jobs": self.jobs,
                     "nacht": self.nacht, "gesamt": sum(z.values()), "fertig": z["fertig"], "offen": z["offen"] + z["laeuft"], "fehler": z["fehler"],
                     "ohne_datei": z["ohne_datei"], "ausgeschlossen": z["ausgeschlossen"], "ohne_takt": z["ohne_takt"],
                     "aktuell": [dict(a) for a in self._aktuell.values()],
                     "tempo_s_je_track": round(aktiv_s / self._fertig_n, 1) if self._fertig_n else None}
            if self._pause_grund:
                stand["pause_grund"] = self._pause_grund
            if self._letzte_nacht:
                stand["letzte_nacht"] = self._letzte_nacht
            if self._serie_info:
                stand["halt"] = {"art": "serienfehler", **self._serie_info}
            elif self.code_neu:
                stand["halt"] = {"art": "code_geaendert", "zeit": _utc_jetzt()}
            elif self._alter_halt:
                if self._halt_wartet(z):
                    stand["halt"] = self._alter_halt
                else:                                # its tracks left the queue (excluded, file gone): the line goes for good
                    self._alter_halt = None
            if self._halt_shas and stand.get("halt", {}).get("art") == "serienfehler":
                stand["halt_shas"] = sorted(self._halt_shas)
        ziel = self.ordner / pfade.STAND
        tmp = ziel.with_name(f"{ziel.name}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(stand, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, ziel)

    def _halt_wartet(self, zahlen: dict[str, int]) -> bool:
        """True while a track of the halt line still waits. A line written without its tracks stays while any track waits."""
        if not self._halt_shas:
            return zahlen["offen"] + zahlen["laeuft"] > 0
        return any((r := self.q.zeile(s)) is not None and r.zustand in ("offen", "laeuft") for s in self._halt_shas)

    def _index_aktualisieren(self, sha: str, pfad: str, kaputt: bool | None = None) -> None:
        """The row of the readiness index for this track, read from the stores now. `kaputt` True or False sets the broken mark, None keeps it. The index
        is a cache: a failure is journalled once per run and the run goes on."""
        if not self._index_an:
            return
        try:
            with self._m:
                if self._index is None:
                    self._index = pflege.Index(self.q.pfad, liste=self._index_liste)
            self._index.setze(sha, pflege.bewerte(sha, pfad, self.ctx, self._index_liste), kaputt)
        except Exception as e:
            with self._m:
                gesagt, self._index_gesagt = self._index_gesagt, True
            if not gesagt:
                self._journal(ereignis="index_fehler", grund=_kurz(f"{type(e).__name__}: {e}"))

    # -- lock ----------------------------------------------------------------------------------------------------------------------------------

    def _sperre_nehmen(self):
        fd = os.open(self.ordner / pfade.SPERRE, os.O_RDWR | os.O_CREAT, 0o644)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(fd)
            return None
        os.ftruncate(fd, 0)
        os.write(fd, f"{os.getpid()}\n".encode())
        return fd

    # -- gate and stop -------------------------------------------------------------------------------------------------------------------------

    def anhalten(self) -> None:
        """Ends the run: children are ended, rows go back to `offen`, the run exits 0."""
        self._stop.set()
        self._halt.set()

    def _fremd(self) -> None:
        """A stop that somebody else asked for (SIGTERM, the pause file, the end of the window): the run ends and does not start itself again."""
        self._fremder_stopp = True

    def _urteil_anwenden(self, u) -> bool:
        still = u.still if hasattr(u, "still") else bool(u)
        grund = getattr(u, "grund", "") or "unruhe"
        with self._m:
            if not still and self._pause_grund is None:
                self._pause_grund, self._pause_seit = grund, time.monotonic()
                self._halt.set()
                self._journal(ereignis="pause", grund=grund)
            elif not still:
                self._pause_grund = grund
            elif self._pause_grund is not None:
                self._pausiert_s += time.monotonic() - self._pause_seit
                self._pause_grund = None
                if not self._stop.is_set():
                    self._halt.clear()
                self._journal(ereignis="weiter")
        return still

    def _code_geaendert(self) -> bool:
        """True once the code on disk differs from the code this process was started with (journalled once). A fingerprint that cannot be taken
        decides nothing."""
        if self.code_neu is not None:
            return True
        try:
            jetzt = self._code()
        except Exception:
            return False
        if jetzt == self.code_start:
            return False
        with self._m:
            if self.code_neu is None:
                self.code_neu = jetzt
                self._journal(ereignis="code_geaendert", alt=self.code_start[:12], neu=jetzt[:12])
        return True

    def _darf(self) -> bool:
        """Asked before every child start. True when the studio is silent, no stop is pending, the code is the one the run started with and the window
        is open."""
        if self._stop.is_set() or self._code_geaendert():
            return False
        if self._einmal:
            return True
        return self._urteil_anwenden(self._ruhe())

    def _fenster_zu(self) -> bool:
        return self.bis is not None and self._uhr() >= self.bis

    def _pause_pressed(self) -> None:
        """The pause file holds the run: the waiting counts from now, not from an earlier pause or from the start of the machine."""
        with self._m:
            if self._pause_grund is None:
                self._pause_grund, self._pause_seit = "pause", time.monotonic()

    def _takt(self) -> None:
        """The beat of the main thread: pause file, end of the window, silence gate."""
        if (self.ordner / pfade.PAUSE).exists():
            self._pause_pressed()
            self._fremd()
            self.anhalten()
        elif self._fenster_zu():
            self._fremd()
            self.anhalten()
        elif not self._stop.is_set():
            self._urteil_anwenden(self._ruhe())
        self._code_geaendert()

    # -- one track -----------------------------------------------------------------------------------------------------------------------------

    def _fertig_von(self, name: str, sha: str, pfad: str) -> bool:
        for s in self.liste:
            if s.name == name:
                return s.fertig(sha, pfad, self.ctx)
        try:
            return stufen.stufe(name).fertig(sha, pfad, self.ctx)
        except KeyError:
            return False

    def _naechste_stufe(self, sha: str, pfad: str, gescheitert: dict) -> stufen.Stufe | None:
        for s in self.liste:
            if s.name in gescheitert or s.fertig(sha, pfad, self.ctx):
                continue
            if all(self._fertig_von(b, sha, pfad) for b in s.braucht):
                return s
        return None

    def _stufe_laufen(self, p: Posten, s: stufen.Stufe) -> tuple[str, str]:
        """One stage with its attempts. Answers ("ok" | "fehler" | "ohne_takt" | "abgebrochen", reason). A child that reports a track without a beat
        is not tried again: the beat is not there the second time either."""
        grund = "kein_ergebnis"
        for versuch in range(1, VERSUCHE + 1):
            if not self._darf() or self._halt.is_set():
                return "abgebrochen", ""
            befehl = s.befehl(p.sha, p.pfad, self.ctx)
            if not befehl:
                self._stufenlog.append({"stufe": s.name, "status": "fehler", "grund": "kein_befehl", "s": 0.0})
                return "fehler", "kein_befehl"
            with self._m:
                self._aktuell[p.sha]["stufe"], self._aktuell[p.sha]["seit"] = s.name, _iso(self._uhr())
            umgebung = {"CYPHERDJ_INSTANZ": self.instanz} if self.instanz else None
            k = self._starte(befehl, s.speicher_mb, kind.zeitlimit_s(s.name), str(self.ctx.ordner(s)), instanz=self.instanz, laeufer=self._laeufer,
                             umgebung=umgebung)
            e = k.warte(self._halt)
            ende = e.status == "abgebrochen" and self._halt.is_set()
            ok = e.status == "ok" and s.fertig(p.sha, p.pfad, self.ctx)
            grund = "abgebrochen" if e.status == "abgebrochen" else e.grund if e.status != "ok" else "kein_ergebnis"
            if not ok and not ende and self._code_geaendert():          # no result, or a crash, under changed code: not the track's failure
                ende, grund = True, "code_geaendert"
            status = "ok" if ok else "abgebrochen" if ende else "fehler"
            self._journal(sha=p.sha, stufe=s.name, versuch=versuch, status=status, grund="" if ok else _kurz(grund), s=round(e.sekunden, 2), rc=e.rc)
            self._stufenlog.append({"stufe": s.name, "status": status, "grund": "" if ok else _kurz(grund), "s": round(e.sekunden, 2)})
            if ok:
                self._grund_weg(s.name)
                return "ok", ""
            if ende:
                return "abgebrochen", ""
            if OHNE_TAKT in grund:
                return "ohne_takt", _kurz(grund)
        return "fehler", _kurz(grund)

    def _track(self, p: Posten) -> None:
        sha = p.sha
        if not p.pfad or not os.path.exists(p.pfad):
            self.q.ohne_datei(sha, "datei_fehlt")
            with self._m:
                self._ohne_datei_n += 1
            self._journal(ereignis="ohne_datei", sha=sha, grund="datei_fehlt")
            self._frei(sha)
            return
        with self._m:
            self._aktuell[sha] = {"sha": sha, "titel": Path(p.pfad).stem, "stufe": "", "seit": _iso(self._uhr())}
        gescheitert: dict[str, str] = {}
        taktlos: set[str] = set()            # stages in `gescheitert` that found no beat: not a failure of the track
        try:
            while True:
                s = self._naechste_stufe(sha, p.pfad, gescheitert)
                if s is None:
                    break
                status, grund = self._stufe_laufen(p, s)
                if status == "abgebrochen":
                    self.q.zurueck(sha)
                    self._journal(ereignis="zurueck", sha=sha, grund="abgebrochen")      # an earlier attempt's `fehler` line must not stay a broken mark
                    self._frei(sha, zurueck=True)
                    return
                if status in ("fehler", "ohne_takt"):
                    gescheitert[s.name] = grund
                    if status == "ohne_takt":
                        taktlos.add(s.name)
                else:
                    self._index_aktualisieren(sha, p.pfad, False if s.name == "pruefen" else None)
            if gescheitert and set(gescheitert) <= taktlos:
                stufe, grund = next(iter(gescheitert.items()))
                with self._m:             # no series count: a run of ambient tracks is not a broken runner
                    if self._code_geaendert():
                        self.q.zurueck(sha)
                        self._journal(ereignis="zurueck", sha=sha, grund="code_geaendert")
                        self._frei(sha, zurueck=True)
                        return
                    self.q.ohne_takt(sha, grund, stufe)
                    self._index_aktualisieren(sha, p.pfad, None)
                    self._ohne_takt_n += 1
                    self._journal(ereignis="ohne_takt", sha=sha, stufe=stufe, grund=grund)
                    self._frei(sha)
            elif gescheitert:
                stufe, grund = next((k, v) for k, v in gescheitert.items() if k not in taktlos)
                with self._m:             # check, booking and series count are one step: two workers must not book past the brake
                    if self._code_geaendert() or self._serie_info is not None:    # the failure is the runner's: nothing is booked, the row stays open
                        self.q.zurueck(sha)
                        self._journal(ereignis="zurueck", sha=sha, grund="serienfehler" if self._serie_info is not None else "code_geaendert")
                        self._frei(sha, zurueck=True)
                        return
                    self.q.fehler(sha, grund, stufe)
                    self._index_aktualisieren(sha, p.pfad, True if pflege.ist_kaputt(stufe, grund) else None)
                    self._fehler_n += 1
                    self._merke_grund(grund)
                    self._journal(ereignis="fehler", sha=sha, stufe=stufe, grund=grund)
                    self._frei(sha)
                    self._serie_pruefen(sha, stufe, grund)
            elif all(s.fertig(sha, p.pfad, self.ctx) for s in self.liste):
                self.q.fertig(sha)
                self._index_aktualisieren(sha, p.pfad, False)
                with self._m:
                    self._fertig_n += 1
                    self._serie.erfolg()
                    self._grund_weg("")             # a series of raising stores has no stage
                self._journal(ereignis="fertig", sha=sha)
                self._frei(sha)
            else:
                self._journal(ereignis="blockiert", sha=sha)       # a stage needs one that is not in this run's list: held until the end, then open
        except Exception as e:                                                       # a stage definition or a store that raises: this track only
            self.q.fehler(sha, _kurz(f"{type(e).__name__}: {e}"))
            with self._m:
                self._fehler_n += 1
                self._merke_grund(_kurz(f"{type(e).__name__}: {e}"))
            self._journal(ereignis="fehler", sha=sha, grund=_kurz(f"{type(e).__name__}: {e}"))
            self._frei(sha)
            self._serie_pruefen(sha, "", _kurz(f"{type(e).__name__}: {e}"))
        finally:
            with self._m:
                self._aktuell.pop(sha, None)

    def _merke_grund(self, grund: str) -> None:
        art = grund_art(grund)
        self._gruende[art] = self._gruende.get(art, 0) + 1

    def _grund_weg(self, stufe: str) -> None:
        """Stage `stufe` got through: a series remembered there is over, and with it the halt line of an earlier run."""
        with self._m:
            sicherung.serie_vergessen(self.ordner, stufe)
            if self._alter_halt and self._alter_halt.get("stufe") == stufe:
                self._alter_halt = None

    def _serie_pruefen(self, sha: str, stufe: str, grund: str) -> None:
        """A failure was booked: when it completes a series, the run stops (children end, rows in flight go back) and ends with `RC_SERIE`, and the N
        rows go back to `offen` with fresh attempts behind all others, with their broken mark taken from the index and the journal reading. They were
        not the tracks' failures: they leave the counts of the night too. A remembered series needs one failure only, and the halt line stays as it
        was. Once it is old (`sicherung.serie_alt`), a series of a reason that can lie in the track is booked as it is and the run goes on: the same
        head of the queue must not stop every run for good."""
        art = grund_art(grund)
        with self._m:
            satz = sicherung.serie_bekannt(self.ordner, self.code_start, stufe, art)
            wiederholt = satz is not None and not sicherung.ist_laeufer_grund(art) and sicherung.serie_alt(satz)
            sofort = satz is not None and not wiederholt and not self._einmal
            reihe = self._serie.fehler(sha, stufe, art, grund, sofort)
            if wiederholt:                  # these failures stay booked: "back in the queue" is no longer true
                self._alter_halt = None
            if reihe is None or self._serie_info is not None:
                return
            if not wiederholt:
                erste, alt = satz or {}, self._alter_halt or {}
                if (alt.get("stufe"), alt.get("grund")) != (stufe, art):
                    self._halt_shas = set(reihe)
                elif self._halt_shas:                # a line without its tracks stays without them: the earlier ones are unknown
                    self._halt_shas |= set(reihe)
                self._serie_info = {"stufe": stufe, "grund": art, "zahl": erste.get("zahl") or len(reihe), "zeit": erste.get("zeit") or _utc_jetzt()}
                self._fehler_n = max(0, self._fehler_n - len(reihe))
                self._gruende[art] = self._gruende.get(art, 0) - len(reihe)
                if self._gruende[art] <= 0:
                    del self._gruende[art]
                self.anhalten()
        if wiederholt:
            self._journal(ereignis="serie_wiederholt", stufe=stufe, grund=art, zahl=len(reihe), shas=reihe[:3])
            return
        sicherung.serie_merken(self.ordner, self.code_start, stufe, art, self._serie_info["zeit"], self._serie_info["zahl"])
        self.q.zuruecksetzen_fehler(reihe)
        for s in reihe:
            z = self.q.zeile(s)
            if z is not None:
                self._index_aktualisieren(s, z.pfad, False)
        self._journal(ereignis="serienfehler", stufe=stufe, grund=art, zahl=len(reihe), shas=reihe)

    def _frei(self, sha: str, zurueck: bool = False) -> None:
        with self._m:
            self._gehalten.discard(sha)
            if zurueck:
                self._genommen -= 1

    def _nimm(self) -> Posten | None:
        with self._m:
            if self.max_tracks is not None and self._genommen >= self.max_tracks:
                return None
            zeilen = self.q.naechste(1, os.getpid())
            if not zeilen:
                return None
            self._genommen += 1
            self._gehalten.add(zeilen[0].sha)
            return zeilen[0]

    def _arbeiter(self) -> None:
        try:
            self._arbeite()
        except Exception as e:                                                       # the queue file cannot be used: this worker ends, the run goes on
            self._journal(ereignis="arbeiter_fehler", grund=_kurz(f"{type(e).__name__}: {e}"))

    def _arbeite(self) -> None:
        while not self._stop.is_set():
            while self._pause_grund and not self._stop.is_set():       # the gate is closed: wait, the main thread opens it
                time.sleep(0.05)
            if self._fenster_zu():
                self._fremd()
            if self._stop.is_set() or self._fenster_zu() or self._code_geaendert():
                return
            p = self._nimm()
            if p is None:
                return
            self._track(p)

    # -- the run -------------------------------------------------------------------------------------------------------------------------------

    def _vorbereiten(self) -> dict:
        streuner = self._streuner()
        verwaiste = self.q.zuruecksetzen_verwaiste(lambda pid: False)       # we hold the lock: no other runner is alive, every `laeuft` row is dead
        zurueck = self.q.wiederbeleben(os.path.exists)
        if verwaiste or streuner or zurueck:
            self._journal(ereignis="fortsetzung", verwaiste=verwaiste, streuner=streuner, wieder_da=zurueck)
        return {"verwaiste": verwaiste, "streuner": streuner, "wieder_da": zurueck}

    def _handler(self):
        if threading.current_thread() is not threading.main_thread():
            return {}
        return {s: signal.signal(s, lambda *a: (self._fremd(), self.anhalten())) for s in (signal.SIGTERM, signal.SIGINT)}

    def laufe(self) -> int:
        """Runs until the queue is empty, the window ends, a stop, the pause file, a change of the code or a series of failures. Answers the exit
        code: 0, `RC_LAEUFT`, `RC_SCHEIBE`, `RC_CODE`, `RC_SERIE`."""
        sperre = self._sperre_nehmen()
        if sperre is None:
            print("vorbereitung_laeuft", file=sys.stderr)
            return RC_LAEUFT
        alte = self._handler()
        try:
            self._journal(ereignis="start", jobs=self.jobs, nacht=self.nacht, bis=_iso(self.bis), pid=os.getpid())
            self._vorbereiten()
            if (self.ordner / pfade.PAUSE).exists() or self._fenster_zu():
                if (self.ordner / pfade.PAUSE).exists():
                    self._pause_pressed()
                self._abschluss()
                return 0
            try:
                self._scheibe()
            except kind.ScheibeFehler as e:
                print(f"vorbereitung: {e}", file=sys.stderr)
                self._journal(ereignis="scheibe_fehler", grund=_kurz(str(e)))
                self._abschluss()
                return RC_SCHEIBE
            self._stand_schreiben()
            arbeiter = [threading.Thread(target=self._arbeiter, name=f"arbeiter-{i}", daemon=True) for i in range(self.jobs)]
            for t in arbeiter:
                t.start()
            naechster = 0.0
            while any(t.is_alive() for t in arbeiter):
                if time.monotonic() >= naechster:
                    self._takt()
                    self._stand_schreiben()
                    naechster = time.monotonic() + self.takt_s
                time.sleep(0.02)
            self._abschluss()
            return self.rc()
        finally:
            for s, h in alte.items():
                signal.signal(s, h)
            os.close(sperre)

    @property
    def erledigt(self) -> int:
        """Tracks this process finished or booked: done, failed, unreachable."""
        return self._fertig_n + self._fehler_n + self._ohne_datei_n + self._ohne_takt_n

    def rc(self) -> int:
        """The exit code of a run that ended on its own or by a stop: `RC_SERIE` when the brake held it, 0 when somebody asked it to stop (a changed code
        does not outrank that), `RC_CODE` when the code changed, else 0."""
        return RC_SERIE if self._serie_info else 0 if self._fremder_stopp else RC_CODE if self.code_neu else 0

    def bisherige(self) -> dict:
        """The counters of this night so far, the pieces before a restart and this one added up (what the next piece gets in `CYPHERDJ_LAUF_VORHER`)."""
        with self._m:
            v = self._vorher
            pausiert_s = self._pausiert_s + (time.monotonic() - self._pause_seit if self._pause_grund else 0.0)
            aktiv_s = time.monotonic() - self._start_mono - pausiert_s
            gruende = dict(v.get("gruende") or {})
            for k, n in self._gruende.items():
                gruende[k] = gruende.get(k, 0) + n
            return {"von": _iso(v.get("von") or self._start_zeit), "fertig": v.get("fertig", 0) + self._fertig_n, "fehler": v.get("fehler", 0) + self._fehler_n,
                    "ohne_datei": v.get("ohne_datei", 0) + self._ohne_datei_n, "ohne_takt": v.get("ohne_takt", 0) + self._ohne_takt_n,
                    "gruende": gruende, "aktiv_s": round(v.get("aktiv_s", 0.0) + aktiv_s, 1),
                    "pausiert_s": round(v.get("pausiert_s", 0.0) + pausiert_s, 1)}

    def _abschluss(self) -> None:
        """Rows still held go back to `offen`, then the state file says the run is over and keeps the summary line of this run (a run that did no
        track keeps the line of the one before: a closed window must not erase last night's morning line). After a restart (`vorher`) the line adds up
        the whole night: it starts where the first piece started and counts what every piece did."""
        for sha in list(self._gehalten):
            self.q.zurueck(sha)
        self._gehalten.clear()
        ende = self._uhr()
        with self._m:
            if self._pause_grund:                                      # the run ends while it waits: that time counts too
                self._pausiert_s += time.monotonic() - self._pause_seit
                self._pause_seit = time.monotonic()
            aktiv_s = time.monotonic() - self._start_mono - self._pausiert_s
            zusatz = {"pausiert_s": round(self._pausiert_s), "ohne_datei": self._ohne_datei_n, "gruende": dict(sorted(self._gruende.items(),
                      key=lambda kv: (-kv[1], kv[0]))[:5]), "tempo_s_je_track": round(aktiv_s / self._fertig_n, 1) if self._fertig_n else None}
            if self._fertig_n or self._fehler_n or self._ohne_takt_n:
                ges = self.bisherige()
                von = self._vorher.get("von") or self._start_zeit
                self._letzte_nacht = {"von": ges["von"], "bis": _iso(ende), "fertig": ges["fertig"], "fehler": ges["fehler"],
                                      "dauer_s": round((ende - von).total_seconds()), "nacht": self.nacht, "pausiert_s": round(ges["pausiert_s"]),
                                      "ohne_datei": ges["ohne_datei"], "ohne_takt": ges["ohne_takt"],
                                      "gruende": dict(sorted(ges["gruende"].items(), key=lambda kv: (-kv[1], kv[0]))[:5]),
                                      "tempo_s_je_track": round(ges["aktiv_s"] / ges["fertig"], 1) if ges["fertig"] else None}
        self._journal(ereignis="ende", fertig=self._fertig_n, fehler=self._fehler_n, ohne_takt=self._ohne_takt_n, **zusatz)
        self._stand_schreiben(laeuft=False)

    # -- one named track -----------------------------------------------------------------------------------------------------------------------

    def einmal(self, sha: str) -> tuple[int, dict]:
        """Runs one queued track at priority `jetzt`. Answers (exit code, result): 0 done or without a beat, 1 failed or unreachable, 2 refused, `RC_LAEUFT`."""
        sperre = self._sperre_nehmen()
        if sperre is None:
            if self.q.zeile(sha) is not None:
                self.q.fuege_hinzu([sha], "jetzt")          # the running runner takes it as its next track
            return RC_LAEUFT, {"sha": sha, "zustand": "offen", "grund": "vorbereitung_laeuft"}
        alte = self._handler()
        self._einmal = True
        try:
            z = self.q.zeile(sha)
            if z is None:
                return 2, {"sha": sha, "zustand": "unbekannt", "grund": "unbekannt"}
            if (self.ordner / pfade.PAUSE).exists():
                return 2, {"sha": sha, "zustand": z.zustand, "grund": "pause"}
            self._journal(ereignis="start", einmal=sha, pid=os.getpid())
            self._vorbereiten()
            p = self.q.nimm(sha, os.getpid(), "jetzt")
            if p is None:
                z = self.q.zeile(sha)
                return 2, {"sha": sha, "zustand": z.zustand if z else "unbekannt", "grund": z.zustand if z else "unbekannt"}
            with self._m:
                self._gehalten.add(sha)
                self._genommen += 1
            try:
                self._scheibe()
            except kind.ScheibeFehler as e:
                self.q.zurueck(sha)
                return RC_SCHEIBE, {"sha": sha, "zustand": "offen", "grund": _kurz(str(e))}
            self._track(p)
            z = self.q.zeile(sha)
            antwort = {"sha": sha, "zustand": z.zustand, "grund": z.grund or "", "stufen": list(self._stufenlog)}
            for rest in list(self._gehalten):
                self.q.zurueck(rest)
            return (0 if z.zustand in ("fertig", "ohne_takt") else 1), antwort
        finally:
            for s, h in alte.items():
                signal.signal(s, h)
            os.close(sperre)


# --- command line -------------------------------------------------------------------------------------------------------------------------------

class _Parser(argparse.ArgumentParser):
    def error(self, message):
        print(f"vorbereitung lauf: {message}", file=sys.stderr)
        raise SystemExit(2)


def _parser() -> argparse.ArgumentParser:
    p = _Parser(prog="python3 -m vorbereitung lauf", description="Prepare the queued tracks: every missing stage, one capped child per stage.")
    p.add_argument("--jobs", type=int, default=1, help="tracks at once (default 1)")
    p.add_argument("--bis", metavar="HH:MM", help="end of the window: that time today, or YYYY-MM-DDTHH:MM; a time that is past runs nothing")
    p.add_argument("--nacht", action="store_true", help="mark the run as a night run in the state file")
    p.add_argument("--max", type=int, metavar="N", help="at most N tracks")
    p.add_argument("--stufen", default="", metavar="a,b", help="only these stages (default: the stages the night may take)")
    p.add_argument("--serie", type=int, default=sicherung.SERIE_VORGABE, metavar="N",
                   help=f"stop when N tracks in a row fail alike in one stage (default {sicherung.SERIE_VORGABE}, 0 is off)")
    p.add_argument("--einmal", metavar="SHA", help="run this one queued track now, ignoring the silence gate, and print the result")
    return p


def _neustart_befehl(a, l: Lauf) -> list[str]:
    """The command line of the same run again: the window as an absolute time (`HH:MM` would mean today's time of the new process), `--max` reduced
    by the tracks this process did."""
    b = [sys.executable, "-m", "vorbereitung", "lauf"] + (["--nacht"] if a.nacht else []) + ["--jobs", str(a.jobs)]
    if l.bis is not None:
        b += ["--bis", l.bis.strftime("%Y-%m-%dT%H:%M")]
    if a.max is not None:
        b += ["--max", str(max(0, a.max - l.erledigt))]
    if a.stufen.strip():
        b += ["--stufen", a.stufen]
    return b + ["--serie", str(a.serie)]


def _code_neustart(a, l: Lauf, env: dict) -> None:
    """The code changed under the run: start the same command again in this process, so the night goes on in its window with the new code. Once per
    fingerprint: a fingerprint this chain of restarts has already started from (`CYPHERDJ_LAUF_GESEHEN`) is not started for again. Does not return
    when it restarts; answers when it did not (nothing left to do, a fingerprint seen before, the new image could not be started)."""
    gesehen = [x for x in env.get("CYPHERDJ_LAUF_GESEHEN", "").split(",") if x]
    if l.code_neu is None or l.code_neu in gesehen + [l.code_start] or (a.max is not None and a.max - l.erledigt <= 0):
        return
    env = {**env, "CYPHERDJ_LAUF_GESEHEN": ",".join((gesehen + [l.code_start])[-sicherung.SERIE_MERKEN:]), VORHER: json.dumps(l.bisherige())}
    befehl = _neustart_befehl(a, l)
    l._journal(ereignis="code_neustart", von=l.code_start[:12], nach=l.code_neu[:12])
    try:
        _exec(sys.executable, befehl, env)
    except OSError as err:
        l._journal(ereignis="code_neustart_fehler", grund=_kurz(f"{type(err).__name__}: {err}"))


def cli(argv: list[str], env=None, lauf_kw: dict | None = None) -> int:
    """Exit: 0 run over (or stopped), 1 `--einmal` failed, 2 usage or refused, 3 another runner holds the lock (`vorbereitung_laeuft`), 5 slice, 6 the code
    changed during the run (a runner that is not `--einmal` first starts itself again, see `_code_neustart`), 7 series of failures.
    `lauf_kw`: more arguments of `Lauf` (the seams of tests)."""
    try:
        a = _parser().parse_args(argv)
    except SystemExit as e:
        return int(e.code or 0)
    e = dict(os.environ if env is None else env)
    try:
        if a.jobs < 1 or (a.max is not None and a.max < 0) or a.serie < 0:
            raise ValueError("--jobs must be at least 1 and --max and --serie not negative")
        liste = waehle_stufen(a.stufen)
        bis = bis_aus(a.bis, datetime.now())
        instanz = e.get("CYPHERDJ_INSTANZ", "") or ""
        l = Lauf(pfade.zustand_ordner(None, e), stufen.Kontext.vorgabe(None, e), instanz=instanz, liste=liste, jobs=a.jobs, bis=bis,
                 nacht=a.nacht, max_tracks=a.max, serie=a.serie, vorher=vorher_aus(e.get(VORHER)), **(lauf_kw or {}))
    except (ValueError, KeyError) as err:
        print(f"vorbereitung lauf: {err}", file=sys.stderr)
        return 2
    if a.einmal:
        rc, antwort = l.einmal(a.einmal)
        print(json.dumps(antwort, ensure_ascii=False))
        return rc
    rc = l.laufe()
    if rc == RC_CODE:
        _code_neustart(a, l, e)
    return rc
