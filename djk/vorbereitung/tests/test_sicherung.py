"""The two safeguards of the runner after the incident of 2026-12-09 (9 448 tracks booked as `fehler` in one night).

What happened: the live checkout was pulled while the night run worked. The runner still held stage `pruefen` of version 1 in memory, the freshly started
children wrote records of version 2, so `fertig` never found "its" version: reason `kein_ergebnis`, two attempts, track `fehler`, in half a second, again
and again. Safeguard 1 (code fingerprint) stops the runner when its own code changed on disk; safeguard 2 (series brake) stops it when N tracks in a row
fail alike in the same stage for a reason that is no finding about the file. Fake stages and fake children only, a synthetic state folder."""
import dataclasses
import datetime
import json
import os
import signal
import sqlite3
import subprocess
import sys
import threading
from pathlib import Path

import pytest

from test_run import Schalter, _ctx, _journal, _lauf, _posten, _sha, _stand, _warte_bis, _zustaende
from vorbereitung import job as auftrag, kind, run as lauf, paths as pfade, pflege, sicherung, stages as stufen

PY = sys.executable

# a child that writes a record of the version it was started with: the runner's `fertig` accepts one version only
KIND = r'''
import os, sys, time
d, sha, dauer = sys.argv[1:4]
try:
    version = open(os.path.join(d, "version")).read()      # "the code on disk" at the moment the child starts
except OSError:
    version = "1"
time.sleep(float(dauer))
os.makedirs(os.path.join(d, "fertig"), exist_ok=True)
with open(os.path.join(d, "fertig", "pruefen-" + sha), "w") as f:
    f.write(version)
'''
# a child that fails with a fixed reason line
FEHL = r'''
import sys
sys.stderr.write(sys.argv[1] + "\n")
sys.exit(1)
'''


@pytest.fixture
def d(tmp_path):
    (tmp_path / "stub").mkdir()
    return tmp_path / "stub"


def versions_stufe(d: Path, im_laeufer: str, dauer: float = 0.0) -> stufen.Stufe:
    """Stage `pruefen` as the incident had it: the runner expects version `im_laeufer`, the child writes the version found in `d/version` when it starts
    (default "1"): the version of the code on disk."""
    def fertig(sha, pfad, ctx):
        p = d / "fertig" / f"pruefen-{sha}"
        return p.is_file() and p.read_text() == im_laeufer

    def befehl(sha, pfad, ctx):
        return [PY, "-c", KIND, str(d), sha, str(dauer)]

    return stufen.Stufe("pruefen", im_laeufer, True, 1.0, (), fertig, befehl, 256)


def fehl_stufe(d: Path, grund_von, name="pruefen") -> stufen.Stufe:
    """A stage that never gets done; `grund_von(sha)` is the one reason line its child writes."""
    return stufen.Stufe(name, "1", True, 1.0, (), lambda sha, pfad, ctx: False, lambda sha, pfad, ctx: [PY, "-c", FEHL, grund_von(sha)], 256)


def _versuche(tmp: Path) -> dict[str, int]:
    con = sqlite3.connect(tmp / "zustand" / pfade.AUFTRAG)
    try:
        return dict(con.execute("SELECT sha, versuche FROM posten"))
    finally:
        con.close()


def _ereignisse(tmp: Path, name: str) -> list[dict]:
    return [j for j in _journal(tmp) if j.get("ereignis") == name]


# ---- the fingerprint of the code ---------------------------------------------------------------------------------------------------------

def _baum(w: Path) -> Path:
    (w / "vorbereitung" / "tests").mkdir(parents=True)
    (w / "inhalt").mkdir()
    (w / "vorbereitung" / "stages.py").write_text("A = 1\n")
    (w / "vorbereitung" / "pruefen.py").write_text("VERSION = '1'\n")
    (w / "vorbereitung" / "tests" / "test_x.py").write_text("x = 1\n")
    (w / "inhalt" / "generator.py").write_text("TONART_VERSION = '3'\n")
    return w


def test_the_fingerprint_follows_the_sources_of_the_package_and_the_producer_versions_and_nothing_else(tmp_path):
    w = _baum(tmp_path)
    a = sicherung.fingerabdruck(w)
    assert a == sicherung.fingerabdruck(w) and len(a) == 64
    (w / "vorbereitung" / "tests" / "test_x.py").write_text("x = 2\n")           # tests, caches and other files are not the runner's code
    (w / "vorbereitung" / "notiz.txt").write_text("hello")
    (w / "vorbereitung" / "__pycache__").mkdir()
    assert sicherung.fingerabdruck(w) == a
    (w / "vorbereitung" / "pruefen.py").write_text("VERSION = '2'\n")            # the incident: VERSION "1" -> "2"
    b = sicherung.fingerabdruck(w)
    assert b != a
    (w / "inhalt" / "generator.py").write_text("TONART_VERSION = '4'\n")
    assert sicherung.fingerabdruck(w) not in (a, b)
    (w / "vorbereitung" / "neu.py").write_text("")                                # a new module of the package counts too
    assert sicherung.fingerabdruck(w) != b


def test_a_vanished_source_changes_the_fingerprint_and_a_missing_tree_gives_one_too(tmp_path):
    w = _baum(tmp_path)
    a = sicherung.fingerabdruck(w)
    (w / "vorbereitung" / "stages.py").unlink()
    assert sicherung.fingerabdruck(w) != a
    assert len(sicherung.fingerabdruck(tmp_path / "gibtsnicht")) == 64


def test_the_real_fingerprint_covers_the_stage_modules_that_carry_the_versions():
    namen = {p.name for p in sicherung.code_dateien()}
    assert {"run.py", "stages.py", "pruefen.py", "generator.py"} <= namen
    assert not any("tests" in p.parts for p in sicherung.code_dateien())


