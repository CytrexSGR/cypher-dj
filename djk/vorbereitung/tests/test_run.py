"""Runner of the preparation run (library plan task 10): lock, resume, priorities, failures, the silence gate, stop, state file, journal.

Fake stages: stub commands that sleep a little and create the file the stage's `fertig` looks for. Children run in the plain mode (no systemd),
so the tests need no user manager; the one test that does skips without one and uses the instance suffix `lt` for its units, never the core.
`treiber` at the end of the file is the runner in a process of its own (kill tests): the test starts this very file as a script."""
import fcntl
import json
import os
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timedelta
from functools import partial
from pathlib import Path

import pytest

from vorbereitung import job as auftrag, kind, run as lauf, paths as pfade, quiet as ruhe, stages as stufen

DJK = Path(__file__).resolve().parents[2]
PY = sys.executable
MIT_UNIT = pytest.mark.skipif(not kind.benutzerverwaltung(), reason="no systemd user manager")

STUB = r'''
import os, sys, time
name, sha, d, dauer, modus = sys.argv[1:6]
def log(w):
    with open(os.path.join(d, "calls.log"), "a") as f:
        f.write(w + " " + name + " " + sha + "\n")
log("start")
if os.path.exists(os.path.join(d, "haenge")) and not os.path.exists(os.path.join(d, "schnell")):
    time.sleep(60)
time.sleep(float(dauer))
if modus == "fehl":
    sys.stderr.write("RuntimeError: kaputt " + name + "\n")
    sys.exit(2)
if modus == "ohne_takt":
    sys.stderr.write("einzeln: ohne_takt: zu wenige Schlaege: 0 < 8\n")
    sys.exit(3)
if modus == "still":
    sys.exit(0)
os.makedirs(os.path.join(d, "fertig"), exist_ok=True)
p = os.path.join(d, "fertig", name + "-" + sha)
open(p + ".tmp", "w").close()
os.replace(p + ".tmp", p)
log("ende")
'''


def _sha(n: int) -> str:
    return f"{n:064x}"


def _prozesse(marke: str) -> list[int]:
    aus = []
    for p in Path("/proc").iterdir():
        if p.name.isdigit() and int(p.name) != os.getpid():
            try:
                if marke.encode() in (p / "cmdline").read_bytes():
                    aus.append(int(p.name))
            except OSError:
                pass
    return aus


def _warte_bis(bedingung, frist=10.0):
    ende = time.monotonic() + frist
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(0.05)
    return bedingung()


def stub_stufe(d: Path, name: str, braucht=(), dauer=0.0, fehl=(), still=(), marke="", nacht=True, taktlos=()) -> stufen.Stufe:
    """A stage whose command is the stub above. `fehl`: shas for which it exits 2, `still`: shas for which it exits 0 and writes nothing,
    `taktlos`: shas for which it exits 3 with the reason line of a track without a beat."""
    def fertig(sha, pfad, ctx):
        return (d / "fertig" / f"{name}-{sha}").exists()

    def befehl(sha, pfad, ctx):
        modus = "fehl" if sha in fehl else "still" if sha in still else "ohne_takt" if sha in taktlos else "ok"
        return [PY, "-c", STUB, name, sha, str(d), str(dauer), modus, marke]

    return stufen.Stufe(name, "1", nacht, 1.0, tuple(braucht), fertig, befehl, 256)


def aufnahmen(d: Path) -> list[tuple[str, str, str]]:
    try:
        return [tuple(z.split(" ")) for z in (d / "calls.log").read_text().splitlines()]
    except OSError:
        return []


def _enden(d: Path) -> list[tuple[str, str]]:
    return [(n, s) for w, n, s in aufnahmen(d) if w == "ende"]


class Schalter:
    """A silence function the test turns by hand."""
    def __init__(self, still=True):
        self.still, self.grund = still, "musik"

    def __call__(self):
        return ruhe.Urteil(self.still, "" if self.still else self.grund)


def _ctx(tmp: Path) -> stufen.Kontext:
    return stufen.Kontext(analyse=tmp / "analyse", inhalt=tmp / "inhalt", cdj_welle=tmp / "cdj", seite_welle=tmp / "seite",
                          sicherung=tmp / "sicherung", python=PY, djk=DJK)


def _posten(tmp: Path, n=3, prioritaet="bestand", dateien=True) -> list[str]:
    """n queue rows with a real (empty) audio file each; the queue file lies in the state folder of the test."""
    q = auftrag.Auftrag(tmp / "zustand" / pfade.AUFTRAG)
    shas = [_sha(i + 1) for i in range(n)]
    q.fuege_hinzu(shas, prioritaet)
    (tmp / "audio").mkdir(exist_ok=True)
    con = sqlite3.connect(q.pfad)
    for i, s in enumerate(shas):
        f = tmp / "audio" / f"Tänzer's #{i + 1}.mp3"
        if dateien:
            f.write_bytes(b"x")
        con.execute("UPDATE posten SET pfad = ? WHERE sha = ?", (str(f), s))
    con.commit()
    con.close()
    return shas


