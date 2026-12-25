"""The limits of the track store and its eviction: `python3 -m vorbereitung storage [--apply [--when-quiet] | --restore]`.

Limits (settings): the store holds at most CYPHERDJ_STORAGE_CAP_GB (default 80) and its file system keeps at least CYPHERDJ_STORAGE_MIN_FREE_GB
(default 40) free. Eviction is OFF unless CYPHERDJ_STORAGE_EVICTION is switched on; without `--apply` the command only reports and writes nothing.

Only whole units that can be computed again go, the longest unused first: a generated stem version (`fassungen/<basis>_r<n>` beside its r1, the track
falls back to r1) or a whole material that has nothing but r1. A unit is kept when it is loaded, named in a set, collection, project, module or loop
(or any other file of the works), holds work by hand (grid, cues, corrections, pad shots), or no registered library folder (quellen.toml) holds its
source file with the same checksum. In doubt it is kept. When a reference cannot be read (a damaged file, a missing folder, no media library, a copy
in progress whose track cannot be told), NOTHING is removed. When even everything removable would not meet the limits, nothing is removed either: the
report says `unreachable` (the disk is filled by something else).

Removal: under the locks of the track (`ablage/track_lock.py`) the unit is renamed into `<store>/.trash`, its index rows go, the references are read
again, and only then it is deleted. A run that dies in between leaves the unit in `.trash`; `--restore` (no switch needed) or the next `--apply` puts
it back.

Stem versions have their own clean-up beside this one, with its own limit and without the switch: `stem_cleanup.py`.
"""
from __future__ import annotations

import argparse
import contextlib
import fcntl
import glob
import hashlib
import json
import math
import os
import re
import shutil
import socket
import sqlite3
import sys
from dataclasses import dataclass, field
from pathlib import Path

import ablage as _table
from ablage.track_lock import store_lock, track_lock
from quellen.file import QuellenFehler, lies, pfad_fuer

from . import paths as pfade, quiet as ruhe

GB = 10**9
CAP_GB, MIN_FREE_GB = 80, 40
STEMS_CAP_GB = 40                                  # all generated stem versions together
ENV_CAP, ENV_FREE, ENV_SWITCH = "CYPHERDJ_STORAGE_CAP_GB", "CYPHERDJ_STORAGE_MIN_FREE_GB", "CYPHERDJ_STORAGE_EVICTION"
TRASH, LOCK, USED = ".trash", ".storage.lock", "used"
_MID = re.compile(r"[0-9a-f]{16}")
_HEX = re.compile(r"[0-9a-f]{16,}")
_VERSION = re.compile(r"([1-9][0-9]*)_r([1-9][0-9]*)")
_TARGET = re.compile(r"[0-9a-f]{16}(/fassungen/[1-9][0-9]*_r[1-9][0-9]*)?")
_COPY = re.compile(r"\.kopie-(\d+)-\d+")          # a copy in progress of the page (ui/working_inventory.ts)


class Disabled(Exception):
    """Eviction is not switched on."""


class Refused(Exception):
    """A test instance that was pointed at a store that is not its own."""


class Busy(Exception):
    """Another eviction run holds the lock of the store."""


@dataclass(frozen=True)
class Limits:
    cap_bytes: int
    min_free_bytes: int
    stems_bytes: int = STEMS_CAP_GB * GB


@dataclass(frozen=True)
class Root:
    """A folder whose files may name tracks. `reason`: the protection reason its mentions give. A missing `required` folder blocks every removal.
    `skip`: folder names directly below the root that are not read."""
    path: Path
    reason: str
    required: bool
    skip: frozenset = frozenset()


@dataclass(frozen=True)
class Places:
    store: Path
    references: tuple[Root, ...]
    loaded: tuple[Path, ...]            # working stocks: what is (or was lately) on a deck
    content: Path                       # content store: hand correction layers
    library: Path                       # media library: source files and the works behind the ids
    queue: Path | None                  # preparation queue: a second place that knows source paths
    cues: tuple[Path, ...]              # data folders of the cue tool
    host: str
    quellen: Path                       # the source list: only a file below one of its folders counts as a source
    instance: str = ""                  # a test instance removes only from its own store
    locks: dict | None = None           # environment of the track lock (None: the process)


@dataclass
class Unit:
    kind: str                           # "material" or "stems"
    mid: str
    name: str                           # "" for a material, else the version folder
    path: Path
    bytes: int = 0
    used: float = 0.0
    reasons: set = field(default_factory=set)