# ---- the series counter --------------------------------------------------------------------------------------------------------------------

def test_a_series_needs_n_failures_in_a_row_of_the_same_stage_and_reason():
    s = sicherung.Serie(3)
    assert s.fehler("a", "pruefen", "kein_ergebnis") is None
    assert s.fehler("b", "pruefen", "kein_ergebnis") is None
    assert s.fehler("c", "pruefen", "kein_ergebnis") == ["a", "b", "c"]
    assert s.fehler("d", "pruefen", "kein_ergebnis") is None                       # counting starts again after a stop


def test_another_reason_another_stage_or_a_success_in_between_starts_the_count_again():
    s = sicherung.Serie(3)
    for sha, stufe, art in (("a", "pruefen", "kein_ergebnis"), ("b", "pruefen", "kein_ergebnis"), ("c", "analyse", "kein_ergebnis"),
                            ("d", "analyse", "speicher"), ("e", "analyse", "speicher")):
        assert s.fehler(sha, stufe, art) is None
    s.erfolg()
    assert s.fehler("f", "analyse", "speicher") is None
    assert s.fehler("g", "analyse", "speicher") is None
    assert s.fehler("h", "analyse", "speicher") == ["f", "g", "h"]


@pytest.mark.parametrize("art", ["decode_fehler", "abgeschnitten", "ffprobe_fehler", "kein_audio", "leer", "datei_fehlt"])
def test_findings_about_the_file_never_count_and_do_not_break_a_series(art):
    s = sicherung.Serie(2)
    assert sicherung.ist_dateibefund(art)
    assert s.fehler("a", "pruefen", "kein_ergebnis") is None
    for i in range(30):
        assert s.fehler(f"x{i}", "pruefen", art) is None
    assert s.fehler("b", "pruefen", "kein_ergebnis") == ["a", "b"]


@pytest.mark.parametrize("art", ["kein_ergebnis", "werkzeug_fehlt", "RuntimeError", "signal SIGSEGV", "rc"])
def test_a_missing_result_a_missing_tool_and_a_crash_count(art):
    assert not sicherung.ist_dateibefund(art)
    s = sicherung.Serie(2)
    assert s.fehler("a", "analyse", art) is None
    assert s.fehler("b", "analyse", art) == ["a", "b"]


def test_a_limit_of_zero_switches_the_brake_off():
    s = sicherung.Serie(0)
    assert all(s.fehler(str(i), "pruefen", "kein_ergebnis") is None for i in range(50))


# ---- the queue gives the failed rows back ----------------------------------------------------------------------------------------------

def test_failed_rows_go_back_to_open_with_fresh_attempts_and_other_rows_stay(tmp_path):
    shas = _posten(tmp_path, 4)
    q = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG)
    for s in shas[:3]:
        q.nimm(s)
        q.fehler(s, "kein_ergebnis", "pruefen")
    q.nimm(shas[3])
    q.fertig(shas[3])
    assert q.zuruecksetzen_fehler(shas[:2] + [shas[3], _sha(99)]) == 2             # only rows in `fehler` move; a done row and an unknown one do not
    z = _zustaende(tmp_path)
    assert [z[s] for s in shas] == ["offen", "offen", "fehler", "fertig"]
    assert _versuche(tmp_path)[shas[0]] == 0
    r = q.zeile(shas[0])
    assert (r.grund, r.stufe, r.pid) == (None, "", None) and q.zeile(shas[2]).versuche == 1


# ---- the incident, replayed ------------------------------------------------------------------------------------------------------------

def test_the_incident_replayed_with_the_brake_only_n_tracks_are_hit_and_all_stay_open(tmp_path, d):
    """Runner with VERSION 1, children write version 2, nobody notices the code (the fingerprint never changes): the brake ends the run."""
    shas = _posten(tmp_path, 30)
    (d / "version").write_text("2")
    liste = [versions_stufe(d, "1")]
    l = _lauf(tmp_path, liste, jobs=2, serie=5, code=lambda: "gleich")
    assert l.laufe() == lauf.RC_SERIE
    fehler = _ereignisse(tmp_path, "fehler")
    assert len(fehler) == 5 and {f["grund"] for f in fehler} == {"kein_ergebnis"} and {f["stufe"] for f in fehler} == {"pruefen"}
    ser = _ereignisse(tmp_path, "serienfehler")
    assert len(ser) == 1 and (ser[0]["stufe"], ser[0]["grund"], ser[0]["zahl"]) == ("pruefen", "kein_ergebnis", 5)
    assert set(_zustaende(tmp_path).values()) == {"offen"}                         # not one track stays booked as failed
    assert set(_versuche(tmp_path).values()) == {0}
    st = _stand(tmp_path)
    assert st["laeuft"] is False and st["fehler"] == 0 and st["offen"] == 30
    assert (st["halt"]["art"], st["halt"]["stufe"], st["halt"]["grund"], st["halt"]["zahl"]) == ("serienfehler", "pruefen", "kein_ergebnis", 5)
    assert (st.get("letzte_nacht") or {}).get("fehler", 0) == 0                     # the tracks given back are no failures of the night
    assert len(shas) == 30


def test_the_incident_replayed_the_default_limit_is_twenty(tmp_path, d):
    _posten(tmp_path, 25)
    (d / "version").write_text("2")
    assert sicherung.SERIE_VORGABE == 20
    l = _lauf(tmp_path, [versions_stufe(d, "1")], jobs=1, code=lambda: "gleich")
    assert l.laufe() == lauf.RC_SERIE
    assert len(_ereignisse(tmp_path, "fehler")) == 20 and _ereignisse(tmp_path, "serienfehler")[0]["zahl"] == 20
    assert set(_zustaende(tmp_path).values()) == {"offen"}


