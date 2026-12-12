"""Argument lists of the transient units (library plan task 9): names with the instance suffix, caps, no scope, one argument per word.
Pure functions: nothing here starts a process."""
import pytest

from vorbereitung import kind, unit

PFAD = "/musik/Müller & Söhne/Tänzer's #1 (Ünderground).mp3"


def _eig(args):
    """The values of all `-p NAME=VALUE` pairs."""
    return [args[i + 1] for i, a in enumerate(args) if a == "-p"]


def test_names_with_and_without_instance_suffix():
    assert unit.scheibe("") == "cypherdj-vorbereitung.slice"
    assert unit.scheibe("j") == "cypherdj-vorbereitung-j.slice"
    assert unit.kind_einheit(3, "") == "cypherdj-vorbereitung-kind-3"
    assert unit.kind_einheit(3, "j") == "cypherdj-vorbereitung-kind-3-j"
    assert unit.laeufer_einheit("nacht", "") == "cypherdj-vorbereitung-nacht"
    assert unit.laeufer_einheit("jetzt", "l") == "cypherdj-vorbereitung-jetzt-l"


@pytest.mark.parametrize("schlecht", ["J", "j-k", "j k", "../x", "1a", "abcdefghi", "j.slice"])
def test_bad_instance_is_refused(schlecht):
    with pytest.raises(ValueError):
        unit.scheibe(schlecht)
    with pytest.raises(ValueError):
        unit.kind_einheit(1, schlecht)


def test_bad_runner_kind_is_refused():
    with pytest.raises(ValueError):
        unit.laeufer_einheit("nacht-x", "")


def test_slice_properties():
    assert unit.scheibe_eigenschaften() == ["CPUWeight=10", "MemoryMax=28G", "MemorySwapMax=0"]


def test_child_arguments_cap_slice_and_no_scope():
    a = unit.kind_argumente(["/py/python", "-m", "werkstatt.single", "--quelle", PFAD], nr=4, instanz="j", speicher_mb=6144,
                            zeitlimit_s=1200, cwd="/work/dir", laeufer="cypherdj-vorbereitung-nacht-j")
    assert a[:2] == ["systemd-run", "--user"]
    assert "--scope" not in a
    for flag in ("--collect", "--wait", "--pipe", "--slice=cypherdj-vorbereitung-j.slice", "--unit=cypherdj-vorbereitung-kind-4-j",
                 "--working-directory=/work/dir"):
        assert flag in a
    e = _eig(a)
    for p in ("MemoryMax=6144M", "MemorySwapMax=0", "CPUWeight=10", "Nice=19", "IOSchedulingClass=idle", "RuntimeMaxSec=1200",
              "TimeoutStopSec=3", "BindsTo=cypherdj-vorbereitung-nacht-j.service", "After=cypherdj-vorbereitung-nacht-j.service"):
        assert p in e, p
    # the command comes last, after "--", one argument per word: the path with umlauts, an apostrophe, spaces and "#" stays one word
    i = a.index("--")
    assert a[i + 1:] == ["/py/python", "-m", "werkstatt.single", "--quelle", PFAD]


def test_child_without_runner_unit_has_no_binding():
    a = unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=256, zeitlimit_s=600)
    e = _eig(a)
    assert not [p for p in e if p.startswith(("BindsTo=", "After="))]
    assert "--slice=cypherdj-vorbereitung.slice" in a and "--unit=cypherdj-vorbereitung-kind-1" in a
    assert not [x for x in a if x.startswith("--working-directory")]


def test_child_environment_goes_through_setenv():
    a = unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=256, zeitlimit_s=600, umgebung={"CYPHERDJ_INSTANZ": "j", "X": "a b=c"})
    assert "--setenv=CYPHERDJ_INSTANZ=j" in a and "--setenv=X=a b=c" in a


