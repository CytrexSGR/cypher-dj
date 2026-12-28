"""CI cargo cache vs. per-job checkout paths: env!("CARGO_MANIFEST_DIR") is baked into test binaries, but the runner gives every job a new
checkout path while the cargo target volume (and the mtime manifest) outlive the job. alles_cargo.sh must therefore run cargo from a path that is the
same in every job (CDJCI_REPO_FIXED, a second bind mount of the checkout that im_container.sh sets up).

The test simulates the container with bwrap: checkout A and, later, checkout B (A is gone, like a finished job) are bind-mounted at a fixed path, the
same target folder is mounted into both. The test binary must read the CURRENT checkout, not the previous one."""
import os
import shutil
import subprocess
from pathlib import Path

import pytest

SKRIPT = Path(__file__).resolve().parents[1] / "alles_cargo.sh"
IM_CONTAINER = Path(__file__).resolve().parents[1] / "ci" / "im_container.sh"
FEST = "/tmp/cdjci-fest-test"   # the fixed path inside the simulated container (a mount point under /tmp: bwrap creates it)

def _bwrap_geht() -> bool:
    return shutil.which("bwrap") is not None and subprocess.run(["bwrap", "--bind", "/", "/", "true"], capture_output=True).returncode == 0


# The bind mounts need bwrap with user namespaces; the CI container has neither (CI 238: skipped there). Without them the fixed path is simulated by
# a real folder the job's checkout and target volume are copied into and out of: same path in every job, different content, mtimes kept.
braucht_cargo = pytest.mark.skipif(shutil.which("cargo") is None or shutil.which("git") is None, reason="needs cargo and git")

OK_TEST = 'use std::path::Path;\n#[test] fn t() { assert!(Path::new(env!("CARGO_MANIFEST_DIR")).join("marker").is_file(), "manifest dir {}", env!("CARGO_MANIFEST_DIR")); }\n'


def checkout(wurzel: Path, inhalt: str) -> Path:
    inst = wurzel / "djk" / "instruments"
    (inst / "tests").mkdir(parents=True)
    (inst / "Cargo.toml").write_text('[package]\nname = "baukasten_dsp"\nversion = "0.1.0"\nedition = "2021"\n[workspace]\nmembers = ["reverb_ffi"]\n')
    ffi = inst / "reverb_ffi"   # the package of the third timing binary
    (ffi / "tests").mkdir(parents=True)
    (ffi / "src").mkdir()
    (ffi / "Cargo.toml").write_text('[package]\nname = "hall_ffi"\nversion = "0.1.0"\nedition = "2021"\n')
    (ffi / "src" / "lib.rs").write_text("")
    (ffi / "tests" / "bk_block_budget.rs").write_text("#[test] fn t() {}\n")
    (inst / "src").mkdir()
    (inst / "src" / "lib.rs").write_text("")
    (inst / "marker").write_text(inhalt)
    for n in ("pfad", "drum_synth", "trommeln"):
        (inst / "tests" / f"{n}.rs").write_text(OK_TEST)
    (inst / "target").mkdir()
    env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")
    subprocess.run(["git", "init", "-q", str(wurzel)], check=True, env=env)
    subprocess.run(["git", "-C", str(wurzel), "add", "-A"], check=True, env=env)
    return inst


def job(wurzel: Path, ziel: Path, extra_env: dict):
    """One CI job as im_container.sh would run it: the checkout at its own path, the target volume mounted into it, and (like the fix) a
    second mount of both at the fixed path."""
    inst = wurzel / "djk" / "instruments"
    fest = Path(FEST)
    env = dict(os.environ, CDJCI_CONTAINER="1", CARGO_NET_OFFLINE="true", CDJCI_REPO_REAL=str(wurzel), **extra_env)
    env.pop("CARGO_TARGET_DIR", None)
    kommando = ["bash", str(SKRIPT), str(inst), "2", "2"]
    if _bwrap_geht():
        cmd = ["bwrap", "--bind", "/", "/", "--dev-bind", "/dev", "/dev",
               "--bind", str(ziel), str(inst / "target"),
               "--bind", str(wurzel), str(fest), "--bind", str(ziel), str(fest / "djk" / "instruments" / "target"),
               *kommando]
        return subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=600, cwd=str(wurzel))
    shutil.rmtree(fest, ignore_errors=True)
    shutil.copytree(wurzel, fest, symlinks=True)   # copy2: keeps the mtimes
    shutil.rmtree(fest / "djk" / "instruments" / "target")
    shutil.copytree(ziel, fest / "djk" / "instruments" / "target", symlinks=True)
    r = subprocess.run(kommando, capture_output=True, text=True, env=env, timeout=600, cwd=str(wurzel))
    shutil.rmtree(ziel)
    shutil.copytree(fest / "djk" / "instruments" / "target", ziel, symlinks=True)
    shutil.rmtree(fest, ignore_errors=True)
    return r


def test_the_second_job_at_a_new_path_tests_its_own_checkout(tmp_path):
    ziel = tmp_path / "cargo-target-volume"
    ziel.mkdir()
    env = {"CDJCI_REPO_FIXED": FEST}
    a = tmp_path / "job-a"
    checkout(a, "a")
    r1 = job(a, ziel, env)
    assert r1.returncode == 0, r1.stdout + r1.stderr
    shutil.rmtree(a)   # the runner removes the workdir of the finished job
    b = tmp_path / "job-b"
    checkout(b, "b")
    r2 = job(b, ziel, env)
    assert r2.returncode == 0, r2.stdout + r2.stderr
    assert "kept their old mtime" in r2.stdout and "0 files kept" not in r2.stdout  # the cache is still used, not rebuilt from scratch
    assert str(a) not in r2.stdout and str(a) not in r2.stderr


def test_im_container_mounts_the_checkout_and_the_target_volume_at_the_fixed_path(tmp_path):
    (tmp_path / "podman").write_text('#!/bin/bash\n[ "$1" = run ] && printf \'%s\\n\' "$@" > "$(dirname "$0")/run.args"\nexit 0\n')
    (tmp_path / "podman").chmod(0o755)
    env = {**os.environ, "PATH": f"{tmp_path}:{os.environ['PATH']}", "CI_GPU": "0", "CI_GEWICHTE": str(tmp_path / "none"), "CI_STRUDEL": str(tmp_path / "none")}
    assert subprocess.run(["bash", str(IM_CONTAINER), "true"], env=env, capture_output=True, text=True, timeout=60).returncode == 0
    a = (tmp_path / "run.args").read_text().split("\n")
    repo = str(IM_CONTAINER.resolve().parents[3])
    assert f"{repo}:/home/bau/repo" in a
    assert any(x.endswith(":/home/bau/repo/djk/instruments/target") for x in a)
    assert "CDJCI_REPO_FIXED=/home/bau/repo" in a
