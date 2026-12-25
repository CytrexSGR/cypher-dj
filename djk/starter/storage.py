"""Kit folders in the core's format (core/src/kit.cpp:18-60): kit.json schema 1 plus raw interleaved float32 files."""
from __future__ import annotations

import json
import math
import os
import re
import shutil
import time
from pathlib import Path

import numpy as np

import ablage as tabelle  # the storage table package djk/ablage (absolute import; not the sibling module starter/storage.py)

KIT_NOTEN = 128
KIT_MAX_FRAMES = 2880000  # 60 s at 48 kHz; source of truth: KIT_MAX_FRAMES in djk/core/include/cypherdj/kit.h
KIT_MAX_BYTES = 256 << 20  # kit.h:15


def kit_ordner() -> Path:
    """The kit folder of the storage table (CYPHERDJ_KIT_ORDNER, empty counts as unset; paths.ts)."""
    return tabelle.ordner("kits")


SCHEMA2_SCHLUESSEL = ("halbton", "start", "ende", "attack_ms", "release_ms", "halten", "choke", "tasten")


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _pruefe_klang_parameter(k: dict, note: int, frames: int, schema: int) -> str | None:
    """8E-4d: the per-sound keys of kit.json schema 2, same rules as kit.cpp lade_kit; refused by name in schema 1."""
    wer = f"note {note}: "
    if schema < 2:
        for key in SCHEMA2_SCHLUESSEL:
            if key in k:
                return f"{wer}{key} exists only in schema 2"
        return None
    if "halbton" in k and not (_num(k["halbton"]) and -48 <= k["halbton"] <= 48):
        return f"{wer}halbton outside -48..48"
    if "start" in k and not (type(k["start"]) is int and k["start"] >= 0):
        return f"{wer}start is not an integer >= 0"
    if "ende" in k and type(k["ende"]) is not int:
        return f"{wer}ende is not an integer"
    start, ende = k.get("start", 0), k.get("ende", frames)
    if ende > frames:
        return f"{wer}ende {ende} > frames {frames}"
    if ("start" in k or "ende" in k) and ende - start < 4:
        return f"{wer}ende - start < 4"
    if "attack_ms" in k and not (_num(k["attack_ms"]) and 0 <= k["attack_ms"] <= 2000):
        return f"{wer}attack_ms outside 0..2000"
    if "release_ms" in k and not (_num(k["release_ms"]) and 0 <= k["release_ms"] <= 10000):
        return f"{wer}release_ms outside 0..10000"
    if "halten" in k and type(k["halten"]) is not bool:
        return f"{wer}halten is not a bool"
    if "choke" in k and not (type(k["choke"]) is int and 0 <= k["choke"] <= 255):
        return f"{wer}choke outside 0..255"
    if "tasten" in k:
        t = k["tasten"]
        if not (isinstance(t, list) and len(t) == 2 and all(type(x) is int for x in t)):
            return f"{wer}tasten is not [lo, hi]"
        if not (0 <= t[0] <= note <= t[1] < KIT_NOTEN):
            return f"{wer}tasten {t} does not hold the note or lies outside 0..127"
    return None


KIT_GAIN_MIN_DB, KIT_GAIN_MAX_DB = -24.0, 12.0   # the kit level key gain_db of kit.json (kit.cpp lade_kit), default 0


def pruefe_kit_pegel(j: dict) -> str | None:
    """None when the kit-level key gain_db is absent or a number in -24..12 (a bool is no number, as in the core), else the reason."""
    if "gain_db" not in j:
        return None
    g = j["gain_db"]
    if isinstance(g, bool) or not isinstance(g, (int, float)) or not KIT_GAIN_MIN_DB <= g <= KIT_GAIN_MAX_DB:
        return f"kit.json: gain_db must be a number from {KIT_GAIN_MIN_DB:g} to {KIT_GAIN_MAX_DB:g} dB"
    return None


