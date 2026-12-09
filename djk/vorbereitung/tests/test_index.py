"""Readiness index (library plan task 20): the table `bereit` in the queue file, kept by the runner after each stage and rebuilt from the stores.

The index is a cache, never the truth: `index neu` gives the same rows as the runner's incremental updates, a changed stage list or producer version drops it,
and a failing index write never stops the run."""
import json
import os
import sqlite3
import sys
from functools import partial
from pathlib import Path

import pytest

from vorbereitung import job as auftrag, kind, run as lauf, paths as pfade, pflege, quiet as ruhe, stages as stufen

DJK = Path(__file__).resolve().parents[2]
PY = sys.executable

STUB = r'''
import os, sys
name, sha, d, modus = sys.argv[1:5]
if modus == "fehl":
    sys.stderr.write("RuntimeError: broken " + name + "\n")
    sys.exit(2)
if modus == "dekodierfehler":
    sys.stderr.write("decode_fehler: 14\n")
    sys.exit(1)
os.makedirs(os.path.join(d, "fertig"), exist_ok=True)
open(os.path.join(d, "fertig", name + "-" + sha), "w").close()
'''


def _sha(n: int) -> str:
    return f"{n:064x}"


def _stufe(d: Path, name: str, braucht=(), version="1", **modi) -> stufen.Stufe:
    """A stage whose command is the stub: `modi` maps a sha to "fehl" or "dekodierfehler"."""
    def fertig(sha, pfad, ctx):
        return (d / "fertig" / f"{name}-{sha}").exists()

    def befehl(sha, pfad, ctx):
        return [PY, "-c", STUB, name, sha, str(d), modi.get(sha, "ok")]
    return stufen.Stufe(name, version, True, 1.0, tuple(braucht), fertig, befehl, 256)


def _liste(d: Path, **modi_je_stufe) -> tuple[stufen.Stufe, ...]:
    return (_stufe(d, "pruefen", **modi_je_stufe.get("pruefen", {})), _stufe(d, "analyse", ("pruefen",), **modi_je_stufe.get("analyse", {})),
            _stufe(d, "inhalt", ("analyse",), **modi_je_stufe.get("inhalt", {})))


def _ctx(tmp: Path) -> stufen.Kontext:
    return stufen.Kontext(analyse=tmp / "analyse", inhalt=tmp / "inhalt", cdj_welle=tmp / "cdj", seite_welle=tmp / "seite", sicherung=tmp / "sicherung",
                          python=PY, djk=DJK)


def _warteschlange(tmp: Path, n: int) -> list[str]:
    q = auftrag.Auftrag(tmp / "zustand" / pfade.AUFTRAG)
    shas = [_sha(i + 1) for i in range(n)]
    q.fuege_hinzu(shas, "bestand")
    (tmp / "audio").mkdir(exist_ok=True)
    con = sqlite3.connect(q.pfad)
    for i, s in enumerate(shas):
        f = tmp / "audio" / f"Tänzer's #{i + 1}.mp3"
        f.write_bytes(b"x")
        con.execute("UPDATE posten SET pfad = ? WHERE sha = ?", (str(f), s))
    con.commit()
    con.close()
    return shas


def _lauf(tmp: Path, liste, **kw) -> lauf.Lauf:
    kw.setdefault("starte", partial(kind.starte, modus="einfach", takt_s=0.2))
    kw.setdefault("ruhe", lambda: ruhe.Urteil(True, ""))
    kw.setdefault("takt_s", 0.2)
    kw.setdefault("scheibe", lambda: None)
    kw.setdefault("streuner", lambda: 0)
    kw.setdefault("laeufer", None)
    kw.setdefault("index_liste", tuple(liste))
    return lauf.Lauf(tmp / "zustand", _ctx(tmp), liste=tuple(liste), **kw)


def _zeilen(tmp: Path) -> dict:
    """The rows of the index without the time stamp, for comparisons."""
    return {sha: z for sha, z in pflege.Index(tmp / "zustand" / pfade.AUFTRAG, liste=None).alle().items()}


# --- the table -------------------------------------------------------------------------------------------------------------------------

def test_a_row_with_nothing_done_and_nothing_broken_is_not_kept(tmp_path):
    i = pflege.Index(tmp_path / "q.sqlite")
    i.setze(_sha(1), {"analyse": "1"}, False)
    assert list(i.alle()) == [_sha(1)]
    i.setze(_sha(1), {}, False)
    assert i.alle() == {}
    i.setze(_sha(2), {}, True)                              # broken: kept although nothing is done
    assert i.alle()[_sha(2)] == ({}, True)


def test_kaputt_none_keeps_the_mark_and_false_clears_it(tmp_path):
    i = pflege.Index(tmp_path / "q.sqlite")
    i.setze(_sha(1), {"pruefen": "1"}, True)
    i.setze(_sha(1), {"pruefen": "1", "analyse": "1"}, None)
    assert i.alle()[_sha(1)][1] is True
    i.setze(_sha(1), {"pruefen": "1", "analyse": "1"}, False)
    assert i.alle()[_sha(1)][1] is False