@dataclass
class Report:
    units: list = field(default_factory=list)
    eligible: list = field(default_factory=list)      # nothing protects them, longest unused first
    selected: list = field(default_factory=list)      # what the limits ask for
    blockers: list = field(default_factory=list)      # why nothing at all may be removed
    store_bytes: int = 0
    free_bytes: int = 0
    need_bytes: int = 0
    short_bytes: int = 0                              # what the limits still miss after everything selected
    removed: int = 0
    freed_bytes: int = 0
    skipped: dict = field(default_factory=dict)
    unreachable: bool = False                         # the limits cannot be met even with everything removable: nothing is selected
    trash_entries: int = 0                            # units an interrupted run left in .trash
    trash_bytes: int = 0
    trash_stuck: int = 0                              # of these, and damaged notes: cannot be put back without a person
    restored: int = 0

    def reasons_of(self, mid: str) -> set:
        return set().union(*(u.reasons for u in self.units if u.mid == mid), set())

    def numbers(self) -> dict:
        """The report as numbers only: no title, no file name."""
        reasons: dict[str, int] = {}
        for u in self.units:
            for r in u.reasons:
                reasons[r] = reasons.get(r, 0) + 1
        gb = lambda n: round(n / GB, 2)
        return {"units": len(self.units), "store_gb": gb(self.store_bytes), "free_gb": gb(self.free_bytes), "need_gb": gb(self.need_bytes),
                "eligible_units": len(self.eligible), "eligible_gb": gb(sum(u.bytes for u in self.eligible)),
                "selected_units": len(self.selected), "selected_gb": gb(sum(u.bytes for u in self.selected)), "short_gb": gb(self.short_bytes),
                "protected": dict(sorted(reasons.items())), "blockers": len(self.blockers), "removed": self.removed,
                "freed_gb": gb(self.freed_bytes), "skipped": self.skipped, "unreachable": self.unreachable,
                "trash_entries": self.trash_entries, "trash_gb": gb(self.trash_bytes), "trash_stuck": self.trash_stuck, "restored": self.restored}


# --- settings -----------------------------------------------------------------------------------------------------------------------------

def limits(env=None) -> Limits:
    e = os.environ if env is None else env

    def bytes_of(name: str, default: int) -> int:
        raw = str(e.get(name) or "").strip()
        value = float(raw) if raw else float(default)
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"{name} must be a number of gigabytes, 0 or more: {raw!r}")
        return int(value * GB)
    return Limits(bytes_of(ENV_CAP, CAP_GB), bytes_of(ENV_FREE, MIN_FREE_GB))


def enabled(env=None) -> bool:
    e = os.environ if env is None else env
    return str(e.get(ENV_SWITCH) or "").strip().lower() in ("1", "true", "on")


# --- the places ---------------------------------------------------------------------------------------------------------------------------

_KINDS = (("kollektionen", "collection"), ("sammlungen", "set"), ("projekte", "project"), ("module", "module"), ("loops", "loop"),
          ("loopsets", "loop"), ("hotcues", "hand_edit"), ("raster", "hand_edit"))
# further folders of own works that may name a track: not every studio has them, but one that was moved (its variable is set) must be there
_FURTHER = ("sampler", "kits", "geraete", "muster", "importe", "klaenge", "mitschnitte")


def default_places(env=None) -> Places:
    """The places of this instance from the storage table. Every kind is read at its place of now (required) and at its other place when that exists;
    the works folder, the config folder and the `bibliothek` folder beside an old store are read for any further mention."""
    e = dict(os.environ if env is None else env)
    home = Path(e.get("HOME") or os.path.expanduser("~"))
    store = _table.ordner("bestand", e)
    refs: list[Root] = []
    for kind, reason in _KINDS:
        now = _table.ordner(kind, e)
        refs.append(Root(now, reason, True))
        places = _table.orte(kind, e)
        refs += [Root(Path(p), reason, False) for p in (places["alt"], places["neu"]) if p and Path(p) != now]
    for kind in _FURTHER:
        places = _table.orte(kind, e)
        now = _table.ordner(kind, e)
        refs.append(Root(now, "other_ref", bool(places["env"] and e.get(places["env"]))))
        refs += [Root(Path(p), "other_ref", False) for p in (places["alt"], places["neu"]) if p and Path(p) != now]
    library_folder = store.parent / "bibliothek"
    refs += [Root(library_folder / "sets", "set", False), Root(library_folder, "other_ref", False)]
    config = home / ".config" / "cypherdj"
    refs += [Root(_table.heim(e) / "werke", "other_ref", False, frozenset({"bestand", "vorbereitung", "cdj"})),
             Root(config, "other_ref", False)]
    instance = e.get("CYPHERDJ_INSTANZ", "") or ""
    loaded = {Path(p) for p in glob.glob("/dev/shm/cypherdj*/material")}
    loaded.add(Path(f"/dev/shm/cypherdj{'-' + instance if instance else ''}/material"))
    try:
        import tomllib
        named = tomllib.loads((config / "kern.toml").read_text(encoding="utf-8")).get("arbeitsbestand")
        if named:
            loaded.add(Path(named))
    except (OSError, ValueError):
        pass
    cues = tuple(base / "cues" / name for base in {store.parent, home / "cypher-dj"} for name in ("data", "daten"))
    return Places(store=store, references=tuple(refs), loaded=tuple(sorted(loaded)), content=_table.ordner("inhalt", e),
                  library=_table.fest("mediathek", e), queue=pfade.dateien(None, e)["auftrag"], cues=cues, host=socket.gethostname(),
                  quellen=_table.fest("quellen", e), instance=instance)