def test_a_series_of_findings_about_the_files_does_not_stop_the_run(tmp_path, d):
    shas = _posten(tmp_path, 8)
    l = _lauf(tmp_path, [fehl_stufe(d, lambda s: "decode_fehler: 12")], jobs=1, serie=3, code=lambda: "gleich")
    assert l.laufe() == 0
    assert set(_zustaende(tmp_path).values()) == {"fehler"} and len(shas) == 8
    assert _ereignisse(tmp_path, "serienfehler") == [] and "halt" not in _stand(tmp_path)


def test_a_series_of_crashes_with_one_reason_stops_the_run_and_a_success_in_between_does_not(tmp_path, d):
    shas = _posten(tmp_path, 7)
    gut = {shas[2], shas[5]}                                                       # tracks 3 and 6 run through, so no three failures follow each other

    def fertig(sha, pfad, ctx):
        return sha in gut

    st = stufen.Stufe("analyse", "1", True, 1.0, (), fertig, lambda sha, pfad, ctx: [PY, "-c", FEHL, "RuntimeError: kaputt"], 256)
    l = _lauf(tmp_path, [st], jobs=1, serie=3, code=lambda: "gleich")
    assert l.laufe() == 0
    z = _zustaende(tmp_path)
    assert [z[s] for s in shas] == ["fehler", "fehler", "fertig", "fehler", "fehler", "fertig", "fehler"]
    st2 = stufen.Stufe("analyse", "1", True, 1.0, (), lambda sha, pfad, ctx: False, lambda sha, pfad, ctx: [PY, "-c", FEHL, "RuntimeError: kaputt"], 256)
    tmp2 = tmp_path / "zwei"
    tmp2.mkdir()
    _posten(tmp2, 7)
    assert _lauf(tmp2, [st2], jobs=1, serie=3, code=lambda: "gleich").laufe() == lauf.RC_SERIE
    assert _ereignisse(tmp2, "serienfehler")[0]["grund"] == "RuntimeError"


# ---- the code changes under a running run -------------------------------------------------------------------------------------------------

class Platte:
    """The code on disk, as the fingerprint sees it; `ziehen()` is the pull: the fingerprint changes and new children write version 2."""
    def __init__(self, d: Path):
        self.d, self.stand = d, "alt"

    def ziehen(self):
        (self.d / "version").write_text("2")
        self.stand = "neu"


def test_the_incident_replayed_with_a_code_change_no_track_is_booked_as_failed_and_the_run_ends_with_its_own_code(tmp_path, d):
    """The pull comes while the run works. The children of the new code write version 2; the runner holds version 1. Nothing is booked as a failure."""
    platte = Platte(d)
    shas = _posten(tmp_path, 12)
    liste = [versions_stufe(d, "1")]
    starts: list[int] = []

    def starte(*a, **k):
        starts.append(1)
        if len(starts) == 4:                                                       # the pull happens just before the fourth child
            platte.ziehen()
        return kind.starte(*a, modus="einfach", takt_s=0.2, **k)

    l = _lauf(tmp_path, liste, jobs=1, starte=starte, code=lambda: platte.stand)
    assert l.laufe() == lauf.RC_CODE
    z = _zustaende(tmp_path)
    assert list(z.values()).count("fertig") == 3 and list(z.values()).count("offen") == 9 and "fehler" not in z.values()
    assert set(_versuche(tmp_path).values()) == {0}                                # a track given back counts no attempt
    ev = _ereignisse(tmp_path, "code_geaendert")
    assert len(ev) == 1 and ev[0]["alt"] == "alt" and ev[0]["neu"] == "neu"
    assert _ereignisse(tmp_path, "fehler") == [] and _ereignisse(tmp_path, "serienfehler") == []
    assert len(starts) == 4                                                        # no child after the change was noticed, no second attempt
    assert l.code_neu == "neu" and _stand(tmp_path)["halt"]["art"] == "code_geaendert"
    assert len(shas) == 12


def test_a_change_before_the_first_track_starts_no_child_at_all(tmp_path, d):
    _posten(tmp_path, 3)
    aufrufe = []
    l = _lauf(tmp_path, [versions_stufe(d, "1")], starte=lambda *a, **k: aufrufe.append(1), code=iter(["alt", "neu", "neu", "neu"]).__next__)
    assert l.laufe() == lauf.RC_CODE and aufrufe == [] and set(_zustaende(tmp_path).values()) == {"offen"}


def test_a_running_child_is_let_finish_and_its_result_counts(tmp_path, d):
    platte = Platte(d)
    shas = _posten(tmp_path, 2)

    def starte(befehl, *a, **k):
        k2 = kind.starte(befehl, *a, modus="einfach", takt_s=0.2, **k)
        threading.Timer(0.3, platte.ziehen).start()                                # the pull comes while the child works (it read version 1 at its start)
        return k2

    l = _lauf(tmp_path, [versions_stufe(d, "1", 1.0)], jobs=1, starte=starte, code=lambda: platte.stand)
    assert l.laufe() == lauf.RC_CODE
    assert [j["status"] for j in _journal(tmp_path) if j.get("stufe") == "pruefen"] == ["ok"]      # the child ended well, its result counts
    z = _zustaende(tmp_path)
    assert (z[shas[0]], z[shas[1]]) == ("fertig", "offen")


def test_without_a_change_the_run_ends_with_zero_and_writes_no_halt(tmp_path, d):
    _posten(tmp_path, 3)
    assert _lauf(tmp_path, [versions_stufe(d, "1")], code=lambda: "gleich").laufe() == 0
    st = _stand(tmp_path)
    assert set(_zustaende(tmp_path).values()) == {"fertig"} and "halt" not in st
    assert _ereignisse(tmp_path, "code_geaendert") == []