def _lauf(tmp: Path, liste, **kw) -> lauf.Lauf:
    kw.setdefault("starte", partial(kind.starte, modus="einfach", takt_s=0.2))
    kw.setdefault("ruhe", Schalter())
    kw.setdefault("takt_s", 0.2)
    kw.setdefault("scheibe", lambda: None)
    kw.setdefault("streuner", lambda: 0)
    kw.setdefault("laeufer", None)
    return lauf.Lauf(tmp / "zustand", _ctx(tmp), liste=tuple(liste), **kw)


def _stand(tmp: Path) -> dict:
    return json.loads((tmp / "zustand" / pfade.STAND).read_text())


def _journal(tmp: Path) -> list[dict]:
    try:
        return [json.loads(z) for z in (tmp / "zustand" / pfade.JOURNAL).read_text().splitlines()]
    except OSError:
        return []


def _zustaende(tmp: Path) -> dict[str, str]:
    con = sqlite3.connect(tmp / "zustand" / pfade.AUFTRAG)
    try:
        return dict(con.execute("SELECT sha, zustand FROM posten"))
    finally:
        con.close()


def _im_hintergrund(l: lauf.Lauf) -> dict:
    erg: dict = {}
    t = threading.Thread(target=lambda: erg.setdefault("rc", l.laufe()), daemon=True)
    t.start()
    erg["thread"] = t
    return erg


@pytest.fixture
def d(tmp_path):
    (tmp_path / "stub").mkdir()
    return tmp_path / "stub"


# ---- silence gate: the interface of this task (the full rules are task 12) ---------------------------------------------------------------

def test_the_core_unit_is_named_per_instance():
    assert ruhe.kern_einheit("") == "cypherdj-kern"
    assert ruhe.kern_einheit("j") == "cypherdj-kern-j"


def test_a_pause_file_or_a_running_core_is_not_silent_otherwise_it_is(tmp_path):
    pause = tmp_path / "pause"
    aktiv: set[str] = set()
    seams = {"kerne": lambda: aktiv, "messung": lambda: False, "cdj_aktiv": lambda: False}
    u = ruhe.pruefe("j", pause=pause, **seams)
    assert (u.still, u.grund) == (True, "")
    aktiv.add("cypherdj-kern-j")
    u = ruhe.pruefe("j", pause=pause, **seams)
    assert (u.still, u.grund) == (False, "kern")
    pause.write_text("")
    aktiv.clear()
    assert ruhe.pruefe("j", pause=pause, **seams).grund == "pause"
    assert ruhe.still("j", pause=pause, **seams) is False


def test_without_systemctl_there_is_no_core(monkeypatch):
    def kaputt(*a, **k):
        raise FileNotFoundError("systemctl")
    monkeypatch.setattr(subprocess, "run", kaputt)
    assert ruhe.aktive_kerne() == set()


# ---- selecting stages and the window -----------------------------------------------------------------------------------------------------

def test_stage_names_of_the_command_line_come_in_list_order():
    assert [s.name for s in lauf.waehle_stufen("welle_seite,inhalt")] == ["inhalt", "welle_seite"]
    assert [s.name for s in lauf.waehle_stufen("")] == [s.name for s in stufen.nacht_stufen()]


@pytest.mark.parametrize("namen", ["render", "gibtsnicht", "inhalt,render"])
def test_unknown_stages_and_render_are_refused(namen):
    with pytest.raises(ValueError):
        lauf.waehle_stufen(namen)


def test_until_is_a_time_of_today_or_an_absolute_time():
    jetzt = datetime(2026, 12, 8, 3, 30)
    assert lauf.bis_aus("08:00", jetzt) == datetime(2026, 12, 8, 8, 0)
    assert lauf.bis_aus("03:00", jetzt) == datetime(2026, 12, 8, 3, 0)    # in the past stays in the past: the run does nothing
    assert lauf.bis_aus("2026-12-09T08:00", jetzt) == datetime(2026, 12, 9, 8, 0)
    assert lauf.bis_aus(None, jetzt) is None
    for schlecht in ("8", "25:00", "08:61", "morgen"):
        with pytest.raises(ValueError):
            lauf.bis_aus(schlecht, jetzt)


# ---- the run ----------------------------------------------------------------------------------------------------------------------------

def test_every_track_gets_every_missing_stage_once_and_the_row_ends_done(tmp_path, d):
    shas = _posten(tmp_path, 3)
    liste = [stub_stufe(d, "analyse"), stub_stufe(d, "inhalt", ("analyse",)), stub_stufe(d, "welle", ())]
    assert _lauf(tmp_path, liste, jobs=2).laufe() == 0
    assert set(_zustaende(tmp_path).values()) == {"fertig"}
    assert sorted(_enden(d)) == sorted((n, s) for n in ("analyse", "inhalt", "welle") for s in shas)
    st = _stand(tmp_path)
    assert (st["laeuft"], st["fertig"], st["offen"], st["gesamt"], st["aktuell"]) == (False, 3, 0, 3, [])
    assert st["letzte_nacht"]["fertig"] == 3 and st["letzte_nacht"]["fehler"] == 0 and st["letzte_nacht"]["dauer_s"] >= 0