def pruefe_kit(ordner: Path) -> str | None:
    """None when the core would load this kit folder, else the first reason (same rules as kit.cpp:30-60)."""
    try:
        j = json.loads((ordner / "kit.json").read_text())
    except (OSError, ValueError) as e:
        return f"kit.json: {e}"
    if not isinstance(j, dict) or j.get("schema") not in (1, 2, 3):   # 3 adds pad defaults, humanize and round-robin groups: read by the core alone
        return "kit.json: schema is not 1, 2 or 3"
    schema = j["schema"]
    klaenge = j.get("klaenge")
    if not isinstance(klaenge, list) or not klaenge:
        return "kit.json: no sounds"
    grund = pruefe_kit_pegel(j)
    if grund is not None:
        return grund
    noten: set[int] = set()
    gesamt = 0
    for k in klaenge:
        if not isinstance(k, dict) or type(k.get("note")) is not int:
            return "sound without integer note"
        note = k["note"]
        if not 0 <= note < KIT_NOTEN:
            return f"note {note} outside 0..127"
        if note in noten:
            return f"note {note} twice"
        noten.add(note)
        datei = k.get("datei")
        if (not isinstance(datei, str) or not 5 <= len(datei) <= 64 or "/" in datei or ".." in datei
                or not datei.endswith(".f32")):
            return f"file name {datei!r} not allowed"
        frames = k.get("frames")
        if type(frames) is not int or not 0 < frames <= KIT_MAX_FRAMES:
            return f"{datei}: frames {frames}"
        grund = _pruefe_klang_parameter(k, note, frames, schema)
        if grund is not None:
            return grund
        gesamt += frames * 8
        if gesamt > KIT_MAX_BYTES:
            return "kit larger than 256 MiB"
        try:
            roh = (ordner / datei).read_bytes()
        except OSError:
            return f"{datei} missing"
        if len(roh) != frames * 8:
            return f"{datei}: size does not match frames"
        if not np.all(np.isfinite(np.frombuffer(roh, dtype="<f4"))):
            return f"{datei}: NaN or Inf"
    belegt: dict[int, int] = {}
    eigene = {k["note"] for k in klaenge}
    for k in klaenge:
        if "tasten" not in k:
            continue
        for t in range(k["tasten"][0], k["tasten"][1] + 1):
            if t == k["note"]:
                continue
            if t in eigene:
                return f"tasten of note {k['note']} cover note {t}, which is a sound of its own"
            if t in belegt:
                return f"tasten of note {k['note']} and note {belegt[t]} overlap on note {t}"
            belegt[t] = k["note"]
    return None