def test_child_limits_must_be_positive_whole_numbers():
    with pytest.raises(ValueError):
        unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=0, zeitlimit_s=60)
    with pytest.raises(ValueError):
        unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=64, zeitlimit_s=0)
    with pytest.raises(ValueError):
        unit.kind_argumente([], nr=1, instanz="", speicher_mb=64, zeitlimit_s=60)


def test_runner_arguments_lie_in_the_slice_and_are_not_waited_for():
    a = unit.laeufer_argumente("nacht", ["/py/python", "-m", "vorbereitung", "lauf", "--nacht"], instanz="j", zeitlimit_s=7 * 3600)
    assert a[:2] == ["systemd-run", "--user"]
    assert "--scope" not in a and "--wait" not in a
    assert "--slice=cypherdj-vorbereitung-j.slice" in a and "--unit=cypherdj-vorbereitung-nacht-j" in a and "--collect" in a
    e = _eig(a)
    assert f"RuntimeMaxSec={25200 + unit.GNADE_S}" in e and "CPUWeight=10" in e and "Nice=19" in e
    assert a[a.index("--") + 1:] == ["/py/python", "-m", "vorbereitung", "lauf", "--nacht"]


def test_the_runner_unit_outlives_the_window_by_a_grace_period_so_its_own_end_is_not_a_timeout():
    """Night 2026-12-10: RuntimeMaxSec equal to the window end killed the runner at 08:00 exactly while it wrote `ende`: the unit ended `failed (timeout)`.
    The runner ends itself at `--bis`; the backstop only has to catch a runner that hangs, so it comes after the grace period."""
    assert unit.GNADE_S >= unit.LAEUFER_STOP_S + 3 * unit.KIND_STOP_S      # time to end the children and write the state and the journal
    for a, fenster in ((unit.laeufer_argumente("nacht", ["x"], zeitlimit_s=7 * 3600), 7 * 3600),
                       (unit.nacht_argumente(unit.Nacht(), python=PY), 7 * 3600),
                       (unit.zeitplan_argumente(unit.Nacht(), python=PY), 7 * 3600)):
        (rt,) = [p for p in _eig(a) if p.startswith("RuntimeMaxSec=")]
        assert int(rt.split("=")[1]) == fenster + unit.GNADE_S
    assert not [p for p in _eig(unit.laeufer_argumente("nacht", ["x"])) if p.startswith("RuntimeMaxSec=")]   # no window, no backstop


# ---- task 12: the night window, the runner and timer arguments, planen() -----------------------------------------------------------------

import json
import os
import subprocess
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path

PY = "/py/python"
JETZT = datetime(2026, 12, 9, 0, 30)


def _nacht(**kw):
    return unit.Nacht(**kw)


def test_the_default_night_is_one_to_eight_with_three_jobs():
    n = unit.Nacht()
    assert (n.von, n.bis, n.jobs) == ("01:00", "08:00", 3)
    assert n.dauer_s == 7 * 3600 and n.kreuzt_mitternacht is False


def test_a_window_across_midnight_has_the_right_length():
    n = unit.Nacht(von="22:30", bis="06:00")
    assert n.kreuzt_mitternacht is True and n.dauer_s == 7 * 3600 + 1800


@pytest.mark.parametrize("von, bis", [("1:00", "08:00"), ("25:00", "08:00"), ("01:00", "08:60"), ("", "08:00"), ("01:00", "01:00"), ("01:00", None)])
def test_a_bad_window_is_refused(von, bis):
    with pytest.raises(ValueError):
        unit.Nacht(von=von, bis=bis)


@pytest.mark.parametrize("jobs", [0, 4, -1, 2.5, True, "3"])
def test_jobs_must_fit_the_slice(jobs):
    with pytest.raises(ValueError):
        unit.Nacht(jobs=jobs)