def test_a_track_with_every_stage_done_starts_no_child(tmp_path, d):
    shas = _posten(tmp_path, 2)
    liste = [stub_stufe(d, "analyse")]
    (d / "fertig").mkdir()
    for s in shas:
        (d / "fertig" / f"analyse-{s}").write_text("")
    assert _lauf(tmp_path, liste).laufe() == 0
    assert aufnahmen(d) == [] and set(_zustaende(tmp_path).values()) == {"fertig"}


def test_a_stage_that_fails_twice_gives_error_and_the_next_track_runs(tmp_path, d):
    shas = _posten(tmp_path, 2)
    liste = [stub_stufe(d, "analyse", fehl={shas[0]})]
    assert _lauf(tmp_path, liste).laufe() == 0
    z = _zustaende(tmp_path)
    assert (z[shas[0]], z[shas[1]]) == ("fehler", "fertig")
    assert [w for w, n, s in aufnahmen(d) if s == shas[0]] == ["start", "start"]            # two attempts, no third
    zeile = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zeile(shas[0])
    assert zeile.stufe == "analyse" and zeile.grund == "RuntimeError: kaputt analyse" and zeile.versuche == 1
    assert _stand(tmp_path)["fehler"] == 1 and _stand(tmp_path)["letzte_nacht"]["fehler"] == 1


def test_a_track_without_a_beat_is_booked_as_such_after_one_attempt_and_is_no_error(tmp_path, d):
    shas = _posten(tmp_path, 3)
    liste = [stub_stufe(d, "analyse", taktlos={shas[0]}), stub_stufe(d, "inhalt", braucht=("analyse",))]
    assert _lauf(tmp_path, liste).laufe() == 0
    z = _zustaende(tmp_path)
    assert (z[shas[0]], z[shas[1]], z[shas[2]]) == ("ohne_takt", "fertig", "fertig")
    assert [w for w, n, s in aufnahmen(d) if s == shas[0]] == ["start"]                     # a beat that is not there does not come back on a second try
    assert not [1 for w, n, s in aufnahmen(d) if s == shas[0] and n == "inhalt"]            # what needs the analysis is skipped, as after any failure
    zeile = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zeile(shas[0])
    assert zeile.stufe == "analyse" and "ohne_takt: zu wenige Schlaege" in zeile.grund and zeile.versuche == 1
    st = _stand(tmp_path)
    assert (st["ohne_takt"], st["fehler"], st["fertig"]) == (1, 0, 2)
    assert st["letzte_nacht"]["ohne_takt"] == 1 and st["letzte_nacht"]["fehler"] == 0 and st["letzte_nacht"]["gruende"] == {}
    ende = [x for x in _journal(tmp_path) if x.get("ereignis") == "ende"][-1]
    assert ende["ohne_takt"] == 1 and ende["fehler"] == 0
    assert [x for x in _journal(tmp_path) if x.get("ereignis") == "ohne_takt"][0]["sha"] == shas[0]
    assert not [x for x in _journal(tmp_path) if x.get("ereignis") == "fehler"]


def test_many_tracks_without_a_beat_in_a_row_do_not_trip_the_series_brake(tmp_path, d):
    shas = _posten(tmp_path, 12)
    assert _lauf(tmp_path, [stub_stufe(d, "analyse", taktlos=set(shas[:10]))]).laufe() == 0          # the brake's rc is 7
    z = _zustaende(tmp_path)
    assert sorted(z.values()) == ["fertig"] * 2 + ["ohne_takt"] * 10 and "halt" not in _stand(tmp_path)


def test_a_real_error_beside_the_missing_beat_stays_an_error(tmp_path, d):
    shas = _posten(tmp_path, 1)
    liste = [stub_stufe(d, "analyse", taktlos=set(shas)), stub_stufe(d, "welle_cue", fehl=set(shas))]
    assert _lauf(tmp_path, liste).laufe() == 0
    z = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zeile(shas[0])
    assert z.zustand == "fehler" and z.stufe == "welle_cue"


def test_the_counters_of_a_restarted_night_carry_the_tracks_without_a_beat():
    v = lauf.vorher_aus(json.dumps({"von": "2026-12-11T01:00:00", "fertig": 5, "fehler": 1, "ohne_takt": 4, "ohne_datei": 2}))
    assert v["ohne_takt"] == 4 and v["fertig"] == 5
    assert lauf.vorher_aus(json.dumps({"von": "2026-12-11T01:00:00"}))["ohne_takt"] == 0


def test_the_morning_summary_counts_failures_by_kind_unreachable_tracks_and_the_time_waiting_for_music(tmp_path, d):
    shas = _posten(tmp_path, 3)
    liste = [stub_stufe(d, "analyse", fehl={shas[0], shas[1]})]
    still = Schalter(False)
    l = _lauf(tmp_path, liste, ruhe=still)
    erg = _im_hintergrund(l)
    assert _warte_bis(lambda: (tmp_path / "zustand" / pfade.STAND).exists() and _stand(tmp_path).get("pause_grund") == "musik", 5.0)
    time.sleep(1.0)
    still.still = True
    erg["thread"].join(30)
    assert erg["rc"] == 0
    n = _stand(tmp_path)["letzte_nacht"]
    assert (n["fertig"], n["fehler"]) == (1, 2)
    assert n["gruende"] == {"RuntimeError": 2}                          # by kind, not by the full text with names in it
    assert n["pausiert_s"] >= 0.9 and n["pausiert_s"] <= n["dauer_s"] + 1
    assert n["ohne_datei"] == 0 and n["tempo_s_je_track"] is not None
    assert [z for z in _journal(tmp_path) if z.get("ereignis") == "ende"][-1]["gruende"] == {"RuntimeError": 2}