# --- reading the references ---------------------------------------------------------------------------------------------------------------

def _ids(text: str):
    return (h[:16] for h in _HEX.findall(text.lower()))


def _read_json(path: str) -> str:
    """The text of a json or jsonl file; raises when it cannot be read or does not parse. A copy under another ending is read but not parsed."""
    with open(path, encoding="utf-8") as f:
        text = f.read()
    if path.endswith(".jsonl"):
        for line in text.split("\n"):
            if line.strip():
                json.loads(line)
    elif path.endswith(".json"):
        json.loads(text)
    return text


@dataclass
class _Refs:
    by_mid: dict = field(default_factory=dict)
    blockers: list = field(default_factory=list)
    sources: dict = field(default_factory=dict)       # full sha -> source paths
    cue_keys: set = field(default_factory=set)        # (size, sha1 of the first MiB) of files with cues set in the cue tool
    libraries: list = field(default_factory=list)     # real paths of the registered source folders, with a trailing separator

    def add(self, mid: str, reason: str) -> None:
        self.by_mid.setdefault(mid, set()).add(reason)


def _walk(root: Root, refs: _Refs, seen: set, forbidden: set, store: str) -> None:
    if not root.path.is_dir():
        if root.required or root.path.is_symlink():
            refs.blockers.append(f"{root.reason}: folder missing: {root.path}")
        return

    def failed(err: OSError) -> None:
        refs.blockers.append(f"{root.reason}: folder not readable: {err.filename}")
    for folder, subs, files in os.walk(root.path, followlinks=True, onerror=failed):
        real = os.path.realpath(folder)
        if real in seen or real in forbidden:
            subs[:] = []
            continue
        seen.add(real)
        if Path(folder) == root.path:
            subs[:] = [s for s in subs if s not in root.skip]
        for name in (*subs, *files):
            for mid in _ids(name):
                refs.add(mid, root.reason)
            path = os.path.join(folder, name)
            if os.path.islink(path):          # a link into the store names a track, whatever the link is called
                target = os.path.realpath(path)
                if target.startswith(store + os.sep):
                    for mid in _ids(target[len(store) + 1:].split(os.sep)[0]):
                        refs.add(mid, root.reason)
        for name in files:
            path = os.path.join(folder, name)
            if os.path.islink(path) and not os.path.exists(path):
                refs.blockers.append(f"{root.reason}: link to nowhere: {path}")
                continue
            if ".json" not in name or name.endswith(".lock"):
                continue
            try:
                text = _read_json(path)
            except (OSError, ValueError, RecursionError):
                refs.blockers.append(f"{root.reason}: file not readable: {path}")
                continue
            for mid in _ids(text):
                refs.add(mid, root.reason)


def _open_read_only(db: Path) -> sqlite3.Connection:
    """Read only. A database without a write ahead log is opened as immutable, so that not even the side files of WAL are created."""
    mode = "mode=ro" if Path(f"{db}-wal").exists() else "mode=ro&immutable=1"
    return sqlite3.connect(f"{Path(db).resolve().as_uri()}?{mode}", uri=True, timeout=30)


