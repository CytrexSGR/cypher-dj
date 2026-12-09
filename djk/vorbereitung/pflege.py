"""Library care report: what is doubled, what is only a version, what is broken, what lacks details, what cannot be reached or is left out.

It reads the media library through a read-only connection (a write attempt fails), the analysis store, the run journal and the queue file, and writes
nothing: not to the library, not to the files, not to a store. Only tracks are looked at (`typ` = `track`), and only this host's files count.
Seven classes: `gleiche_datei` (one content sha at several reachable paths; a mirrored folder pair is one entry), `gleicher_klang` (one audio
fingerprint in different files, with a suggestion which one to keep), `fassungen` (one work, different audio: versions, never duplicates), `kaputt`
(journal and queue reasons of failed preparation that name a broken file), `ohne_angaben` (no title, artist, BPM or key, with what our own analysis
could supply), `unerreichbar` and `ausgeschlossen` (by the root rules when they are given, else from the queue rows).

The readiness index (`Index`, table `bereit` in the queue file) is the one thing in this module that writes, and only into the queue file: per track the
stages that are done with their producer versions and whether the file is broken. It is a cache: the runner updates a row after each stage, `index_neu`
rebuilds all rows from the stores, and a changed stage list or producer version drops the table.
"""
from __future__ import annotations

import argparse
import json
import re
import socket
import sqlite3
import sys
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

from . import job as auftrag, stages as _stufen
from .job import BibliothekFehler, Filter, RegelFehler

KLASSEN = ("gleiche_datei", "gleicher_klang", "fassungen", "kaputt", "ohne_angaben", "unerreichbar", "ausgeschlossen")
ANGABEN = ("titel", "kuenstler", "bpm", "camelot")   # the details a track needs to be found and mixed
MIN_BAUM = 2                                         # files with the same folder pair that make a mirrored tree
# Only findings about the file itself: the reason code `format`, a decoder or container error, the check stage (see `ist_kaputt`). A missing tool, a
# timeout, `start: ...` or a code error that merely names ffmpeg or a format is the environment or a bug, never a broken file.
_KAPUTT = re.compile(
    r"^\s*format\s*$|\b(invalid data|moov atom|corrupt\w*|truncated|decod\w*\s+error|error while decoding|unknown format\b(?!\s+code)"
    r"|could not find codec parameters|no such stream|zero length)\b", re.IGNORECASE)
_SPUREN = "SELECT DISTINCT inhalt_sha256 FROM aktuell WHERE feld = 'typ' AND wert = 'track'"


def oeffne_bibliothek(db) -> sqlite3.Connection:
    """The media library, read only. Raises BibliothekFehler when it cannot be opened."""
    try:
        con = auftrag.oeffne_lesend(db)
        con.execute("SELECT 1 FROM objekt LIMIT 1")
    except sqlite3.Error as e:
        raise BibliothekFehler(f"the media library cannot be opened: {e}") from e
    return con


@dataclass
class _Spur:
    sha: str
    klang: str | None = None
    werk: int | None = None
    bytes: int | None = None
    dauer: float | None = None
    orte: list = field(default_factory=list)       # (pfad, wurzel, erreichbar) of this host, by path
    fremd: bool = False                            # has files, but only on other hosts
    angaben: dict = field(default_factory=dict)    # field -> value, only the non-blank ones

    @property
    def mid(self) -> str:
        return self.sha[:16]

    @property
    def da(self) -> list[str]:
        return [p for p, _, e in self.orte if e == 1]

    @property
    def titel(self) -> str | None:
        return self.angaben.get("titel")

    @property
    def pfad(self) -> str | None:
        return (self.da or [p for p, _, _ in self.orte] or [None])[0]

    @property
    def kbit_s(self) -> float | None:
        return self.bytes * 8 / self.dauer / 1000 if self.bytes and self.dauer else None

    @property
    def tags(self) -> int:
        return sum(1 for f in self.angaben if f != "typ")


