"""The silence gate of the preparation run: may the machine work now, or does the studio need it? Interface of task 10, rules of task 12 (decision 4).

The runner asks `pruefe(...)` every 2 s while a child runs and before every child start; the answer is a `Urteil` (`still`, and a short `grund`
when it is not). Music always wins: a gate that cannot tell counts as music. The rules, in this order:

1. the pause file exists                      -> not silent, grund `pause`
2. a CDJ export unit (`cypherdj-cdj-*`) runs  -> not silent, grund `cdj` (the export is asked for, it wins the machine)
3. a measurement runs                         -> not silent, grund `messung`: the real time lock (`CYPHERDJ_ECHTZEIT_SCHLOSS`, see
   config/realtime_lock.sh) is held, or any `cypherdj-kern*` unit other than the core of this instance is active (nobody can tell whether it plays)
4. the core unit of the instance is inactive  -> silent (`cypherdj-kern` for the live studio, `cypherdj-kern-<i>` for test instance `<i>`)
5. else silent only when the page's flag file `ruhe.json` in the state folder says `klingt: false`, `seit` (since when) at least 600 s ago,
   and the file itself is fresher than 15 s (`stand`); the flag says music -> grund `musik`; a missing, damaged, stale or future-dated file
   -> grund `kern`, the strict rule of the key run (any running core counts as music: fail closed).

The flag is written by the page server (task 13) as `{"klingt": bool, "seit": T, "stand": T}`; `T` is epoch seconds (milliseconds and ISO 8601
strings are read too). `klingt` is the union of everything that can sound: `musikLaeuft()`, `lage.djLaeuft()`, arrangement playing or counting in,
and the master level above -70 dBFS within the last 10 s. The master level can be read on the server side: `ui/ear.ts` `OhrLeser.saetze(K.master, ...)`
reads the envelope ring (field `spitze`) that the page server already holds, so task 13 needs no fallback.
"""
from __future__ import annotations

import json
import os
import subprocess
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from . import paths as pfade


@dataclass(frozen=True)
class Urteil:
    still: bool
    grund: str = ""     # "" when silent, else why not: "pause", "cdj", "kern", "musik"


RUHE = "ruhe.json"      # the page's flag, in the state folder
FRISCH_S = 15.0         # the flag file must be younger than this
STILL_S = 600.0         # and the page must have reported "nothing sounds" for at least this long
CDJ_MUSTER = "cypherdj-cdj-*"
KERN_MUSTER = "cypherdj-kern*"
_AKTIV = ("active", "activating", "reloading")


def kern_einheit(instanz: str = "") -> str:
    """The core unit of an instance: `cypherdj-kern` (live studio) or `cypherdj-kern-<i>` (test instance), not `@<i>`."""
    return "cypherdj-kern" + (f"-{instanz}" if instanz else "")


def aktive_kerne() -> set[str] | None:
    """The names (without ".service") of all active `cypherdj-kern*` units. Without systemctl there is no unit, so none; None when the user manager
    cannot be asked (the gate then counts it as a running core)."""
    try:
        r = subprocess.run(["systemctl", "--user", "list-units", "--plain", "--no-legend", "--no-pager", "--type=service",
                            "--state=" + ",".join(_AKTIV), KERN_MUSTER], capture_output=True, text=True, timeout=10)
    except FileNotFoundError:
        return set()
    except (OSError, subprocess.SubprocessError):
        return None
    return {z.split()[0].removesuffix(".service") for z in r.stdout.splitlines() if z.strip()}


def messschloesser(env=None) -> list[Path]:
    """The lock files measurement runs hold with `flock`: the real time lock (resolved as config/realtime_lock.sh does), the timing lock of the
    machine and the lock beside the config folder."""
    e = os.environ if env is None else env
    echt = e.get("CYPHERDJ_ECHTZEIT_SCHLOSS")
    if not echt:
        datei = e.get("CYPHERDJ_UMGEBUNG") or str(Path(e.get("HOME") or "/nonexistent") / ".config" / "cypherdj" / "umgebung.env")
        try:
            for zeile in Path(datei).read_text(encoding="utf-8").splitlines():
                name, sep, wert = zeile.strip().removeprefix("export ").partition("=")
                if sep and name == "CYPHERDJ_ECHTZEIT_SCHLOSS":
                    echt = wert.strip().strip("\"'")
        except OSError:
            pass
    return [Path(echt or Path(e.get("XDG_RUNTIME_DIR") or "/tmp") / "cypherdj-echtzeit.lock"),
            Path(e.get("CYPHERDJ_TIMING_LOCK") or f"/tmp/claude-{os.getuid()}/cypher-echtzeit.lock"),
            Path(e.get("CYPHERDJ_ECHTZEIT_LOCK2") or Path(__file__).resolve().parents[1] / "config" / ".echtzeit.lock")]


