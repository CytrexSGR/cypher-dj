"""The silence gate (library plan task 12, decision 4): truth table of `ruhe.pruefe`. All seams are fakes: no systemctl, no clock, no studio."""
import fcntl
import json
import subprocess

import pytest

from vorbereitung import quiet as ruhe

JETZT = 1_800_000_000.0


class Welt:
    """One state of the world: which core units run, whether a CDJ unit is active, what the page's flag file says. `datei` is the flag file."""

    def __init__(self, tmp_path, kern=("cypherdj-kern-j",), cdj=False):
        self.kern = set(kern)
        self.cdj = cdj
        self.messung = False
        self.pause = tmp_path / "pause"
        self.datei = tmp_path / "ruhe.json"

    def flag(self, klingt=False, seit_vor=700.0, stand_vor=1.0):
        self.datei.write_text(json.dumps({"klingt": klingt, "seit": JETZT - seit_vor, "stand": JETZT - stand_vor}), encoding="utf-8")

    def seams(self):
        return {"kerne": lambda: None if self.kern is None else set(self.kern), "messung": lambda: self.messung,
                "cdj_aktiv": lambda: self.cdj, "jetzt": lambda: JETZT}

    def urteil(self, instanz="j", **kw):
        return ruhe.pruefe(instanz, pause=self.pause, ruhe_datei=self.datei, **self.seams(), **kw)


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


@pytest.mark.parametrize("instanz", ["", "j", "l"])
def test_no_core_at_all_means_silent_without_any_flag(welt, instanz):
    welt.kern.clear()                       # no flag file exists either
    u = welt.urteil(instanz)
    assert (u.still, u.grund) == (True, "")


@pytest.mark.parametrize("instanz, fremd", [("", "cypherdj-kern-e"), ("j", "cypherdj-kern"), ("j", "cypherdj-kern-e")])
def test_any_other_core_is_a_measurement_and_never_silent(welt, instanz, fremd):
    welt.kern = {fremd}                     # the own core is down, another one runs
    welt.flag(klingt=False, seit_vor=5000)  # the own flag says quiet: it says nothing about that core
    u = welt.urteil(instanz)
    assert (u.still, u.grund) == (False, "messung")


def test_a_held_measurement_lock_is_never_silent_even_with_every_core_down(welt):
    welt.kern.clear()
    welt.messung = True
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "messung")


def test_a_user_manager_that_cannot_be_asked_counts_as_a_running_core(welt):
    welt.kern = None
    u = welt.urteil()
    assert (u.still, u.grund) == (False, "kern")


def test_the_core_probe_lists_every_core_unit(monkeypatch):
    aufrufe = []

    def falsch(args, **kw):
        aufrufe.append(args)
        return subprocess.CompletedProcess(args, 0, stdout="cypherdj-kern.service loaded active running a\ncypherdj-kern-e.service loaded active running b\n")
    monkeypatch.setattr(subprocess, "run", falsch)
    assert ruhe.aktive_kerne() == {"cypherdj-kern", "cypherdj-kern-e"}
    assert aufrufe[0][:3] == ["systemctl", "--user", "list-units"] and "cypherdj-kern*" in aufrufe[0]

    def haengt(*a, **k):
        raise subprocess.TimeoutExpired("systemctl", 10)
    monkeypatch.setattr(subprocess, "run", haengt)
    assert ruhe.aktive_kerne() is None


def test_a_lock_somebody_holds_is_seen_without_taking_it(tmp_path):
    datei = tmp_path / "echtzeit.lock"
    datei.write_text("")
    assert ruhe.schloss_gehalten([datei, tmp_path / "gibtsnicht"]) is False
    with open(datei) as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        assert ruhe.schloss_gehalten([datei]) is True
    assert ruhe.schloss_gehalten([datei]) is False


def test_the_lock_files_follow_the_settings(tmp_path):
    datei = tmp_path / "umgebung.env"
    datei.write_text("CYPHERDJ_ECHTZEIT_SCHLOSS=/x/from-file.lock\n")
    env = {"CYPHERDJ_UMGEBUNG": str(datei), "XDG_RUNTIME_DIR": str(tmp_path), "CYPHERDJ_TIMING_LOCK": "/x/timing.lock"}
    assert [str(p) for p in ruhe.messschloesser(env)][:2] == ["/x/from-file.lock", "/x/timing.lock"]
    assert str(ruhe.messschloesser({**env, "CYPHERDJ_ECHTZEIT_SCHLOSS": "/x/env.lock"})[0]) == "/x/env.lock"
    datei.unlink()
    assert ruhe.messschloesser(env)[0] == tmp_path / "cypherdj-echtzeit.lock"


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
    u = ruhe.pruefe("j", pause=ordner / "pause", kerne=lambda: {"cypherdj-kern-j"}, messung=lambda: False, cdj_aktiv=lambda: False,
                    jetzt=lambda: JETZT)
    assert u.still is True


def test_still_passes_the_seams_on(welt):
    welt.flag()
    assert ruhe.still("j", pause=welt.pause, ruhe_datei=welt.datei, **welt.seams())
    welt.pause.write_text("")
    assert not ruhe.still("j", pause=welt.pause, ruhe_datei=welt.datei, **welt.seams())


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
