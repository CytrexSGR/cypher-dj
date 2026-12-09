"""The silence gate (library plan task 12, decision 4): truth table of `ruhe.pruefe`. All seams are fakes: no systemctl, no clock, no studio."""
import json
import subprocess

import pytest

from vorbereitung import quiet as ruhe

JETZT = 1_800_000_000.0


class Welt:
    """One state of the world: which core units run, whether a CDJ unit is active, what the page's flag file says. `datei` is the flag file."""

    def __init__(self, tmp_path, kern=("cypherdj-kern", "cypherdj-kern-j"), cdj=False):
        self.kern = set(kern)
        self.cdj = cdj
        self.pause = tmp_path / "pause"
        self.datei = tmp_path / "ruhe.json"
        self.gefragt: list[str] = []

    def flag(self, klingt=False, seit_vor=700.0, stand_vor=1.0):
        self.datei.write_text(json.dumps({"klingt": klingt, "seit": JETZT - seit_vor, "stand": JETZT - stand_vor}), encoding="utf-8")

    def kern_aktiv(self, einheit):
        self.gefragt.append(einheit)
        return einheit in self.kern

    def urteil(self, instanz="j", **kw):
        return ruhe.pruefe(instanz, pause=self.pause, ruhe_datei=self.datei, kern_aktiv=self.kern_aktiv, cdj_aktiv=lambda: self.cdj,
                           jetzt=lambda: JETZT, **kw)


@pytest.fixture
def welt(tmp_path):
    return Welt(tmp_path)


def test_the_pause_file_is_never_silent(welt):
    welt.kern.clear()
    welt.pause.write_text("")
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "pause")


def test_a_cdj_unit_is_never_silent_even_with_the_core_down(welt):
    welt.kern.clear()
    welt.cdj = True
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "cdj")


def test_pause_wins_over_cdj(welt):
    welt.cdj = True
    welt.pause.write_text("")
    assert welt.urteil().grund == "pause"


@pytest.mark.parametrize("instanz, einheit", [("", "cypherdj-kern"), ("j", "cypherdj-kern-j"), ("l", "cypherdj-kern-l")])
def test_a_core_that_is_down_means_silent_without_any_flag(welt, instanz, einheit):
    welt.kern.clear()                       # no flag file exists either
    u = welt.urteil(instanz)
    assert (u.still, u.grund) == (True, "")
    assert welt.gefragt == [einheit]


def test_the_core_unit_asked_is_the_one_of_the_instance_not_the_other(welt):
    welt.kern = {"cypherdj-kern"}           # the live core runs, the test instance's does not
    assert welt.urteil("j").still is True
    welt.kern = {"cypherdj-kern-j"}         # the test instance's core runs, the live one does not
    assert welt.urteil("").still is True
    assert welt.urteil("j").still is False


def test_a_running_core_without_a_flag_file_counts_as_music(welt):
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "kern")


def test_a_running_core_with_a_fresh_flag_quiet_for_long_enough_is_silent(welt):
    welt.flag(klingt=False, seit_vor=700)
    u = welt.urteil()
    assert (u.still, u.grund) == (True, "")


def test_the_flag_must_be_quiet_for_at_least_ten_minutes(welt):
    welt.flag(klingt=False, seit_vor=599)
    assert (welt.urteil().still, welt.urteil().grund) == (False, "musik")
    welt.flag(klingt=False, seit_vor=600)
    assert welt.urteil().still is True


def test_a_flag_that_says_music_is_music_however_old_the_seit(welt):
    welt.flag(klingt=True, seit_vor=5000)
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "musik")


def test_the_flag_must_be_fresher_than_15_seconds(welt):
    welt.flag(klingt=False, seit_vor=5000, stand_vor=14.9)
    assert welt.urteil().still is True
    welt.flag(klingt=False, seit_vor=5000, stand_vor=15.0)
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "kern")      # a stale flag is no flag: the strict rule of the key run