def test_the_summary_of_a_run_with_a_missing_file_counts_it_as_unreachable_not_failed(tmp_path, d):
    _posten(tmp_path, 2, dateien=False)
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")]).laufe() == 0
    st = _stand(tmp_path)
    # no track was prepared and none failed: the line of an earlier night would stay, and there is none: no summary at all
    assert st["ohne_datei"] == 2 and "letzte_nacht" not in st


def test_the_reason_kinds_of_the_summary():
    k = lauf.grund_art
    assert [k(g) for g in ("zeitlimit", "haengt", "speicher", "RuntimeError: kaputt", "ValueError: x: y", "rc 2", "", "zu wenige Schlaege: 0 < 8")] == [
        "zeitlimit", "haengt", "speicher", "RuntimeError", "ValueError", "rc", "unbekannt", "zu wenige Schlaege"]


def test_a_failure_that_gets_through_on_the_second_attempt_is_not_a_failure(tmp_path, d):
    shas = _posten(tmp_path, 1)
    flaky = stub_stufe(d, "analyse", fehl={shas[0]})
    gut = stub_stufe(d, "analyse")
    befehle = iter([flaky.befehl, gut.befehl, gut.befehl])
    liste = [stufen.Stufe(**{**flaky.__dict__, "befehl": lambda sha, pfad, ctx: next(befehle)(sha, pfad, ctx)})]
    assert _lauf(tmp_path, liste).laufe() == 0
    assert _zustaende(tmp_path)[shas[0]] == "fertig"
    assert [w for w, n, s in aufnahmen(d)] == ["start", "start", "ende"]


def test_a_failed_analysis_skips_the_stages_that_need_it_but_not_the_others(tmp_path, d):
    shas = _posten(tmp_path, 2)
    liste = [stub_stufe(d, "analyse", fehl={shas[0]}), stub_stufe(d, "inhalt", ("analyse",)), stub_stufe(d, "welle")]
    assert _lauf(tmp_path, liste).laufe() == 0
    ersten = [(w, n) for w, n, s in aufnahmen(d) if s == shas[0]]
    assert ("start", "inhalt") not in ersten and ("ende", "welle") in ersten
    assert {n for w, n, s in aufnahmen(d) if s == shas[1] and w == "ende"} == {"analyse", "inhalt", "welle"}
    assert _zustaende(tmp_path)[shas[0]] == "fehler"


def test_a_stage_that_exits_zero_without_its_result_counts_as_failed(tmp_path, d):
    shas = _posten(tmp_path, 1)
    assert _lauf(tmp_path, [stub_stufe(d, "analyse", still={shas[0]})]).laufe() == 0
    z = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zeile(shas[0])
    assert (z.zustand, z.grund, z.stufe) == ("fehler", "kein_ergebnis", "analyse")


def test_a_missing_file_makes_the_row_unreachable_not_failed_and_it_comes_back(tmp_path, d):
    shas = _posten(tmp_path, 2, dateien=False)
    (tmp_path / "audio" / "Tänzer's #2.mp3").write_bytes(b"x")
    liste = [stub_stufe(d, "analyse")]
    assert _lauf(tmp_path, liste).laufe() == 0
    z = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zeile(shas[0])
    assert (z.zustand, z.grund) == ("ohne_datei", "datei_fehlt")
    assert _zustaende(tmp_path)[shas[1]] == "fertig" and _stand(tmp_path)["ohne_datei"] == 1
    (tmp_path / "audio" / "Tänzer's #1.mp3").write_bytes(b"x")                       # the drive is back
    assert _lauf(tmp_path, liste).laufe() == 0
    assert _zustaende(tmp_path)[shas[0]] == "fertig"


def test_at_most_n_tracks_are_taken(tmp_path, d):
    _posten(tmp_path, 5)
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")], max_tracks=2).laufe() == 0
    z = list(_zustaende(tmp_path).values())
    assert z.count("fertig") == 2 and z.count("offen") == 3


def test_stages_that_cannot_run_because_a_need_is_not_selected_give_the_row_back(tmp_path, d):
    shas = _posten(tmp_path, 2)
    assert _lauf(tmp_path, [stub_stufe(d, "inhalt", ("analyse",))]).laufe() == 0
    assert aufnahmen(d) == [] and set(_zustaende(tmp_path).values()) == {"offen"}
    assert {j["sha"] for j in _journal(tmp_path) if j.get("ereignis") == "blockiert"} == set(shas)


