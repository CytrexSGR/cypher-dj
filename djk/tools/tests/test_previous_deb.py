"""Tests for djk/tools/ci/paket/previous_deb.py: choosing the previous released package, with a fake version compare."""
import importlib.util
import os
import shutil
import subprocess
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(HERE, "..", "ci", "paket", "previous_deb.py")
spec = importlib.util.spec_from_file_location("previous_deb", PATH)
pd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pd)


def fake_compare(a, b):
    """Tuple compare of the dotted numbers; a "+suffix" sorts above the bare version, as in dpkg."""
    def key(v):
        base, plus, _ = v.partition("+")
        return tuple(int(x) for x in base.split(".")), 1 if plus else 0
    ka, kb = key(a), key(b)
    return (ka > kb) - (ka < kb)


def deb(v):
    return f"cypher-dj_{v}_amd64.deb"


def test_new_safety_version_picks_the_release_it_is_built_on():
    got = pd.pick_previous([deb("1.2.0"), deb("1.3.0")], "1.3.0+safety.7", compare=fake_compare)
    assert got == deb("1.3.0")


def test_new_release_picks_the_highest_lower_version():
    got = pd.pick_previous([deb("1.1.1"), deb("1.2.0"), deb("1.3.0")], "1.3.0", compare=fake_compare)
    assert got == deb("1.2.0")


def test_none_when_nothing_is_strictly_lower():
    assert pd.pick_previous([deb("1.3.0")], "1.3.0", compare=fake_compare) is None
    assert pd.pick_previous([], "1.3.0", compare=fake_compare) is None


def test_safety_builds_are_ignored():
    got = pd.pick_previous([deb("1.2.0"), deb("1.3.0+safety.4")], "1.4.0", compare=fake_compare)
    assert got == deb("1.2.0")


def test_files_that_do_not_match_the_name_pattern_are_ignored():
    names = [deb("1.2.0") + ".sha256", "build-1.2.0.log", "cypher-dj_1.2.0_arm64.deb", "other_1.2.0_amd64.deb"]
    assert pd.pick_previous(names, "1.4.0", compare=fake_compare) is None
    assert pd.pick_previous(names + [deb("1.1.0")], "1.4.0", compare=fake_compare) == deb("1.1.0")


def test_directory_part_of_a_path_is_kept():
    got = pd.pick_previous(["/x/out/" + deb("1.2.0")], "1.3.0", compare=fake_compare)
    assert got == "/x/out/" + deb("1.2.0")


def test_cli_on_an_empty_folder_exits_2_with_message(tmp_path):
    r = subprocess.run([sys.executable, PATH, str(tmp_path), "1.0.0"], capture_output=True, text=True)
    assert r.returncode == 2
    assert r.stderr.strip() == f"no previous package in {tmp_path}"
    assert r.stdout == ""


def test_cli_prints_the_path_and_does_not_recurse(tmp_path):
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / deb("0.9.0")).write_text("x")
    (tmp_path / deb("0.5.0")).write_text("x")
    (tmp_path / deb("0.6.0+safety.2")).write_text("x")
    r = subprocess.run([sys.executable, PATH, str(tmp_path), "1.0.0"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == str(tmp_path / deb("0.5.0"))


@pytest.mark.skipif(shutil.which("dpkg") is None, reason="dpkg not installed")
def test_real_dpkg_compare_sorts_tilde_below_release():
    assert pd.dpkg_compare("0.4.0~rc1", "0.4.0") == -1
    assert pd.dpkg_compare("0.4.0", "0.4.0~rc1") == 1
    assert pd.dpkg_compare("0.4.0", "0.4.0") == 0