@pytest.mark.parametrize("inhalt", ["", "not json", "[]", "{}", '{"klingt": false}', '{"klingt": false, "seit": 1}', '{"seit": 1, "stand": 1}',
                                    '{"klingt": "no", "seit": 1, "stand": 1}', '{"klingt": false, "seit": "x", "stand": "y"}'])
def test_a_damaged_flag_file_fails_closed(welt, inhalt):
    welt.datei.write_text(inhalt, encoding="utf-8")
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "kern")


def test_a_flag_from_the_future_fails_closed(welt):
    welt.flag(klingt=False, seit_vor=5000, stand_vor=-300)       # written by a clock that is ahead
    assert welt.urteil().still is False
    welt.flag(klingt=False, seit_vor=-100, stand_vor=1)          # "quiet since" lies ahead of now
    assert welt.urteil().still is False


def test_the_flag_times_may_be_iso_strings_or_milliseconds(welt):
    assert JETZT == 1_800_000_000.0                              # = 2027-01-15T08:00:00Z
    welt.datei.write_text(json.dumps({"klingt": False, "seit": "2027-01-15T07:45:00Z", "stand": "2027-01-15T07:59:59Z"}), encoding="utf-8")
    assert welt.urteil().still is True
    welt.datei.write_text(json.dumps({"klingt": False, "seit": "2027-01-15T07:55:00+00:00", "stand": "2027-01-15T07:59:59Z"}), encoding="utf-8")
    assert welt.urteil().still is False                          # quiet for only 5 minutes
    welt.datei.write_text(json.dumps({"klingt": False, "seit": (JETZT - 900) * 1000, "stand": (JETZT - 2) * 1000}), encoding="utf-8")
    assert welt.urteil().still is True


def test_the_flag_file_defaults_to_the_state_folder_of_the_pause_file(tmp_path):
    ordner = tmp_path / "zustand"
    ordner.mkdir()
    (ordner / "ruhe.json").write_text(json.dumps({"klingt": False, "seit": JETZT - 900, "stand": JETZT - 1}), encoding="utf-8")
    u = ruhe.pruefe("j", pause=ordner / "pause", kern_aktiv=lambda e: True, cdj_aktiv=lambda: False, jetzt=lambda: JETZT)
    assert u.still is True


def test_still_passes_the_seams_on(welt):
    welt.flag()
    assert ruhe.still("j", pause=welt.pause, ruhe_datei=welt.datei, kern_aktiv=welt.kern_aktiv, cdj_aktiv=lambda: False, jetzt=lambda: JETZT)
    welt.pause.write_text("")
    assert not ruhe.still("j", pause=welt.pause, ruhe_datei=welt.datei, kern_aktiv=welt.kern_aktiv, cdj_aktiv=lambda: False, jetzt=lambda: JETZT)


# ---- the real probes: systemctl is asked, nothing else -------------------------------------------------------------------------------------

def test_cdj_probe_asks_for_the_cdj_pattern_and_reads_any_listed_unit(monkeypatch):
    aufrufe = []

    def falsch(args, **kw):
        aufrufe.append(args)
        return subprocess.CompletedProcess(args, 0, stdout="cypherdj-cdj-lauf-stick1.service loaded active running export\n", stderr="")
    monkeypatch.setattr(subprocess, "run", falsch)
    assert ruhe.cdj_laeuft() is True
    assert aufrufe[0][:3] == ["systemctl", "--user", "list-units"]
    assert "cypherdj-cdj-*" in aufrufe[0] and "--state=active,activating,reloading" in aufrufe[0]
    monkeypatch.setattr(subprocess, "run", lambda a, **k: subprocess.CompletedProcess(a, 0, stdout="\n", stderr=""))
    assert ruhe.cdj_laeuft() is False


def test_cdj_probe_without_systemctl_finds_no_unit(monkeypatch):
    def kaputt(*a, **k):
        raise FileNotFoundError("systemctl")
    monkeypatch.setattr(subprocess, "run", kaputt)
    assert ruhe.cdj_laeuft() is False