def test_the_default_fingerprint_is_taken_at_construction_and_a_failing_one_never_stops_the_run(tmp_path, d):
    _posten(tmp_path, 2)
    assert _lauf(tmp_path, [versions_stufe(d, "1")]).code_start == sicherung.fingerabdruck()
    aufrufe = []

    def wackelig():
        aufrufe.append(1)
        if len(aufrufe) > 1:
            raise OSError("disk")
        return "x"

    l = _lauf(tmp_path, [versions_stufe(d, "1")], code=wackelig)
    assert l.laufe() == 0 and set(_zustaende(tmp_path).values()) == {"fertig"} and len(aufrufe) > 1


# ---- continuing in the same window: the runner starts itself again ----------------------------------------------------------------------

def _cli_umgebung(tmp: Path, **extra) -> dict:
    return {**os.environ, "CYPHERDJ_INSTANZ": "lt", "CYPHERDJ_VORBEREITUNG": str(tmp / "zustand"), "HOME": str(tmp), **extra}


def _cli_seams(l_kw=None):
    return {"scheibe": lambda: None, "streuner": lambda: 0, "ruhe": Schalter(), "laeufer": None, "takt_s": 0.2, **(l_kw or {})}


def test_after_a_code_change_the_command_line_starts_the_runner_again_with_the_same_window(tmp_path, monkeypatch):
    gerufen = []
    monkeypatch.setattr(lauf, "_exec", lambda exe, argv, env: gerufen.append((exe, list(argv), dict(env))))
    folge = iter(["alt"] + ["neu"] * 50)
    seams = _cli_seams({"code": lambda: next(folge)})
    bis = (datetime.datetime.now() + datetime.timedelta(days=1)).strftime("%Y-%m-%dT%H:%M")   # relative: a fixed date ran into the past
    rc = lauf.cli(["--nacht", "--jobs", "3", "--bis", bis, "--max", "50", "--serie", "7"], env=_cli_umgebung(tmp_path), lauf_kw=seams)
    assert rc == lauf.RC_CODE
    assert len(gerufen) == 1
    exe, argv, env = gerufen[0]
    assert exe == sys.executable
    assert argv == [sys.executable, "-m", "vorbereitung", "lauf", "--nacht", "--jobs", "3", "--bis", bis, "--max", "50", "--serie", "7"]
    assert env["CYPHERDJ_LAUF_GESEHEN"] == "alt"
    assert len(_ereignisse(tmp_path, "code_neustart")) == 1


def test_the_start_time_of_the_window_is_handed_on_as_an_absolute_time(tmp_path, monkeypatch):
    gerufen = []
    monkeypatch.setattr(lauf, "_exec", lambda exe, argv, env: gerufen.append(argv))
    folge = iter(["alt"] + ["neu"] * 50)
    lauf.cli(["--bis", "23:59"], env=_cli_umgebung(tmp_path), lauf_kw=_cli_seams({"code": lambda: next(folge)}))
    i = gerufen[0].index("--bis")
    assert len(gerufen[0][i + 1]) == len("2026-12-10T08:00") and "T" in gerufen[0][i + 1]


def test_a_fingerprint_seen_before_is_not_restarted_for_again_so_there_is_no_loop(tmp_path, monkeypatch):
    gerufen = []
    monkeypatch.setattr(lauf, "_exec", lambda exe, argv, env: gerufen.append(argv))
    folge = iter(["neu"] + ["alt"] * 50)                                           # the runner started at "neu", the disk goes back to "alt", seen before
    rc = lauf.cli([], env=_cli_umgebung(tmp_path, CYPHERDJ_LAUF_GESEHEN="alt"), lauf_kw=_cli_seams({"code": lambda: next(folge)}))
    assert rc == lauf.RC_CODE and gerufen == []
    assert _ereignisse(tmp_path, "code_geaendert") and _ereignisse(tmp_path, "code_neustart") == []


def test_a_run_without_a_change_does_not_restart(tmp_path, monkeypatch):
    gerufen = []
    monkeypatch.setattr(lauf, "_exec", lambda exe, argv, env: gerufen.append(argv))
    assert lauf.cli([], env=_cli_umgebung(tmp_path), lauf_kw=_cli_seams({"code": lambda: "gleich"})) == 0 and gerufen == []


def test_the_series_limit_is_an_option_and_zero_switches_it_off(tmp_path):
    assert lauf.cli(["--serie", "-1"], env=_cli_umgebung(tmp_path), lauf_kw=_cli_seams()) == 2
    assert lauf.cli(["--serie", "0"], env=_cli_umgebung(tmp_path), lauf_kw=_cli_seams({"code": lambda: "gleich"})) == 0


# ---- review round: the brake must not stall the night, must not leave marks behind, and the restart must keep the whole night ------------------

def gift_stufe(d: Path, gift: set[str], grund: str, name="analyse") -> stufen.Stufe:
    """Poisoned tracks (`gift`) fail with `grund`; the others write a marker and are done."""
    gut = r"import sys; open(sys.argv[1], 'w').close()"

    def fertig(sha, pfad, ctx):
        return (d / "ok" / sha).is_file()

    def befehl(sha, pfad, ctx):
        (d / "ok").mkdir(exist_ok=True)
        return [PY, "-c", FEHL, grund] if sha in gift else [PY, "-c", gut, str(d / "ok" / sha)]

    return stufen.Stufe(name, "1", True, 1.0, (), fertig, befehl, 256)


def _aelter(tmp: Path, stunden: float) -> None:
    """Moves the remembered series back in time, as if `stunden` had passed since the first halt."""
    p = tmp / "zustand" / sicherung.SERIEN_DATEI
    saetze = json.loads(p.read_text())
    damals = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=stunden)).isoformat(timespec="seconds")
    p.write_text(json.dumps([{**z, "zeit": damals} for z in saetze]))


