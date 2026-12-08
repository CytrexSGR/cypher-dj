"""State folder of the preparation run (queue, state file, journal, lock, pause file), instance aware.

The folder is the fixed name `vorbereitung` of the storage table (djk/config/ablage.json; env CYPHERDJ_VORBEREITUNG, a test instance gets
/dev/shm/cypherdj-<i>/vorbereitung). It is not a storage kind, so the count of kinds stays as it is. djk/ui/paths.ts resolves the same place.
"""
from __future__ import annotations

import os
from pathlib import Path

import ablage as _tabelle   # the storage table package djk/ablage (this package has no module of that name)

AUFTRAG = "auftrag.sqlite"   # the priority queue (SQLite)
STAND = "stand.json"         # state of the runner, read by the page
JOURNAL = "lauf.jsonl"       # journal of the runs, for the report only: "done" is read from the stores
SPERRE = "lauf.lock"         # one runner at a time
PAUSE = "pause"              # while this file exists the runner waits


def zustand_ordner(instanz: str | None = None, env=None) -> Path:
    """The state folder. `instanz`: "" is the live studio, a letter a test instance, None reads CYPHERDJ_INSTANZ from `env` (default: the process)."""
    e = dict(os.environ if env is None else env)
    if instanz is not None:
        e["CYPHERDJ_INSTANZ"] = instanz
    return _tabelle.fest("vorbereitung", e)


def dateien(instanz: str | None = None, env=None) -> dict[str, Path]:
    o = zustand_ordner(instanz, env)
    return {"auftrag": o / AUFTRAG, "stand": o / STAND, "journal": o / JOURNAL, "sperre": o / SPERRE, "pause": o / PAUSE}