def _lade(db, host: str) -> dict[str, _Spur]:
    spuren: dict[str, _Spur] = {}
    con = oeffne_bibliothek(db)
    try:
        for sha, klang, werk, groesse, dauer in con.execute(
                f"SELECT t.inhalt_sha256, o.klang_sha256, o.werk_id, o.bytes, o.dauer_s FROM ({_SPUREN}) t "
                "LEFT JOIN objekt o ON o.inhalt_sha256 = t.inhalt_sha256 ORDER BY t.inhalt_sha256"):
            spuren[sha] = _Spur(sha, klang or None, werk, groesse, dauer)
        for sha, h, pfad, wurzel, da in con.execute(
                f"SELECT inhalt_sha256, host, pfad, wurzel, erreichbar FROM fundort WHERE inhalt_sha256 IN ({_SPUREN}) ORDER BY pfad"):
            s = spuren.get(sha)
            if s is None:
                continue
            if h == host:
                s.orte.append((pfad, wurzel, da))
            else:
                s.fremd = True
        for sha, feld, wert in con.execute(f"SELECT inhalt_sha256, feld, wert FROM aktuell WHERE inhalt_sha256 IN ({_SPUREN})"):
            if sha in spuren and str(wert).strip():
                spuren[sha].angaben[feld] = str(wert).strip()
    except sqlite3.Error as e:
        raise BibliothekFehler(f"the media library cannot be read: {e}") from e
    finally:
        con.close()
    for s in spuren.values():
        if s.orte:
            s.fremd = False
    return spuren


def _kurz_pfad(p: str) -> str:
    return PurePosixPath(p).name


# --- same file ----------------------------------------------------------------------------------------------------------------------------

def _baumpaar(p1: str, p2: str) -> tuple[str, str] | None:
    """The two folders that differ between two copies of one file name: the paths without their common tail, in the order of the arguments.
    None when the file names differ."""
    a, b = PurePosixPath(p1).parts, PurePosixPath(p2).parts
    if a[-1] != b[-1]:
        return None
    n = 0
    while n < min(len(a), len(b)) - 1 and a[-1 - n] == b[-1 - n]:
        n += 1
    return str(PurePosixPath(*a[:len(a) - n])), str(PurePosixPath(*b[:len(b) - n]))


def _gleiche_datei(spuren: list[_Spur]) -> dict:
    mehr = [(s, sorted(set(s.da))) for s in spuren if len(set(s.da)) >= 2]
    wurzel = {p: w for s, _ in mehr for p, w, _e in s.orte}
    paare_je_sha: dict[str, list] = {}
    zaehl: dict[tuple, int] = {}
    for s, pf in mehr:
        gefunden = {}
        for p in pf[1:]:
            roh = _baumpaar(pf[0], p)
            gefunden[tuple(sorted(roh)) if roh else None] = (roh, wurzel.get(pf[0]), wurzel.get(p))
        paare_je_sha[s.sha] = list(gefunden.items())
        for k in gefunden:
            if k is not None:
                zaehl[k] = zaehl.get(k, 0) + 1
    paare: dict[tuple, dict] = {}
    einzeln = []
    for s, pf in mehr:
        ks = paare_je_sha[s.sha]
        if all(k is not None and zaehl[k] >= MIN_BAUM for k, _ in ks):
            for k, (roh, w0, w1) in ks:
                e = paare.setdefault(k, {"a": k[0], "b": k[1], "wurzel_a": None, "wurzel_b": None, "dateien": 0, "beispiel": _kurz_pfad(pf[0])})
                e["dateien"] += 1
                e["wurzel_a" if roh[0] == k[0] else "wurzel_b"] = w0
                e["wurzel_b" if roh[0] == k[0] else "wurzel_a"] = w1
        else:
            einzeln.append({"sha": s.sha, "mid": s.mid, "pfade": pf})
    return {"inhalte": len(mehr), "baumpaare": sorted(paare.values(), key=lambda e: (-e["dateien"], e["a"], e["b"])), "einzeln": einzeln}


# --- same sound, versions -----------------------------------------------------------------------------------------------------------------

def _mitglied(s: _Spur) -> dict:
    return {"sha": s.sha, "mid": s.mid, "titel": s.titel, "pfade": s.da or [p for p, _, _ in s.orte], "erreichbar": bool(s.da), "bytes": s.bytes,
            "dauer_s": s.dauer, "kbit_s": round(s.kbit_s) if s.kbit_s else None, "angaben": s.tags}