def umgebung_stufe(d: Path, name="analyse") -> stufen.Stufe:
    """A broken environment: every child fails alike while `d/kaputt` exists, else the track gets done."""
    gut = r"import sys; open(sys.argv[1], 'w').close()"

    def fertig(sha, pfad, ctx):
        return (d / "ok" / sha).is_file()

    def befehl(sha, pfad, ctx):
        (d / "ok").mkdir(exist_ok=True)
        if (d / "kaputt").exists():
            return [PY, "-c", FEHL, "OSError: [Errno 28] No space left on device"]
        return [PY, "-c", gut, str(d / "ok" / sha)]

    return stufen.Stufe(name, "1", True, 1.0, (), fertig, befehl, 256)


def _lauf_mit(tmp: Path, st: stufen.Stufe, **kw) -> int:
    return _lauf(tmp, [st], jobs=1, serie=20, code=lambda: "gleich", **kw).laufe()


def test_within_twelve_hours_every_further_run_stops_after_one_track_books_nothing_and_keeps_the_halt_line(tmp_path, d):
    """The timer starts the runner again five minutes after it ended: a broken environment must not eat the queue in the second run."""
    _posten(tmp_path, 60)
    (d / "kaputt").write_text("")
    st = umgebung_stufe(d)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
    halt = _stand(tmp_path)["halt"]
    assert halt["zahl"] == 20
    for stunden in (0, 1, 11.9):
        _aelter(tmp_path, stunden)
        halt = {**halt, "zeit": json.loads((tmp_path / "zustand" / sicherung.SERIEN_DATEI).read_text())[0]["zeit"]}
        vorher = len(_ereignisse(tmp_path, "fehler"))
        assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
        assert len(_ereignisse(tmp_path, "fehler")) == vorher + 1                     # one track shows the reason is still there, no more are tried
        assert set(_zustaende(tmp_path).values()) == {"offen"} and set(_versuche(tmp_path).values()) == {0}
        assert _stand(tmp_path)["halt"] == halt and _stand(tmp_path)["fehler"] == 0
    assert _ereignisse(tmp_path, "serie_wiederholt") == []


def test_twelve_hours_after_the_first_halt_the_series_is_booked_as_failures(tmp_path, d):
    _posten(tmp_path, 45)
    (d / "kaputt").write_text("")
    st = umgebung_stufe(d)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
    _aelter(tmp_path, 12.1)
    assert _lauf_mit(tmp_path, st) == 0
    assert set(_zustaende(tmp_path).values()) == {"fehler"} and "halt" not in _stand(tmp_path)
    assert _ereignisse(tmp_path, "serie_wiederholt")


def test_after_the_cause_is_fixed_the_next_run_works_normally_and_a_later_series_counts_from_the_start(tmp_path, d):
    shas = _posten(tmp_path, 30)
    (d / "kaputt").write_text("")
    st = umgebung_stufe(d)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
    (d / "kaputt").unlink()
    assert _lauf_mit(tmp_path, st) == 0
    assert set(_zustaende(tmp_path).values()) == {"fertig"} and "halt" not in _stand(tmp_path) and len(shas) == 30
    assert json.loads((tmp_path / "zustand" / sicherung.SERIEN_DATEI).read_text()) == []          # the old series is forgotten ...
    q = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG)
    neu = [_sha(100 + i) for i in range(30)]
    datei = tmp_path / "neu.flac"
    datei.write_bytes(b"")
    q.fuege_hinzu(neu, "bestand", pruefung=None)
    with sqlite3.connect(q.pfad) as con:
        con.execute("UPDATE posten SET pfad = ? WHERE zustand = 'offen'", (str(datei),))
    (d / "kaputt").write_text("")
    vorher = len(_ereignisse(tmp_path, "fehler"))
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
    assert len(_ereignisse(tmp_path, "fehler")) == vorher + 20                        # ... so a new outage halts after N again and books nothing
    assert set(_zustaende(tmp_path)[s] for s in neu) == {"offen"}


def test_the_halt_line_stays_through_a_run_that_does_no_track(tmp_path, d):
    """A pause or a closed window is no sign that the cause is gone."""
    _posten(tmp_path, 25)
    (d / "kaputt").write_text("")
    st = umgebung_stufe(d)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
    halt = _stand(tmp_path)["halt"]
    (tmp_path / "zustand" / pfade.PAUSE).write_text("")
    assert _lauf_mit(tmp_path, st) == 0
    assert _stand(tmp_path)["halt"] == halt


def _setze_zustand(tmp: Path, shas, zustand: str) -> None:
    with sqlite3.connect(tmp / "zustand" / pfade.AUFTRAG) as con:
        con.executemany("UPDATE posten SET zustand = ? WHERE sha = ?", [(zustand, s) for s in shas])


def test_the_halt_line_goes_when_the_files_of_its_tracks_are_gone(tmp_path, d):
    """No stage gets through in such a run, so nothing else would ever drop the line."""
    shas = _posten(tmp_path, 25)
    (d / "kaputt").write_text("")
    st = umgebung_stufe(d)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
    _setze_zustand(tmp_path, shas[20:], "fertig")                                      # only the tracks of the series are left
    for datei in (tmp_path / "audio").iterdir():
        datei.unlink()
    assert _lauf_mit(tmp_path, st) == 0
    assert [_zustaende(tmp_path)[s] for s in shas[:20]] == ["ohne_datei"] * 20
    assert "halt" not in _stand(tmp_path)