def test_config_is_read_from_the_state_folder_and_falls_back_to_defaults(tmp_path):
    assert unit.lade_nacht(tmp_path) == unit.Nacht()                              # no file
    (tmp_path / "nacht.json").write_text(json.dumps({"von": "23:00", "bis": "07:30", "jobs": 2}), encoding="utf-8")
    assert unit.lade_nacht(tmp_path) == unit.Nacht(von="23:00", bis="07:30", jobs=2)
    (tmp_path / "nacht.json").write_text(json.dumps({"bis": "09:15"}), encoding="utf-8")
    assert unit.lade_nacht(tmp_path) == unit.Nacht(bis="09:15")                    # a missing key keeps its default
    for kaputt in ("", "not json", "[]", json.dumps({"von": "x"}), json.dumps({"jobs": 99})):
        (tmp_path / "nacht.json").write_text(kaputt, encoding="utf-8")
        assert unit.lade_nacht(tmp_path) == unit.Nacht(), kaputt                   # a damaged file never stops the night: defaults


def test_runner_arguments_of_a_night_carry_the_spec_properties():
    a = unit.nacht_argumente(unit.Nacht(), instanz="l", python=PY, cwd="/work/djk", umgebung={"CYPHERDJ_INSTANZ": "l"})
    assert a[:2] == ["systemd-run", "--user"]
    assert "--scope" not in a and "--wait" not in a and "--pipe" not in a
    for flag in ("--collect", "--unit=cypherdj-vorbereitung-nacht-l", "--slice=cypherdj-vorbereitung-l.slice", "--working-directory=/work/djk",
                 "--setenv=CYPHERDJ_INSTANZ=l"):
        assert flag in a, flag
    e = _eig(a)
    for p in ("Nice=19", "IOSchedulingClass=idle", "CPUWeight=10", "MemoryMax=2G", f"RuntimeMaxSec={25200 + unit.GNADE_S}", "TimeoutStopSec=15"):
        assert p in e, p
    assert a[a.index("--") + 1:] == [PY, "-m", "vorbereitung", "lauf", "--nacht", "--jobs", "3", "--bis", "08:00"]
    assert not [x for x in a if x.startswith("--on-calendar")]                       # the plain call: no timer


def test_timer_arguments_are_the_same_call_with_a_calendar():
    a = unit.zeitplan_argumente(unit.Nacht(jobs=2), instanz="l", python=PY, cwd="/work/djk")
    assert "--on-calendar=*-*-* 01:00" in a and "--timer-property=AccuracySec=1s" in a
    assert "--scope" not in a and "--wait" not in a
    assert "--unit=cypherdj-vorbereitung-nacht-l" in a and "--slice=cypherdj-vorbereitung-l.slice" in a
    e = _eig(a)
    assert f"RuntimeMaxSec={25200 + unit.GNADE_S}" in e and "MemoryMax=2G" in e and "TimeoutStopSec=15" in e
    assert a[a.index("--") + 1:] == [PY, "-m", "vorbereitung", "lauf", "--nacht", "--jobs", "2", "--bis", "08:00"]


def test_a_window_across_midnight_cannot_use_a_repeating_timer():
    """`--bis HH:MM` means that time today: for a window across midnight the timer is a single occurrence with the absolute end."""
    n = unit.Nacht(von="22:30", bis="06:00")
    with pytest.raises(ValueError):
        unit.zeitplan_argumente(n, instanz="l", python=PY)
    a = unit.zeitplan_argumente(n, instanz="l", python=PY, einmal_ab=datetime(2026, 12, 8, 22, 30))
    assert "--on-calendar=2026-12-08 22:30:00" in a
    assert a[a.index("--") + 1:][-2:] == ["--bis", "2026-12-09T06:00"]
    assert f"RuntimeMaxSec={27000 + unit.GNADE_S}" in _eig(a)


