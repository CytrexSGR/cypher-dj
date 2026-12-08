"""State folder of the preparation run: queue, state file, journal, lock, pause file; instance aware like every storage place."""
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

from vorbereitung import paths as pfade

DJK = Path(__file__).resolve().parents[2]
PAKET = DJK / "vorbereitung"


def _env(tmp_path, **extra):
    return {"HOME": str(tmp_path), **extra}


def test_file_names_are_fixed():
    assert (pfade.AUFTRAG, pfade.STAND, pfade.JOURNAL, pfade.SPERRE, pfade.PAUSE) == ("auftrag.sqlite", "stand.json", "lauf.jsonl", "lauf.lock", "pause")


def test_default_comes_from_the_storage_table(tmp_path):
    assert pfade.zustand_ordner("", _env(tmp_path)) == tmp_path / "cypherdj" / "werke" / "vorbereitung"


def test_heim_moves_the_default(tmp_path):
    assert pfade.zustand_ordner("", _env(tmp_path, CYPHERDJ_HEIM="/tmp/ein heim/")) == Path("/tmp/ein heim/werke/vorbereitung")


@pytest.mark.parametrize("i", ["g", "j", "k"])
def test_test_instance_lives_below_its_own_shm_folder(tmp_path, i):
    assert pfade.zustand_ordner(i, _env(tmp_path)) == Path(f"/dev/shm/cypherdj-{i}/vorbereitung")


def test_env_override_wins_also_for_a_test_instance(tmp_path):
    e = _env(tmp_path, CYPHERDJ_VORBEREITUNG="/tmp/mein-zustand")
    assert pfade.zustand_ordner("", e) == Path("/tmp/mein-zustand")
    assert pfade.zustand_ordner("j", e) == Path("/tmp/mein-zustand")


def test_empty_env_override_counts_as_unset(tmp_path):
    assert pfade.zustand_ordner("j", _env(tmp_path, CYPHERDJ_VORBEREITUNG="")) == Path("/dev/shm/cypherdj-j/vorbereitung")


def test_instance_defaults_to_the_environment(tmp_path):
    assert pfade.zustand_ordner(env=_env(tmp_path, CYPHERDJ_INSTANZ="j")) == Path("/dev/shm/cypherdj-j/vorbereitung")
    assert pfade.zustand_ordner(env=_env(tmp_path)) == tmp_path / "cypherdj" / "werke" / "vorbereitung"
    # an explicit instance argument wins over the variable
    assert pfade.zustand_ordner("", _env(tmp_path, CYPHERDJ_INSTANZ="j")) == tmp_path / "cypherdj" / "werke" / "vorbereitung"


def test_the_five_names_resolve_inside_the_folder(tmp_path):
    o = pfade.zustand_ordner("j", _env(tmp_path))
    d = pfade.dateien("j", _env(tmp_path))
    assert d == {"auftrag": o / "auftrag.sqlite", "stand": o / "stand.json", "journal": o / "lauf.jsonl", "sperre": o / "lauf.lock", "pause": o / "pause"}


def test_the_kind_is_a_fixed_name_not_a_storage_kind():
    # the 20-kinds tests stay as they are: the folder is a fixed name of the table
    import ablage
    assert "vorbereitung" in ablage.fest_namen() and "vorbereitung" not in ablage.arten()


def test_package_text_names_no_home_folder_or_host():
    rx = re.compile(r"/home/|/Users/|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b")
    for f in PAKET.rglob("*.py"):
        if "tests" in f.parts:
            continue
        for n, zeile in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            assert not rx.search(zeile), f"{f.name}:{n}: {zeile}"
            assert len(zeile) <= 160, f"{f.name}:{n}: line longer than 160"


def _cli(tmp_path, *args, **extra):
    return subprocess.run([sys.executable, "-m", "vorbereitung", *args], cwd=DJK, capture_output=True, text=True, check=False,
                          env={"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", **extra})


def test_cli_prints_the_state_folder(tmp_path):
    r = _cli(tmp_path, "pfad", CYPHERDJ_INSTANZ="j")
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "/dev/shm/cypherdj-j/vorbereitung"


def test_cli_pfad_json_lists_all_files(tmp_path):
    r = _cli(tmp_path, "pfad", "--json", CYPHERDJ_INSTANZ="j")
    assert r.returncode == 0, r.stderr
    d = json.loads(r.stdout)
    assert set(d) == {"ordner", "auftrag", "stand", "journal", "sperre", "pause"} and d["pause"] == "/dev/shm/cypherdj-j/vorbereitung/pause"


def test_cli_unknown_command_is_a_usage_error(tmp_path):
    r = _cli(tmp_path, "gibtsnicht")
    assert r.returncode == 2 and "usage" in r.stderr


def test_cli_names_the_four_commands_in_its_usage(tmp_path):
    r = _cli(tmp_path)
    assert r.returncode == 2
    for kommando in ("auftrag", "lauf", "stand", "pflege"):
        assert kommando in r.stderr


def test_cli_later_commands_say_so_instead_of_doing_nothing(tmp_path):
    for kommando in ("stand", "pflege"):
        r = _cli(tmp_path, kommando)
        assert r.returncode == 2 and "not built yet" in r.stderr, kommando
