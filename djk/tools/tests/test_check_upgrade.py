"""Tests for the package choice of the upgrade check: check_upgrade.sh (host) and gast_upgrade.sh (guest), up to the point where a VM would be needed.

Run 763 installed the safety build as the "old" package: the guest picked its packages with `ls cypher-dj_*.deb | sort -V`, and sort -V
puts "1.3.0+safety.763" before "1.3.0". The packages are now named by the host. No VM, no apt, no sudo runs here: only the guards before them.
"""
import os
import shutil
import subprocess
import tempfile

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
PAKET = os.path.join(HERE, "..", "ci", "paket")
HOST = os.path.join(PAKET, "check_upgrade.sh")
GUEST = os.path.join(PAKET, "gast_upgrade.sh")

pytestmark = pytest.mark.skipif(shutil.which("dpkg-deb") is None, reason="dpkg-deb not installed")


def make_deb(folder, version):
    """A real, empty package file cypher-dj_<version>_amd64.deb (the control file only)."""
    root = tempfile.mkdtemp(dir=folder)
    os.makedirs(os.path.join(root, "DEBIAN"))
    with open(os.path.join(root, "DEBIAN", "control"), "w") as f:
        f.write(f"Package: cypher-dj\nVersion: {version}\nArchitecture: amd64\nMaintainer: test <test@example.invalid>\nDescription: test\n")
    out = os.path.join(folder, f"cypher-dj_{version}_amd64.deb")
    subprocess.run(["dpkg-deb", "-b", root, out], check=True, capture_output=True)
    shutil.rmtree(root)
    return out


def host(tmp_path, old, new):
    # SMOKE_RELEASE=none makes vmlib.sh stop with a setup problem when it is sourced, so no case here can ever download an image or boot a VM
    env = {**os.environ, "CDJ_CI_DIR": str(tmp_path / "ci"), "SMOKE_RELEASE": "none"}
    res = tmp_path / "res"
    r = subprocess.run(["bash", HOST, old, new, str(res)], capture_output=True, text=True, env=env, timeout=60)
    verdict = (res / "verdict.txt").read_text() if (res / "verdict.txt").exists() else ""
    return r, verdict


# Commands of the guest script that would touch the machine the test runs on (package manager, user manager, audio server, studio, page server).
# The guest script is only ever run here with these replaced by stubs that fail, and with HOME in the test folder.
STUBS = ("sudo", "apt-get", "systemctl", "loginctl", "journalctl", "pactl", "curl", "cypher-dj", "usermod")


def guest(tmp_path, *args):
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    stubs = tmp_path / "stubs"
    stubs.mkdir(exist_ok=True)
    for name in STUBS:
        (stubs / name).write_text("#!/bin/sh\nexit 97\n")
        (stubs / name).chmod(0o755)
    env = {**os.environ, "HOME": str(home), "PATH": f"{stubs}:{os.environ['PATH']}", "GAST_NUR_PAKETE": "1", "XDG_RUNTIME_DIR": str(tmp_path / "run")}
    return subprocess.run(["bash", GUEST, *args], capture_output=True, text=True, env=env, timeout=60)


def test_scripts_parse():
    for s in (HOST, GUEST):
        assert subprocess.run(["bash", "-n", s], capture_output=True).returncode == 0


def test_host_refuses_a_safety_build_as_the_old_package_with_a_setup_line(tmp_path):
    old = make_deb(str(tmp_path), "1.3.0+safety.7")
    new = make_deb(str(tmp_path), "1.3.0+safety.9")
    r, verdict = host(tmp_path, old, new)
    assert r.returncode == 2
    assert "SETUP PROBLEM" in r.stdout and "safety build" in r.stdout and "previous released package" in r.stdout
    assert verdict.startswith("RESULT SETUP") and "cypher-dj_1.3.0+safety.7_amd64.deb" in verdict


def test_host_refuses_a_new_package_that_is_not_greater_with_a_setup_line(tmp_path):
    old = make_deb(str(tmp_path), "1.3.0")
    older = make_deb(str(tmp_path), "1.2.0")
    r, verdict = host(tmp_path, old, older)
    assert r.returncode == 2
    assert "SETUP PROBLEM" in r.stdout and "not greater" in r.stdout
    assert verdict.startswith("RESULT SETUP")


def test_host_refuses_the_same_file_twice_with_a_setup_line(tmp_path):
    old = make_deb(str(tmp_path), "1.3.0")
    r, verdict = host(tmp_path, old, old)
    assert r.returncode == 2 and "same file name" in r.stdout and verdict.startswith("RESULT SETUP")


def test_guest_needs_both_package_names(tmp_path):
    r = guest(tmp_path)
    assert r.returncode == 2 and "SETUP PROBLEM" in r.stdout
    r = guest(tmp_path, "cypher-dj_1.3.0_amd64.deb")
    assert r.returncode == 2 and "SETUP PROBLEM" in r.stdout


