"""The stem versions' own clean-up, run before new stems are made (`stems_make.py`) and without the eviction switch: stems are made by themselves
when a track is loaded and can be made again in seconds, so all stem versions together stay below 40 GB.

It removes stem versions and nothing else. Being named in a set or a project, a hand correction or a missing source do not protect them (the track
keeps all of that); a loaded track, an unreadable one and a version that holds a pad shot, cue or loop its fallback lacks are kept. Its hot cue and
grid files move to the version the track falls back to before it goes (the newer file wins, the older one is kept beside it). Least recently used
first, tracks of a set last. The removal itself is that of `storage_cap.py`: track locks, `.trash`, index rows, a second look before deleting.
"""
from __future__ import annotations

import contextlib
import filecmp
import json
import os
import shutil
import sqlite3
import sys
from pathlib import Path

from ablage.track_lock import store_lock, track_lock

from . import storage_cap as cap


def stems_size(store: Path) -> int:
    """What all generated stem versions hold by themselves."""
    return sum(u.bytes for u in cap._units(store) if u.kind == "stems")


def _fallback(version: Path) -> Path | None:
    """The newest version below this one, on the same basis, that is not generated stems: what the track is loaded from once this one is gone."""
    basis, r = cap._VERSION.fullmatch(version.name).groups()
    for n in range(int(r) - 1, 0, -1):
        v = version.parent / f"{basis}_r{n}"
        if v.is_dir() and not v.is_symlink() and not cap._is_stems(v):
            return v
    return None


def _own_work(version: Path, base: Path) -> bool:
    """A pad shot, hot cue or loop that this version holds and its fallback lacks: the pad cutter writes into the version on the deck."""
    a, b = (json.loads((v / "fassung.json").read_text(encoding="utf-8")) for v in (version, base))
    if any(x not in (b.get(k) or []) for k in ("hotcues", "loops") for x in a.get(k) or []):
        return True
    shots, there = version / "schuesse", base / "schuesse"
    if not shots.is_dir():
        return False
    return any(not (there / f.name).is_file() or not filecmp.cmp(f, there / f.name, shallow=False) for f in shots.iterdir())


def _reasons(refs: cap._Refs, unit: cap.Unit, version: Path) -> set:
    """Why a stem version (its folder is `version` now) stays: only these."""
    reasons = {"loaded"} & refs.by_mid.get(unit.mid, set())
    try:
        material = json.loads((unit.path.parents[1] / "material.json").read_text(encoding="utf-8"))
        base = _fallback(unit.path)
        if not material["quelle"]["sha256"].startswith(unit.mid) or base is None:
            return reasons | {"unreadable"}
        if _own_work(version, base):
            reasons.add("hand_edit")
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        reasons.add("unreadable")
    return reasons


def _move_hand_files(places: cap.Places, unit: cap.Unit) -> None:
    """Hot cue and grid files (`<mid>_<version>.json`) go to the fallback's name, or a version made later under the same number would find its own
    stale file. The newer of two files wins; the older stays beside it under a name no version reads."""
    target = f"{unit.mid}_{_fallback(unit.path).name}.json"
    for folder in (root.path for root in places.references if root.reason == "hand_edit"):
        src, dst = folder / f"{unit.mid}_{unit.name}.json", folder / target
        if not src.is_file():
            continue
        if dst.exists():
            older = src if src.stat().st_mtime_ns <= dst.stat().st_mtime_ns else dst
            n, aside = 1, folder / f"{target}.before-1"
            while aside.exists():
                n += 1
                aside = folder / f"{target}.before-{n}"
            os.replace(older, aside)
        if src.exists():
            os.replace(src, dst)


def _in_sets(places: cap.Places) -> set:
    """Tracks named in a set. They only go last: a damaged set file stops nothing."""
    named, store = cap._Refs(), os.path.realpath(places.store)
    for root in places.references:
        if root.reason == "set":
            cap._walk(root, named, set(), {store}, store)
    return set(named.by_mid)


def apply(places: cap.Places, lim: cap.Limits, incoming: int = 0, *, keep=frozenset(), free: int | None = None) -> cap.Report:
    """Removes the oldest stem versions until `incoming` new bytes of stems fit below the stems limit, the store limit and the free reserve. When all
    removable stem versions together would not make that room, none goes. `keep`: tracks to leave alone."""
    with cap._whole_store(places):
        r = cap.Report(restored=cap._recover(places, finish=True))
        cap._trash_state(places, r)
        r.units = [u for u in cap._units(places.store) if u.kind == "stems"]
        r.store_bytes = cap._size(places.store) - r.trash_bytes
        r.free_bytes = shutil.disk_usage(places.store).free if free is None else free
        r.need_bytes = max(0, sum(u.bytes for u in r.units) + incoming - lim.stems_bytes, r.store_bytes + incoming - lim.cap_bytes,
                           lim.min_free_bytes - (r.free_bytes - incoming))
        if r.need_bytes <= 0:
            return r
        refs = cap._Refs()
        cap._loaded(places, refs)
        r.blockers = list(refs.blockers)
        in_sets = _in_sets(places)
        for u in r.units:
            u.reasons = _reasons(refs, u, u.path) | ({"kept"} if u.mid in keep else set())
        r.eligible = sorted((u for u in r.units if not u.reasons), key=lambda u: (u.mid in in_sets, u.used, u.mid, u.name))
        r.unreachable = r.need_bytes > sum(u.bytes for u in r.eligible)
        if r.blockers or r.unreachable:
            return r
        for unit in r.eligible:
            if r.freed_bytes >= r.need_bytes:
                break
            why = _remove(places, unit)
            if why:
                r.skipped[why] = r.skipped.get(why, 0) + 1
                continue
            r.removed += 1
            r.freed_bytes += unit.bytes
        cap._trash_state(places, r)
        r.short_bytes = max(0, r.need_bytes - r.freed_bytes)
        return r


def _remove(places: cap.Places, unit: cap.Unit) -> str | None:
    """Removes one stem version; else why it stayed."""
    with track_lock(unit.mid, wait=False, env=places.locks) as computing, \
            store_lock(unit.mid, shared=False, wait=False, env=places.locks) as alone:
        if not (computing and alone):
            return "busy"
        if not unit.path.is_dir():
            return "gone"
        moved = None
        try:
            moved = cap._move_to_trash(places, unit)
            again = cap._Refs()                           # whoever loaded it or cut a shot into it in the meantime gets it back
            cap._loaded(places, again)
            if again.blockers or _reasons(again, unit, moved.entry):
                cap._restore(places, moved)
                return "changed"
            _move_hand_files(places, unit)
            cap._destroy(moved.entry, moved.note)
        except (OSError, sqlite3.Error) as err:
            print(f"vorbereitung stems: {type(err).__name__}: {err}", file=sys.stderr)
            if moved is not None and moved.entry.exists():
                with contextlib.suppress(OSError, sqlite3.Error):
                    cap._restore(places, moved)
            return "error"
        return None