def schloss_gehalten(dateien: list[Path] | None = None) -> bool:
    """True when somebody holds a lock on one of the files. Read from /proc/locks: the lock itself is never taken, so a measurement never finds it busy."""
    inodes = set()
    for d in messschloesser() if dateien is None else dateien:
        try:
            inodes.add(str(os.stat(d).st_ino))
        except OSError:
            pass
    if not inodes:
        return False
    try:
        zeilen = Path("/proc/locks").read_text().splitlines()
    except OSError:
        return True
    for z in zeilen:
        teile = [t for t in z.split() if t != "->"]
        if len(teile) > 5 and teile[5].rsplit(":", 1)[-1] in inodes:
            return True
    return False


def cdj_laeuft() -> bool:
    """True when any CDJ export unit (`cypherdj-cdj-*`, plan or run, any stick) is active. Without systemctl there is none."""
    try:
        r = subprocess.run(["systemctl", "--user", "list-units", "--plain", "--no-legend", "--no-pager", "--state=" + ",".join(_AKTIV), CDJ_MUSTER],
                           capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return False
    return any(zeile.strip() for zeile in r.stdout.splitlines())


def _zeit(wert) -> float | None:
    """Epoch seconds from a number (seconds, or milliseconds above 1e11) or an ISO 8601 string; None for anything else."""
    if isinstance(wert, bool):
        return None
    if isinstance(wert, (int, float)):
        return float(wert) / 1000.0 if abs(wert) > 1e11 else float(wert)
    if isinstance(wert, str):
        try:
            t = datetime.fromisoformat(wert.strip().replace("Z", "+00:00"))
        except ValueError:
            return None
        return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp()
    return None


def _lies_flag(datei: Path) -> tuple[bool, float, float] | None:
    """`(klingt, seit, stand)` of the page's flag file, None when it is missing or not a well-formed flag."""
    try:
        d = json.loads(datei.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(d, dict) or not isinstance(d.get("klingt"), bool):
        return None
    seit, stand = _zeit(d.get("seit")), _zeit(d.get("stand"))
    return None if seit is None or stand is None else (d["klingt"], seit, stand)


def _flag_urteil(datei: Path, jetzt: float) -> Urteil:
    f = _lies_flag(datei)
    if f is None:
        return Urteil(False, "kern")
    klingt, seit, stand = f
    if not 0 <= jetzt - stand < FRISCH_S or seit > jetzt:       # stale, or written by a clock that is ahead: no flag at all
        return Urteil(False, "kern")
    if klingt or jetzt - seit < STILL_S:
        return Urteil(False, "musik")
    return Urteil(True)


def pruefe(instanz: str = "", *, pause: Path | None = None, kerne: Callable[[], set[str] | None] | None = None,
           messung: Callable[[], bool] | None = None, cdj_aktiv: Callable[[], bool] | None = None, ruhe_datei: Path | None = None,
           jetzt: Callable[[], float] | None = None) -> Urteil:
    """The gate. `pause`: the pause file (default: the state folder of the instance), `ruhe_datei`: the page's flag (default: `ruhe.json` beside the
    pause file). Seams for tests: `kerne` gives the active core units, `messung` whether a measurement lock is held, `cdj_aktiv` takes nothing,
    `jetzt` is the clock in epoch seconds."""
    datei = pause if pause is not None else pfade.dateien(instanz)["pause"]
    if datei.exists():
        return Urteil(False, "pause")
    if (cdj_aktiv or cdj_laeuft)():
        return Urteil(False, "cdj")
    if (messung or schloss_gehalten)():
        return Urteil(False, "messung")
    aktiv = (kerne or aktive_kerne)()
    if aktiv is None:
        return Urteil(False, "kern")
    eigener = kern_einheit(instanz)
    if aktiv - {eigener}:
        return Urteil(False, "messung")
    if eigener not in aktiv:
        return Urteil(True)
    return _flag_urteil(ruhe_datei if ruhe_datei is not None else datei.parent / RUHE, (jetzt or time.time)())


def still(instanz: str = "", **kw) -> bool:
    return pruefe(instanz, **kw).still