def _gleicher_klang(spuren: list[_Spur]) -> dict:
    gruppen: dict[str, list[_Spur]] = {}
    for s in spuren:
        if s.klang:
            gruppen.setdefault(s.klang, []).append(s)
    liste = []
    for klang, g in gruppen.items():
        if len(g) < 2:
            continue
        pool = [s for s in g if s.da] or g
        # the suggestion: most tags, then highest bitrate; the smaller sha decides a tie so that the answer is stable
        best = sorted(pool, key=lambda s: (-s.tags, -(s.kbit_s or 0.0), s.sha))[0]
        liste.append({"klang": klang, "behalten": best.sha, "mitglieder": [{**_mitglied(s), "behalten": s is best} for s in g]})
    liste.sort(key=lambda e: (-len(e["mitglieder"]), e["klang"]))
    return {"gruppen": len(liste), "dateien": sum(len(e["mitglieder"]) for e in liste), "liste": liste}


def _fassungen(spuren: list[_Spur]) -> dict:
    werke: dict[int, list[_Spur]] = {}
    for s in spuren:
        if s.werk is not None:
            werke.setdefault(s.werk, []).append(s)
    mehr = {w: g for w, g in werke.items() if len(g) >= 2}
    liste = []
    for w, g in mehr.items():
        if len({s.klang or f"sha:{s.sha}" for s in g}) >= 2:
            liste.append({"werk": w, "fassungen": [{**_mitglied(s), "mix": s.angaben.get("mix")} for s in sorted(g, key=lambda s: (s.dauer or 0.0, s.sha))]})
    liste.sort(key=lambda e: (-len(e["fassungen"]), e["werk"]))
    return {"werke": len(liste), "werke_mit_mehreren_objekten": len(mehr), "liste": liste}


# --- broken files -------------------------------------------------------------------------------------------------------------------------

def ist_kaputt(stufe: str | None, grund: str | None) -> bool:
    """A failure reason that names a broken file (the check stage, an unknown format, a decoder error), not a method that found nothing
    and not the environment (missing tool, timeout, start failure)."""
    return stufe == "pruefen" or bool(grund and _KAPUTT.search(grund))


def _journal_kaputt(journal) -> dict[str, tuple[str, str]]:
    aus: dict[str, tuple[str, str]] = {}
    if not journal or not Path(journal).is_file():
        return aus
    with open(journal, encoding="utf-8", errors="replace") as f:
        for zeile in f:
            try:
                z = json.loads(zeile)
            except ValueError:
                continue
            if isinstance(z, dict) and z.get("ereignis") == "serienfehler" and isinstance(z.get("shas"), list):    # the series brake gave these rows back
                for s in z["shas"]:
                    if isinstance(s, str):
                        aus.pop(s, None)
                continue
            sha = z.get("sha") if isinstance(z, dict) else None
            if not isinstance(sha, str):
                continue
            if z.get("ereignis") in ("fertig", "zurueck") or (z.get("status") == "ok" and aus.get(sha, ("",))[0] == z.get("stufe")):
                aus.pop(sha, None)
            elif (z.get("ereignis") == "fehler" or z.get("status") == "fehler") and ist_kaputt(z.get("stufe"), z.get("grund")):
                aus[sha] = (str(z.get("stufe") or ""), str(z.get("grund") or ""))
    return aus


def _queue_zeilen(queue, zustand: str) -> list[tuple[str, str, str]]:
    if not queue or not Path(queue).is_file():
        return []
    try:
        con = auftrag.oeffne_lesend(queue)
        try:
            return [(s, g or "", st or "") for s, g, st in con.execute("SELECT sha, grund, stufe FROM posten WHERE zustand = ? ORDER BY sha", (zustand,))]
        finally:
            con.close()
    except sqlite3.Error:
        return []


def _kaputt(spuren: dict[str, _Spur], journal, queue) -> dict:
    gefunden = dict(_journal_kaputt(journal))
    for sha, grund, stufe in _queue_zeilen(queue, "fehler"):
        if ist_kaputt(stufe, grund):
            gefunden.setdefault(sha, (stufe, grund))
    liste = []
    for sha in sorted(gefunden):
        s = spuren.get(sha)
        liste.append({"sha": sha, "mid": sha[:16], "stufe": gefunden[sha][0], "grund": gefunden[sha][1], "titel": s.titel if s else None,
                      "pfad": s.pfad if s else None})
    return {"anzahl": len(liste), "liste": liste}


# --- missing details ----------------------------------------------------------------------------------------------------------------------

