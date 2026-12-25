"""The installation of the preparation service (`vorbereitung/service.py`) and its two unit templates. A temporary home, a fake `systemctl`:
nothing is installed on this computer."""
import configparser
import json
from pathlib import Path

import pytest

from vorbereitung import service

DJK = Path(__file__).resolve().parents[2]


def _unit(path):
    c = configparser.ConfigParser(strict=False, interpolation=None)
    c.optionxform = str
    c.read_string(path if "\n" in str(path) else Path(path).read_text(encoding="utf-8"))
    return c


class Seam:
    def __init__(self, rc=0):
        self.calls, self.rc = [], rc

    def __call__(self, args):
        self.calls.append(args)
        return self.rc, "" if self.rc == 0 else "boom"


@pytest.fixture
def checkout(tmp_path):
    """A main checkout (`.git` is a folder) holding the two templates."""
    repo = tmp_path / "co"
    (repo / ".git").mkdir(parents=True)
    units = repo / "djk" / "units"
    units.mkdir(parents=True)
    for name in service.UNITS:
        (units / name).write_text((DJK / "units" / name).read_text(encoding="utf-8"), encoding="utf-8")
    return repo / "djk"


def _env(tmp_path, **kw):
    return {"HOME": str(tmp_path / "home"), "PATH": "/usr/bin", **kw}


def test_the_service_runs_one_job_at_the_lowest_priority_in_the_slice():
    u = _unit(DJK / "units" / "cypherdj-vorbereitung.service")["Service"]
    assert u["ExecStart"] == "@PYTHON@ -m vorbereitung lauf --jobs 1"
    assert u["WorkingDirectory"] == "@DJK@"
    assert u["Slice"] == "cypherdj-vorbereitung.slice"
    assert (u["Nice"], u["IOSchedulingClass"], u["CPUWeight"]) == ("19", "idle", "10")
    assert u["SuccessExitStatus"] == "3", "a runner started by the page holds the lock: not a failure"
    assert "--bis" not in u["ExecStart"]


def test_every_run_first_holds_the_storage_limits():
    u = _unit(DJK / "units" / "cypherdj-vorbereitung.service")["Service"]
    # before the run, not beside it: a Type=exec unit would start an ExecStartPost together with the run
    assert u["ExecStartPre"] == "-@PYTHON@ -m vorbereitung storage --apply --when-quiet", "a failed eviction never stops the preparation"
    assert u["TimeoutStartSec"] == "30min", "hashing the sources of many units takes longer than the default start timeout"


def test_the_timer_starts_after_login_and_again_after_every_run():
    t = _unit(DJK / "units" / "cypherdj-vorbereitung.timer")
    assert t["Timer"]["OnStartupSec"] == "2min" and t["Timer"]["OnUnitInactiveSec"] == "5min"
    assert "OnCalendar" not in t["Timer"]
    assert t["Install"]["WantedBy"] == "timers.target"


def test_install_writes_the_units_of_this_checkout_and_enables_the_timer(tmp_path, checkout):
    seam = Seam()
    r = service.install(djk=checkout, python="/venv/bin/python", env=_env(tmp_path), run=seam)
    folder = tmp_path / "home" / ".config" / "systemd" / "user"
    assert r["state"] == "installed" and sorted(p.name for p in folder.iterdir()) == sorted(service.UNITS)
    text = (folder / "cypherdj-vorbereitung.service").read_text()
    assert f"WorkingDirectory={checkout}" in text and "ExecStart=/venv/bin/python -m vorbereitung lauf" in text
    assert "@" not in text.replace("user@", "")
    assert seam.calls == [["systemctl", "--user", "daemon-reload"],
                          ["systemctl", "--user", "enable", "--now", "cypherdj-vorbereitung.timer"]]


def test_install_from_a_worktree_is_refused(tmp_path, checkout):
    repo = checkout.parent
    (repo / ".git").rmdir()
    (repo / ".git").write_text("gitdir: /somewhere")
    seam = Seam()
    with pytest.raises(service.Refused):
        service.install(djk=checkout, python="/p", env=_env(tmp_path), run=seam)
    assert not seam.calls and not (tmp_path / "home").exists()


def test_install_of_a_test_instance_is_refused(tmp_path, checkout):
    with pytest.raises(service.Refused):
        service.install(djk=checkout, python="/p", env=_env(tmp_path, CYPHERDJ_INSTANZ="h"), run=Seam())


def test_a_dry_run_writes_and_calls_nothing(tmp_path, checkout):
    seam = Seam()
    r = service.install(djk=checkout, python="/p", env=_env(tmp_path), run=seam, dry_run=True)
    assert r["state"] == "dry_run" and len(r["files"]) == len(service.UNITS)
    assert not seam.calls and not (tmp_path / "home").exists()


def test_a_failing_systemctl_is_reported(tmp_path, checkout):
    r = service.install(djk=checkout, python="/p", env=_env(tmp_path), run=Seam(rc=1))
    assert r["state"] == "failed" and "boom" in r["reason"]


def test_remove_disables_the_timer_and_deletes_only_the_two_units(tmp_path, checkout):
    env = _env(tmp_path)
    service.install(djk=checkout, python="/p", env=env, run=Seam())
    folder = tmp_path / "home" / ".config" / "systemd" / "user"
    (folder / "other.service").write_text("x")
    seam = Seam()
    assert service.remove(env=env, run=seam)["state"] == "removed"
    assert [p.name for p in folder.iterdir()] == ["other.service"]
    assert seam.calls[0] == ["systemctl", "--user", "disable", "--now", "cypherdj-vorbereitung.timer"]


def test_the_command_line(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.delenv("CYPHERDJ_INSTANZ", raising=False)
    assert service.cli(["install", "--dry-run", "--allow-worktree"]) == 0
    assert json.loads(capsys.readouterr().out)["state"] == "dry_run"
    assert not (tmp_path / "home").exists()
    assert service.cli([]) == 2