def test_complete_means_every_night_stage_at_its_current_version(tmp_path):
    alle = {s.name: s.version for s in stufen.nacht_stufen()}
    i = pflege.Index(tmp_path / "q.sqlite")
    i.setze(_sha(1), alle, False)
    i.setze(_sha(2), {k: v for k, v in alle.items() if k != "inhalt"}, False)
    i.setze(_sha(3), {**alle, "analyse": "0"}, False)       # an older producer version is not done
    i.setze(_sha(4), {**alle, "render": "1", "eins": "1"}, False)   # stages that run on demand do not count either way
    got = i.lies([_sha(n) for n in (1, 2, 3, 4, 5)])
    assert {s: z["vollstaendig"] for s, z in got.items()} == {_sha(1): True, _sha(2): False, _sha(3): False, _sha(4): True}
    assert _sha(5) not in got
    assert i.zaehle() == {"zeilen": 4, "vollstaendig": 2, "kaputt": 0}


def test_the_filters_are_served_by_indexes(tmp_path):
    i = pflege.Index(tmp_path / "q.sqlite")
    con = sqlite3.connect(i.pfad)
    try:
        for q, name in (("SELECT sha FROM bereit WHERE kaputt = 1", "bereit_kaputt"), ("SELECT sha FROM bereit WHERE vollstaendig = 1", "bereit_vollstaendig")):
            plan = " ".join(str(r) for r in con.execute("EXPLAIN QUERY PLAN " + q))
            assert name in plan, plan
    finally:
        con.close()


def test_a_changed_stage_list_drops_the_cache(tmp_path):
    a = (stufen.Stufe("analyse", "1", True, 1.0, (), lambda *x: False, lambda *x: [], 1),)
    b = (stufen.Stufe("analyse", "2", True, 1.0, (), lambda *x: False, lambda *x: [], 1),)
    i = pflege.Index(tmp_path / "q.sqlite", liste=a)
    assert i.neu_angelegt
    i.setze(_sha(1), {"analyse": "1"}, False)
    j = pflege.Index(tmp_path / "q.sqlite", liste=a)
    assert not j.neu_angelegt and list(j.alle()) == [_sha(1)]
    k = pflege.Index(tmp_path / "q.sqlite", liste=b)         # the producer version rose: the rows say nothing any more
    assert k.neu_angelegt and k.alle() == {}


def test_the_queue_tables_are_not_touched_by_the_index(tmp_path):
    q = auftrag.Auftrag(tmp_path / "q.sqlite")
    q.fuege_hinzu([_sha(1)], "jetzt")
    pflege.Index(tmp_path / "q.sqlite").setze(_sha(1), {"analyse": "1"}, False)
    assert q.zeile(_sha(1)).zustand == "offen" and q.zaehle()["offen"] == 1


# --- what a track has, read from the stores ----------------------------------------------------------------------------------------------

def test_bewerte_reads_the_stores_and_ignores_a_stage_that_raises(tmp_path):
    d = tmp_path / "stub"
    (d / "fertig").mkdir(parents=True)
    (d / "fertig" / f"pruefen-{_sha(1)}").write_text("")

    def kaputt(sha, pfad, ctx):
        raise OSError("store gone")
    liste = _liste(d) + (stufen.Stufe("welle_cue", "1", True, 1.0, (), kaputt, lambda *x: [], 1),)
    assert pflege.bewerte(_sha(1), "x.mp3", _ctx(tmp_path), liste) == {"pruefen": "1"}


# --- the runner keeps it up to date ------------------------------------------------------------------------------------------------------

def _lauf_mit_fehlern(tmp_path):
    d = tmp_path / "stub"
    d.mkdir()
    shas = _warteschlange(tmp_path, 4)
    liste = _liste(d, analyse={shas[1]: "fehl"}, pruefen={shas[2]: "dekodierfehler"})
    l = _lauf(tmp_path, liste, max_tracks=3)
    assert l.laufe() == 0
    return shas, liste


def test_the_runner_writes_a_row_after_each_stage(tmp_path):
    shas, liste = _lauf_mit_fehlern(tmp_path)
    z = _zeilen(tmp_path)
    assert z[shas[0]] == ({"pruefen": "1", "analyse": "1", "inhalt": "1"}, False)       # prepared
    assert z[shas[1]] == ({"pruefen": "1"}, False)                                       # analysis failed with a code error: not a broken file
    assert z[shas[2]] == ({}, True)                                                      # the check failed: a broken file, kept although nothing is done
    assert shas[3] not in z                                                              # never taken