def test_a_row_added_with_priority_now_during_the_run_is_the_next_track(tmp_path, d):
    shas = _posten(tmp_path, 3)
    liste = [stub_stufe(d, "analyse", dauer=0.5)]
    erg = _im_hintergrund(_lauf(tmp_path, liste))
    assert _warte_bis(lambda: aufnahmen(d))
    q = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG)
    q.fuege_hinzu([shas[2]], "jetzt")
    erg["thread"].join(30)
    assert erg["rc"] == 0
    assert [s for w, n, s in aufnahmen(d) if w == "start"] == [shas[0], shas[2], shas[1]]


def test_the_journal_has_one_line_per_stage_and_the_state_file_is_written_atomically(tmp_path, d):
    shas = _posten(tmp_path, 1)
    assert _lauf(tmp_path, [stub_stufe(d, "analyse"), stub_stufe(d, "welle")]).laufe() == 0
    stufenzeilen = [j for j in _journal(tmp_path) if "stufe" in j and "ereignis" not in j]
    assert [(j["sha"], j["stufe"], j["status"], j["versuch"]) for j in stufenzeilen] == [(shas[0], "analyse", "ok", 1), (shas[0], "welle", "ok", 1)]
    assert all({"zeit", "s", "rc", "grund"} <= set(j) for j in stufenzeilen)
    assert [j["ereignis"] for j in _journal(tmp_path) if "ereignis" in j][:1] == ["start"] and _journal(tmp_path)[-1]["ereignis"] == "ende"
    assert sorted(p.name for p in (tmp_path / "zustand").iterdir() if p.name.startswith("stand")) == ["stand.json"]


def test_the_state_file_shows_what_runs_while_it_runs(tmp_path, d):
    shas = _posten(tmp_path, 2)
    (d / "haenge").write_text("")
    erg = _im_hintergrund(_lauf(tmp_path, [stub_stufe(d, "analyse")], jobs=2, bis=datetime.now() + timedelta(minutes=5)))
    assert _warte_bis(lambda: len([1 for w, n, s in aufnahmen(d) if w == "start"]) == 2)
    # the state file is a snapshot every beat: a track is listed (stage "") a moment before its stage is named, so wait for the named stages
    assert _warte_bis(lambda: [a["stufe"] for a in _stand(tmp_path).get("aktuell", [])] == ["analyse", "analyse"])
    st = _stand(tmp_path)
    assert (st["laeuft"], st["pid"], st["jobs"], st["gesamt"], st["offen"]) == (True, os.getpid(), 2, 2, 2)
    assert {a["sha"] for a in st["aktuell"]} == set(shas) and {a["stufe"] for a in st["aktuell"]} == {"analyse"}
    assert all({"titel", "seit"} <= set(a) for a in st["aktuell"]) and st["bis"] and st["seit"]
    (tmp_path / "zustand" / pfade.PAUSE).write_text("")
    erg["thread"].join(15)
    assert erg["rc"] == 0


# ---- stop, window, pause file ------------------------------------------------------------------------------------------------------------

def test_a_window_in_the_past_runs_nothing(tmp_path, d):
    _posten(tmp_path, 2)
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")], bis=datetime.now() - timedelta(minutes=1)).laufe() == 0
    assert aufnahmen(d) == [] and set(_zustaende(tmp_path).values()) == {"offen"}


def test_the_end_of_the_window_ends_a_running_child_and_gives_the_row_back(tmp_path, d):
    _posten(tmp_path, 1)
    (d / "haenge").write_text("")
    marke = "MARKE" + uuid.uuid4().hex[:12]
    t0 = time.monotonic()
    assert _lauf(tmp_path, [stub_stufe(d, "analyse", marke=marke)], bis=datetime.now() + timedelta(seconds=1.5)).laufe() == 0
    assert time.monotonic() - t0 < 10 and _prozesse(marke) == []
    assert set(_zustaende(tmp_path).values()) == {"offen"}


def test_a_pause_file_stops_the_run_children_end_and_rows_are_open_again(tmp_path, d):
    _posten(tmp_path, 3)
    (d / "haenge").write_text("")
    marke = "MARKE" + uuid.uuid4().hex[:12]
    erg = _im_hintergrund(_lauf(tmp_path, [stub_stufe(d, "analyse", marke=marke)], jobs=2))
    assert _warte_bis(lambda: len(_prozesse(marke)) == 2)
    (tmp_path / "zustand" / pfade.PAUSE).write_text("")
    erg["thread"].join(15)
    assert erg["rc"] == 0 and _prozesse(marke) == []
    assert sorted(_zustaende(tmp_path).values()) == ["offen"] * 3
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")]).laufe() == 0 and len([1 for w, n, s in aufnahmen(d) if w == "start"]) == 2   # nothing new