def test_start_now_is_its_own_unit_and_ends_at_the_next_window_end():
    a = unit.jetzt_argumente(unit.Nacht(), instanz="l", python=PY, jetzt=datetime(2026, 12, 8, 21, 0))
    assert "--unit=cypherdj-vorbereitung-jetzt-l" in a and "--scope" not in a and "--wait" not in a
    assert not [x for x in a if x.startswith("--on-calendar")]
    assert a[a.index("--") + 1:] == [PY, "-m", "vorbereitung", "lauf", "--jobs", "3", "--bis", "2026-12-09T08:00"]
    assert f"RuntimeMaxSec={39600 + unit.GNADE_S}" in _eig(a)                                         # 21:00 to 08:00 next day
    b = unit.jetzt_argumente(unit.Nacht(), instanz="l", python=PY, jetzt=datetime(2026, 12, 9, 3, 0))
    assert b[b.index("--bis") + 1] == "2026-12-09T08:00" and f"RuntimeMaxSec={18000 + unit.GNADE_S}" in _eig(b)
    c = unit.jetzt_argumente(unit.Nacht(), instanz="l", python=PY, jetzt=datetime(2026, 12, 9, 8, 0))
    assert c[c.index("--bis") + 1] == "2026-12-10T08:00"                            # exactly at the end: the next end


def test_start_now_may_name_its_own_end():
    a = unit.jetzt_argumente(unit.Nacht(), instanz="l", python=PY, jetzt=datetime(2026, 12, 8, 21, 0), bis=datetime(2026, 12, 8, 22, 0))
    assert a[a.index("--bis") + 1] == "2026-12-08T22:00" and f"RuntimeMaxSec={3600 + unit.GNADE_S}" in _eig(a)
    with pytest.raises(ValueError):
        unit.jetzt_argumente(unit.Nacht(), instanz="l", python=PY, jetzt=datetime(2026, 12, 8, 21, 0), bis=datetime(2026, 12, 8, 20, 0))


def test_next_start_is_today_before_the_window_and_tomorrow_after_it():
    assert unit.naechster_start(unit.Nacht(), datetime(2026, 12, 9, 0, 30)) == datetime(2026, 12, 9, 1, 0)
    assert unit.naechster_start(unit.Nacht(), datetime(2026, 12, 9, 1, 0)) == datetime(2026, 12, 10, 1, 0)
    assert unit.naechster_start(unit.Nacht(), datetime(2026, 12, 9, 23, 0)) == datetime(2026, 12, 10, 1, 0)


# -- planen(): the seam is a fake, nothing is started, nothing is written -------------------------------------------------------------------

class Attrappe:
    """The unit seam: knows which timers exist, records every call; `starte` adds the timer when the arguments say so."""

    def __init__(self, vorhanden=(), rc=0):
        self.timer = set(vorhanden)
        self.aufrufe: list[list[str]] = []
        self.rc = rc

    def timer_aktiv(self, name):
        return name in self.timer

    def fuehre_aus(self, args):
        self.aufrufe.append(args)
        if self.rc == 0:
            self.timer.add(next(x for x in args if x.startswith("--unit=")).split("=", 1)[1] + ".timer")
        return self.rc, "" if self.rc == 0 else "boom"

    def stoppe(self, name):
        self.timer.discard(name)
        return 0, ""


def _planen(tmp_path, seam, instanz="l", env=None, **kw):
    e = {"CYPHERDJ_INSTANZ": instanz, "CYPHERDJ_VORBEREITUNG": str(tmp_path / "zustand")}
    e.update(env or {})
    return unit.planen(instanz, seam=seam, python=PY, cwd="/work/djk", env=e, jetzt=JETZT, **kw)


def test_planen_arms_the_timer_once_and_is_idempotent(tmp_path):
    seam = Attrappe()
    erst = _planen(tmp_path, seam)
    assert erst["zustand"] == "geplant" and erst["einheit"] == "cypherdj-vorbereitung-nacht-l"
    assert len(seam.aufrufe) == 1 and "--on-calendar=*-*-* 01:00" in seam.aufrufe[0]
    assert "--setenv=CYPHERDJ_INSTANZ=l" in seam.aufrufe[0]                           # the runner finds its instance's state folder
    zweit = _planen(tmp_path, seam)
    assert zweit["zustand"] == "vorhanden" and len(seam.aufrufe) == 1                  # the timer exists: no second one