def _pid_lebt(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except (ProcessLookupError, OverflowError):  # a number no process can have counts as gone
        return False
    except PermissionError:
        return True
    return True


def raeume_tote(ordner: Path, muster: re.Pattern) -> None:
    """Removes the folders in `ordner` whose name matches `muster` (group 1 = pid) when that process is gone.
    Leftovers of a killed run (kill -9 skips every cleanup); names of other shapes and living processes stay."""
    if not ordner.is_dir():
        return
    for p in ordner.iterdir():
        m = muster.fullmatch(p.name)
        if m and p.is_dir() and not p.is_symlink() and not _pid_lebt(int(m.group(1))):
            shutil.rmtree(p, ignore_errors=True)


def raeume_alte(wurzel: Path) -> None:
    """Removes `.<name>.neu-<pid>` folders whose process is gone."""
    if not wurzel.is_dir():
        return
    for p in wurzel.iterdir():
        name, _, pid = p.name.rpartition(".neu-")
        if name.startswith(".") and pid.isdigit() and p.is_dir() and not _pid_lebt(int(pid)):
            shutil.rmtree(p, ignore_errors=True)


def _veroeffentliche(wurzel: Path, name: str, schreibe) -> str:
    """Builds the kit through `schreibe(tmpdir)` and renames it to <wurzel>/<name>; an existing one is kept."""
    ziel = wurzel / name
    wurzel.mkdir(parents=True, exist_ok=True)
    raeume_alte(wurzel)
    if os.path.lexists(ziel):
        return "behalten"
    tmp = wurzel / f".{name}.neu-{os.getpid()}"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir()
    try:
        schreibe(tmp)
        os.rename(tmp, ziel)  # fails on an existing non-empty folder: nothing is replaced
    except OSError:
        shutil.rmtree(tmp, ignore_errors=True)
        if os.path.lexists(ziel):
            return "behalten"
        raise
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return "neu"


def schreibe_kit(wurzel: Path, name: str, klaenge: list[tuple[int, str, np.ndarray]]) -> str:
    """Writes kit `name` (sounds: note, name, array (n, 2)). Returns "neu", or "behalten" when the folder exists."""
    def schreibe(tmp: Path) -> None:
        eintraege = []
        for note, kname, x in klaenge:
            x = np.ascontiguousarray(x, dtype="<f4")
            if x.ndim != 2 or x.shape[1] != 2:
                raise ValueError(f"sound {kname}: shape {x.shape}, expected (n, 2)")
            datei = f"{note}.f32"
            (tmp / datei).write_bytes(x.tobytes())
            eintraege.append({"note": note, "name": kname, "datei": datei, "frames": int(x.shape[0])})
        (tmp / "kit.json").write_text(json.dumps({"schema": 1, "name": name, "klaenge": eintraege}, indent=1) + "\n")
        grund = pruefe_kit(tmp)
        if grund:
            raise ValueError(f"kit {name} would be refused by the core: {grund}")
    return _veroeffentliche(wurzel, name, schreibe)


def kopiere_kit(wurzel: Path, quelle: str, ziel: str) -> str:
    """Copies kit folder `quelle` to `ziel` with `name` set to `ziel`. "neu" or "behalten"."""
    def schreibe(tmp: Path) -> None:
        for p in (wurzel / quelle).iterdir():
            if p.is_file():
                shutil.copyfile(p, tmp / p.name)
        j = json.loads((tmp / "kit.json").read_text())
        j["name"] = ziel
        (tmp / "kit.json").write_text(json.dumps(j, indent=1) + "\n")
    return _veroeffentliche(wurzel, ziel, schreibe)


def pruefe_loop(ordner: Path) -> str | None:
    """None when the loop folder is whole (loop.json schema 1, the sample file there with the stated size), else the reason."""
    try:
        j = json.loads((ordner / "loop.json").read_text())
    except (OSError, ValueError) as e:
        return f"loop.json: {e}"
    if not isinstance(j, dict) or j.get("schema") != 1:
        return "loop.json: schema is not 1"
    datei, frames = j.get("datei"), j.get("frames")
    if not isinstance(datei, str) or "/" in datei or ".." in datei or type(frames) is not int or frames <= 0:
        return "loop.json: file or frames not usable"
    try:
        if (ordner / datei).stat().st_size != frames * 8:
            return f"{datei}: size does not match frames"
    except OSError:
        return f"{datei} missing"
    return None


LOOP_BEATS = (1, 2, 4, 8, 16, 32)
LOOP_BEAT_FRAMES = 22500  # loops.ts:15, loop.cpp: 128 BPM at 48 kHz


def schreibe_loop(wurzel: Path, name: str, beats: int, x: np.ndarray, quelle: str, titel: str | None = None,
                  data: dict | None = None) -> str:
    """Writes loop `name` in the core's loop format (loop_build.py:43-55): loop.json schema 1 plus loop.f32 (interleaved
    float32 stereo, beats * 22500 frames). "neu", or "behalten" when the folder exists. Refuses what the core refuses.
    `titel` is the name a person reads in the loop list (loops.ts); `data` are further keys that describe the loop.
    The core looks at neither."""
    if not re.fullmatch(r"[a-z0-9_-]{1,32}", name):
        raise ValueError(f"loop name {name!r}: allowed is [a-z0-9_-]{{1,32}}")
    if beats not in LOOP_BEATS:
        raise ValueError(f"loop {name}: {beats} beats, allowed are {LOOP_BEATS}")
    x = np.ascontiguousarray(x, dtype="<f4")
    frames = beats * LOOP_BEAT_FRAMES
    if x.shape != (frames, 2):
        raise ValueError(f"loop {name}: shape {x.shape}, expected ({frames}, 2)")
    if not np.all(np.isfinite(x)):
        raise ValueError(f"loop {name}: NaN or Inf")

    def schreibe(tmp: Path) -> None:
        (tmp / "loop.f32").write_bytes(x.tobytes())
        (tmp / "loop.json").write_text(json.dumps(
            {**(data or {}), "schema": 1, "name": name, "beats": beats, "bpm": 128, "frames": frames, "datei": "loop.f32",
             "quelle": quelle, "erstellt": time.strftime("%Y-%m-%d %H:%M"), **({"titel": titel} if titel else {})}, indent=1) + "\n")
    return _veroeffentliche(wurzel, name, schreibe)