def test_music_starting_ends_all_three_children_within_five_seconds_and_the_run_goes_on_when_it_is_silent_again(tmp_path, d):
    shas = _posten(tmp_path, 3)
    (d / "haenge").write_text("")
    marke = "MARKE" + uuid.uuid4().hex[:12]
    still = Schalter(True)
    # default beat of the gate: every 2 s, the claim of the plan is five seconds
    l = lauf.Lauf(tmp_path / "zustand", _ctx(tmp_path), liste=(stub_stufe(d, "analyse", marke=marke),), jobs=3, ruhe=still,
                  starte=partial(kind.starte, modus="einfach", takt_s=0.2), scheibe=lambda: None, streuner=lambda: 0, laeufer=None)
    erg = _im_hintergrund(l)
    assert _warte_bis(lambda: len(_prozesse(marke)) == 3)
    still.still = False
    t0 = time.monotonic()
    assert _warte_bis(lambda: _prozesse(marke) == [], 5.0)
    assert time.monotonic() - t0 < 5.0
    assert _warte_bis(lambda: sorted(_zustaende(tmp_path).values()) == ["offen"] * 3, 3.0)      # nothing half done, no row stuck on "running"
    assert _warte_bis(lambda: _stand(tmp_path).get("pause_grund") == "musik", 3.0)
    assert not [1 for w, n, s in aufnahmen(d) if w == "ende"]
    (d / "schnell").write_text("")
    still.still = True
    erg["thread"].join(30)
    assert erg["rc"] == 0 and set(_zustaende(tmp_path).values()) == {"fertig"} and sorted(_enden(d)) == sorted(("analyse", s) for s in shas)
    assert "pause_grund" not in _stand(tmp_path)
    assert _stand(tmp_path)["letzte_nacht"]["pausiert_s"] > 0


def test_no_child_is_started_while_it_is_not_silent(tmp_path, d):
    _posten(tmp_path, 2)
    still = Schalter(False)
    erg = _im_hintergrund(_lauf(tmp_path, [stub_stufe(d, "analyse")], ruhe=still))
    time.sleep(1.0)
    assert aufnahmen(d) == [] and _stand(tmp_path)["pause_grund"] == "musik"
    still.still = True
    erg["thread"].join(15)
    assert erg["rc"] == 0 and set(_zustaende(tmp_path).values()) == {"fertig"}


def test_stop_from_outside_ends_children_and_gives_rows_back(tmp_path, d):
    _posten(tmp_path, 2)
    (d / "haenge").write_text("")
    marke = "MARKE" + uuid.uuid4().hex[:12]
    l = _lauf(tmp_path, [stub_stufe(d, "analyse", marke=marke)], jobs=2)
    erg = _im_hintergrund(l)
    assert _warte_bis(lambda: len(_prozesse(marke)) == 2)
    l.anhalten()
    erg["thread"].join(15)
    assert erg["rc"] == 0 and _prozesse(marke) == [] and sorted(_zustaende(tmp_path).values()) == ["offen"] * 2
    assert _stand(tmp_path)["laeuft"] is False


# ---- lock, strays, orphans ----------------------------------------------------------------------------------------------------------------

def test_a_second_runner_refuses_and_kills_nothing(tmp_path, d):
    _posten(tmp_path, 2)
    (tmp_path / "zustand").mkdir(exist_ok=True)
    fremd = subprocess.Popen([PY, "-c", "import time; time.sleep(30)", "MARKE-fremd"])
    aufrufe = []
    sperre = open(tmp_path / "zustand" / pfade.SPERRE, "w")
    fcntl.flock(sperre, fcntl.LOCK_EX | fcntl.LOCK_NB)
    try:
        l = _lauf(tmp_path, [stub_stufe(d, "analyse")], streuner=lambda: aufrufe.append(1) or 0)
        assert l.laufe() == lauf.RC_LAEUFT
        assert aufrufe == [] and aufnahmen(d) == [] and fremd.poll() is None
        assert set(_zustaende(tmp_path).values()) == {"offen"}
    finally:
        fcntl.flock(sperre, fcntl.LOCK_UN)
        sperre.close()
        fremd.kill()
        fremd.wait()
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")]).laufe() == 0           # the lock is free again


def test_the_lock_dies_with_the_runner(tmp_path, d):
    _posten(tmp_path, 1)
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")]).laufe() == 0
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")]).laufe() == 0


def test_strays_are_stopped_after_the_lock_and_orphaned_rows_are_reset_before_the_first_track(tmp_path, d):
    shas = _posten(tmp_path, 2)
    q = auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG)
    q.nimm(shas[0], pid=4_000_000)                                           # a runner that is gone
    ereignisse = []
    l = _lauf(tmp_path, [stub_stufe(d, "analyse")], streuner=lambda: ereignisse.append("streuner") or 2)
    assert l.laufe() == 0
    assert ereignisse == ["streuner"] and set(_zustaende(tmp_path).values()) == {"fertig"}
    fort = [j for j in _journal(tmp_path) if j.get("ereignis") == "fortsetzung"]
    assert len(fort) == 1 and fort[0]["verwaiste"] == 1 and fort[0]["streuner"] == 2


def test_unit_names_of_strays_are_told_apart_by_instance():
    namen = ["cypherdj-vorbereitung-kind-3.service", "cypherdj-vorbereitung-kind-4-j.service", "cypherdj-vorbereitung-kind-5-jj.service",
             "cypherdj-vorbereitung-nacht.service", "cypherdj-vorbereitung-nacht-j.service", "cypherdj-kern.service", "kind-3.service"]
    assert lauf.streuner_namen(namen, "") == ["cypherdj-vorbereitung-kind-3.service"]
    assert lauf.streuner_namen(namen, "j") == ["cypherdj-vorbereitung-kind-4-j.service"]