def test_a_stage_done_later_updates_the_same_row(tmp_path):
    d = tmp_path / "stub"
    d.mkdir()
    shas = _warteschlange(tmp_path, 1)
    _lauf(tmp_path, _liste(d, analyse={shas[0]: "fehl"})).laufe()
    assert _zeilen(tmp_path)[shas[0]][0] == {"pruefen": "1"}
    auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).fuege_hinzu(shas, "jetzt", neu=True)
    assert _lauf(tmp_path, _liste(d)).laufe() == 0
    assert _zeilen(tmp_path)[shas[0]] == ({"pruefen": "1", "analyse": "1", "inhalt": "1"}, False)


def test_rebuild_gives_the_state_the_runner_kept(tmp_path):
    shas, liste = _lauf_mit_fehlern(tmp_path)
    vorher = _zeilen(tmp_path)
    o = tmp_path / "zustand"
    r = pflege.index_neu(o / pfade.AUFTRAG, _ctx(tmp_path), liste=liste, journal=o / pfade.JOURNAL)
    assert _zeilen(tmp_path) == vorher
    assert r["zeilen"] == 3 and r["kaputt"] == 1


def test_rebuild_repairs_a_wrong_or_lost_index_from_the_stores(tmp_path):
    shas, liste = _lauf_mit_fehlern(tmp_path)
    vorher = _zeilen(tmp_path)
    o = tmp_path / "zustand"
    i = pflege.Index(o / pfade.AUFTRAG, liste=None)
    i.setze(shas[0], {"pruefen": "1"}, True)                 # wrong
    i.setze(_sha(99), {"analyse": "1"}, False)              # a track the stores do not know
    pflege.index_neu(o / pfade.AUFTRAG, _ctx(tmp_path), liste=liste, journal=o / pfade.JOURNAL)
    assert _zeilen(tmp_path) == vorher


def test_rebuild_also_covers_tracks_of_the_library_that_are_not_in_the_queue(tmp_path):
    from test_pflege import HOST, _bib, _sha as _bsha
    d = tmp_path / "stub"
    (d / "fertig").mkdir(parents=True)
    sha = _bsha(5)
    (d / "fertig" / f"pruefen-{sha}").write_text("")
    db = _bib(tmp_path / "bib.sqlite", [{"n": 5}, {"n": 6}])
    auftrag.Auftrag(tmp_path / "q.sqlite")
    r = pflege.index_neu(tmp_path / "q.sqlite", _ctx(tmp_path), liste=_liste(d), db=db, host=HOST)
    assert r["zeilen"] == 1
    assert pflege.Index(tmp_path / "q.sqlite", liste=None).alle() == {sha: ({"pruefen": "1"}, False)}


def test_a_failing_index_write_does_not_stop_the_run(tmp_path, monkeypatch):
    d = tmp_path / "stub"
    d.mkdir()
    shas = _warteschlange(tmp_path, 2)

    def boese(self, *a, **k):
        raise sqlite3.OperationalError("disk I/O error")
    monkeypatch.setattr(pflege.Index, "setze", boese)
    assert _lauf(tmp_path, _liste(d)).laufe() == 0
    z = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zaehle()
    assert z["fertig"] == 2
    journal = [json.loads(x) for x in (tmp_path / "zustand" / pfade.JOURNAL).read_text().splitlines()]
    assert sum(1 for x in journal if x.get("ereignis") == "index_fehler") == 1      # said once, not per stage


def test_the_runner_can_leave_the_index_alone(tmp_path):
    d = tmp_path / "stub"
    d.mkdir()
    _warteschlange(tmp_path, 1)
    assert _lauf(tmp_path, _liste(d), index=False).laufe() == 0
    con = sqlite3.connect(tmp_path / "zustand" / pfade.AUFTRAG)
    assert con.execute("SELECT name FROM sqlite_master WHERE name = 'bereit'").fetchall() == []
    con.close()


# --- command line --------------------------------------------------------------------------------------------------------------------------

def test_cli_index_neu_and_stand(tmp_path, capsys):
    o = tmp_path / "zustand"
    q = auftrag.Auftrag(o / pfade.AUFTRAG)
    q.fuege_hinzu([_sha(1)], "jetzt")
    env = {**os.environ, "CYPHERDJ_VORBEREITUNG": str(o), "CYPHERDJ_ANALYSE": str(tmp_path / "analyse"), "CYPHERDJ_INHALT": str(tmp_path / "inhalt")}
    assert pflege.cli(["index", "neu", "--auftrag", str(o / pfade.AUFTRAG), "--journal", str(o / pfade.JOURNAL), "--ohne-bibliothek"], env=env) == 0
    antwort = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert set(antwort) >= {"zeilen", "vollstaendig", "kaputt"}
    assert pflege.cli(["index", "stand", "--auftrag", str(o / pfade.AUFTRAG)], env=env) == 0
    assert json.loads(capsys.readouterr().out.strip().splitlines()[-1])["zeilen"] == antwort["zeilen"]
    assert pflege.cli(["index", "nichts"], env=env) == 2
