"""MAKE STEMS from the deck: `python3 -m vorbereitung stems --material-id M [--bestand B]`, started by the page server on the owner's click only.

It checks the limits of the track store (`storage_cap.py`) before anything is computed, lets one separation run at a time on this computer and hands
the work to `werkstatt.deck_stems` (which holds the computing lock of the track). The running deck is not touched: a new version appears in the store
and the next load takes it.

stdout: one JSON line {status: new | exists | fehler, grund?, text?}. stderr: the generator's `@@fortschritt` lines.
"""
from __future__ import annotations

import argparse
import contextlib
import fcntl
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import ablage as _table
from ablage.track_lock import runtime_folder

from . import storage_cap as cap

DJK = Path(__file__).resolve().parents[1]
STEMS = 4
FRAME_BYTES = 8                          # float32, stereo


def fail(reason: str, text: str) -> dict:
    return {"status": "fehler", "grund": reason, "text": text}


def _newest(material: Path) -> dict | None:
    best = None
    for name in cap._versions(material):
        try:
            d = json.loads((material / "fassungen" / name / "fassung.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        r = int(name.split("_r")[1])
        if best is None or r > best[0]:
            best = (r, d)
    return None if best is None else best[1]


def room_refusal(store: Path, new_bytes: int, limits: cap.Limits, free: int | None = None) -> str | None:
    """Why the new stems may not be written, else None."""
    used = cap._size(store)
    if used + new_bytes > limits.cap_bytes:
        return f"The track store would hold {(used + new_bytes) / cap.GB:.1f} GB, its limit is {limits.cap_bytes / cap.GB:.1f} GB."
    free = shutil.disk_usage(store).free if free is None else free
    if free - new_bytes < limits.min_free_bytes:
        return f"The disk would keep {(free - new_bytes) / cap.GB:.1f} GB free, the reserve is {limits.min_free_bytes / cap.GB:.1f} GB."
    return None


def generator_child(store: Path, mid: str) -> dict:
    """The production generator as its own process, on the GPU only."""
    run = subprocess.run([sys.executable, "-m", "werkstatt.deck_stems", "--bestand", str(store), "--material-id", mid, "--out", str(store)],
                         cwd=DJK / "workshop", stdout=subprocess.PIPE, text=True)
    try:
        return json.loads(run.stdout.strip().splitlines()[-1])
    except (IndexError, ValueError):
        return fail("stems_crashed", f"exit code {run.returncode}")


@contextlib.contextmanager
def _one_at_a_time(env):
    fd = os.open(runtime_folder(env) / "cypherdj-deck-stems.lock", os.O_RDWR | os.O_CREAT, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def make(store: Path, mid: str, limits: cap.Limits, *, generate=generator_child, free: int | None = None, env=None) -> dict:
    with _one_at_a_time(env):
        newest = _newest(store / mid) if cap._MID.fullmatch(mid) else None
        if newest is None:
            return fail("nicht_im_bestand", "This track is not in the track store.")
        if newest.get("analyse_quelle") == "stems":
            return generate(store, mid)     # separates nothing; enters a version that is missing in the index of the store
        why = room_refusal(store, STEMS * FRAME_BYTES * int(newest.get("frames") or 0), limits, free)
        if why:
            return fail("platz_voll", why)
        result = generate(store, mid)
        if result.get("status") == "new":
            with contextlib.suppress(OSError):
                (store / mid / cap.USED).write_bytes(b"")     # just asked for: the eviction takes it last
        return result


def cli(argv: list[str], env=None) -> int:
    p = argparse.ArgumentParser(prog="python3 -m vorbereitung stems", description="Make the four deck stems of one track.")
    p.add_argument("--material-id", required=True)
    p.add_argument("--bestand")
    a = p.parse_args(argv)
    e = cap._settings(dict(os.environ if env is None else env))
    try:
        store = Path(a.bestand) if a.bestand else _table.ordner("bestand", e)
        result = make(store, a.material_id, cap.limits(e), env=e)
    except (ValueError, KeyError, OSError) as err:
        result = fail(type(err).__name__, str(err))
    print(json.dumps(result, ensure_ascii=False))
    return 1 if result["status"] == "fehler" else 0
