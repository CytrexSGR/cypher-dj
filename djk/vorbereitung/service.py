"""Installs the preparation run as a user service with a timer: `python3 -m vorbereitung service install|remove [--dry-run]`, run by hand in the
live checkout. The templates are `djk/units/cypherdj-vorbereitung.{service,timer}`.

The service must run from the live checkout: from another one the storage table resolves other places (an old store lies beside the program). A git
worktree and a test instance are therefore refused.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

from . import stages as stufen

DJK = Path(__file__).resolve().parents[1]
UNITS = ("cypherdj-vorbereitung.service", "cypherdj-vorbereitung.timer")
TIMER = UNITS[1]


class Refused(Exception):
    pass


def _run(args: list[str]) -> tuple[int, str]:
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.SubprocessError) as e:
        return 127, f"{type(e).__name__}: {e}"[:160]
    return r.returncode, (r.stderr or r.stdout).strip()[-160:]


def _folder(env: dict) -> Path:
    base = env.get("XDG_CONFIG_HOME") or str(Path(env.get("HOME") or os.path.expanduser("~")) / ".config")
    return Path(base) / "systemd" / "user"


def install(*, djk: Path = DJK, python: str | None = None, env=None, run=_run, dry_run: bool = False, allow_worktree: bool = False) -> dict:
    """Writes both units for the checkout of `djk`, reloads the user manager and enables the timer."""
    e = dict(os.environ if env is None else env)
    if e.get("CYPHERDJ_INSTANZ"):
        raise Refused("a test instance installs no service")
    djk = Path(djk).resolve()
    if (djk.parent / ".git").is_file() and not allow_worktree:
        raise Refused(f"{djk.parent} is a git worktree: install from the live checkout")
    fill = {"@DJK@": str(djk), "@PYTHON@": python or stufen._python_vorgabe(e), "@PATH@": e.get("PATH", "/usr/bin:/bin")}
    texts = {}
    for name in UNITS:
        text = (djk / "units" / name).read_text(encoding="utf-8")
        for mark, value in fill.items():
            if any(c.isspace() or c in "\"%\\" for c in value):
                raise Refused(f"a unit file cannot take this value for {mark}: {value!r}")
            text = text.replace(mark, value)
        texts[name] = text
    folder = _folder(e)
    files = [str(folder / n) for n in UNITS]
    if dry_run:
        return {"state": "dry_run", "files": files}
    folder.mkdir(parents=True, exist_ok=True)
    for name, text in texts.items():
        (folder / name).write_text(text, encoding="utf-8")
    for args in (["systemctl", "--user", "daemon-reload"], ["systemctl", "--user", "enable", "--now", TIMER]):
        rc, out = run(args)
        if rc != 0:
            return {"state": "failed", "reason": f"{args[2]} rc {rc}: {out}", "files": files}
    return {"state": "installed", "files": files}


def remove(*, env=None, run=_run, dry_run: bool = False) -> dict:
    """Disables the timer (a run that is active is not stopped) and deletes the two unit files."""
    e = dict(os.environ if env is None else env)
    if e.get("CYPHERDJ_INSTANZ"):
        raise Refused("a test instance removes no service")
    files = [_folder(e) / n for n in UNITS]
    if dry_run:
        return {"state": "dry_run", "files": [str(f) for f in files]}
    rc, out = run(["systemctl", "--user", "disable", "--now", TIMER])
    if rc != 0:
        return {"state": "failed", "reason": f"disable rc {rc}: {out}", "files": [str(f) for f in files]}
    for f in files:
        f.unlink(missing_ok=True)
    run(["systemctl", "--user", "daemon-reload"])
    return {"state": "removed", "files": [str(f) for f in files]}


def cli(argv: list[str]) -> int:
    """Exit: 0 done (one JSON line), 1 systemctl failed, 2 usage or refused."""
    p = argparse.ArgumentParser(prog="python3 -m vorbereitung service", description="Install the preparation run as a user service.")
    p.add_argument("action", choices=("install", "remove"))
    p.add_argument("--dry-run", action="store_true", help="only say which files would be written")
    p.add_argument("--allow-worktree", action="store_true", help="install from a git worktree all the same")
    try:
        a = p.parse_args(argv)
        if a.action == "install":
            r = install(dry_run=a.dry_run, allow_worktree=a.allow_worktree)
        else:
            r = remove(dry_run=a.dry_run)
    except SystemExit as e:
        return int(e.code or 0)
    except (Refused, OSError) as e:
        print(f"vorbereitung service: {e}", file=sys.stderr)
        return 2
    print(json.dumps(r))
    return 1 if r["state"] == "failed" else 0