def _aus_analyse(analyse, mid: str) -> dict:
    """What the analysis store knows for a track: the key and a tempo from its beat map (first to last beat)."""
    try:
        m = json.loads((Path(analyse) / mid / "material.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return {}
    if not isinstance(m, dict):
        return {}
    aus: dict = {}
    t = m.get("tonart")
    if isinstance(t, dict) and isinstance(t.get("camelot"), str) and t["camelot"].strip():
        aus["camelot"] = t["camelot"].strip()
    karte = m.get("tempo_karte_quelle")
    try:
        if isinstance(karte, list) and len(karte) >= 2 and karte[-1][0] > karte[0][0] and karte[-1][1] > karte[0][1]:
            aus["bpm"] = round(60.0 * (karte[-1][1] - karte[0][1]) / (karte[-1][0] - karte[0][0]), 2)
    except (TypeError, IndexError):
        pass
    return aus


def _fehlt(s: _Spur) -> list[str]:
    aus = [f for f in ANGABEN if f not in s.angaben]
    if "bpm" in s.angaben:
        try:
            if float(s.angaben["bpm"].replace(",", ".")) <= 0:
                aus.append("bpm")
        except ValueError:
            aus.append("bpm")
    return [f for f in ANGABEN if f in aus]


def _ohne_angaben(spuren: list[_Spur], analyse) -> dict:
    z = {f: 0 for f in ANGABEN}
    z.update({"tracks": 0, "bpm_aus_analyse": 0, "camelot_aus_analyse": 0})
    liste = []
    for s in spuren:
        fehlt = _fehlt(s)
        if not fehlt:
            continue
        z["tracks"] += 1
        for f in fehlt:
            z[f] += 1
        wissen = _aus_analyse(analyse, s.mid) if analyse and ({"bpm", "camelot"} & set(fehlt)) else {}
        liefert = {k: v for k, v in wissen.items() if k in fehlt}
        z["bpm_aus_analyse"] += "bpm" in liefert
        z["camelot_aus_analyse"] += "camelot" in liefert
        liste.append({"sha": s.sha, "mid": s.mid, "titel": s.titel, "pfad": s.pfad, "fehlt": fehlt, "analyse": liefert})
    return {**z, "liste": liste}


# --- unreachable, excluded ----------------------------------------------------------------------------------------------------------------

def _unerreichbar(spuren: list[_Spur]) -> dict:
    liste = []
    orte = 0
    for s in spuren:
        orte += sum(1 for _, _, e in s.orte if e != 1)
        if s.orte and not s.da:
            liste.append({"sha": s.sha, "mid": s.mid, "titel": s.titel, "pfade": [p for p, _, _ in s.orte], "wurzel": s.orte[0][1]})
    return {"tracks": len(liste), "orte": orte, "nur_fremder_host": sum(1 for s in spuren if s.fremd), "liste": liste}


def _ausgeschlossen(spuren: dict[str, _Spur], pruefung: Filter | None, queue) -> dict:
    if pruefung is not None:
        urteile = pruefung.urteile(sorted(spuren)) if spuren else {}
        roh = [(sha, u.grund or "", u.pfad) for sha, u in urteile.items() if u.zustand == "ausgeschlossen"]
        quelle = "regeln"
    else:
        roh = [(sha, grund, "") for sha, grund, _ in _queue_zeilen(queue, "ausgeschlossen")]
        quelle = "auftrag" if queue and Path(queue).is_file() else "keine"
    gruende: dict[str, int] = {}
    liste = []
    for sha, grund, pfad in sorted(roh):
        gruende[grund] = gruende.get(grund, 0) + 1
        s = spuren.get(sha)
        liste.append({"sha": sha, "mid": sha[:16], "grund": grund, "titel": s.titel if s else None, "pfad": pfad or (s.pfad if s else None)})
    return {"quelle": quelle, "anzahl": len(liste), "gruende": gruende, "liste": liste}


# --- the report ---------------------------------------------------------------------------------------------------------------------------

def bericht(db, *, host: str | None = None, analyse=None, journal=None, auftrag_db=None, filter: Filter | None = None) -> dict:
    """The care report of the tracks of the media library file `db` (read only). `filter` (root rules) decides the excluded class, else the queue
    file `auftrag_db`; `journal` and `auftrag_db` feed the broken class; `analyse` is the analysis store for the details it could supply."""
    alle = _lade(db, host or socket.gethostname())
    spuren = list(alle.values())
    b = {"tracks": len(spuren), "gleiche_datei": _gleiche_datei(spuren), "gleicher_klang": _gleicher_klang(spuren), "fassungen": _fassungen(spuren),
         "kaputt": _kaputt(alle, journal, auftrag_db), "ohne_angaben": _ohne_angaben(spuren, analyse), "unerreichbar": _unerreichbar(spuren),
         "ausgeschlossen": _ausgeschlossen(alle, filter, auftrag_db),
         "wurzeln": sorted({w for sp in spuren for _p, w, _e in sp.orte if w})}
    b["zahlen"] = {"gleiche_datei": b["gleiche_datei"]["inhalte"], "gleicher_klang": b["gleicher_klang"]["gruppen"], "fassungen": b["fassungen"]["werke"],
                   "kaputt": b["kaputt"]["anzahl"], "ohne_angaben": b["ohne_angaben"]["tracks"], "unerreichbar": b["unerreichbar"]["tracks"],
                   "ausgeschlossen": b["ausgeschlossen"]["anzahl"]}
    return b


def begrenze(b: dict, n: int) -> dict:
    """The report with every list cut to `n` entries; the counts stay."""
    aus = json.loads(json.dumps(b))
    for k in ("liste", "baumpaare", "einzeln"):
        for klasse in KLASSEN:
            if isinstance(aus.get(klasse), dict) and isinstance(aus[klasse].get(k), list):
                aus[klasse][k] = aus[klasse][k][:n]
    return aus


_PFAD_FELDER = frozenset({"pfad", "pfade", "a", "b", "wurzel", "wurzel_a", "wurzel_b"})
_PFAD_IM_TEXT = re.compile(r"""(['"])(/[^'"]*)\1|(?<![\w/.])((?:/[^\s'"/]+)+)""")


def kurz_pfad(pfad: str, wurzeln) -> str:
    """A path as the page may show it: the name of the root it lies below and the rest (`Musik/Techno/a.mp3`), never the folders above the root.
    The longest matching root counts; a path below no known root is cut to its file name."""
    p = pfad.rstrip("/") or pfad
    beste = None
    for w in wurzeln or []:
        w = w.rstrip("/")
        if w and (p == w or p.startswith(w + "/")) and (beste is None or len(w) > len(beste)):
            beste = w
    if beste is None:
        return PurePosixPath(p).name
    return PurePosixPath(beste).name + p[len(beste):]


def _ohne_pfade(text: str) -> str:
    """Absolute paths inside a text (an error line) cut to their file names."""
    def ersatz(m):
        return m.group(1) + PurePosixPath(m.group(2)).name + m.group(1) if m.group(1) else PurePosixPath(m.group(3)).name
    return _PFAD_IM_TEXT.sub(ersatz, text)


def _kuerze(x, wurzeln, feld: str | None = None):
    if isinstance(x, str):
        return kurz_pfad(x, wurzeln) if feld in _PFAD_FELDER and x.startswith("/") else _ohne_pfade(x)
    if isinstance(x, list):
        return [_kuerze(v, wurzeln, feld) for v in x]
    if isinstance(x, dict):
        return {k: _kuerze(v, wurzeln, k) for k, v in x.items()}
    return x


def kurz_bericht(b: dict, n: int) -> dict:
    """The report as the library health panel gets it: every list cut to `n` entries (the counts stay), every path shortened to the root name and
    below, the list of roots itself left out. Nothing in it names a folder above a root."""
    wurzeln = b.get("wurzeln", [])
    return _kuerze({k: v for k, v in begrenze(b, n).items() if k != "wurzeln"}, wurzeln)


def zeilen(b: dict, n: int = 3) -> list[str]:
    """A short text: one line per class, then up to `n` examples of each."""
    g, k, f, ka, o, u, a = (b[c] for c in KLASSEN)
    z = [f"tracks: {b['tracks']}",
         f"gleiche_datei: {g['inhalte']} contents at several paths, {len(g['baumpaare'])} mirrored folder pairs, {len(g['einzeln'])} single",
         f"gleicher_klang: {k['gruppen']} groups, {k['dateien']} files with the same audio",
         f"fassungen: {f['werke']} works with different audio ({f['werke_mit_mehreren_objekten']} works with more than one object)",
         f"kaputt: {ka['anzahl']} broken files",
         f"ohne_angaben: {o['tracks']} tracks (title {o['titel']}, artist {o['kuenstler']}, bpm {o['bpm']}, key {o['camelot']}; "
         f"analysis can supply bpm {o['bpm_aus_analyse']}, key {o['camelot_aus_analyse']})",
         f"unerreichbar: {u['tracks']} tracks, {u['orte']} locations ({u['nur_fremder_host']} only on another host)",
         f"ausgeschlossen: {a['anzahl']} tracks " + ", ".join(f"{g_} {c}" for g_, c in sorted(a["gruende"].items())) + f" (from {a['quelle']})"]
    for p in g["baumpaare"][:n]:
        z.append(f"  tree pair: {p['a']} <-> {p['b']} ({p['dateien']} files)")
    for e in k["liste"][:n]:
        z.append(f"  same audio x{len(e['mitglieder'])}: keep {e['behalten'][:16]}")
    for e in ka["liste"][:n]:
        z.append(f"  broken: {e['mid']} {e['stufe']} {e['grund']}"[:180])
    return z


# --- readiness index ----------------------------------------------------------------------------------------------------------------------

_NAME = re.compile(r"^[a-z_]+$")


def _ddl(liste) -> str:
    """The table. `vollstaendig` is a generated column: every night stage of the list is in `stufen` with exactly its current version. The text is
    part of the cache's identity: another stage list or version gives another text, and `Index` then drops the table."""
    bedingungen = []
    for s in liste:
        if s.nacht and s.name != "render":
            if not _NAME.match(s.name) or "'" in str(s.version):
                raise ValueError(f"stage {s.name!r} cannot go into the index definition")
            bedingungen.append(f"COALESCE(json_extract(stufen, '$.{s.name}') = '{s.version}', 0)")
    return ("CREATE TABLE bereit(sha TEXT PRIMARY KEY, stufen TEXT NOT NULL, kaputt INTEGER NOT NULL DEFAULT 0, geaendert TEXT NOT NULL, "
            f"vollstaendig INTEGER GENERATED ALWAYS AS ({' AND '.join(bedingungen) or '0'}) VIRTUAL)")


def _glatt(text: str | None) -> str:
    return " ".join((text or "").split())


class Index:
    """The table `bereit(sha PRIMARY KEY, stufen TEXT /* json name -> version */, kaputt INTEGER, geaendert TEXT)` in the queue file, indexed on `kaputt`
    and on the generated column `vollstaendig`. A row exists while a track has a stage done or is marked broken. Every call opens its own connection
    (WAL, busy timeout) like the queue itself. `liste` decides what `vollstaendig` means (default: the night stages); with `liste=None` an existing
    table is used as it is. `neu_angelegt` says the table was made or dropped and made again on opening: it is empty and `index_neu` fills it."""

    def __init__(self, pfad, liste=...):
        self.pfad = Path(pfad)
        self.pfad.parent.mkdir(parents=True, exist_ok=True)
        self.neu_angelegt = False
        ddl = _ddl(_stufen.nacht_stufen() if liste is ... or liste is None else liste)
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                alt = con.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bereit'").fetchone()
                if alt is None or (liste is not None and _glatt(alt[0]) != _glatt(ddl)):
                    con.execute("DROP TABLE IF EXISTS bereit")
                    con.execute(ddl)
                    con.execute("CREATE INDEX bereit_kaputt ON bereit(kaputt)")
                    con.execute("CREATE INDEX bereit_vollstaendig ON bereit(vollstaendig)")
                    self.neu_angelegt = True
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()

    def _con(self) -> sqlite3.Connection:
        con = sqlite3.connect(self.pfad, timeout=60, isolation_level=None)
        con.execute("PRAGMA busy_timeout=60000")
        return con

    def setze(self, sha: str, stufen: dict, kaputt: bool | None = None) -> None:
        """Writes the row of a track. `kaputt` None keeps the mark the row has, True or False sets it. A track with nothing done that is not broken
        has no row."""
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                alt = con.execute("SELECT kaputt FROM bereit WHERE sha = ?", (sha,)).fetchone()
                k = int(bool(alt[0]) if kaputt is None and alt else bool(kaputt))
                if not stufen and not k:
                    con.execute("DELETE FROM bereit WHERE sha = ?", (sha,))
                else:
                    con.execute("INSERT OR REPLACE INTO bereit(sha, stufen, kaputt, geaendert) VALUES(?,?,?,?)",
                                (sha, json.dumps(stufen, sort_keys=True), k, auftrag.jetzt()))
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()

    def ersetze_alle(self, zeilen: dict) -> None:
        """All rows at once, in one transaction: `zeilen` maps a sha to (stufen, kaputt); the rows of other tracks go."""
        t = auftrag.jetzt()
        con = self._con()
        try:
            con.execute("BEGIN IMMEDIATE")
            try:
                con.execute("DELETE FROM bereit")
                con.executemany("INSERT INTO bereit(sha, stufen, kaputt, geaendert) VALUES(?,?,?,?)",
                                [(sha, json.dumps(st, sort_keys=True), int(bool(k)), t) for sha, (st, k) in sorted(zeilen.items()) if st or k])
                con.execute("COMMIT")
            except BaseException:
                con.execute("ROLLBACK")
                raise
        finally:
            con.close()

    def lies(self, shas) -> dict[str, dict]:
        """The rows of these tracks (a sha or a 16 character material id each), keyed by what was asked: `{stufen, vollstaendig, kaputt}`. A track without
        a row is not in the answer."""
        aus: dict[str, dict] = {}
        con = self._con()
        try:
            for roh in dict.fromkeys(shas):
                if len(roh) == 64:
                    zeilen = con.execute("SELECT sha, stufen, kaputt, vollstaendig FROM bereit WHERE sha = ?", (roh,)).fetchall()
                else:        # a material id: a range over the primary key, hex digits only
                    zeilen = con.execute("SELECT sha, stufen, kaputt, vollstaendig FROM bereit WHERE sha >= ? AND sha < ? LIMIT 1", (roh, roh + "g")).fetchall()
                if zeilen:
                    _sha, st, k, v = zeilen[0]
                    aus[roh] = {"stufen": json.loads(st), "vollstaendig": bool(v), "kaputt": bool(k)}
        finally:
            con.close()
        return aus

    def alle(self) -> dict[str, tuple[dict, bool]]:
        con = self._con()
        try:
            return {sha: (json.loads(st), bool(k)) for sha, st, k in con.execute("SELECT sha, stufen, kaputt FROM bereit ORDER BY sha")}
        finally:
            con.close()

    def zaehle(self) -> dict[str, int]:
        con = self._con()
        try:
            z, v, k = con.execute("SELECT COUNT(*), COALESCE(SUM(vollstaendig), 0), COALESCE(SUM(kaputt), 0) FROM bereit").fetchone()
        finally:
            con.close()
        return {"zeilen": z, "vollstaendig": v, "kaputt": k}


def bewerte(sha: str, pfad: str, ctx, liste=None) -> dict[str, str]:
    """The stages of one track that are done now, with their versions, read from the stores (a stage whose check raises counts as not done)."""
    aus: dict[str, str] = {}
    for s in (_stufen.STUFEN if liste is None else liste):
        try:
            if s.fertig(sha, pfad, ctx):
                aus[s.name] = str(s.version)
        except Exception:
            pass
    return aus


def index_neu(auftrag_db, ctx, *, liste=None, journal=None, db=None, host: str | None = None) -> dict:
    """Rebuilds every row from the stores: the tracks are those of the queue and, when the media library file `db` is given, its tracks of this host;
    `kaputt` is the care report's rule (a failed queue row or a journal line that names a broken file). The queue file's other tables stay as they are.
    Answers the counts of the new index."""
    queue = Path(auftrag_db)
    liste = _stufen.STUFEN if liste is None else tuple(liste)
    tracks: dict[str, str] = {}
    if db is not None:
        for sha, s in _lade(db, host or socket.gethostname()).items():
            tracks[sha] = (s.da or [s.pfad or ""])[0] or ""
    kaputt: dict[str, tuple[str, str]] = dict(_journal_kaputt(journal))
    if queue.is_file():
        con = auftrag.oeffne_lesend(queue)
        try:
            for sha, pfad, zustand, grund, stufe in con.execute("SELECT sha, pfad, zustand, grund, stufe FROM posten ORDER BY sha"):
                tracks[sha] = pfad or tracks.get(sha, "")
                if zustand == "fehler" and ist_kaputt(stufe, grund):
                    kaputt.setdefault(sha, (stufe or "", grund or ""))
        finally:
            con.close()
    zeilen = {sha: (bewerte(sha, pfad, ctx, liste), sha in kaputt) for sha, pfad in tracks.items()}
    zeilen = {sha: z for sha, z in zeilen.items() if z[0] or z[1]}     # a journal line of a track that is no longer known adds no row
    ix = Index(queue, liste=liste)
    ix.ersetze_alle(zeilen)
    return {**ix.zaehle(), "bibliothek": db is not None, "tracks": len(tracks)}


# --- command line -------------------------------------------------------------------------------------------------------------------------

class _Parser(argparse.ArgumentParser):
    def error(self, message):
        print(f"vorbereitung pflege: {message}", file=sys.stderr)
        raise SystemExit(2)


def _parser() -> argparse.ArgumentParser:
    p = _Parser(prog="python3 -m vorbereitung pflege", description="Library care: `bericht` writes nothing, `index neu` rebuilds the readiness index "
                "in the queue file from the stores, `index stand` counts it.")
    p.add_argument("befehl", choices=["bericht", "index"])
    p.add_argument("aktion", nargs="?", help="with `index`: neu or stand")
    p.add_argument("--ohne-bibliothek", action="store_true", help="index neu: take the tracks of the queue only, not those of the media library")
    p.add_argument("--json", action="store_true", help="print the whole report as one JSON object")
    p.add_argument("--max", type=int, metavar="N", help="cut every list to N entries (text mode: examples per class, default 3)")
    p.add_argument("--kurz", action="store_true", help="with --json: the report for the page: paths shortened to the root name, no list of roots")
    p.add_argument("--db", help="the media library file (default: the storage table)")
    p.add_argument("--quellen", help="quellen.toml for the root rules (default: the one the media library tools find)")
    p.add_argument("--host", help="the host whose files count (default: this host)")
    p.add_argument("--analyse", help="the analysis store (default: the storage table)")
    p.add_argument("--journal", help="the run journal (default: the state folder's)")
    p.add_argument("--auftrag", help="the queue file (default: the state folder's)")
    p.add_argument("--ohne-regeln", action="store_true", help="do not resolve the root rules: the excluded class comes from the queue rows")
    return p


def _index_cli(a, env) -> int:
    from . import paths as pfade
    d = pfade.dateien(None, env)
    queue = Path(a.auftrag or d["auftrag"])
    if a.aktion == "stand":
        print(json.dumps(Index(queue, liste=None).zaehle()))
        return 0
    if a.aktion != "neu":
        print("vorbereitung pflege: index needs `neu` or `stand`", file=sys.stderr)
        return 2
    import ablage
    db = None if a.ohne_bibliothek else (a.db or str(ablage.fest("mediathek", env)))
    if db is not None and not Path(db).is_file():
        print(f"vorbereitung pflege: no media library at {Path(db).name}: only the queue's tracks are taken", file=sys.stderr)
        db = None
    try:
        r = index_neu(queue, _stufen.Kontext.vorgabe(None, env), journal=a.journal or d["journal"], db=db, host=a.host)
    except BibliothekFehler as e:
        print(f"vorbereitung pflege: media library: {e}", file=sys.stderr)
        return 3
    print(json.dumps(r))
    return 0


def cli(argv: list[str], env=None) -> int:
    """Exit: 0 report printed or index done, 2 usage, 3 media library unreadable."""
    try:
        a = _parser().parse_args(argv)
    except SystemExit as e:
        return int(e.code or 0)
    if a.befehl == "index":
        return _index_cli(a, env)
    if a.aktion:
        print("vorbereitung pflege: bericht takes no further word", file=sys.stderr)
        return 2
    import ablage
    from . import paths as pfade
    db = a.db or str(ablage.fest("mediathek"))
    d = pfade.dateien()
    pruefung = None
    if not a.ohne_regeln:
        try:
            pruefung = Filter(db, auftrag.lade_regeln(a.quellen), host=a.host)
        except RegelFehler as e:
            print(f"vorbereitung pflege: the root rules are not available, excluded tracks are read from the queue: {e}", file=sys.stderr)
    try:
        b = bericht(db, host=a.host, analyse=a.analyse or str(ablage.fest("analyse")), journal=a.journal or d["journal"], auftrag_db=a.auftrag or d["auftrag"],
                    filter=pruefung)
    except BibliothekFehler as e:
        print(f"vorbereitung pflege: media library: {e}", file=sys.stderr)
        return 3
    if a.json and a.kurz:
        print(json.dumps(kurz_bericht(b, a.max if a.max is not None else 50), ensure_ascii=False))
    elif a.json:
        print(json.dumps(begrenze(b, a.max) if a.max is not None else b, ensure_ascii=False))
    else:
        print("\n".join(zeilen(b, a.max if a.max is not None else 3)))
    return 0