def test_the_halt_line_stays_while_one_of_its_tracks_waits_and_then_goes_although_others_wait(tmp_path, d):
    shas = _posten(tmp_path, 30)
    (d / "kaputt").write_text("")
    st = umgebung_stufe(d)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE                                    # 20 tracks
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE                                    # the next run stops at one more: it belongs to the line too
    halt = _stand(tmp_path)["halt"]
    (tmp_path / "zustand" / pfade.PAUSE).write_text("")
    _setze_zustand(tmp_path, shas[:20], "ausgeschlossen")
    assert _lauf_mit(tmp_path, st) == 0
    assert _stand(tmp_path)["halt"] == halt, "the track of the second stop still waits"
    _setze_zustand(tmp_path, shas[20:21], "ausgeschlossen")
    assert _lauf_mit(tmp_path, st) == 0
    assert "halt" not in _stand(tmp_path) and _stand(tmp_path)["offen"] == 9
    _setze_zustand(tmp_path, shas[:1], "offen")
    assert _lauf_mit(tmp_path, st) == 0
    assert "halt" not in _stand(tmp_path), "a line that went stays gone"


def test_a_halt_line_written_without_its_tracks_goes_when_nothing_waits(tmp_path, d):
    """The state file of the runner before this one."""
    shas = _posten(tmp_path, 25)
    (d / "kaputt").write_text("")
    st = umgebung_stufe(d)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE
    datei = tmp_path / "zustand" / pfade.STAND
    alt = json.loads(datei.read_text())
    alt.pop("halt_shas", None)
    datei.write_text(json.dumps(alt))
    (tmp_path / "zustand" / pfade.PAUSE).write_text("")
    _setze_zustand(tmp_path, shas[:24], "ausgeschlossen")
    assert _lauf_mit(tmp_path, st) == 0
    assert _stand(tmp_path)["halt"] == alt["halt"]
    _setze_zustand(tmp_path, shas[24:], "ausgeschlossen")
    assert _lauf_mit(tmp_path, st) == 0
    assert "halt" not in _stand(tmp_path)


@pytest.mark.parametrize("grund", ["zeitlimit", "speicher", "signal SIGKILL", "RuntimeError: boom"])
def test_a_series_caused_by_the_tracks_does_not_stall_the_queue_the_healthy_tracks_behind_it_get_done(tmp_path, d, grund):
    """25 poisoned tracks at the head of the queue, 15 healthy behind. Run 1 brakes after 20 and puts them at the back. Within 12 h a run stops at the
    first poisoned track; later the series is booked, the healthy tracks get done and the poisoned ones end as failed."""
    shas = _posten(tmp_path, 40)
    st = gift_stufe(d, set(shas[:25]), grund)
    assert _lauf(tmp_path, [st], jobs=3, serie=20, code=lambda: "gleich").laufe() == lauf.RC_SERIE
    assert set(_zustaende(tmp_path).values()) == {"offen"}
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE                                       # one worker: the order of the bookings is the queue's
    assert set(_zustaende(tmp_path).values()) == {"offen"}
    _aelter(tmp_path, 13)
    assert _lauf_mit(tmp_path, st) == lauf.RC_SERIE                                       # the healthy ones end the series: the poison behind is new
    z = _zustaende(tmp_path)
    assert [z[s] for s in shas[25:]] == ["fertig"] * 15                                   # not one healthy track waits behind the poison
    _aelter(tmp_path, 13)
    assert _lauf_mit(tmp_path, st) == 0
    z = _zustaende(tmp_path)
    assert [z[s] for s in shas[:25]] == ["fehler"] * 25


def test_a_series_that_lies_in_the_runner_stops_again_and_never_books_the_tracks(tmp_path, d):
    """The incident's cause (`kein_ergebnis`) is the runner's: a second run under the same code stops again instead of booking 9 448 failures."""
    _posten(tmp_path, 30)
    (d / "version").write_text("2")
    for _ in range(2):
        assert _lauf(tmp_path, [versions_stufe(d, "1")], jobs=2, serie=5, code=lambda: "gleich").laufe() == lauf.RC_SERIE
        assert set(_zustaende(tmp_path).values()) == {"offen"}
    assert _ereignisse(tmp_path, "serie_wiederholt") == []


def test_the_rows_of_a_brake_go_behind_all_others_whatever_their_priority_was(tmp_path):
    shas = _posten(tmp_path, 4, prioritaet="jetzt")
    q = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG)
    for s in shas[:2]:
        q.nimm(s)
        q.fehler(s, "zeitlimit", "analyse")
    assert q.zuruecksetzen_fehler(shas[:2]) == 2
    assert [p.sha for p in q.naechste(4)] == shas[2:] + shas[:2]                        # the untouched rows first, then the given-back ones in order
    assert {q.zeile(s).prioritaet for s in shas[:2]} == {max(auftrag.PRIORITAETEN.values())}


def test_after_the_brake_the_readiness_index_and_the_journal_show_no_broken_file(tmp_path, d):
    """The N rows are open again, so neither the index (`bereit.kaputt`) nor the journal reading of the care report may call them broken files."""
    _posten(tmp_path, 30)
    (d / "version").write_text("2")
    l = _lauf(tmp_path, [versions_stufe(d, "1")], jobs=3, serie=5, code=lambda: "gleich")
    assert l.laufe() == lauf.RC_SERIE
    con = sqlite3.connect(tmp_path / "zustand" / pfade.AUFTRAG)
    try:
        assert con.execute("SELECT COUNT(*) FROM bereit WHERE kaputt = 1").fetchone()[0] == 0
    finally:
        con.close()
    assert pflege._journal_kaputt(tmp_path / "zustand" / pfade.JOURNAL) == {}
    assert len(_ereignisse(tmp_path, "serienfehler")[0]["shas"]) == 5                    # the journal names every row that was given back