def _read_library(places: Places, refs: _Refs) -> None:
    """The source paths, and the works: a set may name another file of a work than the one that was rendered."""
    try:
        con = _open_read_only(places.library)
        try:
            objects = con.execute("SELECT inhalt_sha256, werk_id FROM objekt").fetchall()
            found = con.execute("SELECT inhalt_sha256, pfad FROM fundort WHERE host = ?", (places.host,)).fetchall()
        finally:
            con.close()
    except (OSError, sqlite3.Error) as e:
        refs.blockers.append(f"media library not readable: {type(e).__name__}")
        return
    works: dict = {}
    for sha, work in objects:
        if work is not None:
            works.setdefault(work, []).append(sha[:16])
    for mids in works.values():
        reasons = set().union(*(refs.by_mid.get(m, set()) for m in mids))
        for m in mids:
            for r in reasons:
                refs.add(m, r)
    for sha, path in found:
        refs.sources.setdefault(sha, []).append(path)


def _copy_runs(name: str) -> bool:
    """Whether the process of a `.kopie-<pid>-<n>` folder lives; a name that does not say so counts as running."""
    m = _COPY.fullmatch(name)
    if not m:
        return True
    try:
        os.kill(int(m.group(1)), 0)
    except ProcessLookupError:
        return False
    except (OSError, OverflowError):
        return True
    return True


def _loaded(places: Places, refs: _Refs) -> None:
    """What is (or was lately) on a deck: the working stocks."""
    for folder in places.loaded:
        def failed(err: OSError) -> None:
            if not isinstance(err, FileNotFoundError):
                refs.blockers.append(f"loaded: folder not readable: {err.filename}")
        for _, subs, files in os.walk(folder, onerror=failed):
            for name in (*subs, *files):
                for mid in _ids(name):
                    refs.add(mid, "loaded")
                if name.startswith(".kopie-") and not any(_ids(name)) and _copy_runs(name):
                    refs.blockers.append(f"loaded: a copy is in progress and its track cannot be told: {name}")


def _collect(places: Places) -> _Refs:
    refs = _Refs()
    seen: set = set()
    forbidden = {os.path.realpath(places.store), os.path.realpath(places.content)}
    for root in places.references:
        _walk(root, refs, seen, forbidden, os.path.realpath(places.store))
    _loaded(places, refs)
    try:
        for w in lies(places.quellen).wurzeln:
            folder = pfad_fuer(w, places.host)
            if folder:
                refs.libraries.append(os.path.join(os.path.realpath(folder), ""))
    except (QuellenFehler, OSError, ValueError, TypeError, AttributeError) as e:
        refs.blockers.append(f"source list not readable: {type(e).__name__}")
    for folder in places.cues:
        if not folder.is_dir():
            continue
        for f in folder.glob("*.json"):
            try:
                key = json.loads(f.read_text(encoding="utf-8"))["schluessel"]
                refs.cue_keys.add((key["groesse"], key["sha1_erste_mib"]))
            except (OSError, ValueError, KeyError, TypeError):
                refs.blockers.append(f"cues: file not readable: {f}")
    if not places.content.is_dir():
        refs.blockers.append(f"content store missing: {places.content}")
    _read_library(places, refs)
    if places.queue is not None and places.queue.is_file():   # only a further hint to sources: unreadable means fewer sources, so more is kept
        try:
            con = _open_read_only(places.queue)
            try:
                for sha, path in con.execute("SELECT sha, pfad FROM posten WHERE pfad != ''"):
                    refs.sources.setdefault(sha, []).append(path)
            finally:
                con.close()
        except (OSError, sqlite3.Error):
            pass
    return refs


# --- the units and what protects them ----------------------------------------------------------------------------------------------------

def _size(path: Path, unshared: bool = False) -> int:
    """Allocated bytes below a folder, every inode once. `unshared`: a file that is also linked elsewhere frees nothing."""
    total, seen = 0, set()
    for folder, _, files in os.walk(path):
        for name in (".", *files):
            try:
                s = os.lstat(os.path.join(folder, name))
            except OSError:
                continue
            if (s.st_dev, s.st_ino) in seen or (unshared and name != "." and s.st_nlink > 1):
                continue
            seen.add((s.st_dev, s.st_ino))
            total += s.st_blocks * 512
    return total


def _mtime(path: Path) -> float:
    try:
        return path.stat().st_mtime
    except OSError:
        return 0.0


def _versions(material: Path) -> list[str]:
    try:
        return sorted(n for n in os.listdir(material / "fassungen") if _VERSION.fullmatch(n))
    except FileNotFoundError:
        return []