@MIT_UNIT
def test_a_stray_child_unit_of_the_instance_is_stopped_and_the_runner_unit_beside_it_is_not():
    i = "lt"
    kind_unit = f"cypherdj-vorbereitung-kind-91-{i}"
    nach_unit = f"cypherdj-vorbereitung-nacht-{i}"
    try:
        for u in (kind_unit, nach_unit):
            subprocess.run(["systemd-run", "--user", "--collect", f"--slice=cypherdj-vorbereitung-{i}.slice", f"--unit={u}", "sleep", "60"],
                           check=True, capture_output=True)
        assert lauf.streuner_stoppen(i) == 1
        assert _warte_bis(lambda: subprocess.run(["systemctl", "--user", "is-active", kind_unit], capture_output=True).returncode != 0, 8)
        assert subprocess.run(["systemctl", "--user", "is-active", nach_unit], capture_output=True, text=True).stdout.strip() == "active"
    finally:
        kind.scheibe_aufraeumen(i)


# ---- resume after a kill ----------------------------------------------------------------------------------------------------------------

TREIBER = ("import importlib.util, sys\n"
           "s = importlib.util.spec_from_file_location('test_lauf', sys.argv[1])\nm = importlib.util.module_from_spec(s)\n"
           "s.loader.exec_module(m)\nsys.exit(m.treiber(sys.argv[2:]))\n")


def treiber(argv: list[str]) -> int:
    """The runner in its own process: python treiber.py <test_run.py> <folder> <tracks> <stage seconds> <jobs> <marker>."""
    ordner, n, dauer, jobs, marke = Path(argv[0]), int(argv[1]), float(argv[2]), int(argv[3]), argv[4]
    d = ordner / "stub"
    d.mkdir(parents=True, exist_ok=True)
    if not (ordner / "zustand" / pfade.AUFTRAG).exists():
        _posten(ordner, n)
    liste = [stub_stufe(d, "analyse", dauer=dauer, marke=marke), stub_stufe(d, "inhalt", ("analyse",), dauer=dauer, marke=marke),
             stub_stufe(d, "welle", dauer=dauer, marke=marke)]
    return _lauf(ordner, liste, jobs=jobs).laufe()


def _treiber_starten(tmp: Path, n, dauer, jobs, marke):
    skript = tmp / "treiber.py"
    skript.write_text(TREIBER)
    env = {**os.environ, "PYTHONPATH": str(DJK)}
    return subprocess.Popen([PY, str(skript), str(Path(__file__).resolve()), str(tmp), str(n), str(dauer), str(jobs), marke], env=env,
                            stderr=subprocess.PIPE, text=True)


def test_resume_after_kill_9_gives_the_end_state_of_an_uninterrupted_run_and_no_stage_twice(tmp_path):
    glatt, kaputt = tmp_path / "glatt", tmp_path / "kaputt"
    glatt.mkdir()
    kaputt.mkdir()
    m1, m2 = "MARKE" + uuid.uuid4().hex[:12], "MARKE" + uuid.uuid4().hex[:12]
    p = _treiber_starten(glatt, 4, 0.3, 2, m1)
    assert p.wait(60) == 0, p.stderr.read()
    erster = _treiber_starten(kaputt, 4, 0.3, 2, m2)
    assert _warte_bis(lambda: len(_enden(kaputt / "stub")) >= 3, 30)
    erster.send_signal(signal.SIGKILL)
    erster.wait()
    for pid in _prozesse(m2):                                                # what BindsTo does for a unit child
        os.kill(pid, signal.SIGKILL)
    assert len(_enden(kaputt / "stub")) < 12                                   # killed in the middle, not after the end
    zweiter = _treiber_starten(kaputt, 4, 0.3, 2, m2)
    assert zweiter.wait(60) == 0, zweiter.stderr.read()
    assert _zustaende_ohne_sha(kaputt) == _zustaende_ohne_sha(glatt) == ["fertig"] * 4
    enden = _enden(kaputt / "stub")
    assert len(enden) == len(set(enden)) == 12                                 # every stage of every track finished exactly once
    assert sorted(p.name for p in (kaputt / "stub" / "fertig").iterdir()) == sorted(p.name for p in (glatt / "stub" / "fertig").iterdir())
    assert sum(1 for j in _journal(kaputt) if j.get("ereignis") == "start") == 2
    assert any(j.get("ereignis") == "fortsetzung" and j["verwaiste"] >= 1 for j in _journal(kaputt))   # the journal shows the resume


def _zustaende_ohne_sha(tmp):
    return sorted(_zustaende(tmp).values())


def test_sigterm_ends_the_children_and_gives_the_rows_back_with_exit_zero(tmp_path):
    (tmp_path / "stub").mkdir()
    (tmp_path / "stub" / "haenge").write_text("")
    marke = "MARKE" + uuid.uuid4().hex[:12]
    p = _treiber_starten(tmp_path, 3, 0.1, 2, marke)
    assert _warte_bis(lambda: len([x for x in _prozesse(marke) if x != p.pid]) == 2, 20)       # the runner's own command line carries the marker too
    p.send_signal(signal.SIGTERM)
    assert p.wait(20) == 0
    assert _prozesse(marke) == [] and sorted(_zustaende(tmp_path).values()) == ["offen"] * 3
    assert _stand(tmp_path)["laeuft"] is False