def test_a_track_in_flight_when_the_brake_fires_goes_back_by_a_journal_event_and_is_no_broken_file(tmp_path, d):
    """The race, forced without chance: track 3 failed its first attempt (journal line `status: fehler`) and is held at the gate before its second one
    until the brake has fired. The second attempt is then refused, the row goes back to `offen`: the journal must say so, or its reading keeps the
    first attempt's line and calls the row a broken file."""
    shas = _posten(tmp_path, 3)
    (d / "version").write_text("2")
    st = versions_stufe(d, "1")
    aufrufe: dict[str, int] = {}                       # command builds per sha: the second one is the second attempt
    wer: dict[threading.Thread, str] = {}              # which track a worker thread runs

    def befehl(sha, pfad, ctx):
        aufrufe[sha] = aufrufe.get(sha, 0) + 1
        wer[threading.current_thread()] = sha
        return st.befehl(sha, pfad, ctx)

    stufe = dataclasses.replace(st, befehl=befehl)
    schalter = Schalter()
    gehalten = threading.Event()

    def ruhe():
        sha = wer.get(threading.current_thread())
        if aufrufe.get(sha) == 1 and threading.current_thread() is not threading.main_thread():
            if sha == shas[2]:
                gehalten.set()                          # the first attempt of track 3 is over and journalled; the second waits for the brake
                assert _warte_bis(lambda: l._serie_info is not None, 20.0)
            else:
                assert gehalten.wait(20.0)              # tracks 1 and 2 pull the brake only then, however busy the computer is
        return schalter()

    l = _lauf(tmp_path, [stufe], jobs=3, serie=2, code=lambda: "gleich", ruhe=ruhe)
    assert l.laufe() == lauf.RC_SERIE
    assert gehalten.is_set() and aufrufe[shas[2]] == 1                       # the gate held it, and no second attempt ever started
    assert set(_ereignisse(tmp_path, "serienfehler")[0]["shas"]) == set(shas[:2])
    assert [j for j in _journal(tmp_path) if j.get("sha") == shas[2] and j.get("status") == "fehler"]      # the first attempt is in the journal
    assert [j for j in _ereignisse(tmp_path, "fehler") if j["sha"] == shas[2]] == []                      # and the track is not booked
    assert _zustaende(tmp_path)[shas[2]] == "offen"
    assert pflege._journal_kaputt(tmp_path / "zustand" / pfade.JOURNAL) == {}


def test_the_journal_reading_still_finds_a_real_broken_file_next_to_a_brake(tmp_path):
    j = tmp_path / "lauf.jsonl"
    zeilen = [{"ereignis": "fehler", "sha": "a", "stufe": "pruefen", "grund": "decode_fehler: 3"},
              {"ereignis": "fehler", "sha": "b", "stufe": "pruefen", "grund": "kein_ergebnis"},
              {"ereignis": "serienfehler", "stufe": "pruefen", "grund": "kein_ergebnis", "zahl": 1, "shas": ["b"]},
              {"ereignis": "fehler", "sha": "c", "stufe": "pruefen", "grund": "x"}, {"ereignis": "zurueck", "sha": "c"}]
    j.write_text("\n".join(json.dumps(z) for z in zeilen))
    assert set(pflege._journal_kaputt(j)) == {"a"}


@pytest.mark.parametrize("grund", ["Invalid data found when processing input", "moov atom not found",
                                   "Error while decoding stream #0:0: Invalid data found when processing input"])
def test_findings_about_a_file_in_a_later_stage_do_not_stop_the_run(tmp_path, d, grund):
    shas = _posten(tmp_path, 25)
    assert _lauf(tmp_path, [fehl_stufe(d, lambda s: grund, name="analyse")], jobs=1, serie=20, code=lambda: "gleich").laufe() == 0
    assert set(_zustaende(tmp_path).values()) == {"fehler"} and len(shas) == 25 and _ereignisse(tmp_path, "serienfehler") == []


def test_the_file_finding_of_a_later_stage_is_read_from_the_whole_reason_and_the_check_stage_counts_only_its_codes():
    voll = "Invalid data found when processing input"
    assert sicherung.ist_dateibefund(lauf.grund_art(voll), "analyse", voll)
    assert not sicherung.ist_dateibefund(lauf.grund_art(voll), "pruefen", voll)       # in `pruefen` every reason is a verdict, only its codes are findings
    assert not sicherung.ist_dateibefund("kein_ergebnis", "pruefen", "kein_ergebnis")
    s = sicherung.Serie(2)
    assert s.fehler("a", "analyse", "Invalid data found when processing input", voll) is None
    assert s.fehler("b", "analyse", "Invalid data found when processing input", voll) is None
    assert s.fehler("c", "pruefen", "kein_ergebnis", "kein_ergebnis") is None
    assert s.fehler("d", "pruefen", "kein_ergebnis", "kein_ergebnis") == ["c", "d"]


def test_the_fingerprint_of_the_start_is_taken_when_the_package_is_imported_before_the_stages(tmp_path, monkeypatch):
    code = ("import sys; sys.path.insert(0, %r); import vorbereitung.lauf as l; m = list(sys.modules); "
            "print(m.index('vorbereitung.sicherung') < m.index('vorbereitung.stages'), m.index('vorbereitung.sicherung') < m.index('vorbereitung.pruefen'))"
            % str(sicherung.DJK))
    out = subprocess.run([PY, "-I", "-c", code], capture_output=True, text=True, timeout=60)
    assert out.stdout.split() == ["True", "True"], out.stderr
    _posten(tmp_path, 1)
    monkeypatch.setattr(sicherung, "START", "vom-import")                              # what the process held when its modules were loaded
    l = _lauf(tmp_path, [versions_stufe(tmp_path, "1")])
    assert l.code_start == "vom-import" and l._code_geaendert() and l.code_neu == sicherung.fingerabdruck()


