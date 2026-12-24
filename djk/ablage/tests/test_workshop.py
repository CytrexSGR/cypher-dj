"""ablage.workshop: which interpreter a preparation job runs with, where the model weights are looked for, and when the workshop counts as missing."""
import json
import os
from pathlib import Path

import pytest

import ablage
from ablage import workshop as W


def _exe(path: Path, text: str = "#!/bin/sh\nexit 0\n") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(0o755)
    return path


def _user_workshop(home: Path, minor: str = "3.12", ready: bool = True) -> Path:
    """A workshop as `cypher-dj workshop` leaves it: venv/bin/python -> .../python<minor>, venv/lib/python<minor>, the marker `ready`."""
    folder = home / ".local/share/cypherdj/workshop"
    real = _exe(home / "usr/bin" / f"python{minor}")
    (folder / "venv/bin").mkdir(parents=True)
    (folder / "venv/bin/python").symlink_to(real)
    (folder / f"venv/lib/python{minor}/site-packages").mkdir(parents=True)
    if ready:
        (folder / W.READY).write_text("{}\n")
    return folder / "venv/bin/python"


def test_the_folder_is_in_the_storage_table(tmp_path):
    env = {"HOME": str(tmp_path)}
    assert W.folder(env) == tmp_path / ".local/share/cypherdj/workshop"
    assert W.folder({**env, "CYPHERDJ_WORKSHOP": "/data/ws"}) == Path("/data/ws")
    # a test instance reads the same workshop: it is read-only for the jobs
    assert W.folder({**env, "CYPHERDJ_INSTANZ": "e"}) == tmp_path / ".local/share/cypherdj/workshop"


def test_order_env_then_next_to_the_code_then_the_users(tmp_path):
    env = {"HOME": str(tmp_path)}
    djk = tmp_path / "code/djk"
    djk.mkdir(parents=True)
    assert W.job_python(env, djk) is None
    user = _user_workshop(tmp_path)
    assert W.job_python(env, djk) == str(user)
    code = _exe(djk / "workshop/.venv/bin/python")
    assert W.job_python(env, djk) == str(code)
    own = _exe(tmp_path / "own/python")
    assert W.job_python({**env, "CYPHERDJ_PYTHON": str(own)}, djk) == str(own)
    assert W.job_python({**env, "CYPHERDJ_PYTHON": str(tmp_path / "not-there")}, djk) == str(code)


def test_a_half_installed_workshop_is_not_used(tmp_path):
    _user_workshop(tmp_path, ready=False)
    assert W.job_python({"HOME": str(tmp_path)}, tmp_path / "djk") is None


def test_a_workshop_of_another_python_is_not_used(tmp_path):
    """After a system upgrade venv/bin/python points at a newer interpreter than the one the packages were installed for."""
    user = _user_workshop(tmp_path, "3.12")
    newer = _exe(tmp_path / "usr/bin/python3.14")
    user.unlink()
    user.symlink_to(newer)
    assert W.job_python({"HOME": str(tmp_path)}, tmp_path / "djk") is None


def test_weights_next_to_the_code_stay_valid(tmp_path):
    env = {"HOME": str(tmp_path)}
    near = tmp_path / "code/gewichte/beat.ckpt"
    assert W.weights("beat.ckpt", near, env) == tmp_path / ".local/share/cypherdj/workshop/weights/beat.ckpt"
    near.parent.mkdir(parents=True)
    near.write_bytes(b"x")
    assert W.weights("beat.ckpt", near, env) == near


def test_missing_asks_the_fallback_interpreter(tmp_path):
    """Without a workshop the interpreter of today is asked: it counts as a workshop when it can import what preparation needs."""
    env = {"HOME": str(tmp_path)}
    djk = tmp_path / "code/djk"
    djk.mkdir(parents=True)
    _exe(djk.parent / ".venv/bin/python", "#!/bin/sh\nexit 1\n")
    assert W.missing(env, djk) is True
    _exe(djk.parent / ".venv/bin/python", "#!/bin/sh\nexit 0\n")
    assert W.missing(env, djk) is False
    _exe(djk.parent / ".venv/bin/python", "#!/bin/sh\nexit 1\n")
    _user_workshop(tmp_path)
    assert W.missing(env, djk) is False