def _used(material: Path) -> float:
    mark = _mtime(material / USED)
    return mark or max([_mtime(material / "material.json"), *(_mtime(material / "fassungen" / v / "fassung.json") for v in _versions(material))])


def _is_stems(version: Path) -> bool:
    try:
        return json.loads((version / "fassung.json").read_text(encoding="utf-8")).get("analyse_quelle") == "stems"
    except (OSError, ValueError, AttributeError):
        return False


def _units(store: Path) -> list[Unit]:
    out = []
    for material in sorted(store.iterdir()):
        if not _MID.fullmatch(material.name) or not material.is_dir():
            continue
        u = Unit("material", material.name, "", material)
        out.append(u)
        if material.is_symlink():
            u.reasons.add("unreadable")
            continue
        try:
            versions = _versions(material)
            u.used = _used(material)
        except OSError:
            u.reasons.add("unreadable")
            continue
        if not versions:
            u.reasons.add("incomplete")
        elif len(versions) != 1 or not versions[0].endswith("_r1"):
            u.reasons.add("versions")
        u.bytes = _size(material)
        for name in versions:
            basis, r = _VERSION.fullmatch(name).groups()
            v = material / "fassungen" / name
            if int(r) > 1 and f"{basis}_r1" in versions and not v.is_symlink() and _is_stems(v):
                out.append(Unit("stems", material.name, name, v, _size(v, unshared=True), u.used))
    return out


def _sha256(path: str, cache: dict) -> str:
    s = os.stat(path)
    key = (path, s.st_size, s.st_mtime_ns)
    if key not in cache:
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for block in iter(lambda: f.read(1 << 20), b""):
                h.update(block)
        cache[key] = h.hexdigest()
    return cache[key]


def _source_reason(places: Places, refs: _Refs, sha: str, cache: dict) -> str | None:
    """None when a file in a registered library folder, outside the store, still holds exactly the source; else why not."""
    store = os.path.realpath(places.store) + os.sep
    there = listed = False
    for path in refs.sources.get(sha, []):
        real = os.path.realpath(path)
        if not os.path.isfile(path) or real.startswith(store):
            continue
        there = True
        if not real.startswith(tuple(refs.libraries)):
            continue
        listed = True
        try:
            if _sha256(path, cache) == sha:
                return None
        except OSError:
            continue
    return "source_changed" if listed else "source_outside_library" if there else "source_missing"


def _hand_edit(places: Places, refs: _Refs, material: Path, info: dict) -> bool:
    sha = info["quelle"]["sha256"]
    log = material / "korrekturen.jsonl"
    if log.exists() and log.read_text(encoding="utf-8").strip():
        return True
    if (info.get("raster") or {}).get("erste_eins_quelle") == "andreas":
        return True
    for name in _versions(material):
        v = material / "fassungen" / name
        if (v / "schuesse").is_dir() and any((v / "schuesse").iterdir()):
            return True
        version = json.loads((v / "fassung.json").read_text(encoding="utf-8"))
        if version.get("hotcues") or version.get("loops"):
            return True
    try:
        if any(n.endswith(".korrektur.json") for n in os.listdir(places.content / sha[:2] / sha)):
            return True
    except FileNotFoundError:
        pass
    original = material / str(info["quelle"].get("datei", ""))
    if refs.cue_keys and original.is_file():
        size = original.stat().st_size
        with open(original, "rb") as f:
            if (size, hashlib.sha1(f.read(1 << 20)).hexdigest()) in refs.cue_keys:
                return True
    return False


def _protect(places: Places, refs: _Refs, unit: Unit, material: Path, cache: dict) -> set:
    """Everything that protects a unit whose material folder is `material` (its place now)."""
    reasons = set(refs.by_mid.get(unit.mid, ()))
    try:
        info = json.loads((material / "material.json").read_text(encoding="utf-8"))
        sha = info["quelle"]["sha256"]
        if not sha.startswith(unit.mid):
            return reasons | {"unreadable"}
        if _hand_edit(places, refs, material, info):
            reasons.add("hand_edit")
        source = _source_reason(places, refs, sha, cache)
        if source:
            reasons.add(source)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        reasons.add("unreadable")
    return reasons


