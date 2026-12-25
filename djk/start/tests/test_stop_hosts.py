"""djk-stop and the effect hosts 5 to 8, with a fake systemctl, pactl and fuser and temp shm and runtime folders: no real unit is touched."""
import os
import subprocess
from pathlib import Path

SKRIPT = Path(__file__).resolve().parents[1] / "djk-stop"
ALLE = [f"cypherdj-ins{n}-i.service" for n in range(1, 9)]


def _lauf(tmp_path, stoppt, *args):
    """Fake units in tmp_path/units (all eight effect hosts loaded); `stoppt` False: `stop` leaves them loaded."""
    bin_, units = tmp_path / "bin", tmp_path / "units"
    for d in (bin_, units, tmp_path / "shm", tmp_path / "run", tmp_path / "home"):
        d.mkdir()
    for u in ALLE:
        (units / u).touch()
    weg = 'for x in "$@"; do rm -f "$U/$x"; done' if stoppt else ":"
    (bin_ / "systemctl").write_text(
        f'#!/bin/sh\nU={units}\nshift\ncase "$1" in\n'
        '  list-units) for x in "$@"; do [ -e "$U/$x" ] && echo "$x loaded active running"; done;;\n'
        f'  stop) {weg};;\n'
        '  is-active) exit 3;;\n'
        'esac\nexit 0\n')
    for name in ("pactl", "fuser"):
        (bin_ / name).write_text("#!/bin/sh\nexit 1\n")
    for f in bin_.iterdir():
        f.chmod(0o755)
    env = dict(os.environ, PATH=f"{bin_}:{os.environ['PATH']}", HOME=str(tmp_path / "home"), XDG_RUNTIME_DIR=str(tmp_path / "run"),
               DJK_SHM_BASIS=str(tmp_path / "shm"))
    r = subprocess.run(["bash", str(SKRIPT), "--instanz", "i", *args], env=env, capture_output=True, text=True, timeout=60)
    return r, sorted(p.name for p in units.iterdir())


def test_stop_stops_all_eight_effect_hosts(tmp_path):
    r, noch = _lauf(tmp_path, True)
    assert noch == [], (r.stdout, r.stderr)
    assert r.returncode == 0, r.stderr


def test_stop_names_an_effect_host_that_stays_loaded(tmp_path):
    r, _ = _lauf(tmp_path, False)
    assert r.returncode == 1, (r.stdout, r.stderr)
    for u in ALLE:
        assert u in r.stderr


def test_dry_run_lists_all_eight_effect_hosts(tmp_path):
    r, noch = _lauf(tmp_path, True, "--alles", "--trocken")
    assert r.returncode == 0, r.stderr
    for u in ALLE:
        assert f"would stop {u}" in r.stdout
    assert noch == ALLE
