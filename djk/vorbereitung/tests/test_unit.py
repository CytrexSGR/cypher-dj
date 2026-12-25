"""Argument lists of the transient units (library plan task 9): names with the instance suffix, caps, no scope, one argument per word, and the
command line the page area calls. Pure functions and a fake seam: nothing here starts a process."""
import json

import pytest

from vorbereitung import unit

PFAD = "/musik/Müller & Söhne/Tänzer's #1 (Ünderground).mp3"
PY = "/py/python"


def _eig(args):
    """The values of all `-p NAME=VALUE` pairs."""
    return [args[i + 1] for i, a in enumerate(args) if a == "-p"]


def test_names_with_and_without_instance_suffix():
    assert unit.scheibe("") == "cypherdj-vorbereitung.slice"
    assert unit.scheibe("j") == "cypherdj-vorbereitung-j.slice"
    assert unit.kind_einheit(3, "") == "cypherdj-vorbereitung-kind-3"
    assert unit.kind_einheit(3, "j") == "cypherdj-vorbereitung-kind-3-j"
    assert unit.dienst_einheit("") == "cypherdj-vorbereitung"
    assert unit.dienst_einheit("j") == "cypherdj-vorbereitung-j"
    assert unit.laeufer_einheit("jetzt", "l") == "cypherdj-vorbereitung-jetzt-l"


@pytest.mark.parametrize("schlecht", ["J", "j-k", "j k", "../x", "1a", "abcdefghi", "j.slice"])
def test_bad_instance_is_refused(schlecht):
    with pytest.raises(ValueError):
        unit.scheibe(schlecht)
    with pytest.raises(ValueError):
        unit.kind_einheit(1, schlecht)


@pytest.mark.parametrize("art", ["nacht", "jetzt-x"])
def test_bad_runner_kind_is_refused(art):
    with pytest.raises(ValueError):
        unit.laeufer_einheit(art, "")


def test_slice_properties():
    assert unit.scheibe_eigenschaften() == ["CPUWeight=10", "MemoryMax=28G", "MemorySwapMax=0"]


def test_child_arguments_cap_slice_and_no_scope():
    a = unit.kind_argumente(["/py/python", "-m", "werkstatt.single", "--quelle", PFAD], nr=4, instanz="j", speicher_mb=6144,
                            zeitlimit_s=1200, cwd="/work/dir", laeufer="cypherdj-vorbereitung-jetzt-j")
    assert a[:2] == ["systemd-run", "--user"]
    assert "--scope" not in a
    for flag in ("--collect", "--wait", "--pipe", "--slice=cypherdj-vorbereitung-j.slice", "--unit=cypherdj-vorbereitung-kind-4-j",
                 "--working-directory=/work/dir"):
        assert flag in a
    e = _eig(a)
    for p in ("MemoryMax=6144M", "MemorySwapMax=0", "CPUWeight=10", "Nice=19", "IOSchedulingClass=idle", "RuntimeMaxSec=1200",
              "TimeoutStopSec=3", "BindsTo=cypherdj-vorbereitung-jetzt-j.service", "After=cypherdj-vorbereitung-jetzt-j.service"):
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


def test_start_now_runs_one_job_until_the_queue_is_empty():
    a = unit.jetzt_argumente(instanz="j", python=PY, cwd="/work/djk")
    assert a[:2] == ["systemd-run", "--user"]
    assert "--scope" not in a and "--wait" not in a and not [x for x in a if x.startswith("--on-calendar")]
    assert "--slice=cypherdj-vorbereitung-j.slice" in a and "--unit=cypherdj-vorbereitung-jetzt-j" in a and "--collect" in a
    e = _eig(a)
    assert "CPUWeight=10" in e and "Nice=19" in e and not [p for p in e if p.startswith("RuntimeMaxSec=")]
    assert a[a.index("--") + 1:] == [PY, "-m", "vorbereitung", "lauf", "--jobs", "1"]


@pytest.mark.parametrize("jobs", [0, 4, True, "1"])
def test_jobs_must_fit_the_slice(jobs):
    with pytest.raises(ValueError):
        unit.jetzt_argumente(jobs)


class Attrappe:
    """The unit seam: knows which timers exist and records every start."""

    def __init__(self, vorhanden=(), rc=0):
        self.timer = set(vorhanden)
        self.aufrufe: list[list[str]] = []
        self.rc = rc

    def timer_aktiv(self, name):
        return name in self.timer

    def fuehre_aus(self, args):
        self.aufrufe.append(args)
        return self.rc, "" if self.rc == 0 else "boom"


def test_a_test_instance_never_starts_the_live_runner():
    seam = Attrappe()
    for fremd in ("", "j"):
        with pytest.raises(ValueError):
            unit.starte_jetzt(fremd, seam=seam, python=PY, env={"CYPHERDJ_INSTANZ": "l"})
    assert not seam.aufrufe


def test_command_line_answers_one_json_line(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("CYPHERDJ_INSTANZ", "l")
    monkeypatch.setenv("CYPHERDJ_VORBEREITUNG", str(tmp_path / "zustand"))
    seam = Attrappe(vorhanden=["cypherdj-vorbereitung-l.timer"])
    assert unit.cli(["stand"], seam=seam) == 0
    assert json.loads(capsys.readouterr().out) == {"einheit": "cypherdj-vorbereitung-l", "geplant": True, "jobs": 1}
    assert unit.cli(["stand"], seam=Attrappe()) == 0 and json.loads(capsys.readouterr().out)["geplant"] is False
    assert unit.cli(["jetzt"], seam=seam) == 0 and json.loads(capsys.readouterr().out)["einheit"] == "cypherdj-vorbereitung-jetzt-l"
    assert unit.cli(["planen"], seam=seam) == 2
    assert unit.cli([], seam=seam) == 2
    assert unit.cli(["jetzt"], seam=Attrappe(rc=1)) == 1


def test_command_line_jetzt_takes_the_job_count(tmp_path, monkeypatch, capsys):
    """The page's start now may ask for 1 to 3 jobs (library plan task 13); without the option one job."""
    monkeypatch.setenv("CYPHERDJ_INSTANZ", "l")
    monkeypatch.setenv("CYPHERDJ_VORBEREITUNG", str(tmp_path / "zustand"))
    seam = Attrappe()
    assert unit.cli(["jetzt", "--jobs", "2"], seam=seam) == 0
    a = seam.aufrufe[-1]
    assert a[a.index("--jobs") + 1] == "2"
    assert json.loads(capsys.readouterr().out)["zustand"] == "gestartet"
    for schlecht in (["jetzt", "--jobs", "0"], ["jetzt", "--jobs", "4"], ["jetzt", "--jobs", "x"], ["jetzt", "--jobs"], ["jetzt", "--bad", "1"]):
        n = len(seam.aufrufe)
        assert unit.cli(schlecht, seam=seam) == 2, schlecht
        assert len(seam.aufrufe) == n, "nothing is started for a bad count"


def test_dollar_signs_in_a_path_reach_the_child_as_written():
    """systemd expands `$$` to `$` and `${x}` to a variable in the words of a transient service; the program path is literal."""
    pfad = "/musik/A$$AP Rocky - ${x} $y.mp3"
    a = unit.kind_argumente(["/py/py$thon", "--datei", pfad], nr=0, speicher_mb=10, zeitlimit_s=5)
    befehl = a[a.index("--") + 1:]
    assert befehl[0] == "/py/py$thon"
    assert [w.replace("$$", "$") for w in befehl[1:]] == ["--datei", pfad]
    assert "$" not in befehl[2].replace("$$", "")
