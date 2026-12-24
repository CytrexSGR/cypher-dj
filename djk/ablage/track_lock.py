"""Two locks per track, `flock` files in the user's runtime folder, named after the material id. The kernel releases them when the holder dies.

- `track_lock`: computing. The page's PREPARE and the preparation runner (both start `werkstatt.einzeln`) never compute one track at once.
- `store_lock`: the files in the track store. A load holds it shared while it copies (`conductor/src/store_lock.ts`, same path rule), the eviction
  takes it exclusively. It is not the computing lock, so that a load never waits for an analysis.

The eviction (`vorbereitung/storage_cap.py`) takes both, without waiting, and skips the track when either is held. The place does not depend on the
store or on an instance.
"""
from __future__ import annotations

import contextlib
import fcntl
import os
import re
from pathlib import Path

_MID = re.compile(r"[0-9a-f]{16}")


def runtime_folder(env=None) -> Path:
    """XDG_RUNTIME_DIR, else /run/user/<uid> when it is there (a caller without the variable must find the same lock), else /tmp."""
    e = os.environ if env is None else env
    named = e.get("XDG_RUNTIME_DIR")
    if named:
        return Path(named)
    usual = Path(f"/run/user/{os.getuid()}")
    return usual if usual.is_dir() else Path("/tmp")


def lock_path(mid: str, env=None, kind: str = "track") -> Path:
    if not _MID.fullmatch(mid):
        raise ValueError(f"not a material id: {mid!r}")
    return runtime_folder(env) / f"cypherdj-{kind}-{mid}.lock"


@contextlib.contextmanager
def _held(path: Path, mode: int):
    fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
    try:
        try:
            fcntl.flock(fd, mode)
        except BlockingIOError:
            yield False
            return
        yield True
    finally:
        os.close(fd)


def track_lock(mid: str, *, wait: bool = True, env=None):
    """The computing lock of one track. Yields True when held, False when somebody else holds it and `wait` is False."""
    return _held(lock_path(mid, env), fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))


def store_lock(mid: str, *, shared: bool, wait: bool = True, env=None):
    """The lock of one track's files in the store. Yields True when held, False when it is taken and `wait` is False."""
    return _held(lock_path(mid, env, "store"), (fcntl.LOCK_SH if shared else fcntl.LOCK_EX) | (0 if wait else fcntl.LOCK_NB))