# ---- --einmal ------------------------------------------------------------------------------------------------------------------------------

def test_once_runs_one_named_track_at_priority_now_and_answers_the_result(tmp_path, d):
    shas = _posten(tmp_path, 3)
    liste = [stub_stufe(d, "analyse"), stub_stufe(d, "inhalt", ("analyse",))]
    rc, antwort = _lauf(tmp_path, liste).einmal(shas[1])
    assert rc == 0 and antwort["sha"] == shas[1] and antwort["zustand"] == "fertig"
    assert [(s["stufe"], s["status"]) for s in antwort["stufen"]] == [("analyse", "ok"), ("inhalt", "ok")]
    z = _zustaende(tmp_path)
    assert (z[shas[0]], z[shas[1]], z[shas[2]]) == ("offen", "fertig", "offen")
    assert auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zeile(shas[1]).prioritaet == 0


def test_once_answers_a_failure_and_works_even_when_the_studio_is_not_silent(tmp_path, d):
    shas = _posten(tmp_path, 1)
    rc, antwort = _lauf(tmp_path, [stub_stufe(d, "analyse", fehl={shas[0]})], ruhe=Schalter(False)).einmal(shas[0])
    assert rc == 1 and antwort["zustand"] == "fehler" and antwort["grund"] == "RuntimeError: kaputt analyse"


def test_once_refuses_an_unknown_or_excluded_track(tmp_path, d):
    shas = _posten(tmp_path, 2)
    con = sqlite3.connect(tmp_path / "zustand" / pfade.AUFTRAG)
    con.execute("UPDATE posten SET zustand = 'ausgeschlossen', grund = 'laenge' WHERE sha = ?", (shas[1],))
    con.commit()
    con.close()
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")]).einmal(_sha(99))[0] == 2
    rc, antwort = _lauf(tmp_path, [stub_stufe(d, "analyse")]).einmal(shas[1])
    assert rc == 2 and antwort["grund"] == "ausgeschlossen" and aufnahmen(d) == []


def test_once_while_a_runner_holds_the_lock_raises_the_priority_and_runs_nothing(tmp_path, d):
    shas = _posten(tmp_path, 2)
    sperre = open(tmp_path / "zustand" / pfade.SPERRE, "w")
    fcntl.flock(sperre, fcntl.LOCK_EX | fcntl.LOCK_NB)
    try:
        rc, antwort = _lauf(tmp_path, [stub_stufe(d, "analyse")]).einmal(shas[1])
    finally:
        sperre.close()
    assert rc == lauf.RC_LAEUFT and antwort["grund"] == "vorbereitung_laeuft" and aufnahmen(d) == []
    assert auftrag.Auftrag(tmp_path / "zustand" / pfade.AUFTRAG).zeile(shas[1]).prioritaet == 0


# ---- command line ---------------------------------------------------------------------------------------------------------------------

def test_the_command_line_refuses_bad_arguments_with_a_usage_error(capsys):
    for argv in (["--jobs", "0"], ["--stufen", "render"], ["--bis", "25:00"], ["--max", "-1"], ["--gibtsnicht"]):
        assert lauf.cli(argv) == 2
    assert "vorbereitung lauf" in capsys.readouterr().err


def test_the_command_line_runs_an_empty_queue_on_a_test_instance_and_writes_the_state(tmp_path):
    env = {**os.environ, "PYTHONPATH": str(DJK), "CYPHERDJ_INSTANZ": "lt", "CYPHERDJ_VORBEREITUNG": str(tmp_path / "zustand"), "HOME": str(tmp_path)}
    try:
        r = subprocess.run([PY, "-m", "vorbereitung", "lauf", "--jobs", "1", "--max", "1"], cwd=DJK, env=env, capture_output=True, text=True, timeout=60)
        assert r.returncode == 0, r.stderr
        assert json.loads((tmp_path / "zustand" / pfade.STAND).read_text())["laeuft"] is False
    finally:
        if kind.benutzerverwaltung():
            kind.scheibe_aufraeumen("lt")


def test_pause_pressed_during_a_run_counts_only_the_time_since_the_press(tmp_path, d):
    l = _lauf(tmp_path, [stub_stufe(d, "analyse")])
    (tmp_path / "zustand").mkdir(exist_ok=True)
    (tmp_path / "zustand" / pfade.PAUSE).write_text("")
    l._takt()                                                       # a beat of the main loop while the workers wind down
    assert 0.0 <= l.bisherige()["pausiert_s"] < 5.0


def test_a_run_started_with_the_pause_file_present_has_not_waited_longer_than_it_ran(tmp_path, d):
    (tmp_path / "zustand").mkdir(exist_ok=True)
    (tmp_path / "zustand" / pfade.PAUSE).write_text("")
    assert _lauf(tmp_path, [stub_stufe(d, "analyse")]).laufe() == 0
    ende = [z for z in _journal(tmp_path) if z["ereignis"] == "ende"]
    assert 0 <= ende[0]["pausiert_s"] < 5