def plan(places: Places, lim: Limits, free: int | None = None, cache: dict | None = None) -> Report:
    """What would go. Reads only."""
    r = Report()
    refs = _collect(places)
    cache = {} if cache is None else cache
    r.blockers = refs.blockers
    if not places.store.is_dir():
        r.blockers.append(f"store missing: {places.store}")
        return r
    r.units = _units(places.store)
    for u in r.units:
        u.reasons |= _protect(places, refs, u, places.store / u.mid, cache)
    _trash_state(places, r)
    r.store_bytes = _size(places.store) - r.trash_bytes      # what is left in the trash does not ask for more eviction

    r.free_bytes = shutil.disk_usage(places.store).free if free is None else free
    r.need_bytes = max(0, r.store_bytes - lim.cap_bytes, lim.min_free_bytes - r.free_bytes)
    r.eligible = sorted((u for u in r.units if not u.reasons), key=lambda u: (u.used, u.mid, u.name))
    possible = sum(u.bytes for u in r.eligible)
    r.unreachable = r.need_bytes > possible
    got = 0
    for u in [] if r.blockers or r.unreachable else r.eligible:
        if got >= r.need_bytes:
            break
        r.selected.append(u)
        got += u.bytes
    r.short_bytes = r.need_bytes - possible if r.unreachable else max(0, r.need_bytes - got)
    return r


# --- removing ----------------------------------------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class _Trashed:
    entry: Path
    note: Path          # where it came from, its mode and its index rows


def _writable(path: Path) -> None:
    for folder, _, _ in os.walk(path):
        os.chmod(folder, os.stat(folder).st_mode | 0o700)


def _index_rows(store: Path, unit: Unit) -> dict:
    if not (store / "index.sqlite").is_file():
        return {}
    where, args = "material_id = ?", [unit.mid]
    tables = ("fassung", "material")
    if unit.kind == "stems":
        basis, r = _VERSION.fullmatch(unit.name).groups()
        where, args, tables = where + " AND basis_bpm = ? AND fassung = ?", [unit.mid, int(basis) / 1000, int(r)], ("fassung",)
    con = sqlite3.connect(store / "index.sqlite", timeout=30)
    try:
        return {t: {"where": where, "args": args, "rows": [list(x) for x in con.execute(f"SELECT * FROM {t} WHERE {where}", args)]} for t in tables}
    finally:
        con.close()


def _change_index(store: Path, rows: dict, insert: bool) -> None:
    if not rows:
        return
    con = sqlite3.connect(store / "index.sqlite", timeout=30)
    try:
        with con:
            for table, t in rows.items():
                if not insert:
                    con.execute(f"DELETE FROM {table} WHERE {t['where']}", t["args"])
                    continue
                for row in t["rows"]:
                    con.execute(f"INSERT OR REPLACE INTO {table} VALUES ({','.join('?' * len(row))})", row)
    finally:
        con.close()


def _move_to_trash(places: Places, unit: Unit) -> _Trashed:
    trash = places.store / TRASH
    trash.mkdir(exist_ok=True)
    base = unit.mid + (f"@{unit.name}" if unit.name else "")
    n, name = 0, base
    while any((trash / f"{name}{end}").exists() for end in ("", ".json", ".doomed")):
        n += 1
        name = f"{base}~{n}"
    entry, note = trash / name, trash / f"{name}.json"
    mode = os.stat(unit.path).st_mode & 0o7777
    rows = _index_rows(places.store, unit)
    tmp = trash / f"{name}.json.tmp"
    try:                                      # the note is there completely or not at all, and before anything moves
        tmp.write_text(json.dumps({"target": str(unit.path.relative_to(places.store)), "mode": mode, "rows": rows}), encoding="utf-8")
        os.replace(tmp, note)
        os.chmod(unit.path, mode | 0o700)     # a sealed folder cannot be moved into another one
        os.rename(unit.path, entry)
    except OSError:
        tmp.unlink(missing_ok=True)
        note.unlink(missing_ok=True)
        if unit.path.is_dir():
            os.chmod(unit.path, mode)
        raise
    moved = _Trashed(entry, note)
    try:
        _change_index(places.store, rows, insert=False)
    except sqlite3.Error:
        _restore(places, moved)
        raise
    return moved


def _read_note(note: Path) -> dict | None:
    """The note of a trash entry, None when it is missing or damaged."""
    try:
        d = json.loads(note.read_text(encoding="utf-8"))
        ok = _TARGET.fullmatch(d["target"]) and isinstance(d["mode"], int) and isinstance(d["rows"], dict)
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return d if ok else None