def _stopp_nach_codewechsel(tmp_path, d, monkeypatch, wie):
    gerufen = []
    monkeypatch.setattr(lauf, "_exec", lambda exe, argv, env: gerufen.append(argv))
    platte = Platte(d)
    _posten(tmp_path, 3)

    def starte(*a, **k):
        k2 = kind.starte(*a, modus="einfach", takt_s=0.2, **k)
        platte.ziehen()                                                                # the pull: the code is new while this child works
        if wie == "signal":
            threading.Timer(0.3, os.kill, (os.getpid(), signal.SIGTERM)).start()
        else:
            threading.Timer(0.3, (tmp_path / "zustand" / pfade.PAUSE).write_text, ("",)).start()
        return k2

    monkeypatch.setattr(lauf, "waehle_stufen", lambda namen: (versions_stufe(d, "1", 1.0),))
    seams = _cli_seams({"starte": starte, "code": lambda: platte.stand})
    return lauf.cli([], env=_cli_umgebung(tmp_path), lauf_kw=seams), gerufen


@pytest.mark.parametrize("wie", ["signal", "pause"])
def test_a_stop_after_a_change_of_the_code_is_obeyed_and_does_not_start_the_runner_again(tmp_path, d, monkeypatch, wie):
    rc, gerufen = _stopp_nach_codewechsel(tmp_path, d, monkeypatch, wie)
    assert rc == 0 and gerufen == []
    assert _ereignisse(tmp_path, "code_geaendert") and _ereignisse(tmp_path, "code_neustart") == []


def test_an_end_of_the_window_after_a_change_of_the_code_does_not_start_the_runner_again(tmp_path, d, monkeypatch):
    gerufen = []
    monkeypatch.setattr(lauf, "_exec", lambda exe, argv, env: gerufen.append(argv))
    _posten(tmp_path, 3)
    zeit = [lauf.datetime(2026, 12, 9, 3, 0)]
    platte = Platte(d)

    def starte(*a, **k):
        platte.ziehen()
        zeit[0] = lauf.datetime(2026, 12, 9, 9, 0)                                      # the window ends while the child works
        return kind.starte(*a, modus="einfach", takt_s=0.2, **k)

    l = _lauf(tmp_path, [versions_stufe(d, "1")], starte=starte, code=lambda: platte.stand, uhr=lambda: zeit[0], bis=lauf.datetime(2026, 12, 9, 8, 0))
    assert l.laufe() == 0 and l.code_neu == "neu"


def _umgebung_der_ersten_haelfte(tmp_path, d, monkeypatch):
    """Piece one: three tracks, then the pull; answers the environment `_exec` was called with and the summary line piece one left."""
    gerufen = []
    monkeypatch.setattr(lauf, "_exec", lambda exe, argv, env: gerufen.append(dict(env)))
    platte = Platte(d)
    _posten(tmp_path, 12)
    n = []

    def starte(*a, **k):
        n.append(1)
        if len(n) == 4:
            platte.ziehen()
        return kind.starte(*a, modus="einfach", takt_s=0.2, **k)

    monkeypatch.setattr(lauf, "waehle_stufen", lambda namen: (versions_stufe(d, "1"),))
    assert lauf.cli(["--nacht"], env=_cli_umgebung(tmp_path), lauf_kw=_cli_seams({"starte": starte, "code": lambda: platte.stand})) == lauf.RC_CODE
    assert len(gerufen) == 1
    return gerufen[0], _stand(tmp_path)["letzte_nacht"]


def test_the_morning_line_after_a_restart_adds_the_work_before_the_change_of_the_code(tmp_path, d, monkeypatch):
    env, eins = _umgebung_der_ersten_haelfte(tmp_path, d, monkeypatch)
    assert eins["fertig"] == 3 and "CYPHERDJ_LAUF_VORHER" in env
    monkeypatch.setattr(lauf, "waehle_stufen", lambda namen: (versions_stufe(d, "2"),))
    assert lauf.cli(["--nacht"], env=env, lauf_kw=_cli_seams({"code": lambda: "gleich"})) == 0
    zwei = _stand(tmp_path)["letzte_nacht"]
    assert (zwei["fertig"], zwei["fehler"], zwei["von"], zwei["nacht"]) == (12, 0, eins["von"], True)       # all twelve, from the first start
    assert zwei["dauer_s"] >= eins["dauer_s"] and zwei["tempo_s_je_track"] is not None


def test_a_restart_keeps_the_sums_over_several_pieces_and_the_failure_reasons(tmp_path, d, monkeypatch):
    env, _ = _umgebung_der_ersten_haelfte(tmp_path, d, monkeypatch)
    vorher = json.loads(env["CYPHERDJ_LAUF_VORHER"])
    vorher.update({"fehler": 2, "gruende": {"zeitlimit": 2}})
    env["CYPHERDJ_LAUF_VORHER"] = json.dumps(vorher)
    monkeypatch.setattr(lauf, "waehle_stufen", lambda namen: (versions_stufe(d, "2"),))
    assert lauf.cli(["--nacht"], env=env, lauf_kw=_cli_seams({"code": lambda: "gleich"})) == 0
    n = _stand(tmp_path)["letzte_nacht"]
    assert (n["fertig"], n["fehler"], n["gruende"]) == (12, 2, {"zeitlimit": 2})


@pytest.mark.parametrize("wert", ["kein json", "[1, 2]", '{"von": "gestern", "fertig": "viele"}', "null", ""])
def test_a_damaged_hand_over_of_the_counters_is_ignored(tmp_path, d, wert):
    _posten(tmp_path, 2)
    l = _lauf(tmp_path, [versions_stufe(d, "1")], code=lambda: "gleich", vorher=lauf.vorher_aus(wert))
    assert l.laufe() == 0 and _stand(tmp_path)["letzte_nacht"]["fertig"] == 2
