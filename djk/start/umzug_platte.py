"""umzug_platte.py: is the disk under a CYPHERDJ_HEIM really mounted? (split from umzug.py, which must not grow)

`djk-umzug heim-anlegen` is the one step that writes the marker file into a home. Run against an unmounted mount point it would
create the home on the system disk below the empty mount point. Checked with os.path.ismount at call time (tests replace it).
"""
from __future__ import annotations

import os
from pathlib import Path


def _mountpunkt(p: Path) -> Path:
    """The nearest ancestor of p (p included) that is a mount point; "/" when none is."""
    q = p
    while not os.path.ismount(q):
        if q.parent == q:
            return q
        q = q.parent
    return q


MOUNT_ORDNER = ("/mnt/", "/media/", "/run/media/")


def nicht_eingehaengt(heim: Path, home: str, standard: bool) -> str | None:
    """None when the home may be created, else the refusal text. Refused is exactly one case: the path lies below a mount-style
    folder (/mnt, /media, /run/media) but the nearest mount point above it is "/", so the disk is not mounted and the home would
    be written onto the system disk. Every other home (default, below HOME, any mounted disk) passes."""
    if standard or not str(heim).startswith(MOUNT_ORDNER):
        return None
    m = _mountpunkt(heim)
    if m == Path("/"):
        return (f"CYPHERDJ_HEIM ({heim}) lies below a mount folder but no disk is mounted there (nearest mount point: {m}): "
                "is the disk mounted? Mount it and run `djk-umzug heim-anlegen` again. Nothing was written.")
    return None


def anlegen(b: dict, h: Path, home: str, standard: bool, ablehnen, schreibe_marker, marker: str) -> dict:
    """Body of umzug.heim_anlegen: refuses a dangling link (6), a non-folder (4) and an unmounted disk (6), else writes the marker.
    An existing marker means the home was created on a mounted disk before: it is rewritten without the mount check."""
    if h.is_symlink() and not h.exists():
        ablehnen(b, f"CYPHERDJ_HEIM ({h}) is a link that leads nowhere: is the disk mounted?", 6)
        return b
    if h.exists() and not h.is_dir():
        ablehnen(b, f"CYPHERDJ_HEIM ({h}) exists and is not a folder", 4)
        return b
    grund = None if (h / marker).is_file() else nicht_eingehaengt(h, home, standard)
    if grund:
        ablehnen(b, grund, 6)
        return b
    schreibe_marker(h)
    b["ergebnis"] = "ok"
    b["neu"] = str(h)
    return b