def _trash_state(places: Places, r: Report) -> None:
    trash = places.store / TRASH
    if not trash.is_dir():
        return
    entries = [p for p in trash.iterdir() if p.is_dir()]
    notes = list(trash.glob("*.json"))
    damaged = {n.name[: -len(".json")] for n in notes if _read_note(n) is None}
    r.trash_entries = len(entries)
    r.trash_bytes = _size(trash)
    orphans = {e.name for e in entries if not e.name.endswith(".doomed") and not (trash / f"{e.name}.json").exists()}
    r.trash_stuck = len(damaged | orphans)


def _restore(places: Places, t: _Trashed) -> bool:
    d = _read_note(t.note)
    if d is None:                             # left as it is: nothing is deleted on the word of a damaged note
        return False
    target = places.store / d["target"]
    if t.entry.exists():
        if target.exists():                  # computed again in the meantime: the old one stays in the trash
            return False
        parent_mode = os.stat(target.parent).st_mode & 0o7777
        os.chmod(target.parent, parent_mode | 0o700)
        os.rename(t.entry, target)
        os.chmod(target.parent, parent_mode)
    if target.exists():
        os.chmod(target, d["mode"])
        _change_index(places.store, d["rows"], insert=True)
    t.note.unlink()
    return True


def _destroy(entry: Path, note: Path) -> None:
    doomed = entry if entry.name.endswith(".doomed") else entry.with_name(entry.name + ".doomed")
    if doomed != entry:
        os.rename(entry, doomed)             # from here on a restart finishes the removal instead of restoring a half deleted unit
    note.unlink(missing_ok=True)
    _writable(doomed)
    shutil.rmtree(doomed)


def _recover(places: Places, *, finish: bool) -> int:
    """Puts back what an interrupted run left in the trash; answers how many. `finish`: also delete what was already being deleted. An entry that
    cannot be handled stays and is reported (`trash_stuck`), it stops nothing."""
    trash = places.store / TRASH
    if not trash.is_dir():
        return 0
    for doomed in trash.glob("*.doomed") if finish else ():
        try:
            _destroy(doomed, trash / (doomed.name[: -len(".doomed")] + ".json"))
        except OSError:
            continue
    restored = 0
    for note in trash.glob("*.json"):
        entry = trash / note.name[: -len(".json")]
        there = entry.exists()
        try:
            if _restore(places, _Trashed(entry, note)) and there:
                restored += 1
        except (OSError, sqlite3.Error):
            continue
    return restored


def _own_store(places: Places) -> None:
    if places.instance:
        own = os.path.join(os.path.realpath(f"/dev/shm/cypherdj-{places.instance}"), "")
        if not os.path.realpath(places.store).startswith(own):
            raise Refused(f"test instance {places.instance!r} changes only a store below {own}")


@contextlib.contextmanager
def _whole_store(places: Places):
    """One run at a time changes a store."""
    _own_store(places)
    fd = os.open(places.store / LOCK, os.O_RDWR | os.O_CREAT, 0o644)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as e:
            raise Busy("another eviction run holds the store") from e
        yield
    finally:
        os.close(fd)


def restore(places: Places) -> Report:
    """Puts back what an interrupted run left in the trash. Removes nothing and needs no switch."""
    with _whole_store(places):
        r = Report(restored=_recover(places, finish=False))
        _trash_state(places, r)
        return r


def _recheck(places: Places, unit: Unit, moved: _Trashed, cache: dict) -> set:
    """Reads the references once more after the unit is out of the way: whoever named or loaded it in the meantime gets it back."""
    refs = _collect(places)
    material = moved.entry if unit.kind == "material" else places.store / unit.mid
    reasons = _protect(places, refs, unit, material, cache)
    if unit.kind == "stems":                 # the moved version may hold what was added to it in the meantime
        try:
            version = json.loads((moved.entry / "fassung.json").read_text(encoding="utf-8"))
            shots = moved.entry / "schuesse"
            if version.get("hotcues") or version.get("loops") or (shots.is_dir() and any(shots.iterdir())):
                reasons.add("hand_edit")
        except (OSError, ValueError, AttributeError):
            reasons.add("unreadable")
    return reasons | ({"blocked"} if refs.blockers else set())


def apply_when_needed(places: Places, lim: Limits, *, enabled: bool, free: int | None = None) -> Report:
    """`apply`, but a store that meets its limits is only measured (and what an interrupted run left is put back). `plan` reads every reference and
    hashes every source, which the run before every preparation would pay for nothing."""
    if enabled and places.store.is_dir():
        with _whole_store(places):
            r = Report(restored=_recover(places, finish=True))
            _trash_state(places, r)
            r.store_bytes = _size(places.store) - r.trash_bytes
            r.free_bytes = shutil.disk_usage(places.store).free if free is None else free
            if max(r.store_bytes - lim.cap_bytes, lim.min_free_bytes - r.free_bytes) <= 0:
                return r
    return apply(places, lim, enabled=enabled, free=free)


