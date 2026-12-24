"""The user's workshop: what preparing a track needs (torch for the CPU, the beat model, Essentia) in the user's own folders.

`cypher-dj workshop` (djk/start/workshop_setup.py) sets it up; this module is the one place Python reads where it is, which interpreter a
preparation job runs with and where the model weights are looked for. djk/ui/workshop.ts holds the same rules for the page server.
The interpreter is looked up when a job starts: CYPHERDJ_PYTHON, the workshop next to the code (djk/workshop/.venv, a source checkout), the
user's workshop, and after those whatever the caller did before.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

from . import fest

DJK = Path(__file__).resolve().parents[1]
READY = "ready"                                              # the file the command writes last: without it the workshop is half installed
MODULES = ("torch", "torchaudio", "beat_this", "essentia")   # what the analysis imports and the package does not ship
_PROBE = "import importlib.util,sys\nsys.exit(0 if all(importlib.util.find_spec(m) for m in sys.argv[1:]) else 1)"


def _env(env) -> dict:
    return os.environ if env is None else env


def folder(env=None) -> Path:
    """The user's workshop (storage table, name `workshop`; CYPHERDJ_WORKSHOP wins): venv/, weights/, the marker `ready`."""
    return fest("workshop", env)


def _fits_its_python(venv: Path) -> bool:
    """A venv keeps its packages under lib/python<X.Y>: after a system upgrade its python link points at a newer interpreter that sees none."""
    m = re.fullmatch(r"python(\d+\.\d+)", Path(os.path.realpath(venv / "bin" / "python")).name)
    return m is None or (venv / "lib" / f"python{m.group(1)}").is_dir()


def user_python(env=None) -> str | None:
    """The interpreter of the user's workshop when it is complete, else None."""
    f = folder(env)
    py = f / "venv" / "bin" / "python"
    return str(py) if (f / READY).is_file() and py.is_file() and _fits_its_python(f / "venv") else None


def installed_python(env=None, djk: Path = DJK) -> str | None:
    """The workshop next to the code, else the user's."""
    code = Path(djk) / "workshop" / ".venv" / "bin" / "python"
    return str(code) if code.is_file() else user_python(env)


def job_python(env=None, djk: Path = DJK) -> str | None:
    """CYPHERDJ_PYTHON when it exists, else the workshop next to the code, else the user's; None when none of them is there."""
    own = _env(env).get("CYPHERDJ_PYTHON")
    return own if own and os.path.exists(own) else installed_python(env, djk)


def weights(name: str, next_to_code: Path, env=None) -> Path:
    """A model file: the place next to the workshop code when the file is there (a source checkout), else the user's workshop."""
    return Path(next_to_code) if Path(next_to_code).is_file() else folder(env) / "weights" / name


def missing(env=None, djk: Path = DJK) -> bool:
    """True when preparing a track would die on an import: no workshop, and the interpreter used without one cannot find the modules."""
    if job_python(env, djk) is not None:
        return False
    venv = Path(djk).parent / ".venv" / "bin" / "python"
    py = str(venv) if venv.is_file() else shutil.which("python3", path=_env(env).get("PATH"))
    if py is None:
        return True
    try:
        return subprocess.run([py, "-c", _PROBE, *MODULES], timeout=30, check=False, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, cwd="/").returncode != 0
    except (OSError, subprocess.TimeoutExpired):
        return True