def test_guest_refuses_a_name_that_is_not_in_the_home_folder_or_both_the_same(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    make_deb(str(home), "1.3.0")
    r = guest(tmp_path, "cypher-dj_1.3.0_amd64.deb", "cypher-dj_1.3.0+safety.7_amd64.deb")
    assert r.returncode == 2 and "SETUP PROBLEM" in r.stdout
    r = guest(tmp_path, "cypher-dj_1.3.0_amd64.deb", "cypher-dj_1.3.0_amd64.deb")
    assert r.returncode == 2 and "SETUP PROBLEM" in r.stdout


def test_guest_refuses_a_safety_build_as_the_old_package(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    make_deb(str(home), "1.3.0")
    make_deb(str(home), "1.3.0+safety.7")
    r = guest(tmp_path, "cypher-dj_1.3.0+safety.7_amd64.deb", "cypher-dj_1.3.0_amd64.deb")
    assert r.returncode == 2 and "SETUP PROBLEM" in r.stdout and "safety build" in r.stdout


@pytest.mark.parametrize("old,new,convert", [
    ("1.3.0", "2.0.0", "1"), ("1.3.0", "2.0.0~rc1", "1"), ("1.3.0", "2.0.0~probe1", "1"), ("1.3.0", "2.1.0", "1"),
    ("2.0.0", "2.1.0", "0"), ("2.0.0~rc1", "2.0.0", "0"), ("1.3.0", "1.3.0+safety.7", "0"), ("1.2.0", "1.3.0", "0"),
])
def test_guest_converts_only_from_1x_to_2(tmp_path, old, new, convert):
    home = tmp_path / "home"
    home.mkdir()
    make_deb(str(home), old)
    make_deb(str(home), new)
    r = guest(tmp_path, f"cypher-dj_{old}_amd64.deb", f"cypher-dj_{new}_amd64.deb")
    assert r.returncode == 0, r.stdout + r.stderr
    assert f"K convert_1x={convert}" in r.stdout.splitlines()


URTEIL = os.path.join(PAKET, "verdict_upgrade.py")
# the K lines of a run in which every check holds; "old", "new" as the guest reports them
GUT = dict(old_install_rc="0", pre_start_rc="0", preset_save_http_ok="1", preset_read_before_http="200", vorher_rc="0", new_install_rc="0",
           compare_gt="1", opt_not_root="0", preset_files_identical="1", project_model_equal="1", nachher_rc="0", post_start_rc="0", post_http="200",
           post_units_active="9", post_units_failed="0", preset_read_after_http="200", preset_values_equal="1", preset_found_by_search="1",
           project_opens_http="200", project_has_take="1", journal_eacces="0", journal_unit_errors="0", stop_rc="0")
UMWANDLUNG = dict(convert_refused="1", convert_dry_run="1", convert_run="1", convert_backup_kept="1", project_fields_kept="1")


def urteil(tmp_path, old, new, werte):
    (tmp_path / "guest.log").write_text("".join(f"K {k}={v}\n" for k, v in {**werte, "old_version": old, "new_version": new}.items()))
    r = subprocess.run(["python3", "-I", URTEIL, str(tmp_path), old, new], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    zeilen = r.stdout.splitlines()
    return [z[6:] for z in zeilen if z.startswith("FAIL  ")], [z[6:] for z in zeilen if z.startswith(("PASS  ", "FAIL  "))], zeilen


def test_verdict_of_an_upgrade_from_1x_judges_the_conversion(tmp_path):
    rot, namen, zeilen = urteil(tmp_path, "1.3.0", "2.0.0", {**GUT, **UMWANDLUNG})
    assert rot == [] and "RESULT PASS" in zeilen
    for wort in ("refuses the unconverted", "--dry-run", "backup", "converts from a copy", "tracks, clips and source hashes"):
        assert any(wort in n for n in namen), (wort, namen)
    assert not any("unchanged apart from wiedergabe_rev" in n for n in namen), "a converted model cannot equal the old one"


@pytest.mark.parametrize("fehlt", sorted(UMWANDLUNG) + ["project_model_equal"])
def test_verdict_of_an_upgrade_from_1x_is_red_without_each_of_its_answers(tmp_path, fehlt):
    werte = {**GUT, **UMWANDLUNG}
    del werte[fehlt]
    rot, _, zeilen = urteil(tmp_path, "1.3.0", "2.0.0~rc1", werte)
    assert len(rot) == 1 and "RESULT FAIL" in zeilen, rot


def test_verdict_of_a_later_update_is_as_before(tmp_path):
    rot, namen, zeilen = urteil(tmp_path, "2.0.0", "2.1.0", GUT)
    assert rot == [] and "RESULT PASS" in zeilen and len(namen) == 16
    assert any("unchanged apart from wiedergabe_rev" in n for n in namen) and not any("convert" in n for n in namen)


def test_guest_takes_the_old_and_the_new_package_as_named_not_by_sort_order(tmp_path):
    """The run 763 mistake: both files in the home folder, the guest took the safety build as old (sort -V puts it first) and the release as new."""
    home = tmp_path / "home"
    home.mkdir()
    make_deb(str(home), "1.3.0")
    make_deb(str(home), "1.3.0+safety.7")
    r = guest(tmp_path, "cypher-dj_1.3.0_amd64.deb", "cypher-dj_1.3.0+safety.7_amd64.deb")
    assert r.returncode == 0, r.stdout + r.stderr
    k = {l.split("=", 1)[0]: l.split("=", 1)[1] for l in r.stdout.splitlines() if l.startswith("K ")}
    assert k["K old_deb"] == "cypher-dj_1.3.0_amd64.deb" and k["K new_deb"] == "cypher-dj_1.3.0+safety.7_amd64.deb"
    assert k["K old_deb_version"] == "1.3.0" and k["K new_deb_version"] == "1.3.0+safety.7"