def apply(places: Places, lim: Limits, *, enabled: bool, free: int | None = None) -> Report:
    """Removes what the limits ask for, when eviction is switched on."""
    if not enabled:
        raise Disabled(f"eviction is off ({ENV_SWITCH})")
    with _whole_store(places):
        restored = _recover(places, finish=True)
        cache: dict = {}
        r = plan(places, lim, free, cache)
        r.restored = restored
        if r.blockers or r.unreachable:
            return r

        def skip(why: str) -> None:
            r.skipped[why] = r.skipped.get(why, 0) + 1
        for unit in r.eligible:
            if r.freed_bytes >= r.need_bytes:
                break
            with track_lock(unit.mid, wait=False, env=places.locks) as computing, \
                    store_lock(unit.mid, shared=False, wait=False, env=places.locks) as alone:
                if not (computing and alone):       # somebody computes or loads this track
                    skip("busy")
                    continue
                if not unit.path.is_dir():
                    skip("gone")
                    continue
                try:
                    moved = _move_to_trash(places, unit)
                    if _recheck(places, unit, moved, cache):
                        _restore(places, moved)
                        skip("changed")
                        continue
                    _destroy(moved.entry, moved.note)
                except (OSError, sqlite3.Error) as err:   # a full disk: what was moved is put back by the next run
                    print(f"vorbereitung storage: {type(err).__name__}: {err}", file=sys.stderr)
                    skip("error")
                    continue
                r.removed += 1
                r.freed_bytes += unit.bytes
        _trash_state(places, r)
        r.short_bytes = max(0, r.need_bytes - r.freed_bytes)
        return r


# --- command line ------------------------------------------------------------------------------------------------------------------------

def _settings(env: dict) -> dict:
    """The process environment, and beneath it the CYPHERDJ_* lines of the settings file (`umgebung.env`): the studio and the service load that
    file, so a moved store, set folder or media library must be seen here as well."""
    out: dict = {}
    try:
        for line in _table.fest("umgebung", env).read_text(encoding="utf-8").splitlines():
            key, sep, value = line.strip().removeprefix("export ").partition("=")
            if sep and key.startswith("CYPHERDJ_"):
                out[key] = value.strip().strip("\"'")
    except OSError:
        pass
    return {**out, **env}


def cli(argv: list[str], env=None) -> int:
    """Exit: 0 done (one JSON line of numbers), 2 usage, bad setting, eviction off or refused, 3 another eviction run."""
    p = argparse.ArgumentParser(prog="python3 -m vorbereitung storage", description="Limits of the track store. Without a switch only a report.")
    what = p.add_mutually_exclusive_group()
    what.add_argument("--apply", action="store_true", help=f"remove what the limits ask for (needs {ENV_SWITCH}=1)")
    what.add_argument("--restore", action="store_true", help="put back what an interrupted run left in .trash")
    p.add_argument("--when-quiet", action="store_true", help="with --apply: do nothing while the studio sounds or measures (the gate of the run)")
    try:
        a = p.parse_args(argv)
    except SystemExit as e:
        return int(e.code or 0)
    e = _settings(dict(os.environ if env is None else env))
    if a.apply and a.when_quiet:
        instance = e.get("CYPHERDJ_INSTANZ", "") or ""
        verdict = ruhe.pruefe(instance, pause=Path(pfade.zustand_ordner(None, e)) / pfade.PAUSE)
        if not verdict.still:                                # the next run of the service asks again
            print(json.dumps({"mode": "apply", "waiting": verdict.grund}))
            return 0
    try:
        places, lim = default_places(e), limits(e)
        r = restore(places) if a.restore else apply_when_needed(places, lim, enabled=enabled(e)) if a.apply else plan(places, lim)
    except (ValueError, KeyError, Disabled, Refused) as err:
        print(f"vorbereitung storage: {err}", file=sys.stderr)
        return 2
    except Busy as err:
        print(f"vorbereitung storage: {err}", file=sys.stderr)
        return 3
    for b in r.blockers:
        print(f"vorbereitung storage: nothing is removed: {b}", file=sys.stderr)
    print(json.dumps({"mode": "restore" if a.restore else "apply" if a.apply else "report", "eviction": enabled(e), **r.numbers()}))
    return 0