def test_planen_arms_a_second_time_when_the_timer_is_gone(tmp_path):
    seam = Attrappe()
    _planen(tmp_path, seam)
    seam.timer.clear()                                                                  # reboot or restart of the user manager
    assert _planen(tmp_path, seam)["zustand"] == "geplant" and len(seam.aufrufe) == 2


def test_planen_across_midnight_arms_the_next_single_occurrence(tmp_path):
    (tmp_path / "zustand").mkdir()
    (tmp_path / "zustand" / "nacht.json").write_text(json.dumps({"von": "22:30", "bis": "06:00"}), encoding="utf-8")
    seam = Attrappe()
    r = _planen(tmp_path, seam)
    assert r["zustand"] == "geplant" and r["naechster"] == "2026-12-09T22:30"
    assert "--on-calendar=2026-12-09 22:30:00" in seam.aufrufe[0] and seam.aufrufe[0][-1] == "2026-12-10T06:00"


def test_planen_reports_a_failed_start_and_arms_nothing(tmp_path):
    seam = Attrappe(rc=1)
    r = _planen(tmp_path, seam)
    assert r["zustand"] == "fehler" and "boom" in r["grund"]
    assert not seam.timer


def test_planen_refuses_a_live_name_inside_a_test_instance(tmp_path):
    """A process that belongs to test instance l must never arm (or touch) the live studio's unit."""
    seam = Attrappe()
    with pytest.raises(ValueError):
        unit.planen("", seam=seam, python=PY, cwd="/work/djk", env={"CYPHERDJ_INSTANZ": "l"}, jetzt=JETZT)
    with pytest.raises(ValueError):
        unit.planen("j", seam=seam, python=PY, cwd="/work/djk", env={"CYPHERDJ_INSTANZ": "l"}, jetzt=JETZT)
    assert not seam.aufrufe and not seam.timer
    assert unit.planen("l", seam=seam, python=PY, cwd="/work/djk", env={"CYPHERDJ_INSTANZ": "l"}, jetzt=JETZT)["zustand"] == "geplant"


def test_planen_writes_no_file_anywhere(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    vorher = sorted(p.name for p in tmp_path.rglob("*"))
    seam = Attrappe()
    _planen(tmp_path, seam)
    _planen(tmp_path, seam)
    assert sorted(p.name for p in tmp_path.rglob("*")) == vorher == []


def test_entplanen_stops_the_timer_and_nothing_else(tmp_path):
    seam = Attrappe(vorhanden=["cypherdj-vorbereitung-nacht-l.timer"])
    assert unit.entplanen("l", seam=seam, env={"CYPHERDJ_INSTANZ": "l"})["zustand"] == "aus"
    assert not seam.timer and not seam.aufrufe
    assert unit.entplanen("l", seam=seam, env={"CYPHERDJ_INSTANZ": "l"})["zustand"] == "nicht_geplant"


# -- the real user manager: stub runner, a calendar every 10 seconds, instance suffix `ul` (never the core, never a test instance's units) ------

MIT_UNIT = pytest.mark.skipif(not kind.benutzerverwaltung(), reason="no systemd user manager")


@MIT_UNIT
def test_timer_units_on_a_real_user_manager_repeat_and_keep_their_children_in_the_slice(tmp_path):
    inst = "ul"
    marke = tmp_path / ("tick-" + uuid.uuid4().hex[:8])
    stub = ["sh", "-c", f"echo $$ >> {marke}; cat /proc/self/cgroup >> {marke}.cg; sleep 6"]
    seam = unit.Systemd()
    try:
        a = unit.zeitplan_argumente(unit.Nacht(), instanz=inst, python=PY, befehl=stub, kalender="*-*-* *:*:00/10")
        assert "--on-calendar=*-*-* *:*:00/10" in a
        rc, text = seam.fuehre_aus(a)
        assert rc == 0, text
        assert seam.timer_aktiv(unit.laeufer_einheit("nacht", inst) + ".timer")
        ende = time.monotonic() + 40
        while time.monotonic() < ende and (not marke.exists() or len(marke.read_text().split()) < 2):
            time.sleep(0.5)
        assert len(marke.read_text().split()) >= 2                                      # the transient calendar timer fires again on its own
        assert unit.scheibe(inst) in Path(str(marke) + ".cg").read_text()               # and the stub ran inside the instance's slice
        alle = subprocess.run(["systemctl", "--user", "show", unit.laeufer_einheit("nacht", inst) + ".service", "-p", "Nice,CPUWeight,MemoryMax"],
                              capture_output=True, text=True).stdout
        assert "Nice=19" in alle and "CPUWeight=10" in alle and "MemoryMax=2147483648" in alle
        r = seam.stoppe(unit.laeufer_einheit("nacht", inst) + ".timer")
        assert r[0] == 0
        assert not seam.timer_aktiv(unit.laeufer_einheit("nacht", inst) + ".timer")
    finally:
        subprocess.run(["systemctl", "--user", "stop", unit.laeufer_einheit("nacht", inst) + ".timer", unit.laeufer_einheit("nacht", inst) + ".service",
                        unit.scheibe(inst)], capture_output=True)


def test_command_line_answers_one_json_line(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("CYPHERDJ_INSTANZ", "l")
    monkeypatch.setenv("CYPHERDJ_VORBEREITUNG", str(tmp_path / "zustand"))
    seam = Attrappe()
    assert unit.cli(["planen"], seam=seam) == 0
    assert json.loads(capsys.readouterr().out)["zustand"] == "geplant"
    assert unit.cli(["stand"], seam=seam) == 0
    s = json.loads(capsys.readouterr().out)
    assert s["geplant"] is True and (s["von"], s["bis"], s["jobs"]) == ("01:00", "08:00", 3)
    assert unit.cli(["jetzt"], seam=seam) == 0 and json.loads(capsys.readouterr().out)["einheit"] == "cypherdj-vorbereitung-jetzt-l"
    assert unit.cli(["entplanen"], seam=Attrappe(vorhanden=["cypherdj-vorbereitung-nacht-l.timer"])) == 0
    assert json.loads(capsys.readouterr().out)["zustand"] == "aus"
    assert unit.cli(["planen", "extra"], seam=seam) == 2
    assert unit.cli([], seam=seam) == 2
    assert unit.cli(["planen"], seam=Attrappe(rc=1)) == 1


def test_command_line_jetzt_takes_the_job_count(tmp_path, monkeypatch, capsys):
    """The page's start now may ask for 1 to 3 jobs (library plan task 13); without the option the window's own count stands."""
    monkeypatch.setenv("CYPHERDJ_INSTANZ", "l")
    monkeypatch.setenv("CYPHERDJ_VORBEREITUNG", str(tmp_path / "zustand"))
    seam = Attrappe()
    assert unit.cli(["jetzt", "--jobs", "2"], seam=seam) == 0
    a = seam.aufrufe[-1]
    assert a[a.index("--jobs") + 1] == "2"
    assert json.loads(capsys.readouterr().out)["zustand"] == "gestartet"
    assert unit.cli(["jetzt"], seam=seam) == 0
    assert seam.aufrufe[-1][seam.aufrufe[-1].index("--jobs") + 1] == "3"
    capsys.readouterr()
    for schlecht in (["jetzt", "--jobs", "0"], ["jetzt", "--jobs", "4"], ["jetzt", "--jobs", "x"], ["jetzt", "--jobs"], ["jetzt", "--bad", "1"]):
        n = len(seam.aufrufe)
        assert unit.cli(schlecht, seam=seam) == 2, schlecht
        assert len(seam.aufrufe) == n, "nothing is started for a bad count"
